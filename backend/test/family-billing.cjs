const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { FinancesService } = require('../dist/src/finances/finances.service');
const { FamilyBillingService } = require('../dist/src/finances/family-billing.service');
const { setFeeGrid } = require('../dist/src/school/school-options');
const { currentBillingMonth } = require('../dist/src/finances/tuition-sync');

// Family statement and payment (one receipt for all the children), and paying a whole year at once.
(async () => {
  if (!process.env.DATABASE_URL?.includes('_test')) throw Error('Isolated test database required');
  const db = new PrismaClient();
  const service = new FamilyBillingService(db, new FinancesService(db));
  const tag = 'QA-FB-' + randomUUID().slice(0, 8);
  const admin = { userId: 'qa-admin', username: 'qa', firstName: 'QA', lastName: 'Caisse', roles: ['COMPTABLE'] };
  const ids = { students: [], classes: [], parents: [], years: [] };
  setFeeGrid([]);
  const started = new Date();
  try {
    // A school year running from last month to five months ahead, so the test does not depend on today.
    const now = currentBillingMonth();
    const [y, m] = now.split('-').map(Number);
    const shift = n => new Date(Date.UTC(y, m - 1 + n, 1));
    let year = await db.academicYear.findFirst({ where: { isCurrent: true } });
    const ownYear = !year;
    if (ownYear) { year = await db.academicYear.create({ data: { name: tag, isCurrent: true, startDate: shift(-1), endDate: new Date(Date.UTC(y, m - 1 + 5, 28)) } }); ids.years.push(year.id); }
    const last = year.endDate.toISOString().slice(0, 7);
    const classroom = await db.classroom.create({ data: { name: tag, level: 'CP', academicYearId: year.id, monthlyTuition: 20000 } });
    ids.classes.push(classroom.id);
    const parent = await db.parent.create({ data: { firstName: 'Awa', lastName: tag, phone: '770009988' } });
    const other = await db.parent.create({ data: { firstName: 'Autre', lastName: tag, phone: '770009989' } });
    ids.parents.push(parent.id, other.id);
    const pupil = async name => { const row = await db.student.create({ data: { matricule: `${tag}-${name}`, firstName: name, lastName: tag, gender: 'MALE', dateOfBirth: new Date('2018-01-01'), parentId: parent.id,
      enrollments: { create: { classroomId: classroom.id, academicYearId: year.id, enrollmentDate: year.startDate } } } }); ids.students.push(row.id); return row; };
    const a = await pupil('Aliou'), b = await pupil('Binta');
    const invoice = (student, billingMonth, amount) => db.invoice.create({ data: { invoiceNumber: `${tag}-${student.firstName}-${billingMonth}`, studentId: student.id, academicYearId: year.id, title: `Scolarité ${billingMonth}`,
      type: 'TUITION', billingMonth, tuitionPeriodKey: `TUITION:${student.id}:${year.id}:${billingMonth}`, amount, paidAmount: 0, balance: amount, dueDate: new Date(), status: 'UNPAID' } });
    const ia = await invoice(a, now, 20000), ib = await invoice(b, now, 20000);

    // Family statement: both children and their open invoices.
    const family = await service.family(parent.id);
    assert.deepEqual(family.children.map(c => c.firstName).sort(), ['Aliou', 'Binta']);
    assert.equal(family.balance, 40000);

    // Family payment: one batch, one receipt listing both children; foreign invoices are refused.
    const foreign = await db.student.create({ data: { matricule: `${tag}-x`, firstName: 'X', lastName: tag, gender: 'MALE', dateOfBirth: new Date('2018-01-01'), parentId: other.id } });
    ids.students.push(foreign.id);
    const fi = await invoice(foreign, now, 5000);
    await assert.rejects(service.payFamily(parent.id, { invoices: [{ id: fi.id, balance: 5000 }], paymentMethod: 'CASH' }, admin), /n’appartient pas/);
    const paid = await service.payFamily(parent.id, { invoices: [{ id: ia.id, balance: 20000 }, { id: ib.id, balance: 20000 }], paymentMethod: 'WAVE', reference: 'W-1' }, admin);
    assert.equal(paid.total, 40000);
    assert.equal(paid.receipt.lines.length, 2);
    assert.deepEqual(paid.receipt.lines.map(l => l.student.firstName).sort(), ['Aliou', 'Binta']);
    assert.equal((await db.payment.count({ where: { batchId: paid.batchId } })), 2);
    assert.equal((await service.batchReceipt(paid.batchId)).total, 40000);

    // Whole year for Aliou: the remaining months are created and everything is paid at once.
    if (last < now) { console.log('PASS: family payment (the current test year is over: whole-year payment not exercised)'); return; }
    const months = [];
    for (let d = new Date(Date.UTC(y, m - 1, 1)); d.toISOString().slice(0, 7) <= last; d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))) months.push(d.toISOString().slice(0, 7));
    const toCreate = months.filter(month => month !== now);
    // Several months for Binta: the first N months still to pay, an open monthly invoice first, then new ones.
    if (toCreate.length >= 2) {
      await invoice(b, toCreate[0], 20000);
      const plan = await service.payYear(b.id, { preview: true }, admin);
      assert.deepEqual(plan.months.map(r => [r.billingMonth, r.billed]), toCreate.map((month, i) => [month, i === 0]), 'months in order, the billed one flagged');
      await assert.rejects(service.payYear(b.id, { months: 0, paymentMethod: 'CASH' }, admin), /Nombre de mois invalide/);
      await assert.rejects(service.payYear(b.id, { months: toCreate.length + 1, paymentMethod: 'CASH' }, admin), /Il ne reste que/);
      const two = await service.payYear(b.id, { months: 2, paymentMethod: 'WAVE' }, admin);
      assert.equal(two.total, 40000, 'two months paid');
      assert.equal(two.createdMonths, 1, 'the open invoice is used, one month created');
      assert.deepEqual(two.receipt.lines.map(l => l.billingMonth).sort(), toCreate.slice(0, 2));
      const rest = await service.payYear(b.id, { preview: true }, admin);
      assert.deepEqual(rest.months.map(r => r.billingMonth), toCreate.slice(2), 'the next payment starts after the months paid');
      assert.equal(await db.invoice.count({ where: { studentId: b.id, billingMonth: { in: toCreate.slice(2) } } }), 0, 'later months are not billed');
    }
    const preview = await service.payYear(a.id, { preview: true }, admin);
    assert.deepEqual(preview.toCreate.map(r => r.billingMonth), toCreate);
    assert.equal(preview.total, toCreate.length * 20000);
    assert.equal(await db.invoice.count({ where: { studentId: a.id } }), 1, 'preview writes nothing');
    const year_ = await service.payYear(a.id, { paymentMethod: 'CASH' }, admin);
    assert.equal(year_.createdMonths, toCreate.length);
    assert.equal(year_.total, toCreate.length * 20000);
    const after = await db.invoice.findMany({ where: { studentId: a.id, cancelledAt: null } });
    assert.ok(after.every(i => i.balance === 0 && i.status === 'PAID'));
    assert.equal(after.length, months.length, 'one invoice per month, never twice');
    await assert.rejects(service.payYear(a.id, { paymentMethod: 'CASH' }, admin), /déjà réglée/);
    await assert.rejects(service.payYear(a.id, { paymentMethod: 'BITCOIN' }, admin), /Mode de paiement/);
    console.log('PASS: family statement and payment with one receipt; whole-year payment creates the remaining months once; several months: the first N months still to pay');
  } finally {
    await db.businessAudit.deleteMany({ where: { createdAt: { gte: started }, action: { in: ['FAMILY_PAYMENT_SETTLED', 'TUITION_YEAR_PAID', 'TUITION_MONTHS_PAID'] } } });
    await db.invoice.deleteMany({ where: { studentId: { in: ids.students } } });
    await db.student.deleteMany({ where: { id: { in: ids.students } } });
    await db.classroom.deleteMany({ where: { id: { in: ids.classes } } });
    await db.parent.deleteMany({ where: { id: { in: ids.parents } } });
    await db.academicYear.deleteMany({ where: { id: { in: ids.years } } });
    await db.$disconnect();
  }
})().catch(error => { console.error(error); process.exit(1); });

require('reflect-metadata');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { TuitionAdjustmentsService } = require('../dist/src/finances/tuition-adjustments.service');
const { TuitionAdjustmentsController } = require('../dist/src/finances/tuition-adjustments.controller');
const { StudentsService } = require('../dist/src/students/students.service');
const { setFeeGrid } = require('../dist/src/school/school-options');
const { FamilyBillingService } = require('../dist/src/finances/family-billing.service');
const { FinancesService } = require('../dist/src/finances/finances.service');
const { FinanceControlService } = require('../dist/src/finances/finance-control.service');

// Change of class during the year, missing monthly invoices, the entry date and pupils entered late.
// The test year starts three months before today, so the test does not depend on the date it runs.
(async () => {
  if (!process.env.DATABASE_URL?.includes('_test')) throw Error('Isolated test database required');
  const db = new PrismaClient();
  const service = new TuitionAdjustmentsService(db);
  const students = new StudentsService(db, {});
  const tag = 'QA-TA-' + randomUUID().slice(0, 8);
  const admin = { userId: 'qa-ta-admin', username: 'qa', firstName: 'QA', lastName: 'Direction', roles: ['DIRECTEUR'] };
  const accountant = { userId: 'qa-ta-compta', username: 'qa2', firstName: 'QA', lastName: 'Compta', roles: ['COMPTABLE'] };
  const started = new Date();
  const now = new Date();
  const month = k => { const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + k, 1)); return d.toISOString().slice(0, 7); };
  const day = (k, d) => `${month(k)}-${String(d).padStart(2, '0')}`;
  const previousCurrent = (await db.academicYear.findMany({ where: { isCurrent: true }, select: { id: true } })).map(row => row.id);
  const ids = { students: [], classes: [], parents: [], years: [] };
  setFeeGrid([]);
  try {
    await db.academicYear.updateMany({ where: { isCurrent: true }, data: { isCurrent: false } });
    const year = await db.academicYear.create({ data: { name: tag, isCurrent: true, startDate: new Date(`${day(-3, 1)}T00:00:00Z`), endDate: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 6, 0)) } });
    ids.years.push(year.id);
    const A = await db.classroom.create({ data: { name: `${tag}-coran`, level: 'CP', academicYearId: year.id, monthlyTuition: 20000, registrationFee: 75000 } });
    const B = await db.classroom.create({ data: { name: `${tag}-franco`, level: 'CP', academicYearId: year.id, monthlyTuition: 30000, registrationFee: 100000 } });
    ids.classes.push(A.id, B.id);
    const parent = await db.parent.create({ data: { firstName: 'Parent', lastName: tag, phone: '770007788' } });
    ids.parents.push(parent.id);
    const pupil = async (name, classroom, enrollmentDate) => {
      const row = await db.student.create({ data: { matricule: `${tag}-${name}`, firstName: name, lastName: tag, gender: 'MALE', dateOfBirth: new Date('2018-01-01'), parentId: parent.id,
        enrollments: { create: { classroomId: classroom.id, academicYearId: year.id, enrollmentDate: new Date(`${enrollmentDate}T00:00:00Z`) } } } });
      ids.students.push(row.id); return row;
    };
    const tuition = (student, m, amount, paid, classroom) => db.invoice.create({ data: { invoiceNumber: `${tag}-${student.firstName}-${m}`, studentId: student.id, academicYearId: year.id,
      title: `Scolarité ${m} - ${classroom.name}`, type: 'TUITION', billingMonth: m, tuitionPeriodKey: `TUITION:${student.id}:${year.id}:${m}`, amount, paidAmount: paid, balance: amount - paid,
      status: paid >= amount ? 'PAID' : paid ? 'PARTIAL' : 'UNPAID', dueDate: new Date() } });
    const registration = (student, amount, paid, classroom) => db.invoice.create({ data: { invoiceNumber: `${tag}-${student.firstName}-INS`, studentId: student.id, academicYearId: year.id,
      title: `Inscription - ${classroom.name}`, type: 'REGISTRATION', amount, paidAmount: paid, balance: amount - paid, status: paid >= amount ? 'PAID' : paid ? 'PARTIAL' : 'UNPAID', dueDate: new Date(),
      registrationOptions: JSON.stringify({ registrationKind: 'NEW', isBoarder: false }) } });
    const invoiceOf = (student, m) => db.invoice.findFirst({ where: { studentId: student.id, billingMonth: m, cancelledAt: null } });

    // ── 1. Change of class from last month ──
    const p1 = await pupil('Awa', A, day(-3, 1));
    await tuition(p1, month(-2), 20000, 0, A);
    await tuition(p1, month(-1), 20000, 20000, A);
    await tuition(p1, month(0), 20000, 5000, A);
    await tuition(p1, month(1), 20000, 0, A);
    await registration(p1, 75000, 50000, A);
    const preview = await service.changeClass(p1.id, { classroomId: B.id, fromMonth: month(-1), adjustRegistration: true, preview: true }, admin);
    assert.deepEqual(preview.months.map(row => [row.billingMonth, row.action, row.oldAmount, row.newAmount]),
      [[month(-1), 'UNCHANGED', 20000, 20000], [month(0), 'CHANGE', 20000, 30000], [month(1), 'CHANGE', 20000, 30000]], 'paid month unchanged, open months at the new price');
    assert.equal(preview.months[0].reason, 'déjà payé');
    assert.deepEqual([preview.registration.oldAmount, preview.registration.newAmount, preview.registration.difference], [75000, 100000, 25000]);
    assert.equal(preview.invoices, undefined, 'internal data is not sent back');
    assert.equal((await invoiceOf(p1, month(0))).amount, 20000, 'the preview writes nothing');
    assert.equal((await db.enrollment.findFirst({ where: { studentId: p1.id } })).classroomId, A.id);
    await assert.rejects(service.changeClass(p1.id, { classroomId: B.id, fromMonth: month(-1), adjustRegistration: true, version: 'stale' }, admin), /a changé depuis l’aperçu/);
    // An invoice changes between the preview and the confirmation: refused.
    await db.invoice.update({ where: { id: (await invoiceOf(p1, month(1))).id }, data: { paidAmount: 1000, balance: 19000, status: 'PARTIAL' } });
    await assert.rejects(service.changeClass(p1.id, { classroomId: B.id, fromMonth: month(-1), adjustRegistration: true, version: preview.version }, admin), /a changé depuis l’aperçu/);
    const fresh = await service.changeClass(p1.id, { classroomId: B.id, fromMonth: month(-1), adjustRegistration: true, preview: true }, admin);
    const done = await service.changeClass(p1.id, { classroomId: B.id, fromMonth: month(-1), adjustRegistration: true, version: fresh.version }, admin);
    assert.equal(done.changedCount, 3, 'two monthly invoices and the registration');
    const current = await invoiceOf(p1, month(0));
    assert.deepEqual([current.amount, current.balance, current.status], [30000, 25000, 'PARTIAL']);
    assert.ok(current.title.endsWith(B.name), 'title takes the new class name');
    const before = await invoiceOf(p1, month(-2));
    assert.deepEqual([before.amount, before.title.endsWith(A.name)], [20000, true], 'months before the chosen month do not change');
    assert.equal((await invoiceOf(p1, month(-1))).amount, 20000, 'paid month unchanged');
    const reg = await db.invoice.findFirst({ where: { studentId: p1.id, type: 'REGISTRATION' } });
    assert.deepEqual([reg.amount, reg.balance, reg.status, reg.title], [100000, 50000, 'PARTIAL', `Inscription - ${B.name}`]);
    assert.equal((await db.enrollment.findFirst({ where: { studentId: p1.id } })).classroomId, B.id);
    assert.equal(await db.businessAudit.count({ where: { action: 'STUDENT_CLASS_CHANGED', createdAt: { gte: started }, actorId: admin.userId } }), 4, 'one entry per invoice changed, plus the change itself');
    await assert.rejects(service.changeClass(p1.id, { classroomId: B.id, preview: true }, admin), /déjà dans cette classe/);
    // Registration of the new class below what was paid: refused.
    const p3 = await pupil('Bintou', B, day(-3, 1));
    await registration(p3, 100000, 90000, B);
    await assert.rejects(service.changeClass(p3.id, { classroomId: A.id, adjustRegistration: true, preview: true }, admin), /inférieure à ce qui est déjà payé/);

    // ── 2. Missing monthly invoices ──
    const p2 = await pupil('Cheikh', A, day(-2, 10));
    let missing = await service.missingMonths(p2.id);
    assert.equal(missing.entryDate, day(-2, 10));
    assert.deepEqual(missing.months.map(row => [row.billingMonth, row.status, row.reason]),
      [[month(-3), 'SKIPPED', 'NOT_ENROLLED_YET'], [month(-2), 'MISSING', null], [month(-1), 'MISSING', null], [month(0), 'MISSING', null]], 'past and current months only, never a month to come');
    const created = await service.generateMissing(p2.id, { months: [month(-2)] }, admin);
    assert.deepEqual(created.created.map(row => [row.billingMonth, row.amount]), [[month(-2), 20000]]);
    await assert.rejects(service.generateMissing(p2.id, { months: [month(-2)] }, admin), /Déjà facturé/, 'never twice');
    await assert.rejects(service.generateMissing(p2.id, { months: [month(1)] }, admin), /mois à venir/, 'never a month to come');
    await assert.rejects(service.generateMissing(p2.id, { months: [month(-3)] }, admin), /Avant l’entrée/);
    assert.equal(await db.invoice.count({ where: { studentId: p2.id, billingMonth: month(-2) } }), 1);
    const roles = name => Reflect.getMetadata('roles', TuitionAdjustmentsController.prototype[name]);
    assert.deepEqual(roles('generate'), ['ADMIN', 'DIRECTEUR'], 'only the administrator and the director generate');
    assert.ok(roles('missing').includes('COMPTABLE'), 'the accountant sees the list');
    assert.deepEqual(roles('changeClass'), ['ADMIN', 'DIRECTEUR']);

    // ── 3. Entry date correction opens the earlier months ──
    await assert.rejects(service.setEntryDate(p2.id, { date: day(-3, 1), reason: '' }, admin), /motif/);
    await assert.rejects(service.setEntryDate(p2.id, { date: day(2, 1), reason: 'Erreur de saisie' }, admin), /futur|année scolaire/);
    missing = await service.setEntryDate(p2.id, { date: day(-3, 1), reason: 'Présent dès la rentrée' }, admin);
    assert.equal(missing.entryDate, day(-3, 1));
    assert.equal(missing.months.find(row => row.billingMonth === month(-3)).status, 'MISSING', 'earlier month opened');
    assert.ok(await db.businessAudit.findFirst({ where: { action: 'STUDENT_ENTRY_DATE_CORRECTED', entityId: p2.id, reason: 'Présent dès la rentrée' } }));

    // ── 4. Pupils entered late: preview without writing, then correction, refused a second time ──
    const p4 = await pupil('Dieynaba', A, day(-1, 5));
    const since = day(-2, 1);
    const listed = await service.lateEntries({ since });
    assert.ok(listed.students.some(row => row.id === p4.id && row.entryDate === day(-1, 5)));
    assert.ok(!listed.students.some(row => row.id === p2.id), 'entry already at the start of the year');
    const dry = await service.fixLateEntries({ since, reason: 'Saisi en retard', studentIds: [p4.id], preview: true }, admin);
    assert.deepEqual(dry.students[0].months.map(row => row.billingMonth), [month(-2), month(-1), month(0)]);
    assert.equal(dry.total, 60000);
    assert.equal(await db.invoice.count({ where: { studentId: p4.id } }), 0, 'the preview writes nothing');
    assert.equal((await db.enrollment.findFirst({ where: { studentId: p4.id } })).enrollmentDate.toISOString().slice(0, 10), day(-1, 5));
    const fixed = await service.fixLateEntries({ since, reason: 'Saisi en retard', studentIds: [p4.id] }, admin);
    assert.equal(fixed.count, 3);
    assert.equal(await db.invoice.count({ where: { studentId: p4.id, type: 'TUITION', cancelledAt: null } }), 3);
    assert.equal((await db.enrollment.findFirst({ where: { studentId: p4.id } })).enrollmentDate.toISOString().slice(0, 10), since);
    await assert.rejects(service.fixLateEntries({ since, reason: 'Saisi en retard', studentIds: [p4.id] }, admin), /rien à corriger/, 'a second correction is refused');

    // ── 5. Registration with "present at school since" ──
    const input = name => ({ firstName: name, lastName: tag, gender: 'FEMALE', dateOfBirth: '2018-03-03', classroomId: A.id, generateInvoice: false,
      parentData: { firstName: 'Parent', lastName: tag, phone: '770007789' } });
    await assert.rejects(students.create({ ...input('Fanta'), presentSince: day(-1, 1) }, accountant), /administrateur et le directeur/);
    await assert.rejects(students.create({ ...input('Fanta'), presentSince: day(2, 1) }, admin), /futur/);
    await assert.rejects(students.create({ ...input('Fanta'), presentSince: '2001-01-01' }, admin), /année scolaire/);
    await assert.rejects(students.create({ ...input('Fanta'), classroomId: undefined, presentSince: day(-1, 1) }, admin), /classe/);
    const late = await students.create({ ...input('Fanta'), presentSince: day(-1, 1) }, admin);
    ids.students.push(late.id);
    const lateInvoices = await db.invoice.findMany({ where: { studentId: late.id, type: 'TUITION' }, orderBy: { billingMonth: 'asc' } });
    assert.deepEqual(lateInvoices.map(row => [row.billingMonth, row.amount]), [[month(-1), 20000], [month(0), 20000]], 'monthly invoices since that day, up to this month');
    // ── 5. Cancelling several months paid in advance removes the months still to come it created ──
    const billing = new FamilyBillingService(db, new FinancesService(db)), control = new FinanceControlService(db);
    const p5 = await pupil('Moussa', A, day(-3, 1));
    const paid = await billing.payYear(p5.id, { paymentMethod: 'CASH', months: 5 }, admin);
    // "Payer plusieurs mois" starts at the current month.
    const paidMonths = [month(0), month(1), month(2), month(3), month(4)];
    assert.deepEqual((await db.invoice.findMany({ where: { studentId: p5.id, type: 'TUITION', cancelledAt: null }, orderBy: { billingMonth: 'asc' } })).map(row => [row.billingMonth, row.status]), paidMonths.map(m => [m, 'PAID']));
    const undone = await control.cancelBatch(paid.batchId, 'Paiement de plusieurs mois saisi par erreur', admin);
    assert.equal(undone.count, 5); assert.deepEqual(undone.removedMonths, paidMonths.slice(1), 'the months still to come are removed');
    const left = await db.invoice.findMany({ where: { studentId: p5.id, type: 'TUITION' }, orderBy: { billingMonth: 'asc' } });
    assert.deepEqual(left.filter(row => !row.cancelledAt).map(row => [row.billingMonth, row.status, row.balance]), [[month(0), 'UNPAID', 20000]], 'the month already started stays to pay');
    const dropped = left.find(row => row.billingMonth === month(1) && row.cancelledAt);
    assert.ok(dropped.cancelledAt && dropped.billingKey === null && dropped.tuitionPeriodKey === null, 'the advance month is cancelled and can be created again');
    assert.match(dropped.cancellationReason, /Mois à venir créé par le règlement annulé/);
    // Paying again later recreates it normally; cancelling one payment of an advance month removes it too.
    const again = await billing.payYear(p5.id, { paymentMethod: 'CASH', months: 5 }, admin);
    const advance = await db.payment.findFirstOrThrow({ where: { batchId: again.batchId, invoice: { billingMonth: month(1) } } });
    const single = await control.cancelPayment(advance.id, 'Mois à venir payé par erreur', admin);
    assert.equal(single.removedMonth, month(1));
    const present = await db.payment.findFirstOrThrow({ where: { batchId: again.batchId, invoice: { billingMonth: month(0) } } });
    assert.equal((await control.cancelPayment(present.id, 'Mois en cours payé par erreur', admin)).removedMonth, null, 'the current month stays');
    // An advance month that was not created by a settlement (generated by the school) is never removed.
    const p6 = await pupil('Ibou', A, day(-3, 1));
    const own = await tuition(p6, month(2), 20000, 0, A);
    const ownPay = await new FinancesService(db).recordPayment({ invoiceId: own.id, amount: 20000, paymentMethod: 'CASH' }, admin);
    assert.equal((await control.cancelPayment(ownPay.createdPayment.id, 'Paiement saisi par erreur', admin)).removedMonth, null);
    assert.equal((await db.invoice.findUniqueOrThrow({ where: { id: own.id } })).cancelledAt, null);

    console.log('PASS: change of class (paid and earlier months intact, new amounts and titles, registration adjusted, preview writes nothing, stale preview refused); missing months (never twice, never a month to come, rights); entry date correction; late entries (preview writes nothing, second correction refused); registration with "present since"; cancelling months paid in advance removes the months to come it created');
  } finally {
    const allStudents = [...ids.students, ...(await db.student.findMany({ where: { lastName: tag }, select: { id: true } })).map(row => row.id)];
    await db.businessAudit.deleteMany({ where: { createdAt: { gte: started }, actorId: { in: [admin.userId, accountant.userId] } } });
    await db.payment.deleteMany({ where: { invoice: { studentId: { in: allStudents } } } });
    await db.invoice.deleteMany({ where: { studentId: { in: allStudents } } });
    await db.studentGuardian.deleteMany({ where: { studentId: { in: allStudents } } });
    await db.enrollment.deleteMany({ where: { studentId: { in: allStudents } } });
    await db.student.deleteMany({ where: { id: { in: allStudents } } });
    await db.parent.deleteMany({ where: { lastName: tag } });
    await db.classroom.deleteMany({ where: { id: { in: ids.classes } } });
    await db.academicYear.deleteMany({ where: { id: { in: ids.years } } });
    if (previousCurrent.length) await db.academicYear.updateMany({ where: { id: { in: previousCurrent } }, data: { isCurrent: true } });
    await db.$disconnect();
  }
})().catch(error => { console.error(error); process.exit(1); });

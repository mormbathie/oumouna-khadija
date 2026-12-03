const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { StudentsService } = require('../dist/src/students/students.service');
const { setFeeGrid } = require('../dist/src/school/school-options');
const { currentBillingMonth } = require('../dist/src/finances/tuition-sync');

// Changing a pupil's monthly options reprices the open monthly invoices (current month onwards).
(async () => {
  if (!process.env.DATABASE_URL?.includes('_test')) throw Error('Isolated test database required');
  const db = new PrismaClient();
  const students = new StudentsService(db, {});
  const tag = 'QA-TO-' + randomUUID().slice(0, 8);
  const admin = { userId: 'qa-admin', username: 'qa', firstName: 'QA', lastName: 'Admin', roles: ['ADMIN'] };
  const ids = { students: [], classes: [], years: [] };
  setFeeGrid([
    { program: 'PRESCHOOL', kind: 'MONTHLY', label: 'Mensualité', amount: 12000, mode: 'INCLUDED' },
    { program: 'PRESCHOOL', kind: 'MONTHLY', label: 'Transport', amount: 12000, mode: 'OPTIONAL', optionKey: 'transport' },
    { program: 'PRESCHOOL', kind: 'MONTHLY', label: 'Cantine', amount: 12000, mode: 'OPTIONAL', optionKey: 'supplies' },
  ]);
  try {
    const year = await db.academicYear.findFirst({ where: { isCurrent: true } }) || await db.academicYear.create({ data: { name: tag, isCurrent: true, startDate: new Date('2026-09-01'), endDate: new Date('2027-06-30') } });
    if (year.name === tag) ids.years.push(year.id);
    const classroom = await db.classroom.create({ data: { name: tag, level: 'PS', program: 'PRESCHOOL', academicYearId: year.id, monthlyTuition: 12000 } });
    ids.classes.push(classroom.id);
    const student = await db.student.create({ data: { matricule: tag, firstName: 'Fatou', lastName: tag, gender: 'FEMALE', dateOfBirth: new Date('2022-01-01'), transportZone: 1,
      enrollments: { create: { classroomId: classroom.id, academicYearId: year.id } } } });
    ids.students.push(student.id);
    const now = currentBillingMonth();
    const [y, m] = now.split('-').map(Number);
    const shift = n => { const d = new Date(Date.UTC(y, m - 1 + n, 1)); return d.toISOString().slice(0, 7); };
    const invoice = (billingMonth, extra = {}) => db.invoice.create({ data: { invoiceNumber: `${tag}-${billingMonth}`, studentId: student.id, academicYearId: year.id, title: 'Scolarité', type: 'TUITION',
      billingMonth, tuitionPeriodKey: `TUITION:${student.id}:${year.id}:${billingMonth}`, amount: 24000, paidAmount: 0, balance: 24000, dueDate: new Date(), status: 'UNPAID', ...extra } });
    const past = await invoice(shift(-1));
    const current = await invoice(now);
    const next = await invoice(shift(1), { grossAmount: 24000, discountAmount: 4000, amount: 20000, balance: 20000 });

    // Canteen added: 12 000 + transport 12 000 + canteen 12 000 = 36 000; the discount is kept; past months stay.
    await students.update(student.id, { supplies: true }, admin);
    const after = async () => Object.fromEntries((await db.invoice.findMany({ where: { studentId: student.id } })).map(i => [i.id, i]));
    let rows = await after();
    assert.equal(rows[past.id].amount, 24000, 'a past month is not repriced');
    assert.deepEqual([rows[current.id].amount, rows[current.id].balance, rows[current.id].status], [36000, 36000, 'UNPAID']);
    assert.deepEqual([rows[next.id].grossAmount, rows[next.id].discountAmount, rows[next.id].amount], [36000, 4000, 32000], 'the gross follows the options and the approved discount is kept');
    assert.equal(await db.businessAudit.count({ where: { action: 'TUITION_OPTIONS_ADJUSTED', entityId: { in: [current.id, next.id] } } }), 2);

    // A partly paid month follows the new amount; a month paid beyond it is left as billed.
    await db.invoice.update({ where: { id: current.id }, data: { paidAmount: 30000, balance: 6000, status: 'PARTIAL' } });
    await students.update(student.id, { transportZone: null }, admin);
    rows = await after();
    assert.equal(rows[current.id].amount, 36000, 'paid beyond the new amount: unchanged');
    assert.equal(rows[next.id].amount, 20000, '24 000 - 4 000');

    // Unrelated edits do not touch invoices.
    const before = await db.businessAudit.count({ where: { action: 'TUITION_OPTIONS_ADJUSTED', entityId: { in: [current.id, next.id] } } });
    await students.update(student.id, { address: 'Dakar' }, admin);
    assert.equal(await db.businessAudit.count({ where: { action: 'TUITION_OPTIONS_ADJUSTED', entityId: { in: [current.id, next.id] } } }), before);
    console.log('PASS: changing monthly options reprices the open monthly invoices, keeping approved discounts and settled months');
  } finally {
    const invoices = await db.invoice.findMany({ where: { studentId: { in: ids.students } }, select: { id: true } });
    await db.businessAudit.deleteMany({ where: { entityId: { in: [...invoices.map(i => i.id), ...ids.students] } } });
    await db.invoice.deleteMany({ where: { studentId: { in: ids.students } } });
    await db.student.deleteMany({ where: { id: { in: ids.students } } });
    await db.classroom.deleteMany({ where: { id: { in: ids.classes } } });
    await db.academicYear.deleteMany({ where: { id: { in: ids.years } } });
    await db.$disconnect();
  }
})().catch(error => { console.error(error); process.exit(1); });

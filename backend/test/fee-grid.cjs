const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { schoolFees, feeBreakdown, setFeeGrid } = require('../dist/src/school/school-options');
const { FeeGridService } = require('../dist/src/fee-grid/fee-grid.service');

const MARKERS = ['20261201_fee_grid_from_information_sheets', '20261201_boarding_tuition_from_fee_grid'];
(async () => {
  if (!process.env.DATABASE_URL?.includes('_test')) throw Error('Isolated test database required');
  const db = new PrismaClient();
  const tag = 'QA-GRID-' + randomUUID().slice(0, 8);
  const ids = { students: [], classes: [], years: [] };
  try {
    await db.feeGridItem.deleteMany({});
    await db.$executeRawUnsafe('DELETE FROM "_AppDataMigration" WHERE name = ANY($1)', MARKERS).catch(() => undefined);
    const year = await db.academicYear.findFirst({ where: { isCurrent: true } }) || await db.academicYear.create({ data: { name: tag, startDate: new Date('2026-09-01'), endDate: new Date('2027-07-31') } });
    if (year.name === tag) ids.years.push(year.id);
    const room = await db.classroom.create({ data: { name: tag, level: 'CE1', program: 'FRANCO_ARAB_BOARDING', registrationFee: 160000, reenrollmentFee: 60000, monthlyTuition: 91000, academicYearId: year.id } });
    ids.classes.push(room.id);
    const pupil = async (name, gender, flags) => { const s = await db.student.create({ data: { matricule: `${tag}-${name}`, firstName: name, lastName: tag, gender, dateOfBirth: new Date('2018-01-01'), ...flags,
      enrollments: { create: { classroomId: room.id, academicYearId: year.id } } } }); ids.students.push(s.id); return s; };
    const boy = await pupil('Garcon', 'MALE', { karate: true, pharmacyKit: true });
    const girl = await pupil('Fille', 'FEMALE', { karate: true, pharmacyKit: true, hairCare: false });
    const paidGirl = await pupil('Payee', 'FEMALE', { karate: true, pharmacyKit: true, hairCare: true });
    const discounted = await pupil('Remise', 'MALE', { karate: true, pharmacyKit: true });
    const tuition = (student, amount, extra = {}) => db.invoice.create({ data: { invoiceNumber: `${tag}-${student.firstName}`, studentId: student.id, academicYearId: year.id, title: 'Scolarité décembre', type: 'TUITION',
      billingMonth: '2026-12', amount, balance: amount - (extra.paidAmount || 0), dueDate: new Date(), ...extra } });
    const iBoy = await tuition(boy, 97000), iGirl = await tuition(girl, 97000);
    const iPaid = await tuition(paidGirl, 100000, { paidAmount: 100000, status: 'PAID' });
    const iDisc = await tuition(discounted, 10500, { grossAmount: 97000, discountAmount: 86500 });

    execFileSync('node', ['prisma/apply-fee-grid.cjs'], { env: process.env, encoding: 'utf8' });
    const grid = await db.feeGridItem.findMany({ where: { program: 'FRANCO_ARAB_BOARDING' } });
    setFeeGrid(grid);
    assert.equal(schoolFees({ gender: 'MALE' }, room).monthlyTuition, 91000, 'boys 91 000');
    assert.equal(schoolFees({ gender: 'FEMALE' }, room).monthlyTuition, 94000, 'girls 94 000');
    assert.equal(schoolFees({ gender: 'MALE', registrationKind: 'NEW' }, room).registrationFee, 160000);
    assert.equal(schoolFees({ gender: 'MALE', registrationKind: 'RENEWAL' }, room).registrationFee, 60000);
    assert.equal(feeBreakdown({ gender: 'FEMALE' }, room).monthlyLines.length, 5);
    const preschool = await db.feeGridItem.findMany({ where: { program: 'PRESCHOOL' } });
    setFeeGrid(preschool);
    const ps = { program: 'PRESCHOOL', registrationFee: 43000, reenrollmentFee: 43000, monthlyTuition: 12000 };
    assert.equal(schoolFees({}, ps).monthlyTuition, 12000);
    assert.equal(schoolFees({ transportZone: 2, eveningClasses: true }, ps).monthlyTuition, 12000 + 6000 + 10000, 'one-way transport is half price');
    assert.equal(schoolFees({ registrationKind: 'NEW' }, ps).registrationFee, 43000);

    const get = id => db.invoice.findUnique({ where: { id } });
    assert.equal((await get(iBoy.id)).amount, 91000);
    assert.equal((await get(iGirl.id)).amount, 94000, 'hair care is included for every girl');
    assert.equal((await get(iPaid.id)).amount, 100000, 'never below what was already paid');
    assert.equal((await get(iDisc.id)).amount, 10500, 'discounted invoices are left to the direction');
    assert.equal(await db.businessAudit.count({ where: { action: 'TUITION_FEE_GRID_CORRECTED', entityId: { in: [iBoy.id, iGirl.id] } } }), 2);
    execFileSync('node', ['prisma/apply-fee-grid.cjs'], { env: process.env, encoding: 'utf8' });
    assert.equal(await db.feeGridItem.count({ where: { program: 'FRANCO_ARAB_BOARDING' } }), grid.length, 'runs once');

    const service = new FeeGridService(db);
    const admin = { userId: 'qa-grid', username: 'qa-admin', roles: ['ADMIN'] };
    await assert.rejects(service.save('PRESCHOOL', { lines: [{ kind: 'MONTHLY', label: 'Mensualité', amount: 12000, mode: 'INCLUDED' }] }, admin), /inscription/);
    await assert.rejects(service.save('PRESCHOOL', { lines: [{ kind: 'MONTHLY', label: 'Bus', amount: 5000, mode: 'OPTIONAL' }] }, admin), /reliée/);
    const lines = preschool.map(({ kind, label, amount, mode, gender, optionKey }) => ({ kind, label, amount: label === 'Mensualité' ? 13000 : amount, mode, gender, optionKey }));
    await service.save('PRESCHOOL', { lines }, admin);
    assert.equal(schoolFees({}, ps).monthlyTuition, 13000, 'a saved grid applies immediately');
    console.log('PASS: fee grid seeded from the information sheets, boarding tuition corrected safely, grid edits validated and applied');
  } finally {
    await db.businessAudit.deleteMany({ where: { OR: [{ actorId: 'qa-grid' }, { action: 'TUITION_FEE_GRID_CORRECTED', details: { contains: tag } }] } });
    await db.student.deleteMany({ where: { id: { in: ids.students } } });
    await db.classroom.deleteMany({ where: { id: { in: ids.classes } } });
    await db.academicYear.deleteMany({ where: { id: { in: ids.years } } });
    await db.feeGridItem.deleteMany({});
    await db.$executeRawUnsafe('DELETE FROM "_AppDataMigration" WHERE name = ANY($1)', MARKERS).catch(() => undefined);
    await db.$disconnect();
  }
})().catch(error => { console.error(error); process.exit(1); });

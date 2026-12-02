const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { FinancesService } = require('../dist/src/finances/finances.service');
const { MonthlyBillingService } = require('../dist/src/finances/monthly-billing.service');

(async () => {
  if (!process.env.DATABASE_URL?.includes('_test')) throw Error('Isolated test database required');
  const db = new PrismaClient();
  let enabled = true;
  const service = new MonthlyBillingService(db, new FinancesService(db), { isEnabled: () => enabled });
  const tag = 'QA-MB-' + randomUUID().slice(0, 8);
  const admin = { userId: 'qa-admin', username: 'qa', firstName: 'QA', lastName: 'Admin', roles: ['ADMIN'] };
  const ids = { students: [], classes: [], years: [], runs: [] };
  const started = new Date();
  try {
    const year = await db.academicYear.findFirst({ where: { isCurrent: true } }) || await db.academicYear.create({ data: { name: tag, startDate: new Date('2026-09-01'), endDate: new Date('2027-06-30') } });
    if (year.name === tag) ids.years.push(year.id);
    const start = year.startDate;
    const month = offset => { const d = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + offset, 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; };
    const a = await db.classroom.create({ data: { name: tag + ' A', level: 'CP', academicYearId: year.id, monthlyTuition: 20000 } });
    const b = await db.classroom.create({ data: { name: tag + ' B', level: 'CE1', academicYearId: year.id, monthlyTuition: 25000 } });
    ids.classes.push(a.id, b.id);
    const pupil = async (name, classroomId, enrolledOn = start) => {
      const student = await db.student.create({ data: { matricule: `${tag}-${name}`, firstName: name, lastName: tag, gender: 'MALE', dateOfBirth: new Date('2018-01-01'),
        enrollments: { create: { classroomId, academicYearId: year.id, enrollmentDate: enrolledOn } } } });
      ids.students.push(student.id); return student;
    };
    await pupil('Un', a.id); await pupil('Deux', a.id); await pupil('Trois', b.id);
    await pupil('Tard', b.id, new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 5, 1)));

    // Manual generation for all classes: preview writes nothing, then creates, then never twice.
    const target = month(1);
    const preview = await service.generateAll({ billingMonth: target, preview: true }, admin);
    const mine = rows => [a.id, b.id].map(id => rows.classes.find(row => row.id === id));
    assert.deepEqual(mine(preview).map(row => row.toCreate), [2, 1], 'pupil enrolled later is not billed');
    assert.equal(await db.invoice.count({ where: { studentId: { in: ids.students } } }), 0, 'preview writes nothing');
    const done = await service.generateAll({ billingMonth: target }, admin);
    ids.runs.push(done.runId);
    assert.deepEqual(mine(done).map(row => row.created), [2, 1]);
    const invoices = await db.invoice.findMany({ where: { studentId: { in: ids.students } } });
    assert.deepEqual(invoices.map(i => i.amount).sort(), [20000, 20000, 25000]);
    assert.ok(invoices.every(i => i.billingMonth === target && i.dueDate.toISOString().slice(0, 10) === `${target}-01`), 'due on the 1st by default');
    const again = await service.generateAll({ billingMonth: target }, admin);
    ids.runs.push(again.runId);
    assert.deepEqual(mine(again).map(row => row.created), [0, 0], 'never billed twice');
    await assert.rejects(service.generateAll({ billingMonth: month(-2) }, admin), /en dehors de l’année scolaire/);

    // Automatic run: nothing before the chosen day, once on/after it, never when the module is off.
    await db.appSetting.deleteMany({ where: { key: { in: ['tuitionAuto.day', 'tuitionAuto.dueDay'] } } });
    const base = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1)); // bills month(2)
    const on = day => new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), day, 8));
    await db.tuitionBillingRun.deleteMany({ where: { autoKey: `AUTO:${month(2)}` } });
    assert.equal(await service.tick(on(29)), null, 'not before the 30th');
    enabled = false;
    assert.equal(await service.tick(on(30)), null, 'module switched off');
    enabled = true;
    const auto = await service.tick(on(30));
    ids.runs.push(auto.runId);
    assert.equal(auto.billingMonth, month(2));
    assert.deepEqual(mine(auto).map(row => row.created), [2, 1]);
    assert.equal(await service.tick(on(31)), null, 'only once per month');
    const run = await db.tuitionBillingRun.findUnique({ where: { id: auto.runId } });
    assert.equal(run.trigger, 'AUTO'); assert.equal(run.status, 'DONE'); assert.equal(run.actorName, 'Génération automatique');

    // Settings: day and due day are checked and used.
    await assert.rejects(service.saveSettings({ day: 5, dueDay: 1 }, admin), /entre le 20 et le 31/);
    const settings = await service.saveSettings({ day: 28, dueDay: 5 }, admin);
    assert.deepEqual([settings.day, settings.dueDay], [28, 5]);
    console.log('PASS: monthly tuition is generated for every class (manual with preview, automatic once at the end of the month)');
  } finally {
    await db.invoice.deleteMany({ where: { OR: [{ studentId: { in: ids.students } }, { createdAt: { gte: started }, createdById: { in: ['qa-admin', 'system'] } }] } });
    await db.tuitionBillingRun.deleteMany({ where: { OR: [{ id: { in: ids.runs.filter(Boolean) } }, { createdAt: { gte: started } }] } });
    await db.appSetting.deleteMany({ where: { key: { in: ['tuitionAuto.day', 'tuitionAuto.dueDay'] } } });
    await db.student.deleteMany({ where: { id: { in: ids.students } } });
    await db.classroom.deleteMany({ where: { id: { in: ids.classes } } });
    await db.academicYear.deleteMany({ where: { id: { in: ids.years } } });
    await db.$disconnect();
  }
})().catch(error => { console.error(error); process.exit(1); });

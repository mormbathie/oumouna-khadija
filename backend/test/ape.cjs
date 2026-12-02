const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const ExcelJS = require('exceljs');
const { PrismaClient } = require('@prisma/client');
const { ApeService } = require('../dist/src/ape/ape.service');

(async () => {
  if (!process.env.DATABASE_URL?.includes('_test')) throw Error('Isolated test database required');
  const db = new PrismaClient();
  const service = new ApeService(db);
  const tag = 'QA-APE-' + randomUUID().slice(0, 8);
  const actor = { userId: 'qa-ape', username: 'qa-ape', firstName: 'Trésorière', lastName: 'APE', roles: ['ASSOCIATION_PARENTS'] };
  const ids = { students: [], parents: [], classes: [], years: [] };
  let yearId, previousFee;
  try {
    const year = await db.academicYear.findFirst({ where: { isCurrent: true } }) || await db.academicYear.create({ data: { name: tag, startDate: new Date('2026-09-01'), endDate: new Date('2027-06-30') } });
    if (year.name === tag) ids.years.push(year.id);
    yearId = year.id;
    previousFee = await db.appSetting.findUnique({ where: { key: `ape.contribution.${year.id}` } });
    const room = await db.classroom.create({ data: { name: tag, level: 'CP', academicYearId: year.id } });
    ids.classes.push(room.id);
    const family = async (name, children) => {
      const parent = await db.parent.create({ data: { firstName: name, lastName: tag, phone: '77' + Math.floor(Math.random() * 1e7) } });
      ids.parents.push(parent.id);
      for (const child of children) {
        const student = await db.student.create({ data: { matricule: `${tag}-${name}-${child}`, firstName: child, lastName: tag, gender: 'MALE', dateOfBirth: new Date('2018-01-01'), parentId: parent.id,
          enrollments: { create: { classroomId: room.id, academicYearId: year.id } } } });
        ids.students.push(student.id);
      }
      return parent;
    };
    const diop = await family('Diop', ['Awa', 'Omar']);
    const fall = await family('Fall', ['Ali']);
    const none = await db.parent.create({ data: { firstName: 'Sans', lastName: tag, phone: '770000000' } });
    ids.parents.push(none.id);

    await service.setAmount({ academicYearId: year.id, amount: 10000 }, actor);
    let data = await service.summary(year.id);
    const mine = () => data.families.filter(f => ids.parents.includes(f.parentId));
    assert.deepEqual(mine().map(f => f.name).sort(), [`Diop ${tag}`, `Fall ${tag}`], 'one family per parent with enrolled children');
    assert.equal(mine().find(f => f.parentId === diop.id).children.length, 2, 'two children, one contribution');

    const receipt = await service.createContribution({ parentId: diop.id, academicYearId: year.id, amount: 6000, paidOn: '2026-11-05', paymentMethod: 'WAVE' }, actor);
    assert.match(receipt.number, /^APE-2026-/);
    assert.equal(receipt.remaining, 4000);
    await assert.rejects(service.createContribution({ parentId: diop.id, academicYearId: year.id, amount: 5000, paidOn: '2026-11-06' }, actor), /il reste 4/);
    await service.createContribution({ parentId: diop.id, academicYearId: year.id, amount: 4000, paidOn: '2026-11-06' }, actor);
    await assert.rejects(service.createContribution({ parentId: none.id, academicYearId: year.id, amount: 1000, paidOn: '2026-11-06' }, actor), /Famille introuvable/);
    const fallPay = await service.createContribution({ parentId: fall.id, academicYearId: year.id, amount: 3000, paidOn: '2026-11-07' }, actor);
    data = await service.summary(year.id);
    assert.deepEqual(Object.fromEntries(mine().map(f => [f.parentId, f.status])), { [diop.id]: 'PAID', [fall.id]: 'PARTIAL' });

    await service.cancelContribution(fallPay.id, 'Erreur de saisie', actor);
    await assert.rejects(service.cancelContribution(fallPay.id, 'Encore', actor), /déjà annulée/);
    const spent = await service.createEntry({ direction: 'OUT', label: tag + ' Fête de fin d’année', amount: 2500, date: '2026-11-20' }, actor);
    await assert.rejects(service.createEntry({ direction: 'OUT', label: '', amount: 2500, date: '2026-11-20' }, actor), /libellé est obligatoire/);
    data = await service.summary(year.id);
    assert.equal(mine().find(f => f.parentId === fall.id).status, 'UNPAID', 'cancelled contribution no longer counts');
    assert.ok(data.entries.some(e => e.id === spent.id));

    // The association's cash never reaches the school's books.
    assert.equal(await db.invoice.count({ where: { studentId: { in: ids.students } } }), 0);
    assert.equal(await db.payment.count({ where: { invoice: { studentId: { in: ids.students } } } }), 0);

    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(await service.workbook(year.id));
    assert.deepEqual(wb.worksheets.map(s => s.name), ['Cotisations', 'Caisse APE']);
    const rows = []; wb.worksheets[0].eachRow(row => rows.push(row.getCell(1).value));
    assert.ok(rows.includes(`Diop ${tag}`));
    await service.cancelEntry(spent.id, 'Test', actor);
    console.log('PASS: APE families, contribution per family and year, overpayment refused, cancellation, separate cash, Excel');
  } finally {
    await db.apeContribution.deleteMany({ where: { parentId: { in: ids.parents } } });
    await db.apeEntry.deleteMany({ where: { label: { startsWith: tag } } });
    if (yearId) { if (previousFee) await db.appSetting.update({ where: { key: previousFee.key }, data: { value: previousFee.value } }); else await db.appSetting.deleteMany({ where: { key: `ape.contribution.${yearId}` } }); }
    await db.student.deleteMany({ where: { id: { in: ids.students } } });
    await db.parent.deleteMany({ where: { id: { in: ids.parents } } });
    await db.classroom.deleteMany({ where: { id: { in: ids.classes } } });
    await db.academicYear.deleteMany({ where: { id: { in: ids.years } } });
    await db.$disconnect();
  }
})().catch(error => { console.error(error); process.exit(1); });

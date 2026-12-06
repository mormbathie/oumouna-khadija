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
  let yearId, previousFee, previousFund;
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

    // 1 000 F per child by default: a parent of two pupils owes two contributions.
    previousFund = await db.appSetting.findUnique({ where: { key: `ape.fund.${year.id}` } });
    await db.appSetting.deleteMany({ where: { key: { in: [`ape.contribution.${year.id}`, `ape.fund.${year.id}`] } } });
    let data = await service.summary(year.id);
    const mine = () => data.families.filter(f => ids.parents.includes(f.parentId));
    const of = id => mine().find(f => f.parentId === id);
    assert.equal(data.amount, 1000, 'body lotion and shower gel: 1 000 F per child');
    assert.equal(data.fundAmount, 1000, 'association fund: 1 000 F per parent');
    assert.deepEqual(mine().map(f => f.name).sort(), [`Diop ${tag}`, `Fall ${tag}`], 'one family per parent with enrolled children');
    assert.equal(of(diop.id).due, 3000, 'two children + the parent');
    assert.equal(of(fall.id).due, 2000);
    const [awa, omar] = of(diop.id).children.map(child => child.id);
    const ali = of(fall.id).children[0].id;

    const receipt = await service.createContribution({ parentId: diop.id, studentIds: [awa], academicYearId: year.id, paidOn: '2026-11-05', paymentMethod: 'WAVE' }, actor);
    assert.match(receipt.number, /^APE-2026-/);
    assert.equal(receipt.amount, 1000);
    data = await service.summary(year.id);
    assert.equal(of(diop.id).status, 'PARTIAL');
    assert.deepEqual(of(diop.id).children.map(child => child.status), ['PAID', 'UNPAID']);
    assert.equal(of(diop.id).fund.status, 'UNPAID');
    // The parent's fund alone, then refused a second time.
    const fundOnly = await service.createContribution({ parentId: diop.id, studentIds: [], includeFund: true, academicYearId: year.id, paidOn: '2026-11-05' }, actor);
    assert.equal(fundOnly.amount, 1000); assert.equal(fundOnly.rows[0].studentId, null);
    await assert.rejects(service.createContribution({ parentId: diop.id, studentIds: [], includeFund: true, academicYearId: year.id, paidOn: '2026-11-05' }, actor), /caisse de l’APE est déjà payée/);
    await assert.rejects(service.createContribution({ parentId: diop.id, studentIds: [awa, omar], academicYearId: year.id, paidOn: '2026-11-06' }, actor), /déjà payée pour : Awa/);
    await assert.rejects(service.createContribution({ parentId: diop.id, studentIds: [ali], academicYearId: year.id, paidOn: '2026-11-06' }, actor), /n’est pas un élève inscrit de cette famille/);
    await assert.rejects(service.createContribution({ parentId: diop.id, studentIds: [], academicYearId: year.id, paidOn: '2026-11-06' }, actor), /Choisissez/);
    await assert.rejects(service.createContribution({ parentId: none.id, studentIds: [awa], academicYearId: year.id, paidOn: '2026-11-06' }, actor), /Famille introuvable/);
    // Several children at once: one receipt, one line per child.
    await service.setAmount({ academicYearId: year.id, amount: 1500 }, actor);
    const both = await service.createContribution({ parentId: diop.id, studentIds: [omar], academicYearId: year.id, paidOn: '2026-11-06' }, actor);
    assert.equal(both.amount, 1500);
    const awaTopUp = await service.createContribution({ parentId: diop.id, studentIds: [awa], academicYearId: year.id, paidOn: '2026-11-06' }, actor);
    assert.equal(awaTopUp.amount, 500, 'only what is still due for the child');
    await service.setAmount({ academicYearId: year.id, amount: 1000 }, actor);
    const fallPay = await service.createContribution({ parentId: fall.id, studentIds: [ali], includeFund: true, academicYearId: year.id, paidOn: '2026-11-07' }, actor);
    assert.equal(fallPay.amount, 2000, 'fund and child on one receipt');
    assert.equal(fallPay.rows.length, 2);
    data = await service.summary(year.id);
    assert.deepEqual(Object.fromEntries(mine().map(f => [f.parentId, f.status])), { [diop.id]: 'PAID', [fall.id]: 'PAID' });

    // A parent sees the contribution of his own children only.
    const account = await db.user.create({ data: { keycloakId: `${tag}-p`, username: `${tag}-p`, email: `${tag}-p@qa.test`, firstName: 'Diop', lastName: tag, role: 'PARENT', roles: ['PARENT'], parentId: diop.id } });
    ids.users = [account.id];
    const view = await service.forParent({ userId: account.keycloakId, roles: ['PARENT'] });
    assert.equal(view.year.id, year.id);
    {
      assert.deepEqual(view.children.map(child => child.id).sort(), [awa, omar].sort());
      assert.ok(view.children.every(child => child.status === 'PAID' && child.receipts.length >= 1));
      assert.equal(view.fund.status, 'PAID'); assert.equal(view.due, 3000);
      assert.ok(!JSON.stringify(view).includes(`Fall ${tag}`), 'no other family');
    }

    for (const row of fallPay.rows) await service.cancelContribution(row.id, 'Erreur de saisie', actor);
    await assert.rejects(service.cancelContribution(fallPay.rows[0].id, 'Encore', actor), /déjà annulée/);
    const spent = await service.createEntry({ direction: 'OUT', label: tag + ' Fête de fin d’année', amount: 2500, date: '2026-11-20' }, actor);
    await assert.rejects(service.createEntry({ direction: 'OUT', label: '', amount: 2500, date: '2026-11-20' }, actor), /libellé est obligatoire/);
    data = await service.summary(year.id);
    assert.equal(of(fall.id).status, 'UNPAID', 'cancelled contribution no longer counts');
    assert.ok(data.entries.some(e => e.id === spent.id));

    // The association's cash never reaches the school's books.
    assert.equal(await db.invoice.count({ where: { studentId: { in: ids.students } } }), 0);
    assert.equal(await db.payment.count({ where: { invoice: { studentId: { in: ids.students } } } }), 0);

    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(await service.workbook(year.id));
    assert.deepEqual(wb.worksheets.map(s => s.name), ['Cotisations', 'Caisse APE']);
    const rows = []; wb.worksheets[0].eachRow(row => rows.push(row.getCell(3).value));
    assert.ok(rows.includes(`Lait de corps et gel douche — Awa ${tag}`) && rows.includes('Caisse de l’APE (par parent)'), 'one line per pupil and one per parent');
    await service.cancelEntry(spent.id, 'Test', actor);
    console.log('PASS: APE body lotion and shower gel per child and fund per parent (1 000 F each by default), already paid child refused, parent sees only his children, cancellation, separate cash, Excel');
  } finally {
    await db.apeContribution.deleteMany({ where: { parentId: { in: ids.parents } } });
    if (ids.users) await db.user.deleteMany({ where: { id: { in: ids.users } } });
    await db.apeEntry.deleteMany({ where: { label: { startsWith: tag } } });
    if (yearId) { if (previousFund) await db.appSetting.upsert({ where: { key: previousFund.key }, create: { key: previousFund.key, value: previousFund.value }, update: { value: previousFund.value } }); else await db.appSetting.deleteMany({ where: { key: `ape.fund.${yearId}` } }); }
    if (yearId) { if (previousFee) await db.appSetting.update({ where: { key: previousFee.key }, data: { value: previousFee.value } }); else await db.appSetting.deleteMany({ where: { key: `ape.contribution.${yearId}` } }); }
    await db.student.deleteMany({ where: { id: { in: ids.students } } });
    await db.parent.deleteMany({ where: { id: { in: ids.parents } } });
    await db.classroom.deleteMany({ where: { id: { in: ids.classes } } });
    await db.academicYear.deleteMany({ where: { id: { in: ids.years } } });
    await db.$disconnect();
  }
})().catch(error => { console.error(error); process.exit(1); });

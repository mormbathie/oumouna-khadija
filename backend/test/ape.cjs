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
  let yearId, previousFee, previousFund, previousStart, previousBoardersOnly;
  try {
    const year = await db.academicYear.findFirst({ where: { isCurrent: true } }) || await db.academicYear.create({ data: { name: tag, startDate: new Date('2026-09-01'), endDate: new Date('2027-06-30') } });
    if (year.name === tag) ids.years.push(year.id);
    yearId = year.id;
    previousFee = await db.appSetting.findUnique({ where: { key: `ape.contribution.${year.id}` } });
    const room = await db.classroom.create({ data: { name: tag, level: 'CP', academicYearId: year.id } });
    ids.classes.push(room.id);
    const family = async (name, children, dayPupils = []) => {
      const parent = await db.parent.create({ data: { firstName: name, lastName: tag, phone: '77' + Math.floor(Math.random() * 1e7) } });
      ids.parents.push(parent.id);
      for (const child of [...children, ...dayPupils]) {
        const student = await db.student.create({ data: { matricule: `${tag}-${name}-${child}`, firstName: child, lastName: tag, gender: 'MALE', dateOfBirth: new Date('2018-01-01'), parentId: parent.id, isBoarder: children.includes(child),
          enrollments: { create: { classroomId: room.id, academicYearId: year.id } } } });
        ids.students.push(student.id);
      }
      return parent;
    };
    const diop = await family('Diop', ['Awa', 'Omar'], ['Externe']);
    const diopDayPupil = ids.students.at(-1);
    // A family with day pupils only: the parent still pays the fund, no body lotion and shower gel.
    const ndiaye = await family('Ndiaye', [], ['Moussa']);
    const dayPupil = ids.students.at(-1);
    const fall = await family('Fall', ['Ali']);
    const none = await db.parent.create({ data: { firstName: 'Sans', lastName: tag, phone: '770000000' } });
    ids.parents.push(none.id);

    // 1 000 F per child and per month by default, 1 000 F per parent and per month.
    previousFund = await db.appSetting.findUnique({ where: { key: `ape.fund.${year.id}` } });
    previousStart = await db.appSetting.findUnique({ where: { key: `ape.startMonth.${year.id}` } });
    await db.appSetting.deleteMany({ where: { key: { in: [`ape.contribution.${year.id}`, `ape.fund.${year.id}`, `ape.startMonth.${year.id}`] } } });
    // Every parent contributes in this first part (the school's setting « parents d'internes seulement » is checked at the end).
    previousBoardersOnly = await db.appSetting.findUnique({ where: { key: 'ape.boardersOnly' } });
    await db.appSetting.upsert({ where: { key: 'ape.boardersOnly' }, create: { key: 'ape.boardersOnly', value: 'false' }, update: { value: 'false' } });
    let data = await service.summary(year.id);
    const first = `${year.startDate.getUTCFullYear()}-${String(year.startDate.getUTCMonth() + 1).padStart(2, '0')}`;
    const last = `${year.endDate.getUTCFullYear()}-${String(year.endDate.getUTCMonth() + 1).padStart(2, '0')}`;
    const defaultStart = first > '2026-12' ? first : '2026-12';
    assert.equal(data.startMonth, defaultStart <= last ? defaultStart : first, 'monthly contributions start in December 2026');
    assert.ok(!data.months.some(month => month.key === '2026-11') && !data.yearMonths.includes('2026-11'), 'November 2026 is never a contribution month');
    // The board may choose the first month, never before December 2026.
    data = await service.setAmount({ academicYearId: year.id, startMonth: data.startMonth }, actor);
    assert.equal(data.startMonth, defaultStart);
    if (first < '2026-12') await assert.rejects(service.setAmount({ academicYearId: year.id, startMonth: '2026-11' }, actor), /Premier mois invalide/);
    await assert.rejects(service.setAmount({ academicYearId: year.id, startMonth: '1999-01' }, actor), /Premier mois invalide/);
    const [m1, m2] = data.months.map(month => month.key);
    assert.equal(data.months.at(-1).key, last);
    assert.equal(data.months[0].label, `${['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'][Number(m1.slice(5)) - 1]} ${m1.slice(0, 4)}`);
    const mine = () => data.families.filter(f => ids.parents.includes(f.parentId));
    const of = id => mine().find(f => f.parentId === id);
    assert.equal(data.amount, 1000, 'body lotion and shower gel: 1 000 F per child and per month');
    assert.equal(data.fundAmount, 1000, 'association fund: 1 000 F per parent and per month');
    assert.deepEqual(mine().map(f => f.name).sort(), [`Diop ${tag}`, `Fall ${tag}`, `Ndiaye ${tag}`], 'one family per parent with enrolled children, boarders or not');
    assert.equal(of(diop.id).due, 3000, 'two boarders + the parent, each month (the day pupil is not claimed)');
    assert.deepEqual(of(ndiaye.id).children, [], 'day pupils are never claimed for body lotion and shower gel');
    assert.equal(of(ndiaye.id).due, 1000, 'every parent pays the fund');
    await assert.rejects(service.createContribution({ academicYearId: year.id, paidOn: '2026-11-05', parentId: diop.id, studentIds: [diopDayPupil], months: [m1] }, actor), /interne/);
    const ndiayeFund = await service.createContribution({ academicYearId: year.id, paidOn: '2026-11-05', parentId: ndiaye.id, studentIds: [], includeFund: true, months: [m1] }, actor);
    assert.equal(ndiayeFund.amount, 1000);
    const ndiayeBatch = await service.createBatch({ academicYearId: year.id, paidOn: '2026-11-05', parentIds: [ndiaye.id], months: [m2] }, actor);
    assert.equal(ndiayeBatch.amount, 1000, 'a batch claims the fund only for a family of day pupils');
    assert.ok(ndiayeBatch.receipts.every(receipt => receipt.rows.every(row => !row.studentId)));
    assert.equal(of(fall.id).due, 2000);
    const [awa, omar] = of(diop.id).children.map(child => child.id);
    const ali = of(fall.id).children[0].id;

    const pay = (body) => service.createContribution({ academicYearId: year.id, paidOn: '2026-11-05', ...body }, actor);
    const receipt = await pay({ parentId: diop.id, studentIds: [awa], months: [m1], paymentMethod: 'WAVE' });
    assert.match(receipt.number, /^APE-2026-/);
    assert.equal(receipt.amount, 1000);
    assert.equal(receipt.rows[0].month, m1);
    data = await service.summary(year.id, m1);
    assert.equal(data.month, m1);
    assert.equal(of(diop.id).status, 'PARTIAL');
    assert.deepEqual(of(diop.id).children.map(child => child.status), ['PAID', 'UNPAID']);
    assert.equal(of(diop.id).fund.status, 'UNPAID');
    data = await service.summary(year.id, m2);
    assert.deepEqual(of(diop.id).children.map(child => child.status), ['UNPAID', 'UNPAID'], 'each month is due again');
    // The parent's fund alone, then refused a second time for the same month.
    const fundOnly = await pay({ parentId: diop.id, studentIds: [], includeFund: true, months: [m1] });
    assert.equal(fundOnly.amount, 1000); assert.equal(fundOnly.rows[0].studentId, null);
    await assert.rejects(pay({ parentId: diop.id, studentIds: [], includeFund: true, months: [m1] }), /caisse de l’APE est déjà payée/);
    await assert.rejects(pay({ parentId: diop.id, studentIds: [awa], months: [m1] }), /déjà payée pour : Awa/);
    await assert.rejects(pay({ parentId: diop.id, studentIds: [ali], months: [m1] }), /n’est pas un élève interne inscrit de cette famille/);
    await assert.rejects(pay({ parentId: diop.id, studentIds: [], months: [m1] }), /Choisissez/);
    await assert.rejects(pay({ parentId: diop.id, studentIds: [omar] }), /mois payés/);
    await assert.rejects(pay({ parentId: diop.id, studentIds: [omar], months: ['1999-01'] }), /hors de la période/);
    await assert.rejects(pay({ parentId: none.id, studentIds: [awa], months: [m1] }), /Famille introuvable/);
    // Amount raised: only what is still due for the month.
    await service.setAmount({ academicYearId: year.id, amount: 1500 }, actor);
    const awaTopUp = await pay({ parentId: diop.id, studentIds: [awa], months: [m1] });
    assert.equal(awaTopUp.amount, 500, 'only what is still due for the child');
    // Several children and months at once: one receipt, one line per child and month, what is paid is skipped.
    const several = await pay({ parentId: diop.id, studentIds: [awa, omar], includeFund: true, months: [m2, m1] });
    assert.deepEqual(several.rows.map(row => [row.studentName?.split(' ')[0] || 'caisse', row.month, row.amount]),
      [['Omar', m1, 1500], ['caisse', m2, 1000], ['Awa', m2, 1500], ['Omar', m2, 1500]]);
    assert.equal(several.amount, 5500);
    assert.equal(several.alreadyPaid.length, 2, 'fund and Awa already paid for the first month');
    await service.setAmount({ academicYearId: year.id, amount: 1000 }, actor);
    data = await service.summary(year.id, m2);
    assert.equal(of(diop.id).status, 'PAID');

    // Recorded before monthly contributions (no month): counts for the first month.
    await db.apeContribution.create({ data: { number: `${tag}-OLD`, parentId: fall.id, parentName: `Fall ${tag}`, studentId: ali, studentName: `Ali ${tag}`, academicYearId: year.id,
      amount: 1000, paidOn: new Date('2026-11-03T12:00:00Z'), paymentMethod: 'CASH', actorId: 'x', actorName: 'x' } });
    data = await service.summary(year.id, m1);
    assert.deepEqual([of(fall.id).children[0].status, of(fall.id).fund.status, of(fall.id).status], ['PAID', 'UNPAID', 'PARTIAL']);
    assert.ok(data.contributions.some(row => row.number === `${tag}-OLD` && row.month === m1));
    const fallPay = await pay({ parentId: fall.id, studentIds: [ali], includeFund: true, months: [m2] });
    assert.equal(fallPay.amount, 2000, 'fund and child on one receipt');
    assert.equal(fallPay.rows.length, 2);
    data = await service.summary(year.id, m2);
    assert.deepEqual(Object.fromEntries(mine().map(f => [f.parentId, f.status])), { [diop.id]: 'PAID', [fall.id]: 'PAID', [ndiaye.id]: 'PAID' });
    assert.equal(of(diop.id).children[0].months[m1], 1500);

    // A parent sees the contribution of his own children only, month by month.
    const account = await db.user.create({ data: { keycloakId: `${tag}-p`, username: `${tag}-p`, email: `${tag}-p@qa.test`, firstName: 'Diop', lastName: tag, role: 'PARENT', roles: ['PARENT'], parentId: diop.id } });
    ids.users = [account.id];
    const view = await service.forParent({ userId: account.keycloakId, roles: ['PARENT'] });
    assert.equal(view.year.id, year.id);
    {
      assert.deepEqual(view.children.map(child => child.id).sort(), [awa, omar].sort());
      assert.ok(view.children.every(child => child.receipts.length >= 1 && child.receipts.every(row => row.monthLabel)));
      assert.equal(view.fund.receipts.length, 2);
      assert.deepEqual(view.monthsDue.map(row => row.month), data.months.filter(month => month.due).map(month => month.key));
      assert.ok(!JSON.stringify(view).includes(`Fall ${tag}`), 'no other family');
    }

    // A guardian's account (not the main responsible): sees what the main responsible owes, owes nothing himself.
    const mother = await db.parent.create({ data: { firstName: 'Mère', lastName: tag, phone: '77' + Math.floor(Math.random() * 1e7) } });
    ids.parents.push(mother.id);
    await db.studentGuardian.create({ data: { studentId: awa, parentId: mother.id, relation: 'Mère' } });
    const motherAccount = await db.user.create({ data: { keycloakId: `${tag}-m`, username: `${tag}-m`, email: `${tag}-m@qa.test`, firstName: 'Mère', lastName: tag, role: 'PARENT', roles: ['PARENT'], parentId: mother.id } });
    ids.users.push(motherAccount.id);
    const guardianView = await service.forParent({ userId: motherAccount.keycloakId, roles: ['PARENT'] });
    assert.equal(guardianView.payer, `Diop ${tag}`);
    assert.equal(guardianView.isPayer, false);
    assert.equal(guardianView.fund.receipts.length, 2, 'the main responsible’s fund, not a fund of her own');
    data = await service.summary(year.id, m1);
    assert.ok(!mine().some(f => f.parentId === mother.id), 'a guardian is not a family of her own');

    // Lists: the board splits the families between the people who collect.
    const collectorA = await db.user.create({ data: { keycloakId: `${tag}-ca`, username: `${tag}-ca`, email: `${tag}-ca@qa.test`, firstName: 'Awa', lastName: `Collecte ${tag}`, role: 'ASSOCIATION_PARENTS', roles: ['ASSOCIATION_PARENTS'] } });
    const collectorB = await db.user.create({ data: { keycloakId: `${tag}-cb`, username: `${tag}-cb`, email: `${tag}-cb@qa.test`, firstName: 'Binta', lastName: `Collecte ${tag}`, role: 'ASSOCIATION_PARENTS', roles: ['ASSOCIATION_PARENTS'] } });
    ids.users.push(collectorA.id, collectorB.id);
    assert.ok((await service.collectors()).some(row => row.id === collectorA.keycloakId && row.name === `Awa Collecte ${tag}`));
    await service.assign({ parentIds: [diop.id, fall.id], collectorId: collectorA.keycloakId }, actor);
    await service.assign({ parentIds: [fall.id], collectorId: collectorB.keycloakId }, actor);
    await assert.rejects(service.assign({ parentIds: [fall.id], collectorId: 'nobody' }, actor), /bureau de l’APE/);
    data = await service.summary(year.id, m1, { userId: collectorA.keycloakId });
    assert.equal(data.me, collectorA.keycloakId);
    assert.deepEqual([of(diop.id).collector?.id, of(fall.id).collector?.name], [collectorA.keycloakId, `Binta Collecte ${tag}`]);
    await service.assign({ parentIds: [diop.id], collectorId: null }, actor);
    data = await service.summary(year.id, m1);
    assert.equal(of(diop.id).collector, null);

    // Even split between the collectors, alphabetical blocks; preview saves nothing.
    const pair = [collectorA.keycloakId, collectorB.keycloakId];
    const preview = await service.distribute({ academicYearId: year.id, collectorIds: pair, preview: true }, actor);
    assert.equal(preview.plan.reduce((sum, row) => sum + row.count, 0), preview.families);
    assert.ok(Math.abs(preview.plan[0].count - preview.plan[1].count) <= 1, 'even split');
    assert.equal(await db.apeAssignment.count({ where: { parentId: diop.id } }), 0, 'preview saves nothing');
    const split = await service.distribute({ academicYearId: year.id, collectorIds: pair }, actor);
    assert.equal(await db.apeAssignment.count({ where: { collectorId: { in: pair } } }), split.families);
    const [diopList, fallList] = await Promise.all([diop.id, fall.id].map(id => db.apeAssignment.findUnique({ where: { parentId: id } })));
    assert.ok(diopList && fallList && pair.indexOf(diopList.collectorId) <= pair.indexOf(fallList.collectorId), 'alphabetical blocks (Diop before Fall)');
    await assert.rejects(service.distribute({ academicYearId: year.id, collectorIds: pair, onlyUnassigned: true }, actor), /Aucune famille à répartir/);
    await assert.rejects(service.distribute({ academicYearId: year.id, collectorIds: ['nobody'] }, actor), /Aucun membre du bureau/);

    // Batch: everything still due by the chosen families for the month, one receipt per family.
    const batch = await service.createBatch({ parentIds: [diop.id, fall.id], months: [m1], academicYearId: year.id, paidOn: '2026-11-08', paymentMethod: 'CASH' }, actor);
    assert.deepEqual(batch.receipts.map(r => [r.parentName, r.amount]), [[`Fall ${tag}`, 1000]], 'Fall still owed the fund; Diop was up to date');
    assert.deepEqual(batch.skipped, [`Diop ${tag}`]);
    await assert.rejects(service.createBatch({ parentIds: [diop.id, fall.id], months: [m1], academicYearId: year.id, paidOn: '2026-11-08' }, actor), /Rien à encaisser/);
    await assert.rejects(service.createBatch({ parentIds: [], months: [m1], academicYearId: year.id, paidOn: '2026-11-08' }, actor), /au moins une famille/);
    data = await service.summary(year.id, m1);
    assert.equal(of(fall.id).status, 'PAID');

    for (const row of fallPay.rows) await service.cancelContribution(row.id, 'Erreur de saisie', actor);
    await assert.rejects(service.cancelContribution(fallPay.rows[0].id, 'Encore', actor), /déjà annulée/);
    const spent = await service.createEntry({ direction: 'OUT', label: tag + ' Fête de fin d’année', amount: 2500, date: '2026-11-20' }, actor);
    await assert.rejects(service.createEntry({ direction: 'OUT', label: '', amount: 2500, date: '2026-11-20' }, actor), /libellé est obligatoire/);
    data = await service.summary(year.id, m2);
    assert.equal(of(fall.id).status, 'UNPAID', 'cancelled contribution no longer counts');
    assert.ok(data.entries.some(e => e.id === spent.id));

    // The association's cash never reaches the school's books.
    assert.equal(await db.invoice.count({ where: { studentId: { in: ids.students } } }), 0);
    assert.equal(await db.payment.count({ where: { invoice: { studentId: { in: ids.students } } } }), 0);

    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(await service.workbook(year.id));
    assert.deepEqual(wb.worksheets.map(s => s.name), ['Cotisations', 'Caisse APE']);
    const rows = []; wb.worksheets[0].eachRow(row => rows.push(row.getCell(3).value));
    assert.ok(rows.includes(`Lait de corps et gel douche — Awa ${tag}`) && rows.includes('Caisse de l’APE (par parent)'), 'one line per pupil and one per parent');
    assert.equal(wb.worksheets[0].getRow(6).cellCount, 6 + data.months.length, 'one column per month');
    await service.cancelEntry(spent.id, 'Test', actor);
    // One-off correction: November 2026 and month-less contributions belong to December 2026.
    const migYear = await db.academicYear.create({ data: { name: tag + '-mig', startDate: new Date('2026-09-01'), endDate: new Date('2027-07-31'), isCurrent: false } });
    ids.years.push(migYear.id);
    const migRow = (number, month) => db.apeContribution.create({ data: { number: `${tag}-${number}`, parentId: diop.id, parentName: 'x', academicYearId: migYear.id, month, amount: 1000, paidOn: new Date('2026-12-02T12:00:00Z'), paymentMethod: 'CASH', actorId: 'x', actorName: 'x' } });
    const [legacy, november, october] = [await migRow('L', null), await migRow('N', '2026-11'), await migRow('O', '2026-10')];
    const flag = await db.appSetting.findUnique({ where: { key: 'ape.migration.2026-11-to-2026-12' } });
    await db.appSetting.deleteMany({ where: { key: 'ape.migration.2026-11-to-2026-12' } });
    assert.ok(await service.moveNovemberToDecember() >= 2);
    const months = async () => (await db.apeContribution.findMany({ where: { id: { in: [legacy.id, november.id, october.id] } }, orderBy: { number: 'asc' } })).map(row => row.month);
    assert.deepEqual(await months(), ['2026-12', '2026-12', '2026-10']);
    await migRow('N2', '2026-11');
    assert.equal(await service.moveNovemberToDecember(), null, 'runs once');
    assert.equal(await db.apeContribution.count({ where: { academicYearId: migYear.id, month: '2026-11' } }), 1, 'November recorded afterwards stays November');
    // Second correction: November is not a contribution month at all. Rows go to the first month the
    // same child or fund has not fully paid (the fund already has December twice above).
    const kid = (number, studentId, cancelled) => db.apeContribution.create({ data: { number: `${tag}-${number}`, parentId: diop.id, parentName: 'x', studentId, academicYearId: migYear.id, month: '2026-11', amount: 1000, paidOn: new Date('2026-12-02T12:00:00Z'), paymentMethod: 'CASH', actorId: 'x', actorName: 'x', ...(cancelled ? { cancelledAt: new Date(), cancellationReason: 'x' } : {}) } });
    await kid('K1', awa); await kid('K2', awa); await kid('K3', omar, true);
    const flag2 = await db.appSetting.findUnique({ where: { key: 'ape.migration.2026-11-out' } });
    await db.appSetting.deleteMany({ where: { key: 'ape.migration.2026-11-out' } });
    assert.ok(await service.moveNovemberOut() >= 4);
    const monthOf = async number => (await db.apeContribution.findFirst({ where: { number: `${tag}-${number}` } })).month;
    assert.deepEqual([await monthOf('N2'), await monthOf('K1'), await monthOf('K2'), await monthOf('K3')], ['2027-01', '2026-12', '2027-01', '2026-12'],
      'fund already paid for December → January; first child row → December, second → January; cancelled → December');
    await kid('K4', awa);
    assert.equal(await service.moveNovemberOut(), null, 'runs once');
    await db.apeContribution.deleteMany({ where: { number: `${tag}-K4` } });
    // Third correction: body lotion and shower gel already paid for a day pupil are cancelled, once.
    const dayRow = await kid('D1', dayPupil);
    const boarderRow = await kid('D2', awa);
    await db.apeContribution.updateMany({ where: { id: { in: [dayRow.id, boarderRow.id] } }, data: { month: '2026-12' } });
    const flag3 = await db.appSetting.findUnique({ where: { key: 'ape.migration.hygiene-boarders-only' } });
    await db.appSetting.deleteMany({ where: { key: 'ape.migration.hygiene-boarders-only' } });
    assert.ok(await service.cancelDayPupilHygiene() >= 1);
    const after = await db.apeContribution.findMany({ where: { id: { in: [dayRow.id, boarderRow.id] } } });
    assert.match(after.find(row => row.id === dayRow.id).cancellationReason || '', /externe/, 'day pupil row cancelled with its reason');
    assert.equal(after.find(row => row.id === boarderRow.id).cancelledAt, null, 'boarder row kept');
    assert.ok(await db.businessAudit.findFirst({ where: { action: 'APE_DAY_PUPIL_HYGIENE_CANCELLED' } }), 'audited');
    const later = await kid('D3', dayPupil);
    assert.equal(await service.cancelDayPupilHygiene(), null, 'runs once');
    assert.equal((await db.apeContribution.findUnique({ where: { id: later.id } })).cancelledAt, null);
    await db.appSetting.deleteMany({ where: { key: 'ape.migration.hygiene-boarders-only' } });
    if (flag3) await db.appSetting.upsert({ where: { key: flag3.key }, create: { key: flag3.key, value: flag3.value }, update: { value: flag3.value } });
    if (flag2) await db.appSetting.upsert({ where: { key: flag2.key }, create: { key: flag2.key, value: flag2.value }, update: { value: flag2.value } });
    if (flag) await db.appSetting.upsert({ where: { key: flag.key }, create: { key: flag.key, value: flag.value }, update: { value: flag.value } });
    // Only the parents of boarders contribute (the school's setting, on by default): a family of day pupils
    // leaves the lists and the distribution, cannot pay, owes nothing; what it already paid stays.
    await db.appSetting.deleteMany({ where: { key: 'ape.boardersOnly' } });
    data = await service.summary(year.id, m1);
    assert.equal(data.boardersOnly, true, 'parents of boarders only by default');
    assert.deepEqual(mine().map(f => f.name).sort(), [`Diop ${tag}`, `Fall ${tag}`], 'the family of day pupils is not listed');
    await assert.rejects(service.createContribution({ academicYearId: year.id, paidOn: '2026-11-05', parentId: ndiaye.id, studentIds: [], includeFund: true, months: [m1] }, actor), /seuls les parents d’internes/);
    const ndiayeAccount = await db.user.create({ data: { keycloakId: `${tag}-n`, username: `${tag}-n`, email: `${tag}-n@qa.test`, firstName: 'Ndiaye', lastName: tag, role: 'PARENT', roles: ['PARENT'], parentId: ndiaye.id } });
    ids.users.push(ndiayeAccount.id);
    const ndiayeView = await service.forParent({ userId: ndiayeAccount.keycloakId, roles: ['PARENT'] });
    assert.deepEqual([ndiayeView.fund.amount, ndiayeView.fund.remaining], [0, 0], 'a parent of day pupils owes nothing');
    assert.ok(ndiayeView.fund.receipts.length >= 1, 'the fund already paid is kept');
    assert.ok(await db.apeContribution.count({ where: { parentId: ndiaye.id, cancelledAt: null } }) >= 1, 'no payment cancelled');
    console.log('PASS: APE monthly contributions: body lotion and shower gel per boarder (day pupils never claimed, their old receipts cancelled once) and fund for every parent (1 000 F each per month by default), several months on one receipt, older rows count for the first month, already paid child refused, parent sees only his children, cancellation, separate cash, Excel');
  } finally {
    if (previousBoardersOnly) await db.appSetting.upsert({ where: { key: previousBoardersOnly.key }, create: { key: previousBoardersOnly.key, value: previousBoardersOnly.value }, update: { value: previousBoardersOnly.value } });
    else await db.appSetting.deleteMany({ where: { key: 'ape.boardersOnly' } });
    await db.apeContribution.deleteMany({ where: { OR: [{ parentId: { in: ids.parents } }, { academicYearId: { in: ids.years } }] } });
    await db.apeAssignment.deleteMany({ where: { parentId: { in: ids.parents } } });
    if (ids.users) await db.user.deleteMany({ where: { id: { in: ids.users } } });
    await db.apeEntry.deleteMany({ where: { label: { startsWith: tag } } });
    if (yearId) { if (previousFund) await db.appSetting.upsert({ where: { key: previousFund.key }, create: { key: previousFund.key, value: previousFund.value }, update: { value: previousFund.value } }); else await db.appSetting.deleteMany({ where: { key: `ape.fund.${yearId}` } }); }
    if (yearId) { if (previousStart) await db.appSetting.upsert({ where: { key: previousStart.key }, create: { key: previousStart.key, value: previousStart.value }, update: { value: previousStart.value } }); else await db.appSetting.deleteMany({ where: { key: `ape.startMonth.${yearId}` } }); }
    if (yearId) { if (previousFee) await db.appSetting.update({ where: { key: previousFee.key }, data: { value: previousFee.value } }); else await db.appSetting.deleteMany({ where: { key: `ape.contribution.${yearId}` } }); }
    await db.student.deleteMany({ where: { id: { in: ids.students } } });
    await db.parent.deleteMany({ where: { id: { in: ids.parents } } });
    await db.classroom.deleteMany({ where: { id: { in: ids.classes } } });
    await db.academicYear.deleteMany({ where: { id: { in: ids.years } } });
    await db.$disconnect();
  }
})().catch(error => { console.error(error); process.exit(1); });

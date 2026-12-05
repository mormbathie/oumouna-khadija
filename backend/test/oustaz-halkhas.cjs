const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { StudentsService } = require('../dist/src/students/students.service');
const { QuranMemorizationService } = require('../dist/src/islamic/quran-memorization.service');
const { QURAN_CIRCLES } = require('../dist/src/students/quran-circles');

// The boarding oustaz: he sees and manages the pupils of his halkhas only, never the families.
(async () => {
  if (!process.env.DATABASE_URL?.includes('_test')) throw Error('Isolated test database required');
  const db = new PrismaClient();
  const tag = 'QA-OZ-' + randomUUID().slice(0, 8).toLowerCase();
  const [mine, theirs] = QURAN_CIRCLES;
  const ids = { users: [], students: [], parents: [] };
  const started = new Date();
  try {
    const oustaz = await db.user.create({ data: { keycloakId: `${tag}-o`, username: `${tag}-o`, email: `${tag}-o@qa.test`, firstName: 'Oustaz', lastName: tag, role: 'OUSTAZ', roles: ['OUSTAZ'], quranCircles: { create: { circle: mine } } } });
    ids.users.push(oustaz.id);
    const parent = await db.parent.create({ data: { firstName: 'Awa', lastName: tag, phone: '770004455' } });
    ids.parents.push(parent.id);
    const pupil = async (name, quranCircle) => { const row = await db.student.create({ data: { matricule: `${tag}-${name}`, firstName: name, lastName: tag, gender: 'MALE', dateOfBirth: new Date('2015-01-01'), parentId: parent.id, quranCircle } }); ids.students.push(row.id); return row; };
    const inMine = await pupil('Mine', mine), inTheirs = await pupil('Theirs', theirs), none = await pupil('None', null);
    const as = { userId: oustaz.keycloakId, username: oustaz.username, email: oustaz.email, firstName: 'Oustaz', lastName: tag, roles: ['OUSTAZ'] };
    const students = new StudentsService(db, {});
    const memorization = new QuranMemorizationService(db);

    // Pupils: his halkha and pupils without a halkha (to bring them in); not another oustaz's; no family, no finances.
    const seen = (await students.findAll({}, as)).filter(s => s.lastName === tag);
    assert.deepEqual(seen.map(s => s.firstName).sort(), ['Mine', 'None']);
    assert.ok(seen.every(s => s.parent === null && s.invoices === undefined), 'no family and no finances');
    const record = await students.findOne(inMine.id, as);
    assert.equal(record.parent, null);
    assert.equal(record.invoices, undefined);
    await assert.rejects(students.findOne(inTheirs.id, as), /non trouvé/);

    // Halkha management: bring in a pupil without a halkha; never take one from another halkha or assign to it.
    await students.assignQuranCircle({ studentIds: [none.id], quranCircle: mine }, as);
    assert.equal((await db.student.findUnique({ where: { id: none.id } })).quranCircle, mine);
    await assert.rejects(students.assignQuranCircle({ studentIds: [inTheirs.id], quranCircle: mine }, as), /autre oustaz/);
    await assert.rejects(students.assignQuranCircle({ studentIds: [none.id], quranCircle: theirs }, as), /pas attribuée/);
    await students.assignQuranCircle({ studentIds: [none.id], quranCircle: null }, as);

    // Memorization: overview, sheet, surahs and level for his pupils only.
    assert.deepEqual(await memorization.circlesOf(as), [mine]);
    const overview = await memorization.overview({}, as);
    assert.ok(overview.students.some(s => s.id === inMine.id) && !overview.students.some(s => s.id === inTheirs.id));
    assert.ok(overview.students.every(s => s.quranCircle === mine));
    await assert.rejects(memorization.overview({ quranCircle: theirs }, as), /pas attribuée/);
    await memorization.setSurah(inMine.id, '114', { status: 'MEMORIZED' }, as);
    await assert.rejects(memorization.setSurah(inTheirs.id, '114', { status: 'MEMORIZED' }, as), /vos halkhas/);
    await assert.rejects(memorization.student(inTheirs.id, as), /vos halkhas/);
    const sheet = await memorization.setLevel(inMine.id, { quranLevel: 'Juz’ Amma terminé' }, as);
    assert.equal(sheet.student.quranLevel, 'Juz’ Amma terminé');
    await assert.rejects(memorization.setLevel(inTheirs.id, { quranLevel: 'x' }, as), /vos halkhas/);

    // Oustaz and teacher of a class at once: the pupils of his halkha stay in his list, still without the family.
    const both = (await students.findAll({}, { ...as, roles: ['ENSEIGNANT', 'OUSTAZ'] })).filter(s => s.lastName === tag);
    assert.ok(both.some(s => s.id === inMine.id) && !both.some(s => s.id === inTheirs.id));
    assert.ok(both.every(s => s.parent === null));
    assert.equal((await students.findOne(inMine.id, { ...as, roles: ['ENSEIGNANT', 'OUSTAZ'] })).parent, null);

    // The direction still sees every halkha.
    assert.equal(await memorization.circlesOf({ ...as, roles: ['DIRECTEUR', 'OUSTAZ'] }), null);

    // The director (like the administrator) assigns the halkhas of an oustaz; the change is audited.
    const director = { userId: `${tag}-d`, username: `${tag}-d`, firstName: 'Directeur', lastName: tag, roles: ['DIRECTEUR'] };
    const listed = (await memorization.oustazAssignments()).find(row => row.id === oustaz.id);
    assert.deepEqual(listed.circles, [mine]);
    const reassigned = await memorization.assignOustaz(oustaz.id, { circles: [mine, theirs] }, director);
    assert.deepEqual([...reassigned.circles].sort(), [mine, theirs].sort());
    assert.deepEqual([...await memorization.circlesOf(as)].sort(), [mine, theirs].sort());
    assert.ok(await db.businessAudit.findFirst({ where: { action: 'OUSTAZ_HALKHAS_UPDATED', entityId: oustaz.id, actorName: { contains: 'Directeur' } } }));
    await assert.rejects(memorization.assignOustaz(oustaz.id, { circles: ['inconnue'] }, director), /invalide/);
    const teacher = await db.user.create({ data: { keycloakId: `${tag}-t`, username: `${tag}-t`, email: `${tag}-t@qa.test`, firstName: 'Prof', lastName: tag, role: 'ENSEIGNANT', roles: ['ENSEIGNANT'] } });
    ids.users.push(teacher.id);
    await assert.rejects(memorization.assignOustaz(teacher.id, { circles: [mine] }, director), /rôle Oustaz/);
    await memorization.assignOustaz(oustaz.id, { circles: [] }, director);
    assert.deepEqual(await memorization.circlesOf(as), []);
    console.log('PASS: the oustaz sees and manages only his halkhas, without the families; the director assigns them');
  } finally {
    await db.businessAudit.deleteMany({ where: { createdAt: { gte: started }, entityId: { in: [...ids.students, ...ids.users] } } });
    await db.student.deleteMany({ where: { id: { in: ids.students } } });
    await db.user.deleteMany({ where: { id: { in: ids.users } } });
    await db.parent.deleteMany({ where: { id: { in: ids.parents } } });
    await db.$disconnect();
  }
})().catch(error => { console.error(error); process.exit(1); });

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { PreschoolService } = require('../dist/src/preschool/preschool.service');

(async () => {
  if (!process.env.DATABASE_URL?.includes('_test')) throw Error('Isolated test database required');
  const db = new PrismaClient();
  const service = new PreschoolService(db);
  const tag = 'QA-PRE-' + randomUUID().slice(0, 8);
  const ids = { students: [], parents: [], classes: [], years: [], users: [] };
  try {
    const year = await db.academicYear.findFirst({ where: { isCurrent: true } }) || await db.academicYear.create({ data: { name: tag, startDate: new Date('2026-09-01'), endDate: new Date('2027-06-30') } });
    if (year.name === tag) ids.years.push(year.id);
    const teacher = await db.user.create({ data: { email: `${tag.toLowerCase()}@example.org`, firstName: 'Maîtresse', lastName: tag, role: 'ENSEIGNANT' } });
    ids.users.push(teacher.id);
    const ps = await db.classroom.create({ data: { name: tag + ' PS', level: 'PS', program: 'PRESCHOOL', academicYearId: year.id, teacherId: teacher.id } });
    const gs = await db.classroom.create({ data: { name: tag + ' GS', level: 'GS', program: 'PRESCHOOL', academicYearId: year.id } });
    const cp = await db.classroom.create({ data: { name: tag + ' CP', level: 'CP', academicYearId: year.id } });
    ids.classes.push(ps.id, gs.id, cp.id);
    const parent = await db.parent.create({ data: { firstName: 'Mariama', lastName: tag, phone: '771234567' } });
    ids.parents.push(parent.id);
    const pupil = async (name, classroomId, extra = {}) => {
      const student = await db.student.create({ data: { matricule: `${tag}-${name}`, firstName: name, lastName: tag, gender: 'FEMALE', dateOfBirth: new Date('2022-03-01'), parentId: parent.id, ...extra,
        enrollments: { create: { classroomId, academicYearId: year.id } } } });
      ids.students.push(student.id); return student;
    };
    const awa = await pupil('Awa', ps.id, { allergies: 'Arachide' });
    const fatou = await pupil('Fatou', gs.id);
    const big = await pupil('Grand', cp.id);

    const director = { userId: 'qa-dir', username: 'qa-dir', firstName: 'Dir', roles: ['DIRECTEUR'] };
    const teacherUser = { userId: 'qa-t', username: 'qa-t', firstName: 'Maîtresse', roles: ['ENSEIGNANT'], email: teacher.email };
    const gate = { userId: 'qa-g', username: 'qa-g', firstName: 'Gardien', roles: ['CONTROLEUR_PRESENCE'] };
    const all = await service.pupils({}, director);
    const mine = all.pupils.filter(p => ids.students.includes(p.id));
    assert.deepEqual(mine.map(p => p.firstName).sort(), ['Awa', 'Fatou'], 'only preschool pupils');
    assert.equal(mine.find(p => p.id === awa.id).sectionLabel, 'Petite section');
    assert.ok(all.sections.find(s => s.key === 'PS').allergies >= 1);
    const teacherView = await service.pupils({}, teacherUser);
    assert.deepEqual(teacherView.pupils.map(p => p.id), [awa.id], 'a teacher only sees her class');
    await assert.rejects(service.persons(fatou.id, teacherUser), /pas dans vos classes/);
    await assert.rejects(service.persons(big.id, director), /préscolaire/);

    // Authorised people and pick-ups.
    const aunt = await service.createPerson({ studentId: awa.id, fullName: 'Khady Ndiaye', relation: 'Tante', phone: '770000001' }, teacherUser);
    await service.logPickup({ studentId: awa.id, pickupPersonId: aunt.id }, gate);
    await service.logPickup({ studentId: fatou.id, parent: true }, gate);
    await assert.rejects(service.logPickup({ studentId: awa.id, personName: 'Inconnu' }, gate), /indiquez qui a donné l’accord/);
    const unlisted = await service.logPickup({ studentId: awa.id, personName: 'Voisin', note: 'La maman a appelé à 16h' }, gate);
    assert.equal(unlisted.authorized, false);
    await service.updatePerson(aunt.id, { active: false }, director);
    await assert.rejects(service.logPickup({ studentId: awa.id, pickupPersonId: aunt.id }, gate), /pas autorisée/);
    const board = (await service.board(undefined, undefined, gate)).filter(row => ids.students.includes(row.id));
    assert.equal(board.find(r => r.id === awa.id).logs.length, 2);
    assert.equal(board.find(r => r.id === fatou.id).logs[0].personName, `Mariama ${tag}`);

    // Daily notebook, shared with the parent.
    await service.saveDiary({ date: '2026-11-10', entries: [{ studentId: awa.id, meal: 'ALL', nap: 'YES', mood: 'HAPPY', message: 'Belle journée' }] }, teacherUser);
    await assert.rejects(service.saveDiary({ date: '2026-11-10', entries: [{ studentId: fatou.id, meal: 'ALL' }] }, teacherUser), /pas dans vos classes/);
    await assert.rejects(service.saveDiary({ date: '2026-11-10', entries: [{ studentId: awa.id, meal: 'BEAUCOUP' }] }, teacherUser), /Repas/);
    await service.saveDiary({ date: '2026-11-10', entries: [{ studentId: awa.id, meal: 'MOST', nap: 'YES', mood: 'HAPPY', message: 'Belle journée' }] }, teacherUser);
    const page = (await service.diary('2026-11-10', ps.id, teacherUser))[0];
    assert.equal(page.entry.meal, 'MOST', 'saving again updates the same page');
    const account = await db.user.create({ data: { email: `${tag.toLowerCase()}-p@parents.invalid`, username: `${tag}-p`, firstName: 'Mariama', lastName: tag, role: 'PARENT', keycloakId: `${tag}-kc`, parentId: parent.id } });
    ids.users.push(account.id);
    const portal = await service.forParent({ userId: `${tag}-kc`, roles: ['PARENT'] });
    assert.deepEqual(portal.map(c => c.name).sort(), [`Awa ${tag}`, `Fatou ${tag}`], 'only the preschool children of the parent');
    assert.equal(portal.find(c => c.id === awa.id).diary[0].message, 'Belle journée');
    await service.saveDiary({ date: '2026-11-10', entries: [{ studentId: awa.id }] }, teacherUser);
    assert.equal((await service.diary('2026-11-10', ps.id, teacherUser))[0].entry, null, 'an emptied page is removed');

    // Health.
    await service.updateHealthProfile(fatou.id, { allergies: 'Lait', emergencyContactPhone: '779999999' }, director);
    assert.equal((await db.student.findUnique({ where: { id: fatou.id } })).allergies, 'Lait');
    await service.createHealthLog({ studentId: awa.id, reason: 'Fièvre', care: 'Repos', parentNotified: true }, teacherUser);
    assert.equal((await service.healthLogs(awa.id, director)).length, 1);
    assert.equal((await service.healthLogs(undefined, teacherUser)).every(log => log.studentId === awa.id), true);
    console.log('PASS: preschool sections, teacher scope, authorised pick-ups, unlisted pick-up reason, daily notebook for parents, health');
  } finally {
    await db.user.deleteMany({ where: { id: { in: ids.users } } });
    await db.student.deleteMany({ where: { id: { in: ids.students } } });
    await db.parent.deleteMany({ where: { id: { in: ids.parents } } });
    await db.classroom.deleteMany({ where: { id: { in: ids.classes } } });
    await db.academicYear.deleteMany({ where: { id: { in: ids.years } } });
    await db.$disconnect();
  }
})().catch(error => { console.error(error); process.exit(1); });

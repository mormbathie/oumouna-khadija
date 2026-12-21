const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { StudentsService } = require('../dist/src/students/students.service');
const { ClassesService } = require('../dist/src/classes/classes.service');
const { AuthService } = require('../dist/src/auth/auth.service');
const { requestedRoles } = require('../dist/src/users/users.service');

// Several teachers per class, a teacher who is also a parent, several roles, sign-in with a phone.
(async () => {
  if (!process.env.DATABASE_URL?.includes('_test')) throw Error('Isolated test database required');
  const db = new PrismaClient();
  const tag = 'QA-RT-' + randomUUID().slice(0, 8).toLowerCase();
  const ids = { users: [], classes: [], students: [], parents: [], years: [] };
  try {
    const year = await db.academicYear.findFirst({ where: { isCurrent: true } }) || await db.academicYear.create({ data: { name: tag, isCurrent: true, startDate: new Date('2026-09-01'), endDate: new Date('2027-06-30') } });
    if (year.name === tag) ids.years.push(year.id);
    const user = async (name, extra = {}) => { const row = await db.user.create({ data: { keycloakId: `${tag}-${name}`, username: `${tag}-${name}`, email: `${tag}-${name}@qa.test`, firstName: name, lastName: tag, role: 'ENSEIGNANT', roles: ['ENSEIGNANT'], ...extra } }); ids.users.push(row.id); return row; };
    const main = await user('main'), arabic = await user('arabic'), other = await user('other', { phone: '77 000 11 22' });
    const classroom = await db.classroom.create({ data: { name: tag, level: 'CP', academicYearId: year.id, teacherId: main.id } });
    ids.classes.push(classroom.id);
    const parent = await db.parent.create({ data: { firstName: 'Awa', lastName: tag, phone: '770001122' } });
    ids.parents.push(parent.id);
    const pupil = await db.student.create({ data: { matricule: `${tag}-1`, firstName: 'Moussa', lastName: tag, gender: 'MALE', dateOfBirth: new Date('2019-01-01'), parentId: parent.id, enrollments: { create: { classroomId: classroom.id, academicYearId: year.id } } } });
    const child = await db.student.create({ data: { matricule: `${tag}-2`, firstName: 'Fatou', lastName: tag, gender: 'FEMALE', dateOfBirth: new Date('2019-01-01'), parentId: parent.id } });
    ids.students.push(pupil.id, child.id);

    const students = new StudentsService(db, {});
    const classes = new ClassesService(db, { findAll: async () => [] });
    const as = (u, roles = ['ENSEIGNANT']) => ({ userId: u.keycloakId, username: u.username, email: u.email, roles });

    // A co-teacher sees the class and its pupils, but not the families (only admin, director and accountant do).
    assert.equal((await students.findAll({}, as(arabic))).length, 0, 'not yet a teacher of the class');
    await classes.update(classroom.id, { coTeacherIds: [arabic.id] });
    const seen = await students.findAll({}, as(arabic));
    assert.deepEqual(seen.map(s => s.id), [pupil.id]);
    assert.equal(seen[0].parent, null, 'no parent in the teacher list');
    assert.deepEqual(seen[0].guardians, []);
    const record = await students.findOne(pupil.id, as(arabic));
    assert.equal(record.parent, null, 'teacher does not see the parent');
    assert.deepEqual(record.guardians, []);
    assert.equal((await students.findOne(pupil.id, as(arabic, ['ENSEIGNANT', 'COMPTABLE']))).parent.phone, '770001122', 'an accountant who teaches sees the family');
    assert.equal(record.invoices, undefined, 'but not the finances');
    assert.equal((await classes.findAll(as(arabic))).length, 1);
    const taughtClass = await classes.findOne(classroom.id, as(arabic));
    assert.equal(taughtClass.id, classroom.id);
    assert.equal(taughtClass.enrollments[0].student.parent, undefined, 'no parent on the class page either');
    await assert.rejects(students.findOne(pupil.id, as(other)), /non trouvé/);
    await assert.rejects(classes.update(classroom.id, { coTeacherIds: ['missing'] }), /introuvable/);

    // A teacher who is also a parent sees their own children too.
    await db.user.update({ where: { id: other.id }, data: { parentId: parent.id, roles: ['ENSEIGNANT', 'PARENT'] } });
    const mine = await students.findAll({}, as(other, ['ENSEIGNANT', 'PARENT']));
    assert.deepEqual(mine.map(s => s.id).sort(), [pupil.id, child.id].sort());
    assert.ok(mine.every(s => s.parent?.phone === '770001122'), 'a teacher-parent sees the family of their own children');
    assert.equal((await students.findOne(child.id, as(other, ['ENSEIGNANT', 'PARENT']))).id, child.id);

    // Roles add up: a teacher who is also accountant sees every pupil and every class, like the accountant.
    const second = await db.classroom.create({ data: { name: `${tag}-B`, level: 'CE1', academicYearId: year.id } });
    ids.classes.push(second.id);
    const outside = await db.student.create({ data: { matricule: `${tag}-3`, firstName: 'Ibou', lastName: tag, gender: 'MALE', dateOfBirth: new Date('2018-01-01'), parentId: parent.id, enrollments: { create: { classroomId: second.id, academicYearId: year.id } } } });
    ids.students.push(outside.id);
    const accountant = { userId: 'qa-accountant', username: 'qa-accountant', email: 'qa-accountant@qa.test', roles: ['COMPTABLE'] };
    const everyone = (await students.findAll({}, accountant)).map(s => s.id).sort();
    const allClasses = (await classes.findAll(accountant)).map(c => c.id).sort();
    assert.ok(everyone.includes(outside.id) && everyone.includes(child.id));
    for (const combo of [['ENSEIGNANT', 'COMPTABLE'], ['COMPTABLE', 'ENSEIGNANT'], ['ENSEIGNANT', 'COMPTABLE', 'PARENT'], ['OUSTAZ', 'COMPTABLE'], ['PARENT', 'COMPTABLE'], ['ENSEIGNANT', 'DIRECTEUR']]) {
      const who = as(arabic, combo);
      const list = await students.findAll({}, who);
      assert.deepEqual(list.map(s => s.id).sort(), everyone, `${combo} sees every pupil`);
      const row = list.find(s => s.id === outside.id);
      assert.equal(row.parent?.phone, '770001122', `${combo} sees the families`);
      assert.ok(Array.isArray(row.invoices), `${combo} sees the payments`);
      assert.equal((await students.findAll({ classId: second.id }, who)).map(s => s.id).join(), outside.id, `${combo} filters any class`);
      assert.equal((await students.findOne(outside.id, who)).id, outside.id, `${combo} opens a pupil of another class`);
      assert.deepEqual((await classes.findAll(who)).map(c => c.id).sort(), allClasses, `${combo} sees every class`);
      assert.equal((await classes.findOne(second.id, who)).id, second.id);
    }
    // Teacher and attendance officer: every class, his own in full.
    const gate = await classes.findAll(as(arabic, ['ENSEIGNANT', 'CONTROLEUR_PRESENCE']));
    assert.deepEqual(gate.map(c => c.id).sort(), allClasses, 'teacher + attendance officer sees every class');
    assert.ok(gate.find(c => c.id === classroom.id).coTeachers, 'his own class in full');
    // The narrow views are unchanged for a single role.
    assert.deepEqual((await students.findAll({}, as(arabic))).map(s => s.id), [pupil.id], 'a teacher alone: his classes only');
    assert.equal((await classes.findAll(as(arabic))).length, 1);
    await assert.rejects(students.findOne(outside.id, as(arabic)), /non trouvé/);
    await assert.rejects(classes.findOne(second.id, as(arabic)), /non trouvée/);

    // Roles: several at once, kept in priority order; unknown roles refused.
    assert.deepEqual(requestedRoles({ roles: ['parent', 'COMPTABLE', 'ENSEIGNANT'] }), ['COMPTABLE', 'ENSEIGNANT', 'PARENT']);
    assert.deepEqual(requestedRoles({ role: 'DIRECTEUR' }), ['DIRECTEUR']);
    assert.throws(() => requestedRoles({ roles: [] }), /au moins un rôle/);
    assert.throws(() => requestedRoles({ roles: ['ROOT'] }), /au moins un rôle/);

    // Sign-in with the phone saved on a staff account.
    const auth = new AuthService({ get: () => undefined }, db);
    assert.equal(await auth.resolveLogin('77 000 11 22'), other.username);
    assert.equal(await auth.resolveLogin(main.username), main.username, 'usernames unchanged');
    console.log('PASS: co-teachers see their pupils but not the families, teacher-parents see their children, roles add up (accountant, director and teacher, parent or oustaz), phone sign-in');
  } finally {
    await db.student.deleteMany({ where: { id: { in: ids.students } } });
    await db.classroom.deleteMany({ where: { id: { in: ids.classes } } });
    await db.user.deleteMany({ where: { id: { in: ids.users } } });
    await db.parent.deleteMany({ where: { id: { in: ids.parents } } });
    await db.academicYear.deleteMany({ where: { id: { in: ids.years } } });
    await db.$disconnect();
  }
})().catch(error => { console.error(error); process.exit(1); });

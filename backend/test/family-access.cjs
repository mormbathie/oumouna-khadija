const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { StudentsService } = require('../dist/src/students/students.service');
const { ParentsService } = require('../dist/src/parents/parents.service');

// Every parent and guardian listed on a pupil: the school office sees who has an access; a guardian
// with an access sees the pupil's file; another family's account does not.
(async () => {
  if (!process.env.DATABASE_URL?.includes('_test')) throw Error('Isolated test database required');
  const db = new PrismaClient();
  const service = new StudentsService(db, {});
  const tag = 'QA-FA-' + randomUUID().slice(0, 8);
  const ids = { parents: [], students: [], users: [] };
  try {
    const mother = await db.parent.create({ data: { firstName: 'Mère', lastName: tag, phone: '77 700 00 01' } });
    const uncle = await db.parent.create({ data: { firstName: 'Oncle', lastName: tag, phone: '77 700 00 02' } });
    const stranger = await db.parent.create({ data: { firstName: 'Autre', lastName: tag, phone: '77 700 00 03' } });
    ids.parents.push(mother.id, uncle.id, stranger.id);
    const pupil = await db.student.create({ data: { matricule: `${tag}-1`, firstName: 'Awa', lastName: tag, gender: 'FEMALE', dateOfBirth: new Date('2018-01-01'), parentId: mother.id,
      guardians: { create: [{ parentId: mother.id, relation: 'Mère', isPrimary: true }, { parentId: uncle.id, relation: 'Oncle' }] } } });
    ids.students.push(pupil.id);
    const account = async (parent, username) => {
      const keycloakId = 'qa-' + randomUUID();
      await db.user.create({ data: { keycloakId, username, email: `${username}@parents.invalid`, firstName: parent.firstName, lastName: tag, role: 'PARENT', roles: ['PARENT'], parentId: parent.id, mustChangePassword: true } });
      ids.users.push(keycloakId);
      return { userId: keycloakId, username, email: `${username}@parents.invalid`, roles: ['PARENT'] };
    };
    const uncleAccount = await account(uncle, '221777000002');
    const strangerAccount = await account(stranger, '221777000003');

    // The school office: each guardian with or without an access.
    const office = await service.findOne(pupil.id, { userId: 'qa-office', username: 'compta', roles: ['COMPTABLE'] });
    const access = Object.fromEntries(office.guardians.map(row => [row.parent.firstName, row.parent.accounts?.[0]?.username || null]));
    assert.deepEqual(access, { 'Mère': null, 'Oncle': '221777000002' });

    // The guardian sees the pupil; his own view carries no account details of the others.
    const seen = await service.findOne(pupil.id, uncleAccount);
    assert.equal(seen.id, pupil.id);
    assert.ok(seen.guardians.every(row => row.parent.accounts === undefined), 'no account details for parents');
    assert.deepEqual((await service.findAll({ search: tag }, uncleAccount)).map(row => row.id), [pupil.id]);
    await assert.rejects(service.findOne(pupil.id, strangerAccount), /non trouvé/);
    // Parents & guardians list: the child appears on the father's card AND the mother's / uncle's.
    const parents = new ParentsService(db, {});
    const cards = Object.fromEntries((await parents.findAll(tag)).map(row => [row.firstName, row.students.map(child => [child.firstName, child.link, child.mainParent])]));
    assert.deepEqual(cards['Mère'], [['Awa', 'Mère', true]]);
    assert.deepEqual(cards['Oncle'], [['Awa', 'Oncle', false]]);
    assert.deepEqual(cards['Autre'], []);
    assert.deepEqual((await parents.findOne(uncle.id)).students.map(child => child.id), [pupil.id]);
    // Search: number written in any way, first and last name together.
    const found = async search => (await parents.findAll(search)).filter(row => row.lastName === tag).map(row => row.firstName);
    assert.deepEqual(await found('777000002'), ['Oncle']);
    assert.deepEqual(await found('+221 77 700 00 02'), ['Oncle']);
    assert.deepEqual(await found('77 700 00 02'), ['Oncle']);
    assert.deepEqual(await found(`oncle ${tag}`), ['Oncle']);
    console.log('family access: OK');
  } finally {
    await db.user.deleteMany({ where: { keycloakId: { in: ids.users } } });
    await db.student.deleteMany({ where: { id: { in: ids.students } } });
    await db.parent.deleteMany({ where: { id: { in: ids.parents } } });
    await db.$disconnect();
  }
})().catch(error => { console.error(error); process.exit(1); });

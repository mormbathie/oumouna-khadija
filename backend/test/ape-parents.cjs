const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { ApeService } = require('../dist/src/ape/ape.service');

// Parents' directory of the association: main parents and guardians of enrolled pupils only.
(async () => {
  if (!process.env.DATABASE_URL?.includes('_test')) throw Error('Isolated test database required');
  const db = new PrismaClient();
  const service = new ApeService(db);
  const tag = 'QA-APEP-' + randomUUID().slice(0, 8);
  const ids = { parents: [], students: [], classes: [], years: [] };
  try {
    let year = await db.academicYear.findFirst({ where: { isCurrent: true } });
    if (!year) { year = await db.academicYear.create({ data: { name: tag, startDate: new Date('2026-09-01'), endDate: new Date('2027-07-31') } }); ids.years.push(year.id); }
    const ce1 = await db.classroom.create({ data: { name: tag + ' CE1', level: 'CE1', academicYearId: year.id } });
    const cp = await db.classroom.create({ data: { name: tag + ' CP', level: 'CP', academicYearId: year.id } });
    ids.classes.push(ce1.id, cp.id);
    const parent = (firstName, data = {}) => db.parent.create({ data: { firstName, lastName: tag, phone: '77 000 00 0' + ids.parents.length, ...data } }).then(row => { ids.parents.push(row.id); return row; });
    const mother = await parent('Mère', { relation: 'Mère', whatsappPhone: '78 111 11 11' });
    const aunt = await parent('Tante');
    const gone = await parent('Partie');
    const pupil = async (firstName, parentId, classroomId, extra = {}) => {
      const row = await db.student.create({ data: { matricule: `${tag}-${firstName}`, firstName, lastName: tag, gender: 'FEMALE', dateOfBirth: new Date('2018-01-01'), parentId,
        enrollments: { create: { classroomId, academicYearId: year.id } }, ...extra } });
      ids.students.push(row.id); return row;
    };
    const awa = await pupil('Awa', mother.id, ce1.id);
    await pupil('Bintou', mother.id, cp.id, { guardians: { create: { parentId: aunt.id, relation: 'Tante' } } });
    await pupil('Ancienne', gone.id, cp.id, { status: 'INACTIVE' });

    const data = await service.directory();
    const mine = data.parents.filter(row => row.name.endsWith(tag));
    assert.deepEqual(mine.map(row => row.name).sort(), [`Mère ${tag}`, `Tante ${tag}`], 'parents of inactive pupils are left out');
    const m = mine.find(row => row.id === mother.id);
    assert.deepEqual(m.children.map(child => child.classroom), [ce1.name, cp.name], 'children sorted by class');
    assert.equal(m.whatsappPhone, '78 111 11 11');
    assert.deepEqual(mine.find(row => row.id === aunt.id).children.map(child => [child.name, child.relation]), [[`Bintou ${tag}`, 'Tante']]);
    assert.ok(data.classrooms.includes(ce1.name) && data.totals.parents >= 2);
    assert.equal(Object.keys(m).includes('address'), false, 'no address in the directory');
    const file = await service.directoryWorkbook();
    assert.equal(file.subarray(0, 2).toString(), 'PK', 'Excel file');
    assert.ok(awa);
    console.log('APE parents directory: OK');
  } finally {
    await db.student.deleteMany({ where: { id: { in: ids.students } } });
    await db.parent.deleteMany({ where: { id: { in: ids.parents } } });
    await db.classroom.deleteMany({ where: { id: { in: ids.classes } } });
    await db.academicYear.deleteMany({ where: { id: { in: ids.years } } });
    await db.$disconnect();
  }
})().catch(error => { console.error(error); process.exit(1); });

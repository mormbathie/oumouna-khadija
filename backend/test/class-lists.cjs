const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const ExcelJS = require('exceljs');
const { PrismaClient } = require('@prisma/client');
const { ClassListsService } = require('../dist/src/class-lists/class-lists.service');

(async () => {
  if (!process.env.DATABASE_URL?.includes('_test')) throw Error('Isolated test database required');
  const db = new PrismaClient();
  const service = new ClassListsService(db);
  const tag = 'QA-LN-' + randomUUID().slice(0, 8);
  const ids = { students: [], classes: [], years: [], users: [] };
  try {
    const year = await db.academicYear.findFirst({ where: { isCurrent: true } }) || await db.academicYear.create({ data: { name: tag, startDate: new Date('2026-09-01'), endDate: new Date('2027-07-31') } });
    if (year.name === tag) ids.years.push(year.id);
    const teacher = await db.user.create({ data: { email: `${tag.toLowerCase()}@example.org`, firstName: 'Prof', lastName: tag, role: 'ENSEIGNANT' } });
    ids.users.push(teacher.id);
    const cp = await db.classroom.create({ data: { name: tag + ' CP', level: 'CP', academicYearId: year.id, teacherId: teacher.id } });
    const ce1 = await db.classroom.create({ data: { name: tag + ' CE1', level: 'CE1', academicYearId: year.id } });
    ids.classes.push(cp.id, ce1.id);
    const pupil = async (lastName, firstName, gender, born, classroomId, extra = {}) => {
      const student = await db.student.create({ data: { matricule: `${tag}-${lastName}`, firstName, lastName, gender, dateOfBirth: new Date(born), ...extra,
        enrollments: { create: { classroomId, academicYearId: year.id } } } });
      ids.students.push(student.id); return student;
    };
    await pupil('Sow', 'Awa', 'FEMALE', '2019-03-04', cp.id, { isBoarder: true });
    await pupil('Ba', 'Moussa', 'MALE', '2018-12-25', cp.id);
    const gone = await pupil('Diallo', 'Ali', 'MALE', '2019-01-01', cp.id);
    await db.studentDeparture.create({ data: { studentId: gone.id, departedOn: new Date('2026-11-01'), reason: 'QA', requestKey: randomUUID(), actorId: 'a', actorName: 'a', actorRole: 'ADMIN' } });
    await pupil('Fall', 'Omar', 'MALE', '2017-06-01', ce1.id);

    const director = { roles: ['DIRECTEUR'] };
    const [list] = await service.lists({ classId: cp.id }, director);
    assert.deepEqual(list.students.map(s => s.lastName), ['Ba', 'Sow'], 'sorted by name, departed pupils excluded');
    assert.equal(list.students[0].dateOfBirth, '25/12/2018');
    assert.deepEqual([list.boys, list.girls], [1, 1]);
    assert.deepEqual((await service.lists({ classId: cp.id, sort: 'dateOfBirth' }, director))[0].students.map(s => s.lastName), ['Ba', 'Sow']);
    assert.deepEqual((await service.lists({ classId: cp.id, gender: 'FEMALE' }, director))[0].students.map(s => s.lastName), ['Sow']);
    assert.deepEqual((await service.lists({ classId: cp.id, regime: 'BOARDER' }, director))[0].students.map(s => s.lastName), ['Sow']);
    const teacherLists = await service.lists({}, { roles: ['ENSEIGNANT'], email: teacher.email });
    assert.deepEqual(teacherLists.map(l => l.id), [cp.id], 'a teacher only sees his classes');
    await assert.rejects(service.lists({ classId: ce1.id }, { roles: ['ENSEIGNANT'], email: teacher.email }), /non accessible/);

    const buffer = await service.workbook({ columns: 'index,matricule,lastName,firstName,dateOfBirth,hacker' }, director);
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buffer);
    const sheet = wb.worksheets.find(s => s.name.includes(tag.slice(0, 20)) && s.name.includes('CP')) || wb.worksheets.find(s => s.getCell('B4').value?.toString().includes(cp.name.toUpperCase()));
    assert.ok(sheet, 'one sheet per class');
    assert.deepEqual([1, 2, 3, 4, 5].map(c => sheet.getRow(6).getCell(c).value), ['N°', 'Matricule', 'Nom', 'Prénom(s)', 'Date de naissance']);
    assert.equal(sheet.getRow(6).getCell(6).value, null, 'unknown columns are ignored');
    assert.equal(sheet.getRow(7).getCell(3).value, 'Ba');
    assert.match(String(sheet.getRow(9).getCell(1).value), /Total : 2 élève/);
    await assert.rejects(service.workbook({ columns: 'hacker' }, director), /au moins une colonne/);
    console.log('PASS: class lists are filtered, sorted, limited to the teacher’s classes and exported to Excel per class');
  } finally {
    await db.studentDeparture.deleteMany({ where: { studentId: { in: ids.students } } });
    await db.student.deleteMany({ where: { id: { in: ids.students } } });
    await db.classroom.deleteMany({ where: { id: { in: ids.classes } } });
    await db.user.deleteMany({ where: { id: { in: ids.users } } });
    await db.academicYear.deleteMany({ where: { id: { in: ids.years } } });
    await db.$disconnect();
  }
})().catch(error => { console.error(error); process.exit(1); });

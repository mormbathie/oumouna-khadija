const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const ExcelJS = require('exceljs');
const { PrismaClient } = require('@prisma/client');
const { ExternalImportService } = require('../dist/src/external-import/external-import.service');
const { StudentsService } = require('../dist/src/students/students.service');
const { FinancesService } = require('../dist/src/finances/finances.service');
const { dateValue, monthValue, amountValue, genderValue } = require('../dist/src/external-import/values');

(async () => {
  if (!process.env.DATABASE_URL?.includes('_test')) throw Error('Isolated test database required');
  const db = new PrismaClient();
  const mailed = [];
  const finances = new FinancesService(db, { send: async (...args) => mailed.push(args) });
  const createdAccounts = [];
  const users = { create: async input => { createdAccounts.push(input); const user = await db.user.create({ data: { keycloakId: `kc-${input.username}`, email: input.email, username: input.username, firstName: input.firstName, lastName: input.lastName, roles: input.roles, role: input.roles[0], phone: input.phone } }); return { id: user.keycloakId, username: user.username }; } };
  const service = new ExternalImportService(db, new StudentsService(db, {}), finances, users);
  const tag = 'QAIMP' + randomUUID().slice(0, 6).replace(/-/g, '');
  const actor = { userId: 'qa-import', username: 'qa-import', firstName: 'Admin', lastName: 'Import', roles: ['ADMIN'] };
  const ids = { years: [], classes: [], subjects: [] };
  try {
    // Values typed in other people's files.
    assert.equal(dateValue('05/03/2018'), '2018-03-05');
    assert.equal(dateValue('2018-3-5'), '2018-03-05');
    assert.equal(dateValue('43164'), '2018-03-05', 'Excel day number');
    assert.equal(dateValue('5 mars 2018'), '2018-03-05');
    assert.equal(dateValue('31/02/2018'), null);
    assert.equal(amountValue('25 000 F'), 25000);
    assert.equal(amountValue('25.000 FCFA'), 25000);
    assert.equal(amountValue('abc'), null);
    assert.equal(genderValue('Fille'), 'FEMALE');
    assert.equal(genderValue('G'), 'MALE');
    const schoolYear = { startDate: new Date('2026-09-01'), endDate: new Date('2027-07-31') };
    assert.equal(monthValue('octobre', schoolYear), '2026-10');
    assert.equal(monthValue('janvier', schoolYear), '2027-01');
    assert.equal(monthValue('11/2026'), '2026-11');

    let year = await db.academicYear.findFirst({ where: { isCurrent: true } });
    if (!year) { year = await db.academicYear.create({ data: { name: tag, startDate: new Date('2026-09-01'), endDate: new Date('2027-07-31') } }); ids.years.push(year.id); }
    const room = await db.classroom.create({ data: { name: `CP ${tag}`, level: 'CP', academicYearId: year.id, monthlyTuition: 15000, registrationFee: 30000 } });
    ids.classes.push(room.id);
    const subject = await db.subject.create({ data: { name: `Calcul ${tag}`, code: `CAL${tag}`, coefficient: 2 } });
    ids.subjects.push(subject.id);

    // An Excel list made elsewhere: a school header line, then the table with its own titles.
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Liste');
    sheet.addRow(['ÉCOLE PRIVÉE — LISTE DES ÉLÈVES 2026']);
    sheet.addRow(['N°', 'Prénom', 'NOM', 'Sexe', 'Né(e) le', 'Classe', 'Nom du parent', 'Téléphone', 'Interne']);
    sheet.addRow([1, 'Awa', `Diop${tag}`, 'F', new Date('2019-04-12'), `cp ${tag.toLowerCase()}`, `Moussa Diop${tag}`, '77 123 45 67', 'non']);
    sheet.addRow([2, 'Omar', `Diop${tag}`, 'Garçon', '03/09/2018', `CP ${tag}`, `Moussa Diop${tag}`, '771234567', 'oui']);
    sheet.addRow([3, 'Ali', `Fall${tag}`, 'X', '2018-01-01', 'CM9', '', '', '']);
    const file = await service.read({ originalname: 'liste.xlsx', buffer: Buffer.from(await workbook.xlsx.writeBuffer()) });
    assert.deepEqual(file.headers.slice(1, 4), ['Prénom', 'NOM', 'Sexe']);
    assert.equal(file.rows.length, 3);
    assert.equal(file.firstLine, 3);
    assert.equal(file.rows[0][4], '2019-04-12', 'Excel dates read as dates');
    const map = file.suggestions.students;
    assert.equal(map.firstName, 1); assert.equal(map.lastName, 2); assert.equal(map.gender, 3); assert.equal(map.dateOfBirth, 4); assert.equal(map.classroom, 5); assert.equal(map.parentName, 6); assert.equal(map.parentPhone, 7); assert.equal(map.isBoarder, 8);
    const mapped = file.rows.map(row => Object.fromEntries(Object.entries(map).filter(([, column]) => column !== null).map(([key, column]) => [key, row[column]])));

    let check = await service.check('students', { rows: mapped, firstLine: file.firstLine });
    assert.deepEqual(check.counts, { total: 3, ok: 2, skip: 0, error: 1 });
    assert.match(check.rows[2].messages.join(' '), /Sexe « X »/);
    assert.match(check.rows[2].messages.join(' '), /Classe « CM9 » inconnue/);
    assert.match(check.rows[2].messages.join(' '), /Téléphone du parent manquant/);
    assert.equal(check.rows[2].line, 5, 'line numbers as in Excel');
    let run = await service.run('students', { rows: mapped, firstLine: file.firstLine, options: {} }, actor);
    assert.equal(run.done, 2); assert.equal(run.failed, 1);
    const awa = await db.student.findFirst({ where: { lastName: `Diop${tag}`, firstName: 'Awa' }, include: { enrollments: true, invoices: true, parent: true } });
    assert.equal(awa.enrollments[0].classroomId, room.id);
    assert.equal(awa.invoices.length, 0, 'no registration invoice unless asked');
    const omar = await db.student.findFirst({ where: { lastName: `Diop${tag}`, firstName: 'Omar' } });
    assert.equal(omar.isBoarder, true);
    assert.equal(omar.parentId, awa.parentId, 'one parent for both children (same phone)');
    // Importing the same file again changes nothing.
    check = await service.check('students', { rows: mapped, firstLine: 3 });
    assert.equal(check.counts.skip, 2);

    // Payments of the past: by name, a month (invoice created), the oldest invoices; never twice.
    const payments = [
      { studentName: `Awa Diop${tag}`, amount: '15 000', paymentDate: '05/10/2026', month: 'octobre', method: 'Wave', reference: 'W-1' },
      { studentName: `Awa Diop${tag}`, amount: '10000', paymentDate: '06/11/2026', month: 'novembre', method: 'espèces' },
      { studentName: `Awa Diop${tag}`, amount: '6000', paymentDate: '07/11/2026', month: 'novembre' },
      { studentName: `Inconnu ${tag}`, amount: '1000', paymentDate: '07/11/2026' },
      { firstName: 'Omar', lastName: `Diop${tag}`, amount: '20000', paymentDate: '01/01/2030', month: 'octobre' },
    ];
    check = await service.check('payments', { rows: payments, firstLine: 2 });
    assert.deepEqual(check.rows.map(row => row.status), ['ok', 'ok', 'error', 'error', 'error']);
    assert.match(check.rows[2].messages.join(' '), /dépasse la mensualité \(5 000 F\)/, 'the second November payment would exceed the month');
    assert.match(check.rows[3].messages.join(' '), /introuvable/);
    assert.match(check.rows[4].messages.join(' '), /futur/);
    run = await service.run('payments', { rows: payments.slice(0, 2), firstLine: 2 }, actor);
    assert.equal(run.done, 2);
    const october = await db.invoice.findFirst({ where: { studentId: awa.id, billingMonth: '2026-10' }, include: { payments: true } });
    assert.equal(october.amount, 15000); assert.equal(october.balance, 0); assert.equal(october.status, 'PAID');
    assert.equal(october.payments[0].paymentMethod, 'WAVE');
    assert.equal(october.payments[0].paymentDate.toISOString().slice(0, 10), '2026-10-05');
    assert.match(october.payments[0].notes, /^Import de données/);
    assert.equal(mailed.length, 0, 'no receipt e-mail for imported payments');
    run = await service.run('payments', { rows: payments.slice(0, 2), firstLine: 2 }, actor);
    assert.equal(run.done, 0); assert.equal(run.skipped, 2, 're-importing the same file pays nothing twice');
    // Without a month: the oldest unpaid invoices (November balance 5 000).
    check = await service.check('payments', { rows: [{ studentName: `Awa Diop${tag}`, amount: '5000', paymentDate: '10/11/2026' }], firstLine: 2 });
    assert.equal(check.rows[0].status, 'ok');
    assert.match(check.rows[0].messages[0], /5 000 F → Scolarité novembre 2026/);

    // Grades.
    const grades = [
      { studentName: `Awa Diop${tag}`, subject: `calcul ${tag.toLowerCase()}`, score: '15,5', term: 'T1', examType: 'Composition' },
      { studentName: `Awa Diop${tag}`, subject: 'Chimie', score: '12', term: '1' },
      { studentName: `Awa Diop${tag}`, subject: `Calcul ${tag}`, score: '25', term: '1' },
    ];
    check = await service.check('grades', { rows: grades, firstLine: 2 });
    assert.deepEqual(check.rows.map(row => row.status), ['ok', 'error', 'error']);
    assert.match(check.rows[1].messages[0], /Matière « Chimie » inconnue/);
    assert.match(check.rows[2].messages[0], /hors du barème/);
    run = await service.run('grades', { rows: grades.slice(0, 1), firstLine: 2 }, actor);
    const grade = await db.grade.findFirst({ where: { studentId: awa.id, subjectId: subject.id } });
    assert.equal(grade.score, 15.5); assert.equal(grade.term, 'TRIMESTRE_1'); assert.equal(grade.examType, 'COMPOSITION_1'); assert.equal(grade.coefficient, 2);
    assert.equal((await service.check('grades', { rows: grades.slice(0, 1), firstLine: 2 })).rows[0].status, 'skip');

    // Staff: accounts with a temporary password, no invitation e-mail; the administrator role is refused.
    const staff = [
      { fullName: `Fatou Ndiaye${tag}`, role: 'Institutrice', phone: '76 111 22 33', classroom: `CP ${tag}` },
      { firstName: 'Modou', lastName: `Sarr${tag}`, role: 'Maître coranique' , phone: '76 222 33 44' },
      { firstName: 'Ibou', lastName: `Ba${tag}`, role: 'Administrateur', email: `ibou.${tag}@example.test`.toLowerCase() },
      { firstName: 'Sans', lastName: `Contact${tag}`, role: 'Comptable' },
    ];
    check = await service.check('staff', { rows: staff, firstLine: 2 });
    assert.deepEqual(check.rows.map(row => row.status), ['ok', 'ok', 'error', 'error']);
    assert.match(check.rows[2].messages.join(' '), /administrateur ne se donne pas/);
    assert.match(check.rows[3].messages.join(' '), /Téléphone ou e-mail obligatoire/);
    run = await service.run('staff', { rows: staff.slice(0, 2), firstLine: 2 }, actor);
    assert.equal(run.done, 2);
    assert.deepEqual(createdAccounts.map(account => [account.roles.join(','), account.invite]), [['ENSEIGNANT', false], ['OUSTAZ', false]]);
    assert.match(createdAccounts[0].email, /@personnel\.invalid$/);
    assert.equal(run.extra.length, 2); assert.match(run.extra[0].password, /^[A-Za-z0-9]{10}$/);
    const teacher = await db.user.findFirst({ where: { username: createdAccounts[0].username } });
    assert.equal((await db.classroom.findUnique({ where: { id: room.id } })).teacherId, teacher.id, 'class given to its teacher');
    assert.equal((await service.check('staff', { rows: staff.slice(0, 1), firstLine: 2 })).rows[0].status, 'skip');

    // A CSV with semicolons and quotes, as saved by Excel in French.
    const csv = await service.read({ originalname: 'notes.csv', buffer: Buffer.from('﻿Élève;Matière;Note;Trimestre\n"Diop, Awa";Calcul;"12,5";2\n') });
    assert.deepEqual(csv.headers, ['Élève', 'Matière', 'Note', 'Trimestre']);
    assert.deepEqual(csv.rows[0], ['Diop, Awa', 'Calcul', '12,5', '2']);
    await assert.rejects(service.read({ originalname: 'old.xls', buffer: Buffer.from('x') }), /\.xlsx/);
    console.log('external-import: ok');
  } finally {
    const students = await db.student.findMany({ where: { lastName: { contains: tag } }, select: { id: true, parentId: true } });
    const studentIds = students.map(row => row.id);
    await db.payment.deleteMany({ where: { invoice: { studentId: { in: studentIds } } } });
    await db.invoice.deleteMany({ where: { studentId: { in: studentIds } } });
    await db.grade.deleteMany({ where: { studentId: { in: studentIds } } });
    await db.businessAudit.deleteMany({ where: { entityId: { in: studentIds } } });
    await db.studentGuardian.deleteMany({ where: { studentId: { in: studentIds } } });
    await db.enrollment.deleteMany({ where: { studentId: { in: studentIds } } });
    await db.student.deleteMany({ where: { id: { in: studentIds } } });
    await db.parent.deleteMany({ where: { lastName: { contains: tag } } });
    await db.user.deleteMany({ where: { lastName: { contains: tag } } });
    await db.classroom.deleteMany({ where: { id: { in: ids.classes } } });
    await db.subject.deleteMany({ where: { id: { in: ids.subjects } } });
    await db.academicYear.deleteMany({ where: { id: { in: ids.years } } });
    await db.$disconnect();
  }
})().catch(error => { console.error(error); process.exit(1); });

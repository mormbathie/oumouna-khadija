const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { ClassesService } = require('../dist/src/classes/classes.service');
const { GradesService } = require('../dist/src/grades/grades.service');

// Subjects with their scale (barème), grade entry on that scale, one grade per evaluation,
// and the term report card: compositions only, total points / total scales × 10.
(async () => {
  if (!process.env.DATABASE_URL?.includes('_test')) throw Error('Isolated test database required');
  const db = new PrismaClient();
  const classes = new ClassesService(db, null);
  const grades = new GradesService(db);
  const tag = 'QG' + randomUUID().slice(0, 6).toUpperCase();
  const director = { userId: 'qa-dir', email: 'dir@qa.invalid', roles: ['DIRECTEUR'] };
  const ids = { years: [], classes: [], students: [], subjects: [] };
  try {
    let year = await db.academicYear.findFirst({ where: { isCurrent: true } });
    if (!year) { year = await db.academicYear.create({ data: { name: tag + '-y', startDate: new Date('2026-09-01'), endDate: new Date('2027-07-31'), isCurrent: true } }); ids.years.push(year.id); }
    const level = 'CE1';
    const room = await db.classroom.create({ data: { name: tag + ' CE1', level, academicYearId: year.id } });
    const other = await db.classroom.create({ data: { name: tag + ' CP', level: 'CP', academicYearId: year.id } });
    ids.classes.push(room.id, other.id);
    const pupil = (firstName) => db.student.create({ data: { matricule: `${tag}-${firstName}`, firstName, lastName: tag, gender: 'FEMALE', dateOfBirth: new Date('2018-01-01'),
      enrollments: { create: [{ classroomId: room.id, academicYearId: year.id }] } } });
    const awa = await pupil('Awa'), binta = await pupil('Binta'), coumba = await pupil('Coumba');
    ids.students.push(awa.id, binta.id, coumba.id);

    // 1. Subjects with a scale; duplicate code and zero scale refused.
    const resources = await classes.createSubject({ name: 'Mathématiques ressources', code: `${tag}-res`, maxScore: 40, level, domain: 'Mathématiques', sortOrder: 1 });
    ids.subjects.push(resources.id);
    assert.deepEqual([resources.code, resources.maxScore, resources.coefficient, resources.level, resources.domain, resources.sortOrder], [`${tag}-RES`, 40, 1, level, 'Mathématiques', 1]);
    const skills = await classes.createSubject({ name: 'Mathématiques compétences', code: `${tag}-comp`, maxScore: 20, level, domain: 'Mathématiques', sortOrder: 2 });
    const sport = await classes.createSubject({ name: 'EPS', code: `${tag}-eps`, maxScore: 10, sortOrder: 3 }); // all levels
    const reading = await classes.createSubject({ name: 'Lecture CP', code: `${tag}-lec`, level: 'CP' });
    ids.subjects.push(skills.id, sport.id, reading.id);
    assert.equal(reading.maxScore, 20, 'scale 20 by default');
    await assert.rejects(classes.createSubject({ name: 'Doublon', code: `${tag}-RES`, maxScore: 20 }), /code « .*-RES » est déjà utilisé par la matière « Mathématiques ressources »/);
    await assert.rejects(classes.createSubject({ name: 'Zéro', code: `${tag}-zero`, maxScore: 0 }), /Barème invalide/);
    await assert.rejects(classes.updateSubject(sport.id, { code: `${tag}-comp` }), /déjà utilisé/);
    await assert.rejects(classes.updateSubject(sport.id, { maxScore: -5 }), /Barème invalide/);
    const listed = (await classes.getSubjects()).filter(subject => subject.code.startsWith(tag)).map(subject => subject.name);
    assert.deepEqual(listed, ['Lecture CP', 'Mathématiques ressources', 'Mathématiques compétences', 'EPS'], 'by level in school order (CP before CE1), then order, then name; all levels last');

    const batch = (subject, examType, rows) => grades.recordBatchGrades({ classroomId: room.id, subjectId: subject.id, term: 'TRIMESTRE_1', examType, grades: rows }, director);
    const count = (where = {}) => db.grade.count({ where: { classroomId: room.id, ...where } });

    // 2. Above the scale, unknown evaluation type, subject of another level: refused, nothing saved.
    await assert.rejects(batch(resources, 'COMPOSITION_1', [{ studentId: awa.id, score: 41 }]), /Note 41 hors du barème : Mathématiques ressources est notée sur 40/);
    await assert.rejects(batch(skills, 'COMPOSITION_1', [{ studentId: awa.id, score: -1 }]), /hors du barème/);
    for (const bad of ['COMPOSITION', 'DEVOIR_13', 'BAC_1', 'INTERRO_1']) await assert.rejects(batch(skills, bad, [{ studentId: awa.id, score: 10 }]), /Type d’évaluation .* inconnu/);
    await assert.rejects(batch(reading, 'DEVOIR_1', [{ studentId: awa.id, score: 10 }]), /réservée au niveau/);
    assert.equal(await count(), 0);

    // 3. Saving the same evaluation again replaces; an emptied box deletes.
    await batch(resources, 'DEVOIR_1', [{ studentId: awa.id, score: 12 }, { studentId: binta.id, score: 18 }]);
    const fixed = await batch(resources, 'DEVOIR_1', [{ studentId: awa.id, score: 14 }, { studentId: binta.id, score: '' }, { studentId: coumba.id, score: null }]);
    assert.deepEqual([fixed.created, fixed.replaced, fixed.deleted], [0, 1, 1]);
    const homework = await db.grade.findMany({ where: { classroomId: room.id, examType: 'DEVOIR_1' } });
    assert.deepEqual(homework.map(grade => [grade.studentId, grade.score, grade.maxScore]), [[awa.id, 14, 40]], 'one grade, written on the subject scale');
    const single = await grades.recordGrade({ studentId: awa.id, subjectId: resources.id, classroomId: room.id, term: 'TRIMESTRE_1', examType: 'DEVOIR_1', score: 16 }, director);
    assert.equal(single.score, 16);
    assert.equal(await count({ examType: 'DEVOIR_1' }), 1, 'single entry replaces too');
    assert.equal((await grades.getGrades({ classroomId: room.id, examType: 'devoir_1' }, director)).length, 1, 'examType filter');
    assert.equal((await grades.getGrades({ classroomId: room.id, examType: 'COMPOSITION_1' }, director)).length, 0);

    // 4. No composition yet: no report card; a homework never counts.
    await assert.rejects(grades.generateReportCard(awa.id, room.id, 'TRIMESTRE_1', year.id, director), /Aucune composition/);
    await assert.rejects(grades.generateClassReportCards(room.id, 'TRIMESTRE_1', year.id), /Aucune composition/);

    // 5. Worked example: 30/40 + 15/20 + 8/10 = 53/70 → 7.57/10; second pupil 35/70 → 5/10.
    await batch(resources, 'COMPOSITION_1', [{ studentId: awa.id, score: 30 }, { studentId: binta.id, score: 20 }]);
    await batch(skills, 'COMPOSITION_1', [{ studentId: awa.id, score: 15 }, { studentId: binta.id, score: 10 }]);
    await batch(sport, 'COMPOSITION_1', [{ studentId: awa.id, score: '8' }, { studentId: binta.id, score: 5 }]);
    await batch(sport, 'EXERCICE_2', [{ studentId: awa.id, score: 1 }, { studentId: binta.id, score: 10 }]);
    const evaluations = await grades.evaluations(room.id, sport.id, 'TRIMESTRE_1', year.id, director);
    assert.deepEqual(evaluations.map(item => [item.label, item.count, item.counts]), [['Composition 1', 2, true], ['Exercice 2', 2, false]]);

    const result = await grades.generateClassReportCards(room.id, 'TRIMESTRE_1', year.id);
    assert.equal(result.count, 2);
    assert.equal(result.withoutComposition, 1, 'Coumba has no composition');
    const card = await grades.getReportCardDetails(awa.id, room.id, 'TRIMESTRE_1', year.id, director);
    assert.deepEqual([card.totalScore, card.totalMaxScore, card.overallAverage, card.appreciation, card.rank], [53, 70, 7.57, 'Bien', 1]);
    assert.deepEqual([card.classAverage, card.maxAverage, card.minAverage], [6.29, 7.57, 5]);
    assert.equal(card.rankShown, true, '1st: rank printed (shown up to the 3rd by default)');
    assert.deepEqual(card.subjectBreakdown.map(line => [line.subjectName, line.score, line.maxScore]), [['Mathématiques ressources', 30, 40], ['Mathématiques compétences', 15, 20], ['EPS', 8, 10]]);
    assert.deepEqual(card.otherEvaluations.map(item => [item.subjectName, item.label, item.score]), [['Mathématiques ressources', 'Devoir 1', 16], ['EPS', 'Exercice 2', 1]], 'shown apart, not counted');
    const second = await db.reportCard.findFirst({ where: { studentId: binta.id, classroomId: room.id } });
    assert.deepEqual([second.totalScore, second.totalMaxScore, second.overallAverage, second.rank, second.appreciation], [35, 70, 5, 2, 'Passable']);
    assert.equal(await db.reportCard.count({ where: { studentId: coumba.id } }), 0);

    // A composition removed: the card is recalculated, and a pupil left without composition loses hers.
    await batch(resources, 'COMPOSITION_1', [{ studentId: binta.id, score: '' }]);
    await batch(skills, 'COMPOSITION_1', [{ studentId: binta.id, score: '' }]);
    await batch(sport, 'COMPOSITION_1', [{ studentId: binta.id, score: '' }]);
    await grades.generateClassReportCards(room.id, 'TRIMESTRE_1', year.id);
    assert.equal(await db.reportCard.count({ where: { studentId: binta.id } }), 0);
    const alone = await db.reportCard.findFirst({ where: { studentId: awa.id } });
    assert.deepEqual([alone.rank, alone.classAverage], [1, 7.57]);
    // Deleting a subject: free without grades; with grades only once confirmed (grades go with it); audited.
    const admin = { userId: 'qa-admin', username: 'admin', firstName: 'Admin', lastName: 'QA', roles: ['ADMIN'] };
    assert.equal((await classes.deleteSubject(reading.id, false, admin)).gradesDeleted, 0);
    const sportGrades = await db.grade.count({ where: { subjectId: sport.id } });
    assert.ok(sportGrades > 0);
    await assert.rejects(classes.deleteSubject(sport.id, false, admin), /a déjà \d+ note\(s\)/);
    assert.ok(await db.subject.findUnique({ where: { id: sport.id } }), 'kept until confirmed');
    const removed = await classes.deleteSubject(sport.id, true, admin);
    assert.equal(removed.gradesDeleted, sportGrades);
    assert.equal(await db.grade.count({ where: { subjectId: sport.id } }), 0);
    assert.equal(await db.businessAudit.count({ where: { action: 'SUBJECT_DELETED', entityId: { in: [reading.id, sport.id] } } }), 2);
    await assert.rejects(classes.deleteSubject(sport.id, true, admin), /introuvable/);
    // Marks locked by the direction for a class and term: nobody changes them until unlocked.
    const term2 = { classroomId: room.id, term: 'TRIMESTRE_2' };
    assert.deepEqual(await grades.lockState(term2, director), { locked: false });
    await grades.recordBatchGrades({ ...term2, subjectId: resources.id, examType: 'COMPOSITION_1', grades: [{ studentId: awa.id, score: 30 }] }, director);
    const head = { ...director, username: 'qa-dir', firstName: 'Fatou', lastName: 'Direction' };
    const closed = await grades.setLock({ ...term2, locked: true }, head);
    assert.equal(closed.locked, true); assert.match(closed.lockedByName, /Fatou/);
    await grades.setLock({ ...term2, locked: true }, head); // twice: still one lock
    assert.equal(await db.gradeLock.count({ where: { classroomId: room.id, term: 'TRIMESTRE_2' } }), 1);
    await assert.rejects(grades.recordBatchGrades({ ...term2, subjectId: resources.id, examType: 'COMPOSITION_1', grades: [{ studentId: awa.id, score: 12 }] }, director), /verrouillées/);
    await assert.rejects(grades.recordGrade({ studentId: binta.id, subjectId: resources.id, ...term2, examType: 'DEVOIR_1', score: 10 }, director), /verrouillées/);
    assert.equal((await db.grade.findFirst({ where: { studentId: awa.id, classroomId: room.id, term: 'TRIMESTRE_2' } })).score, 30, 'the locked mark is unchanged');
    await grades.recordGrade({ studentId: binta.id, subjectId: resources.id, classroomId: room.id, term: 'TRIMESTRE_3', examType: 'DEVOIR_1', score: 10 }, director); // another term stays open
    await grades.generateClassReportCards(room.id, 'TRIMESTRE_2'); // report cards still made
    await assert.rejects(grades.lockState({ classroomId: room.id, term: 'TRIMESTRE_9' }, director), /Trimestre invalide/);
    await assert.rejects(grades.lockState(term2, { userId: 'qa-t', email: 'nobody@qa.invalid', roles: ['ENSEIGNANT'] }), /pas affectée/);
    assert.equal((await grades.setLock({ ...term2, locked: false }, head)).locked, false);
    await grades.recordBatchGrades({ ...term2, subjectId: resources.id, examType: 'COMPOSITION_1', grades: [{ studentId: awa.id, score: 12 }] }, director);
    assert.deepEqual((await db.businessAudit.findMany({ where: { action: { in: ['GRADES_LOCKED', 'GRADES_UNLOCKED'] }, entityId: { contains: room.id } }, orderBy: { createdAt: 'asc' } })).map(row => row.action), ['GRADES_LOCKED', 'GRADES_LOCKED', 'GRADES_UNLOCKED']);
    // Marks entered and report cards made are told to the direction (notification « Notes et bulletins »).
    const { auditEvent } = require('../dist/src/inbox/audit-events');
    await grades.recordBatchGrades({ ...term2, subjectId: skills.id, examType: 'DEVOIR_3', grades: [{ studentId: awa.id, score: 11 }] }, admin);
    await grades.generateClassReportCards(room.id, 'TRIMESTRE_2', year.id, admin);
    const told = await db.businessAudit.findMany({ where: { action: { in: ['GRADES_RECORDED', 'REPORT_CARDS_GENERATED'] }, entityId: room.id }, orderBy: { createdAt: 'asc' } });
    assert.deepEqual(told.map(row => row.action), ['GRADES_RECORDED', 'REPORT_CARDS_GENERATED']);
    const events = await Promise.all(told.map(row => auditEvent(db, row)));
    assert.deepEqual(events.map(event => [event.category, event.title, event.link, event.actorId]), [['notes', 'Notes saisies', '/grades', admin.userId], ['notes', 'Bulletins disponibles', '/grades', admin.userId]]);
    assert.match(events[0].body, /CE1 · Mathématiques compétences · Devoir 3 \(2e trimestre\) : 1 note\(s\) enregistrée\(s\) — par Admin QA\./);
    assert.match(events[1].body, /CE1 \(2e trimestre\) : 1 bulletin\(s\) ; 2 élève\(s\) sans composition — par Admin QA\./);
    console.log('grading: OK');
  } finally {
    await db.businessAudit.deleteMany({ where: { action: 'SUBJECT_DELETED', entityId: { in: ids.subjects } } });
    await db.businessAudit.deleteMany({ where: { action: { in: ['GRADES_RECORDED', 'REPORT_CARDS_GENERATED'] }, entityId: { in: ids.classes } } });
    await db.businessAudit.deleteMany({ where: { action: { in: ['GRADES_LOCKED', 'GRADES_UNLOCKED'] }, OR: ids.classes.map(id => ({ entityId: { contains: id } })) } });
    await db.gradeLock.deleteMany({ where: { classroomId: { in: ids.classes } } });
    await db.reportCard.deleteMany({ where: { classroomId: { in: ids.classes } } });
    await db.grade.deleteMany({ where: { classroomId: { in: ids.classes } } });
    await db.student.deleteMany({ where: { id: { in: ids.students } } });
    await db.subject.deleteMany({ where: { code: { startsWith: tag } } });
    await db.classroom.deleteMany({ where: { id: { in: ids.classes } } });
    await db.academicYear.deleteMany({ where: { id: { in: ids.years } } });
    await db.$disconnect();
  }
})().catch(error => { console.error(error); process.exit(1); });

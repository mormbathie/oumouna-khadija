const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { CertificatesService } = require('../dist/src/certificates/certificates.service');
const { ReceiptsService } = require('../dist/src/receipts/receipts.service');
const { PermissionsService } = require('../dist/src/permissions/permissions.service');

// Certificats de scolarité: filled from the record, numbered in order, signed (QR code), cancellable.
(async () => {
  if (!process.env.DATABASE_URL?.includes('_test')) throw Error('Isolated test database required');
  const db = new PrismaClient();
  const permissions = new PermissionsService(db);
  await permissions.reload();
  const service = new CertificatesService(db, new ReceiptsService(db), permissions);
  const tag = 'QA-CS-' + randomUUID().slice(0, 8);
  const accountant = { userId: 'qa-compta', username: 'compta', firstName: 'Compta', lastName: 'QA', roles: ['COMPTABLE'] };
  const director = { userId: 'qa-dir', username: 'dir', firstName: 'Dir', lastName: 'QA', roles: ['DIRECTEUR'] };
  const teacher = { userId: 'qa-prof', username: 'prof', firstName: 'Prof', lastName: 'QA', roles: ['ENSEIGNANT'] };
  const ids = { years: [], classes: [], students: [] };
  const started = new Date();
  try {
    let current = await db.academicYear.findFirst({ where: { isCurrent: true } });
    if (!current) { current = await db.academicYear.create({ data: { name: tag + '-cur', startDate: new Date('2026-09-01'), endDate: new Date('2027-07-31') } }); ids.years.push(current.id); }
    const past = await db.academicYear.create({ data: { name: tag + '-old', startDate: new Date('2020-09-01'), endDate: new Date('2021-07-31'), isCurrent: false } });
    ids.years.push(past.id);
    const now = await db.classroom.create({ data: { name: tag + ' CE1', level: 'CE1', academicYearId: current.id } });
    const before = await db.classroom.create({ data: { name: tag + ' CP', level: 'CP', academicYearId: past.id } });
    ids.classes.push(now.id, before.id);
    const awa = await db.student.create({ data: { matricule: `${tag}-1`, firstName: 'Awa', lastName: tag, gender: 'FEMALE', dateOfBirth: new Date('2017-03-05'), placeOfBirth: 'Pikine',
      enrollments: { create: [{ classroomId: now.id, academicYearId: current.id }, { classroomId: before.id, academicYearId: past.id }] } } });
    const nobody = await db.student.create({ data: { matricule: `${tag}-2`, firstName: 'Sans', lastName: tag, gender: 'MALE', dateOfBirth: new Date('2017-01-01') } });
    ids.students.push(awa.id, nobody.id);

    // Search finds the pupil with both school years, most recent first.
    const [found] = await service.searchStudents(`awa ${tag}`, accountant);
    assert.deepEqual(found.years.map(year => year.id), [current.id, past.id]);
    await assert.rejects(service.searchStudents('awa', teacher), /droit/);

    // Preview: the record's facts, nothing saved.
    const preview = await service.preview({ studentId: awa.id, purpose: 'Demande de bourse' }, accountant);
    assert.match(preview.paragraphs[0], new RegExp(`est régulièrement inscrite dans notre établissement en classe de ${tag} CE1`));
    assert.ok(preview.identity.some(([label, value]) => label === 'Née le' && value.endsWith('à Pikine')));
    assert.match(preview.paragraphs.at(-1), /pour : Demande de bourse\./);
    assert.equal(await db.schoolCertificate.count({ where: { studentId: awa.id } }), 0);
    await assert.rejects(service.preview({ studentId: nobody.id }, accountant), /aucune inscription/);
    await assert.rejects(service.preview({ studentId: awa.id, issuedOn: '2999-01-01' }, accountant), /futur/);

    // Created twice: numbers follow each other; the old year is in the past tense.
    const first = await service.create({ studentId: awa.id }, accountant);
    const second = await service.create({ studentId: awa.id, academicYearId: past.id }, accountant);
    const year = new Date().getUTCFullYear();
    assert.match(first.certificate.number, new RegExp(`^CS-${year}-\\d{4}$`));
    assert.equal(second.certificate.sequence, first.certificate.sequence + 1);
    assert.match(second.certificate.content.paragraphs[0], /^a été régulièrement inscrite .* pour l’année scolaire QA-CS-.*-old\.$/);
    assert.equal(second.certificate.content.situation, 'PAST');
    assert.ok(await db.businessAudit.findFirst({ where: { action: 'SCHOOL_CERTIFICATE_ISSUED', entityId: awa.id } }));

    // QR code: checks out, a changed code does not.
    const check = await service.verify(first.seal.code);
    assert.deepEqual([check.valid, check.cancelled, check.number, check.situation], [true, false, first.certificate.number, 'ENROLLED']);
    assert.deepEqual(await service.verify(first.seal.code.slice(0, -2) + 'xx'), { valid: false });
    assert.deepEqual(await service.verify(`${second.certificate.id}.${first.seal.code.split('.')[1]}`), { valid: false }, 'signature tied to its certificate');

    // A departure is stated on the next certificate.
    await db.studentDeparture.create({ data: { studentId: awa.id, departedOn: new Date(current.startDate.getTime() + 30 * 86400000), reason: 'Déménagement', requestKey: tag, actorId: 'x', actorName: 'x', actorRole: 'ADMIN' } });
    const departed = await service.preview({ studentId: awa.id }, accountant);
    assert.equal(departed.situation, 'DEPARTED');
    assert.match(departed.paragraphs[0], /^a été régulièrement inscrite .*, jusqu’au /);

    // Register, cancellation by the direction only, then the QR code says cancelled.
    assert.ok((await service.list({ search: tag }, accountant)).items.length >= 2);
    await assert.rejects(service.cancel(first.certificate.id, 'Erreur de classe', accountant), /droit/);
    await assert.rejects(service.cancel(first.certificate.id, 'non', director), /motif/);
    await service.cancel(first.certificate.id, 'Erreur de classe', director);
    assert.equal((await service.verify(first.seal.code)).cancelled, true);
    await assert.rejects(service.cancel(first.certificate.id, 'Erreur de classe', director), /déjà annulé/);
    const again = await service.document(first.certificate.id, accountant);
    assert.equal(again.certificate.content.paragraphs[0], first.certificate.content.paragraphs[0], 'reprint identical');
    console.log('certificates: OK');
  } finally {
    await db.schoolCertificate.deleteMany({ where: { createdAt: { gte: started } } });
    await db.businessAudit.deleteMany({ where: { entityId: { in: ids.students } } });
    await db.studentDeparture.deleteMany({ where: { studentId: { in: ids.students } } });
    await db.student.deleteMany({ where: { id: { in: ids.students } } });
    await db.classroom.deleteMany({ where: { id: { in: ids.classes } } });
    await db.academicYear.deleteMany({ where: { id: { in: ids.years } } });
    await db.$disconnect();
  }
})().catch(error => { console.error(error); process.exit(1); });

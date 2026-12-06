const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { InboxService } = require('../dist/src/inbox/inbox.service');
const { LiveChanges } = require('../dist/src/inbox/live-changes');
const { AttendanceService } = require('../dist/src/attendance/attendance.service');

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  if (!process.env.DATABASE_URL?.includes('_test')) throw Error('Isolated test database required');
  process.env.INBOX_SCANNER = 'off';
  const db = new PrismaClient();
  const inbox = new InboxService(db);
  inbox.onModuleInit();
  const tag = 'QA-INBOX-' + randomUUID().slice(0, 8);
  const started = new Date();
  const ids = { users: [], students: [], parents: [], classes: [], years: [] };
  const previousCursor = await db.appSetting.findUnique({ where: { key: 'inbox.cursor' } });
  // Only what this test produced: other tests may have recorded actions a moment earlier (the direction receives them too).
  const mine = (keycloakId) => db.inboxNotification.findMany({ where: { userId: keycloakId, createdAt: { gte: started }, OR: [{ body: { contains: tag } }, { title: { contains: tag } }] }, orderBy: { createdAt: 'asc' } });
  try {
    // Change counters: one per area of the API, reads and sign-in requests do not count.
    assert.equal(LiveChanges.areaOf('/api/finances/payments?x=1'), 'finances');
    assert.equal(LiveChanges.areaOf('/students/42'), 'students');
    const live = new LiveChanges();
    live.bump('finances'); live.bump('finances'); live.bump('auth'); live.bump('inbox');
    assert.deepEqual(live.snapshot().areas, { finances: 2 });
    assert.match(live.snapshot().version, /\.2$/);

    const year = await db.academicYear.findFirst({ where: { isCurrent: true } }) || await db.academicYear.create({ data: { name: tag, startDate: new Date('2026-09-01'), endDate: new Date('2027-06-30') } });
    if (year.name === tag) ids.years.push(year.id);
    const room = await db.classroom.create({ data: { name: tag, level: 'CP', academicYearId: year.id } });
    ids.classes.push(room.id);
    const parent = await db.parent.create({ data: { firstName: 'Mère', lastName: tag, phone: '77' + Math.floor(Math.random() * 1e7) } });
    ids.parents.push(parent.id);
    const other = await db.parent.create({ data: { firstName: 'Autre', lastName: tag, phone: '76' + Math.floor(Math.random() * 1e7) } });
    ids.parents.push(other.id);
    const student = await db.student.create({ data: { matricule: tag, firstName: 'Awa', lastName: tag, gender: 'FEMALE', dateOfBirth: new Date('2018-01-01'), parentId: parent.id,
      enrollments: { create: { classroomId: room.id, academicYearId: year.id } } } });
    ids.students.push(student.id);
    const account = async (name, roles, extra = {}) => {
      const user = await db.user.create({ data: { keycloakId: `${tag}-${name}`, email: `${name}.${tag}@example.test`.toLowerCase(), username: `${name}-${tag}`.toLowerCase(), firstName: name, lastName: tag, roles, ...extra } });
      ids.users.push(user.id);
      return user;
    };
    const director = await account('directeur', ['DIRECTEUR'], { role: 'DIRECTEUR' });
    const cashier = await account('caissier', ['COMPTABLE'], { role: 'COMPTABLE' });
    const mother = await account('maman', ['PARENT'], { role: 'PARENT', parentId: parent.id });
    const stranger = await account('voisin', ['PARENT'], { role: 'PARENT', parentId: other.id });
    const oustaz = await account('oustaz', ['OUSTAZ'], { role: 'OUSTAZ' });

    // First pass: nothing from the past is announced.
    await db.appSetting.deleteMany({ where: { key: 'inbox.cursor' } });
    assert.equal(await inbox.scan(), 0);

    // A payment: the director and the pupil's parent are told, not the cashier who recorded it nor other parents.
    const invoice = await db.invoice.create({ data: { invoiceNumber: `${tag}-F1`, studentId: student.id, academicYearId: year.id, title: 'Mensualité Novembre', amount: 25000, balance: 15000, paidAmount: 10000, dueDate: new Date() } });
    await db.payment.create({ data: { paymentNumber: `${tag}-R1`, invoiceId: invoice.id, amount: 10000, receivedBy: 'Caissier QA', receivedById: cashier.keycloakId } });
    await inbox.scan();
    const [toDirector] = await mine(director.keycloakId);
    assert.equal(toDirector?.title, 'Paiement reçu : 10 000 F');
    assert.equal(toDirector.category, 'finances');
    assert.equal(toDirector.link, '/finances');
    assert.match(toDirector.body, /Awa .*Mensualité Novembre.*Caissier QA/);
    const [toMother] = await mine(mother.keycloakId);
    assert.ok(toMother, 'the parent is notified');
    assert.equal(toMother?.title, 'Paiement reçu : 10 000 F');
    assert.equal(toMother.link, '/parent-portal', 'parents are sent to their own space');
    assert.equal((await mine(cashier.keycloakId)).length, 0, 'the author of the action is not notified');
    assert.equal((await mine(stranger.keycloakId)).length, 0, 'another family is not notified');
    // Reading the same rows again never notifies twice.
    await inbox.scan();
    assert.equal((await mine(director.keycloakId)).length, 1);

    // A halkha given to an oustaz: he is told, and so is the direction.
    await db.businessAudit.create({ data: { action: 'OUSTAZ_HALKHAS_UPDATED', entityId: oustaz.id, actorId: 'qa-admin', actorName: 'Admin QA', actorRole: 'ADMIN', details: JSON.stringify({ oustaz: `Oustaz ${tag}`, previous: [], circles: ['Halkha 1'] }) } });
    await inbox.scan();
    const [toOustaz] = await mine(oustaz.keycloakId);
    assert.equal(toOustaz?.category, 'coran');
    assert.match(toOustaz.body, /Halkha 1/);
    assert.equal((await mine(director.keycloakId)).length, 2);

    // An absence: the parent is told; the direction receives one summary for the class sheet.
    const attendance = new AttendanceService(db);
    await attendance.saveClassAttendanceSheet({ classroomId: room.id, date: '2026-11-16', records: [{ studentId: student.id, status: 'ABSENT' }] }, { userId: cashier.keycloakId, roles: ['DIRECTEUR'] });
    await wait(300);
    const absence = (await mine(mother.keycloakId)).find(row => row.category === 'presences');
    assert.equal(absence?.title, 'Absence');
    assert.match(absence.body, /Awa .* est absent\(e\) le 16\/11\/2026/);
    assert.ok((await mine(director.keycloakId)).some(row => row.title === `Présences ${tag}`), 'summary for the direction');
    // Saving the same sheet again does not repeat it.
    await attendance.saveClassAttendanceSheet({ classroomId: room.id, date: '2026-11-16', records: [{ studentId: student.id, status: 'ABSENT' }] }, { userId: cashier.keycloakId, roles: ['DIRECTEUR'] });
    await wait(300);
    assert.equal((await mine(mother.keycloakId)).filter(row => row.category === 'presences').length, 1);

    // Each account chooses its categories: a muted category is not received any more.
    const settings = await inbox.saveSettings({ userId: mother.keycloakId }, { muted: ['finances', 'not-a-category'] });
    assert.equal(settings.categories.find(row => row.key === 'finances').enabled, false);
    assert.equal(settings.categories.find(row => row.key === 'presences').enabled, true);
    await db.payment.create({ data: { paymentNumber: `${tag}-R2`, invoiceId: invoice.id, amount: 5000, receivedBy: 'Caissier QA', receivedById: cashier.keycloakId } });
    await inbox.scan();
    assert.equal((await mine(mother.keycloakId)).filter(row => row.category === 'finances').length, 1, 'muted: no new payment notification');
    assert.equal((await mine(director.keycloakId)).filter(row => row.category === 'finances').length, 2);

    // Reading and marking as read.
    const list = await inbox.list({ userId: mother.keycloakId }, {});
    assert.equal(list.unread, 2);
    assert.equal(list.items[0].sourceKey, undefined, 'internal keys are not sent');
    let result = await inbox.markRead({ userId: mother.keycloakId }, { ids: [list.items[0].id] });
    assert.equal(result.unread, 1);
    await assert.rejects(inbox.markRead({ userId: mother.keycloakId }, {}), /Aucune notification/);
    result = await inbox.markRead({ userId: mother.keycloakId }, { all: true });
    assert.equal(result.unread, 0);
    // Nobody marks someone else's notifications.
    const directorUnread = await inbox.unread(director.keycloakId);
    await inbox.markRead({ userId: mother.keycloakId }, { ids: (await mine(director.keycloakId)).map(row => row.id) });
    assert.equal(await inbox.unread(director.keycloakId), directorUnread);
    console.log('inbox: ok');
  } finally {
    inbox.onModuleDestroy();
    await db.inboxNotification.deleteMany({ where: { createdAt: { gte: started } } });
    await db.inboxPreference.deleteMany({ where: { userId: { startsWith: tag } } });
    await db.businessAudit.deleteMany({ where: { entityId: { in: ids.users } } });
    await db.attendance.deleteMany({ where: { classroomId: { in: ids.classes } } });
    await db.payment.deleteMany({ where: { paymentNumber: { startsWith: tag } } });
    await db.invoice.deleteMany({ where: { invoiceNumber: { startsWith: tag } } });
    await db.user.deleteMany({ where: { id: { in: ids.users } } });
    await db.student.deleteMany({ where: { id: { in: ids.students } } });
    await db.parent.deleteMany({ where: { id: { in: ids.parents } } });
    await db.classroom.deleteMany({ where: { id: { in: ids.classes } } });
    await db.academicYear.deleteMany({ where: { id: { in: ids.years } } });
    if (previousCursor) await db.appSetting.upsert({ where: { key: 'inbox.cursor' }, create: { key: 'inbox.cursor', value: previousCursor.value }, update: { value: previousCursor.value } });
    else await db.appSetting.deleteMany({ where: { key: 'inbox.cursor' } });
    await db.$disconnect();
  }
})().catch(error => { console.error(error); process.exit(1); });

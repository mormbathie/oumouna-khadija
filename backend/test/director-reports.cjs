const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { DirectorReportsService } = require('../dist/src/reports/director-reports.service');
const { inboxEvents } = require('../dist/src/inbox/inbox-events');

// Director's reports: produced once at the sending time on a school day, with the day's figures,
// sent by e-mail (PDF attached) and announced in the notifications of the recipients.
(async () => {
  if (!process.env.DATABASE_URL?.includes('_test')) throw Error('Isolated test database required');
  const db = new PrismaClient();
  const mails = [];
  const mail = { send: async (to, subject, text, attachments) => { if (to.startsWith('panne')) throw Error('SMTP en panne'); mails.push({ to, subject, text, attachments }); return { accepted: true }; }, configured: async () => true };
  const service = new DirectorReportsService(db, mail);
  const events = [];
  const listen = event => events.push(event);
  inboxEvents.on('event', listen);
  const tag = 'QA-DR-' + randomUUID().slice(0, 8);
  const admin = { userId: 'qa-admin', username: 'qa', firstName: 'QA', lastName: 'Admin', roles: ['ADMIN'] };
  const ids = { years: [], users: [], students: [], classes: [], categories: [] };
  const started = new Date();
  const previousSettings = await db.appSetting.findUnique({ where: { key: 'directorReports.settings' } });
  try {
    const year = await db.academicYear.findFirst({ where: { isCurrent: true } }) || await db.academicYear.create({ data: { name: tag, startDate: new Date('2026-09-01'), endDate: new Date('2027-07-31') } });
    if (year.name === tag) ids.years.push(year.id);
    await db.schoolCalendarSettings.upsert({ where: { id: 1 }, update: {}, create: { id: 1 } });
    const calendar = await db.schoolCalendarSettings.findUnique({ where: { id: 1 } });
    const rest = calendar.restDays.split(',').map(Number);
    const holidays = new Set((await db.schoolHoliday.findMany()).map(row => row.date.toISOString().slice(0, 10)));
    // A school day of the year nobody else uses: 60 days after the start, moved to the next working day.
    let day = new Date(year.startDate.getTime() + 60 * 86400000);
    while (rest.includes(day.getUTCDay()) || holidays.has(day.toISOString().slice(0, 10))) day = new Date(day.getTime() + 86400000);
    const D = day.toISOString().slice(0, 10);
    const at = (time) => new Date(`${D}T${time}:00Z`);

    const director = await db.user.create({ data: { email: `${tag.toLowerCase()}-dir@ecole.sn`, firstName: 'Directeur', lastName: tag, role: 'DIRECTEUR', roles: ['DIRECTEUR'], keycloakId: `${tag}-kc-dir` } });
    const noMail = await db.user.create({ data: { email: `${tag.toLowerCase()}@parents.invalid`, firstName: 'Sans', lastName: tag, role: 'DIRECTEUR', roles: ['DIRECTEUR'], keycloakId: `${tag}-kc-nomail` } });
    const teacher = await db.user.create({ data: { email: `${tag.toLowerCase()}-prof@ecole.sn`, firstName: 'Prof', lastName: tag, role: 'ENSEIGNANT', roles: ['ENSEIGNANT'] } });
    ids.users.push(director.id, noMail.id, teacher.id);
    const classroom = await db.classroom.create({ data: { name: tag + ' CP', level: 'CP', academicYearId: year.id, monthlyTuition: 20000 } });
    ids.classes.push(classroom.id);
    const pupil = async (name) => {
      const student = await db.student.create({ data: { matricule: `${tag}-${name}`, firstName: name, lastName: tag, gender: 'MALE', dateOfBirth: new Date('2018-01-01'),
        enrollments: { create: { classroomId: classroom.id, academicYearId: year.id, enrollmentDate: year.startDate } } } });
      ids.students.push(student.id); return student;
    };
    const one = await pupil('Awa'), two = await pupil('Modou');
    const invoice = await db.invoice.create({ data: { invoiceNumber: `${tag}-F1`, studentId: one.id, academicYearId: year.id, title: 'Mensualité', type: 'TUITION', amount: 20000, paidAmount: 15000, balance: 5000, dueDate: at('00:00'), status: 'PARTIAL' } });
    await db.payment.create({ data: { paymentNumber: `${tag}-R1`, invoiceId: invoice.id, amount: 10000, paymentDate: at('09:00'), paymentMethod: 'CASH' } });
    await db.payment.create({ data: { paymentNumber: `${tag}-R2`, invoiceId: invoice.id, amount: 5000, paymentDate: at('10:00'), paymentMethod: 'WAVE' } });
    await db.payment.create({ data: { paymentNumber: `${tag}-R3`, invoiceId: invoice.id, amount: 7000, paymentDate: at('11:00'), paymentMethod: 'CASH', cancelledAt: at('11:30') } });
    const category = await db.cashbookCategory.create({ data: { name: `${tag} Fournitures`, direction: 'OUT' } });
    ids.categories.push(category.id);
    await db.cashbookEntry.create({ data: { number: `${tag}-D1`, categoryId: category.id, direction: 'OUT', amount: 3000, date: at('00:00'), label: 'Craies', paymentMethod: 'CASH', createdById: 'x', createdByName: 'x', createdByRole: 'COMPTABLE' } });
    await db.attendance.create({ data: { studentId: one.id, classroomId: classroom.id, date: at('00:00'), status: 'PRESENT' } });
    await db.attendance.create({ data: { studentId: two.id, classroomId: classroom.id, date: at('00:00'), status: 'ABSENT' } });
    await db.staffAttendance.create({ data: { teacherId: teacher.id, date: at('00:00'), status: 'LATE', minutesLate: 12 } });
    await db.businessAudit.create({ data: { action: 'PAYMENT_CANCELLED', entityId: `${tag}-R3`, actorId: 'x', actorName: 'Comptable QA', actorRole: 'COMPTABLE', reason: 'Saisie en double', details: JSON.stringify({ amount: 7000, paymentNumber: `${tag}-R3` }), createdAt: at('11:30') } });

    await db.appSetting.upsert({ where: { key: 'directorReports.settings' }, update: { value: JSON.stringify({ daily: true, monthly: false, time: '17:00', roles: ['DIRECTEUR'], extraEmails: ['panne@ecole.sn'] }) },
      create: { key: 'directorReports.settings', value: JSON.stringify({ daily: true, monthly: false, time: '17:00', roles: ['DIRECTEUR'], extraEmails: ['panne@ecole.sn'] }) } });
    await db.directorReport.deleteMany({ where: { autoKey: `AUTO:DAILY:${D}` } });

    // Before 17:00: nothing. At 17:00: the daily report, once.
    assert.deepEqual(await service.tick(at('16:59')), [], 'nothing before the sending time');
    const [report] = await service.tick(at('17:01'));
    assert.ok(report, 'daily report produced at 17:00');
    assert.deepEqual(await service.tick(at('17:30')), [], 'never twice the same day');
    assert.equal(await db.directorReport.count({ where: { autoKey: `AUTO:DAILY:${D}` } }), 1);

    const saved = await db.directorReport.findUnique({ where: { id: report.id } });
    const data = saved.data;
    assert.equal(data.collected.net, 15000, 'cancelled payment left out');
    assert.deepEqual(data.collected.byMethod, [{ label: 'Espèces', amount: 10000 }, { label: 'Wave', amount: 5000 }]);
    assert.equal(data.cashbook.expenses, 3000);
    assert.equal(data.balance, 12000);
    assert.equal(data.closing.closed, false);
    const myClass = data.pupils.attendance.classes.find(row => row.classroom === classroom.name);
    assert.deepEqual([myClass.absent, myClass.absentees], [1, [`Modou ${tag}`]]);
    assert.ok(data.staff.late.some(row => row.name === `Prof ${tag}` && row.minutes === 12));
    assert.ok(data.alerts.some(row => row.action === 'Paiement annulé' && row.reason === 'Saisie en double' && row.amount === 7000));

    // E-mail with the PDF to the director; the technical address gets no e-mail; a failure is recorded.
    const recipients = saved.recipients;
    const status = name => recipients.find(row => row.name === name)?.emailStatus;
    assert.equal(status(`Directeur ${tag}`), 'SENT');
    assert.equal(status(`Sans ${tag}`), 'NO_EMAIL');
    assert.equal(status('panne@ecole.sn'), 'FAILED');
    assert.equal(saved.emailStatus, 'PARTIAL');
    const sent = mails.find(row => row.to === director.email);
    assert.ok(sent && sent.attachments[0].contentType === 'application/pdf' && sent.attachments[0].content.subarray(0, 4).toString() === '%PDF', 'PDF attached');
    assert.match(sent.text, /15 000 F/);

    // Notification to the recipient accounts only.
    const event = events.find(row => row.sourceKey === `director-report:${report.id}`);
    assert.ok(event && event.category === 'rapports' && event.staff === false);
    assert.ok(event.userIds.includes(director.id) && event.userIds.includes(noMail.id));

    // Download again; reading reserved to the direction and the chosen roles.
    const pdf = await service.pdf(report.id, admin);
    assert.equal(pdf.buffer.subarray(0, 4).toString(), '%PDF');
    await assert.rejects(service.list({ userId: 'c', username: 'c', roles: ['COMPTABLE'] }, {}), /ne vous sont pas destinés/);
    assert.ok((await service.list(admin, { kind: 'DAILY' })).items.some(row => row.id === report.id));

    // Monthly report by hand, and a future period is refused.
    const monthly = await service.sendNow({ kind: 'MONTHLY', period: D.slice(0, 7) }, admin);
    const monthlyData = (await db.directorReport.findUnique({ where: { id: monthly.id } })).data;
    assert.ok(monthlyData.collected.net >= 15000 && monthlyData.recovery.outstanding >= 5000);
    assert.ok(monthlyData.staff.some(row => row.name === `Prof ${tag}` && row.late === 1 && row.minutesLate === 12));
    assert.equal((await service.pdf(monthly.id, admin)).buffer.subarray(0, 4).toString(), '%PDF');
    await assert.rejects(service.sendNow({ kind: 'DAILY', period: '2999-01-01' }, admin), /période future/);

    // Settings: validated, audited.
    await assert.rejects(service.saveSettings({ daily: true, monthly: true, time: '17:00', roles: [], extraEmails: [] }, admin), /au moins un destinataire/);
    await assert.rejects(service.saveSettings({ daily: true, monthly: true, time: '17:00', roles: ['DIRECTEUR'], extraEmails: ['pas-une-adresse'] }, admin), /invalide/);
    const view = await service.saveSettings({ daily: true, monthly: true, time: '17:30', roles: ['DIRECTEUR', 'COMPTABLE'], extraEmails: [] }, admin);
    assert.equal(view.settings.time, '17:30');
    await service.list({ userId: 'c', username: 'c', roles: ['COMPTABLE'] }, {}); // now allowed
    console.log('director reports: OK');
  } finally {
    inboxEvents.off('event', listen);
    await db.directorReport.deleteMany({ where: { createdAt: { gte: started } } });
    await db.businessAudit.deleteMany({ where: { OR: [{ entityId: { startsWith: tag } }, { action: { startsWith: 'DIRECTOR_REPORT' }, actorId: 'qa-admin' }] } });
    if (previousSettings) await db.appSetting.update({ where: { key: previousSettings.key }, data: { value: previousSettings.value } });
    else await db.appSetting.deleteMany({ where: { key: 'directorReports.settings' } });
    await db.cashbookEntry.deleteMany({ where: { categoryId: { in: ids.categories } } });
    await db.cashbookCategory.deleteMany({ where: { id: { in: ids.categories } } });
    await db.student.deleteMany({ where: { id: { in: ids.students } } });
    await db.classroom.deleteMany({ where: { id: { in: ids.classes } } });
    await db.user.deleteMany({ where: { id: { in: ids.users } } });
    await db.academicYear.deleteMany({ where: { id: { in: ids.years } } });
    await db.$disconnect();
  }
})().catch(error => { console.error(error); process.exit(1); });

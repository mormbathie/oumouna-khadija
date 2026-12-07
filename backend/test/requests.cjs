const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { InboxService } = require('../dist/src/inbox/inbox.service');
const { announce, deviceOf } = require('../dist/src/inbox/inbox-events');
const { RequestsService } = require('../dist/src/requests/requests.service');

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  if (!process.env.DATABASE_URL?.includes('_test')) throw Error('Isolated test database required');
  process.env.INBOX_SCANNER = 'off';
  const db = new PrismaClient();
  const inbox = new InboxService(db);
  inbox.onModuleInit();
  const requests = new RequestsService(db);
  const tag = 'QA-REQ-' + randomUUID().slice(0, 8);
  const started = new Date();
  const userIds = [];
  const mine = keycloakId => db.inboxNotification.findMany({ where: { userId: keycloakId, createdAt: { gte: started }, OR: [{ title: { contains: tag } }, { body: { contains: tag } }] }, orderBy: { createdAt: 'asc' } });
  try {
    const account = async (name, roles) => {
      const user = await db.user.create({ data: { keycloakId: `${tag}-${name}`, email: `${name}.${tag}@example.test`.toLowerCase(), username: `${name}-${tag}`.toLowerCase(), firstName: name, lastName: tag, roles, role: roles[0] } });
      userIds.push(user.id);
      return { userId: user.keycloakId, username: user.username, firstName: name, lastName: tag, roles };
    };
    const admin = await account('admin', ['ADMIN']);
    const director = await account('directeur', ['DIRECTEUR']);
    const cashier = await account('caissier', ['COMPTABLE']);
    const teacher = await account('enseignant', ['ENSEIGNANT']);

    // A request from the cashier: the direction is told, not the other staff.
    await assert.rejects(requests.create(cashier, { kind: 'NOPE', subject: 'Test' }), /Type de demande invalide/);
    await assert.rejects(requests.create(cashier, { kind: 'DISCOUNT', subject: 'x' }), /objet/);
    await assert.rejects(requests.create(cashier, { kind: 'DISCOUNT', subject: 'Remise', amount: '-5' }), /Montant invalide/);
    const request = await requests.create(cashier, { kind: 'DISCOUNT', subject: `Remise famille ${tag}`, message: 'Trois enfants inscrits.', amount: '10 000' });
    assert.match(request.number, /^DEM-\d{4}-/);
    assert.equal(request.amount, 10000);
    assert.equal(request.status, 'PENDING');
    await wait(300);
    const [toDirector] = await mine(director.userId);
    assert.equal(toDirector?.category, 'demandes');
    assert.match(toDirector.title, /Nouvelle demande : Remise famille/);
    assert.match(toDirector.body, /caissier .* Réduction ou remise · 10 000 F/);
    assert.equal((await mine(admin.userId)).length, 1);
    assert.equal((await mine(cashier.userId)).length, 0, 'the author is not notified of his own request');
    assert.equal((await mine(teacher.userId)).length, 0);

    // Each one sees his own; the direction sees everything.
    assert.ok((await requests.list(director)).items.some(row => row.id === request.id));
    assert.equal((await requests.list(director)).canDecide, true);
    assert.equal((await requests.list(teacher)).items.some(row => row.id === request.id), false);
    assert.equal((await requests.list(cashier, 'PENDING')).pending >= 1, true);

    // Only the direction answers; a refusal needs a reason; the author is told.
    await assert.rejects(requests.decide(cashier, request.id, { decision: 'APPROVED' }), /Seule la direction/);
    await assert.rejects(requests.decide(director, request.id, { decision: 'REJECTED' }), /motif du refus/);
    const decided = await requests.decide(director, request.id, { decision: 'APPROVED', note: 'D’accord pour cette année.' });
    assert.equal(decided.status, 'APPROVED');
    assert.match(decided.decidedByName, /directeur/);
    await assert.rejects(requests.decide(admin, request.id, { decision: 'REJECTED', note: 'non' }), /déjà été traitée/);
    await assert.rejects(requests.cancel(cashier, request.id), /déjà reçu une réponse/);
    await wait(300);
    const answer = (await mine(cashier.userId)).find(row => row.title.startsWith('Demande acceptée'));
    assert.ok(answer, 'the author learns the answer');
    assert.match(answer.body, /D’accord pour cette année/);

    // The author withdraws a pending request; nobody else can.
    const leave = await requests.create(teacher, { kind: 'LEAVE', subject: `Permission vendredi ${tag}` });
    await assert.rejects(requests.cancel(cashier, leave.id), /Seul l’auteur/);
    assert.equal((await requests.cancel(teacher, leave.id)).status, 'CANCELLED');

    // A director's own request is answered by the administrator.
    const own = await requests.create(director, { kind: 'EXPENSE', subject: `Achat craies ${tag}`, amount: 5000 });
    await assert.rejects(requests.decide(director, own.id, { decision: 'APPROVED' }), /administrateur/);
    assert.equal((await requests.decide(admin, own.id, { decision: 'REJECTED', note: 'Budget épuisé' })).status, 'REJECTED');

    // A request to one account: only that account is told, only that account answers.
    const oustaz = await account('oustaz', ['OUSTAZ']);
    const parent = await account('parent', ['PARENT']);
    const parentStaff = await account('parentcaissier', ['COMPTABLE', 'PARENT']);
    const teacherSees = (await requests.recipients(teacher)).accounts.map(row => row.id);
    assert.ok(teacherSees.includes(cashier.userId) && teacherSees.includes(oustaz.userId) && teacherSees.includes(parentStaff.userId));
    assert.equal(teacherSees.includes(parent.userId), false, 'a teacher does not see the parents');
    assert.equal((await requests.recipients(oustaz)).accounts.some(row => row.id === parent.userId), false, 'an oustaz does not see the parents');
    assert.ok((await requests.recipients(admin)).accounts.some(row => row.id === parent.userId));
    assert.ok((await requests.recipients(cashier)).accounts.some(row => row.id === parent.userId));
    const parentSees = (await requests.recipients(parent)).accounts.map(row => row.id);
    assert.ok(parentSees.includes(cashier.userId) && parentSees.includes(director.userId));
    assert.equal(parentSees.includes(teacher.userId) || parentSees.includes(oustaz.userId), false, 'a parent asks the administration only');
    await assert.rejects(requests.create(teacher, { kind: 'OTHER', subject: `Question ${tag}`, recipientId: parent.userId }), /Destinataire introuvable/);
    const toCashier = await requests.create(oustaz, { kind: 'EXPENSE', subject: `Achat de Corans ${tag}`, amount: 20000, recipientId: cashier.userId });
    assert.equal(toCashier.recipientId, cashier.userId);
    await wait(300);
    assert.ok((await mine(cashier.userId)).some(row => row.title.includes('Achat de Corans')));
    assert.equal((await mine(director.userId)).some(row => row.title.includes('Achat de Corans')), false, 'the direction is not told of a request to someone else');
    assert.ok((await requests.list(cashier)).items.find(row => row.id === toCashier.id)?.canAnswer);
    assert.equal((await requests.list(teacher)).items.some(row => row.id === toCashier.id), false);
    assert.equal((await requests.list(director)).items.some(row => row.id === toCashier.id), false);
    assert.ok((await requests.list(admin)).items.some(row => row.id === toCashier.id), 'the administrator sees every request');
    await assert.rejects(requests.decide(director, toCashier.id, { decision: 'APPROVED' }), /répond à cette demande/);
    assert.equal((await requests.decide(cashier, toCashier.id, { decision: 'APPROVED', note: 'Passez à la caisse' })).status, 'APPROVED');
    await wait(300);
    assert.ok((await mine(oustaz.userId)).some(row => row.title.startsWith('Demande acceptée')));
    const toParent = await requests.create(admin, { kind: 'OTHER', subject: `Réunion ${tag}`, recipientId: parent.userId });
    assert.ok((await requests.list(parent)).items.find(row => row.id === toParent.id)?.toMe);
    assert.equal((await requests.decide(parent, toParent.id, { decision: 'REJECTED', note: 'Indisponible' })).status, 'REJECTED');
    const fromParent = await requests.create(parent, { kind: 'LEAVE', subject: `Absence lundi ${tag}` });
    assert.equal(fromParent.recipientId, null);

    // Sign-ins and account changes go to the administrator only, never to the direction.
    announce({ sourceKey: `login:${tag}`, category: 'securite', audience: 'admin', actorId: cashier.userId, title: `Connexion : caissier ${tag}`, body: 'test' });
    await wait(300);
    assert.equal((await mine(admin.userId)).filter(row => row.category === 'securite').length, 1);
    assert.equal((await mine(director.userId)).filter(row => row.category === 'securite').length, 0);
    assert.equal(deviceOf('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1'), 'iPhone · Safari');
    assert.equal(deviceOf('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36'), 'Windows · Chrome');
    // Only the administrator is offered that category in his settings.
    assert.ok((await inbox.settings(admin)).categories.some(row => row.key === 'securite'));
    assert.equal((await inbox.settings(director)).categories.some(row => row.key === 'securite'), false);
    assert.ok((await inbox.settings({ userId: 'x', roles: ['PARENT'] })).categories.some(row => row.key === 'demandes'), 'parents receive requests too');
    console.log('requests: ok');
  } finally {
    inbox.onModuleDestroy();
    await db.inboxNotification.deleteMany({ where: { createdAt: { gte: started } } });
    await db.staffRequest.deleteMany({ where: { subject: { contains: tag } } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
    await db.$disconnect();
  }
})().catch(error => { console.error(error); process.exit(1); });

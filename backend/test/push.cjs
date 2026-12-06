const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { InboxService } = require('../dist/src/inbox/inbox.service');
const { PushService } = require('../dist/src/inbox/push.service');

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  if (!process.env.DATABASE_URL?.includes('_test')) throw Error('Isolated test database required');
  process.env.INBOX_SCANNER = 'off';
  const db = new PrismaClient();
  const push = new PushService(db);
  const sent = [];
  let failWith = null;
  push.sender = async (subscription, payload, options) => {
    if (failWith) { const error = Error('gone'); error.statusCode = failWith; throw error; }
    sent.push({ endpoint: subscription.endpoint, payload: JSON.parse(payload), options });
  };
  const inbox = new InboxService(db, push);
  const tag = 'QA-PUSH-' + randomUUID().slice(0, 8);
  const started = new Date();
  const user = `${tag}-maman`;
  const endpoint = `https://push.example.test/${tag}`;
  const subscription = { endpoint, keys: { p256dh: 'BPublicKeyOfTheBrowser', auth: 'secretAuth' } };
  try {
    // The server keys are created once and kept.
    const { publicKey } = await push.publicKey();
    assert.match(publicKey, /^[A-Za-z0-9_-]{80,}$/);
    assert.equal((await new PushService(db).publicKey()).publicKey, publicKey, 'same keys after a restart');

    await assert.rejects(push.subscribe(user, { subscription: { endpoint: 'http://insecure', keys: subscription.keys } }), /invalide/);
    const saved = await push.subscribe(user, { subscription }, 'Mozilla/5.0 (Linux; Android 14) Chrome/120.0 Mobile Safari/537.36');
    assert.deepEqual(saved, { subscribed: true, devices: 1 });
    assert.equal((await db.pushSubscription.findUnique({ where: { endpoint } })).device, 'Android · Chrome');

    // A notification for the account is also sent to its phone, with the page to open.
    const created = await inbox.publish({ sourceKey: `${tag}:1`, category: 'finances', staff: false, keycloakIds: [user], title: 'Paiement reçu : 10 000 F', body: 'Awa — Mensualité', link: '/finances' });
    assert.equal(created, 1);
    await wait(200);
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0].payload, { title: 'Paiement reçu : 10 000 F', body: 'Awa — Mensualité', link: '/finances', tag: 'finances' });
    assert.equal(sent[0].options.vapidDetails.publicKey, publicKey);
    // The same source read again: no second push.
    await inbox.publish({ sourceKey: `${tag}:1`, category: 'finances', staff: false, keycloakIds: [user], title: 'Paiement reçu : 10 000 F', body: 'Awa — Mensualité' });
    await wait(200);
    assert.equal(sent.length, 1);
    // A muted category is neither in the bell nor on the phone.
    await inbox.saveSettings({ userId: user }, { muted: ['presences'] });
    await inbox.publish({ sourceKey: `${tag}:2`, category: 'presences', staff: false, keycloakIds: [user], title: 'Absence', body: 'Awa est absente.' });
    await wait(200);
    assert.equal(sent.length, 1);

    // The phone signed in with another account now belongs to it.
    await push.subscribe(`${tag}-papa`, { subscription });
    await inbox.publish({ sourceKey: `${tag}:3`, category: 'finances', staff: false, keycloakIds: [user], title: 'Facture', body: 'x' });
    await wait(200);
    assert.equal(sent.length, 1, 'the previous account no longer reaches this phone');
    await push.subscribe(user, { subscription });

    // A phone that no longer exists is forgotten.
    failWith = 410;
    await inbox.publish({ sourceKey: `${tag}:4`, category: 'finances', staff: false, keycloakIds: [user], title: 'Facture', body: 'y' });
    await wait(300);
    assert.equal(await db.pushSubscription.count({ where: { endpoint } }), 0);
    failWith = null;

    // Switched off by the user.
    await push.subscribe(user, { subscription });
    assert.deepEqual(await push.unsubscribe(user, { endpoint }), { subscribed: false });
    assert.equal(await db.pushSubscription.count({ where: { endpoint } }), 0);
    console.log('push: ok');
  } finally {
    await db.pushSubscription.deleteMany({ where: { endpoint } });
    await db.inboxNotification.deleteMany({ where: { createdAt: { gte: started }, userId: { startsWith: tag } } });
    await db.inboxPreference.deleteMany({ where: { userId: { startsWith: tag } } });
    await db.$disconnect();
  }
})().catch(error => { console.error(error); process.exit(1); });

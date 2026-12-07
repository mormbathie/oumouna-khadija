const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { ChatService, chatUnread } = require('../dist/src/chat/chat.service');

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  if (!process.env.DATABASE_URL?.includes('_test')) throw Error('Isolated test database required');
  const db = new PrismaClient();
  const pushed = [];
  const chat = new ChatService(db, { send: async (userIds, message) => { pushed.push({ userIds, message }); return userIds.length; } });
  const tag = 'QA-CHAT-' + randomUUID().slice(0, 8);
  const userIds = [];
  const conversationIds = [];
  try {
    const account = async (name, roles) => {
      const user = await db.user.create({ data: { keycloakId: `${tag}-${name}`, email: `${name}.${tag}@example.test`.toLowerCase(), username: `${name}-${tag}`.toLowerCase(), firstName: name, lastName: tag, roles, role: roles[0] } });
      userIds.push(user.id);
      return { userId: user.keycloakId, username: user.username, firstName: name, lastName: tag, roles };
    };
    const admin = await account('admin', ['ADMIN']);
    const cashier = await account('caissier', ['COMPTABLE']);
    const teacher = await account('enseignant', ['ENSEIGNANT']);
    const oustaz = await account('oustaz', ['OUSTAZ']);
    const parent = await account('parent', ['PARENT']);

    // Teachers and oustaz never see the parents; parents only the administration.
    const ids = async actor => (await chat.contacts(actor)).map(row => row.id);
    assert.equal((await ids(teacher)).includes(parent.userId), false);
    assert.equal((await ids(oustaz)).includes(parent.userId), false);
    assert.ok((await ids(cashier)).includes(parent.userId));
    assert.equal((await ids(parent)).includes(teacher.userId), false);
    assert.ok((await ids(parent)).includes(cashier.userId));
    await assert.rejects(chat.open(teacher, { kind: 'DIRECT', userId: parent.userId }), /non autorisé/);
    await assert.rejects(chat.open(parent, { kind: 'DIRECT', userId: oustaz.userId }), /non autorisé/);

    // One conversation per pair, whoever opens it.
    const direct = await chat.open(teacher, { kind: 'DIRECT', userId: oustaz.userId });
    conversationIds.push(direct.id);
    assert.equal((await chat.open(oustaz, { kind: 'DIRECT', userId: teacher.userId })).id, direct.id);
    assert.equal(direct.title, `oustaz ${tag}`);
    await assert.rejects(chat.send(teacher, direct.id, { body: '   ' }), /Écrivez un message/);
    await chat.send(teacher, direct.id, { body: `Salam ${tag}` });
    assert.equal(await chatUnread(db, oustaz.userId), 1);
    assert.equal(await chatUnread(db, teacher.userId), 0, 'one\'s own message is read');
    await wait(100);
    assert.deepEqual(pushed.at(-1).userIds, [oustaz.userId]);
    assert.match(pushed.at(-1).message.title, /enseignant/);
    // A second message before reading: no second phone notification.
    await chat.send(teacher, direct.id, { body: 'Vous êtes là ?' });
    await wait(100);
    assert.equal(pushed.filter(row => row.userIds.includes(oustaz.userId)).length, 1);
    const read = await chat.messages(oustaz, direct.id, {});
    assert.deepEqual(read.items.map(row => row.body), [`Salam ${tag}`, 'Vous êtes là ?']);
    assert.equal(await chatUnread(db, oustaz.userId), 0);
    await assert.rejects(chat.messages(cashier, direct.id, {}), /ne faites pas partie/);
    const after = read.items.at(-1).createdAt.toISOString();
    const reply = await chat.send(oustaz, direct.id, { body: 'Oui' });
    assert.deepEqual((await chat.messages(teacher, direct.id, { after })).items.map(row => row.body), ['Oui']);
    await assert.rejects(chat.remove(teacher, reply.id), /Seul l’auteur/);
    await chat.remove(oustaz, reply.id);
    assert.equal((await chat.messages(teacher, direct.id, {})).items.at(-1).deleted, true);

    // Groups: never teachers or oustaz with parents.
    await assert.rejects(chat.open(cashier, { kind: 'GROUP', title: 'Mélange', memberIds: [teacher.userId, parent.userId] }), /ne peut pas être dans un groupe avec des parents/);
    await assert.rejects(chat.open(teacher, { kind: 'GROUP', title: 'Avec parent', memberIds: [parent.userId] }), /non autorisée/);
    const staffGroup = await chat.open(admin, { kind: 'GROUP', title: `Personnel ${tag}`, memberIds: [cashier.userId, teacher.userId, oustaz.userId] });
    conversationIds.push(staffGroup.id);
    assert.equal(staffGroup.members.length, 4);
    await chat.send(admin, staffGroup.id, { body: 'Réunion demain 9 h' });
    assert.equal(await chatUnread(db, cashier.userId), 1);
    await assert.rejects(chat.addMembers(admin, staffGroup.id, { memberIds: [parent.userId] }), /parents/);
    await assert.rejects(chat.addMembers(teacher, staffGroup.id, { memberIds: [cashier.userId] }), /créateur/);
    await chat.leave(teacher, staffGroup.id);
    await assert.rejects(chat.messages(teacher, staffGroup.id, {}), /ne faites pas partie/);
    const parentsGroup = await chat.open(cashier, { kind: 'GROUP', title: `Parents ${tag}`, memberIds: [parent.userId, admin.userId] });
    conversationIds.push(parentsGroup.id);

    // Support: the administrators see and answer every request for help.
    const support = await chat.open(parent, { kind: 'SUPPORT' });
    conversationIds.push(support.id);
    assert.equal((await chat.open(parent, { kind: 'SUPPORT' })).id, support.id);
    await chat.send(parent, support.id, { body: 'Je n’arrive pas à télécharger le reçu' });
    const adminList = await chat.list(admin);
    const seen = adminList.items.find(row => row.id === support.id);
    assert.ok(seen, 'the administrator sees the support conversation');
    assert.match(seen.title, /Support · parent/);
    assert.equal(seen.unread, 1);
    await chat.send(admin, support.id, { body: 'Essayez à nouveau, c’est corrigé.' });
    assert.equal((await chat.list(parent)).items.find(row => row.id === support.id).unread, 1);
    assert.equal((await chat.list(cashier)).items.some(row => row.id === support.id), false, 'the support is for the administrators');
    // Profile photos: shown to whoever can see the account, never a parent's to a teacher or an oustaz.
    const png = Buffer.from('89504e470d0a1a0a', 'hex');
    await db.accountProfile.create({ data: { keycloakId: parent.userId, photo: png, photoMime: 'image/png' } });
    await db.accountProfile.create({ data: { keycloakId: cashier.userId, photo: png, photoMime: 'image/png' } });
    assert.ok((await chat.contacts(admin)).find(row => row.id === parent.userId).photo, 'the photo version is given');
    assert.equal((await chat.contacts(admin)).find(row => row.id === teacher.userId).photo, null);
    assert.ok((await chat.photo(admin, parent.userId)));
    assert.ok((await chat.photo(parent, cashier.userId)));
    await assert.rejects(chat.photo(teacher, parent.userId), /non autorisée/);
    await assert.rejects(chat.photo(oustaz, parent.userId), /non autorisée/);
    await assert.rejects(chat.photo(admin, teacher.userId), /indisponible/);
    assert.ok((await chat.list(parent)).items.find(row => row.id === support.id).members.some(member => member.userId === parent.userId && member.photo));
    console.log('chat: ok');
  } finally {
    await db.chatConversation.deleteMany({ where: { OR: [{ id: { in: conversationIds } }, { createdByName: { contains: tag } }] } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
    await db.$disconnect();
  }
})().catch(error => { console.error(error); process.exit(1); });

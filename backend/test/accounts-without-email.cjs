const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { UsersService } = require('../dist/src/users/users.service');
const { AuthService } = require('../dist/src/auth/auth.service');

// Accounts without e-mail (sign-in with username or phone, temporary password shown once),
// one phone number per account, and a parent put on the APE board with their own parent access.
class FakeKeycloak {
  constructor() { this.users = new Map(); this.mappings = new Map(); this.passwords = new Map(); this.actions = []; }
  async request(path, init = {}) {
    const method = init.method || 'GET', body = init.body ? JSON.parse(init.body) : null;
    let m;
    if (method === 'POST' && path === '/users') {
      if ([...this.users.values()].some(user => user.username === body.username)) { const { ConflictException } = require('@nestjs/common'); throw new ConflictException('User exists'); }
      const id = 'kc-' + randomUUID(); this.users.set(id, { id, enabled: true, requiredActions: [], ...body }); this.mappings.set(id, []); return null;
    }
    if (method === 'GET' && (m = path.match(/^\/users\?username=([^&]+)&exact=true$/))) return [...this.users.values()].filter(user => user.username === decodeURIComponent(m[1]));
    if (method === 'GET' && path.startsWith('/users?max=')) return [...this.users.values()];
    if ((m = path.match(/^\/users\/([^/]+)\/reset-password$/))) { this.passwords.set(decodeURIComponent(m[1]), body); return null; }
    if ((m = path.match(/^\/users\/([^/]+)\/role-mappings\/realm$/))) {
      const id = decodeURIComponent(m[1]);
      if (method === 'GET') return this.mappings.get(id) || [];
      if (method === 'POST') { this.mappings.set(id, [...(this.mappings.get(id) || []), ...body]); return null; }
      if (method === 'DELETE') { this.mappings.set(id, (this.mappings.get(id) || []).filter(role => !body.some(gone => gone.name === role.name))); return null; }
    }
    if ((m = path.match(/^\/users\/([^/]+)\/execute-actions-email/))) { this.actions.push({ id: decodeURIComponent(m[1]), body }); return null; }
    if ((m = path.match(/^\/roles\/([^/]+)$/))) return { id: 'role-' + m[1], name: decodeURIComponent(m[1]) };
    if ((m = path.match(/^\/users\/([^/?]+)$/))) {
      const id = decodeURIComponent(m[1]);
      if (method === 'GET') return this.users.get(id);
      if (method === 'PUT') { this.users.set(id, { ...this.users.get(id), ...body }); return null; }
      if (method === 'DELETE') { this.users.delete(id); return null; }
    }
    throw new Error(`unexpected Keycloak call ${method} ${path}`);
  }
}

(async () => {
  if (!process.env.DATABASE_URL?.includes('_test')) throw Error('Isolated test database required');
  const db = new PrismaClient();
  const kc = new FakeKeycloak();
  const auth = new AuthService({ get: () => undefined }, db);
  const service = new UsersService({ get: () => undefined }, db, auth);
  service.request = (path, init) => kc.request(path, init);
  const tag = 'qa' + randomUUID().slice(0, 6);
  const admin = { userId: 'qa-admin', username: 'qa', firstName: 'QA', lastName: 'Admin', roles: ['ADMIN'] };
  const parents = [];
  try {
    // Without e-mail: technical address, temporary password shown once, changed at the first sign-in.
    const president = await service.create({ username: `${tag}-president`, email: '', firstName: 'Président', lastName: 'APE', roles: ['ASSOCIATION_PARENTS'], phone: '77 912 34 56' });
    assert.equal(president.email, '');
    assert.match(president.temporaryPassword, /^[A-Za-z2-9]{10}$/);
    const account = kc.users.get(president.id);
    assert.equal(account.email, `${tag}-president@personnel.invalid`);
    assert.deepEqual(account.requiredActions, [], 'no Keycloak action: sign-in through the application works');
    assert.equal(kc.passwords.get(president.id).temporary, false);
    const local = await db.user.findUnique({ where: { keycloakId: president.id } });
    assert.deepEqual([local.mustChangePassword, local.roles, local.phone], [true, ['ASSOCIATION_PARENTS'], '77 912 34 56']);
    assert.equal(kc.actions.length, 0, 'no invitation e-mail');

    // Sign-in with the phone number, in any notation.
    assert.equal(await auth.resolveLogin('+221 77 912 34 56'), `${tag}-president`);
    assert.equal(await auth.resolveLogin('779123456'), `${tag}-president`);

    // With an e-mail: the invitation as before.
    const treasurer = await service.create({ username: `${tag}-tresorier`, email: `${tag}@ecole.sn`, firstName: 'Trésorier', lastName: 'APE', roles: ['ASSOCIATION_PARENTS'], phone: '77 912 00 00' });
    assert.equal(treasurer.temporaryPassword, undefined);
    assert.deepEqual(kc.users.get(treasurer.id).requiredActions, ['VERIFY_EMAIL', 'UPDATE_PASSWORD']);
    assert.ok(kc.actions.some(row => row.id === treasurer.id));

    // One number per account.
    await assert.rejects(service.create({ username: `${tag}-double`, firstName: 'Double', lastName: 'APE', roles: ['ENSEIGNANT'], phone: '+221779123456' }), /sert déjà à se connecter au compte « .*-president »/);
    await assert.rejects(service.update(treasurer.id, { email: `${tag}@ecole.sn`, firstName: 'Trésorier', lastName: 'APE', roles: ['ASSOCIATION_PARENTS'], phone: '77 912 34 56' }, 'qa-admin'), /sert déjà/);
    await assert.rejects(service.create({ username: `${tag}-x`, email: 'pas-une-adresse', firstName: 'X', lastName: 'Y', roles: ['ENSEIGNANT'] }), /Adresse e-mail invalide/);

    // Editing without e-mail keeps the account without e-mail; the list shows no technical address.
    await service.update(president.id, { email: '', firstName: 'Président', lastName: 'APE', roles: ['ASSOCIATION_PARENTS'], phone: '77 912 34 56' }, 'qa-admin');
    assert.equal(kc.users.get(president.id).email, `${tag}-president@personnel.invalid`);
    const listed = (await service.findAll()).find(user => user.id === president.id);
    assert.equal(listed.email, '');
    // Adding an e-mail later.
    await service.update(president.id, { email: `${tag}-pres@ecole.sn`, firstName: 'Président', lastName: 'APE', roles: ['ASSOCIATION_PARENTS'], phone: '77 912 34 56' }, 'qa-admin');
    assert.equal(kc.users.get(president.id).email, `${tag}-pres@ecole.sn`);

    // A parent with their own access, put on the APE board: same account and number.
    const parent = await db.parent.create({ data: { firstName: 'Fatou', lastName: tag, phone: '77 913 11 22' } });
    parents.push(parent.id);
    const access = await service.createParentAccount(parent.id, admin);
    assert.equal(access.username, '221779131122');
    await assert.rejects(service.create({ username: `${tag}-fatou`, firstName: 'Fatou', lastName: tag, roles: ['ASSOCIATION_PARENTS'], phone: '77 913 11 22' }), /Membre du bureau de l’APE/);
    const added = await service.setParentApeMember(parent.id, true, admin);
    assert.equal(added.apeMember, true);
    const parentUser = await db.user.findFirst({ where: { parentId: parent.id } });
    assert.deepEqual(parentUser.roles, ['PARENT', 'ASSOCIATION_PARENTS']);
    assert.deepEqual(kc.mappings.get(parentUser.keycloakId).map(role => role.name).sort(), ['ASSOCIATION_PARENTS', 'PARENT']);
    assert.ok(await db.businessAudit.findFirst({ where: { action: 'PARENT_APE_MEMBER_ADDED', entityId: parent.id } }));
    const removed = await service.setParentApeMember(parent.id, false, admin);
    assert.equal(removed.apeMember, false);
    assert.deepEqual((await db.user.findFirst({ where: { parentId: parent.id } })).roles, ['PARENT']);
    await assert.rejects(service.setParentApeMember(parent.id, 'oui', admin), /membre du bureau/);
    console.log('accounts without e-mail: OK');
  } finally {
    await db.businessAudit.deleteMany({ where: { entityId: { in: parents } } });
    await db.user.deleteMany({ where: { OR: [{ username: { startsWith: tag } }, { parentId: { in: parents } }] } });
    await db.parent.deleteMany({ where: { id: { in: parents } } });
    await db.$disconnect();
  }
})().catch(error => { console.error(error); process.exit(1); });

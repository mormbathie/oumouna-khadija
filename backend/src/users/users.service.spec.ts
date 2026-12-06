import { UsersService } from './users.service';
import { BadRequestException, ConflictException } from '@nestjs/common';

jest.mock('@nestjs/config', () => ({ ConfigService: class {} }));

describe('UsersService password changes', () => {
  const config: any = { get: () => undefined };
  const prisma: any = { user: { updateMany: jest.fn().mockResolvedValue({ count: 1 }), findFirst: jest.fn().mockResolvedValue(null) } };
  const auth: any = { directLogin: jest.fn().mockResolvedValue({ access_token: 'valid' }) };

  afterEach(() => jest.clearAllMocks());

  it('lets an administrator reset a password without forcing an external password page', async () => {
    const service = new UsersService(config, prisma, auth);
    const request = jest.spyOn(service as any, 'request').mockResolvedValue(null);

    await service.resetPassword('user-id', 'new-password');

    expect(request).toHaveBeenCalledWith('/users/user-id/reset-password', {
      method: 'PUT',
      body: JSON.stringify({ type: 'password', value: 'new-password', temporary: false }),
    });
    expect(prisma.user.updateMany).toHaveBeenCalledWith({ where: { keycloakId: 'user-id' }, data: { mustChangePassword: true } });
  });

  it('removes only the external password action on an administrator reset', async () => {
    const service = new UsersService(config, prisma, auth);
    const request = jest.spyOn(service as any, 'request').mockImplementation(async (path: string, init?: RequestInit) =>
      path === '/users/user-id' && !init ? { requiredActions: ['UPDATE_PASSWORD', 'VERIFY_EMAIL'] } : null);
    await service.resetPassword('user-id', 'new-password');
    expect(request).toHaveBeenCalledWith('/users/user-id', {
      method: 'PUT', body: JSON.stringify({ id: 'user-id', requiredActions: ['VERIFY_EMAIL'] }),
    });
  });

  it('verifies the current password before changing the signed-in user password', async () => {
    const service = new UsersService(config, prisma, auth);
    const request = jest.spyOn(service as any, 'request').mockResolvedValue(null);

    await service.changeOwnPassword({ userId: 'my-id', username: 'awa' }, 'old-password', 'new-password');

    expect(auth.directLogin).toHaveBeenCalledWith('awa', 'old-password', undefined);
    expect(request).toHaveBeenCalledWith('/users/my-id/reset-password', {
      method: 'PUT',
      body: JSON.stringify({ type: 'password', value: 'new-password', temporary: false }),
    });
    expect(prisma.user.updateMany).toHaveBeenCalledWith({ where: { keycloakId: 'my-id' }, data: { mustChangePassword: false } });
  });

  it('rejects reuse of the current password', async () => {
    const service = new UsersService(config, prisma, auth);
    await expect(service.changeOwnPassword({ userId: 'my-id', username: 'awa' }, 'same-password', 'same-password')).rejects.toBeInstanceOf(BadRequestException);
    expect(auth.directLogin).not.toHaveBeenCalled();
  });

  it('prevents the administrator from removing their own ADMIN role', async () => {
    const service = new UsersService(config, prisma, auth);
    await expect(service.update('my-id', { email: 'admin@school.test', firstName: 'Admin', lastName: 'Test', role: 'ENSEIGNANT' }, 'my-id')).rejects.toBeInstanceOf(ConflictException);
  });

  it('changes an application role while preserving unrelated Keycloak roles', async () => {
    const service = new UsersService(config, prisma, auth);
    const request = jest.spyOn(service as any, 'request').mockImplementation(async (path: string) => {
      if (path === '/users/target-id') return { id: 'target-id', username: 'teacher', enabled: true };
      if (path === '/users/target-id/role-mappings/realm') return [{ name: 'ADMIN' }, { name: 'offline_access' }];
      if (path === '/roles/ENSEIGNANT') return { name: 'ENSEIGNANT' };
      return null;
    });
    jest.spyOn(service, 'syncLocalUser').mockResolvedValue(undefined as any);

    const result = await service.update('target-id', { email: 'teacher@school.test', firstName: 'Awa', lastName: 'Test', role: 'ENSEIGNANT' }, 'admin-id');

    expect(result.roles).toEqual(['ENSEIGNANT']);
    expect(request).toHaveBeenCalledWith('/users/target-id/role-mappings/realm', {
      method: 'DELETE', body: JSON.stringify([{ name: 'ADMIN' }]),
    });
    expect(request).toHaveBeenCalledWith('/users/target-id/role-mappings/realm', {
      method: 'POST', body: JSON.stringify([{ name: 'ENSEIGNANT' }]),
    });
  });

  it('does not claim a newly created address was verified', async () => {
    const service = new UsersService(config, prisma, auth);
    const request = jest.spyOn(service as any, 'request').mockImplementation(async (path: string) => {
      if (path === '/users?username=awa&exact=true') return [{ id: 'new-id', username: 'awa', email: 'awa@example.test' }];
      if (path === '/roles/ENSEIGNANT') return { name: 'ENSEIGNANT' };
      return null;
    });
    jest.spyOn(service, 'syncLocalUser').mockResolvedValue(undefined as any);
    await service.create({ username: 'awa', email: 'awa@example.test', firstName: 'Awa', lastName: 'Test', password: 'temporary-password', role: 'ENSEIGNANT' });
    expect(request).toHaveBeenCalledWith('/users', expect.objectContaining({
      method: 'POST', body: expect.stringContaining('"emailVerified":false'),
    }));
  });

  it('invalidates verification when a user changes their email', async () => {
    const local: any = { user: { updateMany: jest.fn().mockResolvedValue({ count: 1 }), findUnique: jest.fn().mockResolvedValue({ phone: null }), findFirst: jest.fn().mockResolvedValue(null) } };
    const service = new UsersService(config, local, auth);
    let reads = 0;
    const request = jest.spyOn(service as any, 'request').mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === '/users/my-id') return init?.method === 'PUT'
        ? null : { id: 'my-id', username: 'awa', email: reads++ ? 'new@example.test' : 'old@example.test', emailVerified: reads === 1, firstName: 'Awa', lastName: 'Test' };
      return null;
    });
    await service.updateOwnProfile({ userId: 'my-id' }, { firstName: 'Awa', lastName: 'Test', email: 'new@example.test', phone: '' });
    expect(request).toHaveBeenCalledWith('/users/my-id', expect.objectContaining({
      method: 'PUT', body: expect.stringContaining('"emailVerified":false'),
    }));
  });
});

describe('UsersService username e-mails', () => {
  const config: any = { get: (key: string) => key === 'CORS_ORIGINS' ? 'https://ecole.example,https://autre.example' : undefined };
  const auth: any = {};
  const mailer = () => ({ send: jest.fn().mockResolvedValue({ accepted: true }) });

  it('sends the username and the sign-in address, never a password', async () => {
    const mail = mailer();
    const prisma: any = { user: { findFirst: jest.fn().mockResolvedValue({ phone: '77 123 45 67', role: 'ENSEIGNANT', roles: ['ENSEIGNANT'], parent: null }) } };
    const service = new UsersService(config, prisma, auth, mail as any);
    jest.spyOn(service as any, 'request').mockResolvedValue({ id: 'kc-1', username: 'awa.diop', firstName: 'Awa', email: 'Awa@Ecole-Mail.sn' });
    await expect(service.sendUsername('kc-1')).resolves.toEqual({ sent: true, email: 'awa@ecole-mail.sn', username: 'awa.diop' });
    const [to, subject, text] = mail.send.mock.calls[0];
    expect(to).toBe('awa@ecole-mail.sn');
    expect(subject).toMatch(/nom d’utilisateur/);
    expect(text).toContain('Nom d’utilisateur : awa.diop');
    expect(text).toContain('https://ecole.example/login');
    expect(text).toContain('77 123 45 67');
    expect(text).toMatch(/Mot de passe oublié/);
    expect(text).not.toMatch(/Mot de passe provisoire :/);
  });

  it('writes to a parent at the address of their parent record (their account address is technical)', async () => {
    const mail = mailer();
    const prisma: any = { user: { findFirst: jest.fn().mockResolvedValue({ phone: '771234567', role: 'PARENT', roles: ['PARENT'], parent: { email: 'papa@gmail.com' } }) } };
    const service = new UsersService(config, prisma, auth, mail as any);
    jest.spyOn(service as any, 'request').mockResolvedValue({ id: 'kc-2', username: '221771234567', firstName: 'Moussa', email: '221771234567@parents.invalid' });
    await service.sendUsername('kc-2', 'created');
    expect(mail.send.mock.calls[0][0]).toBe('papa@gmail.com');
    expect(mail.send.mock.calls[0][2]).toContain('Nom d’utilisateur : 221771234567');
    expect(mail.send.mock.calls[0][2]).not.toContain('aussi vous connecter avec votre numéro');
  });

  it('refuses accounts without a real mailbox', async () => {
    const mail = mailer();
    const prisma: any = { user: { findFirst: jest.fn().mockResolvedValue({ phone: '', role: 'ENSEIGNANT', roles: ['ENSEIGNANT'], parent: null }) } };
    const service = new UsersService(config, prisma, auth, mail as any);
    jest.spyOn(service as any, 'request').mockResolvedValue({ id: 'kc-3', username: 'modou.sarr', email: 'modou.sarr@personnel.invalid' });
    await expect(service.sendUsername('kc-3')).rejects.toBeInstanceOf(BadRequestException);
    expect(mail.send).not.toHaveBeenCalled();
  });

  it('lists who can be reached, and who must be told another way', async () => {
    const prisma: any = { user: { findMany: jest.fn().mockResolvedValue([{ keycloakId: 'p', role: 'PARENT', roles: ['PARENT'], phone: '', parent: { email: 'mere@gmail.com', phone: '' } }]) } };
    const service = new UsersService(config, prisma, auth, mailer() as any);
    jest.spyOn(service as any, 'request').mockResolvedValue([
      { id: 's', username: 'staff', firstName: 'Zoé', lastName: 'B', email: 'staff@yahoo.fr', enabled: true },
      { id: 'p', username: '221770000000', firstName: 'Aïda', lastName: 'N', email: '221770000000@parents.invalid', enabled: true },
      { id: 'x', username: 'imported', firstName: 'Ibou', lastName: 'K', email: 'imported@personnel.invalid', enabled: true },
      { id: 'off', username: 'gone', email: 'gone@gmail.com', enabled: false },
      { id: 't', username: 'demo', firstName: 'Ibou', lastName: 'A', email: 'demo@example.com', enabled: true },
    ]);
    const list = await service.usernameRecipients();
    expect(list.map(item => [item.id, item.email, item.parent])).toEqual([['p', 'mere@gmail.com', true], ['s', 'staff@yahoo.fr', false], ['t', null, false], ['x', null, false]]);
  });

  it('creates the account even when the username e-mail cannot be sent', async () => {
    const mail = { send: jest.fn().mockRejectedValue(new Error('SMTP down')) };
    const prisma: any = { user: { updateMany: jest.fn(), findFirst: jest.fn().mockResolvedValue(null), upsert: jest.fn(), findUnique: jest.fn().mockResolvedValue(null), create: jest.fn(), update: jest.fn() },
      userQuranCircle: { deleteMany: jest.fn(), createMany: jest.fn() }, $transaction: jest.fn(async (ops: any) => Array.isArray(ops) ? Promise.all(ops) : ops(prisma)) };
    const service = new UsersService(config, prisma, auth, mail as any);
    jest.spyOn(service as any, 'request').mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === '/users' && init?.method === 'POST') return null;
      if (path.startsWith('/users?username=')) return [{ id: 'kc-9', username: 'new.user', email: 'new@gmail.com' }];
      if (path === '/users/kc-9' && !init) return { id: 'kc-9', username: 'new.user', email: 'new@gmail.com' };
      return null;
    });
    jest.spyOn(service as any, 'ensureRealmRole').mockResolvedValue({ id: 'r', name: 'ENSEIGNANT' });
    jest.spyOn(service as any, 'syncLocalUser').mockResolvedValue(undefined);
    jest.spyOn(service as any, 'saveCircles').mockResolvedValue(undefined);
    const created = await service.create({ username: 'new.user', email: 'new@gmail.com', firstName: 'New', lastName: 'User', roles: ['ENSEIGNANT'] });
    expect(created).toEqual(expect.objectContaining({ invitationSent: true, usernameSent: false }));
    expect(mail.send).toHaveBeenCalledTimes(1);
  });
});

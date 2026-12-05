import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { AppLockService, MAX_PIN_FAILURES, hashPin, needsPhone, pinMatches, validPin } from './app-lock.service';

describe('application lock', () => {
  it('accepts 4 to 6 digits and refuses guessable codes', () => {
    expect(validPin('2580')).toBe('2580');
    expect(validPin('739146')).toBe('739146');
    for (const pin of ['123', '1234567', '12a4', '0000', '1234', '9876', '', null]) expect(() => validPin(pin)).toThrow(BadRequestException);
  });

  it('stores a salted hash that only the same code matches', async () => {
    const stored = await hashPin('2580');
    expect(stored).not.toContain('2580');
    expect(stored).not.toBe(await hashPin('2580'));
    await expect(pinMatches('2580', stored)).resolves.toBe(true);
    await expect(pinMatches('2581', stored)).resolves.toBe(false);
    await expect(pinMatches('2580', 'garbage')).resolves.toBe(false);
  });

  it('asks for a phone number only when the account has none to sign in with', () => {
    expect(needsPhone({ username: 'mor', phone: null })).toBe(true);
    expect(needsPhone({ username: 'mor', phone: '  ' })).toBe(true);
    expect(needsPhone({ username: 'mor', phone: '77 123 45 67' })).toBe(false);
    expect(needsPhone({ username: '221771234567', phone: null })).toBe(false);
    expect(needsPhone(null)).toBe(false);
  });

  function service(pinRow: any, others: any[] = []) {
    const prisma: any = {
      user: {
        findUnique: jest.fn().mockResolvedValue({ id: 'u1', keycloakId: 'k1', username: 'mor', phone: null, pin: pinRow ? { keycloakId: 'k1' } : null }),
        findMany: jest.fn().mockResolvedValue(others),
        update: jest.fn().mockResolvedValue({}),
      },
      accountPin: {
        findUnique: jest.fn().mockImplementation(() => Promise.resolve(pinRow)),
        update: jest.fn().mockImplementation(({ data }) => { Object.assign(pinRow, data); return Promise.resolve(pinRow); }),
        upsert: jest.fn().mockResolvedValue({}),
      },
    };
    return { lock: new AppLockService(prisma), prisma };
  }

  it('closes the session after too many wrong codes and resets the counter on success', async () => {
    const row = { keycloakId: 'k1', hash: await hashPin('2580'), failures: 0 };
    const { lock } = service(row);
    const actor = { userId: 'k1' };
    for (let attempt = 1; attempt < MAX_PIN_FAILURES; attempt++) {
      await expect(lock.verifyPin(actor, '1111')).rejects.toMatchObject({ response: { code: 'PIN_INVALID', remaining: MAX_PIN_FAILURES - attempt } });
    }
    await expect(lock.verifyPin(actor, '1111')).rejects.toMatchObject({ response: { code: 'PIN_LOCKED' } });
    expect(row.failures).toBe(0);
    row.failures = 2;
    await expect(lock.verifyPin(actor, '2580')).resolves.toEqual({ unlocked: true });
    expect(row.failures).toBe(0);
  });

  it('replaces an existing code only with the current one or right after a password sign-in', async () => {
    const row = { keycloakId: 'k1', hash: await hashPin('2580'), failures: 0 };
    const { lock, prisma } = service(row);
    const row2: any = row;
    row2.signedInAt = new Date(Date.now() - 3600_000);
    await expect(lock.setPin({ userId: 'k1' }, { pin: '7391' })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(lock.setPin({ userId: 'k1' }, { pin: '7391', currentPin: '2580' })).resolves.toEqual({ hasPin: true });
    row2.signedInAt = new Date(Date.now() - 60_000);
    await expect(lock.setPin({ userId: 'k1' }, { pin: '7391' })).resolves.toEqual({ hasPin: true });
    expect(prisma.accountPin.upsert).toHaveBeenCalledTimes(2);
  });

  it('refuses a phone number already used to sign in by another account', async () => {
    await expect(service(null, [{ username: 'awa', phone: '+221 77 123 45 67' }]).lock.savePhone({ userId: 'k1' }, '77 123 45 67')).rejects.toBeInstanceOf(ConflictException);
    await expect(service(null, [{ username: '221771234567', phone: null }]).lock.savePhone({ userId: 'k1' }, '771234567')).rejects.toBeInstanceOf(ConflictException);
    await expect(service(null).lock.savePhone({ userId: 'k1' }, '12')).rejects.toBeInstanceOf(BadRequestException);
    const { lock, prisma } = service(null, [{ username: 'awa', phone: '76 000 00 00' }]);
    await expect(lock.savePhone({ userId: 'k1' }, '77 123 45 67')).resolves.toEqual({ phone: '77 123 45 67', needsPhone: false });
    expect(prisma.user.update).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { phone: '77 123 45 67' } });
  });
});

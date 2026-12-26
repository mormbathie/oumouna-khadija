import { ForbiddenException } from '@nestjs/common';
import { PermissionsService } from './permissions.service';
jest.mock('../classes/classes.service', () => ({ ClassesService: class {} }));
jest.mock('../auth/guards/jwt-auth.guard', () => ({ JwtAuthGuard: class {} }));
import { ClassesController } from '../classes/classes.controller';

const prisma = (stored?: Record<string, string[]>) => {
  const db: any = {
    appSetting: { findUnique: jest.fn(async () => (stored ? { value: JSON.stringify(stored) } : null)), upsert: jest.fn(async () => ({})) },
    businessAudit: { create: jest.fn(async () => ({})) },
  };
  db.$transaction = jest.fn(async (ops: any[]) => Promise.all(ops));
  return db;
};
const actor = { userId: 'a1', username: 'admin', roles: ['ADMIN'] };
const accountant = { roles: ['COMPTABLE'] };

describe('PermissionsService', () => {
  it('gives the accountant classes, subjects and teachers by default, never the amounts', async () => {
    const service = new PermissionsService(prisma()); await service.reload();
    expect(await service.mine(accountant)).toEqual({ 'classes.manage': true, 'classes.amounts': false, 'classes.teachers': true, 'subjects.manage': true, 'certificates.create': true, 'certificates.cancel': false });
    expect(service.can({ roles: ['DIRECTEUR'] }, 'classes.amounts')).toBe(true);
    expect(service.can({ roles: ['ADMIN'] }, 'classes.amounts')).toBe(true);
    expect(() => service.assert(accountant, 'classes.amounts')).toThrow(ForbiddenException);
  });

  it('follows the administrator’s choice and records it', async () => {
    const db = prisma(); const service = new PermissionsService(db); await service.reload();
    await service.set('classes.manage', ['DIRECTEUR'], actor);
    expect(service.can(accountant, 'classes.manage')).toBe(false);
    expect(db.businessAudit.create).toHaveBeenCalled();
    await expect(service.set('classes.manage', ['PARENT'], actor)).rejects.toThrow('Rôles invalides.');
    await expect(service.set('unknown', [], actor)).rejects.toThrow('Droit inconnu.');
  });
});

describe('ClassesController with access rights', () => {
  const setup = async () => {
    const permissions = new PermissionsService(prisma()); await permissions.reload();
    const classes: any = { create: jest.fn(async () => ({})), update: jest.fn(async () => ({})) };
    return { classes, controller: new ClassesController(classes, permissions, {} as any) };
  };

  it('lets the accountant create a class but drops the amounts and inherits them', async () => {
    const { classes, controller } = await setup();
    await controller.create({ name: 'CI B', level: 'CI', monthlyTuition: 1, registrationFee: 2 }, accountant);
    expect(classes.create).toHaveBeenCalledWith({ name: 'CI B', level: 'CI' }, { inheritAmounts: true });
  });

  it('refuses an amount change from the accountant but accepts other changes', async () => {
    const { classes, controller } = await setup();
    await expect(controller.update('c1', { name: 'CI B', monthlyTuition: 5 }, accountant)).rejects.toThrow(ForbiddenException);
    await controller.update('c1', { name: 'CI B', teacherId: 't1' }, accountant);
    expect(classes.update).toHaveBeenCalledWith('c1', { name: 'CI B', teacherId: 't1' });
  });
});

import { Reflector } from '@nestjs/core';
import { RolesGuard } from './roles.guard';
import { ROLES_KEY } from '../decorators/roles.decorator';

describe('Role access', () => {
  const context = (roles: string[], required: string[]) => {
    function handler() {}
    Reflect.defineMetadata(ROLES_KEY, required, handler);
    return { getHandler: () => handler, getClass: () => class {}, switchToHttp: () => ({ getRequest: () => ({ user: { roles } }) }) } as any;
  };
  const guard = new RolesGuard(new Reflector());

  it('lets the administrator use every role’s features', () => {
    expect(guard.canActivate(context(['ADMIN'], ['DIRECTEUR']))).toBe(true);
    expect(guard.canActivate(context(['ADMIN'], ['COMPTABLE']))).toBe(true);
    expect(guard.canActivate(context(['admin'], ['SURVEILLANT_INTERNAT']))).toBe(true);
  });

  it('keeps other roles limited to their own features', () => {
    expect(guard.canActivate(context(['DIRECTEUR'], ['DIRECTEUR']))).toBe(true);
    expect(() => guard.canActivate(context(['COMPTABLE'], ['DIRECTEUR']))).toThrow('Accès refusé');
    expect(() => guard.canActivate(context(['DIRECTEUR'], ['ADMIN']))).toThrow('Accès refusé');
  });
});

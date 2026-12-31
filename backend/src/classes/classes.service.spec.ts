jest.mock('../users/users.service', () => ({ UsersService: class {} }));
import { ClassesService } from './classes.service';

describe('ClassesService.getTeachers', () => {
  it('lists a teacher created without an e-mail (placeholder address), not a disabled one or a non-teacher', async () => {
    const findMany = jest.fn().mockResolvedValue([
      { id: 'u1', keycloakId: 'k1', username: 'fatima', firstName: 'Fatima', lastName: 'Diagne' },
      { id: 'u2', keycloakId: 'k2', username: 'awa', firstName: 'Awa', lastName: 'Ndiaye' },
    ]);
    const users = { findAll: jest.fn().mockResolvedValue([
      { id: 'k1', enabled: true, roles: ['ENSEIGNANT'], email: '' },
      { id: 'k2', enabled: true, roles: ['OUSTAZ'], email: 'awa@gmail.com' },
      { id: 'k3', enabled: false, roles: ['ENSEIGNANT'], email: 'old@gmail.com' },
      { id: 'k4', enabled: true, roles: ['COMPTABLE'], email: 'cpt@gmail.com' },
    ]) };
    const service = new ClassesService({ user: { findMany } } as any, users as any);
    const teachers = await service.getTeachers();
    expect(findMany.mock.calls[0][0].where.keycloakId).toEqual({ in: ['k1', 'k2'] });
    expect(teachers).toEqual([
      { id: 'u1', username: 'fatima', firstName: 'Fatima', lastName: 'Diagne', email: '' },
      { id: 'u2', username: 'awa', firstName: 'Awa', lastName: 'Ndiaye', email: 'awa@gmail.com' },
    ]);
  });
});

jest.mock('@nestjs/config', () => ({ ConfigService: class {} }));
import { AccountSecurityService } from './account-security.service';

const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as any;
describe('Connexion en deux étapes — compte avec application d’authentification', () => {
  const service = () => new AccountSecurityService({ get: (key: string) => ({ KEYCLOAK_ADMIN_USERNAME: 'a', KEYCLOAK_ADMIN_PASSWORD: 'b' } as Record<string, string>)[key] } as any);
  afterEach(() => jest.restoreAllMocks());
  const mockKeycloak = (users: any[], credentials: any[]) => jest.spyOn(global, 'fetch').mockImplementation(async (url: any) => {
    const u = String(url);
    if (u.includes('/protocol/openid-connect/token')) return json({ access_token: 't' });
    if (u.includes('/credentials')) return json(credentials);
    return json(users);
  });

  it('demande le code quand le compte a un OTP', async () => {
    mockKeycloak([{ id: 'u1', enabled: true }], [{ type: 'password' }, { type: 'otp' }]);
    await expect(service().requiresOtp('Aicha', '1.1.1.1')).resolves.toBe(true);
  });
  it('ne le demande pas sans OTP, ni pour un compte inconnu ou désactivé', async () => {
    mockKeycloak([{ id: 'u1', enabled: true }], [{ type: 'password' }]);
    await expect(service().requiresOtp('aicha', '1.1.1.2')).resolves.toBe(false);
    jest.restoreAllMocks(); mockKeycloak([], []);
    await expect(service().requiresOtp('inconnu', '1.1.1.2')).resolves.toBe(false);
    jest.restoreAllMocks(); mockKeycloak([{ id: 'u1', enabled: false }], [{ type: 'otp' }]);
    await expect(service().requiresOtp('aicha', '1.1.1.2')).resolves.toBe(false);
  });
  it('répond non si le service de sécurité est indisponible', async () => {
    jest.spyOn(global, 'fetch').mockRejectedValue(new Error('down'));
    await expect(service().requiresOtp('aicha', '1.1.1.3')).resolves.toBe(false);
  });
});

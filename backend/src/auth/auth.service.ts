import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { whatsappNumber } from '../notifications/whatsapp-templates';

// Parents sign in with their mobile number, typed in any usual notation.
export function loginIdentifier(value: string) {
  const input = String(value || '').trim();
  if (/^[+\d][\d\s().-]*$/.test(input)) return whatsappNumber(input) || input;
  return input;
}

@Injectable()
export class AuthService {
  constructor(
    private configService: ConfigService,
    private prisma: PrismaService,
  ) {}

  private get tokenUrl() {
    const keycloakUrl = this.configService.get<string>('KEYCLOAK_INTERNAL_URL') ||
      this.configService.get<string>('KEYCLOAK_AUTH_SERVER_URL') || 'http://localhost:8080';
    const realm = this.configService.get<string>('KEYCLOAK_REALM') || 'oumouna-khadija';
    return `${keycloakUrl}/realms/${realm}/protocol/openid-connect/token`;
  }

  private get clientId() {
    return this.configService.get<string>('KEYCLOAK_CLIENT_ID') || 'oumouna-khadija-app';
  }

  private async exchangeToken(params: Record<string, string>) {
    const response = await fetch(this.tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: this.clientId, ...params }),
    });
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      const description = String(errorData.error_description || 'Identifiants invalides');
      if (/account is not fully set up/i.test(description)) {
        throw new ForbiddenException({ code: 'PASSWORD_UPDATE_REQUIRED', message: 'Votre compte nécessite une mise à jour. Contactez un administrateur pour réinitialiser le mot de passe.' });
      }
      throw new UnauthorizedException('Identifiant, mot de passe ou code de vérification incorrect.');
    }
    return response.json();
  }

  /**
   * Sign-in with a phone number: a parent account is named after its number; a staff account is
   * found from the phone saved on it (only when exactly one account carries that number).
   */
  async resolveLogin(rawUsername: string) {
    const username = loginIdentifier(rawUsername);
    if (!/^\d{6,15}$/.test(username)) return username;
    if (await this.prisma.user.findFirst({ where: { username }, select: { id: true } })) return username;
    const staff = (await this.prisma.user.findMany({ where: { phone: { not: null } }, select: { username: true, phone: true } }))
      .filter(user => user.username && loginIdentifier(user.phone || '') === username);
    return staff.length === 1 ? staff[0].username! : username;
  }

  async directLogin(rawUsername: string, password: string, totp?: string) {
    const username = await this.resolveLogin(rawUsername);
    try {
      const tokenData = await this.exchangeToken({ grant_type: 'password', username, password, ...(totp ? { totp } : {}) });

      // Find or sync local user in db
      const localUser = await this.prisma.user.findFirst({ where: { username } });

      return {
        ...tokenData,
        user: localUser || { username },
      };
    } catch (err: any) {
      if (err instanceof UnauthorizedException || err instanceof ForbiddenException) throw err;
      throw new UnauthorizedException('Le service de connexion est indisponible. Réessayez plus tard.');
    }
  }

  /** Checks the password of an account (forgotten unlock code); the session opened for the check is closed at once. */
  async checkPassword(username: string, password: string, totp?: string) {
    if (!username || !password) throw new ForbiddenException({ code: 'PASSWORD_INVALID', message: 'Saisissez votre mot de passe.' });
    let tokens: any;
    try {
      tokens = await this.exchangeToken({ grant_type: 'password', username, password, ...(totp ? { totp } : {}) });
    } catch (err: any) {
      if (err instanceof ForbiddenException) throw err;
      // 403, not 401: a wrong password here must not look like an expired session to the app.
      if (err instanceof UnauthorizedException) throw new ForbiddenException({ code: 'PASSWORD_INVALID', message: totp ? 'Mot de passe ou code de vérification incorrect.' : 'Mot de passe incorrect.' });
      throw new ForbiddenException('Le service de connexion est indisponible. Réessayez plus tard.');
    }
    if (tokens?.refresh_token) await this.logout(tokens.refresh_token).catch(() => undefined);
    return true;
  }

  async refresh(refreshToken: string) {
    if (!refreshToken) throw new UnauthorizedException('Session expirée. Reconnectez-vous.');
    try {
      return await this.exchangeToken({ grant_type: 'refresh_token', refresh_token: refreshToken });
    } catch (error) {
      if (error instanceof UnauthorizedException) throw error;
      throw new UnauthorizedException('Impossible de renouveler la session.');
    }
  }

  async logout(refreshToken?: string) {
    if (!refreshToken) return;
    const response = await fetch(this.tokenUrl.replace(/\/token$/, '/logout'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: this.clientId, refresh_token: refreshToken }),
    });
    if (!response.ok) throw new UnauthorizedException('La déconnexion a échoué.');
  }

  async getProfile(user: any) {
    // Only defined identifiers: `{ email: undefined }` would match any user.
    const identifiers = [
      ...(user.userId ? [{ keycloakId: String(user.userId) }] : []),
      ...(user.username ? [{ username: String(user.username) }] : []),
      ...(user.email ? [{ email: String(user.email).toLowerCase() }] : []),
    ];
    const localUser = identifiers.length ? await this.prisma.user.findFirst({ where: { OR: identifiers } }) : null;

    const rolePriority = ['ADMIN', 'DIRECTEUR', 'COMPTABLE', 'ENSEIGNANT', 'PARENT', 'CONTROLEUR_PRESENCE', 'SURVEILLANT_INTERNAT', 'OUSTAZ', 'ASSOCIATION_PARENTS'];
    const appRole = rolePriority.find((role) => (user.roles || []).includes(role));
    let syncedUser = localUser;
    if (user.userId && user.email && user.username && appRole) {
      const role = appRole as any;
      const localData = {
        keycloakId: user.userId,
        email: user.email.toLowerCase(),
        username: user.username,
        firstName: user.firstName || user.username,
        lastName: user.lastName || '',
        role,
      };
      const existing = await this.prisma.user.findFirst({
        where: { OR: [{ keycloakId: user.userId }, { email: localData.email }, { username: user.username }] },
      });
      syncedUser = existing
        ? await this.prisma.user.update({ where: { id: existing.id }, data: existing.keycloakId === user.userId ? { keycloakId: user.userId, username: user.username, role } : localData })
        : await this.prisma.user.create({ data: localData });
    }

    return {
      ...user,
      mustChangePassword: Boolean(syncedUser?.mustChangePassword),
      localProfile: syncedUser,
    };
  }
}

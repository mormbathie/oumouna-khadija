import { validCircles } from '../auth/halkha-scope';
import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { Role as LocalRole } from '@prisma/client';
import { AuthService, loginIdentifier } from '../auth/auth.service';
import { randomBytes, randomInt } from 'node:crypto';
import { PARENT_EMAIL_DOMAIN, isTechnicalParentEmail } from '../auth/parent-scope';
import { whatsappNumber } from '../notifications/whatsapp-templates';
import { ActingUser, actorStamp } from '../audit/actor';
import { announce } from '../inbox/inbox-events';
import { SchoolMailService } from '../finances/school-mail.service';

const ROLE_NAMES: Record<string, string> = { ADMIN: 'Administrateur', DIRECTEUR: 'Directeur', COMPTABLE: 'Comptable', ENSEIGNANT: 'Enseignant', PARENT: 'Parent', CONTROLEUR_PRESENCE: 'Contrôleur des présences', SURVEILLANT_INTERNAT: 'Surveillant de l’internat', OUSTAZ: 'Oustaz', ASSOCIATION_PARENTS: 'Association des parents' };

/** Address given to an account created without e-mail: the person signs in with the username or phone. */
export const STAFF_EMAIL_DOMAIN = 'personnel.invalid';
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

const APP_ROLES = ['ADMIN', 'DIRECTEUR', 'COMPTABLE', 'ENSEIGNANT', 'PARENT', 'CONTROLEUR_PRESENCE', 'SURVEILLANT_INTERNAT', 'OUSTAZ', 'ASSOCIATION_PARENTS'];

/** One or several roles: `roles` (list) or the former single `role`. */
export function requestedRoles(input: { role?: string; roles?: string[] }) {
  const raw = Array.isArray(input?.roles) ? input.roles : input?.role ? [input.role] : [];
  const roles = [...new Set(raw.map(role => String(role || '').toUpperCase()))];
  if (!roles.length || roles.length > APP_ROLES.length || roles.some(role => !APP_ROLES.includes(role))) {
    throw new BadRequestException('Choisissez au moins un rôle valide.');
  }
  // Keep the priority order: the first one is the account's main role.
  return APP_ROLES.filter(role => roles.includes(role));
}

@Injectable()
export class UsersService {
  private cachedToken: string | null = null;
  private tokenExpiresAt = 0;

  constructor(private readonly config: ConfigService, private readonly prisma: PrismaService, private readonly auth: AuthService, @Optional() private readonly mail?: SchoolMailService) {}

  private get keycloakUrl() {
    return (
      this.config.get<string>('KEYCLOAK_INTERNAL_URL') ||
      this.config.get<string>('KEYCLOAK_AUTH_SERVER_URL') ||
      'http://localhost:8080'
    ).replace(/\/$/, '');
  }

  private get realm() {
    return this.config.get<string>('KEYCLOAK_REALM') || 'oumouna-khadija';
  }

  private async adminToken(): Promise<string> {
    if (this.cachedToken && Date.now() < this.tokenExpiresAt - 30_000) {
      return this.cachedToken;
    }

    const username = this.config.get<string>('KEYCLOAK_ADMIN_USERNAME');
    const password = this.config.get<string>('KEYCLOAK_ADMIN_PASSWORD');
    if (!username || !password) {
      throw new ServiceUnavailableException(
        'La gestion des comptes n’est pas configurée. Contactez l’administrateur.',
      );
    }

    let response: Response;
    try {
      response = await fetch(
        `${this.keycloakUrl}/realms/master/protocol/openid-connect/token`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'password',
            client_id: 'admin-cli',
            username,
            password,
          }),
        },
      );
    } catch {
      throw new ServiceUnavailableException('Le service de connexion est indisponible.');
    }

    if (!response.ok) {
      throw new ServiceUnavailableException(
        'La connexion au service des comptes a échoué. Contactez l’administrateur.',
      );
    }

    const data = await response.json();
    this.cachedToken = data.access_token;
    this.tokenExpiresAt = Date.now() + Number(data.expires_in || 60) * 1000;
    return this.cachedToken!;
  }

  private async request(path: string, init: RequestInit = {}) {
    let response: Response;
    try {
      response = await fetch(`${this.keycloakUrl}/admin/realms/${this.realm}${path}`, {
        ...init,
        headers: {
          Authorization: `Bearer ${await this.adminToken()}`,
          'Content-Type': 'application/json',
          ...init.headers,
        },
      });
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new ServiceUnavailableException('Le service de connexion est indisponible.');
    }

    if (!response.ok) {
      const raw = await response.text();
      let message = 'Le service des comptes a refusé la demande.';
      try {
        const body = JSON.parse(raw);
        message = body.errorMessage || body.error || message;
      } catch {
        // Do not return raw server or proxy responses to the browser.
      }
      if (response.status === 404) throw new NotFoundException(message);
      if (response.status === 409) throw new ConflictException(message);
      if (response.status === 400) throw new BadRequestException(message);
      throw new BadGatewayException(message);
    }

    if (response.status === 204) return null;
    const body = await response.text();
    return body ? JSON.parse(body) : null;
  }

  async findAll() {
    // Parent accounts are managed from their parent record; listing them here would cost one
    // Keycloak request per parent.
    const users = (await this.request('/users?max=2000')).filter((user: any) => !isTechnicalParentEmail(user.email));
    const managedUsers = await Promise.all(
      users.map(async (user: any) => {
        const mappings = await this.request(`/users/${encodeURIComponent(user.id)}/role-mappings/realm`);
        return this.publicUser(user, mappings);
      }),
    );
    await Promise.all(managedUsers.map((user) => this.syncLocalUser(user)));
    const locals = await this.prisma.user.findMany({ where: { keycloakId: { in: managedUsers.map(user => user.id) } },
      select: { keycloakId: true, phone: true, parentId: true, parent: { select: { firstName: true, lastName: true, phone: true } }, quranCircles: { select: { circle: true } } } });
    const byId = new Map(locals.map(local => [local.keycloakId, local]));
    return managedUsers.map(user => {
      const local = byId.get(user.id);
      return { ...user, email: UsersService.reachable(user.email) || '', phone: local?.phone || '', parentId: local?.parentId || null, quranCircles: (local?.quranCircles || []).map(row => row.circle),
        parentName: local?.parent ? `${local.parent.firstName} ${local.parent.lastName}`.trim() + (local.parent.phone ? ` · ${local.parent.phone}` : '') : null };
    });
  }

  async create(input: {
    username: string;
    email: string;
    firstName: string;
    lastName: string;
    password?: string;
    role?: string;
    roles?: string[];
    phone?: string;
    parentId?: string | null;
    quranCircles?: string[];
    /** false: no invitation e-mail; the given password is temporary (changed at the first sign-in). */
    invite?: boolean;
  }) {
    const username = input.username?.trim();
    const given = input.email?.trim().toLowerCase() || '';
    const roleNames = requestedRoles(input);
    const phone = this.cleanPhone(input.phone);
    const parentId = await this.linkableParent(roleNames, input.parentId);
    const circles = this.circlesFor(roleNames, input.quranCircles);
    if (!username || !input.firstName?.trim() || !input.lastName?.trim()) {
      throw new BadRequestException('Le nom d’utilisateur, le prénom et le nom sont obligatoires.');
    }
    if (given && !EMAIL.test(given)) throw new BadRequestException('Adresse e-mail invalide. Laissez le champ vide si la personne n’en a pas.');
    await this.assertPhoneFree(phone);
    // Without a real mailbox: no invitation; a temporary password is shown to the administrator,
    // and the person chooses their own at the first sign-in.
    const withoutEmail = !UsersService.reachable(given);
    const email = withoutEmail ? this.technicalEmail(username) : given;
    if (withoutEmail && input.password && input.password.length < 8) throw new BadRequestException('Le mot de passe provisoire doit contenir au moins 8 caractères.');
    const temporaryPassword = withoutEmail ? (input.password || this.temporaryPassword()) : null;
    const initialPassword = temporaryPassword || (input.password && input.password.length >= 8 ? input.password : randomBytes(24).toString('base64url'));

    const created = await this.request('/users', {
      method: 'POST',
      body: JSON.stringify({
        username,
        email,
        firstName: input.firstName.trim(),
        lastName: input.lastName.trim(),
        enabled: true,
        emailVerified: false,
        attributes: { locale: ['fr'] },
        requiredActions: withoutEmail ? [] : input.invite === false ? ['UPDATE_PASSWORD'] : ['VERIFY_EMAIL', 'UPDATE_PASSWORD'],
      }),
    });
    const user = created || (await this.request(`/users?username=${encodeURIComponent(username)}&exact=true`))?.[0];
    if (!user?.id) {
      throw new BadGatewayException('Le compte a été créé, mais son identifiant est indisponible.');
    }

    try {
      await this.request(`/users/${encodeURIComponent(user.id)}/reset-password`, {
        method: 'PUT',
        body: JSON.stringify({ type: 'password', value: initialPassword, temporary: !withoutEmail }),
      });
      const roles = await Promise.all(roleNames.map(name => this.ensureRealmRole(name)));
      await this.request(`/users/${encodeURIComponent(user.id)}/role-mappings/realm`, {
        method: 'POST',
        body: JSON.stringify(roles),
      });
      const safeUser = this.publicUser(user, roles);
      await this.syncLocalUser(safeUser);
      await this.prisma.user.updateMany({ where: { keycloakId: user.id }, data: { mustChangePassword: withoutEmail, phone, parentId } });
      await this.saveCircles(user.id, circles);
      if (withoutEmail) return { ...safeUser, email: '', invitationSent: false, usernameSent: false, temporaryPassword };
      if (input.invite === false) return { ...safeUser, invitationSent: false, usernameSent: await this.sendUsernameQuietly(user.id, 'created') };
      await this.sendAccountActions(user.id, ['VERIFY_EMAIL', 'UPDATE_PASSWORD']);
      return { ...safeUser, invitationSent: true, usernameSent: await this.sendUsernameQuietly(user.id, 'invited') };
    } catch (error) {
      try {
        await this.request(`/users/${encodeURIComponent(user.id)}`, { method: 'DELETE' });
      } catch {
        // Preserve the provisioning error; Keycloak may already have removed the partial account.
      }
      throw error;
    }
  }

  // ---- Telling each person their username -----------------------------------------------------------

  private get appOrigin() {
    return (this.config.get<string>('CORS_ORIGINS') || 'http://localhost:5173').split(',')[0].trim().replace(/\/$/, '');
  }

  /** A real mailbox (not the technical addresses given to parents or imported staff). */
  private static reachable(email?: string | null) {
    const value = String(email || '').trim().toLowerCase();
    // Reserved names (.invalid, .test, .local, example.com…) are placeholders, never a real mailbox.
    return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value) && !/(\.(invalid|test|local|localhost|example)|@(.+\.)?example\.(com|org|net))$/.test(value) ? value : null;
  }

  /** Who would receive their username, and at which address (accounts without a real mailbox are listed apart). */
  async usernameRecipients() {
    const accounts: any[] = await this.request('/users?max=2000&briefRepresentation=true');
    const locals = await this.prisma.user.findMany({ where: { keycloakId: { in: accounts.map(account => account.id) } },
      select: { keycloakId: true, role: true, roles: true, phone: true, parent: { select: { email: true, phone: true } } } });
    const byId = new Map(locals.map(local => [local.keycloakId, local]));
    return accounts.filter(account => account.enabled !== false).map(account => {
      const local = byId.get(account.id);
      const email = UsersService.reachable(account.email) || UsersService.reachable(local?.parent?.email);
      return { id: account.id, username: account.username, name: `${account.firstName || ''} ${account.lastName || ''}`.trim() || account.username,
        email, parent: (local?.roles?.length ? local.roles : local?.role ? [local.role] : []).includes('PARENT') || isTechnicalParentEmail(account.email) };
    }).sort((a, b) => Number(Boolean(b.email)) - Number(Boolean(a.email)) || a.name.localeCompare(b.name, 'fr'));
  }

  /** E-mails a person their username (never a password). */
  async sendUsername(id: string, reason: 'reminder' | 'created' | 'invited' = 'reminder') {
    if (!this.mail) throw new ServiceUnavailableException('Service e-mail indisponible.');
    const account = await this.request(`/users/${encodeURIComponent(id)}`);
    if (!account?.id) throw new NotFoundException('Compte introuvable.');
    const local = await this.prisma.user.findFirst({ where: { keycloakId: account.id }, select: { phone: true, role: true, roles: true, parent: { select: { email: true } } } });
    const email = UsersService.reachable(account.email) || UsersService.reachable(local?.parent?.email);
    if (!email) throw new BadRequestException(`Le compte ${account.username} n’a pas d’adresse e-mail réelle.`);
    const parent = (local?.roles?.length ? local.roles : local?.role ? [local.role] : []).includes('PARENT') || isTechnicalParentEmail(account.email);
    const name = String(account.firstName || '').trim();
    const lines = [
      `Bonjour${name ? ' ' + name : ''},`, '',
      reason === 'reminder' ? 'Voici votre nom d’utilisateur pour vous connecter à l’application de l’Institut Oumouna Khadija :'
        : 'Votre compte a été créé sur l’application de l’Institut Oumouna Khadija. Voici votre nom d’utilisateur :', '',
      `    Nom d’utilisateur : ${account.username}`, '',
      `Adresse de connexion : ${this.appOrigin}/login`,
    ];
    if (!parent && local?.phone) lines.push(`Vous pouvez aussi vous connecter avec votre numéro de téléphone (${local.phone}).`);
    lines.push('');
    if (reason === 'invited') lines.push('Un second e-mail vous permet d’activer votre compte et de choisir votre mot de passe (lien valable 24 heures).');
    else if (reason === 'created') lines.push(parent ? 'Votre mot de passe provisoire vous est remis par l’école ; vous le changerez à la première connexion.' : 'Votre mot de passe provisoire vous est remis par l’administration ; vous le changerez à la première connexion.');
    else lines.push('Mot de passe oublié ? Sur la page de connexion, cliquez sur « Mot de passe oublié ».');
    lines.push('', 'Ce message ne contient jamais de mot de passe. Si vous n’êtes pas concerné(e), ignorez-le.', '', 'Institut Oumouna Khadija');
    await this.mail.send(email, 'Votre nom d’utilisateur — Institut Oumouna Khadija', lines.join('\n'));
    return { sent: true, email, username: account.username };
  }

  /** At account creation the e-mail must never block or undo the creation. */
  private async sendUsernameQuietly(id: string, reason: 'created' | 'invited') {
    try { return (await this.sendUsername(id, reason)).sent; } catch { return false; }
  }

  private async sendAccountActions(id: string, actions: string[]) {
    const origin = (this.config.get<string>('CORS_ORIGINS') || 'http://localhost:5173').split(',')[0].trim().replace(/\/$/, '');
    const query = new URLSearchParams({ lifespan: '86400', client_id: this.config.get<string>('KEYCLOAK_CLIENT_ID') || 'oumouna-khadija-app', redirect_uri: origin + '/login' });
    await this.request(`/users/${encodeURIComponent(id)}/execute-actions-email?${query}`, { method: 'PUT', body: JSON.stringify(actions) });
  }

  async sendActivation(id: string) {
    const user = await this.request(`/users/${encodeURIComponent(id)}`);
    if (!user?.enabled || !user?.email) throw new BadRequestException('Ce compte actif doit avoir une adresse e-mail.');
    await this.sendAccountActions(id, ['VERIFY_EMAIL', 'UPDATE_PASSWORD']);
    return { sent: true };
  }

  async sendPasswordReset(id: string) {
    const user = await this.request(`/users/${encodeURIComponent(id)}`);
    if (!user?.enabled || !user?.email) throw new BadRequestException('Ce compte actif doit avoir une adresse e-mail.');
    await this.sendAccountActions(id, ['UPDATE_PASSWORD']);
    return { sent: true };
  }

  async resetPassword(id: string, password: string, actorId?: string) {
    if (!password || password.length < 8) {
      throw new BadRequestException('Le mot de passe doit contenir au moins 8 caractères.');
    }
    await this.request(`/users/${encodeURIComponent(id)}/reset-password`, {
      method: 'PUT',
      body: JSON.stringify({ type: 'password', value: password, temporary: false }),
    });
    const user = await this.request(`/users/${encodeURIComponent(id)}`);
    if (user?.requiredActions?.includes('UPDATE_PASSWORD')) {
      await this.request(`/users/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify({ id, requiredActions: user.requiredActions.filter((action: string) => action !== 'UPDATE_PASSWORD') }),
      });
    }
    await this.prisma.user.updateMany({ where: { keycloakId: id }, data: { mustChangePassword: true } });
    announce({ sourceKey: `password:${id}:${Date.now()}`, category: 'compte', actorId, keycloakIds: [id], link: '/profile',
      title: 'Mot de passe réinitialisé', body: `Le mot de passe du compte ${user?.username || ''} a été changé par l’administration.`.replace('  ', ' ') });
    return { updated: true, temporary: false };
  }

  async changeOwnPassword(actor: { userId: string; username: string }, currentPassword: string, newPassword: string, totp?: string) {
    if (!actor?.userId || !actor?.username) throw new BadRequestException('Utilisateur invalide.');
    if (!currentPassword || !newPassword || newPassword.length < 8) {
      throw new BadRequestException('Le mot de passe actuel et un nouveau mot de passe de 8 caractères minimum sont obligatoires.');
    }
    if (currentPassword === newPassword) throw new BadRequestException('Choisissez un nouveau mot de passe différent.');
    await this.auth.directLogin(actor.username, currentPassword, totp);
    await this.request(`/users/${encodeURIComponent(actor.userId)}/reset-password`, {
      method: 'PUT',
      body: JSON.stringify({ type: 'password', value: newPassword, temporary: false }),
    });
    await this.prisma.user.updateMany({ where: { keycloakId: actor.userId }, data: { mustChangePassword: false } });
    announce({ sourceKey: `own-password:${actor.userId}:${Date.now()}`, category: 'securite', audience: 'admin', actorId: actor.userId, link: '/users',
      title: 'Mot de passe changé', body: `${actor.username} a changé son mot de passe.` });
    return { updated: true };
  }

  async getOwnProfile(actor: { userId: string }) {
    if (!actor?.userId) throw new BadRequestException('Utilisateur invalide.');
    const user = await this.request(`/users/${encodeURIComponent(actor.userId)}`);
    const local = await this.prisma.user.findUnique({ where: { keycloakId: actor.userId }, select: { phone: true } });
    return {
      id: user.id,
      username: user.username,
      email: user.email || '',
      emailVerified: Boolean(user.emailVerified),
      firstName: user.firstName || '',
      lastName: user.lastName || '',
      phone: local?.phone || '',
    };
  }

  async updateOwnProfile(actor: { userId: string }, input: { firstName: string; lastName: string; email: string; phone?: string }) {
    if (!actor?.userId) throw new BadRequestException('Utilisateur invalide.');
    const firstName = input?.firstName?.trim();
    const lastName = input?.lastName?.trim();
    const given = input?.email?.trim().toLowerCase() || '';
    const phone = input?.phone?.trim() || null;
    if (!firstName || !lastName) throw new BadRequestException('Le prénom et le nom sont obligatoires.');
    if (given && !EMAIL.test(given)) throw new BadRequestException('Adresse e-mail invalide.');
    if (phone && (phone.length > 30 || !/^[+\d\s().-]+$/.test(phone))) {
      throw new BadRequestException('Numéro de téléphone invalide.');
    }
    const current = await this.request(`/users/${encodeURIComponent(actor.userId)}`);
    const own = await this.prisma.user.findUnique({ where: { keycloakId: actor.userId }, select: { phone: true, parentId: true, role: true, roles: true } });
    const parentAccount = Boolean(own?.parentId) && (own?.role === 'PARENT' || isTechnicalParentEmail(current.email));
    // Without e-mail, the account keeps its technical address (parents: their number).
    const email = given || (UsersService.reachable(current.email) ? this.technicalEmail(current.username, parentAccount) : String(current.email || this.technicalEmail(current.username, parentAccount)).toLowerCase());
    const duplicate = await this.prisma.user.findFirst({ where: { email, keycloakId: { not: actor.userId } }, select: { id: true } });
    if (duplicate) throw new ConflictException('Cette adresse e-mail est déjà utilisée.');
    if (!own?.parentId && loginIdentifier(own?.phone || '') !== loginIdentifier(phone || '')) await this.assertPhoneFree(phone, actor.userId);
    const emailChanged = current.email?.toLowerCase() !== email;
    await this.request(`/users/${encodeURIComponent(actor.userId)}`, {
      method: 'PUT',
      body: JSON.stringify({ id: actor.userId, firstName, lastName, email, emailVerified: emailChanged ? false : Boolean(current.emailVerified) }),
    });
    const before = await this.prisma.user.findUnique({ where: { keycloakId: actor.userId }, select: { phone: true } });
    await this.prisma.user.updateMany({ where: { keycloakId: actor.userId }, data: { firstName, lastName, email, phone } });
    const changes = [
      (current.firstName || '') !== firstName || (current.lastName || '') !== lastName ? `nom : ${[current.firstName, current.lastName].filter(Boolean).join(' ') || '—'} → ${firstName} ${lastName}` : '',
      emailChanged ? `e-mail : ${current.email || '—'} → ${email}` : '',
      (before?.phone || null) !== phone ? `téléphone : ${before?.phone || '—'} → ${phone || '—'}` : '',
    ].filter(Boolean);
    if (changes.length) {
      announce({ sourceKey: `own-profile:${actor.userId}:${Date.now()}`, category: 'securite', audience: 'admin', actorId: actor.userId, link: '/users',
        title: `Informations modifiées : ${firstName} ${lastName}`, body: `${current.username || ''} a modifié son profil — ${changes.join(' ; ')}.`.trim() });
    }
    return this.getOwnProfile(actor);
  }

  async requestOwnEmailVerification(actor: { userId: string }) {
    const profile = await this.getOwnProfile(actor);
    if (profile.emailVerified) return { sent: false, verified: true };
    await this.request(`/users/${encodeURIComponent(actor.userId)}/send-verify-email`, { method: 'PUT' });
    return { sent: true, verified: false };
  }

  async update(id: string, input: { email: string; firstName: string; lastName: string; role?: string; roles?: string[]; phone?: string; parentId?: string | null; quranCircles?: string[] }, actorId: string) {
    const given = input.email?.trim().toLowerCase() || '';
    const firstName = input.firstName?.trim();
    const lastName = input.lastName?.trim();
    const roleNames = requestedRoles(input);
    const phone = this.cleanPhone(input.phone);
    const parentId = await this.linkableParent(roleNames, input.parentId, id);
    const circles = this.circlesFor(roleNames, input.quranCircles);
    if (!firstName || !lastName) throw new BadRequestException('Le prénom et le nom sont obligatoires.');
    if (given && !EMAIL.test(given)) throw new BadRequestException('Adresse e-mail invalide. Laissez le champ vide si la personne n’en a pas.');
    await this.assertPhoneFree(phone, id);
    if (id === actorId && !roleNames.includes('ADMIN')) {
      throw new ConflictException('Vous ne pouvez pas retirer votre propre rôle administrateur.');
    }

    const user = await this.request(`/users/${encodeURIComponent(id)}`);
    // An empty field keeps the account without e-mail (technical address kept or given).
    const email = given || (UsersService.reachable(user.email) ? this.technicalEmail(user.username) : String(user.email || this.technicalEmail(user.username)).toLowerCase());
    await this.request(`/users/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify({ id, email, firstName, lastName, emailVerified: user.email?.toLowerCase() === email ? Boolean(user.emailVerified) : false }),
    });
    const mappings: any[] = await this.request(`/users/${encodeURIComponent(id)}/role-mappings/realm`);
    const oldAppRoles = mappings.filter((role) => APP_ROLES.includes(role.name) && !roleNames.includes(role.name));
    if (oldAppRoles.length) {
      await this.request(`/users/${encodeURIComponent(id)}/role-mappings/realm`, {
        method: 'DELETE',
        body: JSON.stringify(oldAppRoles),
      });
    }
    const missing = roleNames.filter(name => !mappings.some((role) => role.name === name));
    if (missing.length) {
      const roles = await Promise.all(missing.map(name => this.ensureRealmRole(name)));
      await this.request(`/users/${encodeURIComponent(id)}/role-mappings/realm`, {
        method: 'POST',
        body: JSON.stringify(roles),
      });
    }
    const safeUser = this.publicUser({ ...user, email, firstName, lastName }, roleNames.map(name => ({ name })));
    await this.syncLocalUser(safeUser);
    await this.prisma.user.updateMany({ where: { keycloakId: id }, data: { phone, parentId } });
    await this.saveCircles(id, circles);
    if (oldAppRoles.length || missing.length) {
      announce({ sourceKey: `roles:${id}:${Date.now()}`, category: 'compte', actorId, keycloakIds: [id], link: '/profile',
        title: 'Rôles du compte modifiés', body: `${firstName} ${lastName} : ${roleNames.map(name => ROLE_NAMES[name] || name).join(', ') || 'aucun rôle'}.` });
    }
    return { ...safeUser, email: UsersService.reachable(email) || '', phone, parentId, quranCircles: circles };
  }

  // ── Parent accounts: sign-in with the mobile number, linked to one parent record ──

  private temporaryPassword() {
    // No look-alike characters (0/O, 1/l/I) so the password can be read out or typed from WhatsApp.
    const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
    return Array.from({ length: 10 }, () => alphabet[randomInt(alphabet.length)]).join('');
  }

  private async parentWithAccount(parentId: string) {
    const parent = await this.prisma.parent.findUnique({ where: { id: parentId }, include: { accounts: { select: { id: true, keycloakId: true, username: true, mustChangePassword: true }, orderBy: { createdAt: 'asc' }, take: 1 } } });
    if (!parent) throw new NotFoundException('Parent introuvable.');
    const { accounts, ...rest } = parent;
    return { ...rest, account: accounts[0] ?? null };
  }

  private async auditParentAccount(action: string, parentId: string, actor: ActingUser, details: Record<string, unknown>) {
    const author = actorStamp(actor);
    await this.prisma.businessAudit.create({ data: { action, entityId: parentId, actorId: author.id, actorName: author.name, actorRole: author.role, details: JSON.stringify(details) } });
  }

  async parentAccount(parentId: string) {
    const parent = await this.parentWithAccount(parentId);
    if (!parent.account?.keycloakId) return { exists: false };
    let enabled: boolean | null = null;
    try { enabled = Boolean((await this.request(`/users/${encodeURIComponent(parent.account.keycloakId)}`))?.enabled); }
    catch (error) { if (!(error instanceof NotFoundException)) throw error; }
    const local = await this.prisma.user.findUnique({ where: { id: parent.account.id }, select: { roles: true } });
    return { exists: true, username: parent.account.username, mustChangePassword: parent.account.mustChangePassword, enabled, apeMember: Boolean(local?.roles.includes('ASSOCIATION_PARENTS')) };
  }

  /** A parent on the parents' association board: same account and number, plus the association's role. */
  async setParentApeMember(parentId: string, member: unknown, actor: ActingUser) {
    if (typeof member !== 'boolean') throw new BadRequestException('Indiquez si ce parent est membre du bureau de l’APE.');
    actorStamp(actor);
    const parent = await this.parentWithAccount(parentId);
    if (!parent.account?.keycloakId) throw new BadRequestException('Créez d’abord l’accès parent (identifiant : son numéro de portable).');
    const id = parent.account.keycloakId;
    const mappings: any[] = await this.request(`/users/${encodeURIComponent(id)}/role-mappings/realm`);
    const has = mappings.some(role => role.name === 'ASSOCIATION_PARENTS');
    if (member && !has) await this.request(`/users/${encodeURIComponent(id)}/role-mappings/realm`, { method: 'POST', body: JSON.stringify([await this.ensureRealmRole('ASSOCIATION_PARENTS')]) });
    if (!member && has) await this.request(`/users/${encodeURIComponent(id)}/role-mappings/realm`, { method: 'DELETE', body: JSON.stringify(mappings.filter(role => role.name === 'ASSOCIATION_PARENTS')) });
    const local = await this.prisma.user.findUnique({ where: { id: parent.account.id }, select: { roles: true } });
    const current = local?.roles.length ? local.roles : ['PARENT'];
    const roles = APP_ROLES.filter(role => role === 'ASSOCIATION_PARENTS' ? member : current.includes(role));
    // PARENT stays the main role: the account keeps the parents' space and gains the association's menu.
    await this.prisma.user.update({ where: { id: parent.account.id }, data: { roles } });
    await this.auditParentAccount(member ? 'PARENT_APE_MEMBER_ADDED' : 'PARENT_APE_MEMBER_REMOVED', parent.id, actor, { username: parent.account.username });
    announce({ sourceKey: `ape-member:${id}:${Date.now()}`, category: 'compte', keycloakIds: [id], staff: false, link: member ? '/ape' : '/parent-portal',
      title: member ? 'Accès à l’association des parents' : 'Accès à l’association des parents retiré',
      body: member ? 'Votre compte donne maintenant accès à l’espace de l’APE (cotisations, caisse, liste des familles). Reconnectez-vous pour le voir.' : 'Votre compte n’a plus accès à l’espace de l’APE.' });
    return this.parentAccount(parentId);
  }

  async createParentAccount(parentId: string, actor: ActingUser) {
    actorStamp(actor);
    const parent = await this.parentWithAccount(parentId);
    if (parent.account) throw new ConflictException('Ce parent a déjà un accès. Utilisez « Nouveau mot de passe » si besoin.');
    const username = whatsappNumber(parent.phone) || whatsappNumber(parent.whatsappPhone);
    if (!username) throw new BadRequestException('Le parent doit avoir un numéro de portable valide (77, 78, 76, 70 ou 75…) pour se connecter.');
    const holder = await this.prisma.user.findFirst({ where: { OR: [{ username }, { email: `${username}@${PARENT_EMAIL_DOMAIN}` }] }, select: { parentId: true } });
    if (holder) throw new ConflictException('Ce numéro sert déjà d’identifiant à un autre compte. Chaque parent doit avoir son propre numéro de portable.');
    const email = `${username}@${PARENT_EMAIL_DOMAIN}`;
    const temporaryPassword = this.temporaryPassword();
    try {
      await this.request('/users', { method: 'POST', body: JSON.stringify({
        username, email, emailVerified: true, firstName: parent.firstName.trim() || 'Parent', lastName: parent.lastName.trim() || 'Parent',
        enabled: true, attributes: { locale: ['fr'] } }) });
    } catch (error) {
      if (error instanceof ConflictException) throw new ConflictException('Ce numéro sert déjà d’identifiant à un autre compte. Chaque parent doit avoir son propre numéro de portable.');
      throw error;
    }
    const user = (await this.request(`/users?username=${encodeURIComponent(username)}&exact=true`))?.[0];
    if (!user?.id) throw new BadGatewayException('Le compte a été créé, mais son identifiant est indisponible.');
    try {
      await this.request(`/users/${encodeURIComponent(user.id)}/reset-password`, { method: 'PUT', body: JSON.stringify({ type: 'password', value: temporaryPassword, temporary: false }) });
      const role = await this.ensureRealmRole('PARENT');
      await this.request(`/users/${encodeURIComponent(user.id)}/role-mappings/realm`, { method: 'POST', body: JSON.stringify([role]) });
      // The temporary password must be replaced at the first sign-in (enforced by JwtAuthGuard).
      await this.prisma.user.create({ data: { keycloakId: user.id, username, email, firstName: parent.firstName, lastName: parent.lastName,
        role: 'PARENT', phone: parent.phone, parentId: parent.id, mustChangePassword: true } });
      await this.auditParentAccount('PARENT_ACCOUNT_CREATED', parent.id, actor, { username });
    } catch (error) {
      await this.request(`/users/${encodeURIComponent(user.id)}`, { method: 'DELETE' }).catch(() => undefined);
      await this.prisma.user.deleteMany({ where: { keycloakId: user.id } }).catch(() => undefined);
      throw error;
    }
    return { username, temporaryPassword, usernameSent: await this.sendUsernameQuietly(user.id, 'created') };
  }

  async resetParentPassword(parentId: string, actor: ActingUser) {
    actorStamp(actor);
    const parent = await this.parentWithAccount(parentId);
    if (!parent.account?.keycloakId) throw new BadRequestException('Ce parent n’a pas encore d’accès.');
    const temporaryPassword = this.temporaryPassword();
    await this.request(`/users/${encodeURIComponent(parent.account.keycloakId)}/reset-password`, { method: 'PUT', body: JSON.stringify({ type: 'password', value: temporaryPassword, temporary: false }) });
    await this.prisma.user.update({ where: { id: parent.account.id }, data: { mustChangePassword: true } });
    await this.auditParentAccount('PARENT_PASSWORD_RESET', parent.id, actor, { username: parent.account.username });
    return { username: parent.account.username, temporaryPassword };
  }

  async setParentAccountEnabled(parentId: string, enabled: boolean, actor: ActingUser) {
    if (typeof enabled !== 'boolean') throw new BadRequestException('Statut invalide.');
    actorStamp(actor);
    const parent = await this.parentWithAccount(parentId);
    if (!parent.account?.keycloakId) throw new BadRequestException('Ce parent n’a pas encore d’accès.');
    await this.request(`/users/${encodeURIComponent(parent.account.keycloakId)}`, { method: 'PUT', body: JSON.stringify({ id: parent.account.keycloakId, enabled }) });
    await this.auditParentAccount(enabled ? 'PARENT_ACCOUNT_ENABLED' : 'PARENT_ACCOUNT_DISABLED', parent.id, actor, { username: parent.account.username });
    return { enabled };
  }

  private async ensureRealmRole(roleName: string) {
    const path = `/roles/${encodeURIComponent(roleName)}`;
    try {
      return await this.request(path);
    } catch (error) {
      if (!(error instanceof NotFoundException)) throw error;
    }

    try {
      await this.request('/roles', {
        method: 'POST',
        body: JSON.stringify({
          name: roleName,
          description: roleName === 'CONTROLEUR_PRESENCE'
            ? 'Contrôle des présences par scan des QR codes'
            : roleName === 'SURVEILLANT_INTERNAT' ? 'Gestion de l’internat : chambres, appel du soir, sorties, santé'
            : roleName === 'OUSTAZ' ? 'Oustaz de l’internat : ses halkhas et la mémorisation du Coran de leurs élèves'
            : roleName === 'ASSOCIATION_PARENTS' ? 'Bureau de l’association des parents d’élèves : cotisations et caisse de l’APE' : roleName,
        }),
      });
    } catch (error) {
      if (!(error instanceof ConflictException)) throw error;
    }
    return this.request(path);
  }

  async setEnabled(id: string, enabled: boolean, actorId: string) {
    if (id === actorId && !enabled) {
      throw new ConflictException('Vous ne pouvez pas désactiver votre propre compte.');
    }
    const user = await this.request(`/users/${encodeURIComponent(id)}`);
    await this.request(`/users/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify({ id, enabled }),
    });
    return { id, enabled, username: user.username };
  }

  /** Ends every open session of the account: the user must sign in again on all devices. */
  async logout(id: string, actor: ActingUser) {
    const author = actorStamp(actor);
    if (id === author.id) throw new ConflictException('Utilisez le bouton « Déconnexion » pour fermer votre propre session.');
    const user = await this.request(`/users/${encodeURIComponent(id)}`);
    const sessions = await this.request(`/users/${encodeURIComponent(id)}/sessions`).catch(() => []);
    await this.request(`/users/${encodeURIComponent(id)}/logout`, { method: 'POST' });
    await this.prisma.businessAudit.create({ data: { action: 'USER_SESSIONS_REVOKED', entityId: id, actorId: author.id, actorName: author.name, actorRole: author.role,
      details: JSON.stringify({ username: user?.username, sessions: Array.isArray(sessions) ? sessions.length : null }) } });
    return { id, username: user?.username, sessions: Array.isArray(sessions) ? sessions.length : 0 };
  }

  async remove(id: string, actorId: string) {
    if (id === actorId) {
      throw new ConflictException('Vous ne pouvez pas supprimer votre propre compte.');
    }
    await this.request(`/users/${encodeURIComponent(id)}`, { method: 'DELETE' });
    const localUser = await this.prisma.user.findUnique({ where: { keycloakId: id }, select: { id: true } });
    if (localUser) {
      await this.prisma.$transaction([
        this.prisma.classroom.updateMany({ where: { teacherId: localUser.id }, data: { teacherId: null } }),
        this.prisma.user.delete({ where: { id: localUser.id } }),
      ]);
    }
    return { id, deleted: true };
  }

  /** Technical address of an account without e-mail (never a real mailbox). */
  private technicalEmail(username: string, parent = false) {
    const local = String(username || 'compte').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '') || 'compte';
    return `${local}@${parent ? PARENT_EMAIL_DOMAIN : STAFF_EMAIL_DOMAIN}`;
  }

  /**
   * The phone number lets the person sign in: it must not already open another account
   * (a parent account is named after its number; a staff account carries it).
   */
  private async assertPhoneFree(phone: string | null, keycloakId?: string) {
    const number = loginIdentifier(phone || '');
    if (!/^\d{6,15}$/.test(number)) return;
    const others = await this.prisma.user.findMany({ where: { ...(keycloakId ? { keycloakId: { not: keycloakId } } : {}), OR: [{ username: number }, { phone: { not: null } }] },
      select: { username: true, phone: true, firstName: true, lastName: true, role: true, parentId: true } });
    const holder = others.find(user => user.username === number || loginIdentifier(user.phone || '') === number);
    if (!holder) return;
    const name = `${holder.firstName} ${holder.lastName}`.trim();
    if (holder.role === 'PARENT' && holder.username === number) {
      throw new ConflictException(`Le numéro ${phone} est déjà l’identifiant de l’accès parent de ${name}. Pour lui donner l’accès à l’APE avec ce même numéro, ouvrez sa fiche dans « Parents & tuteurs » et cochez « Membre du bureau de l’APE ». Sinon, indiquez un autre numéro.`);
    }
    throw new ConflictException(`Le numéro ${phone} sert déjà à se connecter au compte « ${holder.username} » (${name}). Chaque compte doit avoir son propre numéro.`);
  }

  private cleanPhone(value?: string | null) {
    const phone = String(value || '').trim();
    if (!phone) return null;
    if (phone.length > 30 || !/^[+\d\s().-]+$/.test(phone)) throw new BadRequestException('Numéro de téléphone invalide.');
    return phone;
  }

  /** A staff account that also has the parent role is linked to the family's parent record. */
  /** Halkhas of an oustaz; an account without the role keeps none. */
  private circlesFor(roles: string[], value: unknown) {
    if (!roles.includes('OUSTAZ')) return [];
    try { return validCircles(value); } catch (error: any) { throw new BadRequestException(error.message); }
  }

  private async saveCircles(keycloakId: string, circles: string[]) {
    const local = await this.prisma.user.findFirst({ where: { keycloakId }, select: { id: true } });
    if (!local) return;
    await this.prisma.$transaction([
      this.prisma.quranCircleTeacher.deleteMany({ where: { userId: local.id, circle: { notIn: circles } } }),
      ...circles.map(circle => this.prisma.quranCircleTeacher.upsert({ where: { circle_userId: { circle, userId: local.id } }, update: {}, create: { circle, userId: local.id } })),
    ]);
  }

  private async linkableParent(roles: string[], parentId?: string | null, keycloakId?: string) {
    if (!roles.includes('PARENT') || !parentId) return null;
    const parent = await this.prisma.parent.findUnique({ where: { id: parentId }, select: { id: true } });
    if (!parent) throw new BadRequestException('Fiche parent introuvable.');
    const holder = await this.prisma.user.findFirst({ where: { parentId, ...(keycloakId ? { keycloakId: { not: keycloakId } } : {}) }, select: { username: true } });
    if (holder) throw new ConflictException(`Cette fiche parent est déjà liée au compte « ${holder.username} ».`);
    return parentId;
  }

  async syncLocalUser(user: { id: string; username: string; email: string; firstName: string; lastName: string; roles: string[] }) {
    if (!user.id || !user.email || !user.username) return;
    const roles = APP_ROLES.filter(role => user.roles.includes(role));
    const roleName = roles[0] || 'ENSEIGNANT';
    const data = {
      roles,
      keycloakId: user.id,
      username: user.username,
      email: user.email.toLowerCase(),
      firstName: user.firstName || user.username,
      lastName: user.lastName || '',
      role: roleName as LocalRole,
    };
    const existing = await this.prisma.user.findFirst({
      where: { OR: [{ keycloakId: user.id }, { email: data.email }, { username: data.username }] },
    });
    if (existing) {
      return this.prisma.user.update({ where: { id: existing.id }, data });
    }
    return this.prisma.user.create({ data });
  }

  private publicUser(user: any, roleMappings: any[] = []) {
    const roles = APP_ROLES.filter(role => roleMappings.some((mapping) => mapping.name === role));
    return {
      id: user.id,
      username: user.username,
      email: user.email || '',
      firstName: user.firstName || '',
      lastName: user.lastName || '',
      enabled: Boolean(user.enabled),
      emailVerified: Boolean(user.emailVerified),
      roles,
    };
  }
}

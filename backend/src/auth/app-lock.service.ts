import { BadRequestException, ConflictException, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { PrismaService } from '../prisma/prisma.service';
import { whatsappNumber } from '../notifications/whatsapp-templates';
import { announce } from '../inbox/inbox-events';

const scrypt = promisify(scryptCallback) as (password: string, salt: Buffer, keylen: number) => Promise<Buffer>;

/** Wrong codes allowed before the session is closed and the password is required again. */
export const MAX_PIN_FAILURES = 5;
/** An existing code may be replaced without it for this long after signing in with the password (forgotten code). */
export const PIN_RESET_WINDOW_SECONDS = 15 * 60;

type Actor = { userId?: string; username?: string };

export function validPin(value: unknown) {
  const pin = String(value ?? '');
  if (!/^\d{4,6}$/.test(pin)) throw new BadRequestException('Le code doit contenir 4 à 6 chiffres.');
  if (/^(\d)\1+$/.test(pin) || '0123456789'.includes(pin) || '9876543210'.includes(pin)) {
    throw new BadRequestException('Ce code est trop facile à deviner (chiffres identiques ou qui se suivent).');
  }
  return pin;
}

export async function hashPin(pin: string) {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('base64')}$${(await scrypt(pin, salt, 32)).toString('base64')}`;
}

export async function pinMatches(pin: string, stored: string) {
  const [scheme, salt, hash] = stored.split('$');
  if (scheme !== 'scrypt' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64');
  const actual = await scrypt(String(pin ?? ''), Buffer.from(salt, 'base64'), expected.length);
  return timingSafeEqual(actual, expected);
}

/** True when the account has no phone number to sign in with (parent accounts are named after theirs). */
export function needsPhone(user: { username?: string | null; phone?: string | null } | null) {
  if (!user) return false;
  if (String(user.phone || '').trim()) return false;
  return !/^\d{6,15}$/.test(String(user.username || ''));
}

/**
 * The application lock: after a while without use the app asks for the account's code instead of the
 * password, and the first time in, every account is asked for its phone number so it can sign in with it.
 */
@Injectable()
export class AppLockService {
  constructor(private readonly prisma: PrismaService) {}

  private async account(actor: Actor) {
    if (!actor?.userId) throw new UnauthorizedException('Session invalide.');
    const user = await this.prisma.user.findUnique({ where: { keycloakId: actor.userId }, select: { id: true, keycloakId: true, username: true, phone: true } });
    if (!user) throw new BadRequestException('Compte introuvable dans l’application. Reconnectez-vous.');
    return user;
  }

  async status(actor: Actor) {
    if (!actor?.userId) return { hasPin: false, needsPhone: false };
    const user = await this.prisma.user.findUnique({ where: { keycloakId: actor.userId }, select: { username: true, phone: true, pin: { select: { keycloakId: true } } } });
    return { hasPin: Boolean(user?.pin), needsPhone: needsPhone(user) };
  }

  async setPin(actor: Actor, body: { pin?: string; currentPin?: string }) {
    const user = await this.account(actor);
    const pin = validPin(body?.pin);
    const existing = await this.prisma.accountPin.findUnique({ where: { keycloakId: user.keycloakId! } });
    if (existing) {
      const recentPassword = Boolean(existing.signedInAt && Date.now() - existing.signedInAt.getTime() < PIN_RESET_WINDOW_SECONDS * 1000);
      if (!recentPassword && !(body?.currentPin && await pinMatches(body.currentPin, existing.hash))) {
        throw new ForbiddenException({ code: 'PIN_CURRENT_REQUIRED', message: 'Saisissez votre code actuel, ou reconnectez-vous avec votre mot de passe pour en choisir un nouveau.' });
      }
    }
    const hash = await hashPin(pin);
    await this.prisma.accountPin.upsert({ where: { keycloakId: user.keycloakId! }, create: { keycloakId: user.keycloakId!, hash }, update: { hash, failures: 0 } });
    announce({ sourceKey: `pin:${user.keycloakId}:${Date.now()}`, category: 'securite', audience: 'admin', actorId: user.keycloakId, link: '/users',
      title: existing ? 'Code de verrouillage changé' : 'Code de verrouillage choisi', body: `${user.username || 'Un utilisateur'} a ${existing ? 'changé' : 'choisi'} son code de déverrouillage.` });
    return { hasPin: true };
  }

  /** Username of the signed-in account, to check its password (forgotten code). */
  async username(actor: Actor) {
    const user = await this.account(actor);
    if (!user.username) throw new BadRequestException('Compte sans identifiant : contactez l’administration.');
    return user.username;
  }

  /** Administrator: removes an account's code; it chooses a new one the next time it opens the app. */
  async adminReset(keycloakId: string, admin: Actor) {
    const user = await this.prisma.user.findUnique({ where: { keycloakId }, select: { keycloakId: true, username: true } });
    if (!user) throw new BadRequestException('Compte introuvable.');
    const { count } = await this.prisma.accountPin.deleteMany({ where: { keycloakId } });
    announce({ sourceKey: `pin-reset:${keycloakId}:${Date.now()}`, category: 'securite', audience: 'admin', actorId: admin?.userId, link: '/users',
      title: 'Code de verrouillage réinitialisé', body: `${admin?.username || 'Un administrateur'} a réinitialisé le code de déverrouillage de ${user.username || 'ce compte'}.` });
    return { reset: count > 0 };
  }

  /** Called after a successful password sign-in. */
  async passwordSignIn(keycloakId?: string | null) {
    if (keycloakId) await this.prisma.accountPin.updateMany({ where: { keycloakId }, data: { signedInAt: new Date(), failures: 0 } });
  }

  async verifyPin(actor: Actor, value: unknown) {
    const user = await this.account(actor);
    const stored = await this.prisma.accountPin.findUnique({ where: { keycloakId: user.keycloakId! } });
    if (!stored) return { unlocked: true };
    if (await pinMatches(String(value ?? ''), stored.hash)) {
      if (stored.failures) await this.prisma.accountPin.update({ where: { keycloakId: stored.keycloakId }, data: { failures: 0 } });
      return { unlocked: true };
    }
    const failures = stored.failures + 1;
    if (failures >= MAX_PIN_FAILURES) {
      // The session is closed by the client; the counter restarts for the next password sign-in.
      await this.prisma.accountPin.update({ where: { keycloakId: stored.keycloakId }, data: { failures: 0 } });
      announce({ sourceKey: `pin-locked:${stored.keycloakId}:${Date.now()}`, category: 'securite', audience: 'admin', actorId: stored.keycloakId, link: '/users',
        title: `Code de verrouillage bloqué : ${user.username || ''}`.trim(), body: `${MAX_PIN_FAILURES} codes incorrects de suite : la session de ${user.username || 'ce compte'} a été fermée, le mot de passe est redemandé.` });
      throw new ForbiddenException({ code: 'PIN_LOCKED', message: 'Trop de codes incorrects. Reconnectez-vous avec votre mot de passe.' });
    }
    await this.prisma.accountPin.update({ where: { keycloakId: stored.keycloakId }, data: { failures } });
    throw new ForbiddenException({ code: 'PIN_INVALID', remaining: MAX_PIN_FAILURES - failures, message: `Code incorrect. Encore ${MAX_PIN_FAILURES - failures} essai(s).` });
  }

  async savePhone(actor: Actor, value: unknown) {
    const user = await this.account(actor);
    const phone = String(value ?? '').trim();
    const number = whatsappNumber(phone);
    if (!number || phone.length > 30) throw new BadRequestException('Numéro invalide. Exemple : 77 123 45 67.');
    // Signing in with a number only works when exactly one account carries it.
    const others = await this.prisma.user.findMany({ where: { id: { not: user.id }, OR: [{ username: number }, { phone: { not: null } }] }, select: { username: true, phone: true } });
    if (others.some(other => other.username === number || whatsappNumber(other.phone) === number)) {
      throw new ConflictException('Ce numéro est déjà utilisé par un autre compte. Contactez l’administration.');
    }
    await this.prisma.user.update({ where: { id: user.id }, data: { phone } });
    announce({ sourceKey: `own-phone:${user.keycloakId}:${Date.now()}`, category: 'securite', audience: 'admin', actorId: user.keycloakId, link: '/users',
      title: `Numéro enregistré : ${user.username || ''}`.trim(), body: `${user.username || 'Un utilisateur'} a enregistré son numéro ${phone} pour se connecter.` });
    return { phone, needsPhone: false };
  }
}

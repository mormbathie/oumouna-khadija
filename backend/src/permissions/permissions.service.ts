import { BadRequestException, ForbiddenException, Injectable, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ActingUser, actorStamp } from '../audit/actor';
import { CONFIGURABLE_ROLES, ConfigurableRole, PERMISSIONS, PERMISSION_KEYS } from './permission-registry';

const SETTING_KEY = 'access-permissions';
type UserLike = { roles?: string[] } | null | undefined;

@Injectable()
export class PermissionsService implements OnModuleInit {
  private stored: Record<string, ConfigurableRole[]> = {};

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() { await this.reload(); }

  async reload() {
    const row = await this.prisma.appSetting.findUnique({ where: { key: SETTING_KEY } }).catch(() => null);
    try { this.stored = row ? JSON.parse(row.value) : {}; } catch { this.stored = {}; }
  }

  rolesFor(key: string): ConfigurableRole[] {
    const definition = PERMISSIONS.find(permission => permission.key === key);
    const roles = this.stored[key] ?? definition?.defaultRoles ?? [];
    return roles.filter(role => (CONFIGURABLE_ROLES as readonly string[]).includes(role));
  }

  can(user: UserLike, key: string) {
    const roles = (user?.roles || []).map(role => role.toUpperCase());
    if (roles.includes('ADMIN')) return true;
    const allowed: string[] = this.rolesFor(key);
    return roles.some(role => allowed.includes(role));
  }

  assert(user: UserLike, key: string) {
    if (this.can(user, key)) return;
    const label = PERMISSIONS.find(permission => permission.key === key)?.label || key;
    throw new ForbiddenException(`Vous n’avez pas le droit : « ${label} ». Demandez-le à l’administrateur.`);
  }

  /** The rights of the signed-in account, used by the interface to show or hide actions. */
  async mine(user: UserLike) {
    await this.reload();
    return Object.fromEntries(PERMISSIONS.map(permission => [permission.key, this.can(user, permission.key)]));
  }

  list() {
    return { roles: CONFIGURABLE_ROLES, permissions: PERMISSIONS.map(permission => ({ ...permission, roles: this.rolesFor(permission.key) })) };
  }

  async set(key: string, roles: unknown, actor: ActingUser) {
    const author = actorStamp(actor);
    if (!PERMISSION_KEYS.has(key)) throw new BadRequestException('Droit inconnu.');
    if (!Array.isArray(roles) || roles.some(role => !(CONFIGURABLE_ROLES as readonly unknown[]).includes(role))) throw new BadRequestException('Rôles invalides.');
    const before = this.rolesFor(key);
    const next = { ...this.stored, [key]: [...new Set(roles as ConfigurableRole[])] };
    const value = JSON.stringify(next);
    await this.prisma.$transaction([
      this.prisma.appSetting.upsert({ where: { key: SETTING_KEY }, create: { key: SETTING_KEY, value, updatedByName: author.name }, update: { value, updatedByName: author.name } }),
      this.prisma.businessAudit.create({ data: { action: 'ACCESS_PERMISSION_CHANGED', entityId: key, actorId: author.id, actorName: author.name, actorRole: author.role, details: JSON.stringify({ key, before, after: next[key] }) } }),
    ]);
    this.stored = next;
    return this.list();
  }
}

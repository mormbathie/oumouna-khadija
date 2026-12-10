import { BadRequestException, Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { PushService } from './push.service';
import { PrismaService } from '../prisma/prisma.service';
import { INBOX_CATEGORIES, InboxCategory, InboxEvent, inboxEvents } from './inbox-events';
import { auditEvent } from './audit-events';

const ADMINISTRATION = ['ADMIN', 'DIRECTEUR'];
const CURSOR_KEY = 'inbox.cursor';
/** Rows are read again this long after their timestamp: a transaction may commit after a later one. */
const OVERLAP_MS = 60_000;
export const SCAN_EVERY_MS = 5_000;
const PAGE = 30;

type Actor = { userId?: string; roles?: string[] };
const money = (value: number) => `${Math.round(value || 0).toLocaleString('fr-FR').replace(/ | /g, ' ')} F`;

/**
 * The bell of every account: what was done that concerns it. The administration (ADMIN, DIRECTEUR)
 * receives everything; parents what concerns their children; staff what concerns them. Each account
 * chooses the categories it receives.
 */
@Injectable()
export class InboxService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Inbox');
  private timer?: NodeJS.Timeout;
  private scanning = false;
  private readonly seen = new Map<string, number>();
  private readonly listener = (event: InboxEvent) => { this.publish(event).catch(error => this.logger.warn(`notification non créée : ${error?.message}`)); };

  constructor(private readonly prisma: PrismaService, @Optional() private readonly push?: PushService) {}

  onModuleInit() {
    inboxEvents.on('event', this.listener);
    if (process.env.INBOX_SCANNER !== 'off') this.timer = setInterval(() => { this.scan().catch(error => this.logger.warn(`lecture des actions impossible : ${error?.message}`)); }, SCAN_EVERY_MS);
  }

  onModuleDestroy() {
    inboxEvents.off('event', this.listener);
    if (this.timer) clearInterval(this.timer);
  }

  // ---- Reading ---------------------------------------------------------------------------------

  async list(actor: Actor, query: { before?: string; unread?: string }) {
    const userId = this.requireUser(actor);
    const before = query?.before ? new Date(query.before) : null;
    const rows = await this.prisma.inboxNotification.findMany({
      where: { userId, ...(query?.unread === 'true' ? { readAt: null } : {}), ...(before && Number.isFinite(before.getTime()) ? { createdAt: { lt: before } } : {}) },
      orderBy: { createdAt: 'desc' }, take: PAGE,
    });
    return { items: rows.map(({ sourceKey: _source, userId: _user, ...row }) => row), unread: await this.unread(userId), more: rows.length === PAGE };
  }

  unread(userId?: string) {
    return userId ? this.prisma.inboxNotification.count({ where: { userId, readAt: null } }) : Promise.resolve(0);
  }

  async markRead(actor: Actor, body: { ids?: string[]; all?: boolean }) {
    const userId = this.requireUser(actor);
    const ids = Array.isArray(body?.ids) ? body.ids.filter(id => typeof id === 'string').slice(0, 200) : [];
    if (!body?.all && !ids.length) throw new BadRequestException('Aucune notification indiquée.');
    await this.prisma.inboxNotification.updateMany({ where: { userId, readAt: null, ...(body?.all ? {} : { id: { in: ids } }) }, data: { readAt: new Date() } });
    return { unread: await this.unread(userId) };
  }

  async settings(actor: Actor) {
    const userId = this.requireUser(actor);
    const row = await this.prisma.inboxPreference.findUnique({ where: { userId } });
    const muted = new Set(row?.muted || []);
    // School settings concern the direction; sign-ins and accounts only the administrator.
    const roles = (actor.roles || []).map(role => String(role).toUpperCase());
    const hidden = new Set<string>([
      ...(roles.some(role => ADMINISTRATION.includes(role)) ? [] : ['administration']),
      ...(roles.includes('ADMIN') ? [] : ['securite']),
      ...(roles.some(role => [...ADMINISTRATION, 'COMPTABLE'].includes(role)) ? [] : ['rapports']),
    ]);
    return { categories: Object.entries(INBOX_CATEGORIES).filter(([key]) => !hidden.has(key)).map(([key, label]) => ({ key, label, enabled: !muted.has(key) })) };
  }

  async saveSettings(actor: Actor, body: { muted?: string[] }) {
    const userId = this.requireUser(actor);
    if (!Array.isArray(body?.muted)) throw new BadRequestException('Liste des catégories désactivées attendue.');
    const muted = [...new Set(body.muted.filter((key): key is string => typeof key === 'string' && key in INBOX_CATEGORIES))];
    await this.prisma.inboxPreference.upsert({ where: { userId }, create: { userId, muted }, update: { muted } });
    return this.settings(actor);
  }

  private requireUser(actor: Actor) {
    if (!actor?.userId) throw new BadRequestException('Session invalide.');
    return actor.userId;
  }

  // ---- Writing ---------------------------------------------------------------------------------

  /** Creates the notification for every account concerned. Returns how many were created. */
  async publish(event: InboxEvent) {
    if (!event?.sourceKey || !(event.category in INBOX_CATEGORIES)) return 0;
    const recipients = new Map<string, boolean>(); // keycloakId -> receives the parent link
    // School staff get the staff link even when they are also a parent of the pupil.
    const add = (users: { keycloakId: string | null }[]) => users.forEach(user => { if (user.keycloakId) recipients.set(user.keycloakId, false); });
    if (event.staff !== false) {
      const roles = event.audience === 'admin' ? ['ADMIN'] : ADMINISTRATION;
      add(await this.prisma.user.findMany({ where: { keycloakId: { not: null }, OR: [{ roles: { hasSome: roles } }, { role: { in: roles as any } }] }, select: { keycloakId: true } }));
    }
    if (event.userIds?.length) add(await this.prisma.user.findMany({ where: { id: { in: event.userIds } }, select: { keycloakId: true } }));
    if (event.keycloakIds?.length) event.keycloakIds.filter(Boolean).forEach(id => { if (!recipients.has(id)) recipients.set(id, false); });
    const parentIds = new Set(event.parentIds?.filter(Boolean) || []);
    if (event.studentIds?.length) {
      const students = await this.prisma.student.findMany({ where: { id: { in: event.studentIds } }, select: { parentId: true, guardians: { select: { parentId: true } } } });
      students.forEach(student => { if (student.parentId) parentIds.add(student.parentId); student.guardians.forEach(guardian => parentIds.add(guardian.parentId)); });
    }
    if (parentIds.size) {
      const parents = await this.prisma.user.findMany({ where: { parentId: { in: [...parentIds] }, keycloakId: { not: null } }, select: { keycloakId: true } });
      parents.forEach(user => { if (user.keycloakId && !recipients.has(user.keycloakId)) recipients.set(user.keycloakId, true); });
    }
    if (event.actorId) recipients.delete(event.actorId);
    if (!recipients.size) return 0;
    const muted = await this.prisma.inboxPreference.findMany({ where: { userId: { in: [...recipients.keys()] }, muted: { has: event.category } }, select: { userId: true } });
    muted.forEach(row => recipients.delete(row.userId));
    if (!recipients.size) return 0;
    const sourceKey = event.sourceKey.slice(0, 190);
    // Already notified (the same source read again): neither a second row nor a second push.
    const already = await this.prisma.inboxNotification.findMany({ where: { sourceKey, userId: { in: [...recipients.keys()] } }, select: { userId: true } });
    already.forEach(row => recipients.delete(row.userId));
    if (!recipients.size) return 0;
    const title = event.title.slice(0, 160), body = event.body.slice(0, 600);
    const linkOf = (parent: boolean) => (parent ? event.parentLink ?? '/parent-portal' : event.link) || null;
    const result = await this.prisma.inboxNotification.createMany({
      data: [...recipients].map(([userId, parent]) => ({ userId, category: event.category, sourceKey, title, body, link: linkOf(parent) })),
      skipDuplicates: true,
    });
    if (this.push) {
      const groups = new Map<string | null, string[]>();
      recipients.forEach((parent, userId) => { const link = linkOf(parent); groups.set(link, [...(groups.get(link) || []), userId]); });
      for (const [link, userIds] of groups) {
        this.push.send(userIds, { title, body, link, category: event.category }).catch(error => this.logger.warn(`envoi au téléphone impossible : ${error?.message}`));
      }
    }
    return result.count;
  }

  // ---- Watching what was recorded -----------------------------------------------------------------

  /** Reads what was recorded since the last pass (business actions, payments, report cards). */
  async scan(now = new Date()) {
    if (this.scanning) return 0;
    this.scanning = true;
    try {
      const stored = await this.prisma.appSetting.findUnique({ where: { key: CURSOR_KEY } });
      const cursor = stored ? new Date(stored.value) : null;
      if (!cursor || !Number.isFinite(cursor.getTime())) {
        // First start: nothing from the past.
        await this.saveCursor(now);
        return 0;
      }
      const since = new Date(cursor.getTime() - OVERLAP_MS);
      const events: InboxEvent[] = [];
      const audits = await this.prisma.businessAudit.findMany({ where: { createdAt: { gte: since } }, orderBy: { createdAt: 'asc' }, take: 500 });
      for (const row of audits) {
        if (this.alreadySeen(`audit:${row.id}`)) continue;
        const event = await auditEvent(this.prisma, row).catch(() => null);
        if (event) events.push(event);
      }
      events.push(...await this.paymentEvents(since));
      events.push(...await this.reportCardEvents(since));
      let created = 0;
      for (const event of events) created += await this.publish(event);
      if (audits.length || events.length || now.getTime() - cursor.getTime() > 10 * 60_000) await this.saveCursor(now);
      this.prune(now);
      return created;
    } finally {
      this.scanning = false;
    }
  }

  private alreadySeen(key: string) {
    if (this.seen.has(key)) return true;
    this.seen.set(key, Date.now());
    return false;
  }

  private prune(now: Date) {
    for (const [key, at] of this.seen) if (now.getTime() - at > 5 * OVERLAP_MS) this.seen.delete(key);
  }

  private saveCursor(at: Date) {
    const value = at.toISOString();
    return this.prisma.appSetting.upsert({ where: { key: CURSOR_KEY }, create: { key: CURSOR_KEY, value }, update: { value } });
  }

  /** One notification per collection: payments recorded together (family, whole year) are grouped. */
  private async paymentEvents(since: Date) {
    const payments = await this.prisma.payment.findMany({
      // A corrected receipt is announced by the correction itself.
      where: { createdAt: { gte: since }, cancelledAt: null, OR: [{ notes: null }, { AND: [{ NOT: { notes: { startsWith: 'Correction du reçu' } } }, { NOT: { notes: { startsWith: 'Import de données' } } }] }] },
      select: { id: true, batchId: true, amount: true, paymentNumber: true, receivedBy: true, receivedById: true, invoice: { select: { title: true, studentId: true, student: { select: { firstName: true, lastName: true } } } } },
      orderBy: { createdAt: 'asc' }, take: 500,
    });
    const groups = new Map<string, typeof payments>();
    payments.forEach(payment => { const key = payment.batchId || payment.id; groups.set(key, [...(groups.get(key) || []), payment]); });
    const events: InboxEvent[] = [];
    for (const [key, rows] of groups) {
      if (this.alreadySeen(`payment:${key}`)) continue;
      const total = rows.reduce((sum, row) => sum + row.amount, 0);
      const pupils = [...new Set(rows.map(row => `${row.invoice.student.firstName} ${row.invoice.student.lastName}`.trim()))];
      const what = rows.length === 1 ? rows[0].invoice.title : `${rows.length} factures`;
      events.push({
        sourceKey: `payment:${key}`, category: 'finances', title: `Paiement reçu : ${money(total)}`,
        body: `${pupils.join(', ')} — ${what}. Reçu ${rows[0].paymentNumber}${rows[0].receivedBy ? `, encaissé par ${rows[0].receivedBy}` : ''}.`,
        link: '/finances', parentLink: '/parent-portal', actorId: rows[0].receivedById,
        studentIds: [...new Set(rows.map(row => row.invoice.studentId))],
      });
    }
    return events;
  }

  /** Parents are told when a report card of their child is ready (or generated again). */
  private async reportCardEvents(since: Date) {
    const cards = await this.prisma.reportCard.findMany({
      where: { generatedAt: { gte: since } },
      select: { id: true, studentId: true, term: true, generatedAt: true, overallAverage: true, student: { select: { firstName: true, lastName: true } } },
      take: 1000,
    });
    const terms: Record<string, string> = { TRIMESTRE_1: '1er trimestre', TRIMESTRE_2: '2e trimestre', TRIMESTRE_3: '3e trimestre' };
    return cards.filter(card => !this.alreadySeen(`report:${card.id}:${card.generatedAt.getTime()}`)).map(card => ({
      sourceKey: `report:${card.id}:${card.generatedAt.getTime()}`, category: 'notes' as InboxCategory, staff: false,
      title: 'Bulletin disponible', body: `${card.student.firstName} ${card.student.lastName} — ${terms[card.term] || card.term} : moyenne ${card.overallAverage.toFixed(2)}/20.`,
      parentLink: '/parent-portal', studentIds: [card.studentId],
    }));
  }
}

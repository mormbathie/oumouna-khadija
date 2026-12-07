import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, Optional, StreamableFile } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ActingUser, actorStamp } from '../audit/actor';
import { PushService } from '../inbox/push.service';
import { appRoles, canReach, contactsOf, isPureParent, photoVersions } from './directory';

/** The administrators answer the support conversations. */
const SUPPORT_ROLES = ['ADMIN'];
const MAX_MEMBERS = 300;
const PAGE = 60;
type Member = { userId: string; name: string; roles: string[] };

/** Conversations with at least one message this account has not read (its own messages aside). */
export async function chatUnread(prisma: PrismaService, userId?: string) {
  if (!userId) return 0;
  const rows = await prisma.$queryRaw<{ n: number }[]>(Prisma.sql`
    SELECT count(DISTINCT m."conversationId")::int AS n FROM "ChatMessage" m
    JOIN "ChatMember" c ON c."conversationId" = m."conversationId" AND c."userId" = ${userId} AND c."leftAt" IS NULL
    WHERE m."authorId" <> ${userId} AND m."deletedAt" IS NULL AND (c."lastReadAt" IS NULL OR m."createdAt" > c."lastReadAt")`);
  return rows[0]?.n || 0;
}

const isSupportAgent = (actor: ActingUser) => appRoles(actor?.roles).some(role => SUPPORT_ROLES.includes(role));

/**
 * Messaging in the application: a conversation with one person, a group, or the support (every
 * administrator sees and answers it). Nobody writes to an account he cannot see: teachers and oustaz
 * never reach the parents, and parents only the administration.
 */
@Injectable()
export class ChatService {
  private readonly logger = new Logger('Chat');

  constructor(private readonly prisma: PrismaService, @Optional() private readonly push?: PushService) {}

  contacts(actor: ActingUser) {
    this.requireUser(actor);
    return contactsOf(this.prisma, actor);
  }

  unread(actor: ActingUser) {
    return chatUnread(this.prisma, actor?.userId).then(unread => ({ unread }));
  }

  async list(actor: ActingUser) {
    const me = this.requireUser(actor);
    if (isSupportAgent(actor)) await this.joinSupport(actor);
    const conversations = await this.prisma.chatConversation.findMany({
      where: { members: { some: { userId: me, leftAt: null } } },
      orderBy: { lastMessageAt: 'desc' }, take: 200,
      include: { members: { where: { leftAt: null }, select: { userId: true, name: true, roles: true, lastReadAt: true } }, messages: { where: { deletedAt: null }, orderBy: { createdAt: 'desc' }, take: 1, select: { authorId: true, authorName: true, body: true, createdAt: true } } },
    });
    const unread = await this.prisma.$queryRaw<{ id: string; n: number }[]>(Prisma.sql`
      SELECT m."conversationId" AS id, count(*)::int AS n FROM "ChatMessage" m
      JOIN "ChatMember" c ON c."conversationId" = m."conversationId" AND c."userId" = ${me} AND c."leftAt" IS NULL
      WHERE m."authorId" <> ${me} AND m."deletedAt" IS NULL AND (c."lastReadAt" IS NULL OR m."createdAt" > c."lastReadAt")
      GROUP BY 1`);
    const counts = new Map(unread.map(row => [row.id, row.n]));
    const photos = await photoVersions(this.prisma, [...new Set(conversations.flatMap(conversation => conversation.members.map(member => member.userId)))]);
    return {
      items: conversations.map(conversation => ({ ...this.view(conversation, actor, photos), last: conversation.messages[0] || null, unread: counts.get(conversation.id) || 0 })),
      supportAgent: isSupportAgent(actor),
    };
  }

  /** Opens (or finds) a conversation: `DIRECT` with one account, `GROUP` with several, or `SUPPORT`. */
  async open(actor: ActingUser, body: { kind?: string; userId?: string; memberIds?: string[]; title?: string }) {
    const me = this.member(actor);
    const kind = String(body?.kind || '').toUpperCase();
    if (kind === 'SUPPORT') {
      const key = `support:${me.userId}`;
      const agents = await this.supportAgents();
      const conversation = await this.findOrCreate(key, { kind, title: 'Support', createdById: me.userId, createdByName: me.name }, [me, ...agents.filter(agent => agent.userId !== me.userId)]);
      return this.get(actor, conversation.id);
    }
    const contacts = await contactsOf(this.prisma, actor);
    const reachable = new Map(contacts.map(contact => [contact.id, contact]));
    if (kind === 'DIRECT') {
      const other = reachable.get(String(body?.userId || ''));
      if (!other) throw new BadRequestException('Destinataire introuvable ou non autorisé.');
      const key = `direct:${[me.userId, other.id].sort().join(':')}`;
      const conversation = await this.findOrCreate(key, { kind, title: null, createdById: me.userId, createdByName: me.name }, [me, { userId: other.id, name: other.name, roles: other.roles }]);
      return this.get(actor, conversation.id);
    }
    if (kind === 'GROUP') {
      const title = String(body?.title || '').trim();
      if (title.length < 2 || title.length > 80) throw new BadRequestException('Donnez un nom au groupe (2 à 80 caractères).');
      const ids = [...new Set(Array.isArray(body?.memberIds) ? body.memberIds.map(String) : [])].filter(id => id !== me.userId);
      if (!ids.length) throw new BadRequestException('Choisissez au moins une personne.');
      if (ids.length >= MAX_MEMBERS) throw new BadRequestException(`Un groupe compte au plus ${MAX_MEMBERS} personnes.`);
      const members = ids.map(id => reachable.get(id));
      if (members.some(member => !member)) throw new BadRequestException('Une des personnes choisies est introuvable ou non autorisée.');
      const all = [me, ...members.map(member => ({ userId: member!.id, name: member!.name, roles: member!.roles }))];
      this.checkMix(all);
      const conversation = await this.prisma.chatConversation.create({ data: { kind, title, createdById: me.userId, createdByName: me.name, members: { create: all.map(member => ({ ...member, lastReadAt: member.userId === me.userId ? new Date() : null })) } } });
      return this.get(actor, conversation.id);
    }
    throw new BadRequestException('Type de conversation invalide.');
  }

  async get(actor: ActingUser, id: string) {
    const conversation = await this.access(actor, id);
    const full = await this.prisma.chatConversation.findUnique({ where: { id: conversation.id }, include: { members: { where: { leftAt: null }, select: { userId: true, name: true, roles: true, lastReadAt: true } } } });
    return this.view(full!, actor, await photoVersions(this.prisma, full!.members.map(member => member.userId)));
  }

  /** Messages, oldest first: the latest page, those after `after` (new ones) or before `before` (older ones). Reading marks them read. */
  async messages(actor: ActingUser, id: string, query: { after?: string; before?: string }) {
    const conversation = await this.access(actor, id);
    const after = this.date(query?.after), before = this.date(query?.before);
    const rows = await this.prisma.chatMessage.findMany({
      where: { conversationId: conversation.id, ...(after ? { createdAt: { gt: after } } : before ? { createdAt: { lt: before } } : {}) },
      orderBy: { createdAt: after ? 'asc' : 'desc' }, take: PAGE,
    });
    const items = (after ? rows : rows.reverse()).map(row => ({ id: row.id, authorId: row.authorId, authorName: row.authorName, body: row.deletedAt ? '' : row.body, deleted: Boolean(row.deletedAt), createdAt: row.createdAt, mine: row.authorId === actor.userId }));
    if (!before) await this.prisma.chatMember.updateMany({ where: { conversationId: conversation.id, userId: actor.userId }, data: { lastReadAt: new Date() } });
    return { items, more: !after && rows.length === PAGE };
  }

  async send(actor: ActingUser, id: string, body: { body?: string }) {
    const me = this.member(actor);
    const conversation = await this.access(actor, id);
    const text = String(body?.body || '').replace(/\r\n/g, '\n').trim();
    if (!text) throw new BadRequestException('Écrivez un message.');
    if (text.length > 4000) throw new BadRequestException('Message trop long (4 000 caractères au plus).');
    if (conversation.kind === 'SUPPORT') await this.joinSupport(actor, conversation.id);
    const now = new Date();
    const message = await this.prisma.$transaction(async tx => {
      const created = await tx.chatMessage.create({ data: { conversationId: conversation.id, authorId: me.userId, authorName: me.name, body: text, createdAt: now } });
      await tx.chatConversation.update({ where: { id: conversation.id }, data: { lastMessageAt: now } });
      await tx.chatMember.updateMany({ where: { conversationId: conversation.id, userId: me.userId }, data: { lastReadAt: now } });
      return created;
    });
    void this.notify(conversation, me, text).catch(error => this.logger.warn(`notification de message non envoyée : ${error?.message}`));
    return { id: message.id, authorId: message.authorId, authorName: message.authorName, body: message.body, deleted: false, createdAt: message.createdAt, mine: true };
  }

  async remove(actor: ActingUser, messageId: string) {
    this.requireUser(actor);
    const message = await this.prisma.chatMessage.findUnique({ where: { id: messageId } });
    if (!message) throw new NotFoundException('Message introuvable.');
    if (message.authorId !== actor.userId) throw new ForbiddenException('Seul l’auteur supprime son message.');
    await this.prisma.chatMessage.updateMany({ where: { id: messageId, deletedAt: null }, data: { deletedAt: new Date() } });
    return { deleted: true };
  }

  /** Adds people to a group: its creator or an administrator. */
  async addMembers(actor: ActingUser, id: string, body: { memberIds?: string[] }) {
    const conversation = await this.access(actor, id);
    if (conversation.kind !== 'GROUP') throw new BadRequestException('On ajoute des personnes à un groupe seulement.');
    if (conversation.createdById !== actor.userId && !isSupportAgent(actor)) throw new ForbiddenException('Seul le créateur du groupe ajoute des personnes.');
    const reachable = new Map((await contactsOf(this.prisma, actor)).map(contact => [contact.id, contact]));
    const ids = [...new Set(Array.isArray(body?.memberIds) ? body.memberIds.map(String) : [])];
    const added = ids.map(memberId => reachable.get(memberId));
    if (!ids.length || added.some(member => !member)) throw new BadRequestException('Une des personnes choisies est introuvable ou non autorisée.');
    const current = await this.prisma.chatMember.findMany({ where: { conversationId: id, leftAt: null }, select: { userId: true, name: true, roles: true } });
    const next = [...current, ...added.map(member => ({ userId: member!.id, name: member!.name, roles: member!.roles })).filter(member => !current.some(row => row.userId === member.userId))];
    if (next.length > MAX_MEMBERS) throw new BadRequestException(`Un groupe compte au plus ${MAX_MEMBERS} personnes.`);
    this.checkMix(next);
    for (const member of added) {
      await this.prisma.chatMember.upsert({
        where: { conversationId_userId: { conversationId: id, userId: member!.id } },
        create: { conversationId: id, userId: member!.id, name: member!.name, roles: member!.roles },
        update: { leftAt: null, name: member!.name, roles: member!.roles },
      });
    }
    return this.get(actor, id);
  }

  async leave(actor: ActingUser, id: string) {
    const conversation = await this.access(actor, id);
    if (conversation.kind !== 'GROUP') throw new BadRequestException('On quitte un groupe seulement.');
    await this.prisma.chatMember.updateMany({ where: { conversationId: id, userId: actor.userId }, data: { leftAt: new Date() } });
    return { left: true };
  }

  /**
   * The profile photo of an account, for whoever can see that account (teachers and oustaz never see a
   * parent's) or shares a conversation with it.
   */
  async photo(actor: ActingUser, userId: string) {
    const me = this.requireUser(actor);
    const target = await this.prisma.user.findFirst({ where: { keycloakId: String(userId || '') }, select: { keycloakId: true, role: true, roles: true } });
    if (!target?.keycloakId) throw new NotFoundException('Photo indisponible.');
    const allowed = target.keycloakId === me || canReach(actor.roles, appRoles(target.roles?.length ? target.roles : [target.role]))
      || Boolean(await this.prisma.chatConversation.findFirst({ where: { AND: [{ members: { some: { userId: me, leftAt: null } } }, { members: { some: { userId: target.keycloakId, leftAt: null } } }] }, select: { id: true } }));
    if (!allowed) throw new ForbiddenException('Photo non autorisée.');
    const row = await this.prisma.accountProfile.findUnique({ where: { keycloakId: target.keycloakId }, select: { photo: true, photoMime: true } });
    if (!row?.photo || !row.photoMime) throw new NotFoundException('Photo indisponible.');
    return new StreamableFile(Buffer.from(row.photo), { type: row.photoMime, disposition: 'inline' });
  }

  // ---- Inner workings ----------------------------------------------------------------------------

  private requireUser(actor: ActingUser) {
    if (!actor?.userId) throw new BadRequestException('Session invalide.');
    return actor.userId;
  }

  private member(actor: ActingUser): Member {
    const stamp = actorStamp(actor);
    return { userId: stamp.id, name: stamp.name, roles: appRoles(actor.roles) };
  }

  private date(value?: string) {
    if (!value) return null;
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? date : null;
  }

  /** The conversation, if this account is in it (an administrator always reaches the support). */
  private async access(actor: ActingUser, id: string) {
    const me = this.requireUser(actor);
    const conversation = await this.prisma.chatConversation.findUnique({ where: { id: String(id || '') }, include: { members: { where: { userId: me, leftAt: null }, select: { userId: true } } } });
    if (!conversation) throw new NotFoundException('Conversation introuvable.');
    if (!conversation.members.length) {
      if (conversation.kind === 'SUPPORT' && isSupportAgent(actor)) { await this.joinSupport(actor, conversation.id); return conversation; }
      throw new ForbiddenException('Vous ne faites pas partie de cette conversation.');
    }
    return conversation;
  }

  /** Teachers and oustaz never see the parents: a group cannot hold both. */
  private checkMix(members: Member[]) {
    const parents = members.filter(member => isPureParent(member.roles));
    if (!parents.length) return;
    const blind = members.find(member => !isPureParent(member.roles) && parents.some(parent => !canReach(member.roles, parent.roles)));
    if (blind) throw new BadRequestException(`${blind.name} (enseignant ou oustaz) ne peut pas être dans un groupe avec des parents d’élèves.`);
  }

  private async supportAgents(): Promise<Member[]> {
    const users = await this.prisma.user.findMany({ where: { keycloakId: { not: null }, OR: [{ roles: { hasSome: SUPPORT_ROLES } }, { role: { in: SUPPORT_ROLES as any } }] }, select: { keycloakId: true, firstName: true, lastName: true, username: true, roles: true, role: true } });
    return users.map(user => ({ userId: user.keycloakId!, name: [user.firstName, user.lastName].filter(Boolean).join(' ').trim() || user.username || 'Administrateur', roles: appRoles(user.roles?.length ? user.roles : [user.role]) }));
  }

  /** An administrator is a member of every support conversation (also those opened before his account). */
  private async joinSupport(actor: ActingUser, conversationId?: string) {
    const me = this.member(actor);
    if (!isSupportAgent(actor)) return;
    const missing = await this.prisma.chatConversation.findMany({ where: { kind: 'SUPPORT', ...(conversationId ? { id: conversationId } : {}), members: { none: { userId: me.userId } } }, select: { id: true } });
    if (missing.length) await this.prisma.chatMember.createMany({ data: missing.map(row => ({ conversationId: row.id, ...me })), skipDuplicates: true });
  }

  private async findOrCreate(key: string, data: { kind: string; title: string | null; createdById: string; createdByName: string }, members: Member[]) {
    const existing = await this.prisma.chatConversation.findUnique({ where: { key } });
    if (existing) {
      // Someone who left (or a new administrator) comes back in.
      for (const member of members) {
        await this.prisma.chatMember.upsert({ where: { conversationId_userId: { conversationId: existing.id, userId: member.userId } }, create: { conversationId: existing.id, ...member }, update: { leftAt: null } });
      }
      return existing;
    }
    try {
      return await this.prisma.chatConversation.create({ data: { ...data, key, members: { create: members.map(member => ({ ...member, lastReadAt: member.userId === data.createdById ? new Date() : null })) } } });
    } catch (error: any) {
      // Opened at the same moment by the other person.
      if (error?.code === 'P2002') return (await this.prisma.chatConversation.findUnique({ where: { key } }))!;
      throw error;
    }
  }

  private view(conversation: { id: string; kind: string; title: string | null; createdById: string; lastMessageAt: Date; members: { userId: string; name: string; roles: string[]; lastReadAt?: Date | null }[] }, actor: ActingUser, photos = new Map<string, string>()) {
    const others = conversation.members.filter(member => member.userId !== actor.userId);
    const supportOwner = conversation.kind === 'SUPPORT' && conversation.createdById !== actor.userId;
    const owner = supportOwner ? conversation.members.find(member => member.userId === conversation.createdById) : null;
    const title = conversation.kind === 'DIRECT' ? (others[0]?.name || 'Conversation')
      : conversation.kind === 'SUPPORT' ? (supportOwner ? `Support · ${owner?.name || 'demande d’aide'}` : 'Support de l’application')
      : conversation.title || 'Groupe';
    return {
      id: conversation.id, kind: conversation.kind, title, lastMessageAt: conversation.lastMessageAt,
      members: conversation.members.map(member => ({ userId: member.userId, name: member.name, roles: member.roles, readAt: member.lastReadAt ?? null, photo: photos.get(member.userId) ?? null })),
      canManage: conversation.kind === 'GROUP' && (conversation.createdById === actor.userId || isSupportAgent(actor)),
    };
  }

  /** A phone notification to the members not reading: one per conversation until they have read it. */
  private async notify(conversation: { id: string; kind: string; title: string | null; createdById: string }, author: Member, text: string) {
    if (!this.push) return;
    const members = await this.prisma.chatMember.findMany({ where: { conversationId: conversation.id, leftAt: null, userId: { not: author.userId } } });
    const muted = new Set((await this.prisma.inboxPreference.findMany({ where: { userId: { in: members.map(member => member.userId) }, muted: { has: 'messages' } }, select: { userId: true } })).map(row => row.userId));
    const now = new Date();
    const due = members.filter(member => !muted.has(member.userId) && (!member.notifiedAt || (member.lastReadAt && member.lastReadAt >= member.notifiedAt)));
    if (!due.length) return;
    await this.prisma.chatMember.updateMany({ where: { conversationId: conversation.id, userId: { in: due.map(member => member.userId) } }, data: { notifiedAt: now } });
    const where = conversation.kind === 'GROUP' ? ` · ${conversation.title}` : conversation.kind === 'SUPPORT' ? ' · Support' : '';
    await this.push.send(due.map(member => member.userId), { title: `${author.name}${where}`, body: text.slice(0, 160), link: `/messages?c=${conversation.id}`, category: `chat-${conversation.id}` });
  }
}

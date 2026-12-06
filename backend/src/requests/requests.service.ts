import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { ActingUser, actorStamp } from '../audit/actor';
import { announce } from '../inbox/inbox-events';

export const REQUEST_KINDS: Record<string, string> = {
  DISCOUNT: 'Réduction ou remise',
  CANCELLATION: 'Annulation (paiement, facture)',
  EXPENSE: 'Dépense ou achat',
  LEAVE: 'Absence ou permission',
  OTHER: 'Autre demande',
};
const DECIDERS = ['ADMIN', 'DIRECTEUR'];
const STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'];
const money = (value: number) => `${Math.round(value).toLocaleString('fr-FR').replace(/ | /g, ' ')} F`;

const isDecider = (actor: ActingUser) => (actor?.roles || []).some(role => DECIDERS.includes(String(role).toUpperCase()));
const isAdmin = (actor: ActingUser) => (actor?.roles || []).some(role => String(role).toUpperCase() === 'ADMIN');

/**
 * Requests to the direction: any member of the staff asks (a discount, a cancellation, an expense, a
 * leave…), the director or the administrator accepts or refuses with a note, and the author is told.
 */
@Injectable()
export class RequestsService {
  constructor(private readonly prisma: PrismaService) {}

  /** The direction sees every request; the others their own. */
  async list(actor: ActingUser, status?: string) {
    const all = isDecider(actor);
    const where = { ...(all ? {} : { authorId: actor.userId }), ...(status && STATUSES.includes(status) ? { status } : {}) };
    const [items, pending] = await Promise.all([
      this.prisma.staffRequest.findMany({ where, orderBy: [{ createdAt: 'desc' }], take: 200 }),
      this.prisma.staffRequest.count({ where: { ...(all ? {} : { authorId: actor.userId }), status: 'PENDING' } }),
    ]);
    const admin = isAdmin(actor);
    return {
      items: items.map(item => { const mine = item.authorId === actor.userId; return { ...item, mine, canAnswer: all && item.status === 'PENDING' && (!mine || admin) }; }),
      pending, canDecide: all, kinds: REQUEST_KINDS,
    };
  }

  async create(actor: ActingUser, body: { kind?: string; subject?: string; message?: string; amount?: number | string | null }) {
    const author = actorStamp(actor);
    const kind = String(body?.kind || '');
    if (!(kind in REQUEST_KINDS)) throw new BadRequestException('Type de demande invalide.');
    const subject = String(body?.subject || '').trim();
    const message = String(body?.message || '').trim();
    if (subject.length < 3 || subject.length > 120) throw new BadRequestException('Indiquez l’objet de la demande (3 à 120 caractères).');
    if (message.length > 2000) throw new BadRequestException('Le détail est trop long (2 000 caractères au plus).');
    let amount: number | null = null;
    if (body?.amount !== undefined && body?.amount !== null && String(body.amount).trim() !== '') {
      amount = Number(String(body.amount).replace(/\s/g, ''));
      if (!Number.isInteger(amount) || amount <= 0 || amount > 100_000_000) throw new BadRequestException('Montant invalide.');
    }
    const number = `DEM-${new Date().getFullYear()}-${randomUUID().slice(0, 6).toUpperCase()}`;
    const request = await this.prisma.staffRequest.create({ data: { number, kind, subject, message, amount, authorId: author.id, authorName: author.name, authorRole: author.role } });
    announce({ sourceKey: `request:${request.id}:new`, category: 'demandes', actorId: author.id, link: '/requests',
      title: `Nouvelle demande : ${subject}`, body: `${author.name} — ${REQUEST_KINDS[kind]}${amount ? ` · ${money(amount)}` : ''}${message ? ` : ${message.slice(0, 160)}` : ''}` });
    return request;
  }

  async decide(actor: ActingUser, id: string, body: { decision?: string; note?: string }) {
    if (!isDecider(actor)) throw new ForbiddenException('Seule la direction répond aux demandes.');
    const decision = String(body?.decision || '');
    if (!['APPROVED', 'REJECTED'].includes(decision)) throw new BadRequestException('Réponse invalide.');
    const note = String(body?.note || '').trim();
    if (note.length > 1000) throw new BadRequestException('Réponse trop longue (1 000 caractères au plus).');
    if (decision === 'REJECTED' && !note) throw new BadRequestException('Indiquez le motif du refus.');
    const request = await this.prisma.staffRequest.findUnique({ where: { id } });
    if (!request) throw new NotFoundException('Demande introuvable.');
    // A director does not answer his own request: the administrator does.
    if (request.authorId === actor.userId && !isAdmin(actor)) throw new ForbiddenException('Votre propre demande est traitée par l’administrateur.');
    const author = actorStamp(actor);
    const updated = await this.prisma.staffRequest.updateMany({ where: { id, status: 'PENDING' }, data: { status: decision, decidedById: author.id, decidedByName: author.name, decisionNote: note || null, decidedAt: new Date() } });
    if (updated.count !== 1) throw new ConflictException('Cette demande a déjà été traitée ou annulée. Actualisez la liste.');
    const accepted = decision === 'APPROVED';
    announce({ sourceKey: `request:${id}:decision`, category: 'demandes', actorId: author.id, keycloakIds: [request.authorId], link: '/requests',
      title: `Demande ${accepted ? 'acceptée' : 'refusée'} : ${request.subject}`, body: `${author.name} a ${accepted ? 'accepté' : 'refusé'} la demande ${request.number} de ${request.authorName}${note ? ` — ${note}` : '.'}` });
    return this.prisma.staffRequest.findUnique({ where: { id } });
  }

  async cancel(actor: ActingUser, id: string) {
    const request = await this.prisma.staffRequest.findUnique({ where: { id } });
    if (!request) throw new NotFoundException('Demande introuvable.');
    if (request.authorId !== actor?.userId) throw new ForbiddenException('Seul l’auteur peut retirer sa demande.');
    const updated = await this.prisma.staffRequest.updateMany({ where: { id, status: 'PENDING' }, data: { status: 'CANCELLED' } });
    if (updated.count !== 1) throw new ConflictException('Cette demande a déjà reçu une réponse.');
    announce({ sourceKey: `request:${id}:cancel`, category: 'demandes', actorId: actor.userId, link: '/requests',
      title: `Demande retirée : ${request.subject}`, body: `${request.authorName} a retiré sa demande ${request.number}.` });
    return this.prisma.staffRequest.findUnique({ where: { id } });
  }
}

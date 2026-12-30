import { findOrCreateParent } from './parent-identity';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { whatsappNumber } from '../notifications/whatsapp-templates';
import { PrismaService } from '../prisma/prisma.service';
import { DocumentsService } from '../documents/documents.service';
import { normalizeEmail } from '../common/email';

const LIST_CHILD = {
  enrollments: { include: { classroom: true } },
  invoices: { select: { amount: true, paidAmount: true, balance: true, status: true } },
} as const;
const DETAIL_CHILD = {
  enrollments: { include: { classroom: true, academicYear: true } },
  invoices: { include: { payments: true }, orderBy: { createdAt: 'desc' as const } },
} as const;

/**
 * Children of a parent record: those it is the main parent of, and those it is listed on as father,
 * mother or guardian. Both parents of a pupil see it, each with their own link.
 */
function withAllChildren<T extends { id: string; relation?: string | null; students: any[]; guardianships: { relation: string; student: any }[] }>(parent: T) {
  const { guardianships, ...rest } = parent;
  const children = new Map<string, any>();
  for (const student of parent.students) children.set(student.id, { ...student, link: guardianships.find(row => row.student.id === student.id)?.relation || parent.relation || 'Parent', mainParent: true });
  for (const row of guardianships) if (!children.has(row.student.id)) children.set(row.student.id, { ...row.student, link: row.relation, mainParent: false });
  return { ...rest, students: [...children.values()] };
}

@Injectable()
export class ParentsService {
  constructor(private prisma: PrismaService, private readonly documents: DocumentsService) {}

  /**
   * Search by first name and last name together ("Awa Ndiaye"), e-mail, or phone number written in any
   * way ("774163821", "77 416 38 21", "+221 77…"): digits are compared without spaces or prefix.
   */
  private async searchWhere(search?: string): Promise<Prisma.ParentWhereInput> {
    const text = String(search || '').trim();
    if (!text) return {};
    const digits = text.replace(/\D/g, '');
    if (digits.length >= 6 && /^[+\d\s().-]+$/.test(text)) {
      const local = digits.replace(/^(00)?221/, '');
      const rows = await this.prisma.$queryRaw<{ id: string }[]>`SELECT id FROM "Parent" WHERE regexp_replace(coalesce(phone, ''), '\\D', '', 'g') LIKE ${'%' + local + '%'} OR regexp_replace(coalesce("whatsappPhone", ''), '\\D', '', 'g') LIKE ${'%' + local + '%'}`;
      return { id: { in: rows.map(row => row.id) } };
    }
    const words = text.split(/\s+/).filter(Boolean).slice(0, 5);
    return { AND: words.map(word => ({ OR: [
      { firstName: { contains: word, mode: 'insensitive' as const } },
      { lastName: { contains: word, mode: 'insensitive' as const } },
      { phone: { contains: word } },
      { email: { contains: word, mode: 'insensitive' as const } },
    ] })) };
  }

  async findAll(search?: string) {
    const where = await this.searchWhere(search);

    return this.prisma.parent.findMany({
      where,
      include: {
        accounts: { select: { username: true, mustChangePassword: true }, take: 1 },
        students: { include: LIST_CHILD },
        guardianships: { select: { relation: true, student: { include: LIST_CHILD } } },
      },
      orderBy: { lastName: 'asc' },
    }).then(parents => parents.map(withAllChildren));
  }

  /**
   * How many parents the school has: the parent of each active pupil enrolled this year (one per pupil, the
   * second parent and guardians not counted), each counted once even with several children. A parent with
   * at least one boarder counts among the parents of boarders, the others among the parents of day pupils.
   */
  async stats() {
    const pupils = await this.prisma.student.findMany({
      where: { status: 'ACTIVE', enrollments: { some: { status: 'REGISTERED', academicYear: { isCurrent: true } } } },
      select: { parentId: true, isBoarder: true },
    });
    const families = new Map<string, { boarder: boolean; day: boolean }>();
    for (const pupil of pupils) {
      if (!pupil.parentId) continue;
      const family = families.get(pupil.parentId) || { boarder: false, day: false };
      if (pupil.isBoarder) family.boarder = true; else family.day = true;
      families.set(pupil.parentId, family);
    }
    const list = [...families.values()];
    return {
      pupils: pupils.length,
      boarders: pupils.filter(pupil => pupil.isBoarder).length,
      withoutParent: pupils.filter(pupil => !pupil.parentId).length,
      parents: list.length,
      boarderParents: list.filter(family => family.boarder).length,
      dayParents: list.filter(family => !family.boarder).length,
      mixedParents: list.filter(family => family.boarder && family.day).length,
    };
  }

  async findOne(id: string) {
    const parent = await this.prisma.parent.findUnique({
      where: { id },
      include: {
        students: { include: DETAIL_CHILD },
        guardianships: { select: { relation: true, student: { include: DETAIL_CHILD } } },
      },
    });

    if (!parent) {
      throw new NotFoundException(`Parent avec l'ID ${id} non trouvé`);
    }

    return withAllChildren(parent);
  }

  async create(data: {
    firstName: string;
    lastName: string;
    phone: string;
    email?: string;
    address?: string;
    profession?: string;
    relation?: string;
    whatsappPhone?: string;
    whatsappOptOut?: boolean;
  }) {
    return this.prisma.$transaction(tx => findOrCreateParent(tx, { ...data, ...this.whatsappFields(data) } as any));
  }

  private whatsappFields(data: any) {
    const result: { whatsappPhone?: string | null; whatsappOptOut?: boolean } = {};
    if (data.whatsappPhone !== undefined) {
      const value = String(data.whatsappPhone || '').trim();
      if (value && !whatsappNumber(value)) throw new BadRequestException('Numéro WhatsApp invalide : indiquez un mobile sénégalais (77…, 78…, 76…, 70…, 75…) ou un numéro international commençant par +.');
      result.whatsappPhone = value || null;
    }
    if (data.whatsappOptOut !== undefined) {
      if (typeof data.whatsappOptOut !== 'boolean') throw new BadRequestException('Préférence WhatsApp invalide.');
      result.whatsappOptOut = data.whatsappOptOut;
    }
    return result;
  }

  async update(id: string, data: any) {
    return this.prisma.parent.update({
      where: { id },
      data: { ...data, ...this.whatsappFields(data), ...(data.email !== undefined ? { email: normalizeEmail(data.email) } : {}) },
    });
  }

  async remove(id: string) {
    const documents = await this.prisma.parentDocument.findMany({ where: { parentId: id }, select: { storageKey: true } });
    const removed = await this.prisma.parent.delete({ where: { id } });
    await this.documents.removeStoredFiles(documents.map((document) => document.storageKey));
    return removed;
  }
}

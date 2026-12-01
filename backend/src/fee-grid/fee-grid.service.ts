import { BadRequestException, Injectable, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ActingUser, actorStamp } from '../audit/actor';
import { FEE_KINDS, FeeGridLine, OPTION_KEYS, PROGRAMS, schoolFees, setFeeGrid } from '../school/school-options';

@Injectable()
export class FeeGridService implements OnModuleInit {
  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() { await this.reload(); }

  async reload() {
    const rows = await this.prisma.feeGridItem.findMany({ orderBy: [{ program: 'asc' }, { sortOrder: 'asc' }] }).catch(() => []);
    setFeeGrid(rows as FeeGridLine[]);
    return rows;
  }

  async list() {
    const rows = await this.reload();
    return { programs: PROGRAMS, optionKeys: OPTION_KEYS, lines: rows };
  }

  private clean(program: string, input: any[], index: number) {
    const line = input[index] || {};
    const where = `Ligne ${index + 1}`;
    const kind = String(line.kind || '');
    if (!FEE_KINDS.includes(kind as any)) throw new BadRequestException(`${where} : type de frais invalide.`);
    const label = String(line.label || '').trim();
    if (!label || label.length > 80) throw new BadRequestException(`${where} : libellé obligatoire (80 caractères maximum).`);
    const amount = Number(line.amount);
    if (!Number.isInteger(amount) || amount < 0 || amount > 10_000_000) throw new BadRequestException(`${where} : montant invalide.`);
    const mode = String(line.mode || '');
    if (!['INCLUDED', 'OPTIONAL'].includes(mode)) throw new BadRequestException(`${where} : choisissez « Inclus » ou « Option ».`);
    const gender = line.gender ? String(line.gender) : null;
    if (gender && !['MALE', 'FEMALE'].includes(gender)) throw new BadRequestException(`${where} : public invalide.`);
    const optionKey = line.optionKey ? String(line.optionKey) : null;
    if (optionKey && !(OPTION_KEYS as readonly string[]).includes(optionKey)) throw new BadRequestException(`${where} : option inconnue.`);
    if (mode === 'OPTIONAL' && !optionKey) throw new BadRequestException(`${where} : une option doit être reliée à une case de l’inscription (transport, goûter, cantine…).`);
    if (optionKey && kind !== 'MONTHLY') throw new BadRequestException(`${where} : les options sont mensuelles uniquement.`);
    return { program, kind, label, amount, mode, gender, optionKey, sortOrder: index };
  }

  /** Replaces the whole price list of one programme; current-year classes are kept in step. */
  async save(program: string, input: { lines?: any[] }, actor: ActingUser) {
    const author = actorStamp(actor);
    if (!PROGRAMS.includes(program)) throw new BadRequestException('Programme inconnu.');
    const raw = Array.isArray(input?.lines) ? input.lines : null;
    if (!raw || raw.length > 60) throw new BadRequestException('Grille invalide (60 lignes maximum).');
    const lines = raw.map((_, index) => this.clean(program, raw, index));
    for (const kind of FEE_KINDS) if (!lines.some(line => line.kind === kind && line.mode === 'INCLUDED')) {
      throw new BadRequestException(`Ajoutez au moins une ligne « Inclus » pour ${kind === 'REGISTRATION' ? 'l’inscription' : kind === 'RENEWAL' ? 'la réinscription' : 'la mensualité'}.`);
    }
    const previous = await this.prisma.feeGridItem.findMany({ where: { program } });
    await this.prisma.$transaction([
      this.prisma.feeGridItem.deleteMany({ where: { program } }),
      this.prisma.feeGridItem.createMany({ data: lines }),
      this.prisma.businessAudit.create({ data: { action: 'FEE_GRID_SAVED', entityId: program, actorId: author.id, actorName: author.name, actorRole: author.role,
        details: JSON.stringify({ previous: previous.map(({ kind, label, amount, mode, gender, optionKey }) => ({ kind, label, amount, mode, gender, optionKey })), lines }) } }),
    ]);
    await this.reload();
    // Class amounts mirror the grid (base totals for a boy without options) for screens that show them.
    const classes = await this.prisma.classroom.findMany({ where: { program, academicYear: { isCurrent: true } } });
    for (const classroom of classes) {
      const base = { gender: 'MALE' };
      await this.prisma.classroom.update({ where: { id: classroom.id }, data: {
        registrationFee: schoolFees({ ...base, registrationKind: 'NEW' }, classroom).registrationFee,
        reenrollmentFee: schoolFees({ ...base, registrationKind: 'RENEWAL' }, classroom).registrationFee,
        monthlyTuition: schoolFees(base, classroom).monthlyTuition,
      } });
    }
    return this.list();
  }
}

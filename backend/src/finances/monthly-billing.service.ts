import { BadRequestException, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { FeaturesService } from '../features/features.service';
import { ActingUser, actorStamp } from '../audit/actor';
import { FinancesService } from './finances.service';

// Monthly tuition for every class of the current year: generated automatically at the end of each
// month for the following month (day configurable, 30 by default), or on demand by the administration.
// Each class goes through the same generation as the per-class button, so a pupil already billed,
// not enrolled yet or gone is skipped and nothing is ever billed twice.
export const DAY_KEY = 'tuitionAuto.day';
export const DUE_DAY_KEY = 'tuitionAuto.dueDay';
export const DEFAULT_DAY = 30;
export const DEFAULT_DUE_DAY = 1;
const CHECK_EVERY_MS = 60 * 60 * 1000;
const SYSTEM: ActingUser = { userId: 'system', username: 'system', firstName: 'Génération', lastName: 'automatique', roles: ['ADMIN'] } as any;

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const lastDayOf = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();
/** Month following the given date (Dakar is UTC all year). */
export const nextMonth = (now: Date) => { const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; };
/** Day of the current month the generation runs: the chosen day, or the last day of shorter months. */
export const runDayOf = (now: Date, day: number) => Math.min(day, lastDayOf(now.getUTCFullYear(), now.getUTCMonth() + 1));
export const dueDateOf = (billingMonth: string, dueDay: number) => {
  const [year, month] = billingMonth.split('-').map(Number);
  return `${billingMonth}-${String(Math.min(dueDay, lastDayOf(year, month))).padStart(2, '0')}`;
};
export const monthLabel = (billingMonth: string) => { const [y, m] = billingMonth.split('-').map(Number); return new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 1))); };

@Injectable()
export class MonthlyBillingService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('MensualitésAutomatiques');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly prisma: PrismaService, private readonly finances: FinancesService, private readonly features: FeaturesService) {}

  onApplicationBootstrap() {
    if (process.env.NODE_ENV === 'test' || process.env.DISABLE_SCHEDULER === 'true') return;
    const check = () => { void this.tick().catch(error => this.logger.error(`Vérification impossible : ${error?.message || error}`)); };
    setTimeout(check, 60 * 1000).unref();
    this.timer = setInterval(check, CHECK_EVERY_MS);
    this.timer.unref();
  }

  onApplicationShutdown() { if (this.timer) clearInterval(this.timer); }

  private async setting(key: string, fallback: number) {
    const row = await this.prisma.appSetting.findUnique({ where: { key } });
    const value = Number(row?.value);
    return Number.isInteger(value) ? value : fallback;
  }

  async settings(now = new Date()) {
    const [day, dueDay, runs] = await Promise.all([
      this.setting(DAY_KEY, DEFAULT_DAY), this.setting(DUE_DAY_KEY, DEFAULT_DUE_DAY),
      this.prisma.tuitionBillingRun.findMany({ orderBy: { createdAt: 'desc' }, take: 12 }),
    ]);
    // Next automatic run: first month (from this one) whose following month is in the school year and not billed yet.
    const year = await this.prisma.academicYear.findFirst({ where: { isCurrent: true } });
    let next: { date: string; billingMonth: string; label: string; dueDate: string } | null = null;
    for (let offset = 0; year && offset < 13 && !next; offset++) {
      const base = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));
      const billed = nextMonth(base);
      if (billed < year.startDate.toISOString().slice(0, 7) || billed > year.endDate.toISOString().slice(0, 7)) continue;
      if (runs.some(run => run.autoKey === `AUTO:${billed}`)) continue;
      const runDay = offset === 0 ? Math.max(runDayOf(base, day), now.getUTCDate()) : runDayOf(base, day);
      next = { date: new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), runDay)).toISOString().slice(0, 10), billingMonth: billed, label: monthLabel(billed), dueDate: dueDateOf(billed, dueDay) };
    }
    return {
      enabled: this.features.isEnabled('autoTuition'), day, dueDay, next, runs,
    };
  }

  async saveSettings(body: { day?: unknown; dueDay?: unknown }, actor: ActingUser) {
    const author = actorStamp(actor);
    const day = Number(body.day), dueDay = Number(body.dueDay);
    if (!Number.isInteger(day) || day < 20 || day > 31) throw new BadRequestException('Le jour de génération doit être compris entre le 20 et le 31.');
    if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 28) throw new BadRequestException('Le jour d’échéance doit être compris entre le 1er et le 28.');
    await this.prisma.$transaction([
      this.prisma.appSetting.upsert({ where: { key: DAY_KEY }, create: { key: DAY_KEY, value: String(day), updatedByName: author.name }, update: { value: String(day), updatedByName: author.name } }),
      this.prisma.appSetting.upsert({ where: { key: DUE_DAY_KEY }, create: { key: DUE_DAY_KEY, value: String(dueDay), updatedByName: author.name }, update: { value: String(dueDay), updatedByName: author.name } }),
      this.prisma.businessAudit.create({ data: { action: 'TUITION_AUTO_SETTINGS_SAVED', entityId: DAY_KEY, actorId: author.id, actorName: author.name, actorRole: author.role, details: JSON.stringify({ day, dueDay }) } }),
    ]);
    return this.settings();
  }

  /** Bills one month for every class of the current school year (preview: counts only, nothing written). */
  async generateAll(data: { billingMonth?: string; dueDate?: string; preview?: boolean }, actor: ActingUser, trigger: 'AUTO' | 'MANUAL' = 'MANUAL', autoKey?: string) {
    const author = actorStamp(actor);
    const billingMonth = String(data.billingMonth || '');
    if (!MONTH.test(billingMonth)) throw new BadRequestException('Le mois de facturation doit être au format AAAA-MM.');
    const dueDate = data.dueDate || dueDateOf(billingMonth, await this.setting(DUE_DAY_KEY, DEFAULT_DUE_DAY));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) throw new BadRequestException('Date d’échéance invalide.');
    const year = await this.prisma.academicYear.findFirst({ where: { isCurrent: true }, include: { classrooms: { orderBy: [{ level: 'asc' }, { name: 'asc' }], select: { id: true, name: true } } } });
    if (!year) throw new BadRequestException('Aucune année scolaire en cours.');
    const first = year.startDate.toISOString().slice(0, 7), last = year.endDate.toISOString().slice(0, 7);
    if (billingMonth < first || billingMonth > last) throw new BadRequestException(`${monthLabel(billingMonth)} est en dehors de l’année scolaire ${year.name}.`);
    if (!year.classrooms.length) throw new BadRequestException('Aucune classe pour l’année en cours.');

    const run = data.preview ? null : await this.prisma.tuitionBillingRun.create({ data: { billingMonth, trigger, autoKey, status: 'RUNNING', actorName: author.name, classCount: year.classrooms.length } });
    const summary = { billingMonth, label: monthLabel(billingMonth), dueDate, classCount: year.classrooms.length, createdCount: 0, toCreateCount: 0, skippedCount: 0, reasons: {} as Record<string, number>, classes: [] as any[] };
    try {
      for (const classroom of year.classrooms) {
        try {
          const result = await this.finances.generateTuitionInvoicesForClass({ classroomId: classroom.id, billingMonth, dueDate, academicYearId: year.id, preview: data.preview }, actor);
          const toCreate = result.rows.filter((row: any) => row.action === 'CREATE_PREVIEW').length;
          const amount = result.rows.filter((row: any) => ['CREATE_PREVIEW', 'CREATED'].includes(row.action)).reduce((sum: number, row: any) => sum + (row.amount || 0), 0);
          summary.createdCount += result.createdCount; summary.toCreateCount += toCreate; summary.skippedCount += result.skippedCount;
          for (const [reason, count] of Object.entries(result.reasons)) summary.reasons[reason] = (summary.reasons[reason] || 0) + count;
          summary.classes.push({ id: classroom.id, name: classroom.name, created: result.createdCount, toCreate, skipped: result.skippedCount, amount });
        } catch (error: any) {
          // One class in error does not stop the others; it is reported and can be generated again later.
          summary.classes.push({ id: classroom.id, name: classroom.name, created: 0, toCreate: 0, skipped: 0, amount: 0, error: error?.message || 'Erreur' });
        }
      }
      const failed = summary.classes.filter(row => row.error).length;
      if (run) await this.prisma.tuitionBillingRun.update({ where: { id: run.id }, data: {
        status: failed ? 'FAILED' : 'DONE', createdCount: summary.createdCount, skippedCount: summary.skippedCount, finishedAt: new Date(),
        details: { dueDate, reasons: summary.reasons, classes: summary.classes }, error: failed ? `${failed} classe(s) en erreur` : null,
      } });
      if (run) await this.prisma.businessAudit.create({ data: { action: trigger === 'AUTO' ? 'TUITION_AUTO_GENERATED' : 'TUITION_ALL_CLASSES_GENERATED', entityId: run.id, actorId: author.id, actorName: author.name, actorRole: author.role,
        details: JSON.stringify({ billingMonth, dueDate, createdCount: summary.createdCount, skippedCount: summary.skippedCount, failedClasses: failed }) } });
    } catch (error: any) {
      if (run) await this.prisma.tuitionBillingRun.update({ where: { id: run.id }, data: { status: 'FAILED', error: String(error?.message || error).slice(0, 500), finishedAt: new Date() } });
      throw error;
    }
    const message = data.preview
      ? `${summary.toCreateCount} mensualité(s) de ${summary.label} peuvent être créées dans ${summary.classCount} classe(s).`
      : `${summary.createdCount} mensualité(s) de ${summary.label} générées dans ${summary.classCount} classe(s).`;
    return { ...summary, runId: run?.id || null, message };
  }

  /** Hourly check: on the chosen day (or later in the month if the server was off), bill next month once. */
  async tick(now = new Date()) {
    if (this.running || !this.features.isEnabled('autoTuition')) return null;
    this.running = true;
    try {
      const day = await this.setting(DAY_KEY, DEFAULT_DAY);
      if (now.getUTCDate() < runDayOf(now, day)) return null;
      const billingMonth = nextMonth(now), autoKey = `AUTO:${billingMonth}`;
      if (await this.prisma.tuitionBillingRun.findUnique({ where: { autoKey } })) return null;
      const year = await this.prisma.academicYear.findFirst({ where: { isCurrent: true } });
      if (!year || billingMonth < year.startDate.toISOString().slice(0, 7) || billingMonth > year.endDate.toISOString().slice(0, 7)) return null; // holidays
      const result = await this.generateAll({ billingMonth }, SYSTEM, 'AUTO', autoKey).catch((error: any) => {
        if (error?.code === 'P2002') return null; // another check already started this month's run
        throw error;
      });
      if (result) this.logger.log(result.message);
      return result;
    } finally { this.running = false; }
  }
}

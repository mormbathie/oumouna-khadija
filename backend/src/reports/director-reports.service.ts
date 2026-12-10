import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, OnApplicationBootstrap, OnApplicationShutdown, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ActingUser, actorStamp } from '../audit/actor';
import { SchoolMailService } from '../finances/school-mail.service';
import { announce } from '../inbox/inbox-events';
import { buildDailyReport, buildMonthlyReport } from './director-report.data';
import { renderDirectorReport, reportSummary, reportTitle } from './director-report.pdf';
import { DEFAULT_SETTINGS, EMAIL, REPORT_ROLES, ReportSettings, SchoolCalendar, TIME, dueReports, localNow, parseSettings } from './report-schedule';

export const SETTINGS_KEY = 'directorReports.settings';
const CHECK_EVERY_MS = 60 * 1000;
const DAY = /^\d{4}-\d{2}-\d{2}$/, MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
type Kind = 'DAILY' | 'MONTHLY';
type Recipient = { name: string; email: string | null; userId?: string; keycloakId?: string | null; emailStatus?: string; error?: string };

/**
 * Director's reports: daily on school days and monthly on the last school day of the month, at the
 * chosen time (17:00 by default). Each one is kept, sent by e-mail with its PDF and announced in the
 * notifications of the accounts that receive it.
 */
@Injectable()
export class DirectorReportsService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('RapportsDirection');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly prisma: PrismaService, @Optional() private readonly mail?: SchoolMailService) {}

  onApplicationBootstrap() {
    if (process.env.NODE_ENV === 'test' || process.env.DISABLE_SCHEDULER === 'true') return;
    this.timer = setInterval(() => { void this.tick().catch(error => this.logger.error(`Vérification impossible : ${error?.message || error}`)); }, CHECK_EVERY_MS);
    this.timer.unref();
  }

  onApplicationShutdown() { if (this.timer) clearInterval(this.timer); }

  // ---- Settings ----------------------------------------------------------------------------------

  async settings(): Promise<ReportSettings> {
    const row = await this.prisma.appSetting.findUnique({ where: { key: SETTINGS_KEY } });
    return row ? parseSettings(row.value) : { ...DEFAULT_SETTINGS, roles: [...DEFAULT_SETTINGS.roles] };
  }

  async settingsView() {
    const [settings, mailConfigured] = await Promise.all([this.settings(), this.mailConfigured()]);
    return { settings, roles: REPORT_ROLES, recipients: (await this.recipients(settings)).map(({ name, email }) => ({ name, email })), mailConfigured, next: await this.nextSending(settings) };
  }

  async saveSettings(body: Partial<ReportSettings>, actor: ActingUser) {
    const author = actorStamp(actor);
    if (typeof body?.daily !== 'boolean' || typeof body?.monthly !== 'boolean') throw new BadRequestException('Indiquez si les rapports du jour et du mois sont envoyés.');
    if (typeof body.time !== 'string' || !TIME.test(body.time)) throw new BadRequestException('Heure d’envoi invalide (HH:MM).');
    if (!Array.isArray(body.roles) || body.roles.some(role => !REPORT_ROLES.includes(role as any))) throw new BadRequestException('Rôle destinataire invalide.');
    if (!Array.isArray(body.extraEmails) || body.extraEmails.length > 10) throw new BadRequestException('Dix adresses supplémentaires au plus.');
    const extraEmails = [...new Set(body.extraEmails.map(email => String(email).trim().toLowerCase()).filter(Boolean))];
    const invalid = extraEmails.find(email => !EMAIL.test(email) || email.length > 254);
    if (invalid) throw new BadRequestException(`Adresse e-mail invalide : ${invalid}`);
    const settings: ReportSettings = { daily: body.daily, monthly: body.monthly, time: body.time, roles: [...new Set(body.roles)], extraEmails };
    if (!settings.roles.length && !settings.extraEmails.length) throw new BadRequestException('Choisissez au moins un destinataire.');
    const value = JSON.stringify(settings);
    await this.prisma.$transaction([
      this.prisma.appSetting.upsert({ where: { key: SETTINGS_KEY }, create: { key: SETTINGS_KEY, value, updatedByName: author.name }, update: { value, updatedByName: author.name } }),
      this.prisma.businessAudit.create({ data: { action: 'DIRECTOR_REPORT_SETTINGS_SAVED', entityId: SETTINGS_KEY, actorId: author.id, actorName: author.name, actorRole: author.role, details: value } }),
    ]);
    return this.settingsView();
  }

  // ---- Reading -----------------------------------------------------------------------------------

  /** Who may open the reports: the administration, and the roles chosen as recipients. */
  async assertReader(actor: ActingUser) {
    const roles = (actor?.roles || []).map(role => String(role).toUpperCase());
    if (roles.includes('ADMIN') || roles.includes('DIRECTEUR')) return;
    const settings = await this.settings();
    if (!roles.some(role => settings.roles.includes(role))) throw new ForbiddenException('Les rapports de la direction ne vous sont pas destinés.');
  }

  async list(actor: ActingUser, query: { kind?: string; before?: string }) {
    await this.assertReader(actor);
    const before = query?.before ? new Date(query.before) : null;
    const rows = await this.prisma.directorReport.findMany({
      where: { ...(query?.kind === 'DAILY' || query?.kind === 'MONTHLY' ? { kind: query.kind } : {}), ...(before && Number.isFinite(before.getTime()) ? { createdAt: { lt: before } } : {}) },
      orderBy: { createdAt: 'desc' }, take: 40,
      select: { id: true, kind: true, periodKey: true, title: true, trigger: true, recipients: true, emailStatus: true, actorName: true, createdAt: true },
    });
    return { items: rows, more: rows.length === 40 };
  }

  async get(id: string, actor: ActingUser) {
    await this.assertReader(actor);
    const report = await this.prisma.directorReport.findUnique({ where: { id } });
    if (!report) throw new NotFoundException('Rapport introuvable.');
    return report;
  }

  async pdf(id: string, actor: ActingUser) {
    const report = await this.get(id, actor);
    return { buffer: await renderDirectorReport(report.kind, report.periodKey, report.data, report.createdAt), filename: this.filename(report.kind, report.periodKey) };
  }

  // ---- Producing ---------------------------------------------------------------------------------

  /** Manual report (or test): computed now and sent to the recipients. */
  async sendNow(body: { kind?: string; period?: string }, actor: ActingUser) {
    const author = actorStamp(actor);
    const kind = body?.kind === 'MONTHLY' ? 'MONTHLY' : body?.kind === 'DAILY' ? 'DAILY' : null;
    if (!kind) throw new BadRequestException('Type de rapport invalide.');
    const calendar = await this.calendarSettings();
    const today = localNow(new Date(), calendar.timeZone).date;
    const period = body.period || (kind === 'DAILY' ? today : today.slice(0, 7));
    if (kind === 'DAILY' && (!DAY.test(period) || Number.isNaN(Date.parse(`${period}T00:00:00Z`)))) throw new BadRequestException('Date invalide (AAAA-MM-JJ).');
    if (kind === 'MONTHLY' && !MONTH.test(period)) throw new BadRequestException('Mois invalide (AAAA-MM).');
    if ((kind === 'DAILY' ? period : `${period}-01`) > today) throw new BadRequestException('Impossible de faire le rapport d’une période future.');
    const report = await this.produce(kind, period, 'MANUAL', author.name);
    await this.prisma.businessAudit.create({ data: { action: 'DIRECTOR_REPORT_SENT', entityId: report.id, actorId: author.id, actorName: author.name, actorRole: author.role, details: JSON.stringify({ kind, period, emailStatus: report.emailStatus }) } });
    return report;
  }

  /** Every minute: the reports due now that were not produced yet. */
  async tick(now = new Date()) {
    if (this.running) return [];
    this.running = true;
    try {
      const settings = await this.settings();
      if (!settings.daily && !settings.monthly) return [];
      const { timeZone, calendar } = await this.calendar();
      if (!calendar) return [];
      const produced: { id: string }[] = [];
      for (const due of dueReports(localNow(now, timeZone), settings, calendar)) {
        const autoKey = `AUTO:${due.kind}:${due.periodKey}`;
        if (await this.prisma.directorReport.findUnique({ where: { autoKey }, select: { id: true } })) continue;
        try { produced.push(await this.produce(due.kind, due.periodKey, 'AUTO', 'Envoi automatique', autoKey)); }
        catch (error: any) {
          if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') continue; // produced meanwhile
          this.logger.error(`Rapport ${due.kind} ${due.periodKey} impossible : ${error?.message || error}`);
        }
      }
      return produced;
    } finally { this.running = false; }
  }

  private async produce(kind: Kind, periodKey: string, trigger: 'AUTO' | 'MANUAL', actorName: string, autoKey?: string) {
    const data = kind === 'DAILY' ? await buildDailyReport(this.prisma, periodKey) : await buildMonthlyReport(this.prisma, periodKey);
    const settings = await this.settings();
    const recipients = await this.recipients(settings);
    const title = reportTitle(kind, periodKey);
    // Saved first: the unique automatic key guarantees a single report (and a single sending) per period.
    const report = await this.prisma.directorReport.create({ data: { kind, periodKey, title, trigger, autoKey, data: data as any, actorName, emailStatus: 'PENDING',
      recipients: recipients.map(({ name, email }) => ({ name, email })) } });

    const summary = reportSummary(kind, periodKey, data);
    const withUser = recipients.filter(row => row.userId);
    if (withUser.length) announce({ sourceKey: `director-report:${report.id}`, category: 'rapports', staff: false, userIds: withUser.map(row => row.userId!),
      title, body: summary.split('\n').slice(0, 2).join(' '), link: `/reports?id=${report.id}` });

    const pdf = await renderDirectorReport(kind, periodKey, data, report.createdAt);
    const text = `Bonjour,\n\nVoici le ${title.charAt(0).toLowerCase()}${title.slice(1)}.\n\n${summary}\n\nLe rapport complet est en pièce jointe (PDF). Il reste consultable dans la plateforme, menu « Rapports ».\n\nInstitut Oumouna Khadija — envoi automatique, ne pas répondre.`;
    for (const recipient of recipients) {
      if (!recipient.email || !EMAIL.test(recipient.email)) { recipient.emailStatus = 'NO_EMAIL'; continue; }
      if (!this.mail) { recipient.emailStatus = 'FAILED'; recipient.error = 'Service e-mail indisponible.'; continue; }
      try { await this.mail.send(recipient.email, `Institut Oumouna Khadija — ${title}`, text, [{ filename: this.filename(kind, periodKey), content: pdf, contentType: 'application/pdf' }]); recipient.emailStatus = 'SENT'; }
      catch (error: any) { recipient.emailStatus = 'FAILED'; recipient.error = String(error?.message || 'Envoi impossible').slice(0, 200); }
    }
    const sent = recipients.filter(row => row.emailStatus === 'SENT').length, tried = recipients.filter(row => row.emailStatus !== 'NO_EMAIL').length;
    const emailStatus = !tried ? 'NONE' : sent === tried ? 'SENT' : sent ? 'PARTIAL' : 'FAILED';
    return this.prisma.directorReport.update({ where: { id: report.id }, data: { emailStatus, recipients: recipients.map(({ name, email, emailStatus: status, error }) => ({ name, email, emailStatus: status, ...(error ? { error } : {}) })) },
      select: { id: true, kind: true, periodKey: true, title: true, trigger: true, recipients: true, emailStatus: true, actorName: true, createdAt: true } });
  }

  // ---- Helpers -----------------------------------------------------------------------------------

  private filename(kind: string, periodKey: string) { return `rapport-${kind === 'MONTHLY' ? 'mensuel' : 'journalier'}-${periodKey}.pdf`; }

  private async recipients(settings: ReportSettings): Promise<Recipient[]> {
    const users = settings.roles.length ? await this.prisma.user.findMany({
      where: { OR: [{ roles: { hasSome: settings.roles } }, { role: { in: settings.roles as any } }] },
      select: { id: true, keycloakId: true, email: true, firstName: true, lastName: true }, orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
    }) : [];
    const list: Recipient[] = users.map(user => ({ name: `${user.firstName} ${user.lastName}`.trim(), userId: user.id, keycloakId: user.keycloakId,
      // Accounts without a real mailbox have a generated address (parents, phone sign-in): no e-mail for them.
      email: user.email && EMAIL.test(user.email) && !/\.(invalid|local)$/i.test(user.email) ? user.email.toLowerCase() : null }));
    const known = new Set(list.map(row => row.email).filter(Boolean));
    for (const email of settings.extraEmails) if (!known.has(email)) { list.push({ name: email, email }); known.add(email); }
    return list;
  }

  private async mailConfigured() {
    return this.mail ? this.mail.configured().catch(() => false) : false;
  }

  private async calendarSettings() {
    return this.prisma.schoolCalendarSettings.upsert({ where: { id: 1 }, update: {}, create: { id: 1 } });
  }

  private async calendar(): Promise<{ timeZone: string; calendar: SchoolCalendar | null }> {
    const [settings, year, holidays] = await Promise.all([
      this.calendarSettings(),
      this.prisma.academicYear.findFirst({ where: { isCurrent: true } }),
      this.prisma.schoolHoliday.findMany({ select: { date: true } }),
    ]);
    const restDays = settings.restDays.split(',').map(Number).filter(day => Number.isInteger(day) && day >= 0 && day <= 6);
    return { timeZone: settings.timeZone || 'Africa/Dakar', calendar: year ? { restDays, holidays: new Set(holidays.map(row => row.date.toISOString().slice(0, 10))),
      yearStart: year.startDate.toISOString().slice(0, 10), yearEnd: year.endDate.toISOString().slice(0, 10) } : null };
  }

  /** Next daily and monthly sending, for the settings screen. */
  private async nextSending(settings: ReportSettings) {
    const { timeZone, calendar } = await this.calendar();
    if (!calendar) return { daily: null, monthly: null };
    const now = localNow(new Date(), timeZone);
    let daily: string | null = null, monthly: string | null = null;
    for (let offset = 0; offset < 400 && (!daily || !monthly); offset++) {
      const day = new Date(Date.parse(`${now.date}T00:00:00Z`) + offset * 86400000).toISOString().slice(0, 10);
      if (offset === 0 && now.minutes >= Number(settings.time.slice(0, 2)) * 60 + Number(settings.time.slice(3))) {
        const sent = await this.prisma.directorReport.findMany({ where: { autoKey: { in: [`AUTO:DAILY:${day}`, `AUTO:MONTHLY:${day.slice(0, 7)}`] } }, select: { autoKey: true } });
        if (sent.length) continue;
      }
      const due = dueReports({ date: day, minutes: 24 * 60 }, settings, calendar);
      if (!daily && due.some(row => row.kind === 'DAILY')) daily = `${day} ${settings.time}`;
      if (!monthly && due.some(row => row.kind === 'MONTHLY' && row.periodKey === day.slice(0, 7))) monthly = `${day} ${settings.time}`;
    }
    return { daily: settings.daily ? daily : null, monthly: settings.monthly ? monthly : null };
  }
}

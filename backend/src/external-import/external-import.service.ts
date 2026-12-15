import { examLabel, examTypeFromText } from '../grades/grading';
import { BadRequestException, Injectable } from '@nestjs/common';
import { InvoiceStatus, InvoiceType, PaymentMethod } from '@prisma/client';
import * as ExcelJS from 'exceljs';
import { createHash, randomInt, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { PrismaService } from '../prisma/prisma.service';
import { ActingUser, actorStamp } from '../audit/actor';
import { StudentsService } from '../students/students.service';
import { FinancesService } from '../finances/finances.service';
import { UsersService } from '../users/users.service';
import { schoolFees } from '../school/school-options';
import { announce } from '../inbox/inbox-events';
import { FIELDS, ImportKind, suggestMapping } from './fields';
import { amountValue, dateValue, emailValue, genderValue, monthValue, paymentMethodValue, phoneValue, plain, termValue, text, yesNo } from './values';

export const MAX_ROWS = 3000;
const KINDS = Object.keys(FIELDS) as ImportKind[];
type Row = Record<string, string>;
type Options = { createInvoices?: boolean; renewal?: boolean };
export type Checked = { line: number; status: 'ok' | 'skip' | 'error'; messages: string[]; summary: string; data?: any };

const money = (value: number) => `${Math.round(value).toLocaleString('fr-FR').replace(/ | /g, ' ')} F`;
const nameKey = (first: unknown, last: unknown) => `${plain(first)}|${plain(last)}`;
/** "Awa Fatou Diop" → first names "Awa Fatou", name "Diop". */
function splitName(full: string) {
  const parts = text(full).split(' ').filter(Boolean);
  if (parts.length < 2) return { firstName: parts[0] || '', lastName: '' };
  return { firstName: parts.slice(0, -1).join(' '), lastName: parts[parts.length - 1] };
}
const ROLE_WORDS: [RegExp, string][] = [
  [/directeur|directrice|direction|principal/, 'DIRECTEUR'],
  [/comptable|caissier|caissiere|caisse|econome|intendant|tresorier ecole|gestionnaire/, 'COMPTABLE'],
  [/oustaz|ustaz|ousta|serigne|maitre coranique|coran/, 'OUSTAZ'],
  [/surveillant|internat|dortoir/, 'SURVEILLANT_INTERNAT'],
  [/controleur|presence|gardien|vigile|portier|securite/, 'CONTROLEUR_PRESENCE'],
  [/association|ape|president ape|tresoriere/, 'ASSOCIATION_PARENTS'],
  [/enseignant|enseignante|instituteur|institutrice|maitre|maitresse|professeur|prof|educateur|educatrice|monitrice|moniteur/, 'ENSEIGNANT'],
];

/**
 * Imports data kept elsewhere (another software, an Excel list, a notebook typed in a spreadsheet):
 * pupils and parents, payments already received, grades, staff. Every line is checked first; only valid
 * lines are imported, through the same rules as the screens (numbering, receipts, duplicates, journal).
 */
@Injectable()
export class ExternalImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly students: StudentsService,
    private readonly finances: FinancesService,
    private readonly users: UsersService,
  ) {}

  kinds() {
    return KINDS.map(kind => ({ kind, ...FIELDS[kind] }));
  }

  // ---- Reading the file ---------------------------------------------------------------------------

  async read(file: { originalname?: string; buffer?: Buffer; size?: number } | undefined) {
    if (!file?.buffer?.length) throw new BadRequestException('Choisissez un fichier Excel (.xlsx) ou CSV.');
    const name = String(file.originalname || '').toLowerCase();
    let table: string[][];
    if (name.endsWith('.csv') || name.endsWith('.txt')) table = this.csv(file.buffer.toString('utf8').replace(/^﻿/, ''));
    else if (name.endsWith('.xlsx')) table = await this.xlsx(file.buffer);
    else throw new BadRequestException('Format non reconnu : enregistrez le fichier en Excel (.xlsx) ou CSV. Les anciens fichiers .xls doivent être réenregistrés en .xlsx.');
    // The title row is the first one with at least two filled cells (lists often start with a school header).
    const start = table.findIndex(row => row.filter(cell => cell.trim()).length >= 2);
    if (start < 0) throw new BadRequestException('Le fichier ne contient aucun tableau.');
    const headers = table[start].map((cell, index) => cell.trim() || `Colonne ${index + 1}`);
    const rows = table.slice(start + 1).filter(row => row.some(cell => cell.trim())).map(row => headers.map((_, index) => (row[index] ?? '').trim()));
    if (!rows.length) throw new BadRequestException('Le tableau ne contient aucune ligne sous les titres.');
    if (rows.length > MAX_ROWS) throw new BadRequestException(`Le fichier contient ${rows.length} lignes : importez-le en plusieurs fois (${MAX_ROWS} au plus).`);
    return { headers, rows, firstLine: start + 2, suggestions: Object.fromEntries(KINDS.map(kind => [kind, suggestMapping(kind, headers)])) };
  }

  private async xlsx(buffer: Buffer) {
    const workbook = new ExcelJS.Workbook();
    try { await workbook.xlsx.load(buffer as any); }
    catch { throw new BadRequestException('Fichier Excel illisible. Réenregistrez-le en .xlsx et réessayez.'); }
    // The first sheet that holds data.
    const sheet = workbook.worksheets.find(ws => ws.actualRowCount > 1) || workbook.worksheets[0];
    if (!sheet) throw new BadRequestException('Le fichier Excel ne contient aucune feuille.');
    const table: string[][] = [];
    sheet.eachRow({ includeEmpty: true }, (row, number) => {
      if (number > MAX_ROWS + 50) return;
      const cells: string[] = [];
      for (let index = 1; index <= Math.min(sheet.columnCount, 80); index++) cells.push(this.cell(row.getCell(index).value));
      table[number - 1] = cells;
    });
    return Array.from(table, row => row || []);
  }

  private cell(value: ExcelJS.CellValue): string {
    if (value === null || value === undefined) return '';
    if (value instanceof Date) return value.toISOString().slice(0, 10);
    if (typeof value === 'object') {
      const object = value as any;
      if ('result' in object) return this.cell(object.result);
      if ('richText' in object) return object.richText.map((part: any) => part.text).join('');
      if ('text' in object) return String(object.text);
      if ('hyperlink' in object) return String(object.hyperlink).replace(/^mailto:/, '');
      return '';
    }
    return String(value);
  }

  /** CSV with ; or , separators and quoted values (as saved by Excel or Google Sheets). */
  private csv(content: string) {
    const firstLine = content.split(/\r?\n/, 1)[0] || '';
    const separator = (firstLine.match(/;/g) || []).length >= (firstLine.match(/,/g) || []).length ? ';' : ',';
    const rows: string[][] = [];
    let row: string[] = [], cell = '', quoted = false;
    for (let index = 0; index < content.length; index++) {
      const char = content[index];
      if (quoted) {
        if (char === '"' && content[index + 1] === '"') { cell += '"'; index++; }
        else if (char === '"') quoted = false;
        else cell += char;
      } else if (char === '"') quoted = true;
      else if (char === separator) { row.push(cell); cell = ''; }
      else if (char === '\n' || char === '\r') {
        if (char === '\r' && content[index + 1] === '\n') index++;
        row.push(cell); rows.push(row); row = []; cell = '';
        if (rows.length > MAX_ROWS + 50) break;
      } else cell += char;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }

  // ---- Checking and importing -----------------------------------------------------------------------

  private validate(kind: string, rows: unknown): { kind: ImportKind; rows: Row[] } {
    if (!KINDS.includes(kind as ImportKind)) throw new BadRequestException('Type d’import inconnu.');
    if (!Array.isArray(rows) || !rows.length) throw new BadRequestException('Aucune ligne à importer.');
    if (rows.length > MAX_ROWS) throw new BadRequestException(`${MAX_ROWS} lignes au plus par import.`);
    const keys = new Set(FIELDS[kind as ImportKind].fields.map(field => field.key));
    return { kind: kind as ImportKind, rows: rows.map(row => Object.fromEntries(Object.entries(row && typeof row === 'object' ? row : {}).filter(([key]) => keys.has(key)).map(([key, value]) => [key, text(value).slice(0, 500)]))) };
  }

  async check(kind: string, body: { rows?: unknown; firstLine?: number; options?: Options }) {
    const input = this.validate(kind, body?.rows);
    const firstLine = Number.isInteger(body?.firstLine) ? Number(body.firstLine) : 2;
    const checked = await this.checkRows(input.kind, input.rows, firstLine, body?.options || {});
    return { rows: checked.map(({ data: _data, ...row }) => row), counts: this.count(checked) };
  }

  async run(kind: string, body: { rows?: unknown; firstLine?: number; options?: Options }, actor: ActingUser) {
    const author = actorStamp(actor);
    const input = this.validate(kind, body?.rows);
    const firstLine = Number.isInteger(body?.firstLine) ? Number(body.firstLine) : 2;
    const options = body?.options || {};
    const checked = await this.checkRows(input.kind, input.rows, firstLine, options);
    const results: { line: number; status: 'done' | 'skip' | 'error'; message: string }[] = [];
    const extra: any[] = [];
    for (const row of checked) {
      if (row.status !== 'ok') { results.push({ line: row.line, status: row.status === 'skip' ? 'skip' : 'error', message: row.messages.join(' ') }); continue; }
      try {
        const message = await this.execute(input.kind, row, options, actor, extra);
        results.push({ line: row.line, status: 'done', message });
      } catch (error: any) {
        const reason = error?.response?.message || error?.message || 'Erreur inconnue';
        results.push({ line: row.line, status: 'error', message: Array.isArray(reason) ? reason.join(' ') : String(reason) });
      }
    }
    const done = results.filter(row => row.status === 'done').length;
    const failed = results.filter(row => row.status === 'error').length;
    const skipped = results.filter(row => row.status === 'skip').length;
    await this.prisma.businessAudit.create({ data: { action: 'EXTERNAL_IMPORT', entityId: input.kind, actorId: author.id, actorName: author.name, actorRole: author.role,
      details: JSON.stringify({ kind: input.kind, lines: input.rows.length, done, skipped, failed }) } });
    if (done) announce({ sourceKey: `import:${randomUUID()}`, category: input.kind === 'payments' ? 'finances' : input.kind === 'grades' ? 'notes' : input.kind === 'staff' ? 'securite' : 'eleves',
      audience: input.kind === 'staff' ? 'admin' : undefined, actorId: author.id, link: input.kind === 'payments' ? '/finances' : input.kind === 'grades' ? '/grades' : input.kind === 'staff' ? '/users' : '/students',
      title: `Import : ${FIELDS[input.kind].label.toLowerCase()}`, body: `${done} ligne(s) importée(s)${skipped ? `, ${skipped} déjà présente(s)` : ''}${failed ? `, ${failed} en erreur` : ''} — par ${author.name}.` });
    return { done, skipped, failed, results, extra };
  }

  private count(rows: Checked[]) {
    return { total: rows.length, ok: rows.filter(row => row.status === 'ok').length, skip: rows.filter(row => row.status === 'skip').length, error: rows.filter(row => row.status === 'error').length };
  }

  private checkRows(kind: ImportKind, rows: Row[], firstLine: number, options: Options): Promise<Checked[]> {
    if (kind === 'students') return this.checkStudents(rows, firstLine);
    if (kind === 'payments') return this.checkPayments(rows, firstLine);
    if (kind === 'grades') return this.checkGrades(rows, firstLine);
    return this.checkStaff(rows, firstLine, options);
  }

  private execute(kind: ImportKind, row: Checked, options: Options, actor: ActingUser, extra: any[]) {
    if (kind === 'students') return this.importStudent(row, options, actor);
    if (kind === 'payments') return this.importPayment(row, actor);
    if (kind === 'grades') return this.importGrade(row);
    return this.importStaff(row, actor, extra);
  }

  private async currentYear() {
    const year = await this.prisma.academicYear.findFirst({ where: { isCurrent: true } });
    if (!year) throw new BadRequestException('Aucune année scolaire en cours : créez-la avant d’importer.');
    return year;
  }

  private async classrooms(yearId: string) {
    const rows = await this.prisma.classroom.findMany({ where: { academicYearId: yearId }, select: { id: true, name: true, level: true, teacherId: true } });
    const byName = new Map<string, typeof rows[number]>();
    rows.forEach(row => { byName.set(plain(row.name), row); byName.set(plain(row.name).replace(/ /g, ''), row); });
    return { rows, find: (value: string) => byName.get(plain(value)) || byName.get(plain(value).replace(/ /g, '')) };
  }

  /** Finds pupils by app matricule, school matricule, or exact first and last names. */
  private async pupils() {
    const students = await this.prisma.student.findMany({ select: { id: true, matricule: true, schoolMatricule: true, firstName: true, lastName: true, dateOfBirth: true,
      enrollments: { where: { academicYear: { isCurrent: true }, status: 'REGISTERED' }, take: 1, select: { classroomId: true, academicYearId: true } } } });
    const byMatricule = new Map<string, typeof students[number]>();
    const byName = new Map<string, typeof students>();
    students.forEach(student => {
      byMatricule.set(plain(student.matricule), student);
      if (student.schoolMatricule) byMatricule.set(plain(student.schoolMatricule), student);
      for (const key of [nameKey(student.firstName, student.lastName), nameKey(student.lastName, student.firstName)]) byName.set(key, [...(byName.get(key) || []), student]);
    });
    const find = (row: Row): { student?: typeof students[number]; error?: string } => {
      if (row.matricule) {
        const found = byMatricule.get(plain(row.matricule));
        if (found) return { student: found };
        if (!row.studentName && !row.firstName) return { error: `Matricule « ${row.matricule} » inconnu.` };
      }
      const names = row.studentName ? splitName(row.studentName) : { firstName: row.firstName || '', lastName: row.lastName || '' };
      if (!names.firstName || !names.lastName) return { error: 'Élève non indiqué (matricule, ou prénom et nom).' };
      let matches = byName.get(nameKey(names.firstName, names.lastName)) || [];
      // "Diop Awa Fatou" written name first.
      if (!matches.length && row.studentName) { const parts = text(row.studentName).split(' '); matches = byName.get(nameKey(parts.slice(1).join(' '), parts[0])) || []; }
      if (!matches.length) return { error: `Élève « ${names.firstName} ${names.lastName} » introuvable.` };
      if (matches.length > 1) return { error: `Plusieurs élèves s’appellent « ${names.firstName} ${names.lastName} » : indiquez le matricule.` };
      return { student: matches[0] };
    };
    return { find, students };
  }

  // ---- Pupils and parents ---------------------------------------------------------------------------

  private async checkStudents(rows: Row[], firstLine: number): Promise<Checked[]> {
    const year = await this.currentYear();
    const classes = await this.classrooms(year.id);
    const existing = await this.prisma.student.findMany({ select: { schoolMatricule: true, firstName: true, lastName: true, dateOfBirth: true } });
    const known = new Set(existing.map(row => `${nameKey(row.firstName, row.lastName)}|${row.dateOfBirth.toISOString().slice(0, 10)}`));
    const knownMatricules = new Set(existing.filter(row => row.schoolMatricule).map(row => plain(row.schoolMatricule)));
    const seen = new Map<string, number>();
    return rows.map((row, index) => {
      const line = firstLine + index, messages: string[] = [];
      const names = row.firstName || row.lastName ? { firstName: row.firstName || '', lastName: row.lastName || '' } : splitName(row.fullName || '');
      if (!names.firstName || !names.lastName) messages.push('Prénom et nom de l’élève obligatoires.');
      const gender = genderValue(row.gender);
      if (!gender) messages.push(row.gender ? `Sexe « ${row.gender} » non reconnu (M ou F).` : 'Sexe manquant.');
      const dateOfBirth = dateValue(row.dateOfBirth);
      if (!dateOfBirth) messages.push(row.dateOfBirth ? `Date de naissance « ${row.dateOfBirth} » non reconnue (ex. 05/03/2018).` : 'Date de naissance manquante.');
      else if (dateOfBirth > new Date().toISOString().slice(0, 10)) messages.push('Date de naissance dans le futur.');
      const classroom = row.classroom ? classes.find(row.classroom) : null;
      if (row.classroom && !classroom) messages.push(`Classe « ${row.classroom} » inconnue cette année (classes : ${classes.rows.map(item => item.name).join(', ') || 'aucune'}).`);
      const entry = row.schoolEntryDate ? dateValue(row.schoolEntryDate) : null;
      if (row.schoolEntryDate && !entry) messages.push(`Date d’entrée « ${row.schoolEntryDate} » non reconnue.`);
      const boarder = row.isBoarder ? yesNo(row.isBoarder) : false;
      if (boarder === null) messages.push(`Interne « ${row.isBoarder} » : indiquez oui ou non.`);
      const parentNames = row.parentFirstName || row.parentLastName ? { firstName: row.parentFirstName || '', lastName: row.parentLastName || names.lastName } : splitName(row.parentName || '');
      if (!parentNames.lastName) parentNames.lastName = names.lastName;
      const phone = phoneValue(row.parentPhone);
      if (!parentNames.firstName) messages.push('Prénom du parent manquant.');
      if (!phone) messages.push(row.parentPhone ? `Téléphone du parent « ${row.parentPhone} » invalide.` : 'Téléphone du parent manquant.');
      const email = row.parentEmail ? emailValue(row.parentEmail) : null;
      if (row.parentEmail && !email) messages.push(`E-mail du parent « ${row.parentEmail} » invalide.`);
      const second = row.parent2Name || row.parent2Phone ? { ...splitName(row.parent2Name || ''), phone: phoneValue(row.parent2Phone) } : null;
      if (second && (!second.firstName || !second.phone)) messages.push('2e parent : prénom et téléphone valides obligatoires (ou laissez vide).');
      const summary = `${names.firstName} ${names.lastName}`.trim() + (classroom ? ` — ${classroom.name}` : '') + (parentNames.firstName ? ` · parent ${parentNames.firstName} ${parentNames.lastName}` : '');
      if (messages.length) return { line, status: 'error' as const, messages, summary };
      const key = `${nameKey(names.firstName, names.lastName)}|${dateOfBirth}`;
      if (known.has(key) || (row.schoolMatricule && knownMatricules.has(plain(row.schoolMatricule)))) return { line, status: 'skip' as const, messages: ['Élève déjà présent : ignoré.'], summary };
      if (seen.has(key)) return { line, status: 'error' as const, messages: [`Même élève que la ligne ${seen.get(key)}.`], summary };
      seen.set(key, line);
      const relation = text(row.parentRelation) || 'Parent';
      return { line, status: 'ok' as const, messages: classroom ? [] : ['Sans classe : l’élève sera inscrit sans classe (à compléter).'], summary, data: {
        firstName: names.firstName, lastName: names.lastName, gender, dateOfBirth, placeOfBirth: row.placeOfBirth || undefined,
        classroomId: classroom?.id, academicYearId: classroom ? year.id : undefined, schoolMatricule: row.schoolMatricule || undefined, schoolEntryDate: entry || undefined,
        isBoarder: boarder === true, quranCircle: row.quranCircle || undefined, address: row.address || undefined,
        parentData: { firstName: parentNames.firstName, lastName: parentNames.lastName, phone: phone!, email: email || undefined, relation, profession: row.parentProfession || undefined },
        guardians: second ? [{ relation: text(row.parent2Relation) || 'Parent', data: { firstName: second.firstName, lastName: second.lastName || names.lastName, phone: second.phone!, relation: text(row.parent2Relation) || 'Parent' } }] : undefined,
      } };
    });
  }

  private async importStudent(row: Checked, options: Options, actor: ActingUser) {
    const created: any = await this.students.create({ ...row.data, generateInvoice: options.createInvoices === true, registrationKind: options.renewal ? 'RENEWAL' : 'NEW', source: 'IMPORT' }, actor);
    return `Inscrit : ${created?.matricule || ''}`.trim();
  }

  // ---- Payments ---------------------------------------------------------------------------------------

  private async checkPayments(rows: Row[], firstLine: number): Promise<Checked[]> {
    const pupils = await this.pupils();
    const year = await this.currentYear();
    const studentIds = [...new Set(pupils.students.map(row => row.id))];
    const invoices = await this.prisma.invoice.findMany({ where: { studentId: { in: studentIds }, cancelledAt: null }, select: { id: true, studentId: true, academicYearId: true, type: true, billingMonth: true, balance: true, amount: true, title: true, createdAt: true } });
    const balances = new Map(invoices.map(invoice => [invoice.id, invoice.balance]));
    const occurrences = new Map<string, number>();
    const planned = new Map<string, number>(); // month invoices to create: key -> remaining
    const enrollments = new Map((await this.prisma.enrollment.findMany({ where: { academicYearId: year.id, status: 'REGISTERED' }, include: { classroom: true, student: true } })).map(row => [row.studentId, row]));
    const today = new Date().toISOString().slice(0, 10);
    const result: Checked[] = [];
    for (const [index, row] of rows.entries()) {
      const line = firstLine + index, messages: string[] = [];
      const { student, error } = pupils.find(row);
      if (error) messages.push(error);
      const amount = amountValue(row.amount);
      if (!amount) messages.push(row.amount ? `Montant « ${row.amount} » invalide.` : 'Montant manquant.');
      const paymentDate = dateValue(row.paymentDate);
      if (!paymentDate) messages.push(row.paymentDate ? `Date « ${row.paymentDate} » non reconnue.` : 'Date du paiement manquante.');
      else if (paymentDate > today) messages.push('Date du paiement dans le futur.');
      const method = paymentMethodValue(row.method);
      if (!method) messages.push(`Mode de paiement « ${row.method} » non reconnu (espèces, Wave, Orange Money, virement, chèque).`);
      const nature = plain(row.kind);
      const month = row.month ? monthValue(row.month, year) : null;
      if (row.month && !month) messages.push(`Mois « ${row.month} » non reconnu (ex. octobre 2026).`);
      const kind: 'REGISTRATION' | 'TUITION' | 'OLDEST' = /inscri/.test(nature) ? 'REGISTRATION' : (month || /mensual|scolarit|mois/.test(nature)) ? 'TUITION' : 'OLDEST';
      if (kind === 'TUITION' && !month) messages.push('Mensualité sans mois : indiquez le mois payé.');
      const who = student ? `${student.firstName} ${student.lastName}` : (row.studentName || `${row.firstName || ''} ${row.lastName || ''}`.trim());
      const summary = `${who} — ${amount ? money(amount) : '?'}${kind === 'TUITION' && month ? ` · mensualité ${month}` : kind === 'REGISTRATION' ? ' · inscription' : ' · plus anciennes factures'}${paymentDate ? ` · ${paymentDate.split('-').reverse().join('/')}` : ''}`;
      if (messages.length || !student || !amount || !paymentDate || !method) { result.push({ line, status: 'error', messages, summary }); continue; }
      // The same payment imported again is recognised (re-running a file never pays twice).
      const base = createHash('sha256').update([student.id, amount, paymentDate, kind, month || '', plain(row.reference)].join('|')).digest('hex').slice(0, 36);
      const occurrence = (occurrences.get(base) || 0) + 1; occurrences.set(base, occurrence);
      const key = `imp-${base}-${occurrence}`;
      if (await this.prisma.payment.findFirst({ where: { clientRequestId: { startsWith: `${key}-` }, cancelledAt: null }, select: { id: true } })) { result.push({ line, status: 'skip', messages: ['Paiement déjà importé : ignoré.'], summary }); continue; }
      const own = invoices.filter(invoice => invoice.studentId === student.id);
      const parts: { invoiceId?: string; createMonth?: string; amount: number; label: string }[] = [];
      if (kind === 'REGISTRATION') {
        const invoice = own.filter(row => row.type === InvoiceType.REGISTRATION && (balances.get(row.id) || 0) > 0).sort((a, b) => (a.academicYearId === year.id ? -1 : 1) - (b.academicYearId === year.id ? -1 : 1))[0];
        if (!invoice) messages.push('Aucune facture d’inscription à payer pour cet élève.');
        else if (amount > balances.get(invoice.id)!) messages.push(`Le montant dépasse le reste à payer de l’inscription (${money(balances.get(invoice.id)!)}).`);
        else parts.push({ invoiceId: invoice.id, amount, label: invoice.title });
      } else if (kind === 'TUITION') {
        const invoice = own.find(row => row.type === InvoiceType.TUITION && row.billingMonth === month);
        if (invoice) {
          if (amount > balances.get(invoice.id)!) messages.push(balances.get(invoice.id)! <= 0 ? `La mensualité ${month} est déjà entièrement payée.` : `Le montant dépasse le reste à payer de la mensualité ${month} (${money(balances.get(invoice.id)!)}).`);
          else parts.push({ invoiceId: invoice.id, amount, label: invoice.title });
        } else {
          const enrollment = enrollments.get(student.id);
          const first = year.startDate.toISOString().slice(0, 7), last = year.endDate.toISOString().slice(0, 7);
          if (!enrollment) messages.push('Élève non inscrit cette année : impossible de créer la mensualité.');
          else if (month! < first || month! > last) messages.push(`Le mois ${month} n’est pas dans l’année ${year.name}.`);
          else {
            const plannedKey = `${student.id}|${month}`;
            const fee = planned.get(plannedKey) ?? schoolFees({ ...enrollment.student, registrationKind: enrollment.registrationKind === 'RENEWAL' ? 'RENEWAL' : 'NEW' } as any, enrollment.classroom).monthlyTuition;
            if (fee <= 0) messages.push('Aucune mensualité prévue pour cet élève.');
            else if (amount > fee) messages.push(`Le montant dépasse la mensualité (${money(fee)}).`);
            else { planned.set(plannedKey, fee - amount); parts.push({ createMonth: month!, amount, label: `mensualité ${month} (créée)` }); }
          }
        }
      } else {
        let left = amount;
        for (const invoice of own.filter(row => (balances.get(row.id) || 0) > 0).sort((a, b) => String(a.billingMonth || '0000').localeCompare(String(b.billingMonth || '0000')) || a.createdAt.getTime() - b.createdAt.getTime())) {
          if (!left) break;
          const part = Math.min(left, balances.get(invoice.id)!);
          parts.push({ invoiceId: invoice.id, amount: part, label: invoice.title }); left -= part;
        }
        if (left > 0) messages.push(`Le montant dépasse ce que l’élève doit (${money(amount - left)}). Indiquez le mois ou la nature.`);
      }
      if (messages.length) { result.push({ line, status: 'error', messages, summary }); continue; }
      parts.forEach(part => { if (part.invoiceId) balances.set(part.invoiceId, balances.get(part.invoiceId)! - part.amount); });
      result.push({ line, status: 'ok', messages: [parts.map(part => `${money(part.amount)} → ${part.label}`).join(' ; ')], summary,
        data: { studentId: student.id, yearId: year.id, parts, paymentDate, method, reference: row.reference || undefined, key } });
    }
    return result;
  }

  private async importPayment(row: Checked, actor: ActingUser) {
    const author = actorStamp(actor);
    const { studentId, yearId, parts, paymentDate, method, reference, key } = row.data;
    const receipts: string[] = [];
    for (const [index, part] of (parts as any[]).entries()) {
      let invoiceId = part.invoiceId;
      if (!invoiceId) {
        const periodKey = `TUITION:${studentId}:${yearId}:${part.createMonth}`;
        const existing = await this.prisma.invoice.findUnique({ where: { tuitionPeriodKey: periodKey }, select: { id: true } });
        if (existing) invoiceId = existing.id;
        else {
          const enrollment = await this.prisma.enrollment.findFirst({ where: { studentId, academicYearId: yearId, status: 'REGISTERED' }, include: { classroom: true, student: true } });
          if (!enrollment) throw new BadRequestException('Élève non inscrit cette année.');
          const amount = schoolFees({ ...enrollment.student, registrationKind: enrollment.registrationKind === 'RENEWAL' ? 'RENEWAL' : 'NEW' } as any, enrollment.classroom).monthlyTuition;
          const label = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${part.createMonth}-01T00:00:00Z`));
          const invoice = await this.prisma.invoice.create({ data: {
            invoiceNumber: `FAC-${new Date().getFullYear()}-${randomUUID().toUpperCase()}`, studentId, academicYearId: yearId,
            title: `Scolarité ${label} - ${enrollment.classroom.name}`, type: InvoiceType.TUITION, billingMonth: part.createMonth, tuitionPeriodKey: periodKey,
            amount, paidAmount: 0, balance: amount, dueDate: new Date(`${part.createMonth}-05T12:00:00Z`), status: InvoiceStatus.UNPAID,
            createdById: author.id, createdByName: author.name, createdByRole: author.role,
          } });
          invoiceId = invoice.id;
        }
      }
      const result: any = await this.finances.recordPayment({ invoiceId, amount: part.amount, paymentMethod: method as PaymentMethod, reference,
        notes: `Import de données${reference ? ` (réf. ${reference})` : ''}`, paymentDate: `${paymentDate}T12:00:00Z`, clientRequestId: `${key}-${index + 1}`, sendReceipt: false }, actor);
      receipts.push(result?.createdPayment?.paymentNumber || '');
    }
    return `Reçu ${receipts.filter(Boolean).join(', ')}`;
  }

  // ---- Grades -----------------------------------------------------------------------------------------

  private async checkGrades(rows: Row[], firstLine: number): Promise<Checked[]> {
    const pupils = await this.pupils();
    const subjects = await this.prisma.subject.findMany({ select: { id: true, name: true, code: true, coefficient: true, maxScore: true } });
    const subjectOf = (value: string) => subjects.find(subject => plain(subject.name) === plain(value) || plain(subject.code) === plain(value));
    const today = new Date().toISOString().slice(0, 10);
    const result: Checked[] = [];
    for (const [index, row] of rows.entries()) {
      const line = firstLine + index, messages: string[] = [];
      const { student, error } = pupils.find(row);
      if (error) messages.push(error);
      const enrollment = student?.enrollments[0];
      if (student && !enrollment) messages.push('Élève sans classe cette année.');
      const subject = row.subject ? subjectOf(row.subject) : undefined;
      if (!subject) messages.push(row.subject ? `Matière « ${row.subject} » inconnue (matières : ${subjects.map(item => item.name).join(', ') || 'aucune'}).` : 'Matière manquante.');
      const maxScore = row.maxScore ? Number(String(row.maxScore).replace(',', '.')) : subject?.maxScore ?? 20; // barème de la matière par défaut
      if (!Number.isFinite(maxScore) || maxScore <= 0 || maxScore > 1000) messages.push(`Barème « ${row.maxScore} » invalide.`);
      const score = Number(String(row.score || '').replace(',', '.').replace(/\s/g, ''));
      if (!row.score || !Number.isFinite(score)) messages.push(row.score ? `Note « ${row.score} » invalide.` : 'Note manquante.');
      else if (score < 0 || score > maxScore) messages.push(subject && !row.maxScore ? `Note ${score} hors du barème : ${subject.name} est notée sur ${maxScore}` : `Note ${score} hors du barème (0 à ${maxScore}).`);
      const term = termValue(row.term);
      if (!term) messages.push(row.term ? `Trimestre « ${row.term} » non reconnu (1, 2 ou 3).` : 'Trimestre manquant.');
      // « Devoir 2 », « compo 1 », « interro », « exercice 3 »… (sans numéro : 1) ; vide : Devoir 1.
      const examType = row.examType ? examTypeFromText(row.examType) : 'DEVOIR_1';
      if (!examType) messages.push(`Type d’évaluation « ${row.examType} » non reconnu (exercice, devoir, composition ou interrogation, suivi d’un numéro de 1 à 12).`);
      const date = row.date ? dateValue(row.date) : today;
      if (!date) messages.push(`Date « ${row.date} » non reconnue.`);
      const summary = `${student ? `${student.firstName} ${student.lastName}` : row.studentName || `${row.firstName || ''} ${row.lastName || ''}`.trim()} — ${subject?.name || row.subject || '?'} : ${row.score || '?'}/${maxScore} · ${term ? `T${term.slice(-1)}` : '?'}`;
      if (messages.length || !student || !enrollment || !subject || !term || !date || !examType) { result.push({ line, status: 'error', messages, summary }); continue; }
      // One evaluation = one grade: the same evaluation already entered is replaced (or skipped if unchanged).
      const existing = await this.prisma.grade.findFirst({ where: { studentId: student.id, subjectId: subject.id, classroomId: enrollment.classroomId, term, examType, academicYearId: enrollment.academicYearId }, select: { id: true, score: true, maxScore: true } });
      if (existing && existing.score === score && existing.maxScore === maxScore) { result.push({ line, status: 'skip', messages: ['Note déjà présente : ignorée.'], summary }); continue; }
      result.push({ line, status: 'ok', messages: existing ? [`Remplace la note ${existing.score}/${existing.maxScore} déjà saisie (${examLabel(examType)}).`] : [], summary, data: { studentId: student.id, subjectId: subject.id, classroomId: enrollment.classroomId, academicYearId: enrollment.academicYearId, term, score, maxScore, coefficient: subject.coefficient, examType, date: new Date(`${date}T12:00:00Z`), remarks: row.remarks || null } });
    }
    return result;
  }

  private async importGrade(row: Checked) {
    const { studentId, subjectId, classroomId, academicYearId, term, examType } = row.data;
    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.grade.findMany({ where: { studentId, subjectId, classroomId, academicYearId, term, examType }, orderBy: { createdAt: 'asc' }, select: { id: true } });
      if (!existing.length) return tx.grade.create({ data: row.data });
      if (existing.length > 1) await tx.grade.deleteMany({ where: { id: { in: existing.slice(1).map(item => item.id) } } });
      return tx.grade.update({ where: { id: existing[0].id }, data: row.data });
    });
    return 'Note enregistrée';
  }

  // ---- Staff ------------------------------------------------------------------------------------------

  private async checkStaff(rows: Row[], firstLine: number, _options: Options): Promise<Checked[]> {
    const year = await this.currentYear();
    const classes = await this.classrooms(year.id);
    const accounts = await this.prisma.user.findMany({ select: { email: true, username: true, phone: true, firstName: true, lastName: true } });
    const digits = (value?: string | null) => String(value || '').replace(/\D/g, '').slice(-9);
    const seen = new Set<string>();
    return rows.map((row, index) => {
      const line = firstLine + index, messages: string[] = [];
      const names = row.firstName || row.lastName ? { firstName: row.firstName || '', lastName: row.lastName || '' } : splitName(row.fullName || '');
      if (!names.firstName || !names.lastName) messages.push('Prénom et nom obligatoires.');
      const words = plain(row.role);
      let roles = [...new Set(ROLE_WORDS.filter(([pattern]) => pattern.test(words)).map(([, role]) => role))];
      // "Maître coranique" is an oustaz, not a class teacher.
      if (roles.includes('OUSTAZ') && /coran/.test(words) && !/enseignant|instituteur|professeur/.test(words)) roles = roles.filter(role => role !== 'ENSEIGNANT');
      if (/admin/.test(words)) messages.push('Le rôle administrateur ne se donne pas par import : créez ce compte dans Utilisateurs.');
      if (!roles.length) messages.push(row.role ? `Fonction « ${row.role} » non reconnue (enseignant, comptable, directeur, surveillant, oustaz, contrôleur…).` : 'Fonction manquante.');
      const phone = row.phone ? phoneValue(row.phone) : null;
      if (row.phone && !phone) messages.push(`Téléphone « ${row.phone} » invalide.`);
      const email = row.email ? emailValue(row.email) : null;
      if (row.email && !email) messages.push(`E-mail « ${row.email} » invalide.`);
      if (!phone && !email) messages.push('Téléphone ou e-mail obligatoire (pour se connecter).');
      const classroom = row.classroom ? classes.find(row.classroom) : null;
      if (row.classroom && !classroom) messages.push(`Classe « ${row.classroom} » inconnue cette année.`);
      const summary = `${names.firstName} ${names.lastName}`.trim() + (roles.length ? ` — ${roles.map(role => role.toLowerCase().replace('_', ' ')).join(', ')}` : '') + (classroom ? ` · ${classroom.name}` : '');
      if (messages.length) return { line, status: 'error' as const, messages, summary };
      const exists = accounts.some(account => (email && account.email?.toLowerCase() === email) || (phone && (digits(account.phone) === digits(phone) || digits(account.username) === digits(phone)))
        || (nameKey(account.firstName, account.lastName) === nameKey(names.firstName, names.lastName) && !email && !phone));
      if (exists) return { line, status: 'skip' as const, messages: ['Compte déjà existant (même e-mail ou téléphone) : ignoré.'], summary };
      const key = email || digits(phone);
      if (seen.has(key)) return { line, status: 'error' as const, messages: ['Même e-mail ou téléphone qu’une ligne précédente.'], summary };
      seen.add(key);
      const notes = classroom?.teacherId ? [`La classe ${classroom.name} a déjà un titulaire : il sera remplacé.`] : [];
      return { line, status: 'ok' as const, messages: notes, summary, data: { ...names, roles, phone, email, classroomId: classroom?.id && roles.includes('ENSEIGNANT') ? classroom.id : undefined } };
    });
  }

  private async importStaff(row: Checked, actor: ActingUser, extra: any[]) {
    const { firstName, lastName, roles, phone, email, classroomId } = row.data;
    const base = `${plain(firstName).split(' ')[0]}.${plain(lastName).replace(/ /g, '')}`.replace(/[^a-z0-9.]/g, '') || 'personnel';
    let username = base, suffix = 1;
    while (await this.prisma.user.findFirst({ where: { username }, select: { id: true } })) username = `${base}${++suffix}`;
    const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
    const password = Array.from({ length: 10 }, () => alphabet[randomInt(alphabet.length)]).join('');
    const created: any = await this.users.create({ username, email: email || `${username}@personnel.invalid`, firstName, lastName, roles, phone: phone || undefined, password, invite: false });
    if (classroomId) {
      const local = await this.prisma.user.findUnique({ where: { keycloakId: created.id }, select: { id: true } });
      if (local) await this.prisma.classroom.update({ where: { id: classroomId }, data: { teacherId: local.id } });
    }
    extra.push({ name: `${firstName} ${lastName}`, username, phone, password });
    void actor;
    return `Compte ${username} créé`;
  }
}

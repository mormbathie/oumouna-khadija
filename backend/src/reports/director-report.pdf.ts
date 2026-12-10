import PDFDocument = require('pdfkit');
import type { DailyReportData, MonthlyReportData } from './director-report.data';

const GREEN = '#59612f', INK = '#202617', MUTED = '#666666', LINE = '#d6d3c8', RED = '#9f1239';
export const money = (value: number) => `${Math.round(value || 0).toLocaleString('fr-FR').replace(/[  ]/g, ' ')} F`;
const longDay = (day: string) => new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));
export const monthName = (month: string) => new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));

export function reportTitle(kind: string, periodKey: string) {
  return kind === 'MONTHLY' ? `Rapport du mois — ${monthName(periodKey)}` : `Rapport du jour — ${longDay(periodKey)}`;
}

type Doc = PDFKit.PDFDocument;
type Column = { label: string; width: number; align?: 'left' | 'right' | 'center' };

class Writer {
  constructor(private readonly doc: Doc) {}
  private get width() { return this.doc.page.width - this.doc.page.margins.left - this.doc.page.margins.right; }
  private get left() { return this.doc.page.margins.left; }
  private room(height: number) { if (this.doc.y + height > this.doc.page.height - this.doc.page.margins.bottom) this.doc.addPage(); }

  section(title: string) {
    this.room(60);
    this.doc.moveDown(0.8).fillColor(GREEN).font('Helvetica-Bold').fontSize(12).text(title.toUpperCase(), this.left, this.doc.y, { width: this.width });
    const y = this.doc.y + 2;
    this.doc.moveTo(this.left, y).lineTo(this.left + this.width, y).lineWidth(0.8).strokeColor(GREEN).stroke();
    this.doc.moveDown(0.4).font('Helvetica').fontSize(10).fillColor(INK);
  }

  /** Label on the left, value on the right. */
  row(label: string, value: string, options: { bold?: boolean; color?: string } = {}) {
    this.room(16);
    const y = this.doc.y;
    this.doc.font(options.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(10).fillColor(INK).text(label, this.left, y, { width: this.width * 0.62 });
    const after = this.doc.y;
    this.doc.fillColor(options.color || INK).text(value, this.left + this.width * 0.62, y, { width: this.width * 0.38, align: 'right' });
    this.doc.y = Math.max(after, this.doc.y) + 2;
    this.doc.font('Helvetica').fillColor(INK);
  }

  note(text: string, color = MUTED) {
    this.room(16);
    this.doc.font('Helvetica-Oblique').fontSize(9).fillColor(color).text(text, this.left, this.doc.y, { width: this.width });
    this.doc.moveDown(0.2).font('Helvetica').fontSize(10).fillColor(INK);
  }

  subtitle(text: string) {
    this.room(30);
    this.doc.moveDown(0.3).font('Helvetica-Bold').fontSize(10).fillColor(INK).text(text, this.left, this.doc.y, { width: this.width });
    this.doc.moveDown(0.2).font('Helvetica');
  }

  table(columns: Column[], rows: string[][]) {
    const total = columns.reduce((sum, column) => sum + column.width, 0);
    const widths = columns.map(column => (column.width / total) * this.width);
    const draw = (cells: string[], header: boolean) => {
      this.doc.font(header ? 'Helvetica-Bold' : 'Helvetica').fontSize(9);
      const height = Math.max(...cells.map((cell, index) => this.doc.heightOfString(cell || '', { width: widths[index] - 6 }))) + 6;
      this.room(height + (header ? 20 : 0));
      const y = this.doc.y;
      if (header) this.doc.rect(this.left, y, this.width, height).fill('#f1efe6');
      let x = this.left;
      cells.forEach((cell, index) => {
        this.doc.fillColor(header ? GREEN : INK).text(cell || '', x + 3, y + 3, { width: widths[index] - 6, align: columns[index].align || 'left' });
        x += widths[index];
      });
      this.doc.moveTo(this.left, y + height).lineTo(this.left + this.width, y + height).lineWidth(0.4).strokeColor(LINE).stroke();
      this.doc.y = y + height;
    };
    draw(columns.map(column => column.label), true);
    rows.forEach(row => draw(row, false));
    this.doc.moveDown(0.3).font('Helvetica').fontSize(10).fillColor(INK);
  }

  lines(rows: { label: string; amount: number }[], empty: string) {
    if (!rows.length) return this.note(empty);
    rows.forEach(row => this.row(`   ${row.label}`, money(row.amount)));
  }
}

function header(doc: Doc, title: string, generatedAt: Date) {
  doc.fillColor(GREEN).font('Helvetica-Bold').fontSize(17).text('INSTITUT OUMOUNA KHADIJA', { align: 'center' });
  doc.fillColor(INK).fontSize(13).text(title, { align: 'center' });
  doc.font('Helvetica').fontSize(8.5).fillColor(MUTED).text(`Établi automatiquement le ${generatedAt.toLocaleDateString('fr-FR', { timeZone: 'UTC' })} à ${generatedAt.toISOString().slice(11, 16)}`, { align: 'center' });
}

function moneyBlock(write: Writer, data: DailyReportData | MonthlyReportData, period: string) {
  write.section('Encaissements');
  write.row(`Total encaissé ${period} (net des remboursements)`, money(data.collected.net), { bold: true });
  write.row('Nombre de reçus', String(data.collected.receipts));
  if (data.collected.refunded) write.row('Remboursements déduits', `- ${money(data.collected.refunded)}`, { color: RED });
  write.subtitle('Par mode de paiement');
  write.lines(data.collected.byMethod, 'Aucun encaissement.');
  write.subtitle('Par type de frais');
  write.lines(data.collected.byType, 'Aucun encaissement.');

  write.section('Caisse');
  write.row('Dépenses', money(data.cashbook.expenses));
  write.lines(data.cashbook.expensesByCategory, 'Aucune dépense enregistrée.');
  write.row('Recettes diverses', money(data.cashbook.incomes));
  write.lines(data.cashbook.incomesByCategory, 'Aucune recette diverse enregistrée.');
  write.row('Solde (encaissements + recettes - dépenses)', money(data.balance), { bold: true, color: data.balance < 0 ? RED : INK });
}

function daily(write: Writer, data: DailyReportData) {
  moneyBlock(write, data, 'du jour');
  if (data.closing.closed) {
    const closing = data.closing as { by: string; expectedCash: number; countedCash: number; difference: number };
    write.row('Clôture de caisse', `faite par ${closing.by}`);
    write.row('Espèces attendues / comptées', `${money(closing.expectedCash)} / ${money(closing.countedCash)}`);
    if (closing.difference) write.row('Écart de caisse', money(closing.difference), { bold: true, color: RED });
  } else write.note('La caisse du jour n’a pas encore été clôturée.', RED);

  write.section('Élèves');
  const attendance = data.pupils.attendance;
  if (attendance.marked) {
    write.row('Taux de présence', attendance.rate === null ? '—' : `${String(attendance.rate).replace('.', ',')} %`, { bold: true });
    write.row('Absents / retards / excusés', `${attendance.absent} / ${attendance.late} / ${attendance.excused}`);
    const withIssues = attendance.classes.filter(row => row.absent || row.late);
    if (withIssues.length) write.table([{ label: 'Classe', width: 2 }, { label: 'Appel', width: 1, align: 'right' }, { label: 'Absents', width: 1, align: 'right' }, { label: 'Retards', width: 1, align: 'right' }, { label: 'Élèves absents', width: 5 }],
      withIssues.map(row => [row.classroom, String(row.marked), String(row.absent), String(row.late), row.absentees.join(', ')]));
  } else write.note('Aucun appel enregistré aujourd’hui.');
  if (attendance.classesWithoutRollCall.length && attendance.marked) write.note(`Classes sans appel : ${attendance.classesWithoutRollCall.join(', ')}.`);
  write.subtitle(`Nouvelles inscriptions : ${data.pupils.enrollments.length}`);
  if (data.pupils.enrollments.length) write.table([{ label: 'Élève', width: 3 }, { label: 'Matricule', width: 2 }, { label: 'Classe', width: 2 }, { label: 'Type', width: 2 }],
    data.pupils.enrollments.map(row => [row.name, row.matricule, row.classroom, row.kind]));
  write.subtitle(`Départs : ${data.pupils.departures.length}`);
  if (data.pupils.departures.length) write.table([{ label: 'Élève', width: 3 }, { label: 'Matricule', width: 2 }, { label: 'Motif', width: 4 }],
    data.pupils.departures.map(row => [row.name, row.matricule, row.reason]));

  write.section('Personnel (pointage)');
  write.row('Présents à l’heure', `${data.staff.present} sur ${data.staff.total}`);
  write.row('En retard', String(data.staff.late.length));
  write.row('Absents', String(data.staff.absent.length));
  write.row('Pas encore pointés', String(data.staff.missing.length));
  if (data.staff.late.length) write.table([{ label: 'Retard', width: 3 }, { label: 'Minutes', width: 1, align: 'right' }], data.staff.late.map(row => [row.name, String(row.minutes)]));
  if (data.staff.absent.length) write.table([{ label: 'Absent', width: 3 }, { label: 'Motif', width: 3 }], data.staff.absent.map(row => [row.name, row.reason]));
  if (data.staff.missing.length) write.note(`Pas pointés : ${data.staff.missing.join(', ')}.`);

  write.section('Points d’attention');
  if (!data.alerts.length) write.note('Aucune correction, annulation, remboursement ni réduction aujourd’hui.');
  else write.table([{ label: 'Heure', width: 1 }, { label: 'Action', width: 3 }, { label: 'Par', width: 2 }, { label: 'Montant', width: 2, align: 'right' }, { label: 'Référence / motif', width: 4 }],
    data.alerts.map(row => [row.time, row.action + (row.discountType ? ` (${row.discountType})` : ''), row.by, row.amount === null ? '' : money(row.amount), [row.reference, row.reason].filter(Boolean).join(' — ')]));
}

function monthly(write: Writer, data: MonthlyReportData) {
  moneyBlock(write, data, 'du mois');

  write.section('Recouvrement');
  write.row('Montant attendu (factures à échéance dans le mois)', money(data.recovery.expected));
  write.row('Déjà payé sur ces factures', money(data.recovery.paid));
  write.row('Taux de recouvrement', data.recovery.rate === null ? '—' : `${String(data.recovery.rate).replace('.', ',')} %`, { bold: true });
  write.row('Total restant dû (toute l’année)', money(data.recovery.outstanding), { bold: true, color: RED });
  write.row('Élèves en retard de paiement', String(data.recovery.latePupils));
  write.subtitle('Les 10 familles qui doivent le plus');
  if (data.topFamilies.length) write.table([{ label: 'Famille', width: 4 }, { label: 'Téléphone', width: 3 }, { label: 'Élèves', width: 1, align: 'right' }, { label: 'Reste dû', width: 2, align: 'right' }],
    data.topFamilies.map(row => [row.name, row.phone || '—', String(row.pupils), money(row.balance)]));
  else write.note('Aucun impayé.');
  write.subtitle('Reste dû par classe (les 10 premières)');
  if (data.classBalances.length) write.table([{ label: 'Classe', width: 4 }, { label: 'Reste dû', width: 2, align: 'right' }], data.classBalances.map(row => [row.classroom, money(row.balance)]));

  write.section('Effectifs');
  write.row('Élèves inscrits au début du mois', String(data.headcount.start));
  write.row('Élèves inscrits à la fin du mois', String(data.headcount.end), { bold: true });
  write.row('Inscriptions enregistrées dans le mois', String(data.headcount.arrivals));
  write.row('Départs', String(data.headcount.departures.length));
  if (data.headcount.departures.length) write.table([{ label: 'Élève', width: 3 }, { label: 'Matricule', width: 2 }, { label: 'Motif', width: 4 }],
    data.headcount.departures.map(row => [row.name, row.matricule, row.reason]));

  write.section('Assiduité des élèves');
  if (data.attendance.classes.length) {
    write.row('Taux de présence du mois', data.attendance.rate === null ? '—' : `${String(data.attendance.rate).replace('.', ',')} %`, { bold: true });
    write.table([{ label: 'Classe', width: 3 }, { label: 'Appels', width: 1, align: 'right' }, { label: 'Absences', width: 1, align: 'right' }, { label: 'Retards', width: 1, align: 'right' }, { label: 'Présence', width: 1, align: 'right' }],
      data.attendance.classes.map(row => [row.classroom, String(row.marked), String(row.absent), String(row.late), row.rate === null ? '—' : `${String(row.rate).replace('.', ',')} %`]));
  } else write.note('Aucun appel enregistré ce mois-ci.');

  write.section('Pointage du personnel');
  if (data.staff.length) write.table([{ label: 'Personnel', width: 4 }, { label: 'Retards', width: 1, align: 'right' }, { label: 'Minutes de retard', width: 2, align: 'right' }, { label: 'Absences', width: 1, align: 'right' }],
    data.staff.map(row => [row.name, String(row.late), String(row.minutesLate), String(row.absent)]));
  else write.note('Aucun retard ni absence du personnel ce mois-ci.');

  write.section('Réductions');
  write.row('Élèves avec une réduction annuelle', String(data.discounts.pupils));
  write.row('Total des réductions annuelles par mois', money(data.discounts.perMonth));
  write.row(`Manque à gagner sur les mensualités du mois (${data.discounts.monthInvoices} factures)`, money(data.discounts.monthLoss), { bold: true });
}

export function renderDirectorReport(kind: string, periodKey: string, data: any, generatedAt: Date): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const title = reportTitle(kind, periodKey);
    const doc = new PDFDocument({ size: 'A4', margin: 42, info: { Title: title, Author: 'Institut Oumouna Khadija' } });
    const chunks: Buffer[] = [];
    doc.on('data', chunk => chunks.push(Buffer.from(chunk)));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    header(doc, title, generatedAt);
    const write = new Writer(doc);
    if (kind === 'MONTHLY') monthly(write, data); else daily(write, data);
    doc.moveDown(1.5).font('Helvetica').fontSize(8).fillColor(MUTED).text('Rapport confidentiel destiné à la direction — Institut Oumouna Khadija, Parcelles Assainies Unité 25', doc.page.margins.left, doc.y, { align: 'center', width: doc.page.width - doc.page.margins.left - doc.page.margins.right });
    doc.end();
  });
}

/** Short e-mail and notification text. */
export function reportSummary(kind: string, periodKey: string, data: any) {
  if (kind === 'MONTHLY') {
    return [
      `Encaissé dans le mois : ${money(data.collected.net)} (${data.collected.receipts} reçus).`,
      `Dépenses : ${money(data.cashbook.expenses)} · Solde : ${money(data.balance)}.`,
      `Recouvrement : ${data.recovery.rate === null ? '—' : String(data.recovery.rate).replace('.', ',') + ' %'} · Reste dû : ${money(data.recovery.outstanding)}.`,
      `Effectif fin de mois : ${data.headcount.end} élèves.`,
    ].join('\n');
  }
  return [
    `Encaissé aujourd’hui : ${money(data.collected.net)} (${data.collected.receipts} reçus).`,
    `Dépenses : ${money(data.cashbook.expenses)} · Solde : ${money(data.balance)}${data.closing.closed ? '' : ' · caisse non clôturée'}.`,
    `Élèves absents : ${data.pupils.attendance.absent} · Personnel en retard : ${data.staff.late.length}, absent : ${data.staff.absent.length}.`,
    data.alerts.length ? `${data.alerts.length} point(s) d’attention (corrections, annulations, remboursements, réductions).` : 'Aucun point d’attention.',
  ].join('\n');
}

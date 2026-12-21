import { school } from '../config/school';
import { hijriLabel } from './hijri';
import { FIT_SCRIPT, TWO_PAGE_CSS, htmlToPdf } from './financialPrint';
import { MARKS_CSS, marksHtml, schoolMarks } from './schoolMarks';
import type { ReceiptStamp } from '../services/api';

export type GroupedLine = {
  amount: number; title: string; type?: string; billingMonth?: string | null; invoiceNumber?: string;
  student: { firstName?: string; lastName?: string; matricule?: string; classroom?: string | null };
};
export type GroupedDocument = {
  kind: 'receipt' | 'statement';
  reference: string; date: string | Date; academicYear?: string | null;
  payer?: { firstName?: string; lastName?: string; phone?: string } | null;
  paymentMethod?: string | null; paymentReference?: string | null; receivedBy?: string | null;
  lines: GroupedLine[]; total: number;
};

const escape = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const money = (value: number) => `${new Intl.NumberFormat('fr-FR').format(Number(value) || 0)} FCFA`;
const monthName = (month: string) => new Intl.DateTimeFormat('fr-FR', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));
const methods: Record<string, string> = { CASH: 'Espèces', WAVE: 'Wave', ORANGE_MONEY: 'Orange Money', BANK_TRANSFER: 'Virement', CHECK: 'Chèque' };
const nextMonth = (month: string) => { const [y, m] = month.split('-').map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`; };

/** Consecutive monthly tuition of one pupil becomes one line ("déc. 2026 → juin 2027, 7 mois"). */
export function compactLines(lines: GroupedLine[]) {
  const rows: { pupil: string; classroom: string; label: string; amount: number }[] = [];
  const byPupil = new Map<string, GroupedLine[]>();
  for (const line of lines) {
    const key = `${line.student.firstName || ''} ${line.student.lastName || ''}`.trim();
    byPupil.set(key, [...(byPupil.get(key) || []), line]);
  }
  for (const [pupil, items] of byPupil) {
    const classroom = items[0].student.classroom || '';
    const monthly = items.filter(item => item.type === 'TUITION' && item.billingMonth).sort((a, b) => a.billingMonth!.localeCompare(b.billingMonth!));
    let run: GroupedLine[] = [];
    const flush = () => {
      if (!run.length) return;
      const first = run[0].billingMonth!, last = run[run.length - 1].billingMonth!;
      rows.push({ pupil, classroom, amount: run.reduce((sum, item) => sum + item.amount, 0),
        label: run.length === 1 ? `Scolarité ${monthName(first)}` : `Scolarité ${monthName(first)} → ${monthName(last)} (${run.length} mois)` });
      run = [];
    };
    for (const item of monthly) { if (run.length && nextMonth(run[run.length - 1].billingMonth!) !== item.billingMonth) flush(); run.push(item); }
    flush();
    for (const item of items.filter(item => !monthly.includes(item))) rows.push({ pupil, classroom, label: item.title, amount: item.amount });
  }
  return rows;
}

/** `marks`: the director's stamp and signature, on the electronic receipt (PDF) only. */
export function groupedDocumentHtml(doc: GroupedDocument, autoPrint = true, marks?: ReceiptStamp | null) {
  const placed = doc.kind === 'receipt' ? marksHtml(marks) : '';
  const receipt = doc.kind === 'receipt';
  const title = receipt ? 'REÇU DE PAIEMENT — FAMILLE' : 'FACTURE FAMILLE';
  const rows = compactLines(doc.lines);
  const when = new Date(doc.date);
  const payer = doc.payer ? `${doc.payer.firstName || ''} ${doc.payer.lastName || ''}`.trim() : '';
  const children = [...new Set(doc.lines.map(line => `${line.student.firstName || ''} ${line.student.lastName || ''}`.trim()))];
  const copy = (label: string) => `<article class="copy">
    <header><img src="${escape(new URL(school.logo, window.location.origin).href)}" alt=""><div class="school"><h1>${escape(school.name)}</h1><p>${escape(school.address)}</p><p>${escape(school.phones.join(' / '))}</p></div><span class="copy-label">${escape(label)}</span></header>
    <div class="heading"><h2>${escape(title)}</h2><span>Année scolaire ${escape(doc.academicYear || school.year)}</span></div>
    <div class="meta"><div><span>${receipt ? 'Reçu n°' : 'Référence'}</span><strong>${escape(doc.reference)}</strong></div><div><span>Date</span><strong>${escape(when.toLocaleDateString('fr-FR'))} · ${escape(hijriLabel(when))}</strong></div><div><span>Parent / payeur</span><strong>${escape(payer || '—')}${doc.payer?.phone ? ` · ${escape(doc.payer.phone)}` : ''}</strong></div></div>
    <p class="children">Enfant${children.length > 1 ? 's' : ''} : <strong>${escape(children.join(', '))}</strong></p>
    <table><thead><tr><th>Élève</th><th>Classe</th><th>Désignation</th><th class="num">Montant</th></tr></thead><tbody>
      ${rows.map(row => `<tr><td>${escape(row.pupil)}</td><td>${escape(row.classroom)}</td><td>${escape(row.label)}</td><td class="num">${escape(money(row.amount))}</td></tr>`).join('')}
    </tbody><tfoot><tr><td colspan="3">${receipt ? 'Total reçu' : 'Total à payer'}</td><td class="num">${escape(money(doc.total))}</td></tr></tfoot></table>
    ${receipt ? `<p class="small">Mode de paiement : <strong>${escape(methods[doc.paymentMethod || ''] || doc.paymentMethod || '—')}</strong>${doc.paymentReference ? ` · Référence : <strong>${escape(doc.paymentReference)}</strong>` : ''} · Encaissé par : <strong>${escape(doc.receivedBy || '—')}</strong></p>` : '<p class="small">Cette facture ne constitue pas un reçu de paiement.</p>'}
    <section class="signatures"><div>Signature du parent / payeur</div><div>${placed || 'Cachet et signature de l’école'}</div></section>
  </article>`;
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${escape(title)} · ${escape(doc.reference)}</title><style>
    @page{size:A4 portrait;margin:6mm}*{box-sizing:border-box}body{margin:0;color:#172c25;font:10px/1.35 Arial,Helvetica,sans-serif;background:#fff}
    .sheet{width:194mm;height:276mm;overflow:hidden;margin:auto;display:grid;grid-template-rows:134mm 8mm 134mm}
    .copy{height:134mm;overflow:hidden;padding:4mm 5mm;border:1px solid #b8c9c1;border-radius:3mm;display:flex;flex-direction:column;gap:1.2mm}
    header{display:flex;align-items:center;gap:3mm;border-bottom:1.5px solid #166534;padding-bottom:2mm}header img{width:16mm;height:16mm;object-fit:contain}.school{flex:1}h1{font-size:12px;text-transform:uppercase;margin:0 0 1mm;color:#14532d}header p{margin:0;font-size:9px}
    .copy-label{padding:2mm;border:1px solid #166534;border-radius:1mm;font-size:9px;font-weight:bold;color:#14532d}
    .heading{display:flex;justify-content:space-between;align-items:center}h2{font-size:13px;margin:0;color:#14532d}.heading span{font-size:9px}
    .meta{display:grid;grid-template-columns:1fr 1fr 1.4fr;gap:3mm}.meta div{display:flex;flex-direction:column}.meta span{font-size:8.5px;color:#52685d}.meta strong{overflow-wrap:anywhere}
    .children{margin:0}table{width:100%;border-collapse:collapse}th,td{border-bottom:1px solid #d7e2dc;padding:1.2mm 1.5mm;text-align:left;vertical-align:top}th{font-size:8.5px;color:#52685d;text-transform:uppercase}
    .num{text-align:right;white-space:nowrap}tfoot td{border-top:1.5px solid #166534;border-bottom:0;font-weight:bold;font-size:12px;color:#14532d}
    .small{margin:0;font-size:9px}
    .signatures{margin-top:auto;display:grid;grid-template-columns:1fr 1fr;gap:8mm;min-height:11mm;font-size:9px;text-align:center}${MARKS_CSS}.signatures .school-marks-images{width:44mm;height:20mm}.signatures .school-stamp{width:20mm;height:20mm}.signatures .school-signature{width:24mm;height:14mm}.signatures div{border-top:1px solid #94aaa0;padding-top:1.5mm}
    .cut{display:flex;align-items:center;gap:3mm;color:#64748b;font-size:8px}.cut:before,.cut:after{content:'';flex:1;border-top:1px dashed #94a3b8}
    ${TWO_PAGE_CSS}
    @media screen{body{background:#e8eeeb;padding:8mm}.sheet{background:#fff;box-shadow:0 2px 14px #bbc8c0}}
    @media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}.sheet{margin:0}}
  </style></head><body><main class="sheet">${copy('Exemplaire parent')}<div class="cut">✂ Découper suivant les pointillés</div>${copy('Exemplaire comptabilité')}</main><script>${FIT_SCRIPT}${autoPrint ? `;window.addEventListener('load',function(){oumounaFit();window.focus();window.print()})` : `;window.addEventListener('load',oumounaFit)`}</script></body></html>`;
}

/** A grouped receipt returned by the server (pay-year, pay-months, family, settle-batch, or GET receipts/batch/:id). */
export const receiptDocument = (receipt: any): GroupedDocument => ({
  kind: 'receipt', reference: receipt.reference, date: receipt.paymentDate, academicYear: receipt.academicYear, payer: receipt.payer,
  paymentMethod: receipt.paymentMethod, paymentReference: receipt.paymentReference, receivedBy: receipt.receivedBy, lines: receipt.lines, total: receipt.total,
});

/**
 * Prints in `opened` when given: a window opened during the click, before a network call, so that the
 * browser does not block it; otherwise opens one now.
 */
export function printGroupedDocument(doc: GroupedDocument, opened: Window | null = null) {
  const w = opened && !opened.closed ? opened : window.open('', '_blank', 'width=900,height=850');
  if (!w) { window.alert('Autorisez les fenêtres pop-up pour imprimer.'); return; }
  w.opener = null;
  w.document.open(); w.document.write(groupedDocumentHtml(doc)); w.document.close();
}

/** File name: the family (payer) name followed by the reference. */
export async function downloadGroupedDocument(doc: GroupedDocument) {
  const clean = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  const pupils = [...new Set(doc.lines.map(line => `${line.student.firstName || ''} ${line.student.lastName || ''}`.trim()))];
  const name = clean(pupils.length === 1 ? pupils[0] : `Famille ${doc.payer?.lastName || pupils[0] || ''}`) || 'famille';
  return htmlToPdf(groupedDocumentHtml(doc, false, doc.kind === 'receipt' ? await schoolMarks() : null), `${name}-${clean(doc.reference)}.pdf`);
}

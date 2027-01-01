import { school } from '../config/school';
import { getLanguage, locale, t } from '../i18n';
import type { ReceiptStamp } from '../services/api';
import { examTypeLabel } from './grading';
import { quranBulletinSection } from './quranBulletin';
import { marksHtml, MARKS_CSS, schoolMarks } from './schoolMarks';

/**
 * The report card, one A4 page per pupil: letterhead, pupil, marks (Subject | Mark | Scale | Appreciation), average,
 * rank (ex aequo shown) and class figures, then the signatures with the director's stamp and signature at the foot
 * of the page. A long card is written smaller so that it always stays on its one page. An Arabic report card
 * (track AR) is entirely in Arabic and right to left; its figures stay 0-9.
 */

const escape = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const TERMS: Record<string, string> = { TRIMESTRE_1: '1er Trimestre', TRIMESTRE_2: 'Second term', TRIMESTRE_3: 'Third term' };

const ARABIC = {
  title: 'كشف النقاط', year: 'السنة الدراسية', matricule: 'رقم التسجيل', className: 'القسم', teacher: 'المعلم',
  subject: 'المادة', scale: 'الدرجة الكاملة', note: 'الدرجة المحصلة', appreciation: 'التقدير', total: 'المجموع العام', coefficient: 'المعامل',
  average: 'المعدل', rank: 'الرتبة', exAequo: 'مكرر', classAverage: 'معدل القسم', best: 'أعلى معدل', lowest: 'أدنى معدل',
  others: 'التمارين والفروض والاستجوابات', othersNote: 'لا تحتسب في المعدل', evaluation: 'التقييم',
  teacherSign: 'توقيع المعلم', director: 'تأشيرة المدير', parent: 'توقيع ولي الأمر',
  terms: { TRIMESTRE_1: 'الفصل الدراسي الأول', TRIMESTRE_2: 'الفصل الدراسي الثاني', TRIMESTRE_3: 'الفصل الدراسي الثالث' } as Record<string, string>,
};
/** Appreciations given by the server (see appreciationOn10), in Arabic. */
const ARABIC_APPRECIATIONS: Record<string, string> = {
  'Très bien - Félicitations': 'حسن جدا - تهانينا',
  'Bien - Tableau d\'honneur': 'حسن - لوحة الشرف',
  'Assez bien - Encouragements': 'مستحسن - تشجيعات',
  'Passable': 'مقبول',
  'Insuffisant - Doit redoubler d\'efforts': 'ضعيف - عليه مضاعفة الجهود',
  'Excellent': 'ممتاز', 'Très bien': 'حسن جدا', 'Bien': 'حسن', 'Assez bien': 'مستحسن', 'Insuffisant': 'ضعيف', 'Médiocre': 'ضعيف جدا',
};
export const arabicAppreciation = (text: unknown) => ARABIC_APPRECIATIONS[String(text ?? '').trim()] ?? String(text ?? '');
const ARABIC_EXAMS: Record<string, string> = { COMPOSITION: 'امتحان', DEVOIR: 'فرض', EXERCICE: 'تمرين', INTERROGATION: 'استجواب' };
const arabicExam = (examType: string) => { const [kind, number] = String(examType || '').split('_'); return `${ARABIC_EXAMS[kind] || kind} ${number || ''}`.trim(); };

/** Figures kept left to right inside Arabic text, e.g. "8.94 / 10". */
const figure = (value: unknown) => `<span dir="ltr">${escape(value)}</span>`;

/** Rank as printed: "1er", "3e ex aequo"; in Arabic "3 مكرر". */
/** French name of an Arabic subject, next to its Arabic name (when the direction turned it on). */
const frName = (name?: string | null) => name ? `<span class="fr" dir="ltr">${escape(name)}</span>` : '';

export function rankLabel(card: { rank?: number | null; exAequo?: boolean; track?: string }) {
  if (!card.rank) return '—';
  if (card.track === 'AR') return `${card.rank}${card.exAequo ? ` ${ARABIC.exAequo}` : ''}`;
  const lang = getLanguage();
  const ordinal = lang === 'fr' ? `${card.rank}${card.rank === 1 ? 'er' : 'e'}` : String(card.rank);
  return card.exAequo ? `${ordinal} ${t('ex aequo')}` : ordinal;
}

export type ReportCardOptions = { autoPrint?: boolean; marks?: ReceiptStamp | null; preview?: boolean };

/** Several report cards (a whole class) in one document: one A4 page each, in the given order. */
export function reportCardsHtml(cards: any[], options: ReportCardOptions = {}) {
  const { autoPrint = true, marks = null, preview = false } = options;
  const parts = cards.map(card => reportCardParts(card, marks));
  const first = parts[0] || reportCardParts({}, marks);
  const title = cards.length === 1 ? `${escape(first.title)} — ${escape(cards[0].student?.firstName)} ${escape(cards[0].student?.lastName)}` : escape(t('Bulletins de la classe'));
  const screen = autoPrint ? '@media screen{body{background:#e2e8f0}.sheet{margin:10mm auto;box-shadow:0 2px 10px rgba(0,0,0,.15)}}' : '';
  const previewCss = preview ? 'html,body{overflow:hidden}.sheet{transform-origin:0 0}' : '';
  // Shrinks the writing of a card that would not fit on its page, then prints.
  const script = autoPrint ? `<script>(${fitSheets.toString()})(document);window.addEventListener('load',function(){(${fitSheets.toString()})(document);window.focus();window.print()})</script>` : '';
  return `<!doctype html><html lang="${first.lang}" dir="${first.rtl ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><title>${title}</title><style>${CSS}${screen}${previewCss}</style></head><body>${parts.map(part => part.sheet).join('')}${script}</body></html>`;
}

/**
 * Writes a card smaller, step by step, until its content fits above the signatures (never below 7 px). The
 * signatures, stamp and footer always stay at the foot of the one A4 page.
 */
export function fitSheets(doc: Document) {
  doc.querySelectorAll<HTMLElement>('.sheet').forEach(sheet => {
    const body = sheet.querySelector<HTMLElement>('.body');
    if (!body) return;
    let size = sheet.getAttribute('dir') === 'rtl' ? 13 : 12;
    sheet.style.fontSize = `${size}px`;
    while (body.scrollHeight > body.clientHeight + 1 && size > 7) { size -= 0.5; sheet.style.fontSize = `${size}px`; }
  });
}

const CSS = `
@page{size:A4;margin:0}*{box-sizing:border-box}html,body{margin:0;background:#fff}
body{font-family:Arial,'Noto Naskh Arabic','Noto Sans Arabic',Tahoma,sans-serif;color:#172c25;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.sheet{width:210mm;height:297mm;padding:12mm 14mm 10mm;display:flex;flex-direction:column;overflow:hidden;background:#fff;font-size:12px;line-height:1.4;break-after:page;page-break-after:always}
.sheet:last-child{break-after:auto;page-break-after:auto}
header{display:flex;align-items:center;gap:1.4em;border-bottom:2px solid #167341;padding-bottom:.8em}
header img{width:26mm;height:25mm;object-fit:contain}header h1{font-size:1.35em;text-transform:uppercase;margin:0 0 .3em;color:#14532d}header p{font-size:.92em;margin:.15em 0}
.title{display:flex;justify-content:space-between;align-items:baseline;gap:1em;margin:1em 0 .8em;background:#ecfdf5;border-radius:6px;padding:.6em .9em}
.title h2{margin:0;font-size:1.25em;text-transform:uppercase;color:#14532d}.title span{font-size:1em;color:#475569}
.pupil{display:flex;justify-content:space-between;gap:.4em 1em;flex-wrap:wrap;border:1px solid #d1ddd5;border-radius:6px;padding:.6em .8em;margin-bottom:.9em}
.pupil b{font-size:1.1em;text-transform:uppercase}
table{width:100%;border-collapse:collapse}th,td{padding:.42em .6em;border:1px solid #d1ddd5;text-align:start}th{background:#ecfdf5}
.num{text-align:center;width:15%}.fr{margin:0 .6em;font-size:.82em;font-weight:normal;color:#64748b}tr.total th{background:#ecfdf5}tr.domain td{background:#f8fafc;font-weight:bold;font-size:.9em;text-transform:uppercase;color:#475569}
.coef{font-size:.85em;color:#64748b}
.results{display:grid;grid-template-columns:repeat(5,1fr);gap:.6em;margin-top:.9em}.results.no-rank{grid-template-columns:repeat(4,1fr)}
.results div{border:1px solid #d1ddd5;border-radius:6px;padding:.5em .6em}.results .label{display:block;font-size:.8em;color:#586a60;text-transform:uppercase}.results strong{font-size:1.15em}
.results .main{background:#ecfdf5;border-color:#86efac}
.appreciation{margin:.7em 0 0}
h4,h3{font-size:1em;margin:.9em 0 .4em;color:#14532d}.others td,.others th{font-size:.92em;padding:.3em .5em;vertical-align:top}.others .subject{width:22%}.eval{white-space:nowrap}
.body{flex:1 1 auto;min-height:0;overflow:hidden}.foot{flex:none;padding-top:.8em}
.signatures{display:grid;grid-template-columns:repeat(3,1fr);gap:1em;border-top:1px dashed #9ca3af;padding-top:.6em}
.signatures>div{height:34mm;font-weight:bold;color:#334155}.signatures>div:nth-child(2){text-align:center;display:flex;flex-direction:column;align-items:center;gap:1mm}.signatures>div:last-child{text-align:end}
footer{text-align:center;color:#64748b;font-size:.85em;border-top:1px solid #e2e8f0;padding-top:.4em;margin-top:.4em}
.sheet[dir=rtl]{font-size:13px}.sheet[dir=rtl] .title h2{text-transform:none}
${MARKS_CSS}`;

function reportCardParts(card: any, marks: ReceiptStamp | null) {
  const ar = card.track === 'AR';
  const lang = getLanguage();
  const rtl = ar || lang === 'ar';
  const fmt = (value: unknown) => Number(value ?? 0).toLocaleString(ar ? 'en-US' : locale(), { maximumFractionDigits: 2 });
  const L = ar ? {
    title: ARABIC.title, term: ARABIC.terms[card.term] || String(card.term || ''), year: ARABIC.year, matricule: ARABIC.matricule, className: ARABIC.className, teacher: ARABIC.teacher,
    subject: ARABIC.subject, scale: ARABIC.scale, note: ARABIC.note, appreciation: ARABIC.appreciation, total: ARABIC.total, coefficient: ARABIC.coefficient,
    average: ARABIC.average, rank: ARABIC.rank, classAverage: ARABIC.classAverage, best: ARABIC.best, lowest: ARABIC.lowest,
    others: ARABIC.others, othersNote: ARABIC.othersNote, evaluation: ARABIC.evaluation,
    teacherSign: ARABIC.teacherSign, director: ARABIC.director, parent: ARABIC.parent,
  } : {
    title: t('BULLETIN DE NOTES'), term: t(TERMS[card.term] || String(card.term || '')), year: t('Année scolaire'), matricule: t('Matricule'), className: t('Class'), teacher: t('Enseignant'),
    subject: t('Subject'), scale: t('Barème'), note: t('Note'), appreciation: t('Appréciation'), total: t('OVERALL TOTAL'), coefficient: t('Coeff'),
    average: t('Moyenne'), rank: t('Student Rank'), classAverage: t('Class Average'), best: t('Plus Forte Moyenne'), lowest: t('Plus Faible Moyenne'),
    others: t('Exercices, devoirs et interrogations'), othersNote: t('ne comptent pas dans la moyenne'), evaluation: t('Évaluation'),
    teacherSign: t("Visa de l'Enseignant"), director: t('Principal’s Approval'), parent: t('Parent’s Signature'),
  };
  const appreciation = (text: unknown) => ar ? arabicAppreciation(text) : t(String(text ?? ''));
  const year = card.academicYear?.name || school.year;
  const teacher = card.classroom?.teacher?.firstName ? `${card.classroom.teacher.firstName} ${card.classroom.teacher.lastName || ''}`.trim() : '';
  let previousDomain = '';
  const rows = (card.subjectBreakdown || []).map((line: any) => {
    const domain = line.domain && line.domain !== previousDomain ? `<tr class="domain"><td colspan="4" dir="auto">${escape(line.domain)}</td></tr>` : '';
    previousDomain = line.domain || '';
    const coefficient = Number(line.coefficient) && Number(line.coefficient) !== 1 ? ` <span class="coef">(${escape(L.coefficient)} ${figure(fmt(line.coefficient))})</span>` : '';
    return `${domain}<tr><td dir="auto">${escape(line.subjectName)}${frName(line.subjectNameFr)}${coefficient}</td><td class="num"><b>${figure(fmt(line.score))}</b></td><td class="num">${figure(fmt(line.maxScore))}</td><td dir="auto">${escape(line.remarks || appreciation(line.appreciation))}</td></tr>`;
  }).join('');
  // Exercises, homework and quizzes: one line per subject (they do not count in the average).
  const bySubject = new Map<string, any[]>();
  for (const row of card.otherEvaluations || []) bySubject.set(row.subjectName, [...(bySubject.get(row.subjectName) || []), row]);
  const others = bySubject.size
    ? `<h4>${escape(L.others)} — <i>${escape(L.othersNote)}</i></h4><table class="others"><thead><tr><th class="subject">${escape(L.subject)}</th><th>${escape(L.evaluation)}</th></tr></thead><tbody>${[...bySubject.entries()]
      .map(([subject, rows]) => `<tr><td dir="auto">${escape(subject)}${frName(rows[0]?.subjectNameFr)}</td><td>${rows.map(row => `<span class="eval">${escape(ar ? arabicExam(row.examType) : examTypeLabel(row.examType))} : <b>${figure(`${fmt(row.score)}/${fmt(row.maxScore)}`)}</b></span>`).join(' · ')}</td></tr>`).join('')}</tbody></table>`
    : '';
  const stat = (value: unknown) => value != null ? figure(`${fmt(value)} / 10`) : '—';
  const sheet = `<div class="sheet" lang="${ar ? 'ar' : lang}" dir="${rtl ? 'rtl' : 'ltr'}">
<header><img src="${escape(new URL(school.logo, window.location.origin).href)}" alt="${escape(school.name)}"><div dir="ltr" style="text-align:${rtl ? 'right' : 'left'}"><h1>${escape(school.name)}</h1><p>${escape(school.address)}</p><p>${escape(school.phones.join(' / '))}</p><p>${escape(school.email)} · ${escape(school.website)}</p></div></header>
<div class="body"><div class="title"><h2>${escape(L.title)} — ${escape(L.term)}</h2><span>${escape(L.year)} ${figure(year)}</span></div>
<div class="pupil"><b dir="auto">${escape(card.student?.firstName)} ${escape(card.student?.lastName)}</b><span>${escape(L.matricule)} : ${figure(card.student?.matricule || '—')} · ${escape(L.className)} : <span dir="auto">${escape(card.classroom?.name)}</span>${teacher ? ` · ${escape(L.teacher)} : <span dir="auto">${escape(teacher)}</span>` : ''}</span></div>
<table><thead><tr><th>${escape(L.subject)}</th><th class="num">${escape(L.note)}</th><th class="num">${escape(L.scale)}</th><th>${escape(L.appreciation)}</th></tr></thead><tbody>${rows}<tr class="total"><th>${escape(L.total)}</th><th class="num">${figure(fmt(card.totalScore))}</th><th class="num">${figure(fmt(card.totalMaxScore))}</th><th></th></tr></tbody></table>
<div class="results${card.rankShown === false ? ' no-rank' : ''}"><div class="main"><span class="label">${escape(L.average)}</span><strong>${stat(card.overallAverage)}</strong></div>${card.rankShown === false ? '' : `<div class="main"><span class="label">${escape(L.rank)}</span><strong>${figure(rankLabel({ ...card, track: ar ? 'AR' : 'FR' }))}</strong></div>`}<div><span class="label">${escape(L.classAverage)}</span><strong>${stat(card.classAverage)}</strong></div><div><span class="label">${escape(L.best)}</span><strong>${stat(card.maxAverage)}</strong></div><div><span class="label">${escape(L.lowest)}</span><strong>${stat(card.minAverage)}</strong></div></div>
<p class="appreciation"><b>${escape(L.appreciation)} :</b> ${escape(appreciation(card.appreciation))}</p>
${others}${ar ? '' : quranBulletinSection(card.quranSheet)}</div>
<div class="foot"><div class="signatures"><div>${escape(L.teacherSign)}</div><div>${escape(L.director)}${marksHtml(marks)}</div><div>${escape(L.parent)}</div></div>
<footer dir="ltr">${escape(school.phones.join(' / '))} · ${escape(school.email)} · ${escape(school.website)}</footer></div>
</div>`;
  return { lang: ar ? 'ar' : lang, rtl, sheet, title: L.title };
}

const fileName = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
export const reportCardFileName = (card: any) => `${fileName(`bulletin ${card.student?.firstName || ''} ${card.student?.lastName || ''} ${card.term || ''}`) || 'bulletin'}.pdf`;
export const classReportCardsFileName = (className: string, term: string) => `${fileName(`bulletins ${className || 'classe'} ${term}`) || 'bulletins'}.pdf`;

function openWindow() {
  const w = window.open('', '_blank', 'width=900,height=850');
  if (!w) { window.alert(t('Allow pop-ups to print the receipt.')); return null; }
  w.opener = null;
  w.document.write(`<p style="font:14px Arial;padding:20px">${escape(t('Préparation des bulletins…'))}</p>`);
  return w;
}

/** Prints report cards (one or a whole class): the window opens on the click, then is filled once they are loaded. */
export async function printReportCards(load: () => Promise<any[]>) {
  const w = openWindow();
  if (!w) return;
  try {
    const [cards, marks] = await Promise.all([load(), schoolMarks()]);
    if (!cards.length) { w.close(); return; }
    w.document.open(); w.document.write(reportCardsHtml(cards, { marks })); w.document.close();
  } catch (error) { w.close(); throw error; }
}

/** Downloads report cards as one PDF file: exactly one A4 page per pupil, as it prints. */
export async function downloadReportCardsPdf(cards: any[], name: string) {
  const [{ default: html2canvas }, { jsPDF }, marks] = await Promise.all([import('html2canvas'), import('jspdf'), schoolMarks()]);
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  Object.assign(frame.style, { position: 'fixed', left: '-10000px', top: '0', width: '210mm', height: '297mm', border: '0' });
  document.body.appendChild(frame);
  try {
    const doc = frame.contentDocument!;
    doc.open(); doc.write(reportCardsHtml(cards, { autoPrint: false, marks })); doc.close();
    await Promise.all(Array.from(doc.images).map(image => image.complete ? Promise.resolve() : new Promise(done => { image.onload = image.onerror = () => done(null); })));
    await doc.fonts?.ready;
    fitSheets(doc);
    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const sheets = Array.from(doc.querySelectorAll<HTMLElement>('.sheet'));
    for (const [index, sheet] of sheets.entries()) {
      const canvas = await html2canvas(sheet, { scale: 2, backgroundColor: '#ffffff', useCORS: true, logging: false });
      if (index > 0) pdf.addPage('a4', 'portrait');
      pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, 210, 297);
    }
    pdf.save(name);
  } finally {
    frame.remove();
  }
}

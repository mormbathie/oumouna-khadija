import { escapeHtml } from './schoolDocuments';
import { marksHtml } from './schoolMarks';
import type { ReceiptStamp } from '../services/api';

/**
 * The Arabic report card is written in Arabic, right to left (subjects, headings, appreciations, signatures);
 * its figures stay 0-9 and left to right. The school letterhead above it stays as it is.
 */
export const ARABIC_CARD_TITLE = 'كشف النقاط';
const TERMS: Record<string, string> = { TRIMESTRE_1: 'الفصل الدراسي الأول', TRIMESTRE_2: 'الفصل الدراسي الثاني', TRIMESTRE_3: 'الفصل الدراسي الثالث' };
/** Appreciations given by the server (see appreciationOn10), in Arabic. */
const APPRECIATIONS: Record<string, string> = {
  'Très bien - Félicitations': 'حسن جدا - تهانينا',
  'Bien - Tableau d\'honneur': 'حسن - لوحة الشرف',
  'Assez bien - Encouragements': 'مستحسن - تشجيعات',
  'Passable': 'مقبول',
  'Insuffisant - Doit redoubler d\'efforts': 'ضعيف - عليه مضاعفة الجهود',
  'Excellent': 'ممتاز', 'Très bien': 'حسن جدا', 'Bien': 'حسن', 'Assez bien': 'مستحسن', 'Insuffisant': 'ضعيف', 'Médiocre': 'ضعيف جدا',
};
export const arabicAppreciation = (text: unknown) => APPRECIATIONS[String(text ?? '').trim()] ?? String(text ?? '');
const EXAMS: Record<string, string> = { COMPOSITION: 'امتحان', DEVOIR: 'فرض', EXERCICE: 'تمرين', INTERROGATION: 'استجواب' };
const examName = (examType: string) => { const [kind, number] = String(examType || '').split('_'); return `${EXAMS[kind] || kind} ${number || ''}`.trim(); };

const fmt = (value: unknown) => Number(value ?? 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
/** Figures kept left to right inside Arabic text, e.g. "8.94 / 10". */
const figure = (value: unknown) => `<span dir="ltr">${escapeHtml(String(value ?? ''))}</span>`;

export function arabicReportCardHtml(card: any, marks?: ReceiptStamp | null) {
  const e = (value: unknown) => escapeHtml(String(value ?? ''));
  let previousDomain = '';
  const rows = (card.subjectBreakdown || []).map((sub: any) => {
    const domainRow = sub.domain && sub.domain !== previousDomain ? `<tr><td colspan="4" dir="auto"><b>${e(sub.domain)}</b></td></tr>` : '';
    previousDomain = sub.domain || '';
    const coefficient = Number(sub.coefficient) !== 1 ? ` (المعامل ${figure(fmt(sub.coefficient))})` : '';
    return `${domainRow}<tr><td dir="auto">${e(sub.subjectName)}${coefficient}</td><td class="num"><b>${figure(fmt(sub.score))}</b></td><td class="num">${figure(fmt(sub.maxScore))}</td><td>${e(sub.remarks || arabicAppreciation(sub.appreciation))}</td></tr>`;
  }).join('');
  const others = (card.otherEvaluations || []).length
    ? `<h4>التمارين والفروض والاستجوابات — <i>لا تحتسب في المعدل</i></h4><table><thead><tr><th>المادة</th><th>التقييم</th><th class="num">الدرجة</th></tr></thead><tbody>${card.otherEvaluations
      .map((row: any) => `<tr><td dir="auto">${e(row.subjectName)}</td><td>${e(examName(row.examType))}</td><td class="num">${figure(`${fmt(row.score)} / ${fmt(row.maxScore)}`)}</td></tr>`).join('')}</tbody></table>`
    : '';
  const stat = (value: unknown) => value != null ? figure(`${fmt(value)} / 10`) : '—';
  return `<div class="ar-card" dir="rtl" lang="ar">`
    + `<h3 class="ar-term">${e(TERMS[card.term] || card.term || '')}</h3>`
    + `<div class="ar-pupil"><b dir="auto">${e(card.student?.firstName)} ${e(card.student?.lastName)}</b><span>رقم التسجيل : ${figure(card.student?.matricule)} · القسم : <span dir="auto">${e(card.classroom?.name)}</span></span></div>`
    + `<table><thead><tr><th>المادة</th><th class="num">الدرجة المحصلة</th><th class="num">الدرجة الكاملة</th><th>التقدير</th></tr></thead><tbody>${rows}</tbody>`
    + `<tfoot><tr><th>المجموع العام</th><th class="num">${figure(fmt(card.totalScore))}</th><th class="num">${figure(fmt(card.totalMaxScore))}</th><th>${figure(`${fmt(card.totalScore)} / ${fmt(card.totalMaxScore)}`)}</th></tr></tfoot></table>`
    + `<p class="ar-average"><b>المعدل : ${figure(`${fmt(card.overallAverage)} / 10`)}</b> — ${e(arabicAppreciation(card.appreciation))}</p>`
    + `<p>الرتبة : ${figure(card.rank ?? '-')} · معدل القسم : ${stat(card.classAverage)} · أعلى معدل : ${stat(card.maxAverage)} · أدنى معدل : ${stat(card.minAverage)}</p>`
    + others
    + `<div class="report-signatures"><div><b>توقيع المعلم</b></div><div><b>تأشيرة المدير</b>${marksHtml(marks)}</div><div><b>توقيع ولي الأمر</b></div></div>`
    + `</div>`;
}

/** Arabic text right to left, with an Arabic font; figures stay left to right. Added after REPORT_CSS. */
export const ARABIC_REPORT_CSS = `.ar-card{direction:rtl;text-align:right;font-family:'Noto Naskh Arabic','Noto Sans Arabic',Tahoma,Arial,sans-serif;font-size:14px}`
  + `.ar-card th,.ar-card td{text-align:right}.ar-card .num{text-align:center}.ar-term{font-size:17px;margin:6px 0 10px}`
  + `.ar-pupil{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;border:1px solid #d1ddd5;border-radius:6px;padding:8px 10px;margin-bottom:10px}.ar-average{font-size:16px}`;

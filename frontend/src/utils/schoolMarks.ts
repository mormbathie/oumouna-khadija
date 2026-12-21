import { receiptsApi, type ReceiptStamp } from '../services/api';

// The director's stamp and signature (images saved in the school's settings), read once and kept in
// memory; forgotten after a new save. Without a saved image nothing is shown: never a drawn stamp.

let cached: Promise<ReceiptStamp> | null = null;
const empty: ReceiptStamp = { stamp: null, signature: null, signerName: '', signerTitle: 'La Direction' };

export function schoolMarks() {
  if (!cached) cached = receiptsApi.marks().catch(() => { cached = null; return empty; });
  return cached;
}

export function forgetSchoolMarks() { cached = null; }

const escape = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/** Stamp and signature laid over each other, for a printed or PDF document; '' when none is saved. */
export function marksHtml(marks: ReceiptStamp | null | undefined, withSigner = true) {
  if (!marks?.stamp && !marks?.signature) return '';
  return `<div class="school-marks"><div class="school-marks-images">${marks.stamp ? `<img class="school-stamp" src="${escape(marks.stamp)}" alt="">` : ''}${marks.signature ? `<img class="school-signature" src="${escape(marks.signature)}" alt="">` : ''}</div>${withSigner && (marks.signerName || marks.signerTitle) ? `<span class="school-signer">${escape(marks.signerTitle || '')}${marks.signerName ? `<br>${escape(marks.signerName)}` : ''}</span>` : ''}</div>`;
}

export const MARKS_CSS = '.school-marks{display:flex;flex-direction:column;align-items:center;gap:1mm}.school-marks-images{position:relative;width:50mm;height:26mm}.school-stamp{position:absolute;left:2mm;top:0;width:26mm;height:26mm;object-fit:contain;opacity:.92}.school-signature{position:absolute;right:0;bottom:0;width:30mm;height:18mm;object-fit:contain}.school-signer{font-size:9px;text-align:center}';

/** Waits until every image of a document is decoded (before printing or making a PDF). */
export function imagesReady(doc: Document) {
  return Promise.all([...doc.images].map(img => img.complete ? Promise.resolve() : new Promise<void>(resolve => { img.onload = img.onerror = () => resolve(); })));
}

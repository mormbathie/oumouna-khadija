import { MARKS_CSS } from './schoolMarks';

/** Report card boxes: teacher, director (stamp and signature placed automatically), parent. */
export const REPORT_CSS = `${MARKS_CSS}.report-signatures{display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px;margin-top:24px;break-inside:avoid}.report-signatures>div{min-height:120px;border:1px solid #d1ddd5;border-radius:6px;padding:8px;text-align:center;display:flex;flex-direction:column;align-items:center;gap:6px}`;

/** Pure helpers for the dashboard overview (dates are Dakar dates, i.e. UTC+0 all year). */
export const monthKey = (date: Date) => date.toISOString().slice(0, 7);
export const dayKey = (date: Date) => date.toISOString().slice(0, 10);

/** Months of the school year from its first month up to (and including) the current month. */
export function schoolYearMonths(start: Date, end: Date, now = new Date()) {
  const last = monthKey(now < end ? now : end);
  const months: string[] = [];
  const cursor = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1));
  while (monthKey(cursor) <= last && months.length < 24) {
    months.push(monthKey(cursor));
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  return months;
}

/** Net collections (payments − refunds) summed by key. */
export function netBy(keys: string[], payments: { amount: number; paymentDate: Date }[], refunds: { amount: number; refundedOn: Date }[], key: (date: Date) => string) {
  const totals = new Map(keys.map(k => [k, 0]));
  for (const p of payments) { const k = key(p.paymentDate); if (totals.has(k)) totals.set(k, totals.get(k)! + p.amount); }
  for (const r of refunds) { const k = key(r.refundedOn); if (totals.has(k)) totals.set(k, totals.get(k)! - r.amount); }
  return keys.map(k => ({ key: k, amount: Math.round(totals.get(k)!) }));
}

/** Pupils split by regime: preschool day pupils, elementary day pupils, boarders (any class). */
export function regimeSplit(rows: { isBoarder: boolean; program: string | null }[]) {
  const split = { preschool: 0, elementary: 0, boarders: 0 };
  for (const row of rows) {
    if (row.isBoarder) split.boarders++;
    else if (row.program === 'PRESCHOOL') split.preschool++;
    else split.elementary++;
  }
  return split;
}

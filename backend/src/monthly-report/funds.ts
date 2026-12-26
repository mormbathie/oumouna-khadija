import { BadRequestException } from '@nestjs/common';

// The pots of the monthly report, read from the school's own kinds of invoices; the cash book's other
// income and expenses, and the salaries, are booked to a pot too.
export const FUNDS = [
  { key: 'MENSUALITES', label: 'Mensualités' },
  { key: 'INSCRIPTIONS', label: 'Inscriptions' },
  { key: 'CANTINE', label: 'Cantine' },
  { key: 'UNIFORMES', label: 'Uniformes' },
  { key: 'TRANSPORT', label: 'Transport' },
  { key: 'AUTRES', label: 'Autres' },
] as const;
export type FundKey = (typeof FUNDS)[number]['key'];
export const FUND_KEYS = FUNDS.map(fund => fund.key) as readonly string[];
export const fundLabel = (key: string) => FUNDS.find(fund => fund.key === key)?.label || key;
/** An expense with no pot comes out of the general pot (tuition); an income with no pot goes to "Autres". */
export const DEFAULT_EXPENSE_FUND: FundKey = 'MENSUALITES';
export const DEFAULT_INCOME_FUND: FundKey = 'AUTRES';

export function checkFund(value: unknown, optional = true): FundKey | null {
  if ((value === undefined || value === null || value === '') && optional) return null;
  if (typeof value !== 'string' || !FUND_KEYS.includes(value)) throw new BadRequestException('Caisse du bilan inconnue.');
  return value as FundKey;
}

/** Pot of a family payment, from the kind of invoice it pays. */
export function invoiceFund(type: string): FundKey {
  switch (type) {
    case 'TUITION': return 'MENSUALITES';
    case 'REGISTRATION': return 'INSCRIPTIONS';
    case 'CANTEEN': return 'CANTINE';
    case 'UNIFORM': return 'UNIFORMES';
    case 'TRANSPORT': return 'TRANSPORT';
    default: return 'AUTRES';
  }
}

export const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
export function checkMonth(value: unknown, label = 'Mois'): string {
  if (typeof value !== 'string' || !MONTH.test(value)) throw new BadRequestException(`${label} requis au format AAAA-MM.`);
  return value;
}
export const monthStart = (month: string) => new Date(`${month}-01T00:00:00Z`);
export const monthEnd = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1) - 1);
export const nextMonth = (month: string) => { const [y, m] = month.split('-').map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`; };
export const monthOf = (date: Date) => date.toISOString().slice(0, 7); // Dakar is UTC all year.
/** Months from `first` to `last`, both included. */
export function monthsBetween(first: string, last: string) {
  const months: string[] = [];
  for (let month = first, guard = 0; month <= last && guard < 36; month = nextMonth(month), guard++) months.push(month);
  return months;
}
const MONTH_NAMES = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
export const monthName = (month: string) => `${MONTH_NAMES[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;

/** On time, a late payment for a past month ("P TARD"), or an advance on a coming month. */
export function timing(served: string | null | undefined, reportMonth: string): 'CURRENT' | 'LATE' | 'ADVANCE' {
  if (!served || !MONTH.test(served) || served === reportMonth) return 'CURRENT';
  return served < reportMonth ? 'LATE' : 'ADVANCE';
}

/** Salary due for a month: the latest rate that applies, or nothing outside the employment period. */
export function salaryDue(employee: { startMonth: string; endMonth: string | null; rates: { fromMonth: string; amount: number }[] }, month: string) {
  if (month < employee.startMonth || (employee.endMonth && month > employee.endMonth)) return 0;
  const rate = [...employee.rates].filter(item => item.fromMonth <= month).sort((a, b) => b.fromMonth.localeCompare(a.fromMonth))[0];
  return rate?.amount || 0;
}

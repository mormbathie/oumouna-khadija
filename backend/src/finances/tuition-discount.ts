/** Yearly discount on monthly tuition: applied to every monthly invoice of the school year. */
export type YearDiscount = { amount: number; type: string; reason: string | null; approvedById: string | null; approvedByName: string | null; updatedAt: Date };

/**
 * Net monthly amount for a pupil with (or without) a yearly discount. `exempt` is true when the
 * discount covers the whole monthly fee: no monthly invoice is created then.
 */
export function discountedTuition(gross: number, discount?: YearDiscount | null) {
  const amount = Math.min(Math.max(0, Number(discount?.amount || 0)), gross);
  if (!discount || amount <= 0) return { amount: gross, exempt: false, fields: {} };
  return {
    amount: gross - amount, exempt: amount >= gross,
    fields: { grossAmount: gross, discountAmount: amount, discountType: discount.type, discountReason: discount.reason, discountApprovedAt: discount.updatedAt, discountApprovedById: discount.approvedById, discountApprovedByName: discount.approvedByName },
  };
}

type Tx = { invoice: { findMany: (args: any) => Promise<any[]>; update: (args: any) => Promise<any> } };

/**
 * Puts a yearly discount (or none) on the pupil's monthly invoices of that year that can still change:
 * not cancelled, no discount refund recorded, not already settled, and never below what was paid
 * (those are kept as they are and listed). `onlyWithoutDiscount` leaves invoices that carry their own discount.
 */
export async function applyYearDiscountToInvoices(tx: Tx, params: { studentId: string; academicYearId: string; discount: YearDiscount | null; onlyWithoutDiscount?: boolean }) {
  const invoices = await tx.invoice.findMany({ where: { studentId: params.studentId, academicYearId: params.academicYearId, type: 'TUITION', cancelledAt: null, discountRefundedAmount: 0, ...(params.onlyWithoutDiscount ? { discountAmount: 0 } : {}) }, orderBy: [{ billingMonth: 'asc' }, { createdAt: 'asc' }] });
  const changed: { invoiceNumber: string; billingMonth: string | null; previousAmount: number; amount: number }[] = [];
  const kept: { invoiceNumber: string; billingMonth: string | null; reason: string }[] = [];
  for (const invoice of invoices) {
    const previousDiscount = Number(invoice.discountAmount || 0);
    const grossAmount = Number(invoice.grossAmount ?? invoice.amount + previousDiscount);
    if (grossAmount <= 0) continue;
    const priced = discountedTuition(grossAmount, params.discount);
    const discountAmount = Number((priced.fields as any).discountAmount || 0);
    if (discountAmount === previousDiscount) continue;
    if (!(invoice.balance > 0 || invoice.paidAmount === 0)) { kept.push({ invoiceNumber: invoice.invoiceNumber, billingMonth: invoice.billingMonth, reason: 'déjà réglée' }); continue; }
    if (invoice.paidAmount > priced.amount) { kept.push({ invoiceNumber: invoice.invoiceNumber, billingMonth: invoice.billingMonth, reason: 'déjà payée au-delà du montant réduit' }); continue; }
    const balance = priced.amount - invoice.paidAmount;
    await tx.invoice.update({ where: { id: invoice.id }, data: {
      grossAmount, amount: priced.amount, balance,
      discountAmount, discountType: null, discountReason: null, discountApprovedAt: null, discountApprovedById: null, discountApprovedByName: null, ...priced.fields,
      status: balance <= 0 ? 'PAID' : invoice.paidAmount > 0 ? 'PARTIAL' : 'UNPAID',
    } });
    changed.push({ invoiceNumber: invoice.invoiceNumber, billingMonth: invoice.billingMonth, previousAmount: invoice.amount, amount: priced.amount });
  }
  return { changed, kept };
}

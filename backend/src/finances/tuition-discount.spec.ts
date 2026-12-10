import { applyYearDiscountToInvoices, discountedTuition } from './tuition-discount';

const discount = { amount: 10000, type: 'SOCIAL_CASE', reason: 'Fratrie', approvedById: 'd1', approvedByName: 'Directeur', updatedAt: new Date('2026-12-10') };

describe('discountedTuition', () => {
  it('bills the reduced amount and keeps the normal price', () => {
    expect(discountedTuition(25000, discount)).toMatchObject({ amount: 15000, exempt: false, fields: { grossAmount: 25000, discountAmount: 10000, discountType: 'SOCIAL_CASE' } });
  });
  it('exempts the pupil when the discount covers the whole month', () => {
    expect(discountedTuition(8000, discount)).toMatchObject({ amount: 0, exempt: true });
  });
  it('changes nothing without a discount', () => {
    expect(discountedTuition(25000, null)).toEqual({ amount: 25000, exempt: false, fields: {} });
  });
});

describe('applyYearDiscountToInvoices', () => {
  const invoice = (over: any) => ({ id: over.invoiceNumber, billingMonth: '2026-11', amount: 25000, grossAmount: null, discountAmount: 0, paidAmount: 0, balance: 25000, ...over });
  const tx = (rows: any[]) => ({ invoice: { findMany: jest.fn(async () => rows), update: jest.fn(async () => ({})) } });

  it('reduces open invoices and leaves settled or overpaid ones', async () => {
    const db = tx([
      invoice({ invoiceNumber: 'OPEN' }),
      invoice({ invoiceNumber: 'PARTIAL', paidAmount: 5000, balance: 20000 }),
      invoice({ invoiceNumber: 'PAID', paidAmount: 25000, balance: 0 }),
      invoice({ invoiceNumber: 'OVERPAID', paidAmount: 20000, balance: 5000 }),
    ]);
    const result = await applyYearDiscountToInvoices(db, { studentId: 's', academicYearId: 'y', discount });
    expect(result.changed.map(row => row.invoiceNumber)).toEqual(['OPEN', 'PARTIAL']);
    expect(result.kept.map(row => row.invoiceNumber)).toEqual(['PAID', 'OVERPAID']);
    expect(db.invoice.update).toHaveBeenCalledWith({ where: { id: 'PARTIAL' }, data: expect.objectContaining({ amount: 15000, balance: 10000, grossAmount: 25000, discountAmount: 10000, status: 'PARTIAL' }) });
  });

  it('brings open invoices back to the normal price when the discount is removed', async () => {
    const db = tx([invoice({ invoiceNumber: 'OPEN', amount: 15000, grossAmount: 25000, discountAmount: 10000, balance: 15000 })]);
    const result = await applyYearDiscountToInvoices(db, { studentId: 's', academicYearId: 'y', discount: null });
    expect(result.changed).toEqual([{ invoiceNumber: 'OPEN', billingMonth: '2026-11', previousAmount: 15000, amount: 25000 }]);
    expect(db.invoice.update).toHaveBeenCalledWith({ where: { id: 'OPEN' }, data: expect.objectContaining({ amount: 25000, balance: 25000, discountAmount: 0, discountType: null }) });
  });
});

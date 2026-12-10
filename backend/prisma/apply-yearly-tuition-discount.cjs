const { PrismaClient } = require('@prisma/client');
const { applyYearDiscountToInvoices } = require('../dist/src/finances/tuition-discount');

// One-off (2026-12-10): discounts become yearly. Every pupil whose monthly invoice of the current
// school year carries a discount receives a yearly discount equal to the discount of their most recent
// discounted monthly invoice. It is then put on their other monthly invoices of the year that have no
// discount yet and are not settled (an invoice already paid beyond the reduced amount is left as is);
// every future monthly invoice is created with it. A discount on registration alone changes nothing.
// DRY_RUN=1 prints the changes without writing.
const prisma = new PrismaClient();
const NAME = '20261210_yearly_tuition_discount';
const DRY_RUN = process.env.DRY_RUN === '1';

(async () => {
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "_AppDataMigration" ("name" TEXT PRIMARY KEY, "appliedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
  if ((await prisma.$queryRawUnsafe('SELECT "name" FROM "_AppDataMigration" WHERE "name" = $1', NAME)).length) return;
  const result = await prisma.$transaction(async tx => {
    const discounted = await tx.invoice.findMany({
      where: { type: 'TUITION', cancelledAt: null, discountAmount: { gt: 0 }, academicYear: { isCurrent: true } },
      orderBy: [{ billingMonth: 'desc' }, { createdAt: 'desc' }],
      include: { student: { select: { matricule: true, firstName: true, lastName: true } } },
    });
    const latest = new Map();
    for (const invoice of discounted) if (!latest.has(invoice.studentId)) latest.set(invoice.studentId, invoice);
    const rows = [];
    for (const invoice of latest.values()) {
      const exists = await tx.tuitionDiscount.findUnique({ where: { studentId_academicYearId: { studentId: invoice.studentId, academicYearId: invoice.academicYearId } } });
      if (exists) continue;
      const discount = { amount: Number(invoice.discountAmount), type: invoice.discountType || 'DISCOUNT', reason: invoice.discountReason, approvedById: invoice.discountApprovedById, approvedByName: invoice.discountApprovedByName, updatedAt: invoice.discountApprovedAt || new Date() };
      const row = { matricule: invoice.student.matricule, name: `${invoice.student.firstName} ${invoice.student.lastName}`, amount: discount.amount, from: invoice.billingMonth || invoice.invoiceNumber, changed: [], kept: [] };
      if (!DRY_RUN) {
        await tx.tuitionDiscount.create({ data: { studentId: invoice.studentId, academicYearId: invoice.academicYearId, amount: discount.amount, type: discount.type, reason: discount.reason, source: 'CONVERTED', approvedById: discount.approvedById, approvedByName: discount.approvedByName } });
        const applied = await applyYearDiscountToInvoices(tx, { studentId: invoice.studentId, academicYearId: invoice.academicYearId, discount, onlyWithoutDiscount: true });
        row.changed = applied.changed; row.kept = applied.kept;
        await tx.businessAudit.create({ data: { action: 'TUITION_YEAR_DISCOUNT_SET', entityId: invoice.studentId, actorId: 'system', actorName: 'Conversion automatique', actorRole: 'ADMIN',
          reason: 'Réduction rendue valable pour toute l’année scolaire (montant de la dernière mensualité réduite).',
          details: JSON.stringify({ source: 'CONVERTED', fromInvoice: invoice.invoiceNumber, billingMonth: invoice.billingMonth, amount: discount.amount, type: discount.type, changedInvoices: applied.changed, keptInvoices: applied.kept }) } });
      }
      rows.push(row);
    }
    if (!DRY_RUN) await tx.$executeRawUnsafe('INSERT INTO "_AppDataMigration" ("name") VALUES ($1)', NAME);
    return rows;
  }, { timeout: 120000 });
  for (const row of result) console.log(`  ${row.matricule} ${row.name} : −${row.amount} F par mois (depuis ${row.from}) ; mensualités ajustées ${row.changed.length}, laissées ${row.kept.length}`);
  console.log(`${DRY_RUN ? '[simulation] ' : ''}Réductions annuelles créées : ${result.length}.`);
})().finally(() => prisma.$disconnect()).catch(error => { console.error(error); process.exit(1); });

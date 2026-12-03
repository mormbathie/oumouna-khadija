const { PrismaClient } = require('@prisma/client');
const { setFeeGrid, schoolFees } = require('../dist/src/school/school-options');

// One-off (2026-12-03): December 2026 monthly invoices of boarders that carry an approved discount
// were never repriced (a discounted invoice is left as billed) and kept a stale gross amount
// (100 000 for a girl, 97 000 for a boy instead of 94 000 / 91 000). The gross amount is set to the
// boarding tariff and the approved discount amount is kept; an invoice already paid beyond the new
// net amount is left untouched. DRY_RUN=1 prints the changes without writing.
const prisma = new PrismaClient();
const NAME = '20261203_boarder_discounted_tuition_gross';
const FROM_MONTH = '2026-12';
const DRY_RUN = process.env.DRY_RUN === '1';

(async () => {
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "_AppDataMigration" ("name" TEXT PRIMARY KEY, "appliedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
  if ((await prisma.$queryRawUnsafe('SELECT "name" FROM "_AppDataMigration" WHERE "name" = $1', NAME)).length) return;
  setFeeGrid(await prisma.feeGridItem.findMany());
  const result = await prisma.$transaction(async tx => {
    const invoices = await tx.invoice.findMany({
      where: { type: 'TUITION', cancelledAt: null, billingMonth: { gte: FROM_MONTH }, discountAmount: { gt: 0 }, academicYear: { isCurrent: true }, student: { isBoarder: true } },
      include: { student: { include: { enrollments: { where: { academicYear: { isCurrent: true } }, include: { classroom: true } } } } },
    });
    const changes = [], kept = [];
    for (const invoice of invoices) {
      const enrollment = invoice.student.enrollments[0];
      if (!enrollment) continue;
      const grossAmount = schoolFees(invoice.student, enrollment.classroom).monthlyTuition;
      const previousGross = invoice.grossAmount ?? invoice.amount + Number(invoice.discountAmount || 0);
      if (grossAmount === previousGross) continue;
      const discount = Number(invoice.discountAmount || 0);
      const amount = grossAmount - discount;
      if (amount < 0 || amount < invoice.paidAmount) { kept.push(invoice.invoiceNumber); continue; }
      const balance = amount - invoice.paidAmount;
      changes.push({ matricule: invoice.student.matricule, billingMonth: invoice.billingMonth, previousGross, grossAmount, discount, previousAmount: invoice.amount, amount });
      if (DRY_RUN) continue;
      await tx.invoice.update({ where: { id: invoice.id }, data: { grossAmount, amount, balance, status: balance <= 0 ? 'PAID' : invoice.paidAmount > 0 ? 'PARTIAL' : 'UNPAID' } });
      await tx.businessAudit.create({ data: { action: 'TUITION_OPTIONS_ADJUSTED', entityId: invoice.id, actorId: 'system', actorName: 'Correction automatique', actorRole: 'ADMIN',
        reason: 'Mensualité d’un interne ramenée au tarif de l’internat (91 000 garçon / 94 000 fille) ; la réduction validée est conservée.',
        details: JSON.stringify({ studentId: invoice.studentId, invoiceNumber: invoice.invoiceNumber, billingMonth: invoice.billingMonth, previousGross, grossAmount, discountAmount: discount, previousAmount: invoice.amount, amount, paidAmount: invoice.paidAmount, balance }) } });
    }
    if (!DRY_RUN) await tx.$executeRawUnsafe('INSERT INTO "_AppDataMigration" ("name") VALUES ($1)', NAME);
    return { changes, kept };
  }, { timeout: 60000 });
  for (const c of result.changes) console.log(`  ${c.matricule} ${c.billingMonth} : brut ${c.previousGross} → ${c.grossAmount}, remise ${c.discount}, net ${c.previousAmount} → ${c.amount}`);
  console.log(`${DRY_RUN ? '[simulation] ' : ''}Mensualités d’internes avec remise corrigées : ${result.changes.length} ; non modifiées (déjà payées au-delà) : ${result.kept.length}.`);
})().finally(() => prisma.$disconnect()).catch(error => { console.error(error); process.exit(1); });

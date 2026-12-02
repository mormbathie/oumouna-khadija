const { PrismaClient } = require('@prisma/client');
const { setFeeGrid } = require('../dist/src/school/school-options');
const { syncOpenTuition } = require('../dist/src/finances/tuition-sync');

// One-off (2026-12-02): December preschool monthly invoices were generated before the pupils'
// options (transport, canteen, snack…) were updated, and the update did not reprice them.
// Open preschool monthly invoices from December 2026 are recomputed from the current options;
// an approved discount keeps its amount and a month paid beyond the new amount is left untouched.
const prisma = new PrismaClient();
const NAME = '20261202_preschool_tuition_from_current_options';
const FROM_MONTH = '2026-12';

(async () => {
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "_AppDataMigration" ("name" TEXT PRIMARY KEY, "appliedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
  if ((await prisma.$queryRawUnsafe('SELECT "name" FROM "_AppDataMigration" WHERE "name" = $1', NAME)).length) return;
  setFeeGrid(await prisma.feeGridItem.findMany());
  const result = await prisma.$transaction(async tx => {
    const enrollments = await tx.enrollment.findMany({
      where: { status: 'REGISTERED', classroom: { program: 'PRESCHOOL' },
        student: { invoices: { some: { type: 'TUITION', cancelledAt: null, billingMonth: { gte: FROM_MONTH } } } } },
      include: { student: true, classroom: true },
    });
    const changes = [], kept = [];
    for (const enrollment of enrollments) {
      const outcome = await syncOpenTuition(tx, { studentId: enrollment.studentId, academicYearId: enrollment.academicYearId,
        profile: enrollment.student, classroom: enrollment.classroom, fromMonth: FROM_MONTH,
        actor: { id: 'system', name: 'Correction automatique', role: 'ADMIN' },
        reason: 'Mensualité du préscolaire recalculée avec les options actuelles de l’élève (transport, cantine, goûter…).' });
      changes.push(...outcome.changes.map(change => ({ matricule: enrollment.student.matricule, ...change })));
      kept.push(...outcome.kept);
    }
    await tx.$executeRawUnsafe('INSERT INTO "_AppDataMigration" ("name") VALUES ($1)', NAME);
    return { changes, kept };
  }, { timeout: 60000 });
  for (const change of result.changes) console.log(`  ${change.matricule} ${change.billingMonth} : ${change.previousAmount} → ${change.amount}`);
  console.log(`Mensualités du préscolaire recalculées : ${result.changes.length} ; déjà payées au-delà du nouveau montant (non modifiées) : ${result.kept.length}.`);
})().finally(() => prisma.$disconnect()).catch(error => { console.error(error); process.exit(1); });

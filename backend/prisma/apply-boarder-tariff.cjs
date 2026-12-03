const { PrismaClient } = require('@prisma/client');
const { setFeeGrid, BOARDING_PROGRAMS } = require('../dist/src/school/school-options');
const { syncOpenTuition } = require('../dist/src/finances/tuition-sync');
const { syncRegistrationInvoice } = require('../dist/src/finances/registration-sync');

// One-off (2026-12-03): a boarder ("interne") pays the boarding price list whatever the class
// (registration 160 000, renewal per the boarding grid, monthly 91 000 for a boy / 94 000 for a girl).
// Boarders enrolled in a preschool (non-boarding) class were billed from their class: their
// registration invoice and open monthly invoices from December 2026 are repriced. Invoices with an
// approved monthly discount and amounts already paid beyond the new total are left untouched.
const prisma = new PrismaClient();
const NAME = '20261203_boarders_pay_boarding_tariff';
const FROM_MONTH = '2026-12';
const actor = { id: 'system', name: 'Correction automatique', role: 'ADMIN' };

(async () => {
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "_AppDataMigration" ("name" TEXT PRIMARY KEY, "appliedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
  if ((await prisma.$queryRawUnsafe('SELECT "name" FROM "_AppDataMigration" WHERE "name" = $1', NAME)).length) return;
  setFeeGrid(await prisma.feeGridItem.findMany());
  const result = await prisma.$transaction(async tx => {
    const enrollments = await tx.enrollment.findMany({
      where: { status: 'REGISTERED', academicYear: { isCurrent: true }, classroom: { program: { notIn: BOARDING_PROGRAMS } },
        student: { isBoarder: true, status: 'ACTIVE', departure: { is: null } } },
      include: { student: true, classroom: true },
    });
    const changes = [], kept = [];
    for (const enrollment of enrollments) {
      const profile = { ...enrollment.student, registrationKind: enrollment.registrationKind === 'RENEWAL' ? 'RENEWAL' : 'NEW' };
      const registration = await syncRegistrationInvoice(tx, { studentId: enrollment.studentId, academicYearId: enrollment.academicYearId,
        current: profile, next: profile, previousClass: enrollment.classroom, classroom: enrollment.classroom, strict: false });
      if (registration.changed) {
        await tx.businessAudit.create({ data: { action: 'REGISTRATION_BOARDER_TARIFF', entityId: enrollment.studentId, actorId: actor.id, actorName: actor.name, actorRole: actor.role,
          reason: 'Inscription d’un interne recalculée au tarif de l’internat.', details: JSON.stringify(registration.changed) } });
        changes.push({ matricule: enrollment.student.matricule, billingMonth: 'inscription', ...registration.changed });
      }
      const monthly = await syncOpenTuition(tx, { studentId: enrollment.studentId, academicYearId: enrollment.academicYearId,
        profile, classroom: enrollment.classroom, fromMonth: FROM_MONTH, actor,
        reason: 'Mensualité d’un interne recalculée au tarif de l’internat (91 000 garçon / 94 000 fille).' });
      changes.push(...monthly.changes.map(change => ({ matricule: enrollment.student.matricule, ...change })));
      kept.push(...registration.kept, ...monthly.kept);
    }
    await tx.$executeRawUnsafe('INSERT INTO "_AppDataMigration" ("name") VALUES ($1)', NAME);
    return { changes, kept };
  }, { timeout: 60000 });
  for (const change of result.changes) console.log(`  ${change.matricule} ${change.billingMonth} : ${change.previousAmount} → ${change.amount}`);
  console.log(`Internes hors classe d’internat recalculés : ${result.changes.length} facture(s) ; non modifiées (remise ou déjà payées au-delà) : ${result.kept.length}.`);
})().finally(() => prisma.$disconnect()).catch(error => { console.error(error); process.exit(1); });

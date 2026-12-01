const { PrismaClient } = require('@prisma/client');
const { schoolFees, setFeeGrid } = require('../dist/src/school/school-options');

// One-off (2026-12-01): price lists from the 2026-2027 information sheets.
// 1. Seeds the fee grid of each programme that has none yet (the administrator edits it afterwards).
// 2. Boarding monthly invoices were billed 91 000 F (already the full fiche total) PLUS taekwondo,
//    pharmacy kit and hair care: they are brought back to the grid amount (91 000 boys / 94 000 girls),
//    only for undiscounted invoices that still match the former computation and never below what was paid.
const prisma = new PrismaClient();
const SEED = '20261201_fee_grid_from_information_sheets';
const FIX = '20261201_boarding_tuition_from_fee_grid';

const line = (kind, label, amount, extra = {}) => ({ kind, label, amount, mode: 'INCLUDED', gender: null, optionKey: null, ...extra });
const boarding = [
  line('REGISTRATION', 'Droits d’inscription', 80000),
  line('REGISTRATION', 'Uniforme', 25000),
  line('REGISTRATION', 'Cotisation lit et drap', 30000),
  line('REGISTRATION', 'Inscription taekwondo', 5000),
  line('REGISTRATION', 'Goûter', 10000),
  line('REGISTRATION', 'Kimono', 10000),
  line('RENEWAL', 'Frais généraux', 25000),
  line('RENEWAL', 'Tenue de sport', 10000),
  line('RENEWAL', 'Uniforme', 25000),
  line('MONTHLY', 'Scolarité + cantine', 75000),
  line('MONTHLY', 'Taekwondo', 4000, { optionKey: 'karate' }),
  line('MONTHLY', 'Goûter', 10000, { optionKey: 'eveningClasses' }),
  line('MONTHLY', 'Boîte à pharmacie', 2000, { optionKey: 'pharmacyKit' }),
  line('MONTHLY', 'Soin capillaire', 3000, { optionKey: 'hairCare', gender: 'FEMALE' }),
];
const preschool = [
  line('REGISTRATION', 'Droits d’inscription', 15000),
  line('REGISTRATION', 'Uniforme', 20000),
  line('REGISTRATION', 'Tenue de sport', 8000),
  line('RENEWAL', 'Droits d’inscription', 15000),
  line('RENEWAL', 'Uniforme', 20000),
  line('RENEWAL', 'Tenue de sport', 8000),
  line('MONTHLY', 'Mensualité', 12000),
  line('MONTHLY', 'Transport', 12000, { mode: 'OPTIONAL', optionKey: 'transport' }),
  line('MONTHLY', 'Goûter', 10000, { mode: 'OPTIONAL', optionKey: 'eveningClasses' }),
  line('MONTHLY', 'Cantine', 12000, { mode: 'OPTIONAL', optionKey: 'supplies' }),
  // Already chosen by some preschool families: kept as options so their bills do not change.
  line('MONTHLY', 'Boîte à pharmacie', 2000, { mode: 'OPTIONAL', optionKey: 'pharmacyKit' }),
  line('MONTHLY', 'Soin capillaire', 3000, { mode: 'OPTIONAL', optionKey: 'hairCare', gender: 'FEMALE' }),
];
const GRIDS = { FRANCO_ARAB_BOARDING: boarding, DAARA_BOARDING: boarding, PRESCHOOL: preschool };

const applied = async name => (await prisma.$queryRawUnsafe('SELECT "name" FROM "_AppDataMigration" WHERE "name" = $1', name)).length > 0;

(async () => {
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "_AppDataMigration" ("name" TEXT PRIMARY KEY, "appliedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
  if (!(await applied(SEED))) {
    await prisma.$transaction(async tx => {
      for (const [program, lines] of Object.entries(GRIDS)) {
        if (await tx.feeGridItem.count({ where: { program } })) continue;
        await tx.feeGridItem.createMany({ data: lines.map((item, sortOrder) => ({ ...item, program, sortOrder })) });
      }
      await tx.$executeRawUnsafe('INSERT INTO "_AppDataMigration" ("name") VALUES ($1)', SEED);
    });
    console.log('Grille tarifaire initialisée depuis les fiches de renseignements 2026-2027.');
  }
  if (await applied(FIX)) return;
  const grid = await prisma.feeGridItem.findMany();
  const result = await prisma.$transaction(async tx => {
    const invoices = await tx.invoice.findMany({
      where: { type: 'TUITION', cancelledAt: null, discountAmount: 0, student: { enrollments: { some: { classroom: { program: { in: ['FRANCO_ARAB_BOARDING', 'DAARA_BOARDING'] } } } } } },
      include: { student: { include: { enrollments: { include: { classroom: true } } } } },
    });
    let corrected = 0, paidSkipped = 0;
    for (const invoice of invoices) {
      const enrollment = invoice.student.enrollments.find(row => row.academicYearId === invoice.academicYearId);
      if (!enrollment || !['FRANCO_ARAB_BOARDING', 'DAARA_BOARDING'].includes(enrollment.classroom.program)) continue;
      setFeeGrid([]);
      const former = schoolFees(invoice.student, enrollment.classroom).monthlyTuition;
      setFeeGrid(grid);
      const expected = schoolFees(invoice.student, enrollment.classroom).monthlyTuition;
      if (invoice.amount !== former || expected >= invoice.amount) continue;
      if (expected < invoice.paidAmount) { paidSkipped++; continue; }
      const balance = expected - invoice.paidAmount;
      await tx.invoice.update({ where: { id: invoice.id }, data: { amount: expected, balance, status: balance <= 0 ? 'PAID' : invoice.paidAmount > 0 ? 'PARTIAL' : 'UNPAID' } });
      await tx.businessAudit.create({ data: { action: 'TUITION_FEE_GRID_CORRECTED', entityId: invoice.id, actorId: 'system', actorName: 'Correction automatique', actorRole: 'ADMIN',
        reason: 'Mensualité d’internat alignée sur la fiche 2026-2027 (91 000 F garçons, 94 000 F filles).',
        details: JSON.stringify({ invoiceNumber: invoice.invoiceNumber, previousAmount: invoice.amount, amount: expected, previousBalance: invoice.balance, balance }) } });
      corrected++;
    }
    await tx.$executeRawUnsafe('INSERT INTO "_AppDataMigration" ("name") VALUES ($1)', FIX);
    return { corrected, paidSkipped };
  }, { timeout: 60000 });
  console.log(`Mensualités d’internat corrigées : ${result.corrected} ; déjà payées au-delà du nouveau montant (non modifiées) : ${result.paidSkipped}.`);
})().finally(() => prisma.$disconnect()).catch(error => { console.error(error); process.exit(1); });

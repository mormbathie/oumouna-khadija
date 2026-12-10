#!/bin/sh
# Brings a database to the schema of this version (startup, and a backup being restored).
# Uses DATABASE_URL; every step is idempotent.
set -e
node prisma/apply-financial-options.cjs
npx --no-install prisma db push --skip-generate
node prisma/apply-user-roles.cjs
node prisma/apply-class-fees.cjs
node prisma/apply-snack-registration-fix.cjs
node prisma/apply-boarder-flag.cjs
node prisma/apply-fee-grid.cjs
node prisma/apply-tuition-options-fix.cjs
node prisma/apply-boarder-tariff.cjs
node prisma/apply-boarder-discounted-tuition.cjs
node prisma/apply-yearly-tuition-discount.cjs

const { PrismaClient } = require('@prisma/client');

// Accounts created before multi-role support: their role list starts with their single role.
// Idempotent: only accounts whose list is still empty are filled; Keycloak stays the reference
// and the list is refreshed at every sync of the users page.
const prisma = new PrismaClient();
(async () => {
  const count = await prisma.$executeRawUnsafe(`UPDATE "User" SET "roles" = ARRAY["role"::text] WHERE cardinality("roles") = 0`);
  if (count) console.log(`Rôles des comptes initialisés : ${count}.`);
})().finally(() => prisma.$disconnect()).catch(error => { console.error(error); process.exit(1); });

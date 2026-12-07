const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const ExcelJS = require('exceljs');
const { PrismaClient } = require('@prisma/client');
const { CashbookService } = require('../dist/src/cashbook/cashbook.service');

(async () => {
  if (!process.env.DATABASE_URL?.includes('_test')) throw Error('Isolated test database required');
  const db = new PrismaClient();
  const service = new CashbookService(db);
  const tag = 'QA-CB-' + randomUUID().slice(0, 8);
  const actor = { userId: 'qa-dir', username: 'qa', firstName: 'QA', lastName: 'Directeur', roles: ['DIRECTEUR'] };
  const categoryIds = [];
  try {
    const defaults = await service.categories();
    assert.ok(defaults.some(c => c.name === 'Salaires et primes' && c.direction === 'OUT'), 'default categories are created once');
    const category = await service.createCategory({ name: tag, direction: 'OUT', fields: [
      { label: 'Fournisseur', type: 'text', required: true },
      { label: 'Quantité', type: 'number' },
      { label: 'Payé par', type: 'select', options: ['Caisse', 'Directrice', ''] },
    ] }, actor);
    categoryIds.push(category.id);
    const [supplier, quantity, payer] = category.fields;
    assert.deepEqual(payer.options, ['Caisse', 'Directrice']);
    await assert.rejects(service.createCategory({ name: 'X', direction: 'SIDEWAYS' }, actor), /dépense ou d’une entrée/);
    await assert.rejects(service.createCategory({ name: 'X', direction: 'OUT', fields: [{ label: 'Choix', type: 'select', options: [] }] }, actor), /entre 1 et 30 choix/);

    const income = await service.createCategory({ name: tag + ' IN', direction: 'IN' }, actor);
    categoryIds.push(income.id);
    await assert.rejects(service.createEntry({ categoryId: category.id, amount: 5000, date: '2026-11-10', values: {} }, actor), /« Fournisseur » est obligatoire/);
    await assert.rejects(service.createEntry({ categoryId: category.id, amount: 5000, date: '2026-11-10', values: { [supplier.key]: 'A', [quantity.key]: 'abc' } }, actor), /doit être un nombre/);
    await assert.rejects(service.createEntry({ categoryId: category.id, amount: 5000, date: '2026-11-10', values: { [supplier.key]: 'A', [payer.key]: 'Voisin' } }, actor), /Choix invalide/);
    await assert.rejects(service.createEntry({ categoryId: category.id, amount: -1, date: '2026-11-10', values: { [supplier.key]: 'A' } }, actor), /Montant invalide/);
    await assert.rejects(service.createEntry({ categoryId: category.id, amount: 10, date: '2026-02-30', values: { [supplier.key]: 'A' } }, actor), /Date invalide/);

    const spent = await service.createEntry({ categoryId: category.id, amount: 15000, date: '2026-11-10', label: 'Craies et cahiers', paymentMethod: 'WAVE', values: { [supplier.key]: 'Librairie Sall', [quantity.key]: '12', [payer.key]: 'Caisse' } }, actor);
    assert.match(spent.number, /^DEP-2026-/);
    assert.deepEqual(spent.details.map(d => `${d.label}=${d.value}`), ['Fournisseur=Librairie Sall', 'Quantité=12', 'Payé par=Caisse']);
    await service.createEntry({ categoryId: category.id, amount: 5000, date: '2026-11-12', values: { [supplier.key]: 'B' } }, actor);
    const gift = await service.createEntry({ categoryId: income.id, amount: 50000, date: '2026-11-15', label: 'Don association' }, actor);
    assert.match(gift.number, /^ENT-2026-/);

    // Renaming a field later does not change what was recorded.
    await service.updateCategory(category.id, { fields: [{ ...supplier, label: 'Vendeur' }, quantity, payer] }, actor);
    const query = { from: '2026-11-01', to: '2026-11-30', categoryId: undefined };
    let book = await service.entries({ ...query, search: tag.slice(0, 0) });
    const mine = book.entries.filter(e => categoryIds.includes(e.categoryId));
    assert.equal(mine.length, 3);
    assert.equal(mine.find(e => e.id === spent.id).details[0].label, 'Fournisseur', 'entries keep the labels of their time');

    // Correcting an entry: same number, new values, who and when; the old values stay in the audit trail.
    const typo = await service.createEntry({ categoryId: income.id, amount: 4000, date: '2026-11-16', label: 'Vente tickets' }, actor);
    await assert.rejects(service.updateEntry(typo.id, {}, actor), /Aucune modification/);
    await assert.rejects(service.updateEntry(typo.id, { categoryId: category.id }, actor), /une dépense ne devient pas une entrée/);
    await assert.rejects(service.updateEntry(typo.id, { amount: 0 }, actor), /Montant invalide/);
    const fixed = await service.updateEntry(typo.id, { amount: 40000, label: 'Vente de tickets', date: '2026-11-17', paymentMethod: 'WAVE' }, actor);
    assert.equal(fixed.number, typo.number);
    assert.deepEqual([fixed.amount, fixed.label, fixed.paymentMethod, fixed.date.toISOString().slice(0, 10), fixed.editCount], [40000, 'Vente de tickets', 'WAVE', '2026-11-17', 1]);
    assert.ok(fixed.editedAt && fixed.editedByName);
    const trail = await db.businessAudit.findFirst({ where: { action: 'CASHBOOK_ENTRY_UPDATED', entityId: typo.id } });
    const change = JSON.parse(trail.details);
    assert.equal(change.before.amount, 4000); assert.equal(change.after.amount, 40000);
    assert.deepEqual(change.changed.sort(), ['amount', 'date', 'label', 'paymentMethod']);
    await service.cancelEntry(typo.id, 'Test terminé', actor);
    await assert.rejects(service.updateEntry(typo.id, { amount: 5 }, actor), /annulée ne se modifie plus/);
    await db.businessAudit.deleteMany({ where: { entityId: typo.id } });

    // Cancelling keeps the entry visible but out of the totals.
    await assert.rejects(service.cancelEntry(spent.id, '', actor), /motif/);
    await service.cancelEntry(spent.id, 'Saisie en double', actor);
    await assert.rejects(service.cancelEntry(spent.id, 'Encore', actor), /déjà annulée/);
    const filtered = await service.entries({ ...query, categoryId: category.id });
    assert.equal(filtered.totals.expense, 5000, 'cancelled entry is out of the totals');
    assert.equal((await service.entries({ ...query, categoryId: category.id, includeCancelled: 'true' })).entries.length, 2);
    const gifts = await service.entries({ ...query, categoryId: income.id });
    assert.deepEqual([gifts.totals.income, gifts.totals.net], [50000, 50000]);

    await service.updateCategory(category.id, { archived: true }, actor);
    await assert.rejects(service.createEntry({ categoryId: category.id, amount: 10, date: '2026-11-10', values: { [supplier.key]: 'A' } }, actor), /catégorie active/);

    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(await service.workbook({ ...query, categoryId: category.id }));
    const sheet = wb.worksheets[0];
    assert.equal(sheet.getRow(6).getCell(1).value, 'Date');
    assert.equal(sheet.getRow(7).getCell(9).value, 5000);
    assert.equal(sheet.getRow(9).getCell(1).value, 'TOTAL');
    console.log('PASS: cash book categories, custom fields, entries, cancellation, totals and Excel export');
  } finally {
    await db.cashbookEntry.deleteMany({ where: { categoryId: { in: categoryIds } } });
    await db.cashbookCategory.deleteMany({ where: { id: { in: categoryIds } } });
    await db.$disconnect();
  }
})().catch(error => { console.error(error); process.exit(1); });

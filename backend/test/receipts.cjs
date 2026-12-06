const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { ReceiptsService } = require('../dist/src/receipts/receipts.service');

(async () => {
  if (!process.env.DATABASE_URL?.includes('_test')) throw Error('Isolated test database required');
  const db = new PrismaClient();
  const service = new ReceiptsService(db);
  const tag = 'QAREC' + randomUUID().slice(0, 6);
  const made = { parents: [], students: [], users: [], years: [] };
  try {
    let year = await db.academicYear.findFirst({ where: { isCurrent: true } });
    if (!year) { year = await db.academicYear.create({ data: { name: tag, startDate: new Date('2026-09-01'), endDate: new Date('2027-07-31') } }); made.years.push(year.id); }
    const family = async (n) => {
      const parent = await db.parent.create({ data: { firstName: 'Parent' + n, lastName: tag, phone: `77${String(Date.now()).slice(-6)}${n}` } }); made.parents.push(parent.id);
      const student = await db.student.create({ data: { firstName: 'Enfant' + n, lastName: tag, gender: 'FEMALE', dateOfBirth: new Date('2018-01-01'), matricule: `${tag}-${n}`, parentId: parent.id } }); made.students.push(student.id);
      const invoice = await db.invoice.create({ data: { invoiceNumber: `FAC-${tag}-${n}`, studentId: student.id, academicYearId: year.id, title: 'Scolarité octobre', amount: 15000, paidAmount: 15000, balance: 0, status: 'PAID', dueDate: new Date('2026-10-05') } });
      const payment = await db.payment.create({ data: { paymentNumber: `REC-${tag}-${n}`, invoiceId: invoice.id, amount: 15000, paymentMethod: 'WAVE', paymentDate: new Date('2026-10-04T10:00:00Z') } });
      const user = await db.user.create({ data: { keycloakId: `kc-${tag}-${n}`, username: `${tag}-${n}`, email: `${tag}-${n}@parents.invalid`, firstName: 'Parent', lastName: tag, role: 'PARENT', parentId: parent.id } }); made.users.push(user.id);
      return { parent, student, invoice, payment, account: { userId: user.keycloakId, username: user.username, roles: ['PARENT'] } };
    };
    const a = await family(1), b = await family(2);

    // A parent gets the seal of their own child's receipt only.
    const seal = await service.seal(a.payment.id, a.account);
    assert.match(seal.code, new RegExp(`^${a.payment.id}\\.[A-Za-z0-9_-]{22}$`));
    assert.equal(seal.path, `/verifier/${seal.code}`);
    assert.equal(seal.stamp, null); assert.equal(seal.signerTitle, 'La Direction');
    await assert.rejects(service.seal(b.payment.id, a.account), /ne concerne pas vos enfants/);
    await assert.rejects(service.seal(a.payment.id, { userId: 'x', roles: ['ENSEIGNANT'] }), /Accès refusé/);
    assert.equal((await service.seal(b.payment.id, { userId: 'acc', roles: ['COMPTABLE'] })).code, await service.codeFor(b.payment.id));

    // The public check confirms the payment with little personal data.
    const check = await service.verify(seal.code);
    assert.deepEqual({ ...check, paymentDate: new Date(check.paymentDate).toISOString() }, { valid: true, cancelled: false, receiptNumber: `REC-${tag}-1`, paymentDate: '2026-10-04T10:00:00.000Z', amount: 15000, paymentMethod: 'WAVE', purpose: 'Scolarité octobre', invoiceNumber: `FAC-${tag}-1`, schoolYear: year.name, student: `Enfant1 ${tag[0]}.` });
    // Made-up or altered codes are not recognised.
    assert.deepEqual(await service.verify(`${b.payment.id}.${seal.code.split('.')[1]}`), { valid: false });
    assert.deepEqual(await service.verify(seal.code.slice(0, -1) + (seal.code.endsWith('A') ? 'B' : 'A')), { valid: false });
    assert.deepEqual(await service.verify('n-importe-quoi'), { valid: false });
    // A cancelled payment: no new receipt, and the check says so.
    await db.payment.update({ where: { id: a.payment.id }, data: { cancelledAt: new Date(), cancellationReason: 'test' } });
    assert.equal((await service.verify(seal.code)).cancelled, true);
    await assert.rejects(service.seal(a.payment.id, a.account), /annulé/);

    // Stamp and signature: images only, kept for every receipt.
    const admin = { userId: 'kc-admin', username: 'admin', firstName: 'Admin', roles: ['ADMIN'] };
    const previous = await service.stampSettings();
    await assert.rejects(service.saveStamp({ stamp: 'data:text/html;base64,PHNjcmlwdD4=' }, admin), /image PNG ou JPEG/);
    await assert.rejects(service.saveStamp({ stamp: 'data:image/png;base64,' + 'A'.repeat(800000) }, admin), /trop lourde/);
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
    const saved = await service.saveStamp({ stamp: png, signature: null, signerName: ' Mamadou Diallo ', signerTitle: '' }, admin);
    assert.deepEqual(saved, { stamp: png, signature: null, signerName: 'Mamadou Diallo', signerTitle: 'La Direction' });
    assert.equal((await service.seal(b.payment.id, b.account)).stamp, png);
    await service.saveStamp(previous, admin);
    console.log('receipts: ok');
  } finally {
    await db.payment.deleteMany({ where: { paymentNumber: { startsWith: `REC-${tag}` } } });
    await db.invoice.deleteMany({ where: { invoiceNumber: { startsWith: `FAC-${tag}` } } });
    await db.user.deleteMany({ where: { id: { in: made.users } } });
    await db.student.deleteMany({ where: { id: { in: made.students } } });
    await db.parent.deleteMany({ where: { id: { in: made.parents } } });
    await db.academicYear.deleteMany({ where: { id: { in: made.years } } });
    await db.$disconnect();
  }
})().catch(error => { console.error(error); process.exit(1); });

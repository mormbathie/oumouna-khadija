const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdtempSync, writeFileSync, readdirSync, existsSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { randomBytes } = require('node:crypto');
const { gzipSync } = require('node:zlib');
const { PrismaClient } = require('@prisma/client');
const { BackupsService } = require('../dist/src/backups/backups.service');

(async () => {
  // Use the newest PostgreSQL client tools installed (Ubuntu keeps several; an older pg_dump refuses a newer server).
  const versions = existsSync('/usr/lib/postgresql') ? readdirSync('/usr/lib/postgresql').filter(v => /^\d+$/.test(v)).sort((a, b) => b - a) : [];
  if (versions.length) process.env.PATH = `/usr/lib/postgresql/${versions[0]}/bin:${process.env.PATH}`;
  const original = process.env.DATABASE_URL;
  if (!original?.includes('_test')) throw Error('Isolated test database required');
  // The restore renames databases: work on a database of our own, never on the shared test database.
  const name = `ci_test_backups_${randomBytes(4).toString('hex')}`;
  const url = new URL(original); url.pathname = '/' + name;
  const admin = new URL(original); admin.pathname = '/postgres'; admin.search = '';
  const psql = (sql, database = admin.toString()) => execFileSync('psql', ['-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1', '-d', database, '-c', sql], { encoding: 'utf8' }).trim();
  psql(`CREATE DATABASE "${name}"`);
  process.env.DATABASE_URL = url.toString();
  process.env.RESTORE_POINTS_DIR = mkdtempSync(join(tmpdir(), 'restore-points-'));
  process.env.BACKUPS_SERVER_DIR = join(process.env.RESTORE_POINTS_DIR, 'absent');
  const scratch = mkdtempSync(join(tmpdir(), 'restore-files-'));
  let db;
  try {
    execFileSync('sh', ['prisma/apply-schema.sh'], { env: process.env, stdio: 'ignore' });
    db = new PrismaClient({ datasources: { db: { url: url.toString() } } });
    const parent = await db.parent.create({ data: { firstName: 'Moussa', lastName: 'Sauvegarde', phone: '770000001' } });
    const student = (firstName, matricule) => db.student.create({ data: { firstName, lastName: 'Sauvegarde', gender: 'MALE', dateOfBirth: new Date('2018-01-01'), matricule, parentId: parent.id } });
    await student('Ali', 'OK-T-0001'); await student('Omar', 'OK-T-0002');

    let password = 'bon-mot-de-passe';
    const auth = { directLogin: async (_username, given) => { if (given !== password) throw new Error('invalid_grant'); return {}; } };
    const service = new BackupsService(db, auth);
    const actor = { userId: 'kc-admin', username: 'admin', firstName: 'Admin', lastName: 'École', roles: ['ADMIN'] };

    // A copy of the data now, then something new happens.
    const point = await service.createPoint('manuelle');
    assert.match(point.id, /^point:manuelle-\d{8}T\d{6}Z\.sql\.gz$/);
    await student('Awa', 'OK-T-0003');
    let list = await service.list();
    assert.equal(list.serverAvailable, false);
    assert.deepEqual(list.backups.map(item => item.id), [point.id]);

    // Step 1 changes nothing for the users and compares.
    const check = await service.prepare({ id: point.id });
    assert.equal(check.backup.students, 2); assert.equal(check.current.students, 3);
    assert.equal(await db.student.count(), 3, 'nothing restored yet');
    assert.match(psql(`select count(*) from pg_database where datname like '${name}_tmp_%'`), /^1$/);
    assert.equal(psql(`select count(*) from pg_roles where rolname ~ '^restore_'`), '0', 'the loading role is removed');

    // Step 2 asks for the word and the password.
    await assert.rejects(service.restore(actor, { id: check.id, confirmation: 'oui', password }), /Tapez RESTAURER/);
    await assert.rejects(service.restore(actor, { id: check.id, confirmation: 'RESTAURER', password: 'faux' }), /Mot de passe incorrect/);
    await assert.rejects(service.restore(actor, { id: 'other', confirmation: 'RESTAURER', password }), /Vérifiez d’abord/);
    const done = await service.restore(actor, { id: check.id, confirmation: 'restaurer', password });
    assert.equal(done.restored, true);
    assert.deepEqual((await db.student.findMany({ orderBy: { matricule: 'asc' } })).map(row => row.firstName), ['Ali', 'Omar'], 'data of the copy');
    const audit = await db.businessAudit.findFirst({ where: { action: 'DATABASE_RESTORED' } });
    assert.equal(audit.actorName, 'Admin École');
    list = await service.list();
    assert.equal(list.previous.length, 1);
    assert.equal(list.previous[0].reason, 'Restauration');
    assert.equal(psql(`select datallowconn from pg_database where datname = '${list.previous[0].name}'`), 'f', 'the previous data are closed, kept as they were');
    assert.ok(readdirSync(process.env.RESTORE_POINTS_DIR).some(file => file.startsWith('avant-restauration-')), 'a copy was saved just before');

    // The restore can be undone: Awa comes back.
    await assert.rejects(service.undo(actor, { confirmation: 'RESTAURER', password }), /Tapez ANNULER/);
    await service.undo(actor, { confirmation: 'ANNULER', password });
    assert.equal(await db.student.count(), 3);
    assert.ok(await db.student.findFirst({ where: { firstName: 'Awa' } }));

    // A file that is not a plain backup is refused before anything runs.
    const evil = join(scratch, 'evil.sql');
    writeFileSync(evil, 'CREATE TABLE "Student" (id text);\n\\! touch /tmp/restore-should-not-exist\n');
    await assert.rejects(service.prepare({ file: evil, fileName: 'evil.sql' }), /commande non autorisée/);
    assert.equal(existsSync('/tmp/restore-should-not-exist'), false);
    const program = join(scratch, 'program.sql.gz');
    writeFileSync(program, gzipSync('CREATE TABLE x (a text);\nCOPY x FROM PROGRAM \'id\';\n'));
    await assert.rejects(service.prepare({ file: program, fileName: 'program.sql.gz' }), /commande non autorisée/);
    const role = join(scratch, 'role.sql');
    writeFileSync(role, 'CREATE TABLE x (a text);\nALTER ROLE postgres PASSWORD \'x\';\n');
    await assert.rejects(service.prepare({ file: role, fileName: 'role.sql' }), /ni compte ni base/);
    const other = join(scratch, 'other.sql');
    writeFileSync(other, 'CREATE TABLE something (a text);\n');
    await assert.rejects(service.prepare({ file: other, fileName: 'other.sql' }), /n’est pas une sauvegarde des données de l’école/);
    assert.equal(psql(`select count(*) from pg_database where datname like '${name}_tmp_%'`), '0', 'refused checks leave nothing behind');
    assert.equal(psql(`select count(*) from pg_roles where rolname ~ '^restore_'`), '0');
    assert.equal(await db.student.count(), 3, 'the data in use never changed');

    // An uploaded server-style backup (pg_dump of PostgreSQL 16, gzip) goes through.
    const uploaded = join(scratch, 'upload.sql.gz');
    writeFileSync(uploaded, gzipSync(execFileSync('pg_dump', ['-d', (() => { const u = new URL(url.toString()); u.search = ''; return u.toString(); })()])));
    const second = await service.prepare({ file: uploaded, fileName: 'upload.sql.gz' });
    assert.equal(second.backup.students, 3);
    await service.cancel();
    assert.equal(psql(`select count(*) from pg_database where datname like '${name}_tmp_%'`), '0');
    console.log('backups: ok');
  } finally {
    await db?.$disconnect();
    process.env.DATABASE_URL = original;
    for (const row of psql(`select datname from pg_database where datname like '${name}%'`).split('\n').filter(Boolean)) psql(`DROP DATABASE IF EXISTS "${row}" WITH (FORCE)`);
    rmSync(process.env.RESTORE_POINTS_DIR, { recursive: true, force: true });
    rmSync(scratch, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exit(1); });

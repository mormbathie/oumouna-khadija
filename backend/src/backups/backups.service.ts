import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, Optional, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { spawn } from 'node:child_process';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, open, readdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { createGunzip, createGzip } from 'node:zlib';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from '../auth/auth.service';
import { LiveChanges } from '../inbox/live-changes';
import { announce } from '../inbox/inbox-events';
import { ActingUser, actorStamp } from '../audit/actor';
import { DumpFilter, DumpRejected } from './dump-filter';

const SERVER_NAME = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z-\d+$/;
const POINT_NAME = /^(avant-restauration|manuelle)-\d{8}T\d{6}Z\.sql\.gz$/;
const KEEP_POINTS = 8;
const KEEP_PREVIOUS = 2;
const PENDING_LIFETIME = 60 * 60 * 1000;

type Counts = { students: number; parents: number; invoices: number; payments: number; users: number; grades: number; lastActivity: string | null };
type Pending = { id: string; database: string; label: string; date: string | null; createdAt: number; backup: Counts; current: Counts };
type Source = { label: string; date: string | null };

const stamp = (date = new Date()) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
const fromStamp = (value: string) => { const m = value.match(/(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z/i); return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z` : null; };
const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;

/**
 * Backups of the school database, from the site: list, keep a copy, download, and restore.
 *
 * A restore never writes over the database in use. The backup is loaded into a new database by a role
 * without rights, brought to the current schema and counted; only after the administrator confirms (word to
 * type and password) is a copy of the current data saved, then the two databases swap names. The previous
 * database is kept as it was, so the restore can be undone in one step.
 */
@Injectable()
export class BackupsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BackupsService.name);
  private busy = '';
  private pending: Pending | null = null;
  private expiry?: NodeJS.Timeout;

  constructor(private readonly prisma: PrismaService, private readonly auth: AuthService, @Optional() private readonly live?: LiveChanges) {}

  // ---- Connection details -------------------------------------------------------------------------

  private get base() {
    const url = process.env.DATABASE_URL;
    if (!url) throw new ServiceUnavailableException('Base de données non configurée.');
    return new URL(url);
  }
  private get liveName() { return decodeURIComponent(this.base.pathname.replace(/^\//, '')); }
  private get superUser() { return decodeURIComponent(this.base.username); }
  private get serverDir() { return process.env.BACKUPS_SERVER_DIR || '/backups/daily'; }
  private get pointsDir() { return process.env.RESTORE_POINTS_DIR || join(process.cwd(), 'restore-points'); }

  /** For psql and pg_dump (no Prisma parameters). */
  private conn(database: string, user?: string, password?: string) {
    const url = new URL(this.base.toString());
    url.search = '';
    url.pathname = '/' + encodeURIComponent(database);
    if (user) { url.username = encodeURIComponent(user); url.password = encodeURIComponent(password || ''); }
    return url.toString();
  }
  /** For Prisma (keeps ?schema=public). */
  private prismaUrl(database: string) {
    const url = new URL(this.base.toString());
    url.pathname = '/' + encodeURIComponent(database);
    return url.toString();
  }

  private run(command: string, args: string[], options: { input?: Readable; output?: NodeJS.WritableStream; env?: Record<string, string>; timeoutMs?: number } = {}) {
    return new Promise<string>((resolve, reject) => {
      const child = spawn(command, args, { env: { ...process.env, ...options.env }, stdio: [options.input ? 'pipe' : 'ignore', 'pipe', 'pipe'] });
      let stdout = '', stderr = '';
      const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new ServiceUnavailableException('Opération trop longue : interrompue.')); }, options.timeoutMs ?? 120000);
      if (options.output) child.stdout!.pipe(options.output); else child.stdout!.on('data', chunk => { if (stdout.length < 200000) stdout += chunk; });
      child.stderr!.on('data', chunk => { if (stderr.length < 20000) stderr += chunk; });
      child.on('error', error => { clearTimeout(timer); reject(error); });
      child.on('close', code => {
        clearTimeout(timer);
        if (code === 0) resolve(stdout);
        else reject(Object.assign(new Error(stderr.trim() || `${command} a échoué (${code})`), { stderr }));
      });
      if (options.input && child.stdin) {
        options.input.on('error', error => { child.kill('SIGKILL'); reject(error); });
        child.stdin.on('error', () => undefined);
        options.input.pipe(child.stdin);
      }
    });
  }

  /** Unique, sortable by date. */
  private previousName() { return `${this.liveName}_old_${stamp()}_${randomBytes(2).toString('hex')}`.toLowerCase(); }

  private sql(database: string, ...statements: string[]) {
    return this.run('psql', ['-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1', '-d', this.conn(database), ...statements.flatMap(statement => ['-c', statement])]);
  }

  // ---- Listing --------------------------------------------------------------------------------------

  async list() {
    const server: { id: string; source: 'server'; label: string; date: string; size: number }[] = [];
    let serverAvailable = true;
    try {
      for (const name of await readdir(this.serverDir)) {
        if (!SERVER_NAME.test(name)) continue;
        const file = join(this.serverDir, name, 'postgres.sql.gz');
        try {
          await stat(join(this.serverDir, name, '.complete'));
          const info = await stat(file);
          const [day, time] = name.split('T');
          server.push({ id: `server:${name}`, source: 'server', label: 'Sauvegarde automatique du serveur', date: `${day}T${time.slice(0, 8).replace(/-/g, ':')}Z`, size: info.size });
        } catch { /* incomplete backup */ }
      }
    } catch { serverAvailable = false; }
    const points: { id: string; source: 'point'; label: string; date: string; size: number }[] = [];
    try {
      for (const name of await readdir(this.pointsDir)) {
        if (!POINT_NAME.test(name)) continue;
        const info = await stat(join(this.pointsDir, name));
        points.push({ id: `point:${name}`, source: 'point', label: name.startsWith('avant') ? 'Copie faite juste avant une restauration' : 'Copie faite à la demande', date: fromStamp(name.match(/(\d{8}T\d{6}Z)/)![1]) || info.mtime.toISOString(), size: info.size });
      }
    } catch { /* no copy yet */ }
    const backups = [...server, ...points].sort((a, b) => b.date.localeCompare(a.date));
    return { backups, serverAvailable, previous: await this.previousDatabases(), pending: this.pendingView(), busy: this.busy || null };
  }

  private async previousDatabases() {
    const pattern = `${this.liveName}_old_%`;
    const rows = await this.prisma.$queryRawUnsafe<{ datname: string; note: string | null; size: bigint }[]>(
      `select datname, shobj_description(oid, 'pg_database') as note, pg_database_size(oid) as size from pg_database where datname like $1 order by datname desc`, pattern);
    return rows.map(row => {
      let note: any = {};
      try { note = JSON.parse(row.note || '{}'); } catch { /* old comment */ }
      return { name: row.datname, date: fromStamp(row.datname.slice(`${this.liveName}_old_`.length)), reason: note.reason || '', by: note.by || '', source: note.source || '' };
    });
  }

  private pendingView() {
    if (!this.pending) return null;
    const { database: _database, ...view } = this.pending;
    return view;
  }

  private fileOf(id: string) {
    const [kind, name] = String(id || '').split(/:(.+)/);
    if (kind === 'server' && SERVER_NAME.test(name || '')) return { path: join(this.serverDir, name, 'postgres.sql.gz'), source: { label: 'Sauvegarde automatique du serveur', date: `${name.split('T')[0]}T${name.split('T')[1].slice(0, 8).replace(/-/g, ':')}Z` } };
    if (kind === 'point' && POINT_NAME.test(name || '')) return { path: join(this.pointsDir, name), source: { label: name.startsWith('avant') ? 'Copie faite avant une restauration' : 'Copie faite à la demande', date: fromStamp(name.match(/(\d{8}T\d{6}Z)/)![1]) } };
    throw new NotFoundException('Sauvegarde introuvable.');
  }

  async download(id: string) {
    const { path, source } = this.fileOf(id);
    try { await stat(path); } catch { throw new NotFoundException('Sauvegarde introuvable.'); }
    const day = (source.date || new Date().toISOString()).slice(0, 16).replace(/[:T]/g, '-');
    return { stream: createReadStream(path), filename: `oumouna-khadija-donnees-${day}.sql.gz` };
  }

  // ---- Copies of the current data -----------------------------------------------------------------

  async createPoint(kind: 'manuelle' | 'avant-restauration' = 'manuelle') {
    if (kind === 'manuelle') this.claim('Copie de sauvegarde en cours');
    try {
      await mkdir(this.pointsDir, { recursive: true, mode: 0o700 });
      const name = `${kind}-${stamp()}.sql.gz`;
      const temporary = join(this.pointsDir, `.${name}.part`);
      const gzip = createGzip({ level: 6 });
      const written = pipeline(gzip, createWriteStream(temporary, { mode: 0o600 }));
      await this.run('pg_dump', ['--no-password', '-d', this.conn(this.liveName)], { output: gzip, timeoutMs: 10 * 60000 });
      await written;
      if ((await stat(temporary)).size < 100) { await rm(temporary, { force: true }); throw new ServiceUnavailableException('Copie vide : opération interrompue.'); }
      await rename(temporary, join(this.pointsDir, name));
      await this.prunePoints();
      return { id: `point:${name}` };
    } finally { if (kind === 'manuelle') this.release(); }
  }

  private async prunePoints() {
    const names = (await readdir(this.pointsDir)).filter(name => POINT_NAME.test(name)).sort((a, b) => (b.match(/\d{8}T\d{6}Z/)![0]).localeCompare(a.match(/\d{8}T\d{6}Z/)![0]));
    for (const name of names.slice(KEEP_POINTS)) await rm(join(this.pointsDir, name), { force: true });
  }

  // ---- Restoring ------------------------------------------------------------------------------------

  private claim(task: string) {
    if (this.busy) throw new ConflictException(`Une opération est déjà en cours : ${this.busy.toLowerCase()}.`);
    this.busy = task;
  }
  private release() { this.busy = ''; }

  /** Step 1: load the backup beside the real data, update it to this version, and compare. Nothing changes for the users. */
  async prepare(input: { id?: string; file?: string; fileName?: string }) {
    const chosen: { path: string; source: Source } = input.file
      ? { path: input.file, source: { label: `Fichier envoyé : ${String(input.fileName || 'sauvegarde').slice(0, 80)}`, date: null } }
      : this.fileOf(input.id || '');
    this.claim('Vérification d’une sauvegarde');
    try {
      await this.dropPending();
      const database = `${this.liveName}_tmp_${stamp()}`.toLowerCase();
      const role = `restore_${randomBytes(6).toString('hex')}`;
      const password = randomBytes(24).toString('hex');
      try {
        await this.sql('postgres', `CREATE ROLE ${quote(role)} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT PASSWORD '${password}'`, `CREATE DATABASE ${quote(database)} OWNER ${quote(role)}`);
        await this.load(chosen.path, database, role, password);
        await this.sql(database, `REASSIGN OWNED BY ${quote(role)} TO ${quote(this.superUser)}`, `DROP OWNED BY ${quote(role)}`);
        await this.sql('postgres', `DROP ROLE ${quote(role)}`);
        const tables = await this.sql(database, `select count(*) from (values ('Student'), ('Parent'), ('Invoice'), ('Payment'), ('User')) as wanted(name) where to_regclass('public.' || quote_ident(name)) is not null`);
        if (Number(tables.trim()) !== 5) throw new DumpRejected('Ce fichier n’est pas une sauvegarde des données de l’école (élèves, parents, factures…).');
        await this.run('sh', ['prisma/apply-schema.sh'], { env: { DATABASE_URL: this.prismaUrl(database) }, timeoutMs: 10 * 60000 });
        const [backup, current] = [await this.counts(database), await this.counts(this.liveName)];
        this.pending = { id: randomBytes(8).toString('hex'), database, label: chosen.source.label, date: chosen.source.date || backup.lastActivity, createdAt: Date.now(), backup, current };
        clearTimeout(this.expiry);
        this.expiry = setTimeout(() => void this.cancel().catch(() => undefined), PENDING_LIFETIME);
        this.expiry.unref?.();
        return this.pendingView();
      } catch (error) {
        await this.sql('postgres', `DROP DATABASE IF EXISTS ${quote(database)} WITH (FORCE)`).catch(() => undefined);
        await this.sql('postgres', `DROP ROLE IF EXISTS ${quote(role)}`).catch(() => undefined);
        throw this.friendly(error, 'La sauvegarde n’a pas pu être lue : rien n’a été modifié.');
      }
    } finally { this.release(); }
  }

  private async load(path: string, database: string, role: string, password: string) {
    const head = Buffer.alloc(2);
    const handle = await open(path, 'r');
    try { await handle.read(head, 0, 2, 0); } finally { await handle.close(); }
    const gzipped = head[0] === 0x1f && head[1] === 0x8b;
    const filter = new DumpFilter();
    const source = createReadStream(path);
    const decoded = gzipped ? source.pipe(createGunzip()) : source;
    decoded.on('error', error => filter.destroy(error));
    decoded.pipe(filter);
    await this.run('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '--single-transaction', '-d', this.conn(database, role, password)], { input: filter, timeoutMs: 15 * 60000 });
  }

  private async counts(database: string): Promise<Counts> {
    const raw = await this.sql(database, `select json_build_object(
      'students', (select count(*) from "Student"), 'parents', (select count(*) from "Parent"), 'invoices', (select count(*) from "Invoice"),
      'payments', (select count(*) from "Payment"), 'users', (select count(*) from "User"),
      'grades', (select count(*) from "Grade"),
      'lastActivity', greatest((select max("createdAt") from "Payment"), (select max("createdAt") from "BusinessAudit"), (select max("createdAt") from "Student"), (select max("createdAt") from "Invoice")))`);
    const value = JSON.parse(raw.trim());
    return { ...value, lastActivity: value.lastActivity ? new Date(value.lastActivity + (String(value.lastActivity).endsWith('Z') ? '' : 'Z')).toISOString() : null };
  }

  async cancel() {
    clearTimeout(this.expiry);
    await this.dropPending();
    return { cancelled: true };
  }

  private async dropPending() {
    const pending = this.pending;
    this.pending = null;
    if (pending) await this.sql('postgres', `DROP DATABASE IF EXISTS ${quote(pending.database)} WITH (FORCE)`);
  }

  private async confirmIdentity(actor: ActingUser, body: { confirmation?: string; password?: string; totp?: string }, word: string) {
    actorStamp(actor);
    if (String(body?.confirmation || '').trim().toUpperCase() !== word) throw new BadRequestException(`Tapez ${word} pour confirmer.`);
    if (!body?.password) throw new BadRequestException('Votre mot de passe est obligatoire pour confirmer.');
    try { await this.auth.directLogin(actor.username, body.password, body.totp || undefined); }
    catch { throw new UnauthorizedException('Mot de passe incorrect (ou code de double authentification manquant).'); }
  }

  /** Step 2: after confirmation, save the current data, then put the checked backup in its place. */
  async restore(actor: ActingUser, body: { id?: string; confirmation?: string; password?: string; totp?: string }) {
    if (!this.pending || body?.id !== this.pending.id) throw new BadRequestException('Vérifiez d’abord la sauvegarde (étape 1) : la vérification a peut-être expiré.');
    await this.confirmIdentity(actor, body, 'RESTAURER');
    this.claim('Restauration');
    const pending = this.pending;
    try {
      const point = await this.createPoint('avant-restauration');
      const previous = this.previousName();
      const author = actorStamp(actor);
      await this.swap(pending.database, previous, { reason: 'Restauration', source: `${pending.label}${pending.date ? ' du ' + new Date(pending.date).toLocaleString('fr-FR', { timeZone: 'Africa/Dakar', dateStyle: 'short', timeStyle: 'short' }) : ''}`, by: author.name });
      this.pending = null;
      clearTimeout(this.expiry);
      await this.prisma.businessAudit.create({ data: { action: 'DATABASE_RESTORED', entityId: 'database', actorId: author.id, actorName: author.name, actorRole: author.role,
        details: JSON.stringify({ source: pending.label, date: pending.date, previous, point: point.id, counts: pending.backup }) } });
      this.after(author, `Données remplacées par : ${pending.label.toLowerCase()}${pending.date ? ` (${new Date(pending.date).toLocaleString('fr-FR', { timeZone: 'Africa/Dakar' })})` : ''}. Les données d’avant sont conservées et la restauration peut être annulée — par ${author.name}.`, 'Sauvegarde restaurée');
      await this.prunePrevious();
      return { restored: true, previous, point: point.id };
    } finally { this.release(); }
  }

  /** Puts back the data as it was just before the last restore (the restored data are kept too). */
  async undo(actor: ActingUser, body: { confirmation?: string; password?: string; totp?: string }) {
    const [last] = await this.previousDatabases();
    if (!last) throw new BadRequestException('Aucune restauration à annuler.');
    await this.confirmIdentity(actor, body, 'ANNULER');
    this.claim('Annulation de la restauration');
    try {
      const author = actorStamp(actor);
      await this.sql('postgres', `ALTER DATABASE ${quote(last.name)} ALLOW_CONNECTIONS true`);
      const kept = this.previousName();
      await this.swap(last.name, kept, { reason: 'Annulation d’une restauration', source: 'Données restaurées puis annulées', by: author.name });
      await this.prisma.businessAudit.create({ data: { action: 'DATABASE_RESTORE_UNDONE', entityId: 'database', actorId: author.id, actorName: author.name, actorRole: author.role,
        details: JSON.stringify({ back: last.name, kept }) } });
      this.after(author, `Les données d’avant la restauration sont revenues — par ${author.name}.`, 'Restauration annulée');
      return { undone: true };
    } finally { this.release(); }
  }

  /** The database in use takes the name `previous` (closed to connections); `incoming` becomes the database in use. */
  private async swap(incoming: string, previous: string, note: Record<string, string>) {
    const live = this.liveName;
    await this.prisma.$disconnect();
    try {
      await this.sql('postgres', `ALTER DATABASE ${quote(live)} ALLOW_CONNECTIONS false`);
      let renamed = false;
      for (let attempt = 0; attempt < 5 && !renamed; attempt++) {
        await this.sql('postgres', `select pg_terminate_backend(pid) from pg_stat_activity where datname in ('${live.replace(/'/g, "''")}', '${incoming.replace(/'/g, "''")}') and pid <> pg_backend_pid()`);
        try { await this.sql('postgres', `ALTER DATABASE ${quote(live)} RENAME TO ${quote(previous)}`); renamed = true; }
        catch (error) { if (attempt === 4) throw error; await new Promise(resolve => setTimeout(resolve, 400)); }
      }
      try {
        await this.sql('postgres', `ALTER DATABASE ${quote(incoming)} RENAME TO ${quote(live)}`, `ALTER DATABASE ${quote(live)} ALLOW_CONNECTIONS true`);
      } catch (error) {
        // Put everything back as it was.
        await this.sql('postgres', `ALTER DATABASE ${quote(previous)} RENAME TO ${quote(live)}`, `ALTER DATABASE ${quote(live)} ALLOW_CONNECTIONS true`).catch(() => undefined);
        throw error;
      }
      await this.sql('postgres', `COMMENT ON DATABASE ${quote(previous)} IS '${JSON.stringify(note).replace(/'/g, "''")}'`).catch(() => undefined);
    } catch (error) {
      await this.sql('postgres', `ALTER DATABASE ${quote(live)} ALLOW_CONNECTIONS true`).catch(() => undefined);
      throw this.friendly(error, 'Le remplacement des données a échoué : les données en service n’ont pas changé.');
    } finally {
      await this.prisma.$connect().catch(error => this.logger.error(`Reconnexion à la base impossible : ${error?.message}`));
    }
  }

  private after(author: { id: string }, body: string, title: string) {
    announce({ sourceKey: `restore:${Date.now()}`, category: 'administration', audience: 'admin', actorId: author.id, link: '/backups', title, body });
    this.live?.restart();
  }

  private async prunePrevious() {
    for (const old of (await this.previousDatabases()).slice(KEEP_PREVIOUS)) {
      await this.sql('postgres', `DROP DATABASE IF EXISTS ${quote(old.name)} WITH (FORCE)`).catch(error => this.logger.warn(`Ancienne base non supprimée : ${error?.message}`));
    }
  }

  private friendly(error: any, fallback: string) {
    if (error instanceof DumpRejected) return new BadRequestException(`${error.message} Rien n’a été modifié.`);
    if (error?.getStatus) return error;
    const detail = String(error?.stderr || error?.message || '').split('\n').find((line: string) => /ERROR|ERREUR|error/.test(line));
    this.logger.error(`${fallback} ${String(error?.stderr || error?.message || '').slice(0, 2000)}`);
    return new BadRequestException(detail ? `${fallback} (${detail.replace(/^.*?(ERROR|ERREUR):\s*/, '').slice(0, 200)})` : fallback);
  }

  // ---- Housekeeping ---------------------------------------------------------------------------------

  async onModuleInit() {
    if (process.env.BACKUPS_CLEANUP === 'off' || !process.env.DATABASE_URL) return;
    // Checks left by a restart in the middle of a verification.
    try {
      const rows = await this.prisma.$queryRawUnsafe<{ datname: string }[]>(`select datname from pg_database where datname like $1`, `${this.liveName}_tmp_%`);
      for (const row of rows) await this.sql('postgres', `DROP DATABASE IF EXISTS ${quote(row.datname)} WITH (FORCE)`);
      const roles = await this.prisma.$queryRawUnsafe<{ rolname: string }[]>(`select rolname from pg_roles where rolname ~ '^restore_[0-9a-f]{12}$'`);
      for (const row of roles) await this.sql('postgres', `DROP ROLE IF EXISTS ${quote(row.rolname)}`).catch(() => undefined);
    } catch (error: any) { this.logger.warn(`Nettoyage des vérifications impossible : ${error?.message}`); }
  }

  onModuleDestroy() { clearTimeout(this.expiry); }
}

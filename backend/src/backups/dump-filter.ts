import { Transform, TransformCallback } from 'node:stream';

/**
 * Lets through only what a plain pg_dump of the school database contains.
 *
 * The file is loaded by psql: a psql command (a line starting with a backslash) could run a program on the
 * server, so any such line is refused, except the restrict/unrestrict markers of recent pg_dump versions and
 * the end of COPY data. Ownership statements are dropped (the copy is loaded by a temporary role without
 * rights, then handed back), as are settings that an older PostgreSQL server does not know.
 */
export class DumpFilter extends Transform {
  private rest = '';
  private inCopy = false;
  private lines = 0;
  statements = { tables: 0, copies: 0 };

  _transform(chunk: Buffer, _encoding: BufferEncoding, done: TransformCallback) {
    try {
      const text = this.rest + chunk.toString('utf8');
      const parts = text.split('\n');
      this.rest = parts.pop() ?? '';
      const out: string[] = [];
      for (const line of parts) { const kept = this.line(line); if (kept !== null) out.push(kept); }
      if (out.length) this.push(out.join('\n') + '\n');
      done();
    } catch (error) { done(error as Error); }
  }

  _flush(done: TransformCallback) {
    try {
      if (this.rest) { const kept = this.line(this.rest); if (kept !== null) this.push(kept + '\n'); }
      if (this.inCopy) throw new DumpRejected('Le fichier est incomplet (coupé au milieu des données).');
      if (!this.statements.tables) throw new DumpRejected('Ce fichier ne contient aucune table : ce n’est pas une sauvegarde de l’application.');
      done();
    } catch (error) { done(error as Error); }
  }

  private line(raw: string): string | null {
    this.lines++;
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (this.lines === 1 && line.charCodeAt(0) === 0) throw new DumpRejected('Fichier binaire : choisissez une sauvegarde au format .sql ou .sql.gz.');
    if (this.inCopy) {
      if (line === '\\.') this.inCopy = false;
      return line;
    }
    if (line.startsWith('\\')) {
      if (/^\\(un)?restrict [A-Za-z0-9]+$/.test(line)) return line;
      throw new DumpRejected(`Ligne ${this.lines} refusée : commande non autorisée dans une sauvegarde.`);
    }
    if (/^COPY\s.+\sFROM\s+stdin;$/i.test(line)) { this.inCopy = true; this.statements.copies++; return line; }
    if (/\bPROGRAM\b/i.test(line) && /^COPY\b/i.test(line)) throw new DumpRejected(`Ligne ${this.lines} refusée : commande non autorisée dans une sauvegarde.`);
    if (/^(CREATE|ALTER|DROP)\s+(ROLE|USER|GROUP|DATABASE|EXTENSION|SERVER|SUBSCRIPTION|PUBLICATION)\b/i.test(line)) {
      throw new DumpRejected(`Ligne ${this.lines} refusée : une sauvegarde de l’école ne crée ni compte ni base.`);
    }
    if (/^ALTER\s.+\sOWNER\s+TO\s.+;$/i.test(line)) return null;
    if (/^SET\s+transaction_timeout\b/i.test(line)) return null;
    if (/^CREATE TABLE\s/i.test(line)) this.statements.tables++;
    return line;
  }
}

export class DumpRejected extends Error {}

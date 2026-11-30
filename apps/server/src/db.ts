import { createHash, createHmac, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { suppressionKeys } from './suppression.js';

const MIGRATIONS: readonly string[] = [
  `
  CREATE TABLE sessions (
    id_hash TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX idx_sessions_expires ON sessions (expires_at);

  CREATE TABLE searches (
    id TEXT PRIMARY KEY,
    source_url TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('queued','running','completed','incomplete','failed','canceled')),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    finished_at INTEGER,
    progress_json TEXT,
    reason TEXT
  );
  CREATE INDEX idx_searches_created ON searches (created_at);

  CREATE TABLE leads (
    id TEXT PRIMARY KEY,
    search_id TEXT NOT NULL REFERENCES searches (id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    score REAL NOT NULL,
    data_json TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX idx_leads_search ON leads (search_id, position);

  CREATE TABLE suppression (
    hash TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL
  );
  `,
  `
  ALTER TABLE searches ADD COLUMN stats_json TEXT;
  `,
];

/** Abre (e migra) o banco SQLite. Use ':memory:' para banco temporário. */
export function openDb(path: string): DatabaseSync {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON');
  if (path !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL');
    // páginas apagadas são zeradas (sem isso o dado apagado segue legível no arquivo)
    db.exec('PRAGMA secure_delete = ON');
  }
  migrate(db);
  return db;
}

function migrate(db: DatabaseSync): void {
  const row = db.prepare('PRAGMA user_version').get();
  const current = Number(row?.['user_version'] ?? 0);
  for (let v = current; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[v] ?? '');
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
}

/**
 * Copia os hashes da lista de supressão de um arquivo SQLite real para `target`, abrindo o arquivo
 * SOMENTE para leitura (sem migrar, sem criar). Arquivo ausente: 0. Usado pelo smoke.
 */
export function copySuppressionReadOnly(path: string, target: DatabaseSync): number {
  if (!existsSync(path)) return 0;
  const src = new DatabaseSync(path, { readOnly: true });
  try {
    const rows = src.prepare('SELECT hash, created_at FROM suppression').all();
    const ins = target.prepare('INSERT OR IGNORE INTO suppression (hash, created_at) VALUES (?, ?)');
    for (const r of rows) ins.run(String(r['hash']), Number(r['created_at']));
    return rows.length;
  } finally {
    src.close();
  }
}

/** Esvazia o WAL no arquivo principal e o trunca: o dado apagado não sobra em quadros antigos do -wal. */
export function scrubWal(db: DatabaseSync): void {
  try {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  } catch {
    // banco em memória ou leitor concorrente: o secure_delete já zerou as páginas
  }
}

const sha256Hex = (s: string): string => createHash('sha256').update(s).digest('hex');
const SESSION_ID_RE = /^[0-9a-f]{64}$/;
const DAY_MS = 86_400_000;

/** Normaliza identificador (usuário, @usuário, e-mail) para supressão. */
export function normalizeIdentifier(identifier: string): string {
  return identifier.normalize('NFKC').trim().toLowerCase().replace(/^@+/, '');
}

export class Store {
  readonly db: DatabaseSync;
  readonly #secret: string;
  readonly #now: () => number;

  constructor(db: DatabaseSync, sessionSecret: string, now: () => number = Date.now) {
    this.db = db;
    this.#secret = sessionSecret;
    this.#now = now;
  }

  close(): void {
    this.db.close();
  }

  // ---- sessões (somente o hash SHA-256 do id é gravado) ----

  createSession(ttlMs: number): string {
    const id = randomBytes(32).toString('hex');
    const now = this.#now();
    this.db
      .prepare('INSERT INTO sessions (id_hash, created_at, expires_at) VALUES (?, ?, ?)')
      .run(sha256Hex(id), now, now + ttlMs);
    return id;
  }

  hasValidSession(id: string): boolean {
    if (!SESSION_ID_RE.test(id)) return false;
    const hash = sha256Hex(id);
    const row = this.db.prepare('SELECT expires_at FROM sessions WHERE id_hash = ?').get(hash);
    if (!row) return false;
    if (Number(row['expires_at']) <= this.#now()) {
      this.db.prepare('DELETE FROM sessions WHERE id_hash = ?').run(hash);
      return false;
    }
    return true;
  }

  destroySession(id: string): void {
    if (!SESSION_ID_RE.test(id)) return;
    this.db.prepare('DELETE FROM sessions WHERE id_hash = ?').run(sha256Hex(id));
  }

  // ---- supressão (HMAC do identificador normalizado, com SESSION_SECRET) ----

  #suppressionHash(key: string): string {
    return createHmac('sha256', this.#secret).update(`suppress:${key}`).digest('hex');
  }

  /** Grava o HMAC de cada forma normalizada do identificador (e-mail, URL, @usuário, usuário, domínio). */
  suppress(identifier: string): void {
    const ins = this.db.prepare('INSERT OR IGNORE INTO suppression (hash, created_at) VALUES (?, ?)');
    for (const key of suppressionKeys(identifier)) ins.run(this.#suppressionHash(key), this.#now());
  }

  /** Uma chave já normalizada (ver suppression.ts) está na lista? */
  isSuppressedKey(key: string): boolean {
    return this.db.prepare('SELECT 1 AS x FROM suppression WHERE hash = ?').get(this.#suppressionHash(key)) !== undefined;
  }

  /** Identificador puro (usuário ou domínio), como antes. */
  isSuppressed(identifier: string): boolean {
    return this.isSuppressedKey(normalizeIdentifier(identifier));
  }

  // ---- retenção ----

  /** Apaga buscas (e leads, em cascata) mais antigas que `days` e sessões expiradas. Devolve nº de buscas. */
  purgeOlderThan(days: number): number {
    const now = this.#now();
    const result = this.db.prepare('DELETE FROM searches WHERE created_at < ?').run(now - days * DAY_MS);
    this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now);
    scrubWal(this.db);
    return Number(result.changes);
  }
}

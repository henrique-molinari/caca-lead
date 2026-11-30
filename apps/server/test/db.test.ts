import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Store, copySuppressionReadOnly, openDb } from '../src/db.js';
import { SearchRepo } from '../src/searches-repo.js';

let dir: string;
let store: Store;
let now = 1_700_000_000_000;
const DAY = 86_400_000;

const col = (sql: string): string[] => store.db.prepare(sql).all().map((r) => String(Object.values(r)[0]));
const tableNames = (): string[] => col("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
const rawSessionIds = (): string[] => col('SELECT id_hash FROM sessions');
const suppressionHashes = (): string[] => col('SELECT hash FROM suppression');
const searchIds = (): string[] => col('SELECT id FROM searches');
const leadIds = (): string[] => col('SELECT id FROM leads');
const insertSearch = (id: string, createdAt: number): void => {
  store.db
    .prepare("INSERT INTO searches (id, source_url, status, created_at, updated_at) VALUES (?, 'https://exemplo.test/', 'completed', ?, ?)")
    .run(id, createdAt, createdAt);
};
const insertLead = (searchId: string, id: string): void => {
  store.db
    .prepare('INSERT INTO leads (id, search_id, position, score, data_json, created_at) VALUES (?, ?, 0, 50, ?, ?)')
    .run(id, searchId, '{}', now);
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cl-db-'));
  now = 1_700_000_000_000;
  store = new Store(openDb(join(dir, 't.sqlite')), 'segredo-de-teste-com-mais-de-32-chars!!', () => now);
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('migração e sessões', () => {
  it('cria as tabelas esperadas', () => {
    expect(tableNames()).toEqual(['leads', 'searches', 'sessions', 'suppression']);
  });

  it('migração é idempotente', () => {
    const db = openDb(join(dir, 't.sqlite'));
    const again = openDb(join(dir, 't.sqlite'));
    expect(again.prepare('PRAGMA user_version').get()?.user_version).toBe(2);
    again.close();
    db.close();
  });

  it('sessão guarda só o hash do id e expira', () => {
    const id = store.createSession(8 * 3600_000);
    expect(id).toMatch(/^[0-9a-f]{64}$/);
    expect(rawSessionIds()).not.toContain(id);
    expect(store.hasValidSession(id)).toBe(true);
    now += 8 * 3600_000 + 1;
    expect(store.hasValidSession(id)).toBe(false);
    expect(rawSessionIds()).toHaveLength(0);
  });

  it('destroySession invalida', () => {
    const id = store.createSession(1000);
    store.destroySession(id);
    expect(store.hasValidSession(id)).toBe(false);
  });

  it('id de sessão com formato inválido nunca é válido (e não toca o SQL)', () => {
    expect(store.hasValidSession("' OR 1=1 --")).toBe(false);
    expect(store.hasValidSession('')).toBe(false);
  });
});

describe('supressão', () => {
  it('guarda somente HMAC do identificador normalizado', () => {
    store.suppress('  @Fulano.Teste ');
    expect(store.isSuppressed('fulano.teste')).toBe(true);
    expect(store.isSuppressed('@FULANO.TESTE')).toBe(true);
    expect(store.isSuppressed('outro')).toBe(false);
    const hashes = suppressionHashes();
    expect(hashes).toHaveLength(1);
    expect(hashes[0]).toMatch(/^[0-9a-f]{64}$/);
    expect(hashes[0]).not.toContain('fulano');
  });

  it('é idempotente e o hash depende do segredo', () => {
    store.suppress('a');
    store.suppress('a');
    expect(suppressionHashes()).toHaveLength(1);
    const other = new Store(openDb(join(dir, 'o.sqlite')), 'outro-segredo-de-teste-com-32-chars!!!!', () => now);
    other.suppress('a');
    expect(other.db.prepare('SELECT hash FROM suppression').all().map((r) => String(r.hash))[0]).not.toBe(suppressionHashes()[0]);
    other.close();
  });
});

describe('retenção', () => {
  it('apaga buscas e leads mais antigos que RETENTION_DAYS (leads em cascata)', () => {
    insertSearch('antiga', now - 31 * DAY);
    insertSearch('recente', now - 5 * DAY);
    insertLead('antiga', 'l1');
    insertLead('recente', 'l2');
    const removed = store.purgeOlderThan(30);
    expect(removed).toBe(1);
    expect(searchIds()).toEqual(['recente']);
    expect(leadIds()).toEqual(['l2']);
  });

  it('remove sessões expiradas junto', () => {
    store.createSession(1000);
    now += 5000;
    store.purgeOlderThan(30);
    expect(rawSessionIds()).toHaveLength(0);
  });
});

describe('copySuppressionReadOnly (usado pelo smoke)', () => {
  it('copia só os hashes de supressão do arquivo real para o banco em memória, sem alterar o arquivo', () => {
    const d = mkdtempSync(join(tmpdir(), 'cl-sup-'));
    try {
      const file = join(d, 'real.sqlite');
      const real = new Store(openDb(file), 'segredo-de-teste-com-mais-de-32-caracteres');
      real.suppress('@Fulana_Demo');
      real.db.close();
      const mem = new Store(openDb(':memory:'), 'segredo-de-teste-com-mais-de-32-caracteres');
      expect(copySuppressionReadOnly(file, mem.db)).toBe(1);
      expect(mem.isSuppressed('fulana_demo')).toBe(true);
      expect(mem.isSuppressed('outra')).toBe(false);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it('não altera o arquivo real (nem o -wal/-shm): bytes idênticos antes e depois', () => {
    const d = mkdtempSync(join(tmpdir(), 'cl-sup-'));
    let real: Store | undefined;
    try {
      const file = join(d, 'real.sqlite');
      real = new Store(openDb(file), 'segredo-de-teste-com-mais-de-32-caracteres-xx');
      real.suppress('@Fulana_Demo');
      real.suppress('pessoa@empresa.example.org');
      const snap = (): string =>
        readdirSync(d)
          .filter((f) => !f.endsWith('-shm')) // índice de memória compartilhada do WAL: não contém dados
          .sort()
          .map((f) => `${f}:${createHash('sha256').update(readFileSync(join(d, f))).digest('hex')}`)
          .join('|');
      const before = snap();
      const mem = openDb(':memory:');
      expect(copySuppressionReadOnly(file, mem)).toBeGreaterThan(2);
      expect(snap()).toBe(before);
    } finally {
      real?.db.close();
      rmSync(d, { recursive: true, force: true });
    }
  });

  it('arquivo inexistente: devolve 0 e não cria nada', () => {
    const d = mkdtempSync(join(tmpdir(), 'cl-sup-'));
    try {
      const mem = openDb(':memory:');
      expect(copySuppressionReadOnly(join(d, 'nao-existe.sqlite'), mem)).toBe(0);
      expect(existsSync(join(d, 'nao-existe.sqlite'))).toBe(false);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
});

describe('descarte físico (MM-DATA-03-1)', () => {
  const MARK_A = 'MARCADOR-SINTETICO-BUSCA-7f3a9c';
  const MARK_B = 'MARCADOR-SINTETICO-RETENCAO-51d2e8';
  const bytesOf = (): Buffer =>
    Buffer.concat(readdirSync(dir).filter((f) => f.startsWith('t.sqlite') && !f.endsWith('-shm')).map((f) => readFileSync(join(dir, f))));
  const lead = (m: string): string => JSON.stringify({ username: m, evidence: { quote: `${m} ${'x'.repeat(300)}` } });

  it('apagar uma busca não deixa o conteúdo legível no .sqlite nem no -wal', () => {
    const repo = new SearchRepo(store.db, () => now);
    repo.create('8a1f3a52-8d3c-4f0e-9d7e-1b2c3d4e5f60', `https://exemplo.invalid/${MARK_A}`);
    store.db.prepare('INSERT INTO leads (id, search_id, position, score, data_json, created_at) VALUES (?, ?, 0, 50, ?, ?)').run('l1', '8a1f3a52-8d3c-4f0e-9d7e-1b2c3d4e5f60', lead(MARK_A), now);
    store.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    expect(bytesOf().includes(MARK_A)).toBe(true); // o marcador estava mesmo em disco
    expect(repo.delete('8a1f3a52-8d3c-4f0e-9d7e-1b2c3d4e5f60')).toBe(true);
    expect(bytesOf().includes(MARK_A)).toBe(false);
  });

  it('a retenção também apaga fisicamente', () => {
    store.db.prepare("INSERT INTO searches (id, source_url, status, created_at, updated_at) VALUES ('s-old', ?, 'completed', ?, ?)").run(`https://exemplo.invalid/${MARK_B}`, now - 40 * DAY, now - 40 * DAY);
    store.db.prepare('INSERT INTO leads (id, search_id, position, score, data_json, created_at) VALUES (?, ?, 0, 50, ?, ?)').run('l2', 's-old', lead(MARK_B), now - 40 * DAY);
    store.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    expect(bytesOf().includes(MARK_B)).toBe(true);
    expect(store.purgeOlderThan(30)).toBe(1);
    expect(bytesOf().includes(MARK_B)).toBe(false);
  });
});

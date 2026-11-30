/** Persistência das buscas e leads (SQLite, consultas parametrizadas). Descartes: só contagem por motivo. */
import type { DatabaseSync } from 'node:sqlite';
import { LeadSchema, SearchProgressSchema, SearchStatusSchema, type Lead, type Search, type SearchProgress, type SearchStatus } from '@caca-lead/shared';
import { scrubWal } from './db.js';

export interface SearchStats {
  /** Descartes por motivo (somente contagem; nenhum identificador). */
  discards: Record<string, number>;
  /** Consultas feitas por fonte. */
  sources: Record<string, number>;
  candidates: number;
  verified: number;
  rounds: number;
}

export const emptyStats = (): SearchStats => ({ discards: {}, sources: {}, candidates: 0, verified: 0, rounds: 0 });

const iso = (ms: number | null): string | null => (ms === null ? null : new Date(ms).toISOString());

export class SearchRepo {
  readonly #db: DatabaseSync;
  readonly #now: () => number;

  constructor(db: DatabaseSync, now: () => number = Date.now) {
    this.#db = db;
    this.#now = now;
  }

  create(id: string, sourceUrl: string): void {
    const t = this.#now();
    this.#db
      .prepare("INSERT INTO searches (id, source_url, status, created_at, updated_at) VALUES (?, ?, 'running', ?, ?)")
      .run(id, sourceUrl, t, t);
  }

  update(id: string, patch: { status?: SearchStatus; progress?: SearchProgress; reason?: string | null; stats?: SearchStats; finished?: boolean }): void {
    const t = this.#now();
    const sets = ['updated_at = ?'];
    const args: (string | number | null)[] = [t];
    if (patch.status) {
      sets.push('status = ?');
      args.push(patch.status);
    }
    if (patch.progress) {
      sets.push('progress_json = ?');
      args.push(JSON.stringify(patch.progress));
    }
    if (patch.reason !== undefined) {
      sets.push('reason = ?');
      args.push(patch.reason);
    }
    if (patch.stats) {
      sets.push('stats_json = ?');
      args.push(JSON.stringify(patch.stats));
    }
    if (patch.finished) {
      sets.push('finished_at = ?');
      args.push(t);
    }
    this.#db.prepare(`UPDATE searches SET ${sets.join(', ')} WHERE id = ?`).run(...args, id);
  }

  #toSearch(row: Record<string, unknown>): Search {
    const progress = typeof row['progress_json'] === 'string' ? SearchProgressSchema.safeParse(JSON.parse(row['progress_json'])) : null;
    const count = this.#db.prepare('SELECT COUNT(*) AS n FROM leads WHERE search_id = ?').get(String(row['id']));
    return {
      id: String(row['id']),
      status: SearchStatusSchema.parse(row['status']),
      createdAt: iso(Number(row['created_at'])) ?? '',
      finishedAt: iso(row['finished_at'] === null ? null : Number(row['finished_at'])),
      progress: progress?.success ? progress.data : null,
      leadCount: Number(count?.['n'] ?? 0),
      reason: typeof row['reason'] === 'string' ? row['reason'] : null,
    };
  }

  get(id: string): Search | null {
    const row = this.#db.prepare('SELECT * FROM searches WHERE id = ?').get(id);
    return row ? this.#toSearch(row) : null;
  }

  latest(): Search | null {
    const row = this.#db.prepare('SELECT * FROM searches ORDER BY created_at DESC, rowid DESC LIMIT 1').get();
    return row ? this.#toSearch(row) : null;
  }

  stats(id: string): SearchStats | null {
    const row = this.#db.prepare('SELECT stats_json FROM searches WHERE id = ?').get(id);
    return row && typeof row['stats_json'] === 'string' ? (JSON.parse(row['stats_json']) as SearchStats) : null;
  }

  sourceUrl(id: string): string | null {
    const row = this.#db.prepare('SELECT source_url FROM searches WHERE id = ?').get(id);
    return row ? String(row['source_url']) : null;
  }

  delete(id: string): boolean {
    const removed = Number(this.#db.prepare('DELETE FROM searches WHERE id = ?').run(id).changes) > 0;
    scrubWal(this.#db);
    return removed;
  }

  /** Buscas que ficaram "running" por queda do processo viram "failed" ao iniciar. */
  failInterrupted(): number {
    const t = this.#now();
    const r = this.#db
      .prepare("UPDATE searches SET status = 'failed', reason = ?, finished_at = ?, updated_at = ? WHERE status IN ('queued','running')")
      .run('Busca interrompida porque o servidor foi reiniciado.', t, t);
    return Number(r.changes);
  }

  addLead(searchId: string, lead: Lead): void {
    const pos = this.#db.prepare('SELECT COALESCE(MAX(position), 0) + 1 AS p FROM leads WHERE search_id = ?').get(searchId);
    this.#db
      .prepare('INSERT INTO leads (id, search_id, position, score, data_json, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(lead.id, searchId, Number(pos?.['p'] ?? 1), lead.score, JSON.stringify(lead), this.#now());
  }

  deleteLead(id: string): void {
    this.#db.prepare('DELETE FROM leads WHERE id = ?').run(id);
  }

  /** Leads por score decrescente (empate: ordem de inserção). */
  leads(searchId: string): Lead[] {
    const rows = this.#db.prepare('SELECT data_json FROM leads WHERE search_id = ? ORDER BY score DESC, position ASC').all(searchId);
    return rows.map((r) => LeadSchema.parse(JSON.parse(String(r['data_json']))));
  }
}

import { describe, expect, it } from 'vitest';
import type { Lead } from '@caca-lead/shared';
import { openDb } from '../src/db.js';
import { SearchRepo, emptyStats } from '../src/searches-repo.js';

const lead = (id: string, score: number, username = 'u'): Lead => ({
  id,
  username,
  network: 'GitHub',
  postUrl: 'https://github.com/a/b/issues/1',
  email: '',
  phone: '',
  address: '',
  location: '',
  score,
  evidence: { quote: 'trecho de evidência', url: 'https://github.com/a/b/issues/1' },
  source: 'github',
  postDate: '2026-10-01',
  contactSources: [],
});
const A = '8a1f3a52-8d3c-4f0e-9d7e-1b2c3d4e5f60';
const L1 = '11111111-1111-4111-8111-111111111111';
const L2 = '22222222-2222-4222-8222-222222222222';

describe('SearchRepo', () => {
  it('cria, atualiza, lista leads por score, apaga em cascata e guarda só contagens de descarte', () => {
    let t = 1000;
    const db = openDb(':memory:');
    const repo = new SearchRepo(db, () => t++);
    repo.create(A, 'https://example.com');
    expect(repo.get(A)).toMatchObject({ status: 'running', leadCount: 0, finishedAt: null, reason: null });
    repo.addLead(A, lead(L1, 55, 'baixo'));
    repo.addLead(A, lead(L2, 90, 'alto'));
    expect(repo.leads(A).map((l) => l.username)).toEqual(['alto', 'baixo']);
    const stats = { ...emptyStats(), discards: { trecho_ausente: 3 }, sources: { github: 2 } };
    repo.update(A, { status: 'incomplete', reason: 'fontes esgotadas', stats, finished: true, progress: { phase: 'fim', percent: 100, leadCount: 2, webSearches: 0, llmCalls: 1, tokens: 10, elapsedSeconds: 1 } });
    expect(repo.get(A)).toMatchObject({ status: 'incomplete', leadCount: 2, reason: 'fontes esgotadas' });
    expect(repo.get(A)?.finishedAt).not.toBeNull();
    expect(repo.stats(A)?.discards).toEqual({ trecho_ausente: 3 });
    expect(repo.latest()?.id).toBe(A);
    repo.deleteLead(L1);
    expect(repo.leads(A)).toHaveLength(1);
    expect(repo.delete(A)).toBe(true);
    expect(repo.get(A)).toBeNull();
    expect(Number(db.prepare('SELECT COUNT(*) AS n FROM leads').get()?.n)).toBe(0);
    expect(repo.delete(A)).toBe(false);
  });

  it('busca interrompida por reinício vira failed', () => {
    const repo = new SearchRepo(openDb(':memory:'));
    repo.create(A, 'https://example.com');
    expect(repo.failInterrupted()).toBe(1);
    expect(repo.get(A)?.status).toBe('failed');
  });
});

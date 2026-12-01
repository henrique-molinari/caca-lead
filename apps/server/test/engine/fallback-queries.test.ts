import { describe, expect, it } from 'vitest';
import { ProposedQuerySchema, type ProductProfile } from '../../src/engine/llm.js';
import { basePhrases, fallbackQueries } from '../../src/engine/fallback-queries.js';

const profile: ProductProfile = {
  summary: { value: 'Ferramenta fictícia que automatiza relatórios financeiros mensais para equipes pequenas.', inferred: false },
  icpPrincipal: { descricao: 'Equipes pequenas', dores: ['relatórios manuais toda semana', 'planilhas desatualizadas'], inferred: true },
  icpAdjacente: { descricao: 'Freelancers', dores: ['cobrança e prestação de contas'], inferred: true },
  sinaisPositivos: { values: ['pede ferramenta de relatórios'], inferred: true },
  desqualificadores: { values: [], inferred: true },
};

describe('consultas de reserva determinísticas', () => {
  it('geram o número pedido, válidas no esquema, PT e EN, só com palavras do perfil', () => {
    const q = fallbackQueries({ profile, count: 8, angles: ['demanda', 'dor'], focus: 'principal' });
    expect(q).toHaveLength(8);
    for (const x of q) ProposedQuerySchema.parse(x);
    expect(new Set(q.map((x) => x.language))).toEqual(new Set(['pt', 'en']));
    expect(q.every((x) => x.angle === 'demanda' || x.angle === 'dor')).toBe(true);
    // consultas curtas: palavras-chave do perfil, no máximo 4 palavras
    expect(q.every((x) => x.text.split(' ').length <= 4)).toBe(true);
    expect(q.some((x) => x.text.includes('relatórios manuais'))).toBe(true);
    expect(new Set(q.map((x) => x.text)).size).toBe(8);
  });

  it('é determinística', () => {
    const a = fallbackQueries({ profile, count: 10 });
    expect(fallbackQueries({ profile, count: 10 })).toEqual(a);
  });

  it('não repete consultas já usadas (avoid) e avança na lista', () => {
    const first = fallbackQueries({ profile, count: 4, angles: ['dor'] });
    const next = fallbackQueries({ profile, count: 4, angles: ['dor'], avoid: first.map((x) => x.text.toUpperCase()) });
    expect(next).toHaveLength(4);
    for (const n of next) expect(first.map((f) => f.text)).not.toContain(n.text);
  });

  it('as rodadas usam frases diferentes: principal, sinônimos (palavras-chave) e adjacente', () => {
    const p = basePhrases(profile, 'principal');
    const s = basePhrases(profile, 'sinonimos');
    const a = basePhrases(profile, 'adjacente');
    expect(p).toContain('relatórios manuais');
    expect(a).toEqual(['cobrança prestação']);
    expect(s.length).toBeGreaterThan(0);
    expect(s.join(' ')).toContain('relatórios');
    expect(s.join(' ')).not.toMatch(/\b(para|que)\b/);
  });

  it('adjacente sem público adjacente cai no principal; sem palavras úteis devolve lista curta, nunca inventa', () => {
    const q = fallbackQueries({ profile: { ...profile, icpAdjacente: null }, count: 2, focus: 'adjacente' });
    expect(q).toHaveLength(2);
    expect(fallbackQueries({ profile, count: 0 })).toEqual([]);
  });

  it('com palavras do assunto, usa pares delas e muda a cada rodada', () => {
    const topic = ['html', 'pdf', 'css', 'invoices', 'fonts', 'headers', 'footers'];
    const a = basePhrases(profile, 'principal', topic);
    expect(a.slice(0, 3)).toEqual(['html pdf', 'html css', 'pdf css']);
    expect(basePhrases(profile, 'adjacente', topic)[0]).toBe('html');
    expect(basePhrases(profile, 'sinonimos', topic)[0]).toBe('invoices fonts');
    const q = fallbackQueries({ profile, count: 6, topic });
    expect(q.every((x) => x.text.split(' ').length <= 4)).toBe(true);
    expect(q.some((x) => x.text.includes('html pdf'))).toBe(true);
  });
});

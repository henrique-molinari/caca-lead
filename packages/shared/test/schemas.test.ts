import { describe, expect, it } from 'vitest';
import {
  CreateSearchRequestSchema,
  EXPORT_COLUMNS,
  LeadSchema,
  LoginRequestSchema,
  SearchEventSchema,
  SearchIdParamsSchema,
  SearchLimitsSchema,
  SearchStatusSchema,
  SuppressRequestSchema,
  leadToExportRow,
} from '../src/index.js';

const lead = {
  id: '3f2b8f0e-6c1d-4b8e-9a52-1d2f3a4b5c6d',
  username: 'usuario_teste',
  network: 'Hacker News',
  postUrl: 'https://news.ycombinator.com/item?id=1',
  email: '',
  phone: '',
  address: '',
  location: '',
  score: 72,
  evidence: { quote: 'trecho sintético', url: 'https://news.ycombinator.com/item?id=1' },
  source: 'hackernews',
  postDate: 'data indisponível',
  contactSources: [],
};

describe('contrato compartilhado', () => {
  it('mantém as colunas de exportação na ordem exata', () => {
    expect(EXPORT_COLUMNS).toEqual([
      'nome/username',
      'rede social encontrada',
      'post feito (link)',
      'email',
      'telefone',
      'endereço',
      'localização',
    ]);
  });

  it('LeadSchema aceita lead válido e rejeita campo extra (strict)', () => {
    expect(LeadSchema.safeParse(lead).success).toBe(true);
    expect(LeadSchema.safeParse({ ...lead, extra: 1 }).success).toBe(false);
  });

  it('LeadSchema aceita data ISO ou "data indisponível" e rejeita outro texto', () => {
    expect(LeadSchema.safeParse({ ...lead, postDate: '2026-01-31' }).success).toBe(true);
    expect(LeadSchema.safeParse({ ...lead, postDate: 'ontem' }).success).toBe(false);
  });

  it('LeadSchema limita score a 0..100', () => {
    expect(LeadSchema.safeParse({ ...lead, score: 101 }).success).toBe(false);
  });

  it('leadToExportRow devolve as 7 colunas na ordem', () => {
    const row = leadToExportRow(LeadSchema.parse(lead));
    expect(row).toEqual(['usuario_teste', 'Hacker News', lead.postUrl, '', '', '', '']);
  });

  it('status de busca', () => {
    for (const s of ['queued', 'running', 'completed', 'incomplete', 'failed', 'canceled']) {
      expect(SearchStatusSchema.safeParse(s).success).toBe(true);
    }
    expect(SearchStatusSchema.safeParse('outro').success).toBe(false);
  });

  it('esquemas de rota são estritos', () => {
    expect(LoginRequestSchema.safeParse({ password: 'x' }).success).toBe(true);
    expect(LoginRequestSchema.safeParse({ password: 'x', a: 1 }).success).toBe(false);
    expect(CreateSearchRequestSchema.safeParse({ url: 'https://exemplo.test/' }).success).toBe(true);
    expect(CreateSearchRequestSchema.safeParse({ url: 'ftp://exemplo.test/' }).success).toBe(false);
    expect(CreateSearchRequestSchema.safeParse({ url: 'não é url' }).success).toBe(false);
    expect(SearchIdParamsSchema.safeParse({ id: 'abc' }).success).toBe(false);
    expect(SuppressRequestSchema.safeParse({ identifier: '' }).success).toBe(false);
    expect(SuppressRequestSchema.safeParse({ identifier: '@alguem' }).success).toBe(true);
  });

  it('eventos SSE', () => {
    const progress = {
      type: 'progress',
      data: { phase: 'searching', percent: 10, leadCount: 0, webSearches: 1, llmCalls: 1, tokens: 100, elapsedSeconds: 3 },
    };
    expect(SearchEventSchema.safeParse(progress).success).toBe(true);
    expect(SearchEventSchema.safeParse({ type: 'lead_count', data: { count: 3 } }).success).toBe(true);
    expect(SearchEventSchema.safeParse({ type: 'warning', data: { code: 'source_failed', message: 'x' } }).success).toBe(true);
    expect(SearchEventSchema.safeParse({ type: 'done', data: { status: 'completed', leadCount: 25 } }).success).toBe(true);
    expect(SearchEventSchema.safeParse({ type: 'error', data: { code: 'x', message: 'y' } }).success).toBe(true);
    expect(SearchEventSchema.safeParse({ type: 'nada', data: {} }).success).toBe(false);
  });

  it('SearchLimits', () => {
    expect(
      SearchLimitsSchema.safeParse({ maxLeads: 200, maxWebSearches: 60, maxMinutes: 20, maxLlmCalls: 150, maxTokens: 1500000 }).success,
    ).toBe(true);
  });
});

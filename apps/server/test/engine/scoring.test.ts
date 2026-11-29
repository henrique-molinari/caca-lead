import { describe, expect, it } from 'vitest';
import { RubricSchema, computeScore, evaluateLead, groundSignals, MIN_SCORE, type Signal } from '../../src/engine/scoring.js';

const now = new Date('2026-11-29T12:00:00Z');
const sig: Signal = { kind: 'dor', quote: 'estamos perdendo horas fazendo isso na mão' };
const originalText = 'Olá, estamos perdendo horas fazendo isso na mão toda semana.';
const top = { dor: 5, aderencia: 5, momento: 5, alcance: 5, evidencia: 5 };

describe('computeScore', () => {
  it('aplica os pesos 25/25/20/15/15', () => {
    expect(computeScore(top)).toBe(100);
    expect(computeScore({ dor: 5, aderencia: 0, momento: 0, alcance: 0, evidencia: 0 })).toBe(25);
    expect(computeScore({ dor: 0, aderencia: 5, momento: 0, alcance: 0, evidencia: 0 })).toBe(25);
    expect(computeScore({ dor: 0, aderencia: 0, momento: 5, alcance: 0, evidencia: 0 })).toBe(20);
    expect(computeScore({ dor: 0, aderencia: 0, momento: 0, alcance: 5, evidencia: 0 })).toBe(15);
    expect(computeScore({ dor: 0, aderencia: 0, momento: 0, alcance: 0, evidencia: 5 })).toBe(15);
    expect(computeScore({ dor: 3, aderencia: 4, momento: 2, alcance: 1, evidencia: 5 })).toBe(15 + 20 + 8 + 3 + 15);
  });
});

describe('RubricSchema', () => {
  it('só aceita inteiros de 0 a 5 e rejeita campos extras', () => {
    expect(RubricSchema.safeParse(top).success).toBe(true);
    expect(RubricSchema.safeParse({ ...top, dor: 6 }).success).toBe(false);
    expect(RubricSchema.safeParse({ ...top, dor: -1 }).success).toBe(false);
    expect(RubricSchema.safeParse({ ...top, dor: 2.5 }).success).toBe(false);
    expect(RubricSchema.safeParse({ ...top, dor: '5' }).success).toBe(false);
    expect(RubricSchema.safeParse({ ...top, extra: 1 }).success).toBe(false);
    expect(RubricSchema.safeParse({ dor: 1 }).success).toBe(false);
  });
});

describe('evaluateLead: regra de entrada', () => {
  it('entra com score >= 50 e um sinal com trecho', () => {
    const r = evaluateLead({ rubric: top, signals: [sig], originalText, publishedAt: '2026-10-01T00:00:00Z', now });
    expect(r.entra).toBe(true);
    expect(r.score).toBe(100);
  });

  it('perfil que só combina com o público (sem sinal) NÃO entra, mesmo com nota alta', () => {
    const r = evaluateLead({ rubric: top, signals: [], originalText, publishedAt: '2026-10-01T00:00:00Z', now });
    expect(r.entra).toBe(false);
    expect(r.reason).toBe('sem_sinal');
  });

  it('sinal sem trecho (ou só espaços) não conta', () => {
    const r = evaluateLead({ rubric: top, signals: [{ kind: 'dor', quote: '   ' }], originalText, publishedAt: '2026-10-01', now });
    expect(r.entra).toBe(false);
    expect(r.reason).toBe('sem_sinal');
  });

  it('score abaixo de 50 não entra', () => {
    const r = evaluateLead({ rubric: { dor: 2, aderencia: 2, momento: 3, alcance: 2, evidencia: 3 }, signals: [sig], originalText, publishedAt: '2026-11-01', now });
    expect(r.score).toBeLessThan(MIN_SCORE);
    expect(r.entra).toBe(false);
    expect(r.reason).toBe('abaixo_do_minimo');
  });

  it('score exatamente 50 entra', () => {
    const r = evaluateLead({ rubric: { dor: 5, aderencia: 5, momento: 0, alcance: 0, evidencia: 0 }, signals: [sig], originalText, publishedAt: '2026-11-01', now });
    expect(r.score).toBe(50);
    expect(r.entra).toBe(true);
  });
});

describe('evaluateLead: sinais ancorados no texto original', () => {
  it('sinal cujo trecho não está no texto da fonte não conta (inventado pelo modelo)', () => {
    const r = evaluateLead({ rubric: top, signals: [{ kind: 'demanda', quote: 'we urgently need invoice software' }], originalText, publishedAt: '2026-10-01', now });
    expect(r.entra).toBe(false);
    expect(r.reason).toBe('sem_sinal');
  });

  it('um sinal verdadeiro basta mesmo com outro inventado', () => {
    const r = evaluateLead({ rubric: top, signals: [{ kind: 'demanda', quote: 'frase inventada pelo modelo aqui' }, sig], originalText, publishedAt: '2026-10-01', now });
    expect(r.entra).toBe(true);
  });
});

describe('groundSignals', () => {
  it('mantém só sinais cujo trecho consta (exato, normalizado) no texto verificado', () => {
    const text = 'we spend every friday exporting invoices by hand';
    const out = groundSignals(
      [
        { kind: 'dor', quote: 'every friday exporting invoices' },
        { kind: 'demanda', quote: 'please recommend a tool for invoices' },
      ],
      text,
    );
    expect(out).toEqual([{ kind: 'dor', quote: 'every friday exporting invoices' }]);
  });
});

describe('evaluateLead: janela de tempo', () => {
  it('até 12 meses: momento intacto', () => {
    const r = evaluateLead({ rubric: top, signals: [sig], originalText, publishedAt: '2025-12-15', now });
    expect(r.momentoEfetivo).toBe(5);
  });

  it('entre 12 e 24 meses: momento limitado a 2 (teto documentado)', () => {
    const r = evaluateLead({ rubric: top, signals: [sig], originalText, publishedAt: '2025-03-01', now });
    expect(r.momentoEfetivo).toBe(2);
    expect(r.score).toBe(100 - 3 * 4);
  });

  it('a nota de momento menor que o teto é mantida', () => {
    const r = evaluateLead({ rubric: { ...top, momento: 1 }, signals: [sig], originalText, publishedAt: '2025-03-01', now });
    expect(r.momentoEfetivo).toBe(1);
  });

  it('mais de 24 meses: fora da janela', () => {
    const r = evaluateLead({ rubric: top, signals: [sig], originalText, publishedAt: '2024-01-01', now });
    expect(r.entra).toBe(false);
    expect(r.reason).toBe('fora_da_janela');
  });

  it('data indisponível reduz momento (teto 1)', () => {
    const r = evaluateLead({ rubric: top, signals: [sig], originalText, now });
    expect(r.momentoEfetivo).toBe(1);
    expect(r.entra).toBe(true);
    expect(r.score).toBe(100 - 4 * 4);
  });

  it('data inválida ou no futuro é tratada como indisponível', () => {
    expect(evaluateLead({ rubric: top, signals: [sig], originalText, publishedAt: 'lixo', now }).momentoEfetivo).toBe(1);
    expect(evaluateLead({ rubric: top, signals: [sig], originalText, publishedAt: '2030-01-01', now }).momentoEfetivo).toBe(1);
  });
});

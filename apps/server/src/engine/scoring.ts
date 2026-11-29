/**
 * Pontuação e regra de entrada. Determinística e sem LLM: o modelo só dá as notas 0-5;
 * o código valida, limita pela janela de tempo e decide.
 *
 * score = dor/5*25 + aderência/5*25 + momento/5*20 + alcance/5*15 + evidência/5*15
 *
 * Janela de tempo (a partir de `now`, em meses de calendário):
 * - até 12 meses: janela normal, momento como dado;
 * - de 12 a 24 meses: teto de momento = 2 (MOMENTO_CAP_OLD);
 * - mais de 24 meses: fora da janela (descartado);
 * - data indisponível, inválida ou no futuro: teto de momento = 1 (MOMENTO_CAP_NO_DATE).
 *
 * Entra se score >= 50 E houver ao menos um sinal (dor, demanda ou momento) com trecho.
 * Quem apenas combina com o público (aderência alta, sem sinal) NÃO entra.
 */
import { z } from 'zod';
import { normalizeText } from './text.js';
import type { DiscardReason } from './types.js';

const Grade = z.number().int().min(0).max(5);

export const RubricSchema = z
  .object({ dor: Grade, aderencia: Grade, momento: Grade, alcance: Grade, evidencia: Grade })
  .strict();
export type Rubric = z.infer<typeof RubricSchema>;

export const SIGNAL_KINDS = ['dor', 'demanda', 'momento'] as const;
export const SignalSchema = z.object({ kind: z.enum(SIGNAL_KINDS), quote: z.string().max(1000) }).strict();
export type Signal = z.infer<typeof SignalSchema>;

export const MIN_SCORE = 50;
export const MIN_SIGNAL_QUOTE = 10;
export const WINDOW_NORMAL_MONTHS = 12;
export const WINDOW_MAX_MONTHS = 24;
export const MOMENTO_CAP_OLD = 2;
export const MOMENTO_CAP_NO_DATE = 1;

export function computeScore(r: Rubric): number {
  return (r.dor / 5) * 25 + (r.aderencia / 5) * 25 + (r.momento / 5) * 20 + (r.alcance / 5) * 15 + (r.evidencia / 5) * 15;
}

function addMonths(d: Date, m: number): Date {
  const x = new Date(d.getTime());
  x.setUTCMonth(x.getUTCMonth() + m);
  return x;
}

/** Mantém só os sinais de tipo válido cujo trecho consta (exato, normalizado) no texto verificado da fonte. */
export function groundSignals(signals: readonly Signal[], originalText: string): Signal[] {
  const text = normalizeText(originalText);
  return signals.filter((s) => {
    const q = normalizeText(s.quote);
    return SIGNAL_KINDS.includes(s.kind) && q.length >= MIN_SIGNAL_QUOTE && text.includes(q);
  });
}

export interface EvaluationInput {
  rubric: Rubric;
  signals: readonly Signal[];
  /** Texto original verificado da fonte: só contam sinais cujo trecho consta nele. */
  originalText: string;
  publishedAt?: string | undefined;
  now: Date;
}

export interface Evaluation {
  score: number;
  momentoEfetivo: number;
  entra: boolean;
  reason?: DiscardReason;
}

export function evaluateLead(input: EvaluationInput): Evaluation {
  const rubric = RubricSchema.parse(input.rubric);
  const published = input.publishedAt ? new Date(input.publishedAt) : null;
  const valid = published !== null && !Number.isNaN(published.getTime()) && published.getTime() <= input.now.getTime() + 86_400_000;

  let cap = 5;
  if (!valid || published === null) cap = MOMENTO_CAP_NO_DATE;
  else if (published < addMonths(input.now, -WINDOW_MAX_MONTHS)) {
    return { score: computeScore(rubric), momentoEfetivo: 0, entra: false, reason: 'fora_da_janela' };
  } else if (published < addMonths(input.now, -WINDOW_NORMAL_MONTHS)) cap = MOMENTO_CAP_OLD;

  const momentoEfetivo = Math.min(rubric.momento, cap);
  const score = computeScore({ ...rubric, momento: momentoEfetivo });

  const hasSignal = groundSignals(input.signals, input.originalText).length > 0;
  if (!hasSignal) return { score, momentoEfetivo, entra: false, reason: 'sem_sinal' };
  if (score < MIN_SCORE) return { score, momentoEfetivo, entra: false, reason: 'abaixo_do_minimo' };
  return { score, momentoEfetivo, entra: true };
}

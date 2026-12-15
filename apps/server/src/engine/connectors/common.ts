/** Utilitários comuns dos conectores: chamada via safe-fetch e mapeamento de falhas para SourceError. */
import { SafeFetchError, type SafeResponse } from '../../net/safe-fetch.js';
import { keywordQuery } from '../keywords.js';
import { htmlToText } from '../text.js';
import { SourceError, type ConnectorContext } from '../types.js';

const MAX_WAIT_MS = 24 * 3_600_000;

/** Retry-After em segundos ou data HTTP -> ms (0 se ausente/ inválido). */
export function parseRetryAfter(value: string | undefined, now: Date): number {
  if (!value) return 0;
  const secs = Number(value);
  if (Number.isFinite(secs)) return Math.min(Math.max(0, secs) * 1000, MAX_WAIT_MS);
  const at = Date.parse(value);
  return Number.isNaN(at) ? 0 : Math.min(Math.max(0, at - now.getTime()), MAX_WAIT_MS);
}

/** Converte uma resposta HTTP não-2xx em SourceError (ou null se for 2xx). */
export function failureFor(source: string, res: SafeResponse, now: Date): SourceError | null {
  if (res.status >= 200 && res.status < 300) return null;
  const retry = parseRetryAfter(res.headers['retry-after'], now);
  const remaining = res.headers['x-ratelimit-remaining'];
  const reset = Number(res.headers['x-ratelimit-reset']);
  const resetMs = Number.isFinite(reset) && reset > 0 ? Math.min(Math.max(0, reset * 1000 - now.getTime()), MAX_WAIT_MS) : 0;
  if (res.status === 429) return new SourceError(source, 'rate_limited', retry || resetMs || 60_000);
  if (res.status === 403 && (remaining === '0' || retry > 0)) return new SourceError(source, 'rate_limited', retry || resetMs || 60_000);
  if (res.status === 401) return new SourceError(source, 'unauthorized');
  if (res.status === 403) return new SourceError(source, 'blocked');
  if (res.status >= 500) return new SourceError(source, 'unavailable', retry || 30_000);
  return new SourceError(source, 'bad_response');
}

/** Chamada de API oficial pelo cliente anti-SSRF. Só devolve 2xx; o resto vira SourceError. */
export async function callApi(
  source: string,
  ctx: ConnectorContext,
  url: string,
  init: { method?: 'GET' | 'POST'; headers?: Record<string, string>; body?: string; acceptStatuses?: readonly number[] } = {},
): Promise<SafeResponse> {
  let res: SafeResponse;
  try {
    res = await ctx.http.fetch(url, {
      kind: 'api',
      method: init.method ?? 'GET',
      headers: { accept: 'application/json', ...init.headers },
      ...(init.body !== undefined ? { body: init.body } : {}),
      allowedContentTypes: ['application/json'],
      ...(ctx.signal ? { signal: ctx.signal } : {}),
    });
  } catch (e) {
    if (e instanceof SafeFetchError) {
      if (e.code === 'robots_disallowed' || e.code === 'host_not_allowed' || e.code === 'blocked_address') throw new SourceError(source, 'blocked');
      if (e.code === 'content_type_not_allowed' || e.code === 'content_encoding_not_supported') throw new SourceError(source, 'bad_response');
      throw new SourceError(source, 'unavailable', 15_000);
    }
    throw new SourceError(source, 'unavailable', 15_000);
  }
  if (init.acceptStatuses?.includes(res.status)) return res;
  const failure = failureFor(source, res, ctx.now());
  if (failure) throw failure;
  return res;
}

export function jsonBody(source: string, res: SafeResponse): Record<string, unknown> {
  try {
    const v = res.json();
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch {
    // cai no erro tipado abaixo
  }
  throw new SourceError(source, 'bad_response');
}

export function asString(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

export function asArray(v: unknown): Record<string, unknown>[] {
  return Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => x !== null && typeof x === 'object') : [];
}

/** Trecho de evidência candidato: texto limpo, até ~300 caracteres, cortado em palavra. */
export function excerpt(text: string, max = 300): string {
  const t = text.replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const sp = cut.lastIndexOf(' ');
  return (sp > max * 0.6 ? cut.slice(0, sp) : cut).trim();
}

export function plain(html: string): string {
  return htmlToText(html);
}

export function isoFromUnix(sec: unknown): string | undefined {
  return typeof sec === 'number' && Number.isFinite(sec) && sec > 0 ? new Date(sec * 1000).toISOString() : undefined;
}

export function isoOrUndefined(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

/**
 * As APIs de busca exigem todas as palavras (AND): frase longa devolve zero. Busca primeiro com as
 * 4 palavras-chave finais da consulta; se vier vazio e houver mais de 2, tenta de novo só com as 2
 * finais. Falha na segunda tentativa não derruba a busca (a primeira já respondeu).
 */
export async function searchProgressive<T>(text: string, run: (query: string) => Promise<T[]>, done?: Set<string>): Promise<T[]> {
  const raw = text.replace(/\s+/g, ' ').trim().slice(0, 100);
  const four = keywordQuery(text, 4) || raw;
  if (!four) return [];
  // `done`: consultas já feitas neste conector (nesta busca); repetir só gasta cota da API e devolve os mesmos itens
  const once = async (q: string): Promise<T[]> => {
    if (done?.has(q)) return [];
    done?.add(q);
    return run(q);
  };
  const first = await once(four);
  if (first.length > 0) return first;
  const two = keywordQuery(text, 2);
  if (!two || two === four) return first;
  try {
    return await once(two);
  } catch {
    return first;
  }
}

/** Consultas já feitas neste conector, separadas pela data de início da janela (rodadas de 12 e 24 meses repetem palavras). */
export function memoFor(memo: Map<string, Set<string>>, since: Date): Set<string> {
  const key = since.toISOString().slice(0, 10);
  let set = memo.get(key);
  if (!set) {
    set = new Set();
    memo.set(key, set);
  }
  return set;
}

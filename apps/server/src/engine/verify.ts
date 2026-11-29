/**
 * Verificação em código: um lead só existe se a fonte foi obtida e nela constam o AUTOR e o
 * TRECHO de evidência. O modelo propõe; este módulo confirma. Falhou = descarta com motivo.
 *
 * - API oficial: o item é buscado pelo conector (`fetchOriginal`) e o autor deve ser o mesmo;
 * - página: safe-fetch kind page; o texto vem de um tokenizador de HTML (sem DOM, sem scripts);
 * - comparação: NFKC, espaços/quebras colapsados; autor sem diferenciar caixa; trecho exato.
 */
import { DATE_UNAVAILABLE } from '@caca-lead/shared';
import { MIN_SIGNAL_QUOTE, type Signal } from './scoring.js';
import { decodeEntities, extractJsonLd, htmlToText, normalizeText } from './text.js';
import type { ConnectorContext, DiscardReason, OriginalItem, Platform, RawCandidate, SourceConnector, SourceType } from './types.js';

export const MIN_EVIDENCE_QUOTE = 20;

export interface VerifiedCandidate {
  platform: Platform;
  username: string;
  postUrl: string;
  /** Trecho normalizado, exatamente como consta na fonte. */
  evidenceQuote: string;
  sourceType: SourceType;
  /** AAAA-MM-DD ou "data indisponível". */
  postDate: string;
  /** Candidato original (preserva authorProfile). */
  candidate: RawCandidate;
}

export type VerifyResult =
  | { ok: true; verified: VerifiedCandidate; originalText: string }
  | { ok: false; reason: DiscardReason };

export interface VerifyDeps {
  connectors: Partial<Record<Platform, SourceConnector>>;
  ctx: ConnectorContext;
}

function normUser(u: string): string {
  return normalizeText(u).replace(/^@+/, '').toLowerCase();
}

function toDate(iso: string | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

function pageDate(html: string): string | undefined {
  const time = /<time\b[^>]*\bdatetime\s*=\s*["']([^"']+)["']/i.exec(html)?.[1];
  if (time && toDate(time)) return time;
  const meta = /<meta\b[^>]*property\s*=\s*["']article:published_time["'][^>]*content\s*=\s*["']([^"']+)["']/i.exec(html)?.[1];
  if (meta && toDate(meta)) return meta;
  for (const block of extractJsonLd(html)) {
    const nodes = Array.isArray(block) ? block : [block];
    for (const n of nodes) {
      const dp = (n as { datePublished?: unknown } | null)?.datePublished;
      if (typeof dp === 'string' && toDate(dp)) return dp;
    }
  }
  return undefined;
}

/** Autores declarados na estrutura da página: meta author, JSON-LD author e elementos marcados como autor. */
export function pageAuthors(html: string): string[] {
  const out: string[] = [];
  const clean = html.replace(/<!--[\s\S]*?-->/g, ' ');
  for (const m of clean.matchAll(/<meta\b[^>]*\bname\s*=\s*["']author["'][^>]*\bcontent\s*=\s*["']([^"']+)["']/gi)) out.push(decodeEntities(m[1] ?? ''));
  for (const m of clean.matchAll(/<([a-z0-9]+)\b[^>]*\b(?:class|itemprop|rel|data-author|id)\s*=\s*["'][^"']*\b(?:author|byline|username|poster|vcard)\b[^"']*["'][^>]*>([\s\S]*?)<\/\1\s*>/gi)) {
    out.push(htmlToText(m[2] ?? ''));
  }
  for (const block of extractJsonLd(html)) {
    const nodes = Array.isArray(block) ? block : [block];
    for (const n of nodes) {
      const a = (n as { author?: unknown } | null)?.author;
      for (const x of Array.isArray(a) ? a : [a]) {
        if (typeof x === 'string') out.push(x);
        else if (x && typeof x === 'object' && typeof (x as { name?: unknown }).name === 'string') out.push((x as { name: string }).name);
      }
    }
  }
  return out.map((a) => normalizeText(a).replace(/^by\s+/i, '')).filter((a) => a.length > 0 && a.length <= 200);
}

async function fetchPageOriginal(c: RawCandidate, ctx: ConnectorContext): Promise<OriginalItem | null> {
  const r = await ctx.http.fetch(c.postUrl, { kind: 'page', ...(ctx.signal ? { signal: ctx.signal } : {}) });
  if (r.status < 200 || r.status >= 300) return null;
  const html = r.text();
  const publishedAt = pageDate(html);
  const text = htmlToText(html);
  // Em página, citar o nome no texto não basta (um texto hostil pode nomear qualquer um):
  // o autor precisa estar numa marcação de autoria da página (meta author, JSON-LD, class/itemprop author).
  const wanted = normUser(c.username);
  const author = pageAuthors(html).some((a) => normUser(a) === wanted) ? c.username : '';
  return { author, text, ...(publishedAt ? { publishedAt } : {}), url: r.url };
}

export async function verifyCandidate(c: RawCandidate, deps: VerifyDeps): Promise<VerifyResult> {
  let original: OriginalItem | null;
  try {
    const connector = deps.connectors[c.platform];
    if (c.platform === 'web') original = await fetchPageOriginal(c, deps.ctx);
    else if (connector?.fetchOriginal) original = await connector.fetchOriginal(c, deps.ctx);
    else original = null;
  } catch {
    return { ok: false, reason: 'fonte_inacessivel' };
  }
  if (!original) return { ok: false, reason: 'fonte_inacessivel' };

  if (normUser(c.username) === '' || normUser(original.author) !== normUser(c.username)) {
    return { ok: false, reason: 'autor_ausente' };
  }

  const quote = normalizeText(c.evidenceQuote);
  const text = normalizeText(original.text);
  if (quote.length < MIN_EVIDENCE_QUOTE || !text.includes(quote)) return { ok: false, reason: 'trecho_ausente' };

  return {
    ok: true,
    originalText: text,
    verified: {
      platform: c.platform,
      username: c.username,
      postUrl: c.postUrl,
      evidenceQuote: quote,
      sourceType: c.sourceType,
      postDate: toDate(original.publishedAt) ?? DATE_UNAVAILABLE,
      candidate: c,
    },
  };
}

/** Mantém só os sinais cujo trecho consta (exato, normalizado) no texto verificado da fonte. */
export function groundSignals(signals: readonly Signal[], originalText: string): Signal[] {
  const text = normalizeText(originalText);
  return signals.filter((s) => {
    const q = normalizeText(s.quote);
    return q.length >= MIN_SIGNAL_QUOTE && text.includes(q);
  });
}

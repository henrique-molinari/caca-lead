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
import { extractJsonLd, htmlToText, isHidden, normalizeText, parseHtml, visibleText, walkElements, type HtmlElement } from './text.js';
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

const AUTHOR_MARK = /(?:^|[\s_-])(author|byline|username|poster|vcard)(?:$|[\s_-])/i;
const COMMENT_MARK = /(?:^|[\s_-])(comments?|replies|reply|respond|responses?|discussion|reviews?|answers?)(?:$|[\s_-])/i;

function markAttrs(el: HtmlElement): string[] {
  return ['class', 'itemprop', 'rel', 'data-author', 'id', 'itemtype'].map((k) => el.attrs[k] ?? '').filter(Boolean);
}
const isAuthorMarker = (el: HtmlElement): boolean => markAttrs(el).some((v) => AUTHOR_MARK.test(v));
const isCommentish = (el: HtmlElement): boolean => markAttrs(el).some((v) => COMMENT_MARK.test(v));

function cleanAuthor(raw: string): string {
  return normalizeText(raw).replace(/^(?:by|por)\s+/i, '');
}

interface Marker {
  el: HtmlElement;
  name: string;
  /** Contêiner de comentário ao qual a autoria pertence (null = autoria do documento/artigo). */
  scope: HtmlElement | null;
}

function containsEl(anc: HtmlElement, el: HtmlElement): boolean {
  for (let n: HtmlElement | null = el; n; n = n.parent) if (n === anc) return true;
  return false;
}

/** Elementos mais profundos cujo texto visível contém o trecho. */
function deepestContaining(el: HtmlElement, quote: string, out: HtmlElement[]): void {
  let found = false;
  for (const c of el.children) {
    if (typeof c === 'string' || isHidden(c)) continue;
    if (normalizeText(visibleText(c)).includes(quote)) {
      found = true;
      deepestContaining(c, quote, out);
    }
  }
  if (!found) out.push(el);
}

/**
 * Autoria no MESMO escopo do trecho. O trecho precisa estar dentro de um contêiner que tenha
 * exatamente um autor distinto (o lead). Marcadores de autoria dentro de comentários só contam
 * para trechos dentro do mesmo comentário; no nível do documento exige-se autor único (meta
 * author, JSON-LD e marcadores fora de comentários). Devolve o nome do autor na fonte, ou null.
 */
export function authorOfQuote(html: string, username: string, quote: string): string | null {
  const wanted = normUser(username);
  const root = parseHtml(html);
  const markers: Marker[] = [];
  walkElements(root, (el) => {
    if (isHidden(el)) return false;
    if (isAuthorMarker(el)) {
      const name = cleanAuthor(visibleText(el));
      if (name && name.length <= 200) {
        let scope: HtmlElement | null = null;
        for (let n = el.parent; n && !scope; n = n.parent) if (isCommentish(n)) scope = n;
        // marcador de comentário sem contêiner: nunca vale para trecho fora dele
        if (!scope && isCommentish(el)) scope = el;
        markers.push({ el, name, scope });
      }
    }
    return true;
  });
  const virtual: string[] = [];
  walkElements(root, (el) => {
    if (el.tag === 'meta' && (el.attrs['name'] ?? '').toLowerCase() === 'author' && el.attrs['content']) virtual.push(cleanAuthor(el.attrs['content']));
    return true;
  });
  for (const block of extractJsonLd(html)) {
    for (const n of Array.isArray(block) ? block : [block]) {
      const a = (n as { author?: unknown } | null)?.author;
      for (const x of Array.isArray(a) ? a : [a]) {
        if (typeof x === 'string') virtual.push(cleanAuthor(x));
        else if (x && typeof x === 'object' && typeof (x as { name?: unknown }).name === 'string') virtual.push(cleanAuthor((x as { name: string }).name));
      }
    }
  }

  const targets: HtmlElement[] = [];
  deepestContaining(root, quote, targets);
  for (const q of targets) {
    const valid = markers.filter((m) => !containsEl(m.el, q) && (m.scope === null || containsEl(m.scope, q)));
    for (let anc: HtmlElement | null = q; anc; anc = anc.parent) {
      const isRoot = anc.tag === '#root';
      const here = valid.filter((m) => containsEl(anc as HtmlElement, m.el));
      const names = [...here.map((m) => m.name), ...(isRoot ? virtual : [])];
      if (names.length === 0) continue;
      const distinct = new Set(names.map(normUser));
      if (distinct.size === 1 && distinct.has(wanted)) return names[0] ?? null;
      break;
    }
  }
  return null;
}

async function fetchPageOriginal(c: RawCandidate, ctx: ConnectorContext): Promise<OriginalItem | null> {
  const r = await ctx.http.fetch(c.postUrl, { kind: 'page', ...(ctx.signal ? { signal: ctx.signal } : {}) });
  if (r.status < 200 || r.status >= 300) return null;
  const html = r.text();
  const publishedAt = pageDate(html);
  const text = htmlToText(html);
  // Em página, citar o nome no texto não basta: o autor precisa constar numa marcação de autoria
  // do MESMO escopo do trecho (ver authorOfQuote).
  const author = authorOfQuote(html, c.username, normalizeText(c.evidenceQuote)) ?? '';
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
      username: normalizeText(original.author),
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

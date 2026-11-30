/**
 * Verificação em código: um lead só existe se a fonte foi obtida e nela constam o AUTOR e o
 * TRECHO de evidência. O modelo propõe; este módulo confirma. Falhou = descarta com motivo.
 *
 * - API oficial: o item é buscado pelo conector (`fetchOriginal`) e o autor deve ser o mesmo;
 * - página: safe-fetch kind page; o texto vem de um tokenizador de HTML (sem DOM, sem scripts);
 * - comparação: NFKC, espaços/quebras colapsados; autor sem diferenciar caixa; trecho exato.
 */
import { DATE_UNAVAILABLE } from '@caca-lead/shared';
import { buildTextIndex, extractJsonLd, isHidden, normalizeText, parseHtml, walkElements, type HtmlElement } from './text.js';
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
const BAD_TAGS = new Set(['aside', 'footer', 'form', 'nav']);
export const PAGE_MAX_DEPTH = 64;
export const PAGE_MAX_NODES = 50_000;

function markAttrs(el: HtmlElement): string[] {
  return ['class', 'itemprop', 'rel', 'data-author', 'id', 'itemtype'].map((k) => el.attrs[k] ?? '').filter(Boolean);
}
const isAuthorMarker = (el: HtmlElement): boolean => markAttrs(el).some((v) => AUTHOR_MARK.test(v));
/** Contêiner de comentário/resposta/avaliação ou área lateral/rodapé/formulário: não é o corpo do artigo. */
const isBadContainer = (el: HtmlElement): boolean => BAD_TAGS.has(el.tag) || markAttrs(el).some((v) => COMMENT_MARK.test(v));
const isArticleBody = (el: HtmlElement): boolean => /articlebody/i.test(el.attrs['itemprop'] ?? '');
const BAD_ITEMTYPE = /(?:comment|usercomments|answer|review|question)$/i;
const NAME_TAGS = new Set(['b', 'strong', 'cite', 'footer', 'time']);
const ANON_WRAPPERS = new Set(['div', 'li', 'blockquote', 'dd', 'dt', 'span']);

/**
 * Contêiner ÚNICO e inequívoco do corpo do documento, ou null (na dúvida, descarta):
 * exatamente um <article> (sem aninhado), ou, sem <article>, exatamente um [itemprop=articleBody]/<main>;
 * sem <cite>, sem itemtype Comment/UserComments/Answer/Review/Question em nenhum ponto do documento.
 */
function documentContainer(root: HtmlElement): HtmlElement | null {
  const articles: HtmlElement[] = [];
  const bodies: HtmlElement[] = [];
  const mains: HtmlElement[] = [];
  let ambiguous = false;
  walkElements(root, (el) => {
    if (isHidden(el)) return false;
    if (el.tag === 'cite' || BAD_ITEMTYPE.test((el.attrs['itemtype'] ?? '').trim())) ambiguous = true;
    if (el.tag === 'article') articles.push(el);
    else if (el.tag === 'main') mains.push(el);
    if (isArticleBody(el)) bodies.push(el);
    return true;
  });
  if (ambiguous) return null;
  if (articles.length > 1) return null;
  if (articles.length === 1) {
    const art = articles[0] as HtmlElement;
    if (mains.length > 1 || bodies.some((b) => !containsEl(art, b))) return null;
    return art;
  }
  const cands = [...mains, ...bodies];
  const outer = cands.filter((c) => !cands.some((o) => o !== c && containsEl(o, c)));
  return outer.length === 1 ? (outer[0] as HtmlElement) : null;
}

const HEADING_NAME = /^h[1-6]$/;
const PROFILE_HREF = /(?:^mailto:|\/u\/|\/user\/|\/users\/|\/@|\/profile)/i;
/** Blocos de conteúdo do artigo onde o trecho pode estar (além do próprio contêiner). */
const CONTENT_TAGS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'blockquote']);
const INLINE_TAGS = new Set(['span', 'em', 'i', 'u', 'mark', 'small', 'sub', 'sup', 'code', 'abbr', 's', 'del', 'ins', 'a', 'q']);

/** Elemento que indica um bloco com nome próprio (autor de outro texto): b, strong, cite, h2-h6, link de perfil/mailto. */
const NICK_CLASS = /(?:^|[\s_-])(nick|nickname|user|username|name|handle|who|by|from|poster|writer|commenter|reply|screen-?name|display-?name|login)(?:$|[\s_-])/i;
const hasNickClass = (el: HtmlElement): boolean => NICK_CLASS.test(el.attrs['class'] ?? '') || NICK_CLASS.test(el.attrs['id'] ?? '');

function isNamedBlock(d: HtmlElement, repeatedList: boolean): boolean {
  if (hasNickClass(d) || d.tag === 'dl' || d.tag === 'dt') return true;
  if (d.tag === 'img' && (d.attrs['alt'] ?? '').trim() !== '') return true;
  if (NAME_TAGS.has(d.tag) || HEADING_NAME.test(d.tag) || /^(name|author)$/i.test(d.attrs['itemprop'] ?? '')) return true;
  // qualquer link com href que não seja âncora interna (#) pode ser o nome de outra pessoa: na dúvida, descarta
  if (d.tag === 'a') {
    const href = (d.attrs['href'] ?? '').trim();
    return repeatedList || PROFILE_HREF.test(href) || (href !== '' && !href.startsWith('#'));
  }
  return false;
}

/** O trecho está num sub-bloco de conteúdo do contêiner, fora de blocos com nome próprio ou invólucros anônimos? */
function cleanInside(q: HtmlElement, container: HtmlElement): boolean {
  // o trecho precisa estar em p, h1-h6, li ou blockquote (ou no próprio contêiner), ignorando marcação em linha
  let block: HtmlElement = q;
  while (block !== container && INLINE_TAGS.has(block.tag) && block.parent) block = block.parent;
  if (block !== container && !CONTENT_TAGS.has(block.tag)) return false;
  for (let n: HtmlElement | null = q; n && n !== container; n = n.parent) {
    if (NAME_TAGS.has(n.tag) || /^(name|author)$/i.test(n.attrs['itemprop'] ?? '')) return false;
    if (n.tag === 'dl' || n.tag === 'dt' || n.tag === 'dd' || hasNickClass(n)) return false;
    if (ANON_WRAPPERS.has(n.tag) && !n.attrs['class'] && !n.attrs['id'] && !n.attrs['itemprop']) return false;
    const repeatedList =
      (n.tag === 'ul' || n.tag === 'ol') && n.children.filter((c) => typeof c !== 'string' && c.tag === 'li').length > 1;
    let named = false;
    walkElements(n, (d) => {
      if (isHidden(d)) return false;
      if (isNamedBlock(d, repeatedList)) named = true;
      return !named;
    });
    if (named) return false;
  }
  return true;
}

function cleanAuthor(raw: string): string {
  return normalizeText(raw).replace(/^(?:by|por)\s+/i, '');
}

interface Marker {
  el: HtmlElement;
  name: string;
  /** Contêiner ruim (comentário etc.) ao qual a autoria pertence; null = autoria do corpo do documento. */
  scope: HtmlElement | null;
}

function containsEl(anc: HtmlElement, el: HtmlElement): boolean {
  for (let n: HtmlElement | null = el; n; n = n.parent) if (n === anc) return true;
  return false;
}

function nearest(el: HtmlElement | null, pred: (e: HtmlElement) => boolean): HtmlElement | null {
  for (let n = el; n; n = n.parent) if (pred(n)) return n;
  return null;
}

/** Elementos mais profundos cujo texto visível contém o trecho (usa o índice de texto, uma passada). */
function deepestContaining(el: HtmlElement, quote: string, index: Map<HtmlElement, string>, out: HtmlElement[]): void {
  let found = false;
  for (const c of el.children) {
    if (typeof c === 'string') continue;
    if ((index.get(c) ?? '').includes(quote)) {
      found = true;
      deepestContaining(c, quote, index, out);
    }
  }
  if (!found) out.push(el);
}

/**
 * Autoria no MESMO escopo do trecho.
 * - Trecho dentro de contêiner de comentário/resposta/avaliação, <aside>, <footer>, <form>: só vale
 *   com marcador de autoria do PRÓPRIO contêiner (e nada de autoria de documento).
 * - Trecho fora desses contêineres: marcadores fora deles no ancestral mais próximo; se não houver,
 *   autoria de documento (meta author/JSON-LD + marcadores do corpo) só vale se o trecho estiver em
 *   <article>, [itemprop=articleBody] ou <main>, e com autor único.
 * - Mais de um autor distinto no escopo: recusa. Devolve o nome do autor na fonte, ou null.
 */
export function authorOfQuote(root: HtmlElement, index: Map<HtmlElement, string>, html: string, username: string, quote: string): string | null {
  if (root.untrusted || root.overflow) return null;
  const wanted = normUser(username);
  const markers: Marker[] = [];
  walkElements(root, (el) => {
    if (isHidden(el)) return false;
    if (isAuthorMarker(el)) {
      const name = cleanAuthor(index.get(el) ?? '');
      if (name && name.length <= 200) {
        let scope = nearest(el.parent, isBadContainer);
        // marcador de comentário sem contêiner: nunca vale para trecho fora dele
        if (!scope && markAttrs(el).some((v) => COMMENT_MARK.test(v))) scope = el;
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

  const container = documentContainer(root);
  const targets: HtmlElement[] = [];
  deepestContaining(root, quote, index, targets);
  for (const q of targets) {
    if (q.tag === '#root') continue;
    const bad = nearest(q, isBadContainer);
    const valid = markers.filter((m) => !containsEl(m.el, q) && m.scope === bad);
    for (let anc: HtmlElement | null = q; anc; anc = anc.parent) {
      const isRoot = anc.tag === '#root';
      const here = valid.filter((m) => containsEl(anc as HtmlElement, m.el));
      const docLevel = isRoot && !bad && container !== null && containsEl(container, q) && cleanInside(q, container);
      const names = [...here.map((m) => m.name), ...(docLevel ? virtual : [])];
      if (names.length === 0) {
        if (anc === bad) break;
        continue;
      }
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
  const tree = parseHtml(html, { maxDepth: PAGE_MAX_DEPTH, maxNodes: PAGE_MAX_NODES });
  if (tree.overflow) return null; // profundo/grande demais: página descartada
  const index = buildTextIndex(tree);
  const text = index.get(tree) ?? '';
  const publishedAt = pageDate(html);
  // Em página, citar o nome no texto não basta: o autor precisa constar numa marcação de autoria
  // do MESMO escopo do trecho (ver authorOfQuote).
  const author = authorOfQuote(tree, index, html, c.username, normalizeText(c.evidenceQuote)) ?? '';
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

  const quote = normalizeText(c.evidenceQuote);
  const text = normalizeText(original.text);
  if (quote.length < MIN_EVIDENCE_QUOTE || !text.includes(quote)) return { ok: false, reason: 'trecho_ausente' };

  if (normUser(c.username) === '' || normUser(original.author) !== normUser(c.username)) {
    return { ok: false, reason: 'autor_ausente' };
  }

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

/** Utilitários de texto e HTML seguros: não há DOM nem execução de scripts, só tokenização. */

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '-', mdash: '-',
  rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"', hellip: '...', copy: '(c)',
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e.startsWith('#')) {
      const code = e[1]?.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return ' ';
      return String.fromCodePoint(code);
    }
    return NAMED_ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** Normaliza para comparação: NFKC, aspas tipográficas, espaços/quebras colapsados. */
export function normalizeText(s: string): string {
  return s
    .normalize('NFKC')
    .replace(/[\u2018\u2019\u201B]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// ---------- árvore HTML mínima (sem DOM, sem execução) ----------

export interface HtmlElement {
  tag: string;
  attrs: Record<string, string>;
  children: (HtmlElement | string)[];
  parent: HtmlElement | null;
  /** Texto cru (script/style/title/textarea). */
  raw?: string;
}

const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const RAW_TAGS = new Set(['script', 'style', 'title', 'textarea']);
const NEVER_VISIBLE = new Set(['head', 'title', 'style', 'script', 'noscript', 'template', 'svg', 'iframe', 'object', 'embed', 'canvas', 'meta', 'link', 'base', 'datalist']);
const MAX_NODES = 200_000;
const MAX_DEPTH = 256;

function parseAttrs(src: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (let m = re.exec(src); m !== null; m = re.exec(src)) {
    const name = (m[1] ?? '').toLowerCase();
    if (name && !(name in attrs)) attrs[name] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? '');
  }
  return attrs;
}

function findClosingTag(html: string, tag: string, from: number): { start: number; next: number } {
  for (let i = html.indexOf('</', from); i >= 0; i = html.indexOf('</', i + 2)) {
    if (html.slice(i + 2, i + 2 + tag.length).toLowerCase() !== tag) continue;
    const gt = html.indexOf('>', i + 2 + tag.length);
    return { start: i, next: gt < 0 ? html.length : gt + 1 };
  }
  return { start: html.length, next: html.length };
}

/** Tokeniza HTML em árvore. Tolerante a erros; comentários e doctype são descartados. */
export function parseHtml(html: string): HtmlElement {
  const root: HtmlElement = { tag: '#root', attrs: {}, children: [], parent: null };
  let cur = root;
  let depth = 0;
  let nodes = 0;
  const re = /<!--[\s\S]*?(?:-->|$)|<![^>]*>|<\?[^>]*>|<\/([a-zA-Z][^\s/>]*)[^>]*>|<([a-zA-Z][^\s/>]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g;
  let last = 0;
  const pushText = (t: string): void => {
    if (t) cur.children.push(decodeEntities(t));
  };
  for (let m = re.exec(html); m !== null; m = re.exec(html)) {
    pushText(html.slice(last, m.index));
    last = m.index + m[0].length;
    if (++nodes > MAX_NODES) break;
    if (m[1] !== undefined) {
      const tag = m[1].toLowerCase();
      for (let n: HtmlElement | null = cur; n && n !== root; n = n.parent) {
        if (n.tag === tag) {
          cur = n.parent ?? root;
          depth = Math.max(0, depth - 1);
          break;
        }
      }
    } else if (m[2] !== undefined) {
      const tag = m[2].toLowerCase();
      const attrSrc = m[3] ?? '';
      const el: HtmlElement = { tag, attrs: parseAttrs(attrSrc), children: [], parent: cur };
      cur.children.push(el);
      if (VOID_TAGS.has(tag) || attrSrc.trimEnd().endsWith('/')) continue;
      if (RAW_TAGS.has(tag)) {
        const end = findClosingTag(html, tag, last);
        el.raw = html.slice(last, end.start);
        last = end.next;
        re.lastIndex = last;
        continue;
      }
      if (depth < MAX_DEPTH) {
        cur = el;
        depth++;
      }
    }
  }
  pushText(html.slice(last));
  return root;
}

const HIDDEN_STYLE = /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse)|opacity\s*:\s*0(?:\.0+)?|font-size\s*:\s*0(?:px|em|rem|pt|%)?)\s*(?:!important\s*)?(?:;|$)/i;

export function isHidden(el: HtmlElement): boolean {
  if (NEVER_VISIBLE.has(el.tag)) return true;
  const a = el.attrs;
  if ('hidden' in a) return true;
  if ((a['aria-hidden'] ?? '').toLowerCase() === 'true') return true;
  if (el.tag === 'input' && (a['type'] ?? '').toLowerCase() === 'hidden') return true;
  return a['style'] !== undefined && HIDDEN_STYLE.test(a['style']);
}

/** Texto visível de um nó (elementos ocultos e seus filhos são ignorados). */
export function visibleText(node: HtmlElement | string): string {
  if (typeof node === 'string') return node;
  if (node.tag !== '#root' && isHidden(node)) return '';
  const parts: string[] = [];
  for (const c of node.children) parts.push(visibleText(c));
  return node.tag === '#root' ? parts.join(' ') : ` ${parts.join(' ')} `;
}

/** HTML -> texto visível, sem executar nada. Comentários, scripts, estilos e conteúdo oculto são descartados. */
export function htmlToText(html: string): string {
  return normalizeText(visibleText(parseHtml(html)));
}

export interface HtmlLink {
  href: string;
  text: string;
}

export function walkElements(root: HtmlElement, visit: (el: HtmlElement) => boolean | void): void {
  for (const c of root.children) {
    if (typeof c === 'string') continue;
    if (visit(c) === false) continue;
    walkElements(c, visit);
  }
}

/** Âncoras <a href> visíveis (sem scripts, comentários ou conteúdo oculto). */
export function extractLinks(html: string): HtmlLink[] {
  const out: HtmlLink[] = [];
  walkElements(parseHtml(html), (el) => {
    if (isHidden(el)) return false;
    const href = el.attrs['href'];
    if (el.tag === 'a' && href) out.push({ href: href.trim(), text: normalizeText(visibleText(el)) });
    return true;
  });
  return out;
}

/** Blocos <script type="application/ld+json"> como JSON (inválidos são ignorados). Nada é executado. */
export function extractJsonLd(html: string): unknown[] {
  const out: unknown[] = [];
  const clean = html.replace(/<!--[\s\S]*?-->/g, ' ');
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
  for (let m = re.exec(clean); m !== null; m = re.exec(clean)) {
    if (!/type\s*=\s*["']?application\/ld\+json/i.test(m[1] ?? '')) continue;
    try {
      out.push(JSON.parse(m[2] ?? '') as unknown);
    } catch {
      // JSON-LD inválido: ignorado
    }
  }
  return out;
}

export function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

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
  /** Só na raiz: limite de profundidade/nós excedido (a página deve ser descartada). */
  overflow?: boolean;
  /** Só na raiz: regras de <style> que ocultam elementos por seletor simples. */
  hideRules?: HideRule[];
  /** Só na raiz: <style> com regra complexa que oculta; na dúvida, a página inteira é descartada. */
  untrusted?: boolean;
}

export interface HideRule {
  tag: string;
  classes: string[];
  id: string;
}

const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const RAW_TAGS = new Set(['script', 'style', 'title', 'textarea']);
const NEVER_VISIBLE = new Set(['head', 'title', 'style', 'script', 'noscript', 'template', 'svg', 'iframe', 'object', 'embed', 'canvas', 'meta', 'link', 'base', 'datalist']);
const DEFAULT_MAX_NODES = 200_000;
const DEFAULT_MAX_DEPTH = 256;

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
export function parseHtml(html: string, limits: { maxDepth?: number; maxNodes?: number } = {}): HtmlElement {
  const maxNodes = limits.maxNodes ?? DEFAULT_MAX_NODES;
  const maxDepth = limits.maxDepth ?? DEFAULT_MAX_DEPTH;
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
    if (++nodes > maxNodes) {
      root.overflow = true;
      break;
    }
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
      if (depth < maxDepth) {
        cur = el;
        depth++;
      } else root.overflow = true;
    }
  }
  pushText(html.slice(last));
  collectHideRules(root);
  return root;
}

// ---------- ocultação ----------

/** font-size de até 2px (ou equivalente em pt, em, rem, %) é ilegível: oculto. */
function tinyFont(c: string): boolean {
  const m = /(?:^|;)font-size:(\d*\.?\d+)(px|pt|em|rem|%)?(?:;|$)/.exec(c);
  if (!m) return false;
  const v = Number(m[1]);
  switch (m[2]) {
    case 'pt':
      return v <= 1.5;
    case 'em':
    case 'rem':
      return v <= 0.125;
    case '%':
      return v <= 12.5;
    default:
      return v <= 2;
  }
}

/** CSS (inline ou corpo de regra) que esconde o elemento. */
export function declHides(css: string): boolean {
  const c = css.toLowerCase().replace(/\/\*[\s\S]*?\*\//g, '').replace(/!important/g, '').replace(/\s+/g, '');
  if (/(?:^|;)display:none(?:;|$)/.test(c)) return true;
  if (/(?:^|;)visibility:(?:hidden|collapse)(?:;|$)/.test(c)) return true;
  if (/(?:^|;)opacity:0(?:\.0+)?(?:;|$)/.test(c)) return true;
  if (tinyFont(c)) return true;
  if (/(?:^|;)(?:text-indent|left|right|top|bottom|margin-left|margin-right|margin-top):-\d{3,}/.test(c)) return true;
  if (/(?:^|;)clip:rect\(0/.test(c) || /(?:^|;)clip-path:inset\((?:50|100)%/.test(c)) return true;
  if (/overflow:hidden/.test(c) && /(?:^|;)(?:max-)?(?:height|width):[01](?:px)?(?:;|$)/.test(c)) return true;
  if (/(?:^|;)transform:[^;]*scale(?:x|y)?\(0(?:\.0+)?(?:,0(?:\.0+)?)?\)/.test(c)) return true;
  return false;
}

function declMap(css: string): Map<string, string> {
  const m = new Map<string, string>();
  for (const d of css.toLowerCase().replace(/!important/g, '').split(';')) {
    const i = d.indexOf(':');
    if (i > 0) m.set(d.slice(0, i).trim(), d.slice(i + 1).trim());
  }
  return m;
}

const NAMED_COLORS: Record<string, string> = { white: '#ffffff', black: '#000000' };

/** Normaliza cor (nome básico, #rgb, #rrggbb, rgb()) para #rrggbb; desconhecida volta como veio. */
function normColor(v: string): string {
  const t = v.replace(/\s+/g, '');
  if (NAMED_COLORS[t]) return NAMED_COLORS[t] ?? t;
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(t);
  if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`;
  const rgb = /^rgba?\((\d{1,3}),(\d{1,3}),(\d{1,3})(?:,[\d.]+)?\)$/.exec(t);
  if (rgb) return `#${[rgb[1], rgb[2], rgb[3]].map((n) => Math.min(255, Number(n)).toString(16).padStart(2, '0')).join('')}`;
  return t;
}

function bgColor(el: HtmlElement): string | null {
  const st = el.attrs['style'];
  if (!st) return null;
  const m = declMap(st);
  const raw = m.get('background-color') ?? m.get('background');
  if (!raw) return null;
  const tok = /#[0-9a-f]{3,8}|rgba?\([^)]*\)|[a-z]+/.exec(raw)?.[0];
  return tok ? normColor(tok) : null;
}

/** Texto da mesma cor do fundo declarado (ou branco sem nenhum fundo declarado): invisível. */
function lowContrast(el: HtmlElement): boolean {
  const st = el.attrs['style'];
  if (!st) return false;
  const color = declMap(st).get('color');
  if (!color) return false;
  const fg = normColor(color);
  for (let n: HtmlElement | null = el; n; n = n.parent) {
    const bg = bgColor(n);
    if (bg) return bg === fg || contrastRatio(fg, bg) < MIN_CONTRAST;
  }
  return fg === '#ffffff' || contrastRatio(fg, '#ffffff') < MIN_CONTRAST;
}

/** Razão de contraste (WCAG) abaixo disto: texto praticamente invisível quando as duas cores são declaradas. */
const MIN_CONTRAST = 1.05;

function luminance(hex: string): number | null {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/.exec(hex);
  if (!m) return null;
  const [r, g, b] = [m[1], m[2], m[3]].map((h) => {
    const c = parseInt(h ?? '0', 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  if (la === null || lb === null) return Infinity;
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const HIDDEN_CLASSES = new Set([
  'hidden', 'sr-only', 'sr_only', 'visually-hidden', 'visuallyhidden', 'd-none', 'invisible', 'screen-reader-text', 'screen-reader-only',
  'collapse', 'offscreen', 'off-screen', 'u-hidden', 'is-hidden', 'hide', 'a11y-hidden',
]);

const SIMPLE_SELECTOR = /^([a-z][a-z0-9-]*)?((?:\.[\w-]+)*)(?:#([\w-]+))?((?:\.[\w-]+)*)$/i;

function collectHideRules(root: HtmlElement): void {
  const rules: HideRule[] = [];
  const visit = (el: HtmlElement): void => {
    for (const c of el.children) {
      if (typeof c === 'string') continue;
      if (c.tag === 'style' && c.raw) scanStyle(c.raw);
      else visit(c);
    }
  };
  const scanStyle = (cssRaw: string): void => {
    const css = cssRaw.replace(/\/\*[\s\S]*?\*\//g, '');
    let i = 0;
    while (i < css.length) {
      const open = css.indexOf('{', i);
      if (open < 0) break;
      let depth = 1;
      let j = open + 1;
      while (j < css.length && depth > 0) {
        if (css[j] === '{') depth++;
        else if (css[j] === '}') depth--;
        j++;
      }
      const selector = css.slice(i, open).trim();
      const body = css.slice(open + 1, j - 1);
      i = j;
      const nested = body.includes('{');
      const hides = nested ? /display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse)|opacity\s*:\s*0|font-size\s*:\s*0|clip|-\d{3,}/i.test(body) : declHides(body);
      if (!hides) continue;
      if (selector.startsWith('@') || nested) {
        root.untrusted = true;
        continue;
      }
      for (const part of selector.split(',')) {
        const m = SIMPLE_SELECTOR.exec(part.trim());
        if (!m || part.trim() === '') {
          root.untrusted = true;
          continue;
        }
        rules.push({ tag: (m[1] ?? '').toLowerCase(), classes: [...(m[2] ?? '').split('.'), ...(m[4] ?? '').split('.')].filter(Boolean), id: m[3] ?? '' });
      }
    }
  };
  visit(root);
  root.hideRules = rules;
}

function rootOf(el: HtmlElement): HtmlElement {
  let n = el;
  while (n.parent) n = n.parent;
  return n;
}

export function isHidden(el: HtmlElement): boolean {
  if (NEVER_VISIBLE.has(el.tag)) return true;
  const a = el.attrs;
  if ('hidden' in a) return true;
  if ((a['aria-hidden'] ?? '').toLowerCase() === 'true') return true;
  if (el.tag === 'input' && (a['type'] ?? '').toLowerCase() === 'hidden') return true;
  if (el.parent?.tag === 'details' && !('open' in el.parent.attrs) && el.tag !== 'summary') return true;
  const classes = (a['class'] ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  if (classes.some((c) => HIDDEN_CLASSES.has(c))) return true;
  if (a['style'] !== undefined && (declHides(a['style']) || lowContrast(el))) return true;
  const rules = rootOf(el).hideRules;
  if (rules && rules.length > 0) {
    return rules.some((r) => (r.tag === '' || r.tag === el.tag) && r.classes.every((c) => classes.includes(c.toLowerCase())) && (r.id === '' || r.id === (a['id'] ?? '')));
  }
  return false;
}

/** Texto visível de um nó (elementos ocultos e seus filhos são ignorados). */
export function visibleText(node: HtmlElement | string): string {
  if (typeof node === 'string') return node;
  if (node.tag === '#root' && node.untrusted) return '';
  if (node.tag !== '#root' && isHidden(node)) return '';
  const parts: string[] = [];
  const closedDetails = node.tag === 'details' && !('open' in node.attrs);
  for (const c of node.children) {
    if (closedDetails && typeof c === 'string') continue;
    parts.push(visibleText(c));
  }
  return node.tag === '#root' ? parts.join(' ') : ` ${parts.join(' ')} `;
}

/** Texto visível normalizado de cada elemento, calculado uma vez (de baixo para cima). */
export function buildTextIndex(root: HtmlElement): Map<HtmlElement, string> {
  const index = new Map<HtmlElement, string>();
  const visit = (el: HtmlElement): string => {
    if ((el.tag !== '#root' && isHidden(el)) || (el.tag === '#root' && el.untrusted)) {
      index.set(el, '');
      return '';
    }
    const closedDetails = el.tag === 'details' && !('open' in el.attrs);
    const parts: string[] = [];
    for (const c of el.children) {
      if (typeof c === 'string') {
        if (!closedDetails) parts.push(c);
      } else parts.push(visit(c));
    }
    const text = normalizeText(` ${parts.join(' ')} `);
    index.set(el, text);
    return text;
  };
  visit(root);
  return index;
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
  const tree = parseHtml(html);
  if (tree.untrusted) return out;
  walkElements(tree, (el) => {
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

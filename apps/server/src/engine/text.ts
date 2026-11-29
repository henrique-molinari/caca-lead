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

const DROP_BLOCKS = /<(script|style|noscript|template|svg|iframe|object|embed)\b[\s\S]*?<\/\1\s*>/gi;
const BLOCK_TAGS = /<\/?(p|div|br|li|ul|ol|h[1-6]|tr|td|th|table|section|article|header|footer|pre|blockquote)\b[^>]*>/gi;

/** HTML -> texto visível, sem executar nada. Comentários, scripts e estilos são descartados. */
export function htmlToText(html: string): string {
  const noComments = html.replace(/<!--[\s\S]*?-->/g, ' ');
  const noBlocks = noComments.replace(DROP_BLOCKS, ' ');
  const withBreaks = noBlocks.replace(BLOCK_TAGS, ' ');
  const stripped = withBreaks.replace(/<[^>]*>/g, ' ');
  return normalizeText(decodeEntities(stripped));
}

export interface HtmlLink {
  href: string;
  text: string;
}

/** Âncoras <a href> (sem scripts/comentários). */
export function extractLinks(html: string): HtmlLink[] {
  const clean = html.replace(/<!--[\s\S]*?-->/g, ' ').replace(DROP_BLOCKS, ' ');
  const out: HtmlLink[] = [];
  const re = /<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi;
  for (let m = re.exec(clean); m !== null; m = re.exec(clean)) {
    const attrs = m[1] ?? '';
    const href = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
    const value = href?.[1] ?? href?.[2] ?? href?.[3];
    if (value) out.push({ href: decodeEntities(value).trim(), text: htmlToText(m[2] ?? '') });
  }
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

import { describe, expect, it } from 'vitest';
import { extractLinks, htmlToText } from '../../src/engine/text.js';

describe('htmlToText: só o texto visível', () => {
  it.each([
    ['hidden', '<p hidden>segredo oculto</p>'],
    ['aria-hidden', '<div aria-hidden="true">segredo oculto</div>'],
    ['display:none', '<div style="color:red; display : none">segredo oculto</div>'],
    ['visibility:hidden', '<span style="visibility:hidden">segredo oculto</span>'],
    ['input hidden', '<input type="hidden" value="segredo oculto">'],
    ['filho de oculto', '<div hidden><p><b>segredo oculto</b></p></div>'],
    ['style', '<style>.a::after{content:"segredo oculto"}</style>'],
    ['script', '<script>var s = "segredo oculto";</script>'],
    ['noscript', '<noscript>segredo oculto</noscript>'],
    ['template', '<template>segredo oculto</template>'],
    ['title', '<html><head><title>segredo oculto</title></head></html>'],
    ['head/meta', '<html><head><meta name="description" content="segredo oculto"></head></html>'],
    ['comentário', '<!-- segredo oculto -->'],
    ['comentário com tags', '<!-- <p>segredo oculto</p> -->'],
  ])('remove %s', (_n, html) => {
    expect(htmlToText(`<body><p>visível</p>${html}</body>`)).toBe('visível');
  });

  it('mantém o texto visível e decodifica entidades', () => {
    expect(htmlToText('<h1>Olá</h1><p>a &amp; b<br>c</p><div><b>d</b></div>')).toBe('Olá a & b c d');
  });

  it('tolera HTML malformado e aninhamento profundo sem travar', () => {
    expect(htmlToText('<div><p>um<div>dois</p></span>três')).toBe('um dois três');
    expect(htmlToText('<div>'.repeat(5000) + 'fim')).toContain('fim');
  });

  it('extractLinks ignora âncoras ocultas e em comentários', () => {
    const links = extractLinks('<a href="mailto:ok@example.com">ok</a><div hidden><a href="mailto:x@example.com">x</a></div><!-- <a href="mailto:y@example.com">y</a -->');
    expect(links.map((l) => l.href)).toEqual(['mailto:ok@example.com']);
  });
});

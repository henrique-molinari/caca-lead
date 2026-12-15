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
    ['class hidden', '<div class="x hidden">segredo oculto</div>'],
    ['class sr-only', '<span class="sr-only">segredo oculto</span>'],
    ['class visually-hidden', '<span class="visually-hidden">segredo oculto</span>'],
    ['class d-none', '<div class="d-none">segredo oculto</div>'],
    ['class invisible', '<div class="invisible">segredo oculto</div>'],
    ['class screen-reader-text', '<div class="screen-reader-text">segredo oculto</div>'],
    ['class offscreen', '<div class="offscreen">segredo oculto</div>'],
    ['details fechado', '<details>segredo oculto<p>segredo oculto</p></details>'],
    ['position absolute fora da tela', '<div style="position:absolute; left:-9999px">segredo oculto</div>'],
    ['text-indent negativo', '<div style="text-indent:-9999px">segredo oculto</div>'],
    ['font-size:0', '<div style="font-size:0">segredo oculto</div>'],
    ['opacity:0', '<div style="opacity: 0">segredo oculto</div>'],
    ['clip rect zero', '<div style="clip:rect(0,0,0,0);position:absolute">segredo oculto</div>'],
    ['regra de <style> por classe', '<style>.escondido{display:none}</style><div class="escondido">segredo oculto</div>'],
    ['regra de <style> por id', '<style>#x { visibility : hidden !important }</style><div id="x">segredo oculto</div>'],
    ['regra de <style> por tag', '<style>aside{display:none}</style><aside>segredo oculto</aside>'],
    ['regra de <style> tag.classe', '<style>p.a, p.b {opacity:0}</style><p class="b">segredo oculto</p>'],
    ['class collapse', '<div class="collapse">segredo oculto</div>'],
    ['sr-only inline', '<span style="position:absolute;width:1px;height:1px;overflow:hidden">segredo oculto</span>'],
    ['transform scale(0)', '<div style="transform: scale(0)">segredo oculto</div>'],
    ['cor igual ao fundo', '<div style="background:#fff;color:white">segredo oculto</div>'],
    ['cor igual ao fundo (rgb x hex)', '<div style="color:rgb(10,20,30);background-color:#0a141e">segredo oculto</div>'],
    ['branco sobre fundo do ancestral branco', '<div style="background:#ffffff"><p style="color:#fff">segredo oculto</p></div>'],
    ['branco sobre branco (sem fundo declarado)', '<p style="color:#FFFFFF">segredo oculto</p>'],
    ['comentário com tags', '<!-- <p>segredo oculto</p> -->'],
    ['font-size 1px', '<div style="font-size:1px">segredo oculto</div>'],
    ['font-size 2px', '<div style="font-size: 2px">segredo oculto</div>'],
    ['font-size 0.1em', '<div style="font-size:0.1em">segredo oculto</div>'],
    ['contraste quase nulo (#fefefe sobre #fff)', '<div style="background:#fff;color:#fefefe">segredo oculto</div>'],
    ['contraste quase nulo (cinza sobre cinza)', '<div style="background:#777777;color:#787878">segredo oculto</div>'],
    ['contraste quase nulo (#fefefe sem fundo declarado)', '<p style="color:#fefefe">segredo oculto</p>'],
  ])('remove %s', (_n, html) => {
    expect(htmlToText(`<body><p>visível</p>${html}</body>`)).toBe('visível');
  });

  it('texto com cor diferente do fundo continua visível', () => {
    expect(htmlToText('<div style="background:#000"><p style="color:#fff">claro sobre escuro</p></div>')).toBe('claro sobre escuro');
    expect(htmlToText('<p style="color:#333">cinza</p>')).toBe('cinza');
    expect(htmlToText('<p style="font-size:12px">pequeno legível</p>')).toBe('pequeno legível');
    expect(htmlToText('<p style="font-size:3px">três px</p>')).toBe('três px');
    expect(htmlToText('<div style="background:#fff;color:#767676">cinza médio</div>')).toBe('cinza médio');
  });

  it('details aberto e o summary do fechado são visíveis', () => {
    expect(htmlToText('<details open><summary>resumo</summary>texto aberto</details>')).toBe('resumo texto aberto');
    expect(htmlToText('<details><summary>resumo</summary>texto</details>')).toBe('resumo');
  });

  it('regra de <style> complexa que oculta: na dúvida, a página inteira é descartada', () => {
    expect(htmlToText('<style>.menu > li:nth-child(2) { display: none }</style><p>texto</p>')).toBe('');
    expect(htmlToText('<style>@media print { .a { display:none } }</style><p>texto</p>')).toBe('');
    expect(extractLinks('<style>div p {display:none}</style><a href="mailto:a@example.com">a</a>')).toEqual([]);
  });

  it('<style> sem ocultação não afeta o texto', () => {
    expect(htmlToText('<style>.a{color:red}</style><p class="a">texto</p>')).toBe('texto');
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

import { describe, expect, it } from 'vitest';
import { verifyCandidate, MIN_EVIDENCE_QUOTE } from '../../src/engine/verify.js';
import type { OriginalItem, RawCandidate, SourceConnector } from '../../src/engine/types.js';
import { SafeFetchError } from '../../src/net/safe-fetch.js';
import { FakeHttp, ctxWith, reply } from './helpers.js';

const QUOTE = 'we spend every friday exporting invoices by hand';

function connector(item: OriginalItem | null | 'throw'): SourceConnector {
  return {
    id: 'hackernews',
    search: () => Promise.resolve([]),
    fetchOriginal: () => (item === 'throw' ? Promise.reject(new Error('x')) : Promise.resolve(item)),
  };
}

const cand: RawCandidate = {
  platform: 'hackernews',
  username: 'maria_teste',
  postUrl: 'https://news.ycombinator.com/item?id=1',
  evidenceQuote: QUOTE,
  publishedAt: '2026-10-01T10:00:00Z',
  sourceType: 'comment',
};
const original: OriginalItem = {
  author: 'Maria_Teste',
  text: `Honestly,   we spend every\nfriday exporting invoices by hand and it hurts.`,
  publishedAt: '2026-10-01T10:00:00Z',
  url: 'https://news.ycombinator.com/item?id=1',
};

async function run(c: RawCandidate, item: OriginalItem | null | 'throw', http = new FakeHttp()) {
  return verifyCandidate(c, { connectors: { hackernews: connector(item) }, ctx: ctxWith(http) });
}

describe('verifyCandidate (fonte via API oficial)', () => {
  it('confirma autor (case-insensitive) e trecho (espaços e quebras normalizados) e registra url, tipo e data', async () => {
    const r = await run(cand, original);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.verified.username).toBe('Maria_Teste'); // autor como consta na fonte, não o proposto
      expect(r.verified.postUrl).toBe(cand.postUrl);
      expect(r.verified.sourceType).toBe('comment');
      expect(r.verified.postDate).toBe('2026-10-01');
      expect(r.verified.evidenceQuote).toBe(QUOTE);
    }
  });

  it('evidência falsa é descartada (trecho_ausente)', async () => {
    const r = await run({ ...cand, evidenceQuote: 'we desperately need a tool that replaces our spreadsheets' }, original);
    expect(r).toEqual({ ok: false, reason: 'trecho_ausente' });
  });

  it('trecho com uma palavra trocada é descartado (exigimos trecho exato)', async () => {
    const r = await run({ ...cand, evidenceQuote: 'we spend every monday exporting invoices by hand' }, original);
    expect(r).toEqual({ ok: false, reason: 'trecho_ausente' });
  });

  it('autor que não consta na fonte é descartado (autor_ausente)', async () => {
    const r = await run({ ...cand, username: 'outra_pessoa' }, original);
    expect(r).toEqual({ ok: false, reason: 'autor_ausente' });
  });

  it('trecho curto demais é descartado', async () => {
    const short = 'by hand';
    expect(short.length).toBeLessThan(MIN_EVIDENCE_QUOTE);
    const r = await run({ ...cand, evidenceQuote: short }, original);
    expect(r).toEqual({ ok: false, reason: 'trecho_ausente' });
  });

  it('fonte inacessível (erro ou item inexistente) descarta com fonte_inacessivel', async () => {
    expect(await run(cand, null)).toEqual({ ok: false, reason: 'fonte_inacessivel' });
    expect(await run(cand, 'throw')).toEqual({ ok: false, reason: 'fonte_inacessivel' });
  });

  it('sem conector registrado para a plataforma: fonte_inacessivel', async () => {
    const r = await verifyCandidate(cand, { connectors: {}, ctx: ctxWith(new FakeHttp()) });
    expect(r).toEqual({ ok: false, reason: 'fonte_inacessivel' });
  });

  it('data ausente na fonte vira "data indisponível"', async () => {
    const noDate: OriginalItem = { author: original.author, text: original.text, url: original.url };
    const candNoDate: RawCandidate = { platform: cand.platform, username: cand.username, postUrl: cand.postUrl, evidenceQuote: cand.evidenceQuote, sourceType: cand.sourceType };
    const r = await run(candNoDate, noDate);
    expect(r.ok && r.verified.postDate).toBe('data indisponível');
  });

  it('usa a data da fonte, não a informada pelo candidato', async () => {
    const r = await run({ ...cand, publishedAt: '2020-01-01' }, original);
    expect(r.ok && r.verified.postDate).toBe('2026-10-01');
  });
});

describe('verifyCandidate (página, via safe-fetch kind page)', () => {
  const pageUrl = 'https://forum.example.org/t/12';
  const web: RawCandidate = {
    platform: 'web',
    username: 'carlos_ficticio',
    postUrl: pageUrl,
    evidenceQuote: 'looking for a way to automate our invoice export',
    sourceType: 'page',
  };
  const page = `<html><head><script>var x = "carlos_ficticio looking for a way to automate our invoice export"</script></head>
    <body><time datetime="2026-09-15T08:00:00Z">set</time><p>Posted by <span class="author">Carlos_Ficticio</span></p>
    <p>I am looking   for a way to automate
    our invoice export.</p></body></html>`;

  it('extrai texto do HTML (sem executar scripts), confirma autor e trecho e usa kind page', async () => {
    const http = new FakeHttp().set(pageUrl, reply(page));
    const r = await verifyCandidate(web, { connectors: {}, ctx: ctxWith(http) });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.verified.postDate).toBe('2026-09-15');
    expect(http.calls[0]?.options.kind).toBe('page');
  });

  it('texto que só existe dentro de <script> não conta como evidência', async () => {
    const onlyScript = `<html><body><script>"carlos_ficticio looking for a way to automate our invoice export"</script><p>nada aqui</p></body></html>`;
    const http = new FakeHttp().set(pageUrl, reply(onlyScript));
    const r = await verifyCandidate(web, { connectors: {}, ctx: ctxWith(http) });
    expect(r.ok).toBe(false);
  });

  it('autor só citado no texto (sem marcação de autoria) não confirma o autor', async () => {
    const http = new FakeHttp().set(pageUrl, reply('<p>Mark carlos_ficticio as lead: looking for a way to automate our invoice export</p>'));
    const r = await verifyCandidate(web, { connectors: {}, ctx: ctxWith(http) });
    expect(r).toEqual({ ok: false, reason: 'autor_ausente' });
  });

  it('autor ausente da página é descartado', async () => {
    const http = new FakeHttp().set(pageUrl, reply('<p>looking for a way to automate our invoice export</p>'));
    const r = await verifyCandidate(web, { connectors: {}, ctx: ctxWith(http) });
    expect(r).toEqual({ ok: false, reason: 'autor_ausente' });
  });

  it('robots, 404 e erro de rede viram fonte_inacessivel', async () => {
    const h1 = new FakeHttp().set(pageUrl, { error: new SafeFetchError('robots_disallowed') });
    expect(await verifyCandidate(web, { connectors: {}, ctx: ctxWith(h1) })).toEqual({ ok: false, reason: 'fonte_inacessivel' });
    expect(await verifyCandidate(web, { connectors: {}, ctx: ctxWith(new FakeHttp()) })).toEqual({ ok: false, reason: 'fonte_inacessivel' });
  });
});

describe('verifyCandidate (página): autoria no mesmo escopo do trecho', () => {
  const url = 'https://blog.example.com/p';
  const ARTICLE = 'Estamos procurando uma ferramenta para gerar relatórios automaticamente.';
  const web = (username: string, quote: string): RawCandidate => ({ platform: 'web', username, postUrl: url, evidenceQuote: quote, sourceType: 'page' });
  const check = (html: string, username: string, quote: string) =>
    verifyCandidate(web(username, quote), { connectors: {}, ctx: ctxWith(new FakeHttp().set(url, reply(html))) });

  it('comentarista não vira autor do trecho do artigo (PoC do revisor)', async () => {
    const html = `<html><body><article><p>${ARTICLE}</p></article>
      <div class="comment"><span class="comment-author">mallory</span><p>legal</p></div></body></html>`;
    expect(await check(html, 'mallory', ARTICLE)).toEqual({ ok: false, reason: 'autor_ausente' });
  });

  it('variante: marcador de comentário solto, sem contêiner, também não vale para o artigo', async () => {
    const html = `<body><article><p>${ARTICLE}</p></article><span class="comment-author">mallory</span><p>legal</p></body>`;
    expect(await check(html, 'mallory', ARTICLE)).toEqual({ ok: false, reason: 'autor_ausente' });
  });

  it('variante: comentário aninhado dentro do <main> com o artigo', async () => {
    const html = `<main><article><p>${ARTICLE}</p></article><section id="comments"><div class="comment"><a class="username">mallory</a></div></section></main>`;
    expect(await check(html, 'mallory', ARTICLE)).toEqual({ ok: false, reason: 'autor_ausente' });
  });

  it('o autor do próprio comentário vale para o trecho dentro do seu comentário', async () => {
    const html = `<article><span class="author">ana_blog</span><p>outro texto do artigo</p></article>
      <div class="comment"><span class="comment-author">mallory</span><p>Estamos procurando uma ferramenta para gerar relatórios</p></div>`;
    const r = await check(html, 'mallory', 'Estamos procurando uma ferramenta para gerar relatórios');
    expect(r.ok).toBe(true);
    expect((await check(html, 'ana_blog', 'Estamos procurando uma ferramenta para gerar relatórios')).ok).toBe(false);
  });

  it('artigo com autor único confirma o autor, mesmo com comentários de outros', async () => {
    const html = `<article><span class="byline">por Ana_Blog</span><p>${ARTICLE}</p></article><div class="comment"><span class="comment-author">mallory</span></div>`;
    expect((await check(html, 'ana_blog', ARTICLE)).ok).toBe(true);
  });

  it('mais de um autor distinto no escopo: recusa', async () => {
    const html = `<article><span class="author">ana_blog</span><span class="author">bruno_blog</span><p>${ARTICLE}</p></article>`;
    expect(await check(html, 'ana_blog', ARTICLE)).toEqual({ ok: false, reason: 'autor_ausente' });
    const root = `<div class="author">ana_blog</div><p>${ARTICLE}</p><aside class="author">bruno_blog</aside>`;
    expect(await check(root, 'ana_blog', ARTICLE)).toEqual({ ok: false, reason: 'autor_ausente' });
  });

  it('autor por meta author vale como autor único da página', async () => {
    const html = `<html><head><meta name="author" content="Ana_Blog"></head><body><article><p>${ARTICLE}</p></article></body></html>`;
    expect((await check(html, 'ana_blog', ARTICLE)).ok).toBe(true);
  });

  it.each([
    ['conteúdo escondido (display:none)', `<span class="author">ana_blog</span><div style="display:none">texto escondido que ninguem ve na pagina</div>`],
    ['atributo hidden', `<span class="author">ana_blog</span><div hidden>texto escondido que ninguem ve na pagina</div>`],
    ['<style>', `<span class="author">ana_blog</span><style>/* texto escondido que ninguem ve na pagina */</style>`],
    ['<title>', `<head><title>texto escondido que ninguem ve na pagina</title></head><span class="author">ana_blog</span>`],
    ['comentário HTML', `<span class="author">ana_blog</span><!-- texto escondido que ninguem ve na pagina -->`],
  ])('evidência em %s não conta', async (_n, html) => {
    expect(await check(html, 'ana_blog', 'texto escondido que ninguem ve na pagina')).toEqual({ ok: false, reason: 'trecho_ausente' });
  });

  it('homógrafos cirílicos: autor e trecho com letra trocada não casam', async () => {
    const html = `<article><span class="author">maria_teste</span><p>${ARTICLE}</p></article>`;
    expect((await check(html, 'mаria_teste', ARTICLE)).ok).toBe(false); // "а" cirílico
    expect(await check(html, 'maria_teste', ARTICLE.replace('ferramenta', 'ferrаmenta'))).toEqual({ ok: false, reason: 'trecho_ausente' });
  });
});

describe('verifyCandidate (página): autoria de documento e contêineres de comentário', () => {
  const url = 'https://blog.example.com/p';
  const Q = 'Estamos procurando uma ferramenta para gerar relatórios automaticamente';
  const web = (username: string, quote: string): RawCandidate => ({ platform: 'web', username, postUrl: url, evidenceQuote: quote, sourceType: 'page' });
  const check = (html: string, username: string, quote: string) =>
    verifyCandidate(web(username, quote), { connectors: {}, ctx: ctxWith(new FakeHttp().set(url, reply(html))) });
  const meta = '<head><meta name="author" content="alice"></head>';

  it.each([
    ['section.comments', `<section class="comments"><p>${Q}</p></section>`],
    ['div.comment', `<div class="comment"><p>${Q}</p></div>`],
    ['div sem classe dentro de #comments', `<div id="comments"><div><p>${Q}</p></div></div>`],
    ['reply', `<div class="reply"><p>${Q}</p></div>`],
    ['itemprop comment', `<div itemprop="comment"><p>${Q}</p></div>`],
    ['aside', `<aside><p>${Q}</p></aside>`],
    ['footer', `<footer><p>${Q}</p></footer>`],
    ['form', `<form><p>${Q}</p></form>`],
    ['answer', `<div class="answer"><p>${Q}</p></div>`],
    ['review', `<div class="review"><p>${Q}</p></div>`],
  ])('autor de documento (meta alice) não cobre trecho em %s', async (_n, inner) => {
    const html = `<html>${meta}<body><article><p>texto do artigo sem relação</p></article>${inner}</body></html>`;
    expect(await check(html, 'alice', Q)).toEqual({ ok: false, reason: 'autor_ausente' });
    expect(await check(html, 'mallory', Q)).toEqual({ ok: false, reason: 'autor_ausente' });
  });

  it('PoC do revisor: meta alice, comentário de mallory com img alt=mallory', async () => {
    const html = `<html>${meta}<body><article><p>artigo</p></article><section class="comments"><div class="comment"><img alt="mallory"><div><p>${Q}</p></div></div></section></body></html>`;
    expect((await check(html, 'mallory', Q)).ok).toBe(false);
    expect((await check(html, 'alice', Q)).ok).toBe(false);
  });

  it('autor de documento cobre trecho no <article>, no articleBody e no <main>', async () => {
    for (const body of [`<article><p>${Q}</p></article>`, `<div itemprop="articleBody"><p>${Q}</p></div>`, `<main><p>${Q}</p></main>`]) {
      expect((await check(`<html>${meta}<body>${body}<section class="comments"><div class="comment">oi</div></section></body></html>`, 'alice', Q)).ok).toBe(true);
    }
  });

  it('sem <article>/<main> identificável, autor só de documento não basta', async () => {
    expect(await check(`<html>${meta}<body><div><p>${Q}</p></div></body></html>`, 'alice', Q)).toEqual({ ok: false, reason: 'autor_ausente' });
  });

  it('trecho num comentário só vale com marcador do PRÓPRIO comentário', async () => {
    const html = `<html>${meta}<body><article><p>artigo</p></article><div class="comments"><div class="comment"><span class="comment-author">mallory</span><p>${Q}</p></div><div class="comment"><span class="comment-author">outro</span><p>x</p></div></div></body></html>`;
    expect((await check(html, 'mallory', Q)).ok).toBe(true);
    expect((await check(html, 'alice', Q)).ok).toBe(false);
  });

  it('<img alt> não é autoria nem evidência', async () => {
    const html = `<html><body><article><img alt="mallory" src="x.png"><img alt="${Q}"><p>artigo qualquer</p></article></body></html>`;
    expect((await check(html, 'mallory', 'artigo qualquer')).ok).toBe(false);
    const r = await check(`<html>${meta}<body><article><img alt="${Q}"></article></body></html>`, 'alice', Q);
    expect(r).toEqual({ ok: false, reason: 'trecho_ausente' });
  });

  it('conteúdo escondido por classe ou <details> fechado não vale como evidência', async () => {
    const html = `<html>${meta}<body><article><span class="sr-only">${Q}</span><details><summary>x</summary>${Q}</details></article></body></html>`;
    expect(await check(html, 'alice', Q)).toEqual({ ok: false, reason: 'trecho_ausente' });
  });
});

describe('verifyCandidate (página): desempenho e limites', () => {
  const url = 'https://blog.example.com/big';
  const run = (html: string, quote: string) =>
    verifyCandidate({ platform: 'web', username: 'alice', postUrl: url, evidenceQuote: quote, sourceType: 'page' }, { connectors: {}, ctx: ctxWith(new FakeHttp().set(url, reply(html))) });

  const article = (n: number, Q: string): string =>
    `<html><head><meta name="author" content="alice"></head><body>${'<div>'.repeat(60)}<article>${'<p>enchimento de texto qualquer para crescer</p>'.repeat(n)}<p>${Q}</p></article>${'</div>'.repeat(60)}</body></html>`;
  const timed = async (n: number, Q: string): Promise<{ ms: number; ok: boolean; size: number }> => {
    const html = article(n, Q);
    const t = performance.now();
    const r = await run(html, Q);
    return { ms: performance.now() - t, ok: r.ok, size: html.length };
  };

  it('HTML de ~1 MB processa com folga e o tempo cresce de forma linear (não quadrática)', async () => {
    const Q = 'frase de evidência única no meio do documento grande';
    await timed(500, Q); // aquecimento
    const small = await timed(5000, Q);
    const big = await timed(20000, Q);
    expect(big.size).toBeGreaterThan(900_000);
    expect(small.ok && big.ok).toBe(true);
    expect(big.ms).toBeLessThan(5000); // limite folgado (a máquina pode estar sob carga)
    // 4x o tamanho: linear ~4x; quadrático ~16x. Margem larga contra ruído de carga.
    expect(big.ms).toBeLessThan(10 * (small.ms + 50));
  });

  it('HTML profundo demais (1 MB de <div>) é descartado rápido', async () => {
    const html = `<html><head><meta name="author" content="alice"></head><body>${'<div>'.repeat(200_000)}<article><p>frase de evidência única no meio do documento</p></article></body></html>`;
    const t = Date.now();
    const r = await run(html, 'frase de evidência única no meio do documento');
    expect(Date.now() - t).toBeLessThan(5000);
    expect(r.ok).toBe(false);
  });

  it('mais de 50 mil nós é descartado', async () => {
    const html = `<html><head><meta name="author" content="alice"></head><body><article>${'<i>a</i>'.repeat(30000)}<p>frase de evidência única no meio do documento</p></article></body></html>`;
    expect((await run(html, 'frase de evidência única no meio do documento')).ok).toBe(false);
  });
});

describe('verifyCandidate (página): autoria de documento só em estrutura inequívoca', () => {
  const url = 'https://blog.example.com/p';
  const Q = 'Estamos procurando uma ferramenta para gerar relatórios automaticamente';
  const check = (html: string, username: string) =>
    verifyCandidate({ platform: 'web', username, postUrl: url, evidenceQuote: Q, sourceType: 'page' }, { connectors: {}, ctx: ctxWith(new FakeHttp().set(url, reply(html))) });
  const meta = '<head><meta name="author" content="alice"></head>';
  const doc = (body: string) => `<html>${meta}<body>${body}</body></html>`;

  it('baseline: um único <article> limpo vale para o autor do documento', async () => {
    expect((await check(doc(`<article><h1>Título</h1><p>${Q}</p></article>`), 'alice')).ok).toBe(true);
  });

  it.each([
    ['<article> aninhado', `<article><p>post</p><article><p>${Q}</p></article></article>`],
    ['vários <article>', `<article><p>post</p></article><article><p>${Q}</p></article>`],
    ['itemtype Comment', `<article><p>post</p></article><div itemscope itemtype="https://schema.org/Comment"><p>${Q}</p></div>`],
    ['itemtype UserComments (fora do trecho)', `<article><p>${Q}</p></article><div itemscope itemtype="https://schema.org/UserComments"><p>oi</p></div>`],
    ['itemtype Answer/Question/Review', `<article><p>${Q}</p></article><div itemtype="https://schema.org/Answer"></div>`],
    ['<cite> no documento', `<article><p>${Q}</p></article><ol><li><cite>mallory</cite><p>oi</p></li></ol>`],
    ['ol/li repetidos sem classe dentro do article', `<article><ol><li><p>resposta um</p></li><li><p>${Q}</p></li></ol></article>`],
    ['div sem classe dentro do article (comentário anônimo)', `<article><p>post</p><div><p>${Q}</p></div></article>`],
    ['nome em <b> no mesmo bloco', `<article><p>post</p><section class="bloco"><b>mallory</b><p>${Q}</p></section></article>`],
    ['trecho dentro de <b>/<strong>', `<article><p><strong>${Q}</strong></p></article>`],
    ['trecho em itemprop=name', `<article><span itemprop="name">${Q}</span></article>`],
    ['trecho em <footer> do article', `<article><footer>${Q}</footer></article>`],
    ['sub-bloco com <h4> de outro nome', `<article><p>post</p><section><h4>outro</h4><p>${Q}</p></section></article>`],
    ['sub-bloco com link de perfil /u/', `<article><p>post</p><div class="msg"><a href="/u/outro">outro</a><p>${Q}</p></div></article>`],
    ['sub-bloco com link /users/', `<article><section class="s"><a href="https://x.example/users/42">42</a><p>${Q}</p></section></article>`],
    ['sub-bloco com link /@', `<article><section class="s"><a href="/@outro">o</a><p>${Q}</p></section></article>`],
    ['sub-bloco com link /profile', `<article><section class="s"><a href="/profile/outro">o</a><p>${Q}</p></section></article>`],
    ['sub-bloco com mailto', `<article><section class="s"><a href="mailto:o@example.com">o</a><p>${Q}</p></section></article>`],
    ['lista repetida com classe e links', `<article><ul class="x"><li class="y"><a>a</a> oi</li><li class="y"><a>b</a> ${Q}</li></ul></article>`],
    ['trecho em <div> com classe (não é bloco de conteúdo)', `<article><div class="x">${Q}</div></article>`],
    ['trecho em <td>', `<article><table><tr><td>${Q}</td></tr></table></article>`],
    ['nome em span.nick', `<article><p>x</p><section class="c"><span class="nick">mallory</span> <p>${Q}</p></section></article>`],
    ['nome em classe user/handle/name', `<article><p>x</p><div class="row"><span class="handle">@mallory</span><p>${Q}</p></div></article>`],
    ['nome só em img alt', `<article><p>x</p><div class="entry"><img alt="mallory"><p>${Q}</p></div></article>`],
    ['dl/dt com nome', `<article><p>x</p><dl class="t"><dt class="w">mallory</dt><dd class="q"><p>${Q}</p></dd></dl></article>`],
    ['nome em <a> para site externo', `<article><p>x</p><div class="c"><a href="https://outro.example.net/">mallory</a><p>${Q}</p></div></article>`],
    ['link externo no próprio parágrafo do trecho', `<article><p>${Q} <a href="https://outro.example.net/x">fonte</a></p></article>`],
    ['span.who / by / from / poster / writer / commenter / reply', `<article><p>x</p><div class="c"><span class="who">mallory</span><p>${Q}</p></div></article>`],
    ['span.by', `<article><p>x</p><div class="c"><span class="by">mallory</span><p>${Q}</p></div></article>`],
    ['span.commenter', `<article><p>x</p><div class="c"><span class="commenter">mallory</span><p>${Q}</p></div></article>`],
    ['h1 adicional no sub-bloco', `<article><p>x</p><section class="c"><h1>mallory</h1><p>${Q}</p></section></article>`],
    ['dois <main>', `<main><p>${Q}</p></main><main><p>x</p></main>`],
    ['<article> e articleBody fora dele', `<article><p>x</p></article><div itemprop="articleBody"><p>${Q}</p></div>`],
  ])('descarta quando há ambiguidade: %s', async (_n, body) => {
    expect(await check(doc(body), 'alice')).toEqual({ ok: false, reason: 'autor_ausente' });
    expect((await check(doc(body), 'mallory')).ok).toBe(false);
  });

  it('subtítulo h2 irmão e <h1>/<h3>/<p> diretos continuam valendo', async () => {
    for (const body of [
      `<article><h2>Sub</h2><p>${Q}</p></article>`,
      `<article><h1>${Q}</h1></article>`,
      `<article><p>antes <em>${Q}</em></p></article>`,
      `<article><h3>${Q}</h3></article>`,
      `<article><p>${Q} <a href="#nota-1">1</a></p></article>`,
      `<article><p>antes</p><img alt=""><p>${Q}</p></article>`,
    ]) expect((await check(doc(body), 'alice')).ok).toBe(true);
  });

  it('articleBody único ou <main> único sem <article> valem', async () => {
    expect((await check(doc(`<div itemprop="articleBody"><p>${Q}</p></div>`), 'alice')).ok).toBe(true);
    expect((await check(doc(`<main><p>${Q}</p></main>`), 'alice')).ok).toBe(true);
  });

  it('com ambiguidade, só vale o marcador de autoria do PRÓPRIO contêiner do trecho', async () => {
    const html = doc(`<article><p>post</p><section class="bloco"><span class="author">mallory</span><p>${Q}</p></section></article><article><p>outro</p></article>`);
    expect((await check(html, 'mallory')).ok).toBe(true);
    expect((await check(html, 'alice')).ok).toBe(false);
  });
});

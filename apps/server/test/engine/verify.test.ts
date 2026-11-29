import { describe, expect, it } from 'vitest';
import { verifyCandidate, groundSignals, MIN_EVIDENCE_QUOTE } from '../../src/engine/verify.js';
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
    <body><time datetime="2026-09-15T08:00:00Z">set</time><p>Posted by <span class="comment-author">Carlos_Ficticio</span></p>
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

describe('groundSignals', () => {
  it('mantém só sinais cujo trecho está no texto verificado', () => {
    const text = 'we spend every friday exporting invoices by hand';
    const out = groundSignals(
      [
        { kind: 'dor', quote: 'every friday exporting invoices' },
        { kind: 'demanda', quote: 'please recommend a tool for invoices' },
      ],
      text,
    );
    expect(out).toEqual([{ kind: 'dor', quote: 'every friday exporting invoices' }]);
  });
});

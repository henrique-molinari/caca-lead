import { createServer, type Server } from 'node:https';
import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SafeFetchClient, type Resolver } from '../../src/net/safe-fetch.js';
import { createHackerNewsConnector } from '../../src/engine/connectors/hackernews.js';
import { createGithubConnector, githubWebsite } from '../../src/engine/connectors/github.js';
import { createStackExchangeConnector } from '../../src/engine/connectors/stackexchange.js';
import { createWebConnector } from '../../src/engine/connectors/web.js';
import { LlmError } from '../../src/engine/llm.js';
import { SourceError, type ConnectorContext, type RawCandidate } from '../../src/engine/types.js';
import { generateTestCert, type TestCert } from '../helpers/tls.js';

let cert: TestCert;
let server: Server;
let port = 0;
type Handler = (req: IncomingMessage, res: ServerResponse, body: string) => void;
const handlers = new Map<string, Handler>();
const hits: { host: string; url: string; headers: IncomingHttpHeaders; body: string }[] = [];

const resolver: Resolver = { resolve: () => Promise.resolve(['93.184.216.34']) };
const http = (): SafeFetchClient => new SafeFetchClient({ resolver, ca: cert.cert, dial: () => ({ host: '127.0.0.1', port }) });
const warnings: string[] = [];
const ctx = (extra: Partial<ConnectorContext> = {}): ConnectorContext => ({
  http: http(),
  now: () => new Date('2026-11-29T12:00:00Z'),
  warn: (m) => warnings.push(m),
  ...extra,
});
const since = new Date('2025-11-29T00:00:00Z');

function json(data: unknown, status = 200, headers: Record<string, string> = {}): Handler {
  return (_req, res) => {
    res.writeHead(status, { 'content-type': 'application/json', ...headers });
    res.end(JSON.stringify(data));
  };
}
const on = (host: string, pathname: string, h: Handler): void => void handlers.set(`${host}${pathname}`, h);

beforeAll(async () => {
  cert = generateTestCert();
  server = createServer({ key: cert.key, cert: cert.cert }, (req, res) => {
    const host = req.headers.host ?? '';
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      const url = req.url ?? '/';
      hits.push({ host, url, headers: req.headers, body });
      const h = handlers.get(`${host}${url.split('?')[0] ?? ''}`);
      if (h) h(req, res, body);
      else {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end('{}');
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as AddressInfo).port;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
});
beforeEach(() => {
  handlers.clear();
  hits.length = 0;
  warnings.length = 0;
});

const lastHit = () => hits[hits.length - 1];

describe('Hacker News (Algolia)', () => {
  it('busca por data com tags e numericFilters da janela e devolve candidatos', async () => {
    on('hn.algolia.com', '/api/v1/search_by_date', json({
      hits: [
        { objectID: '101', author: 'maria_teste', comment_text: 'We spend every Friday exporting invoices by hand &amp; it hurts', created_at_i: 1790000000 },
        { objectID: '102', author: 'joao_teste', title: 'Ask HN: invoice tools?', story_text: '<p>Looking for something simple</p>', created_at_i: 1790000100 },
        { objectID: 'xx', author: 'ruim', comment_text: 'id inválido' },
      ],
    }));
    const out = await createHackerNewsConnector().search({ text: 'invoice export', since, limit: 20 }, ctx());
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ platform: 'hackernews', username: 'maria_teste', postUrl: 'https://news.ycombinator.com/item?id=101', sourceType: 'comment' });
    expect(out[0]?.evidenceQuote).toContain('exporting invoices by hand & it hurts');
    expect(out[1]?.sourceType).toBe('story');
    const u = new URL(`https://x${lastHit()?.url}`);
    expect(u.searchParams.get('query')).toBe('invoice export');
    expect(u.searchParams.get('tags')).toBe('(story,comment)');
    expect(u.searchParams.get('numericFilters')).toBe(`created_at_i>${Math.floor(since.getTime() / 1000)}`);
    expect(u.searchParams.get('hitsPerPage')).toBe('20');
  });

  it('fetchOriginal usa /items/{id} e só aceita URLs do HN', async () => {
    on('hn.algolia.com', '/api/v1/items/101', json({ author: 'maria_teste', text: '<p>We spend every Friday</p>', created_at_i: 1790000000 }));
    const c = createHackerNewsConnector();
    const item = await c.fetchOriginal?.({ platform: 'hackernews', username: 'maria_teste', postUrl: 'https://news.ycombinator.com/item?id=101', evidenceQuote: 'x', sourceType: 'comment' }, ctx());
    expect(item).toMatchObject({ author: 'maria_teste', text: 'We spend every Friday' });
    const bad = await c.fetchOriginal?.({ platform: 'hackernews', username: 'a', postUrl: 'https://evil.example.org/item?id=101', evidenceQuote: 'x', sourceType: 'comment' }, ctx());
    expect(bad).toBeNull();
    const missing = await c.fetchOriginal?.({ platform: 'hackernews', username: 'a', postUrl: 'https://news.ycombinator.com/item?id=999', evidenceQuote: 'x', sourceType: 'comment' }, ctx());
    expect(missing).toBeNull();
  });

  it('consulta longa vira palavras-chave (AND da API); se vier vazio, tenta só com as 2 finais', async () => {
    const seen: string[] = [];
    on('hn.algolia.com', '/api/v1/search_by_date', (req, res) => {
      const q = new URL(`https://x${req.url}`).searchParams.get('query') ?? '';
      seen.push(q);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ hits: q === 'html pdf' ? [{ objectID: '7', author: 'ana_teste', comment_text: 'Need html to pdf', created_at_i: 1790000000 }] : [] }));
    });
    const out = await createHackerNewsConnector().search({ text: 'preciso de uma ferramenta para converter HTML em PDF', since }, ctx());
    expect(seen).toEqual(['ferramenta converter html pdf', 'html pdf']);
    expect(out).toHaveLength(1);
  });

  it('429 com Retry-After vira SourceError rate_limited com retryAfterMs', async () => {
    on('hn.algolia.com', '/api/v1/search_by_date', json({}, 429, { 'retry-after': '7' }));
    const err = await createHackerNewsConnector().search({ text: 'x', since }, ctx()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SourceError);
    expect(err).toMatchObject({ kind: 'rate_limited', retryAfterMs: 7000, source: 'hackernews' });
  });

  it('5xx vira unavailable e resposta que não é objeto JSON vira bad_response (nunca lança erro cru)', async () => {
    on('hn.algolia.com', '/api/v1/search_by_date', json({}, 503));
    expect(await createHackerNewsConnector().search({ text: 'x', since }, ctx()).catch((e: unknown) => e)).toMatchObject({ kind: 'unavailable' });
    on('hn.algolia.com', '/api/v1/search_by_date', (_q, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('[1,2]');
    });
    expect(await createHackerNewsConnector().search({ text: 'x', since }, ctx()).catch((e: unknown) => e)).toMatchObject({ kind: 'bad_response' });
  });
});

describe('GitHub', () => {
  const issues = {
    items: [
      { html_url: 'https://github.com/org-a/repo-a/issues/5', title: 'Manual invoice export', body: 'We do this by hand every week.', created_at: '2026-10-10T10:00:00Z', user: { login: 'ana-teste', type: 'User' } },
      { html_url: 'https://github.com/org-a/repo-a/pull/6', title: 'PR', body: 'x', created_at: '2026-10-10T10:00:00Z', user: { login: 'x' }, pull_request: {} },
      { html_url: 'https://github.com/org-a/repo-a/issues/7', title: 'Auto', body: 'bot text', created_at: '2026-10-11T10:00:00Z', user: { login: 'dependabot[bot]', type: 'Bot' } },
    ],
  };

  it('search/issues sem token: só issues (PR ignorado), tipo do autor, aviso sobre discussões e sem Authorization', async () => {
    on('api.github.com', '/search/issues', json(issues));
    const out = await createGithubConnector().search({ text: 'invoice "export" by hand', since, limit: 10 }, ctx());
    expect(out.map((c) => c.username)).toEqual(['ana-teste', 'dependabot[bot]']);
    expect(out[1]?.authorProfile?.accountType).toBe('Bot');
    expect(warnings.join(' ')).toContain('GITHUB_API_TOKEN');
    const hit = lastHit();
    expect(hit?.headers.authorization).toBeUndefined();
    const q = new URL(`https://x${hit?.url}`).searchParams;
    expect(q.get('q')).toContain('is:issue');
    expect(q.get('q')).toContain('created:>=2025-11-29');
    expect(q.get('q')).not.toContain('"');
    expect(q.get('per_page')).toBe('10');
    expect(hits.some((h) => h.url.startsWith('/graphql'))).toBe(false);
  });

  it('com token: envia Authorization só à api.github.com e consulta discussões via GraphQL', async () => {
    on('api.github.com', '/search/issues', json({ items: [] }));
    on('api.github.com', '/graphql', json({ data: { search: { nodes: [{ url: 'https://github.com/org-b/repo-b/discussions/3', title: 'Need invoices', body: 'any tool?', createdAt: '2026-10-12T10:00:00Z', author: { login: 'bia-teste', __typename: 'User' } }, {}] } } }));
    const out = await createGithubConnector().search({ text: 'invoice', since }, ctx({ githubToken: 'token-sintetico' }));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ username: 'bia-teste', sourceType: 'discussion' });
    for (const h of hits) {
      expect(h.host).toBe('api.github.com');
      expect(h.headers.authorization).toBe('Bearer token-sintetico');
    }
    expect(warnings).toHaveLength(0);
  });

  it('403 com x-ratelimit-remaining 0 vira rate_limited usando x-ratelimit-reset', async () => {
    const reset = Math.floor(new Date('2026-11-29T12:01:00Z').getTime() / 1000);
    on('api.github.com', '/search/issues', json({ message: 'rate limit' }, 403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) }));
    const err = await createGithubConnector().search({ text: 'x', since }, ctx()).catch((e: unknown) => e);
    expect(err).toMatchObject({ kind: 'rate_limited', retryAfterMs: 60_000 });
  });

  it('403 comum vira blocked; 401 vira unauthorized', async () => {
    on('api.github.com', '/search/issues', json({}, 403));
    expect(await createGithubConnector().search({ text: 'x', since }, ctx()).catch((e: unknown) => e)).toMatchObject({ kind: 'blocked' });
    on('api.github.com', '/search/issues', json({}, 401));
    expect(await createGithubConnector().search({ text: 'x', since }, ctx()).catch((e: unknown) => e)).toMatchObject({ kind: 'unauthorized' });
  });

  it('fetchOriginal busca o issue pela API oficial; URL fora do github.com é recusada', async () => {
    on('api.github.com', '/repos/org-a/repo-a/issues/5', json({ title: 'Manual invoice export', body: 'We do this by hand every week.', created_at: '2026-10-10T10:00:00Z', user: { login: 'ana-teste' } }));
    const c = createGithubConnector();
    const base: RawCandidate = { platform: 'github', username: 'ana-teste', postUrl: 'https://github.com/org-a/repo-a/issues/5', evidenceQuote: 'x', sourceType: 'issue' };
    expect(await c.fetchOriginal?.(base, ctx())).toMatchObject({ author: 'ana-teste', publishedAt: '2026-10-10T10:00:00.000Z' });
    expect(await c.fetchOriginal?.({ ...base, postUrl: 'https://evil.example.org/org-a/repo-a/issues/5' }, ctx())).toBeNull();
    expect(await c.fetchOriginal?.({ ...base, postUrl: 'https://github.com/org-a/repo-a/issues/404' }, ctx())).toBeNull();
  });

  it('perfil público: lê site (blog) e localização, nunca o e-mail', async () => {
    on('api.github.com', '/users/ana-teste', json({ login: 'ana-teste', type: 'User', blog: 'ana.example.com', location: 'Porto, Portugal', email: 'ana@example.com' }));
    const p = await createGithubConnector().fetchAuthorProfile?.({ platform: 'github', username: 'ana-teste', postUrl: 'https://github.com/a/b/issues/1', evidenceQuote: 'x', sourceType: 'issue' }, ctx());
    expect(p).toEqual({ accountType: 'User', location: 'Porto, Portugal', websiteUrl: 'https://ana.example.com/' });
    expect(JSON.stringify(p)).not.toContain('ana@example.com');
  });

  it('githubWebsite normaliza e recusa valores estranhos', () => {
    expect(githubWebsite('https://ana.example.com/blog')).toBe('https://ana.example.com/blog');
    expect(githubWebsite('http://ana.example.com')).toBe('https://ana.example.com/');
    expect(githubWebsite('javascript:alert(1)')).toBeUndefined();
    expect(githubWebsite('duas palavras')).toBeUndefined();
    expect(githubWebsite('')).toBeUndefined();
  });
});

describe('Stack Exchange', () => {
  const base = (id: number): Record<string, unknown> => ({
    question_id: id,
    link: `https://stackoverflow.com/questions/${id}/algo`,
    title: 'How to export invoices &amp; automate?',
    body: '<p>We keep doing this by hand.</p>',
    creation_date: 1790000000,
    owner: { display_name: 'Carla &amp; Co Teste', user_type: 'registered' },
  });

  it('search/advanced + /questions/{ids} com janela fromdate, site e chave quando houver', async () => {
    on('api.stackexchange.com', '/2.3/search/advanced', json({ items: [{ question_id: 11 }, { question_id: 12 }] }));
    on('api.stackexchange.com', '/2.3/questions/11;12', json({ items: [base(11), base(12)] }));
    const out = await createStackExchangeConnector().search({ text: 'export invoices', since, limit: 25 }, ctx({ stackExchangeKey: 'chave-sintetica' }));
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ platform: 'stackexchange', username: 'Carla & Co Teste', sourceType: 'question', postUrl: 'https://stackoverflow.com/questions/11/algo' });
    expect(out[0]?.evidenceQuote).toBe('How to export invoices & automate?. We keep doing this by hand.');
    const q = new URL(`https://x${hits[0]?.url}`).searchParams;
    expect(q.get('fromdate')).toBe(String(Math.floor(since.getTime() / 1000)));
    expect(q.get('site')).toBe('stackoverflow');
    expect(q.get('key')).toBe('chave-sintetica');
    expect(q.get('pagesize')).toBe('25');
  });

  it('consulta longa vira palavras-chave e a segunda tentativa não derruba a busca', async () => {
    const qs: string[] = [];
    on('api.stackexchange.com', '/2.3/search/advanced', (req, res) => {
      qs.push(new URL(`https://x${req.url}`).searchParams.get('q') ?? '');
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ items: [] }));
    });
    const out = await createStackExchangeConnector().search({ text: 'looking for a tool to generate PDF from HTML', since }, ctx());
    expect(out).toEqual([]);
    expect(qs).toEqual(['tool generate pdf html', 'pdf html']);
  });

  it('respeita o campo backoff: não chama de novo antes do prazo', async () => {
    let now = 1_000_000;
    on('api.stackexchange.com', '/2.3/search/advanced', json({ items: [], backoff: 10 }));
    const c = createStackExchangeConnector({ now: () => now });
    await c.search({ text: 'x', since }, ctx());
    const calls = hits.length;
    const err = await c.search({ text: 'yy', since }, ctx()).catch((e: unknown) => e);
    expect(err).toMatchObject({ kind: 'rate_limited', retryAfterMs: 10_000, source: 'stackexchange' });
    expect(hits).toHaveLength(calls); // nenhuma chamada nova
    now += 10_001;
    await c.search({ text: 'zz', since }, ctx());
    expect(hits.length).toBeGreaterThan(calls);
  });

  it('throttle_violation (error_id 502) vira rate_limited com o tempo informado', async () => {
    on('api.stackexchange.com', '/2.3/search/advanced', json({ error_id: 502, error_name: 'throttle_violation', error_message: 'too many requests from this IP, more requests available in 120 seconds' }, 400));
    const err = await createStackExchangeConnector().search({ text: 'x', since }, ctx()).catch((e: unknown) => e);
    expect(err).toMatchObject({ kind: 'rate_limited', retryAfterMs: 120_000 });
  });

  it('fetchOriginal: só hosts Stack Exchange; confere autor e texto', async () => {
    on('api.stackexchange.com', '/2.3/questions/11', json({ items: [base(11)] }));
    const c = createStackExchangeConnector();
    const cand: RawCandidate = { platform: 'stackexchange', username: 'Carla & Co Teste', postUrl: 'https://stackoverflow.com/questions/11/algo', evidenceQuote: 'x', sourceType: 'question' };
    expect(await c.fetchOriginal?.(cand, ctx())).toMatchObject({ author: 'Carla & Co Teste' });
    expect(await c.fetchOriginal?.({ ...cand, postUrl: 'https://evil.example.org/questions/11/x' }, ctx())).toBeNull();
  });
});

describe('Web (web_search)', () => {
  const found = [
    { username: 'ana_ficticia', postUrl: 'https://forum.example.org/t/1', evidenceQuote: 'preciso automatizar faturas', publishedAt: '2026-09-01' },
    { username: 'rede', postUrl: 'https://www.linkedin.com/posts/abc', evidenceQuote: 'preciso automatizar faturas' },
    { username: 'antigo', postUrl: 'https://forum.example.org/t/2', evidenceQuote: 'preciso automatizar faturas', publishedAt: '2020-01-01' },
  ];

  it('converte candidatos, descarta redes fechadas e itens fora da janela', async () => {
    const calls: string[] = [];
    const c = createWebConnector({ searchWeb: (i) => (calls.push(i.query), Promise.resolve(found)) }, { maxUsesPerQuery: 2 });
    const out = await c.search({ text: 'faturas manual', since }, ctx());
    expect(out.map((x) => x.username)).toEqual(['ana_ficticia']);
    expect(out[0]).toMatchObject({ platform: 'web', sourceType: 'page' });
    expect(calls[0]).toContain('faturas manual');
  });

  it('falhas do LLM/ferramenta viram SourceError tipado', async () => {
    const mk = (e: unknown) => createWebConnector({ searchWeb: () => Promise.reject(e) });
    expect(await mk(new LlmError('web_search_erro', 'too_many_requests')).search({ text: 'x', since }, ctx()).catch((e: unknown) => e)).toMatchObject({ kind: 'rate_limited' });
    expect(await mk(new LlmError('saida_invalida')).search({ text: 'x', since }, ctx()).catch((e: unknown) => e)).toMatchObject({ kind: 'bad_response' });
    expect(await mk(new LlmError('limite_buscas_web')).search({ text: 'x', since }, ctx()).catch((e: unknown) => e)).toMatchObject({ kind: 'unsupported' });
    expect(await mk(new Error('x')).search({ text: 'x', since }, ctx()).catch((e: unknown) => e)).toMatchObject({ kind: 'unavailable' });
  });
});

describe('SSRF nos conectores', () => {
  it('não há como apontar um conector para host fora da lista oficial', async () => {
    const c = createHackerNewsConnector();
    const err = await c.search({ text: 'x', since }, ctx({ http: new SafeFetchClient({ resolver, ca: cert.cert, dial: () => ({ host: '127.0.0.1', port }), apiHosts: ['api.github.com'] }) })).catch((e: unknown) => e);
    expect(err).toMatchObject({ kind: 'blocked' });
  });
});

import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { sessionCookieOptions } from '../src/auth.js';
import { toErrorResponse } from '../src/errors.js';
import { startApp, TEST_PASSWORD, type TestApp } from './helpers/app.js';

let t: TestApp | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

const UUID = '3f2b8f0e-6c1d-4b8e-9a52-1d2f3a4b5c6d';

describe('negar por padrão: rotas sem sessão => 401', () => {
  const routes: [string, string, string?][] = [
    ['GET', '/api/searches/current'],
    ['POST', '/api/searches', '{"url":"https://exemplo.test/"}'],
    ['DELETE', `/api/searches/${UUID}`],
    ['POST', `/api/searches/${UUID}/cancel`, '{}'],
    ['GET', `/api/searches/${UUID}/events`],
    ['GET', `/api/searches/${UUID}/export.csv`],
    ['GET', `/api/searches/${UUID}/export.xlsx`],
    ['GET', `/api/searches/${UUID}/leads`],
    ['POST', '/api/suppress', '{"identifier":"x"}'],
    ['GET', '/api/session'],
    ['POST', '/api/logout', '{}'],
    ['GET', '/api/rota-que-nao-existe'],
    ['POST', '/api/outra', '{}'],
  ];
  for (const [method, path, body] of routes) {
    it(`${method} ${path.replace(UUID, ':id')}`, async () => {
      t = await startApp();
      const r = await t.req(method, path, body !== undefined ? { body } : {});
      expect(r.status).toBe(401);
      expect(r.json()).toEqual({ error: { code: 'unauthorized', message: 'Autenticação necessária.' } });
    });
  }

  it('cookie inválido ou forjado não autentica', async () => {
    t = await startApp();
    for (const c of ['caca_session=abc', `caca_session=${'0'.repeat(64)}`, "caca_session=' OR 1=1 --"]) {
      expect((await t.req('GET', '/api/session', { cookie: c })).status).toBe(401);
    }
  });

  it('health é público e devolve apenas {ok:true}', async () => {
    t = await startApp();
    const r = await t.req('GET', '/api/health');
    expect(r.status).toBe(200);
    expect(r.json()).toEqual({ ok: true });
  });
});

describe('Host e Origin', () => {
  it('Host inválido => 403 (inclusive no health)', async () => {
    t = await startApp();
    for (const host of ['evil.com', 'evil.com:80', '127.0.0.1:1', '127.0.0.1', 'localhost', '127.0.0.1.evil.com', '[::1]:' + t.port]) {
      const r = await t.req('GET', '/api/health', { headers: { host } });
      expect(r.status, host).toBe(403);
    }
  });

  it('aceita localhost:PORT e 127.0.0.1:PORT', async () => {
    t = await startApp();
    expect((await t.req('GET', '/api/health', { headers: { host: `localhost:${t.port}` } })).status).toBe(200);
    expect((await t.req('GET', '/api/health', { headers: { host: `127.0.0.1:${t.port}` } })).status).toBe(200);
  });

  it('Origin de outra origem => 403, inclusive "null"', async () => {
    t = await startApp();
    for (const origin of ['http://evil.com', 'null', `http://127.0.0.1:${t.port + 1}`, 'https://localhost']) {
      expect((await t.req('GET', '/api/health', { headers: { origin } })).status, origin).toBe(403);
    }
  });

  it('Origin da mesma origem passa', async () => {
    t = await startApp();
    const r = await t.req('GET', '/api/health', { headers: { origin: `http://localhost:${t.port}`, host: `localhost:${t.port}` } });
    expect(r.status).toBe(200);
  });

  it('POST sem Origin e sem Sec-Fetch-Site => 403; com same-origin passa; cross-site => 403', async () => {
    t = await startApp();
    const body = JSON.stringify({ password: 'qualquer' });
    expect((await t.req('POST', '/api/login', { body, origin: false })).status).toBe(403);
    expect((await t.req('POST', '/api/login', { body, origin: false, headers: { 'sec-fetch-site': 'same-origin' } })).status).toBe(401);
    expect((await t.req('POST', '/api/login', { body, origin: false, headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(403);
    expect((await t.req('POST', '/api/login', { body, origin: false, headers: { 'sec-fetch-site': 'same-site' } })).status).toBe(403);
  });

  it('DELETE sem Origin => 403 mesmo com sessão', async () => {
    t = await startApp();
    const cookie = await t.session();
    expect((await t.req('DELETE', `/api/searches/${UUID}`, { cookie, origin: false })).status).toBe(403);
  });
});

describe('login e sessão', () => {
  it('senha errada => 401 genérico, sem cookie', async () => {
    t = await startApp();
    const r = await t.login('senha-errada');
    expect(r.status).toBe(401);
    expect(r.json()).toEqual({ error: { code: 'invalid_credentials', message: 'Credenciais inválidas.' } });
    expect(r.headers['set-cookie']).toBeUndefined();
  });

  it('corpo inválido (campo extra, vazio) => 400', async () => {
    t = await startApp();
    expect((await t.req('POST', '/api/login', { body: '{"password":"x","a":1}' })).status).toBe(400);
    expect((await t.req('POST', '/api/login', { body: '{}' })).status).toBe(400);
    expect((await t.req('POST', '/api/login', { body: 'não é json' })).status).toBe(400);
  });

  it('login correto emite cookie HttpOnly, SameSite=Strict, Path=/, 8h, sem Secure em http', async () => {
    t = await startApp();
    const r = await t.login();
    expect(r.status).toBe(200);
    expect(r.json()).toEqual({ ok: true });
    const sc = String(r.headers['set-cookie']);
    expect(sc).toMatch(/^caca_session=[0-9a-f]{64};/);
    expect(sc).toContain('HttpOnly');
    expect(sc).toContain('SameSite=Strict');
    expect(sc).toContain('Path=/');
    expect(sc).toContain('Max-Age=28800');
    expect(sc).not.toContain('Secure');
  });

  it('flags de cookie: Secure quando a requisição é HTTPS', () => {
    expect(sessionCookieOptions(true)).toMatchObject({ secure: true, httpOnly: true, sameSite: 'strict', path: '/', maxAge: 28800 });
    expect(sessionCookieOptions(false)).toMatchObject({ secure: false, httpOnly: true, sameSite: 'strict' });
  });

  it('ids de sessão são aleatórios e diferentes', async () => {
    t = await startApp();
    const a = await t.session();
    const b = await t.session();
    expect(a).not.toBe(b);
  });

  it('sessão válida acessa /api/session; logout invalida; sessão expira em 8h', async () => {
    t = await startApp();
    const cookie = await t.session();
    expect((await t.req('GET', '/api/session', { cookie })).json()).toEqual({ ok: true });
    const out = await t.req('POST', '/api/logout', { cookie, body: '{}' });
    expect(out.status).toBe(200);
    expect(String(out.headers['set-cookie'])).toContain('caca_session=;');
    expect((await t.req('GET', '/api/session', { cookie })).status).toBe(401);

    const c2 = await t.session();
    expect((await t.req('GET', '/api/session', { cookie: c2 })).status).toBe(200);
    t.setNow(Date.now() + 8 * 3600_000 + 5000);
    expect((await t.req('GET', '/api/session', { cookie: c2 })).status).toBe(401);
  });

  it('limita tentativas: 5 falhas por IP => 429, mesmo com a senha correta', async () => {
    t = await startApp();
    for (let i = 0; i < 5; i++) expect((await t.login('errada-' + i)).status).toBe(401);
    const blocked = await t.login(TEST_PASSWORD);
    expect(blocked.status).toBe(429);
    expect(blocked.json()).toMatchObject({ error: { code: 'too_many_attempts' } });
    expect(blocked.headers['set-cookie']).toBeUndefined();
    // janela de 15 min
    t.setNow(Date.now() + 15 * 60_000 + 1000);
    expect((await t.login(TEST_PASSWORD)).status).toBe(200);
  });

  it('aplica atraso fixo nas falhas', async () => {
    t = await startApp({ loginDelayMs: 200 });
    const t0 = Date.now();
    await t.login('errada');
    expect(Date.now() - t0).toBeGreaterThanOrEqual(190);
  });
});

describe('cabeçalhos de segurança', () => {
  const CSP =
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

  it('CSP restritiva e demais cabeçalhos em respostas de API, 404 e erros', async () => {
    t = await startApp();
    for (const path of ['/api/health', '/api/session', '/nao-existe']) {
      const r = await t.req('GET', path);
      expect(r.headers['content-security-policy'], path).toBe(CSP);
      expect(r.headers['x-content-type-options']).toBe('nosniff');
      expect(r.headers['referrer-policy']).toBe('no-referrer');
      expect(r.headers['x-frame-options']).toBe('DENY');
      expect(r.headers['x-powered-by']).toBeUndefined();
    }
    const bad = await t.req('GET', '/api/health', { headers: { host: 'evil.com' } });
    expect(bad.headers['content-security-policy']).toBe(CSP);
  });

  it('Cache-Control no-store nas rotas /api', async () => {
    t = await startApp();
    expect((await t.req('GET', '/api/health')).headers['cache-control']).toBe('no-store');
    expect((await t.req('GET', '/api/session')).headers['cache-control']).toBe('no-store');
  });
});

describe('limites e erros', () => {
  it('corpo maior que 64 KB => 413 sem stack', async () => {
    t = await startApp();
    const r = await t.req('POST', '/api/login', { body: JSON.stringify({ password: 'a'.repeat(70 * 1024) }) });
    expect(r.status).toBe(413);
    expect(r.json()).toMatchObject({ error: { code: 'payload_too_large' } });
    expect(r.text).not.toMatch(/stack|\bat \w|node_modules|\.ts:/);
  });

  it('limite global de requisições => 429 no formato de erro', async () => {
    t = await startApp({ globalRateLimit: { max: 5, timeWindowMs: 60_000 } });
    const statuses: number[] = [];
    for (let i = 0; i < 8; i++) statuses.push((await t.req('GET', '/api/health')).status);
    expect(statuses.slice(0, 5)).toEqual([200, 200, 200, 200, 200]);
    expect(statuses.slice(5).every((s) => s === 429)).toBe(true);
    const r = await t.req('GET', '/api/health');
    expect(r.json()).toMatchObject({ error: { code: 'rate_limited' } });
  });

  it('content-type não suportado => 415 em JSON, sem stack', async () => {
    t = await startApp();
    const r = await t.req('POST', '/api/login', { body: 'password=x', headers: { 'content-type': 'application/xml' } });
    expect(r.status).toBe(415);
    expect(r.json()).toMatchObject({ error: { code: 'unsupported_media_type' } });
  });

  it('404 de rota não-API não vaza detalhes', async () => {
    t = await startApp();
    const r = await t.req('GET', '/nao-existe');
    expect(r.status).toBe(404);
    expect(r.json()).toEqual({ error: { code: 'not_found', message: 'Não encontrado.' } });
  });

  it('toErrorResponse oculta mensagem e stack de erros internos', () => {
    const err = new Error('segredo: sk-ant-xyz dentro da mensagem');
    const r = toErrorResponse(err);
    expect(r.status).toBe(500);
    expect(r.body).toEqual({ error: { code: 'internal_error', message: 'Erro interno.' } });
    expect(JSON.stringify(r.body)).not.toContain('sk-ant');
  });
});

describe('rotas de busca: validação de entrada e ids desconhecidos', () => {
  it('validam entrada com Zod estrito; ids desconhecidos => 404; sem busca => 404 em current', async () => {
    t = await startApp();
    const cookie = await t.session();
    const post = (body: string) => t!.req('POST', '/api/searches', { cookie, body });
    expect((await post('{"url":"nao-url"}')).status).toBe(400);
    expect((await post('{"url":"http://exemplo.test/"}')).status).toBe(400);
    expect((await post('{"url":"https://exemplo.test/","x":1}')).status).toBe(400);
    expect((await post('{"url":"https://github.com/so-dono"}')).status).toBe(400);

    expect((await t.req('DELETE', '/api/searches/abc', { cookie })).status).toBe(400);
    for (const [m, p] of [
      ['GET', '/api/searches/current'],
      ['DELETE', `/api/searches/${UUID}`],
      ['POST', `/api/searches/${UUID}/cancel`],
      ['GET', `/api/searches/${UUID}/events`],
      ['GET', `/api/searches/${UUID}/export.csv`],
      ['GET', `/api/searches/${UUID}/export.xlsx`],
      ['GET', `/api/searches/${UUID}/leads`],
    ] as const) {
      const r = await t.req(m, p, { cookie, ...(m === 'POST' ? { body: '{}' } : {}) });
      expect(r.status, `${m} ${p}`).toBe(404);
      expect(r.json()).toMatchObject({ error: { code: 'not_found' } });
    }
  });

  it('GET /api/session: {ok:true}; com modo demo, {ok:true, demo:true}', async () => {
    t = await startApp();
    expect((await t.req('GET', '/api/session', { cookie: await t.session() })).json()).toEqual({ ok: true });
    await t.close();
    t = await startApp({ demo: true });
    expect((await t.req('GET', '/api/session', { cookie: await t.session() })).json()).toEqual({ ok: true, demo: true });
  });

  it('POST /api/suppress grava só o hash e é idempotente', async () => {
    t = await startApp();
    const cookie = await t.session();
    expect((await t.req('POST', '/api/suppress', { cookie, body: '{"identifier":""}' })).status).toBe(400);
    const r1 = await t.req('POST', '/api/suppress', { cookie, body: '{"identifier":"@Pessoa.Teste"}' });
    expect(r1.status).toBe(200);
    expect(r1.json()).toEqual({ ok: true });
    expect((await t.req('POST', '/api/suppress', { cookie, body: '{"identifier":"pessoa.teste"}' })).status).toBe(200);
  });
});

describe('servidor', () => {
  it('escuta somente em 127.0.0.1', async () => {
    t = await startApp();
    const addr = t.app.server.address();
    expect(addr).toMatchObject({ address: '127.0.0.1', family: 'IPv4' });
  });
});

describe('logs', () => {
  it('redige cookie/authorization e não registra corpo nem query de URL', async () => {
    const lines: string[] = [];
    const stream = new Writable({
      write(chunk: Buffer, _enc, cb) {
        lines.push(chunk.toString('utf8'));
        cb();
      },
    });
    t = await startApp({ logger: { level: 'info', stream } });
    const cookie = await t.session();
    await t.req('POST', '/api/searches', {
      cookie,
      headers: { authorization: 'Bearer token-secreto-xyz' },
      body: JSON.stringify({ url: 'https://exemplo.test/alvo-sigiloso?q=consulta-secreta' }),
    });
    await t.req('GET', '/api/health?token=query-secreta');
    await t.login('senha-errada-sigilosa');
    const all = lines.join('');
    expect(all.length).toBeGreaterThan(0);
    for (const s of ['token-secreto-xyz', 'alvo-sigiloso', 'consulta-secreta', 'query-secreta', 'senha-errada-sigilosa', cookie.split('=')[1] ?? 'x', TEST_PASSWORD]) {
      expect(all, s).not.toContain(s);
    }
  });
});

describe('estáticos de apps/web/dist', () => {
  it('serve index.html sem sessão, com CSP, e mantém /api protegido; sem traversal', async () => {
    const dist = mkdtempSync(join(tmpdir(), 'cl-dist-'));
    writeFileSync(join(dist, 'index.html'), '<!doctype html><title>app sintético</title>');
    writeFileSync(join(dist, 'app.js'), 'console.log(1)');
    t = await startApp({ webDist: dist });
    const home = await t.req('GET', '/');
    expect(home.status).toBe(200);
    expect(home.text).toContain('app sintético');
    expect(home.headers['content-security-policy']).toContain("default-src 'self'");
    expect((await t.req('GET', '/app.js')).status).toBe(200);
    expect((await t.req('GET', '/rota-spa')).text).toContain('app sintético');
    expect((await t.req('GET', '/api/session')).status).toBe(401);
    const trav = await t.req('GET', '/..%2f..%2fpackage.json');
    expect(trav.text).not.toContain('"workspaces"');
  });

  it('sem dist, / devolve 404 em JSON', async () => {
    t = await startApp({ webDist: join(process.cwd(), 'nao-existe-dist') });
    expect((await t.req('GET', '/')).status).toBe(404);
  });
});

describe('S-01: variantes codificadas/normalizadas de /api sem sessão => 401', () => {
  const UUID2 = '3f2b8f0e-6c1d-4b8e-9a52-1d2f3a4b5c6d';
  const prefixes = ['/%61pi', '/ap%69', '/%2561pi', '//api', '/./api', '/api/../api', '/API', '/Api', '/%41PI', '/api/', '/x/../api', '/%2e/api', '/api%2f', '/%61%70%69'];
  const targets: [string, string, string?][] = [
    ['GET', '/session'],
    ['GET', '/searches/current'],
    ['POST', '/suppress', '{"identifier":"x"}'],
    ['POST', '/logout', '{}'],
    ['GET', `/searches/${UUID2}/events`],
    ['GET', `/searches/${UUID2}/export.csv`],
    ['GET', `/searches/${UUID2}/export.xlsx`],
    ['DELETE', `/searches/${UUID2}`],
    ['GET', '/nao-existe'],
  ];
  for (const prefix of prefixes) {
    it(`prefixo ${prefix}`, async () => {
      t = await startApp();
      for (const [m, p, body] of targets) {
        const r = await t.req(m, `${prefix}${p}`, body !== undefined ? { body } : {});
        expect(r.status, `${m} ${prefix}${p}`).toBe(401);
        expect(r.headers['cache-control']).toBe('no-store');
      }
    });
  }

  it('variantes codificadas também são negadas com web dist presente e com sessão passam normalmente', async () => {
    const dist = mkdtempSync(join(tmpdir(), 'cl-dist-'));
    writeFileSync(join(dist, 'index.html'), '<!doctype html><title>x</title>');
    t = await startApp({ webDist: dist });
    expect((await t.req('GET', '/%61pi/session')).status).toBe(401);
    expect((await t.req('GET', '/%61pi/health')).status).toBe(401);
    const cookie = await t.session();
    expect((await t.req('GET', '/api/session', { cookie })).status).toBe(200);
  });

  it('variantes de login/health não viram rotas públicas', async () => {
    t = await startApp();
    expect((await t.req('GET', '/%61pi/health')).status).toBe(401);
    expect((await t.req('POST', '/%61pi/login', { body: '{"password":"x"}' })).status).toBe(401);
  });
});

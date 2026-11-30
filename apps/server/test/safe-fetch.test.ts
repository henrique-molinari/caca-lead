import { createServer, type Server } from 'node:https';
import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { deflateSync, gzipSync } from 'node:zlib';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SafeFetchClient, SafeFetchError, type Resolver } from '../src/net/safe-fetch.js';
import { generateTestCert, type TestCert } from './helpers/tls.js';

const PUBLIC_IP = '93.184.216.34';

type Handler = (req: IncomingMessage, res: ServerResponse) => void;

let cert: TestCert;
let server: Server;
let port = 0;
const handlers = new Map<string, Handler>();
const hits: { path: string; headers: IncomingHttpHeaders }[] = [];
const dns = new Map<string, string[]>();
let resolveCalls: string[] = [];

const resolver: Resolver = {
  async resolve(hostname) {
    resolveCalls.push(hostname);
    const r = dns.get(hostname);
    if (!r) throw new Error('ENOTFOUND');
    return r;
  },
};

function client(extra: Partial<ConstructorParameters<typeof SafeFetchClient>[0]> = {}): SafeFetchClient {
  return new SafeFetchClient({
    resolver,
    ca: cert.cert,
    dial: () => ({ host: '127.0.0.1', port }),
    ...extra,
  });
}

function html(body: string, type = 'text/html; charset=utf-8'): Handler {
  return (_req, res) => {
    res.writeHead(200, { 'content-type': type });
    res.end(body);
  };
}

function redirect(location: string, status = 302): Handler {
  return (_req, res) => {
    res.writeHead(status, { location });
    res.end();
  };
}

async function expectCode(p: Promise<unknown>, code: string): Promise<void> {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err, `esperava erro ${code}`).toBeInstanceOf(SafeFetchError);
  expect((err as SafeFetchError).code).toBe(code);
}

beforeAll(async () => {
  cert = generateTestCert();
  server = createServer({ key: cert.key, cert: cert.cert }, (req, res) => {
    const path = req.url ?? '/';
    hits.push({ path, headers: req.headers });
    const h = handlers.get(path.split('?')[0] ?? '');
    if (h) h(req, res);
    else {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('nada');
    }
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
  dns.clear();
  resolveCalls = [];
  dns.set('site.example.test', [PUBLIC_IP]);
  dns.set('other.example.test', [PUBLIC_IP]);
  dns.set('api.github.com', [PUBLIC_IP]);
  handlers.set('/ok', html('<p>olá</p>'));
});

describe('SafeFetchClient: caminho feliz', () => {
  it('busca página https com Host e SNI corretos e verificação TLS normal', async () => {
    const r = await client().fetch('https://site.example.test/ok', { kind: 'page' });
    expect(r.status).toBe(200);
    expect(r.text()).toBe('<p>olá</p>');
    expect(hits.find((h) => h.path === '/ok')?.headers.host).toBe('site.example.test');
  });

  it('promove http para https', async () => {
    const r = await client().fetch('http://site.example.test/ok', { kind: 'page' });
    expect(r.url).toBe('https://site.example.test/ok');
    expect(r.status).toBe(200);
  });

  it('sem a CA injetada a verificação TLS falha (não há desligamento)', async () => {
    const c = new SafeFetchClient({ resolver, dial: () => ({ host: '127.0.0.1', port }) });
    await expectCode(c.fetch('https://api.github.com/v1/x', { kind: 'api' }), 'tls_error');
  });
});

describe('SafeFetchClient: destinos internos', () => {
  const bad: [string, string][] = [
    ['loopback', '127.0.0.1'],
    ['metadata', '169.254.169.254'],
    ['loopback v6', '::1'],
    ['10.x', '10.1.2.3'],
    ['172.16.x', '172.16.5.5'],
    ['192.168.x', '192.168.0.10'],
    ['CGNAT', '100.64.1.1'],
    ['NAT64 com metadata', '64:ff9b::a9fe:a9fe'],
    ['IPv4 mapeado', '::ffff:127.0.0.1'],
    ['link-local v6', 'fe80::1'],
  ];
  for (const [nome, ip] of bad) {
    it(`bloqueia DNS que resolve para ${nome} (${ip})`, async () => {
      dns.set('evil.example.test', [ip]);
      await expectCode(client().fetch('https://evil.example.test/ok', { kind: 'page' }), 'blocked_address');
      expect(hits).toHaveLength(0);
    });
  }

  it('bloqueia quando metade dos IPs é pública e metade privada', async () => {
    dns.set('mix.example.test', [PUBLIC_IP, '10.0.0.7']);
    await expectCode(client().fetch('https://mix.example.test/ok', { kind: 'page' }), 'blocked_address');
    expect(hits).toHaveLength(0);
  });

  it('bloqueia DNS sem resposta', async () => {
    await expectCode(client().fetch('https://naoexiste.example.test/', { kind: 'page' }), 'dns_failure');
  });

  const literals = [
    'https://2130706433/',
    'https://0x7f.000.1/',
    'https://127.0.0.1/',
    'https://017700000001/',
    'https://[::1]/',
    'https://169.254.169.254/latest',
    'https://8.8.8.8/',
  ];
  for (const lit of literals) {
    it(`recusa host numérico/IP literal ${lit}`, async () => {
      await expectCode(client().fetch(lit, { kind: 'page' }), 'ip_literal_not_allowed');
      expect(resolveCalls).toHaveLength(0);
    });
  }

  it('recusa credenciais na URL', async () => {
    await expectCode(client().fetch('https://user:senha@site.example.test/ok', { kind: 'page' }), 'credentials_in_url');
  });

  it('recusa porta diferente de 443 e esquemas não web', async () => {
    await expectCode(client().fetch('https://site.example.test:8443/ok', { kind: 'page' }), 'port_not_allowed');
    await expectCode(client().fetch('ftp://site.example.test/ok', { kind: 'page' }), 'scheme_not_allowed');
    await expectCode(client().fetch('file:///etc/passwd', { kind: 'page' }), 'scheme_not_allowed');
    await expectCode(client().fetch('nao-e-url', { kind: 'page' }), 'invalid_url');
  });
});

describe('SafeFetchClient: redirecionamentos', () => {
  it('segue redirecionamento para destino público', async () => {
    handlers.set('/r', redirect('https://other.example.test/ok'));
    const r = await client().fetch('https://site.example.test/r', { kind: 'page' });
    expect(r.url).toBe('https://other.example.test/ok');
    expect(r.text()).toContain('olá');
  });

  it('corpo de redirect infinito não é lido (MM-API-08-1): segue o destino sem esperar o corpo e fecha a conexão', async () => {
    let closed = false;
    handlers.set('/rinf', (_req, res) => {
      res.writeHead(302, { location: 'https://other.example.test/ok' });
      const t = setInterval(() => res.write('x'.repeat(16 * 1024)), 1);
      res.on('close', () => {
        closed = true;
        clearInterval(t);
      });
    });
    const started = Date.now();
    const r = await client().fetch('https://site.example.test/rinf', { kind: 'page' });
    expect(r.url).toBe('https://other.example.test/ok');
    expect(Date.now() - started).toBeLessThan(2000);
    await new Promise((ok) => setTimeout(ok, 100));
    expect(closed).toBe(true);
  });

  it('revalida cada salto: redirecionamento para host que resolve a IP privado', async () => {
    dns.set('evil.example.test', ['10.0.0.1']);
    handlers.set('/r', redirect('https://evil.example.test/ok'));
    await expectCode(client().fetch('https://site.example.test/r', { kind: 'page' }), 'blocked_address');
  });

  const targets = [
    'https://169.254.169.254/latest/meta-data',
    'https://127.0.0.1/',
    'https://2130706433/',
    'https://[::1]/',
    'https://user:x@other.example.test/ok',
    'https://other.example.test:9999/ok',
  ];
  for (const target of targets) {
    it(`bloqueia redirecionamento para ${target}`, async () => {
      handlers.set('/r', redirect(target, 301));
      const err = await client()
        .fetch('https://site.example.test/r', { kind: 'page' })
        .then(
          () => null,
          (e: unknown) => e,
        );
      expect(err).toBeInstanceOf(SafeFetchError);
    });
  }

  it('limita a 5 redirecionamentos', async () => {
    handlers.set('/loop', redirect('/loop'));
    await expectCode(client().fetch('https://site.example.test/loop', { kind: 'page' }), 'too_many_redirects');
    expect(hits.filter((h) => h.path === '/loop')).toHaveLength(6);
  });

  it('remove credenciais de cabeçalho em redirecionamento entre origens', async () => {
    handlers.set('/r', redirect('https://other.example.test/ok'));
    await client().fetch('https://site.example.test/r', {
      kind: 'page',
      headers: { authorization: 'Bearer x', 'x-api-key': 'k' },
    });
    const last = hits.at(-1);
    expect(last?.path).toBe('/ok');
    expect(last?.headers.authorization).toBeUndefined();
    expect(last?.headers['x-api-key']).toBeUndefined();
  });
});

describe('SafeFetchClient: resposta', () => {
  it('rejeita content-type fora da lista', async () => {
    handlers.set('/img', html('PNG', 'image/png'));
    await expectCode(client().fetch('https://site.example.test/img', { kind: 'page' }), 'content_type_not_allowed');
  });

  it('aceita content-type extra quando a chamada permite', async () => {
    handlers.set('/xml', html('<a/>', 'application/xml'));
    const r = await client().fetch('https://site.example.test/xml', {
      kind: 'page',
      allowedContentTypes: ['application/xml'],
    });
    expect(r.status).toBe(200);
  });

  it('rejeita corpo maior que o limite (stream sem content-length)', async () => {
    handlers.set('/big', (_q, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.write(Buffer.alloc(1024 * 1024, 97));
      res.write(Buffer.alloc(1024 * 1024, 97));
      res.end(Buffer.alloc(1024 * 1024, 97));
    });
    await expectCode(client().fetch('https://site.example.test/big', { kind: 'page' }), 'body_too_large');
  });

  it('rejeita corpo maior que o limite informado em content-length', async () => {
    handlers.set('/big2', (_q, res) => {
      res.writeHead(200, { 'content-type': 'text/html', 'content-length': String(5 * 1024 * 1024) });
      res.end('x');
    });
    await expectCode(client().fetch('https://site.example.test/big2', { kind: 'page' }), 'body_too_large');
  });

  it('respeita maxBodyBytes por chamada', async () => {
    handlers.set('/m', html('x'.repeat(2000)));
    await expectCode(client().fetch('https://site.example.test/m', { kind: 'page', maxBodyBytes: 1000 }), 'body_too_large');
  });

  it('estoura o tempo total', async () => {
    handlers.set('/hang', () => {
      /* nunca responde */
    });
    await expectCode(
      client({ totalTimeoutMs: 400 }).fetch('https://site.example.test/hang', { kind: 'page' }),
      'timeout',
    );
  });

  it('anuncia só gzip e deflate e decodifica gzip e deflate', async () => {
    const text = '<p>olá '.concat('mundo '.repeat(50), '</p>');
    handlers.set('/gz', (_q, res) => {
      res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' });
      res.end(gzipSync(text));
    });
    handlers.set('/df', (_q, res) => {
      res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'deflate' });
      res.end(deflateSync(text));
    });
    expect((await client().fetch('https://site.example.test/gz', { kind: 'page' })).text()).toBe(text);
    expect((await client().fetch('https://site.example.test/df', { kind: 'page' })).text()).toBe(text);
    expect(hits.find((h) => h.path === '/gz')?.headers['accept-encoding']).toBe('gzip, deflate');
  });

  it('zip bomb: o limite vale DEPOIS da descompressão (corpo pequeno que expande demais é recusado)', async () => {
    handlers.set('/bomb', (_q, res) => {
      const bomb = gzipSync(Buffer.alloc(20 * 1024 * 1024, 0x61));
      expect(bomb.length).toBeLessThan(100_000);
      res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip', 'content-length': String(bomb.length) });
      res.end(bomb);
    });
    await expectCode(client({ maxBodyBytes: 1024 * 1024 }).fetch('https://site.example.test/bomb', { kind: 'page' }), 'body_too_large');
    await expectCode(client().fetch('https://site.example.test/bomb', { kind: 'page', maxBodyBytes: 5000 }), 'body_too_large');
  });

  it('gzip corrompido falha como connection_failed; codificações não suportadas continuam recusadas', async () => {
    handlers.set('/bad', (_q, res) => {
      res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' });
      res.end('isto não é gzip');
    });
    handlers.set('/br', (_q, res) => {
      res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'br' });
      res.end('xx');
    });
    handlers.set('/stack', (_q, res) => {
      res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip, gzip' });
      res.end('xx');
    });
    await expectCode(client().fetch('https://site.example.test/bad', { kind: 'page' }), 'connection_failed');
    await expectCode(client().fetch('https://site.example.test/br', { kind: 'page' }), 'content_encoding_not_supported');
    await expectCode(client().fetch('https://site.example.test/stack', { kind: 'page' }), 'content_encoding_not_supported');
  });
});

describe('SafeFetchClient: robots.txt (kind page)', () => {
  it('nega caminho proibido e permite o restante', async () => {
    handlers.set('/robots.txt', html('User-agent: *\nDisallow: /privado\nAllow: /privado/livre\n', 'text/plain'));
    handlers.set('/privado/x', html('segredo'));
    handlers.set('/privado/livre', html('livre'));
    await expectCode(client().fetch('https://site.example.test/privado/x', { kind: 'page' }), 'robots_disallowed');
    expect((await client().fetch('https://site.example.test/privado/livre', { kind: 'page' })).status).toBe(200);
    expect((await client().fetch('https://site.example.test/ok', { kind: 'page' })).status).toBe(200);
    expect(hits.some((h) => h.path === '/privado/x')).toBe(false);
  });

  it('entende curinga e fim de caminho', async () => {
    handlers.set('/robots.txt', html('User-agent: *\nDisallow: /*.pdf$\nDisallow: /tmp*/x\n', 'text/plain'));
    handlers.set('/a/b.pdf', html('x'));
    handlers.set('/a/b.pdfx', html('x'));
    handlers.set('/tmp123/x', html('x'));
    await expectCode(client().fetch('https://site.example.test/a/b.pdf', { kind: 'page' }), 'robots_disallowed');
    await expectCode(client().fetch('https://site.example.test/tmp123/x', { kind: 'page' }), 'robots_disallowed');
    expect((await client().fetch('https://site.example.test/a/b.pdfx', { kind: 'page' })).status).toBe(200);
  });

  it('respeita grupo específico do nosso agente em vez do curinga', async () => {
    handlers.set('/robots.txt', html('User-agent: CacaLead\nDisallow: /\n\nUser-agent: *\nAllow: /\n', 'text/plain'));
    await expectCode(client().fetch('https://site.example.test/ok', { kind: 'page' }), 'robots_disallowed');
  });

  it('robots 404 = permitido', async () => {
    expect((await client().fetch('https://site.example.test/ok', { kind: 'page' })).status).toBe(200);
  });

  it('robots 5xx = não permitido', async () => {
    handlers.set('/robots.txt', (_q, res) => {
      res.writeHead(503, { 'content-type': 'text/plain' });
      res.end('x');
    });
    await expectCode(client().fetch('https://site.example.test/ok', { kind: 'page' }), 'robots_disallowed');
  });

  it('robots com timeout = não permitido', async () => {
    handlers.set('/robots.txt', () => {
      /* pendura */
    });
    await expectCode(
      client({ totalTimeoutMs: 5000, robotsTimeoutMs: 300 }).fetch('https://site.example.test/ok', { kind: 'page' }),
      'robots_disallowed',
    );
  });

  it('usa cache por origem (robots buscado uma vez)', async () => {
    handlers.set('/robots.txt', html('User-agent: *\nAllow: /\n', 'text/plain'));
    const c = client();
    await c.fetch('https://site.example.test/ok', { kind: 'page' });
    await c.fetch('https://site.example.test/ok', { kind: 'page' });
    expect(hits.filter((h) => h.path === '/robots.txt')).toHaveLength(1);
  });

  it('robots também passa pela proteção (host interno bloqueado)', async () => {
    dns.set('evil.example.test', ['10.0.0.1']);
    await expectCode(client().fetch('https://evil.example.test/ok', { kind: 'page' }), 'blocked_address');
  });
});

describe('SafeFetchClient: kind api', () => {
  beforeEach(() => {
    handlers.set('/robots.txt', html('User-agent: *\nDisallow: /\n', 'text/plain'));
    handlers.set('/v1/x', html('{"a":1}', 'application/json'));
  });

  it('dispensa robots em host oficial, mas mantém validação de IP', async () => {
    const r = await client().fetch('https://api.github.com/v1/x', { kind: 'api' });
    expect(r.json()).toEqual({ a: 1 });
    expect(hits.some((h) => h.path === '/robots.txt')).toBe(false);
    dns.set('api.github.com', ['10.0.0.1']);
    await expectCode(client().fetch('https://api.github.com/v1/x', { kind: 'api' }), 'blocked_address');
  });

  it('recusa host fora da lista oficial', async () => {
    await expectCode(client().fetch('https://site.example.test/ok', { kind: 'api' }), 'host_not_allowed');
  });

  it('recusa redirecionamento de api para host não oficial', async () => {
    handlers.set('/redir', redirect('https://other.example.test/ok'));
    await expectCode(client().fetch('https://api.github.com/redir', { kind: 'api' }), 'host_not_allowed');
  });

  it('asFetch devolve Response compatível com fetch (para o SDK)', async () => {
    handlers.set('/v1/msg', (req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ eco: Buffer.concat(chunks).toString(), metodo: req.method }));
      });
    });
    const f = client().asFetch();
    const res = await f('https://api.github.com/v1/msg', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"q":1}',
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ eco: '{"q":1}', metodo: 'POST' });
    await expect(f('https://site.example.test/ok')).rejects.toBeInstanceOf(SafeFetchError);
  });
});

describe('S-02: conexão no IP validado e DNS rebinding', () => {
  it('dial recebe exatamente o IP validado (e a porta 443), nunca o nome', async () => {
    const dialed: { ip: string; port: number }[] = [];
    dns.set('multi.example.test', ['93.184.216.35', '93.184.216.34']);
    const c = client({
      dial: (ip, p) => {
        dialed.push({ ip, port: p });
        return { host: '127.0.0.1', port };
      },
    });
    await c.fetch('https://multi.example.test/ok', { kind: 'page', allowedContentTypes: ['text/html'] });
    expect(dialed.length).toBeGreaterThan(0);
    for (const d of dialed) {
      expect(['93.184.216.35', '93.184.216.34']).toContain(d.ip);
      expect(d.port).toBe(443);
    }
    // 1 resolução por salto: o nome não é resolvido de novo na hora de conectar
    expect(resolveCalls.filter((h) => h === 'multi.example.test').length).toBe(2); // robots + página
  });

  it('rebinding: resolver devolve público e depois privado; a conexão usa só o IP validado', async () => {
    const answers = [['93.184.216.34'], ['10.0.0.9'], ['10.0.0.9']];
    let n = 0;
    const rebinding: Resolver = {
      async resolve() {
        return answers[Math.min(n++, answers.length - 1)] ?? ['10.0.0.9'];
      },
    };
    handlers.set('/v1/x', html('{"a":1}', 'application/json'));
    const dialed: string[] = [];
    const c = client({
      resolver: rebinding,
      dial: (ip) => {
        dialed.push(ip);
        return { host: '127.0.0.1', port };
      },
    });
    // 1ª chamada (api): resolve uma vez, valida e conecta no IP validado
    expect((await c.fetch('https://api.github.com/v1/x', { kind: 'api' })).status).toBe(200);
    expect(dialed).toEqual(['93.184.216.34']);
    expect(n).toBe(1);
    // 2ª chamada: agora o DNS aponta para IP privado => recusada, sem nova conexão
    await expectCode(c.fetch('https://api.github.com/v1/x', { kind: 'api' }), 'blocked_address');
    expect(dialed).toEqual(['93.184.216.34']);
  });

  it('rebinding em página: segunda resolução (robots) devolve IP privado => nada é buscado', async () => {
    let n = 0;
    const rebinding: Resolver = {
      async resolve() {
        return n++ === 0 ? ['93.184.216.34'] : ['192.168.0.5'];
      },
    };
    await expectCode(client({ resolver: rebinding }).fetch('https://site.example.test/ok', { kind: 'page' }), 'robots_disallowed');
    expect(hits.some((h) => h.path === '/ok')).toBe(false);
  });
});

import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { OllamaHttpError, createOllamaHttp, parseOllamaHost } from '../src/net/ollama-http.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';

let fake: FakeOllama | undefined;
afterEach(async () => {
  await fake?.close();
  fake = undefined;
});

const code = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
  } catch (e) {
    return e instanceof OllamaHttpError ? e.code : `outro:${String(e)}`;
  }
  return 'sem_erro';
};

describe('parseOllamaHost', () => {
  it('aceita só loopback http puro', () => {
    expect(parseOllamaHost('http://127.0.0.1:11434')?.origin).toBe('http://127.0.0.1:11434');
    // localhost vira IP literal: nunca há resolução de nome na hora de conectar
    expect(parseOllamaHost('http://localhost:11434/')).toMatchObject({ hostname: '127.0.0.1', origin: 'http://127.0.0.1:11434' });
    expect(parseOllamaHost('http://LOCALHOST:8080')?.hostname).toBe('127.0.0.1');
    expect(parseOllamaHost('http://[::1]:11434')?.hostname).toBe('::1');
    expect(parseOllamaHost('http://127.1:5')?.origin).toBe('http://127.0.0.1:5');
  });
  it('recusa o resto', () => {
    for (const h of ['http://10.0.0.1:11434', 'http://192.168.1.2', 'http://169.254.169.254', 'http://0.0.0.0:11434', 'https://127.0.0.1', 'http://u:p@127.0.0.1', 'http://127.0.0.1/api', 'http://127.0.0.1?x=1', 'http://exemplo.com', 'ftp://127.0.0.1', '', 'http://127.0.0.1:99999']) {
      expect(parseOllamaHost(h), h).toBeNull();
    }
  });
});

describe('createOllamaHttp', () => {
  it('recusa host não loopback na criação', () => {
    expect(() => createOllamaHttp({ host: 'http://192.168.0.5:11434' })).toThrow(OllamaHttpError);
    expect(() => createOllamaHttp({ host: 'http://exemplo.com:11434' })).toThrow(/OLLAMA_HOST/);
  });

  it('faz POST em /api/chat no host:porta configurado', async () => {
    fake = await startFakeOllama(() => ({ content: 'oi' }));
    const http = createOllamaHttp({ host: fake.url });
    const r = await http.post('/api/chat', { model: 'm', messages: [] });
    expect(r.status).toBe(200);
    expect((r.json as { message: { content: string } }).message.content).toBe('oi');
    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0]?.method).toBe('POST');
  });

  it('só permite os caminhos da lista fixa: nenhuma outra URL é alcançável', async () => {
    fake = await startFakeOllama(() => ({ content: 'x' }));
    const http = createOllamaHttp({ host: fake.url });
    for (const p of ['/api/pull', '/api/tags', '/', 'http://exemplo.com/api/chat', '//exemplo.com/api/chat', '/api/chat/../tags', '/api/chat?x=1']) {
      expect(await code(http.post(p, {})), p).toBe('destino_nao_permitido');
    }
    expect(fake.requests).toHaveLength(0);
  });

  it('não segue redirecionamento (nem para outro host)', async () => {
    fake = await startFakeOllama(() => ({ content: 'segredo' }));
    const other = fake;
    const redirector = createServer((_req, res) => res.writeHead(302, { location: `${other.url}/api/chat` }).end());
    await new Promise<void>((r) => redirector.listen(0, '127.0.0.1', r));
    try {
      const http = createOllamaHttp({ host: `http://127.0.0.1:${(redirector.address() as AddressInfo).port}` });
      expect(await code(http.post('/api/chat', { a: 1 }))).toBe('redirecionamento');
      expect(fake.requests).toHaveLength(0);
    } finally {
      redirector.closeAllConnections();
      await new Promise((r) => redirector.close(r));
    }
  });

  it('3xx com corpo infinito: encerra a conexão em vez de continuar lendo', async () => {
    let serverSocketClosed: () => void = () => undefined;
    const closed = new Promise<void>((r) => (serverSocketClosed = r));
    const endless = createServer((req, res) => {
      res.writeHead(302, { location: 'http://127.0.0.1:1/' });
      const iv = setInterval(() => res.write('x'.repeat(1024)), 5);
      req.socket.on('close', () => {
        clearInterval(iv);
        serverSocketClosed();
      });
    });
    await new Promise<void>((r) => endless.listen(0, '127.0.0.1', r));
    try {
      const http = createOllamaHttp({ host: `http://127.0.0.1:${(endless.address() as AddressInfo).port}` });
      expect(await code(http.post('/api/chat', {}))).toBe('redirecionamento');
      await Promise.race([closed, new Promise((_, rej) => setTimeout(() => rej(new Error('socket não foi fechado')), 2000))]);
    } finally {
      endless.closeAllConnections();
      await new Promise((r) => endless.close(r));
    }
  });

  it('com localhost, conecta no IP literal 127.0.0.1 (sem resolver nome)', async () => {
    fake = await startFakeOllama(() => ({ content: 'ok' }));
    const http = createOllamaHttp({ host: `http://localhost:${fake.port}` });
    expect(http.origin).toBe(`http://127.0.0.1:${fake.port}`);
    expect((await http.post('/api/chat', {})).status).toBe(200);
  });

  it('estoura o tempo total', async () => {
    fake = await startFakeOllama(() => ({ content: 'x', delayMs: 300 }));
    const http = createOllamaHttp({ host: fake.url, timeoutMs: 50 });
    expect(await code(http.post('/api/chat', {}))).toBe('timeout');
  });

  it('respeita o AbortSignal (antes e durante)', async () => {
    fake = await startFakeOllama(() => ({ content: 'x', delayMs: 300 }));
    const http = createOllamaHttp({ host: fake.url });
    expect(await code(http.post('/api/chat', {}, { signal: AbortSignal.abort() }))).toBe('abortado');
    const c = new AbortController();
    const p = http.post('/api/chat', {}, { signal: c.signal });
    setTimeout(() => c.abort(), 30);
    expect(await code(p)).toBe('abortado');
  });

  it('limita o tamanho da resposta e da requisição', async () => {
    fake = await startFakeOllama(() => ({ raw: JSON.stringify({ x: 'a'.repeat(5000) }) }));
    const http = createOllamaHttp({ host: fake.url, maxResponseBytes: 1000, maxRequestBytes: 100 });
    expect(await code(http.post('/api/chat', {}))).toBe('resposta_grande');
    expect(await code(http.post('/api/chat', { a: 'b'.repeat(200) }))).toBe('requisicao_grande');
  });

  it('resposta que não é JSON vira resposta_invalida; servidor fora do ar vira indisponivel', async () => {
    fake = await startFakeOllama(() => ({ raw: 'isto não é json' }));
    const http = createOllamaHttp({ host: fake.url });
    expect(await code(http.post('/api/chat', {}))).toBe('resposta_invalida');
    const url = fake.url;
    await fake.close();
    fake = undefined;
    expect(await code(createOllamaHttp({ host: url }).post('/api/chat', {}))).toBe('indisponivel');
  });
});

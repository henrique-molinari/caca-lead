import { mkdtempSync, rmSync } from 'node:fs';
import { request, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { buildApp, listenLocal, type AppOptions } from '../../src/app.js';
import type { Config } from '../../src/config.js';

export const TEST_PASSWORD = 'pw-'.concat('t'.repeat(14));
export const TEST_SECRET = 's'.repeat(40);

export interface Res {
  status: number;
  headers: IncomingHttpHeaders;
  text: string;
  json: () => unknown;
}

export interface TestApp {
  app: FastifyInstance;
  port: number;
  dir: string;
  config: Config;
  setNow: (ms: number) => void;
  req: (method: string, path: string, opts?: ReqOpts) => Promise<Res>;
  login: (password?: string) => Promise<Res>;
  /** Faz login e devolve o valor do cookie (nome=valor). */
  session: () => Promise<string>;
  close: () => Promise<void>;
}

export interface ReqOpts {
  headers?: Record<string, string | undefined>;
  body?: string | Buffer;
  /** Se falso, não envia Origin automaticamente nos métodos que mudam estado. */
  origin?: boolean;
  cookie?: string;
}

export function testConfig(dir: string, over: Partial<Config> = {}): Config {
  return {
    llmProvider: 'anthropic',
    anthropicApiKey: 'sk-ant-sintetica',
    ollamaHost: 'http://127.0.0.1:11434',
    appPassword: TEST_PASSWORD,
    sessionSecret: TEST_SECRET,
    llmModel: 'claude-sonnet-5-5',
    port: 0,
    dataDir: dir,
    retentionDays: 30,
    limits: { maxLeads: 200, maxWebSearches: 60, maxMinutes: 20, maxLlmCalls: 150, maxTokens: 1500000 },
    minLeadsTarget: 20,
    searchConcurrency: 4,
    ...over,
  };
}

export async function startApp(
  options: Partial<AppOptions> = {},
  configOver: Partial<Config> = {},
): Promise<TestApp> {
  const dir = mkdtempSync(join(tmpdir(), 'cl-app-'));
  let nowMs = Date.now();
  const config = testConfig(dir, configOver);
  const app = await buildApp({
    config,
    loginDelayMs: 0,
    now: () => nowMs,
    logger: false,
    webDist: join(dir, 'sem-dist'),
    ...options,
  });
  await listenLocal(app, 0);
  const port = (app.server.address() as AddressInfo).port;

  const req: TestApp['req'] = (method, path, opts = {}) =>
    new Promise((resolve, reject) => {
      const headers: Record<string, string | undefined> = { host: `127.0.0.1:${port}`, ...opts.headers };
      const mutating = method !== 'GET' && method !== 'HEAD';
      if (mutating && opts.origin !== false && headers['origin'] === undefined) headers['origin'] = `http://127.0.0.1:${port}`;
      if (opts.cookie) headers['cookie'] = opts.cookie;
      if (opts.body !== undefined && headers['content-type'] === undefined) headers['content-type'] = 'application/json';
      const clean = Object.fromEntries(Object.entries(headers).filter(([, v]) => v !== undefined)) as Record<string, string>;
      const r = request({ host: '127.0.0.1', port, method, path, headers: clean }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({ status: res.statusCode ?? 0, headers: res.headers, text, json: () => JSON.parse(text) as unknown });
        });
      });
      r.on('error', reject);
      if (opts.body !== undefined) r.write(opts.body);
      r.end();
    });

  const login: TestApp['login'] = (password = TEST_PASSWORD) =>
    req('POST', '/api/login', { body: JSON.stringify({ password }) });

  const session: TestApp['session'] = async () => {
    const r = await login();
    const sc = r.headers['set-cookie'];
    const first = Array.isArray(sc) ? sc[0] : sc;
    if (r.status !== 200 || !first) throw new Error('login de teste falhou');
    return first.split(';')[0] ?? '';
  };

  return {
    app,
    port,
    dir,
    config,
    setNow: (ms) => {
      nowMs = ms;
    },
    req,
    login,
    session,
    close: async () => {
      await app.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

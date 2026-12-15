import fastifyCookie from '@fastify/cookie';
import fastifyRateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Writable } from 'node:stream';
import type { Config } from './config.js';
import { Store, openDb } from './db.js';
import { SearchOrchestrator, type EngineProviders } from './engine/orchestrator.js';
import { createRealProviders } from './engine/providers.js';
import { toErrorResponse } from './errors.js';
import { SearchRepo } from './searches-repo.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerSearchRoutes } from './routes/searches.js';
import { isApiPath, registerSecurity } from './security.js';

export interface AppOptions {
  config: Config;
  /** Caminho do SQLite (padrão: DATA_DIR/caca-lead.sqlite). */
  dbPath?: string;
  now?: () => number;
  /** Atraso fixo após login errado (ms). */
  loginDelayMs?: number;
  logger?: false | { level?: string; stream?: Writable };
  globalRateLimit?: { max: number; timeWindowMs: number };
  /** Pasta do front-end compilado (padrão: apps/web/dist, se existir). */
  webDist?: string;
  /** Provedores do motor (padrão: reais). O modo demo e os testes injetam sintéticos. */
  providers?: EngineProviders;
  /** Modo de demonstração: GET /api/session devolve demo:true. */
  demo?: boolean;
  /** Ajustes do orquestrador (testes). */
  engine?: { sleep?: (ms: number, signal: AbortSignal) => Promise<void>; maxSourceWaitMs?: number; maxRounds?: number };
}

const BODY_LIMIT = 64 * 1024;
const RETENTION_INTERVAL_MS = 3600_000;

export async function buildApp(options: AppOptions): Promise<FastifyInstance> {
  const { config } = options;
  const now = options.now ?? Date.now;
  const store = new Store(openDb(options.dbPath ?? join(config.dataDir, 'caca-lead.sqlite')), config.sessionSecret, now);

  const loggerOpt = options.logger === undefined ? { level: 'info' } : options.logger;
  const app = Fastify({
    bodyLimit: BODY_LIMIT,
    logger:
      loggerOpt === false
        ? false
        : {
            level: loggerOpt.level ?? 'info',
            ...('stream' in loggerOpt && loggerOpt.stream ? { stream: loggerOpt.stream } : {}),
            redact: {
              paths: ['req.headers.cookie', 'req.headers.authorization', 'req.headers["x-api-key"]', 'res.headers["set-cookie"]'],
              censor: '[redigido]',
            },
            serializers: {
              // nunca registra corpo, cabeçalhos nem query string (podem conter URLs de busca)
              req: (req: { method?: string; url?: string }) => ({ method: req.method, url: (req.url ?? '').split('?')[0] }),
              res: (res: { statusCode?: number }) => ({ statusCode: res.statusCode }),
            },
          },
  });

  app.addHook('onClose', async () => {
    store.close();
  });

  app.setErrorHandler((err, request, reply) => {
    const r = toErrorResponse(err);
    if (r.status >= 500) request.log.error({ status: r.status }, 'erro interno');
    return reply.code(r.status).send(r.body);
  });

  await app.register(fastifyCookie);
  registerSecurity(app, store);
  await app.register(fastifyRateLimit, {
    global: true,
    max: options.globalRateLimit?.max ?? 300,
    timeWindow: options.globalRateLimit?.timeWindowMs ?? 60_000,
    errorResponseBuilder: () => Object.assign(new Error('rate limit'), { statusCode: 429 }),
  });

  const repo = new SearchRepo(store.db, now);
  repo.failInterrupted();
  const orchestrator = new SearchOrchestrator({
    providers: options.providers ?? createRealProviders(config),
    repo,
    suppression: store,
    limits: config.limits,
    minLeadsTarget: config.minLeadsTarget,
    concurrency: config.searchConcurrency,
    now,
    ...(options.engine ?? {}),
    log: (message, fields) => app.log.info({ ...fields }, message),
  });
  app.addHook('onClose', async () => {
    await orchestrator.shutdown();
  });

  registerAuthRoutes(app, { config, store, now, loginDelayMs: options.loginDelayMs ?? 500, demo: options.demo === true });
  registerSearchRoutes(app, { store, repo, orchestrator });

  const webDist = resolve(options.webDist ?? join(import.meta.dirname, '../../web/dist'));
  const hasWeb = existsSync(join(webDist, 'index.html'));
  if (hasWeb) await app.register(fastifyStatic, { root: webDist, index: ['index.html'] });

  app.setNotFoundHandler((request, reply) => {
    if (hasWeb && request.method === 'GET' && !isApiPath(request.raw.url ?? '')) {
      return reply.sendFile('index.html');
    }
    const r = toErrorResponse({ statusCode: 404 });
    return reply.code(r.status).send(r.body);
  });

  // Retenção: ao iniciar e a cada hora.
  const purge = (): void => {
    try {
      store.purgeOlderThan(config.retentionDays);
    } catch {
      app.log.error('falha na rotina de retenção');
    }
  };
  purge();
  const timer = setInterval(purge, RETENTION_INTERVAL_MS);
  timer.unref();
  app.addHook('onClose', async () => clearInterval(timer));

  return app;
}

/** Escuta SOMENTE em 127.0.0.1. */
export async function listenLocal(app: FastifyInstance, port: number): Promise<void> {
  await app.listen({ host: '127.0.0.1', port });
}

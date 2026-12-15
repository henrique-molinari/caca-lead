import type { FastifyInstance } from 'fastify';
import { LoginRequestSchema } from '@caca-lead/shared';
import { LoginLimiter, SESSION_COOKIE, SESSION_TTL_MS, passwordMatches, sessionCookieOptions } from '../auth.js';
import type { Config } from '../config.js';
import type { Store } from '../db.js';
import { HttpError } from '../errors.js';

interface Deps {
  config: Config;
  store: Store;
  now: () => number;
  loginDelayMs: number;
  demo: boolean;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export function registerAuthRoutes(app: FastifyInstance, { config, store, now, loginDelayMs, demo }: Deps): void {
  const limiter = new LoginLimiter(5, 60 * 60_000, now);

  app.get('/api/health', { config: { public: true } }, async () => ({ ok: true }));

  app.post('/api/login', { config: { public: true } }, async (request, reply) => {
    const { password } = LoginRequestSchema.parse(request.body);
    const ip = request.ip;
    if (limiter.isBlocked(ip)) {
      // eventos de segurança: só o código do evento, nunca senha, cookie ou dado pessoal
      request.log.warn({ event: 'login_locked' }, 'evento de segurança');
      throw new HttpError(429, 'too_many_attempts', 'Muitas tentativas. Tente novamente mais tarde.');
    }
    if (!passwordMatches(password, config.appPassword)) {
      const lockMs = limiter.fail(ip);
      request.log.warn({ event: 'login_failed', ...(lockMs > 0 ? { lockSeconds: Math.round(lockMs / 1000) } : {}) }, 'evento de segurança');
      await sleep(loginDelayMs);
      throw new HttpError(401, 'invalid_credentials', 'Credenciais inválidas.');
    }
    limiter.reset(ip);
    request.log.info({ event: 'login_ok' }, 'evento de segurança');
    const id = store.createSession(SESSION_TTL_MS);
    reply.setCookie(SESSION_COOKIE, id, sessionCookieOptions(request.protocol === 'https'));
    return { ok: true };
  });

  app.post('/api/logout', async (request, reply) => {
    const id = request.cookies[SESSION_COOKIE];
    if (typeof id === 'string') store.destroySession(id);
    request.log.info({ event: 'logout' }, 'evento de segurança');
    reply.clearCookie(SESSION_COOKIE, sessionCookieOptions(request.protocol === 'https'));
    return { ok: true };
  });

  app.get('/api/session', async () => (demo ? { ok: true, demo: true } : { ok: true }));
}

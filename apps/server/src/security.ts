import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AddressInfo } from 'node:net';
import { SESSION_COOKIE } from './auth.js';
import type { Store } from './db.js';
import { HttpError, toErrorResponse } from './errors.js';

export const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

const STATE_CHANGING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const PUBLIC_ROUTES = new Set(['POST /api/login', 'GET /api/health']);

const pathOf = (url: string): string => url.split('?')[0] ?? '';
const isApi = (path: string): boolean => path === '/api' || path.startsWith('/api/');

function deny(reply: FastifyReply, err: HttpError): FastifyReply {
  const r = toErrorResponse(err);
  return reply.code(r.status).send(r.body);
}

/** Validação de Host/Origin, sessão obrigatória em /api e cabeçalhos de segurança. */
export function registerSecurity(app: FastifyInstance, store: Store): void {
  const port = (): number => (app.server.address() as AddressInfo | null)?.port ?? 0;

  app.addHook('onRequest', async (request: FastifyRequest, reply: FastifyReply) => {
    const host = request.headers.host ?? '';
    const p = port();
    if (host !== `127.0.0.1:${p}` && host !== `localhost:${p}`) {
      return deny(reply, new HttpError(403, 'forbidden', 'Acesso negado.'));
    }
    const origin = request.headers.origin;
    if (origin !== undefined) {
      let ok = false;
      try {
        const o = new URL(origin);
        ok = o.protocol === 'http:' && o.host === host;
      } catch {
        ok = false;
      }
      if (!ok) return deny(reply, new HttpError(403, 'forbidden', 'Acesso negado.'));
    } else if (STATE_CHANGING.has(request.method) && request.headers['sec-fetch-site'] !== 'same-origin') {
      return deny(reply, new HttpError(403, 'forbidden', 'Acesso negado.'));
    }
  });

  // Negar por padrão: toda rota /api (inclusive inexistentes, SSE e downloads) exige sessão.
  app.addHook('onRequest', async (request: FastifyRequest, reply: FastifyReply) => {
    const path = pathOf(request.raw.url ?? '');
    if (!isApi(path)) return;
    if (PUBLIC_ROUTES.has(`${request.method} ${path}`)) return;
    const id = request.cookies[SESSION_COOKIE];
    if (typeof id !== 'string' || !store.hasValidSession(id)) {
      return deny(reply, new HttpError(401, 'unauthorized', 'Autenticação necessária.'));
    }
  });

  app.addHook('onSend', async (request: FastifyRequest, reply: FastifyReply, payload: unknown) => {
    reply.header('Content-Security-Policy', CSP);
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Cross-Origin-Resource-Policy', 'same-origin');
    reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (request.protocol === 'https') reply.header('Strict-Transport-Security', 'max-age=31536000');
    if (isApi(pathOf(request.raw.url ?? ''))) reply.header('Cache-Control', 'no-store');
    return payload;
  });
}

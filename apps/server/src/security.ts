import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AddressInfo } from 'node:net';
import { SESSION_COOKIE } from './auth.js';
import type { Store } from './db.js';
import { HttpError, toErrorResponse } from './errors.js';

export const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

const STATE_CHANGING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const pathOf = (url: string): string => url.split('?')[0] ?? '';

/**
 * Verdadeiro se o caminho, depois de decodificar (até 3 vezes), trocar barras invertidas,
 * colapsar '//' e resolver '.'/'..', cair em /api (sem diferenciar maiúsculas). Falha de
 * decodificação conta como /api (negar por padrão).
 */
export function isApiPath(rawUrl: string): boolean {
  let path = pathOf(rawUrl);
  try {
    for (let i = 0; i < 3; i++) {
      const decoded = decodeURIComponent(path);
      if (decoded === path) break;
      path = decoded;
    }
  } catch {
    return true;
  }
  const stack: string[] = [];
  for (const seg of path.replaceAll('\\', '/').split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') stack.pop();
    else stack.push(seg.toLowerCase());
  }
  return stack[0] === 'api';
}

/** Protegida se o roteador casou uma rota /api OU se o caminho normalizado cai em /api. */
function isGuarded(request: FastifyRequest): boolean {
  const pattern = request.routeOptions?.url ?? '';
  if (pattern === '/api' || pattern.startsWith('/api/')) return true;
  return isApiPath(request.raw.url ?? '');
}

/** Pública somente se a rota casada foi marcada `public` E a URL crua é exatamente a da rota. */
function isPublicRoute(request: FastifyRequest): boolean {
  const config = request.routeOptions?.config as { public?: boolean } | undefined;
  if (config?.public !== true) return false;
  const raw = pathOf(request.raw.url ?? '');
  return raw === request.routeOptions?.url;
}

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

  // Negar por padrão: toda rota /api (inclusive inexistentes, SSE, downloads e variantes
  // codificadas/normalizadas do caminho) exige sessão.
  app.addHook('onRequest', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!isGuarded(request)) return;
    if (isPublicRoute(request)) return;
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
    if (isGuarded(request)) reply.header('Cache-Control', 'no-store');
    return payload;
  });
}

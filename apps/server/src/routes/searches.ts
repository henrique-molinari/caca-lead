import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { CreateSearchRequestSchema, SearchIdParamsSchema, SuppressRequestSchema, type Search, type SearchEvent } from '@caca-lead/shared';
import type { Store } from '../db.js';
import type { SearchOrchestrator } from '../engine/orchestrator.js';
import { ProductError, parseProductUrl } from '../engine/product.js';
import { HttpError } from '../errors.js';
import { leadsToCsv } from '../export/csv.js';
import { leadsToXlsx } from '../export/xlsx.js';
import type { SearchRepo } from '../searches-repo.js';
import { CSP } from '../security.js';

const EmptyBody = z.object({}).strict().optional();
const HEARTBEAT_MS = 15_000;

interface Deps {
  store: Store;
  repo: SearchRepo;
  orchestrator: SearchOrchestrator;
}

function mustGet(repo: SearchRepo, id: string): Search {
  const s = repo.get(id);
  if (!s) throw new HttpError(404, 'not_found', 'Busca não encontrada.');
  return s;
}

const SSE_HEADERS: Record<string, string> = {
  'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'no-store',
  connection: 'keep-alive',
  'x-accel-buffering': 'no',
  'content-security-policy': CSP,
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  'cross-origin-resource-policy': 'same-origin',
};

/** Evento final reconstruído do banco, para quem conecta depois do fim da busca. */
function finalEvent(s: Search): SearchEvent {
  if (s.status === 'failed') return { type: 'error', data: { code: 'search_failed', message: s.reason ?? 'A busca falhou.' } };
  return { type: 'done', data: { status: s.status, leadCount: s.leadCount, ...(s.reason ? { reason: s.reason } : {}) } };
}

export function registerSearchRoutes(app: FastifyInstance, { store, repo, orchestrator }: Deps): void {
  app.get('/api/searches/current', async () => {
    const s = repo.latest();
    if (!s) throw new HttpError(404, 'not_found', 'Nenhuma busca encontrada.');
    return s;
  });

  app.post('/api/searches', async (request, reply) => {
    const { url } = CreateSearchRequestSchema.parse(request.body);
    try {
      parseProductUrl(url);
    } catch (e) {
      if (e instanceof ProductError) throw new HttpError(400, 'invalid_request', e.message);
      throw e;
    }
    const search = orchestrator.start(url);
    return reply.code(202).send(search);
  });

  app.delete('/api/searches/:id', async (request, reply) => {
    const { id } = SearchIdParamsSchema.parse(request.params);
    mustGet(repo, id);
    await orchestrator.cancelAndWait(id);
    repo.delete(id);
    request.log.info({ event: 'search_deleted' }, 'evento de segurança');
    return reply.code(204).send();
  });

  app.post('/api/searches/:id/cancel', async (request) => {
    const { id } = SearchIdParamsSchema.parse(request.params);
    EmptyBody.parse(request.body);
    mustGet(repo, id);
    return orchestrator.cancel(id) ?? mustGet(repo, id);
  });

  app.get('/api/searches/:id/leads', async (request) => {
    const { id } = SearchIdParamsSchema.parse(request.params);
    mustGet(repo, id);
    return { leads: repo.leads(id) };
  });

  app.get('/api/searches/:id/export.csv', async (request, reply) => {
    const { id } = SearchIdParamsSchema.parse(request.params);
    mustGet(repo, id);
    request.log.info({ event: 'export', format: 'csv' }, 'evento de segurança');
    return reply
      .header('content-type', 'text/csv; charset=utf-8')
      .header('content-disposition', `attachment; filename="caca-lead-${id.slice(0, 8)}.csv"`)
      .send(Buffer.from(leadsToCsv(repo.leads(id)), 'utf8'));
  });

  app.get('/api/searches/:id/export.xlsx', async (request, reply) => {
    const { id } = SearchIdParamsSchema.parse(request.params);
    mustGet(repo, id);
    request.log.info({ event: 'export', format: 'xlsx' }, 'evento de segurança');
    return reply
      .header('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header('content-disposition', `attachment; filename="caca-lead-${id.slice(0, 8)}.xlsx"`)
      .send(await leadsToXlsx(repo.leads(id)));
  });

  app.get('/api/searches/:id/events', async (request, reply) => {
    const { id } = SearchIdParamsSchema.parse(request.params);
    const search = mustGet(repo, id);
    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, SSE_HEADERS);
    const send = (e: SearchEvent): void => {
      if (!raw.writableEnded) raw.write(`event: ${e.type}\ndata: ${JSON.stringify(e.data)}\n\n`);
    };
    const sub = orchestrator.subscribe(id, (e) => {
      send(e);
      if (e.type === 'done' || e.type === 'error') cleanup();
    });
    const heartbeat = setInterval(() => {
      if (!raw.writableEnded) raw.write(': ping\n\n');
    }, HEARTBEAT_MS);
    function cleanup(): void {
      clearInterval(heartbeat);
      sub.unsubscribe();
      if (!raw.writableEnded) raw.end();
    }
    request.raw.on('close', cleanup);
    const snapshot = sub.snapshot ?? search.progress;
    if (snapshot) send({ type: 'progress', data: snapshot });
    if (sub.finished || search.status !== 'running') {
      send(finalEvent(repo.get(id) ?? search));
      cleanup();
    }
  });

  app.post('/api/suppress', async (request) => {
    const { identifier } = SuppressRequestSchema.parse(request.body);
    store.suppress(identifier);
    request.log.info({ event: 'suppress_added' }, 'evento de segurança'); // nunca o identificador
    return { ok: true };
  });
}

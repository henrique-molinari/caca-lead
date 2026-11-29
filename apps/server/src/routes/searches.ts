import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { CreateSearchRequestSchema, SearchIdParamsSchema, SuppressRequestSchema } from '@caca-lead/shared';
import type { Store } from '../db.js';
import { HttpError } from '../errors.js';

const notImplemented = (): HttpError => new HttpError(501, 'not_implemented', 'Recurso ainda não implementado.');
const EmptyBody = z.object({}).strict().optional();

/**
 * Esqueleto autenticado das rotas de busca (a lógica vem na fase 2): a sessão é exigida pelo
 * hook global; aqui só se valida a entrada com Zod estrito e se responde 501.
 */
export function registerSearchRoutes(app: FastifyInstance, store: Store): void {
  app.get('/api/searches/current', async () => {
    throw notImplemented();
  });

  app.post('/api/searches', async (request) => {
    CreateSearchRequestSchema.parse(request.body);
    throw notImplemented();
  });

  app.delete('/api/searches/:id', async (request) => {
    SearchIdParamsSchema.parse(request.params);
    throw notImplemented();
  });

  app.post('/api/searches/:id/cancel', async (request) => {
    SearchIdParamsSchema.parse(request.params);
    EmptyBody.parse(request.body);
    throw notImplemented();
  });

  for (const suffix of ['events', 'export.csv', 'export.xlsx', 'leads']) {
    app.get(`/api/searches/:id/${suffix}`, async (request) => {
      SearchIdParamsSchema.parse(request.params);
      throw notImplemented();
    });
  }

  app.post('/api/suppress', async (request) => {
    const { identifier } = SuppressRequestSchema.parse(request.body);
    store.suppress(identifier);
    return { ok: true };
  });
}

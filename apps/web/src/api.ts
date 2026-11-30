import {
  ErrorResponseSchema,
  LeadsResponseSchema,
  OkResponseSchema,
  SearchEventSchema,
  SearchSchema,
  SessionResponseSchema,
  type Lead,
  type Search,
  type SearchEvent,
  type SessionResponse,
} from '@caca-lead/shared';
import type { z } from 'zod';

/** Erro de API: `status` HTTP, `code` do contrato e mensagem em português vinda do servidor. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

let onUnauthorized: () => void = () => undefined;
/** O App registra aqui o retorno ao login (qualquer 401 fora de /api/login). */
export function setUnauthorizedHandler(fn: () => void): void {
  onUnauthorized = fn;
}

async function toError(res: Response): Promise<ApiError> {
  try {
    const parsed = ErrorResponseSchema.safeParse(await res.json());
    if (parsed.success) return new ApiError(res.status, parsed.data.error.code, parsed.data.error.message);
  } catch {
    // corpo não-JSON: cai na mensagem genérica
  }
  return new ApiError(res.status, 'unknown', 'Não foi possível concluir a operação. Tente novamente.');
}

async function call(path: string, init?: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(path, { credentials: 'same-origin', ...init });
  } catch {
    throw new ApiError(0, 'network', 'Sem conexão com o servidor local. Verifique se ele está em execução.');
  }
  if (!res.ok) {
    const err = await toError(res);
    if (res.status === 401 && path !== '/api/login') onUnauthorized();
    throw err;
  }
  return res;
}

async function json<S extends z.ZodType>(schema: S, path: string, init?: RequestInit): Promise<z.infer<S>> {
  const res = await call(path, init);
  const parsed = schema.safeParse(await res.json());
  if (!parsed.success) throw new ApiError(502, 'invalid_response', 'Resposta inesperada do servidor.');
  return parsed.data;
}

const post = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

export const api = {
  login: (password: string) => json(OkResponseSchema, '/api/login', post({ password })),
  logout: () => json(OkResponseSchema, '/api/logout', post({})),
  session: (): Promise<SessionResponse> => json(SessionResponseSchema, '/api/session'),
  currentSearch: async (): Promise<Search | null> => {
    try {
      return await json(SearchSchema, '/api/searches/current');
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return null;
      throw e;
    }
  },
  createSearch: (url: string) => json(SearchSchema, '/api/searches', post({ url })),
  cancelSearch: (id: string) => json(SearchSchema, `/api/searches/${id}/cancel`, post({})),
  deleteSearch: async (id: string): Promise<void> => {
    await call(`/api/searches/${id}`, { method: 'DELETE' });
  },
  leads: async (id: string): Promise<Lead[]> => (await json(LeadsResponseSchema, `/api/searches/${id}/leads`)).leads,
  suppress: (identifier: string) => json(OkResponseSchema, '/api/suppress', post({ identifier })),
};

export const exportUrl = (id: string, format: 'csv' | 'xlsx'): string => `/api/searches/${id}/export.${format}`;

const EVENT_TYPES = ['progress', 'lead_count', 'warning', 'done', 'error'] as const;

export interface EventHandlers {
  onEvent: (event: SearchEvent) => void;
  /** Conexão caiu sem evento final (o EventSource tenta de novo sozinho; chamamos para informar a tela). */
  onConnectionLost: () => void;
}

/** Abre o SSE da busca (mesma origem, cookie automático). Devolve a função que fecha. */
export function subscribeEvents(id: string, handlers: EventHandlers): () => void {
  const source = new EventSource(`/api/searches/${id}/events`);
  const listener = (type: (typeof EVENT_TYPES)[number]) => (ev: Event) => {
    const raw = (ev as MessageEvent<unknown>).data;
    // `error` também é o evento nativo de conexão: sem `data` é queda de conexão.
    if (typeof raw !== 'string') {
      if (type === 'error') handlers.onConnectionLost();
      return;
    }
    let data: unknown;
    try {
      data = JSON.parse(raw);
    } catch {
      return;
    }
    const parsed = SearchEventSchema.safeParse({ type, data });
    if (!parsed.success) return;
    handlers.onEvent(parsed.data);
    if (parsed.data.type === 'done' || parsed.data.type === 'error') source.close();
  };
  for (const t of EVENT_TYPES) source.addEventListener(t, listener(t));
  return () => source.close();
}

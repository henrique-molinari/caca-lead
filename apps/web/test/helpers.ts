import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import type { Lead, Search, SearchProgress } from '@caca-lead/shared';
import { afterEach, vi } from 'vitest';

// Causa raiz da instabilidade: findBy*/waitFor usam por padrão 1 s de teto. Com os 28 arquivos de teste em
// paralelo (jsdom + fetch/SSE falsos encadeados), a CPU disputada estoura 1 s sem que o app esteja errado.
// As esperas continuam por CONDIÇÃO (retornam assim que ela vale); só o teto sobe, então não deixa nada lento.
configure({ asyncUtilTimeout: 15_000 });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

export const ID = '11111111-1111-4111-8111-111111111111';

export const progress = (over: Partial<SearchProgress> = {}): SearchProgress => ({
  phase: 'rodada 1',
  percent: 40,
  leadCount: 3,
  webSearches: 5,
  llmCalls: 2,
  tokens: 100,
  elapsedSeconds: 65,
  candidates: 12,
  verified: 3,
  sources: { web: 4, github: 2 },
  ...over,
});

export const makeSearch = (over: Partial<Search> = {}): Search => ({
  id: ID,
  status: 'completed',
  createdAt: '2026-01-01T00:00:00.000Z',
  finishedAt: '2026-01-01T00:05:00.000Z',
  progress: null,
  leadCount: 1,
  reason: null,
  ...over,
});

export const makeLead = (over: Partial<Lead> = {}): Lead => ({
  id: '22222222-2222-4222-8222-222222222222',
  username: 'ana_fictícia',
  network: 'Hacker News',
  postUrl: 'https://exemplo.invalid/post/1',
  email: '',
  phone: '',
  address: '',
  location: 'Cidade Fictícia',
  score: 80,
  evidence: { quote: 'preciso de uma ferramenta assim', url: 'https://exemplo.invalid/post/1' },
  source: 'hackernews',
  postDate: '2026-01-01',
  contactSources: [],
  ...over,
});

export interface Reply {
  status?: number;
  body?: unknown;
}
export type Routes = Record<string, Reply | ((body: unknown) => Reply)>;

/** fetch falso: chave "METODO /caminho". Registra as chamadas. */
export function stubFetch(routes: Routes) {
  const calls: { key: string; body: unknown }[] = [];
  const fn = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${String(input)}`;
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
    calls.push({ key, body });
    const r = routes[key];
    const reply = typeof r === 'function' ? r(body) : r;
    if (!reply) return Promise.resolve(new Response(JSON.stringify({ error: { code: 'not_found', message: 'Não encontrado.' } }), { status: 404 }));
    const status = reply.status ?? 200;
    return Promise.resolve(
      status === 204 ? new Response(null, { status }) : new Response(JSON.stringify(reply.body ?? {}), { status }),
    );
  });
  vi.stubGlobal('fetch', fn);
  return { calls, fn };
}

export const unauthorized = { status: 401, body: { error: { code: 'unauthorized', message: 'Sessão necessária.' } } };

/** EventSource falso controlado pelo teste. */
export class FakeEventSource {
  static instances: FakeEventSource[] = [];
  closed = false;
  private listeners = new Map<string, ((ev: Event) => void)[]>();
  constructor(readonly url: string) {
    FakeEventSource.instances.push(this);
  }
  addEventListener(type: string, fn: (ev: Event) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  close() {
    this.closed = true;
  }
  emit(type: string, data?: unknown) {
    const ev = data === undefined ? new Event(type) : new MessageEvent(type, { data: JSON.stringify(data) });
    for (const fn of this.listeners.get(type) ?? []) fn(ev);
  }
}

export function stubEventSource() {
  FakeEventSource.instances = [];
  vi.stubGlobal('EventSource', FakeEventSource);
  return FakeEventSource;
}

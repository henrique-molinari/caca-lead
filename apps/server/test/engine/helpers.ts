import { SafeFetchError, type SafeRequestOptions, type SafeResponse } from '../../src/net/safe-fetch.js';
import type { ConnectorContext, HttpClient } from '../../src/engine/types.js';

export interface FakeReply {
  status?: number;
  body?: string;
  headers?: Record<string, string>;
  error?: SafeFetchError;
}

export function reply(body: string, status = 200, headers: Record<string, string> = {}): FakeReply {
  return { status, body, headers };
}

export function makeResponse(url: string, r: FakeReply): SafeResponse {
  const buf = Buffer.from(r.body ?? '', 'utf8');
  return {
    status: r.status ?? 200,
    url,
    headers: r.headers ?? { 'content-type': 'text/html' },
    body: buf,
    text: () => buf.toString('utf8'),
    json: () => JSON.parse(buf.toString('utf8')) as unknown,
  };
}

/** HttpClient em memória: URL exata -> resposta. URL desconhecida = 404. Guarda as chamadas. */
export class FakeHttp implements HttpClient {
  readonly calls: { url: string; options: SafeRequestOptions }[] = [];
  readonly #routes = new Map<string, FakeReply>();
  set(url: string, r: FakeReply | string): this {
    this.#routes.set(url, typeof r === 'string' ? reply(r) : r);
    return this;
  }
  fetch(input: string | URL, options: SafeRequestOptions): Promise<SafeResponse> {
    const url = String(input);
    this.calls.push({ url, options });
    const r = this.#routes.get(url) ?? reply('nada', 404);
    if (r.error) return Promise.reject(r.error);
    return Promise.resolve(makeResponse(url, r));
  }
}

export function ctxWith(http: HttpClient, extra: Partial<ConnectorContext> = {}): ConnectorContext {
  return { http, now: () => new Date('2026-11-29T12:00:00Z'), ...extra };
}

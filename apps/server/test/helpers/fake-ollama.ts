/** Servidor Ollama FALSO (http local, dados sintéticos): só para testes. */
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface ChatBody {
  model: string;
  messages: { role: string; content: string }[];
  stream?: boolean;
  format?: unknown;
  options?: { temperature?: number; num_ctx?: number; num_predict?: number };
  tools?: unknown;
}

export interface FakeReply {
  status?: number;
  /** Conteúdo da mensagem do assistente. */
  content?: string;
  /** Corpo cru (sobrepõe tudo). */
  raw?: string;
  promptEval?: number;
  evalCount?: number;
  delayMs?: number;
  headers?: Record<string, string>;
  /** Corpo de erro do Ollama ({"error": "..."}). */
  error?: string;
}

export interface FakeOllama {
  url: string;
  port: number;
  requests: { path: string; method: string; body: ChatBody | null }[];
  close: () => Promise<void>;
}

export type Handler = (body: ChatBody, n: number) => FakeReply | Promise<FakeReply>;

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    const ch: Buffer[] = [];
    req.on('data', (c: Buffer) => ch.push(c));
    req.on('end', () => resolve(Buffer.concat(ch).toString('utf8')));
  });
}

export async function startFakeOllama(handler: Handler): Promise<FakeOllama> {
  const requests: FakeOllama['requests'] = [];
  const server: Server = createServer((req, res) => {
    void (async () => {
      const text = await readBody(req);
      let body: ChatBody | null = null;
      try {
        body = JSON.parse(text) as ChatBody;
      } catch {
        body = null;
      }
      requests.push({ path: req.url ?? '', method: req.method ?? '', body });
      if (req.url !== '/api/chat' || !body) {
        res.writeHead(404, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'rota desconhecida' }));
        return;
      }
      const r = await handler(body, requests.length);
      if (r.delayMs) await new Promise((x) => setTimeout(x, r.delayMs));
      const status = r.status ?? 200;
      const payload =
        r.raw ??
        (r.error !== undefined
          ? JSON.stringify({ error: r.error })
          : JSON.stringify({ model: body.model, message: { role: 'assistant', content: r.content ?? '' }, done: true, prompt_eval_count: r.promptEval ?? 120, eval_count: r.evalCount ?? 60 }));
      if (res.destroyed) return;
      res.writeHead(status, { 'content-type': 'application/json', ...r.headers }).end(payload);
    })();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}`,
    port,
    requests,
    close: () =>
      new Promise<void>((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
}

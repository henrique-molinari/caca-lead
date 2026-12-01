/**
 * Cliente HTTP RESTRITO para o Ollama local. Existe porque o safe-fetch (anti-SSRF) recusa,
 * de propósito, qualquer endereço privado ou loopback, e essa proteção NÃO é relaxada.
 *
 * Garantias:
 * - o destino é exatamente o host:porta de OLLAMA_HOST, e esse host precisa ser loopback
 *   (127.0.0.0/8, localhost ou ::1); `localhost` é convertido em 127.0.0.1 (conecta sempre em IP literal), http, sem credenciais, caminho, consulta ou fragmento;
 * - só o caminho `/api/chat`, método POST (lista fixa); o chamador não informa URL;
 * - depois de conectar, o endereço remoto do socket é conferido: se não for loopback, a conexão cai
 *   (cobre `localhost` apontando para outro lugar);
 * - sem redirecionamentos (qualquer 3xx é erro), sem proxy, sem agente global;
 * - limite de tempo total, de tamanho de requisição e de resposta, e cancelamento por AbortSignal.
 *
 * Nada de conteúdo vai a terceiros: o único destino possível é a própria máquina.
 */
import { request as httpRequest } from 'node:http';
import { isIPv4 } from 'node:net';

export const OLLAMA_ALLOWED_PATHS = ['/api/chat'] as const;
export type OllamaPath = (typeof OLLAMA_ALLOWED_PATHS)[number];

export type OllamaHttpErrorCode =
  | 'host_nao_permitido'
  | 'destino_nao_permitido'
  | 'indisponivel'
  | 'timeout'
  | 'abortado'
  | 'redirecionamento'
  | 'resposta_grande'
  | 'requisicao_grande'
  | 'resposta_invalida';

export class OllamaHttpError extends Error {
  readonly code: OllamaHttpErrorCode;
  constructor(code: OllamaHttpErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'OllamaHttpError';
    this.code = code;
  }
}

export interface OllamaTarget {
  /** Origem normalizada, ex.: http://127.0.0.1:11434 */
  origin: string;
  /** Host sem colchetes (para conectar). */
  hostname: string;
  port: number;
}

function isLoopbackAddress(addr: string | undefined): boolean {
  if (!addr) return false;
  if (addr === '::1') return true;
  if (isIPv4(addr)) return addr.split('.')[0] === '127';
  const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(addr);
  return m !== null && isIPv4(m[1] as string) && (m[1] as string).split('.')[0] === '127';
}

/** Valida OLLAMA_HOST. Devolve null se não for um destino loopback permitido. */
export function parseOllamaHost(raw: string): OllamaTarget | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' || u.username !== '' || u.password !== '' || u.search !== '' || u.hash !== '' || u.pathname !== '/') return null;
  const host = u.hostname;
  const loopback = host === 'localhost' || host === '[::1]' || (isIPv4(host) && host.split('.')[0] === '127');
  if (!loopback) return null;
  const port = u.port === '' ? 80 : Number(u.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  // `localhost` vira IP literal: o nome nunca é resolvido na hora de conectar (sem DNS, sem rebinding)
  if (host === 'localhost') return { origin: `http://127.0.0.1:${port}`, hostname: '127.0.0.1', port };
  return { origin: u.origin, hostname: host.startsWith('[') ? host.slice(1, -1) : host, port };
}

export interface OllamaHttpOptions {
  host: string;
  /** Tempo total por chamada (modelo local é lento). Padrão: 10 minutos. */
  timeoutMs?: number;
  maxResponseBytes?: number;
  maxRequestBytes?: number;
}

export interface OllamaHttpResponse {
  status: number;
  json: unknown;
}

export interface OllamaHttp {
  readonly origin: string;
  /** Única função de rede: POST JSON em um caminho da lista fixa. */
  post(path: string, body: unknown, options?: { signal?: AbortSignal; timeoutMs?: number }): Promise<OllamaHttpResponse>;
}

export function createOllamaHttp(opts: OllamaHttpOptions): OllamaHttp {
  const target = parseOllamaHost(opts.host);
  if (!target) throw new OllamaHttpError('host_nao_permitido', 'OLLAMA_HOST precisa ser um endereço local (127.0.0.1, localhost ou [::1]) em http, sem usuário, caminho ou parâmetros.');
  const defaultTimeout = opts.timeoutMs ?? 600_000;
  const maxResponse = opts.maxResponseBytes ?? 8 * 1024 * 1024;
  const maxRequest = opts.maxRequestBytes ?? 4 * 1024 * 1024;

  return {
    origin: target.origin,
    post(path, body, o = {}) {
      return new Promise<OllamaHttpResponse>((resolve, reject) => {
        if (!(OLLAMA_ALLOWED_PATHS as readonly string[]).includes(path)) return reject(new OllamaHttpError('destino_nao_permitido'));
        if (o.signal?.aborted) return reject(new OllamaHttpError('abortado'));
        const payload = Buffer.from(JSON.stringify(body), 'utf8');
        if (payload.length > maxRequest) return reject(new OllamaHttpError('requisicao_grande'));

        let settled = false;
        const finish = (fn: () => void): void => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          o.signal?.removeEventListener('abort', onAbort);
          fn();
        };
        const req = httpRequest(
          {
            host: target.hostname,
            port: target.port,
            method: 'POST',
            path,
            agent: false,
            headers: { 'content-type': 'application/json', 'content-length': String(payload.length), accept: 'application/json', host: `${target.hostname.includes(':') ? `[${target.hostname}]` : target.hostname}:${target.port}` },
          },
          (res) => {
            const status = res.statusCode ?? 0;
            if (status >= 300 && status < 400) {
              finish(() => reject(new OllamaHttpError('redirecionamento')));
              res.destroy();
              req.destroy();
              return;
            }
            const chunks: Buffer[] = [];
            let size = 0;
            res.on('data', (c: Buffer) => {
              size += c.length;
              if (size > maxResponse) {
                finish(() => reject(new OllamaHttpError('resposta_grande')));
                req.destroy();
                return;
              }
              chunks.push(c);
            });
            res.on('end', () => {
              finish(() => {
                try {
                  resolve({ status, json: JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown });
                } catch {
                  reject(new OllamaHttpError('resposta_invalida'));
                }
              });
            });
            res.on('error', () => finish(() => reject(new OllamaHttpError('indisponivel'))));
          },
        );
        const timer = setTimeout(() => {
          req.destroy(new OllamaHttpError('timeout'));
        }, o.timeoutMs ?? defaultTimeout);
        function onAbort(): void {
          req.destroy(new OllamaHttpError('abortado'));
        }
        o.signal?.addEventListener('abort', onAbort, { once: true });
        req.on('socket', (socket) => {
          const check = (): void => {
            if (!isLoopbackAddress(socket.remoteAddress)) req.destroy(new OllamaHttpError('host_nao_permitido'));
          };
          if (socket.connecting) socket.once('connect', check);
          else check();
        });
        req.on('error', (e) => finish(() => reject(e instanceof OllamaHttpError ? e : new OllamaHttpError('indisponivel'))));
        req.end(payload);
      });
    },
  };
}

/**
 * Cliente HTTP único e protegido contra SSRF. TODA URL externa passa por aqui.
 *
 * - somente https (http é promovido), sem credenciais na URL, porta 443 por padrão;
 * - rejeita hosts que são IP (decimal, octal, hex, IPv6): só nomes DNS;
 * - resolve o DNS por um Resolver injetável e exige que TODOS os IPs sejam públicos;
 * - conecta no IP validado (host=IP, SNI/Host=nome), com verificação TLS normal;
 * - revalida cada redirecionamento (máx. 5), limita tempo e tamanho, filtra content-type;
 * - kind 'page' respeita robots.txt; kind 'api' só fala com hosts oficiais fixos.
 *
 * Nenhuma variável de ambiente altera estas proteções. Os parâmetros `ca`, `dial` e
 * `allowedPorts` existem só no construtor (injeção em testes); a aplicação usa os padrões.
 */
import { lookup } from 'node:dns/promises';
import { request as httpsRequest } from 'node:https';
import { createGunzip, createInflate } from 'node:zlib';
import type { Readable } from 'node:stream';
import { isIP } from 'node:net';
import { isPublicIp } from './ip.js';

export type SafeFetchErrorCode =
  | 'invalid_url'
  | 'scheme_not_allowed'
  | 'credentials_in_url'
  | 'port_not_allowed'
  | 'ip_literal_not_allowed'
  | 'host_not_allowed'
  | 'dns_failure'
  | 'blocked_address'
  | 'too_many_redirects'
  | 'content_type_not_allowed'
  | 'content_encoding_not_supported'
  | 'body_too_large'
  | 'robots_disallowed'
  | 'timeout'
  | 'aborted'
  | 'tls_error'
  | 'connection_failed';

export class SafeFetchError extends Error {
  readonly code: SafeFetchErrorCode;
  constructor(code: SafeFetchErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'SafeFetchError';
    this.code = code;
  }
}

export interface Resolver {
  /** Devolve todos os endereços (IPv4/IPv6) do nome. */
  resolve(hostname: string): Promise<string[]>;
}

export const systemResolver: Resolver = {
  async resolve(hostname) {
    const all = await lookup(hostname, { all: true, verbatim: true });
    return all.map((a) => a.address);
  },
};

export const OFFICIAL_API_HOSTS: readonly string[] = [
  'api.github.com',
  'hn.algolia.com',
  'api.stackexchange.com',
  'api.anthropic.com',
];

export const DEFAULT_CONTENT_TYPES: readonly string[] = [
  'text/html',
  'application/json',
  'text/plain',
  'application/xhtml+xml',
];

export interface SafeFetchClientOptions {
  resolver?: Resolver;
  /** Âncora de confiança extra (somente testes). Nunca desliga a verificação. */
  ca?: string | Buffer;
  /** Redireciona só a conexão TCP, após a validação do IP (somente testes). */
  dial?: (ip: string, port: number) => { host: string; port: number };
  allowedPorts?: readonly number[];
  apiHosts?: readonly string[];
  maxRedirects?: number;
  connectTimeoutMs?: number;
  totalTimeoutMs?: number;
  robotsTimeoutMs?: number;
  maxBodyBytes?: number;
  userAgent?: string;
}

export interface SafeRequestOptions {
  kind: 'page' | 'api';
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string | Uint8Array;
  allowedContentTypes?: readonly string[];
  maxBodyBytes?: number;
  signal?: AbortSignal;
}

export interface SafeResponse {
  status: number;
  /** URL final (após redirecionamentos). */
  url: string;
  headers: Record<string, string>;
  body: Buffer;
  text(): string;
  json(): unknown;
}

interface InternalOptions extends SafeRequestOptions {
  skipRobots?: boolean;
  anyContentType?: boolean;
  totalTimeoutMs?: number;
}

const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308]);
const STRIP_ON_CROSS_ORIGIN = ['authorization', 'x-api-key', 'cookie', 'proxy-authorization'];
const FORBIDDEN_HEADERS = new Set(['host', 'content-length', 'connection', 'accept-encoding', 'transfer-encoding']);
const TLS_CODES = /^(ERR_TLS_|ERR_SSL_|DEPTH_ZERO|SELF_SIGNED|UNABLE_TO_|CERT_|HOSTNAME_MISMATCH|ERR_OSSL)/;
const ROBOTS_TTL_MS = 60 * 60 * 1000;
const ROBOTS_FAIL_TTL_MS = 5 * 60 * 1000;
const ROBOTS_MAX_BYTES = 512 * 1024;
const ROBOTS_TOKEN = 'cacalead';

type RobotsRules = { allow: boolean } | { rules: { allow: boolean; pattern: string; len: number }[] };

export class SafeFetchClient {
  readonly #resolver: Resolver;
  readonly #ca: string | Buffer | undefined;
  readonly #dial: ((ip: string, port: number) => { host: string; port: number }) | undefined;
  readonly #ports: readonly number[];
  readonly #apiHosts: ReadonlySet<string>;
  readonly #maxRedirects: number;
  readonly #connectTimeoutMs: number;
  readonly #totalTimeoutMs: number;
  readonly #robotsTimeoutMs: number;
  readonly #maxBodyBytes: number;
  readonly #userAgent: string;
  readonly #robotsCache = new Map<string, { rules: RobotsRules; expires: number }>();

  constructor(options: SafeFetchClientOptions = {}) {
    this.#resolver = options.resolver ?? systemResolver;
    this.#ca = options.ca;
    this.#dial = options.dial;
    this.#ports = options.allowedPorts ?? [443];
    this.#apiHosts = new Set(options.apiHosts ?? OFFICIAL_API_HOSTS);
    this.#maxRedirects = options.maxRedirects ?? 5;
    this.#connectTimeoutMs = options.connectTimeoutMs ?? 10_000;
    this.#totalTimeoutMs = options.totalTimeoutMs ?? 30_000;
    this.#robotsTimeoutMs = options.robotsTimeoutMs ?? 10_000;
    this.#maxBodyBytes = options.maxBodyBytes ?? 2 * 1024 * 1024;
    this.#userAgent = options.userAgent ?? 'CacaLead/0.1 (CacaLeadBot; uso local)';
  }

  fetch(input: string | URL, options: SafeRequestOptions): Promise<SafeResponse> {
    return this.#run(input, options);
  }

  /** Função compatível com `fetch` para o SDK da Anthropic (somente hosts oficiais, kind 'api'). */
  asFetch(): typeof globalThis.fetch {
    return (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = input instanceof Request ? input.url : String(input);
      const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
      if (method !== 'GET' && method !== 'POST') throw new SafeFetchError('invalid_url', 'método não permitido');
      const headers: Record<string, string> = {};
      new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)).forEach((v, k) => {
        headers[k] = v;
      });
      let body: string | Uint8Array | undefined;
      if (typeof init?.body === 'string') body = init.body;
      else if (init?.body instanceof Uint8Array) body = init.body;
      else if (init?.body !== undefined && init.body !== null) throw new SafeFetchError('invalid_url', 'tipo de corpo não suportado');
      const r = await this.#run(url, {
        kind: 'api',
        method,
        headers,
        ...(body !== undefined ? { body } : {}),
        allowedContentTypes: ['application/json'],
        ...(init?.signal ? { signal: init.signal } : {}),
      });
      const nullBody = r.status === 204 || r.status === 205 || r.status === 304;
      // o corpo já vem decodificado: não repassar cabeçalhos que descrevem o corpo comprimido
      const outHeaders = Object.fromEntries(Object.entries(r.headers).filter(([k]) => k !== 'content-encoding' && k !== 'content-length'));
      return new Response(nullBody ? null : new Uint8Array(r.body), { status: r.status, headers: outHeaders });
    }) as typeof globalThis.fetch;
  }

  // ---------- validação de URL ----------

  #normalize(raw: string | URL): URL {
    let url: URL;
    try {
      url = new URL(String(raw));
    } catch {
      throw new SafeFetchError('invalid_url');
    }
    if (url.href.length > 2048) throw new SafeFetchError('invalid_url');
    if (url.protocol === 'http:') url.protocol = 'https:';
    else if (url.protocol !== 'https:') throw new SafeFetchError('scheme_not_allowed');
    if (url.username || url.password) throw new SafeFetchError('credentials_in_url');
    const port = url.port === '' ? 443 : Number(url.port);
    if (!this.#ports.includes(port)) throw new SafeFetchError('port_not_allowed');
    const host = url.hostname;
    // new URL normaliza 2130706433, 0x7f.000.1 e afins para dotted-decimal: todo IP é recusado
    if (host === '' || host.startsWith('[') || isIP(host) !== 0) throw new SafeFetchError('ip_literal_not_allowed');
    url.hash = '';
    return url;
  }

  async #resolveValidated(hostname: string, signal: AbortSignal): Promise<string[]> {
    let ips: string[];
    try {
      ips = await raceSignal(this.#resolver.resolve(hostname), signal);
    } catch (e) {
      if (e instanceof SafeFetchError) throw e;
      throw new SafeFetchError('dns_failure');
    }
    if (ips.length === 0) throw new SafeFetchError('dns_failure');
    if (!ips.every((ip) => isPublicIp(ip))) throw new SafeFetchError('blocked_address');
    return [...new Set(ips)];
  }

  // ---------- laço principal ----------

  async #run(input: string | URL, opts: InternalOptions): Promise<SafeResponse> {
    const total = AbortSignal.timeout(opts.totalTimeoutMs ?? this.#totalTimeoutMs);
    const signal = opts.signal ? AbortSignal.any([total, opts.signal]) : total;
    try {
      return await this.#loop(input, opts, signal);
    } catch (e) {
      if (e instanceof SafeFetchError) throw e;
      if (total.aborted) throw new SafeFetchError('timeout');
      if (signal.aborted) throw new SafeFetchError('aborted');
      throw new SafeFetchError('connection_failed');
    }
  }

  async #loop(input: string | URL, opts: InternalOptions, signal: AbortSignal): Promise<SafeResponse> {
    let url = this.#normalize(input);
    let method = opts.method ?? 'GET';
    let body = opts.body;
    let headers = lowerHeaders(opts.headers);
    const maxBytes = opts.maxBodyBytes ?? this.#maxBodyBytes;
    for (let hop = 0; ; hop++) {
      if (opts.kind === 'api' && !this.#apiHosts.has(url.hostname)) throw new SafeFetchError('host_not_allowed');
      const ips = await this.#resolveValidated(url.hostname, signal);
      if (opts.kind === 'page' && !opts.skipRobots && !(await this.#robotsAllows(url))) {
        throw new SafeFetchError('robots_disallowed');
      }
      const res = await this.#once(url, ips, method, headers, body, maxBytes, opts, signal);
      if (res.redirect !== undefined) {
        if (hop >= this.#maxRedirects) throw new SafeFetchError('too_many_redirects');
        let next: URL;
        try {
          next = new URL(res.redirect, url);
        } catch {
          throw new SafeFetchError('invalid_url');
        }
        const nextUrl = this.#normalize(next);
        if (nextUrl.origin !== url.origin) {
          headers = Object.fromEntries(Object.entries(headers).filter(([k]) => !STRIP_ON_CROSS_ORIGIN.includes(k)));
        }
        if (res.status !== 307 && res.status !== 308) {
          if (method === 'POST') {
            method = 'GET';
            body = undefined;
            delete headers['content-type'];
          }
        }
        url = nextUrl;
        continue;
      }
      const buf = res.body;
      return {
        status: res.status,
        url: url.href,
        headers: res.headers,
        body: buf,
        text: () => buf.toString('utf8'),
        json: () => JSON.parse(buf.toString('utf8')) as unknown,
      };
    }
  }

  async #once(
    url: URL,
    ips: string[],
    method: string,
    headers: Record<string, string>,
    body: string | Uint8Array | undefined,
    maxBytes: number,
    opts: InternalOptions,
    signal: AbortSignal,
  ): Promise<{ status: number; headers: Record<string, string>; body: Buffer; redirect?: string }> {
    let last: unknown = new SafeFetchError('connection_failed');
    for (const ip of ips) {
      try {
        return await this.#attempt(url, ip, method, headers, body, maxBytes, opts, signal);
      } catch (e) {
        last = e;
        const retry = e instanceof SafeFetchError && e.code === 'connection_failed' && !signal.aborted;
        if (!retry) throw e;
      }
    }
    throw last;
  }

  #attempt(
    url: URL,
    ip: string,
    method: string,
    headers: Record<string, string>,
    body: string | Uint8Array | undefined,
    maxBytes: number,
    opts: InternalOptions,
    signal: AbortSignal,
  ): Promise<{ status: number; headers: Record<string, string>; body: Buffer; redirect?: string }> {
    const port = url.port === '' ? 443 : Number(url.port);
    const target = this.#dial ? this.#dial(ip, port) : { host: ip, port };
    const reqHeaders: Record<string, string> = {
      'user-agent': this.#userAgent,
      accept: '*/*',
      ...headers,
      host: url.host,
      'accept-encoding': 'gzip, deflate',
      connection: 'close',
    };
    if (body !== undefined) reqHeaders['content-length'] = String(Buffer.byteLength(body));
    const allowed = (opts.allowedContentTypes ?? DEFAULT_CONTENT_TYPES).map((t) => t.toLowerCase());

    return new Promise((resolve, reject) => {
      let settled = false;
      let connectTimer: NodeJS.Timeout | undefined;
      const finish = (fn: () => void): void => {
        if (settled) return;
        settled = true;
        clearTimeout(connectTimer);
        fn();
      };
      const req = httpsRequest({
        host: target.host,
        port: target.port,
        servername: url.hostname,
        method,
        path: url.pathname + url.search,
        headers: reqHeaders,
        agent: false,
        signal,
        ...(this.#ca ? { ca: this.#ca } : {}),
      });
      req.on('socket', (socket) => {
        connectTimer = setTimeout(() => {
          req.destroy(new SafeFetchError('timeout', 'tempo de conexão esgotado'));
        }, this.#connectTimeoutMs);
        socket.once('secureConnect', () => clearTimeout(connectTimer));
      });
      req.on('error', (err: NodeJS.ErrnoException) => {
        finish(() => {
          if (err instanceof SafeFetchError) reject(err);
          else if (signal.aborted) reject(new SafeFetchError('timeout'));
          else if (err.code && TLS_CODES.test(err.code)) reject(new SafeFetchError('tls_error'));
          else reject(new SafeFetchError('connection_failed'));
        });
      });
      req.on('response', (res) => {
        clearTimeout(connectTimer);
        const status = res.statusCode ?? 0;
        const rh: Record<string, string> = {};
        for (const [k, v] of Object.entries(res.headers)) {
          if (v !== undefined) rh[k] = Array.isArray(v) ? v.join(', ') : v;
        }
        const enc = rh['content-encoding']?.trim().toLowerCase();
        const decoder = enc === 'gzip' || enc === 'x-gzip' ? createGunzip() : enc === 'deflate' ? createInflate() : null;
        const fail = (code: SafeFetchErrorCode): void => {
          finish(() => reject(new SafeFetchError(code)));
          decoder?.destroy();
          res.destroy();
          req.destroy();
        };
        const location = rh['location'];
        if (REDIRECT_STATUS.has(status) && location) {
          // o corpo de um redirect não interessa (e pode ser infinito): não é lido, a conexão é encerrada
          finish(() => resolve({ status, headers: rh, body: Buffer.alloc(0), redirect: location }));
          res.destroy();
          req.destroy();
          return;
        }
        if (enc && enc !== 'identity' && !decoder) return fail('content_encoding_not_supported');
        const declared = rh['content-length'] !== undefined ? Number(rh['content-length']) : null;
        const hasBody = status !== 204 && status !== 304 && declared !== 0;
        if (hasBody && !opts.anyContentType) {
          const type = (rh['content-type'] ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
          if (!allowed.includes(type)) return fail('content_type_not_allowed');
        }
        if (declared !== null && Number.isFinite(declared) && declared > maxBytes) return fail('body_too_large');
        const chunks: Buffer[] = [];
        let size = 0;
        // com compressão, o limite vale para o corpo comprimido E, separadamente, para o descomprimido
        let rawSize = 0;
        const source: Readable = decoder ? res.pipe(decoder) : res;
        if (decoder) {
          res.on('data', (c: Buffer) => {
            rawSize += c.length;
            if (rawSize > maxBytes) fail('body_too_large');
          });
          decoder.on('error', () => finish(() => reject(new SafeFetchError('connection_failed'))));
        }
        source.on('data', (c: Buffer) => {
          size += c.length;
          if (size > maxBytes) return fail('body_too_large');
          chunks.push(c);
        });
        source.on('end', () => finish(() => resolve({ status, headers: rh, body: Buffer.concat(chunks) })));
        res.on('error', () => finish(() => reject(signal.aborted ? new SafeFetchError('timeout') : new SafeFetchError('connection_failed'))));
        res.on('aborted', () => finish(() => reject(new SafeFetchError('connection_failed'))));
      });
      req.end(body === undefined ? undefined : Buffer.from(body));
    });
  }

  // ---------- robots.txt ----------

  async #robotsAllows(url: URL): Promise<boolean> {
    const cached = this.#robotsCache.get(url.origin);
    let rules: RobotsRules;
    if (cached && cached.expires > Date.now()) rules = cached.rules;
    else {
      const got = await this.#fetchRobots(url.origin);
      this.#robotsCache.set(url.origin, { rules: got.rules, expires: Date.now() + (got.ok ? ROBOTS_TTL_MS : ROBOTS_FAIL_TTL_MS) });
      rules = got.rules;
    }
    if ('allow' in rules) return rules.allow;
    return matchRobots(rules.rules, url.pathname + url.search);
  }

  async #fetchRobots(origin: string): Promise<{ rules: RobotsRules; ok: boolean }> {
    try {
      const r = await this.#run(`${origin}/robots.txt`, {
        kind: 'page',
        skipRobots: true,
        anyContentType: true,
        maxBodyBytes: ROBOTS_MAX_BYTES,
        totalTimeoutMs: Math.min(this.#robotsTimeoutMs, this.#totalTimeoutMs),
      });
      if (r.status === 404 || r.status === 410) return { rules: { allow: true }, ok: true };
      if (r.status >= 200 && r.status < 300) {
        const type = (r.headers['content-type'] ?? '').split(';')[0]?.trim().toLowerCase();
        // resposta que não é texto simples (ex.: página HTML de SPA) = sem robots
        if (type !== 'text/plain') return { rules: { allow: true }, ok: true };
        return { rules: parseRobots(r.text()), ok: true };
      }
      return { rules: { allow: false }, ok: false };
    } catch {
      return { rules: { allow: false }, ok: false };
    }
  }
}

// ---------- utilitários ----------

function lowerHeaders(h: Record<string, string> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(h ?? {})) {
    const key = k.toLowerCase();
    if (!FORBIDDEN_HEADERS.has(key)) out[key] = v;
  }
  return out;
}

function raceSignal<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) return reject(new SafeFetchError('timeout'));
    const onAbort = (): void => reject(new SafeFetchError('timeout'));
    signal.addEventListener('abort', onAbort, { once: true });
    p.then(
      (v) => {
        signal.removeEventListener('abort', onAbort);
        resolve(v);
      },
      (e: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(e instanceof Error ? e : new Error('erro'));
      },
    );
  });
}

/** Casamento estilo robots.txt: '*' = qualquer sequência; '$' final = fim do caminho. Sem RegExp dinâmica. */
function globMatch(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith('$');
  const parts = (anchored ? pattern.slice(0, -1) : pattern).split('*');
  const first = parts[0] ?? '';
  if (!path.startsWith(first)) return false;
  let pos = first.length;
  for (let i = 1; i < parts.length; i++) {
    const part = parts[i] ?? '';
    const isLast = i === parts.length - 1;
    if (isLast && anchored) {
      return path.length - part.length >= pos && path.endsWith(part);
    }
    const at = path.indexOf(part, pos);
    if (at < 0) return false;
    pos = at + part.length;
  }
  return anchored && parts.length === 1 ? path === first : true;
}

/** Interpreta robots.txt para o nosso agente (grupo específico, senão '*'). */
export function parseRobots(text: string): RobotsRules {
  type Group = { agents: string[]; rules: { allow: boolean; pattern: string; len: number }[] };
  const groups: Group[] = [];
  let current: Group | null = null;
  let lastWasAgent = false;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = (rawLine.split('#')[0] ?? '').trim();
    const idx = line.indexOf(':');
    if (idx < 0) continue;
    const field = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    if (field === 'user-agent') {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
    } else if ((field === 'allow' || field === 'disallow') && current) {
      lastWasAgent = false;
      if (value === '') continue; // "Disallow:" vazio = tudo permitido
      current.rules.push({ allow: field === 'allow', pattern: value, len: value.length });
    } else {
      lastWasAgent = false;
    }
  }
  const specific = groups.filter((g) => g.agents.some((a) => a !== '*' && (a === ROBOTS_TOKEN || a === 'cacaleadbot')));
  const chosen = specific.length > 0 ? specific : groups.filter((g) => g.agents.includes('*'));
  return { rules: chosen.flatMap((g) => g.rules) };
}

function matchRobots(rules: { allow: boolean; pattern: string; len: number }[], path: string): boolean {
  let best: { allow: boolean; len: number } | null = null;
  for (const r of rules) {
    if (!globMatch(r.pattern, path)) continue;
    if (!best || r.len > best.len || (r.len === best.len && r.allow)) best = { allow: r.allow, len: r.len };
  }
  return best ? best.allow : true;
}

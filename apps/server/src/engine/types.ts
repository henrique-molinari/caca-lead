/**
 * Tipos e contratos do núcleo do motor (fase 2A). Tudo aqui é injetável: a orquestração (fase 2B)
 * monta o motor com fontes e LLM reais; os testes usam dados sintéticos.
 */
import type { SafeRequestOptions, SafeResponse } from '../net/safe-fetch.js';

/** Único caminho de rede do motor: o cliente anti-SSRF (ou um substituto com a mesma forma, em teste). */
export interface HttpClient {
  fetch(input: string | URL, options: SafeRequestOptions): Promise<SafeResponse>;
}

export type Platform = 'hackernews' | 'github' | 'stackexchange' | 'web';
export type SourceType = 'comment' | 'story' | 'issue' | 'issue_comment' | 'discussion' | 'question' | 'answer' | 'page';

/** Motivos enumerados de descarte. */
export const DISCARD_REASONS = [
  'fonte_inacessivel',
  'autor_ausente',
  'trecho_ausente',
  'sem_sinal',
  'abaixo_do_minimo',
  'fora_da_janela',
  'dono_do_produto',
  'robo',
  'duplicado',
  'menor_ou_sensivel',
  'suprimido',
] as const;
export type DiscardReason = (typeof DISCARD_REASONS)[number];

/** Dados do autor publicados na própria fonte (nunca e-mail: campo inexistente por desenho). */
export interface AuthorProfile {
  /** Site/blog declarado no perfil público (ex.: campo `blog` do GitHub). */
  websiteUrl?: string;
  /** Localização declarada publicamente no perfil. */
  location?: string;
  /** Tipo informado pela API da plataforma. */
  accountType?: 'User' | 'Bot' | 'Organization';
}

export interface RawCandidate {
  platform: Platform;
  username: string;
  postUrl: string;
  evidenceQuote: string;
  /** ISO 8601. Ausente = "data indisponível". */
  publishedAt?: string;
  sourceType: SourceType;
  /** Preenchido pelo conector quando a própria resposta da API já traz (ex.: user.type). */
  authorProfile?: AuthorProfile;
}

export interface SearchQuery {
  text: string;
  /** Início da janela (inclusive). */
  since: Date;
  limit?: number;
  language?: 'pt' | 'en';
}

export interface ConnectorContext {
  http: HttpClient;
  now: () => Date;
  githubToken?: string;
  stackExchangeKey?: string;
  signal?: AbortSignal;
  /** Avisos não fatais (ex.: fonte parcial por falta de token). */
  warn?: (message: string) => void;
}

/** Item original obtido da fonte oficial, para verificação. */
export interface OriginalItem {
  author: string;
  text: string;
  publishedAt?: string;
  url: string;
}

export interface SourceConnector {
  readonly id: Platform;
  search(query: SearchQuery, ctx: ConnectorContext): Promise<RawCandidate[]>;
  /** Busca o item original pela API oficial (para verify). Ausente = o motor obtém a página. */
  fetchOriginal?(candidate: RawCandidate, ctx: ConnectorContext): Promise<OriginalItem | null>;
  /** Perfil público do autor (site, localização). Nunca e-mail. */
  fetchAuthorProfile?(candidate: RawCandidate, ctx: ConnectorContext): Promise<AuthorProfile | null>;
}

export type SourceErrorKind = 'rate_limited' | 'blocked' | 'unavailable' | 'bad_response' | 'unauthorized' | 'unsupported';

/** Falha de uma fonte: nunca derruba a busca; a orquestração decide esperar ou seguir. */
export class SourceError extends Error {
  readonly kind: SourceErrorKind;
  readonly retryAfterMs: number;
  readonly source: string;
  constructor(source: string, kind: SourceErrorKind, retryAfterMs = 0, message?: string) {
    super(message ?? `${source}: ${kind}`);
    this.name = 'SourceError';
    this.source = source;
    this.kind = kind;
    this.retryAfterMs = retryAfterMs;
  }
}

export interface OwnerIdentity {
  logins: string[];
  domains: string[];
}

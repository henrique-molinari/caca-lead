/**
 * Entender o produto: GitHub (API oficial: repo, README, tópicos) ou site (home e, se existirem,
 * /pricing, /precos, /about, /sobre, respeitando robots). Gera o ProductProfile via LlmClient e
 * extrai a identidade do dono para as exclusões. Sem conteúdo suficiente, ou URL inválida/privada,
 * devolve erro tipado em português: nunca inventa produto.
 */
import { callApi, jsonBody } from './connectors/common.js';
import { githubWebsite } from './connectors/github.js';
import { LlmError, type LlmClient, type ProductProfile } from './llm.js';
import { htmlToText, hostOf } from './text.js';
import { SourceError, type HttpClient, type OwnerIdentity } from './types.js';

export type ProductErrorCode =
  | 'url_invalida'
  | 'repositorio_nao_encontrado'
  | 'conteudo_insuficiente'
  | 'fonte_inacessivel'
  | 'limite_de_taxa'
  | 'perfil_indisponivel';

export class ProductError extends Error {
  readonly code: ProductErrorCode;
  constructor(code: ProductErrorCode, message: string) {
    super(message);
    this.name = 'ProductError';
    this.code = code;
  }
}

export const MIN_PRODUCT_CHARS = 200;
const SITE_EXTRA_PATHS = ['/pricing', '/precos', '/about', '/sobre'];
const MAX_PART_CHARS = 8000;

export type ParsedProductUrl = { kind: 'github'; owner: string; repo: string } | { kind: 'site'; url: string };

export function parseProductUrl(raw: string): ParsedProductUrl {
  const bad = (): never => {
    throw new ProductError('url_invalida', 'URL inválida. Informe o endereço de um site (https://...) ou de um repositório público do GitHub (github.com/dono/repositorio).');
  };
  const input = raw.trim();
  if (!input || input.length > 2048) return bad();
  let u: URL;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(input) ? input : `https://${input}`);
  } catch {
    return bad();
  }
  if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password) return bad();
  const host = u.hostname.toLowerCase();
  if (host === '' || !host.includes('.') || /^[\d.]+$/.test(host) || host.startsWith('[')) return bad();
  if (host === 'github.com' || host === 'www.github.com') {
    const parts = u.pathname.split('/').filter(Boolean);
    const owner = parts[0] ?? '';
    const repo = (parts[1] ?? '').replace(/\.git$/i, '');
    if (!/^[A-Za-z0-9-]{1,39}$/.test(owner) || !/^[A-Za-z0-9_.-]{1,100}$/.test(repo)) {
      throw new ProductError('url_invalida', 'URL de GitHub incompleta. Use o formato github.com/dono/repositorio.');
    }
    return { kind: 'github', owner, repo };
  }
  u.protocol = 'https:';
  u.hash = '';
  return { kind: 'site', url: u.href };
}

export interface UnderstandDeps {
  http: HttpClient;
  llm: Pick<LlmClient, 'buildProfile'>;
  /** Token opcional; o cabeçalho Authorization só é enviado a api.github.com. */
  githubToken?: string | undefined;
  signal?: AbortSignal | undefined;
}

export interface ProductUnderstanding {
  profile: ProductProfile;
  owner: OwnerIdentity;
  source: { kind: 'github' | 'site'; url: string };
}

function fromSourceError(e: unknown): ProductError {
  if (e instanceof SourceError) {
    if (e.kind === 'rate_limited') return new ProductError('limite_de_taxa', 'O GitHub limitou as consultas. Aguarde alguns minutos ou configure GITHUB_API_TOKEN e tente de novo.');
    if (e.kind === 'bad_response') return new ProductError('repositorio_nao_encontrado', 'Repositório não encontrado, ou é privado. Só repositórios públicos podem ser analisados.');
  }
  return new ProductError('fonte_inacessivel', 'Não foi possível acessar a fonte agora. Tente de novo em instantes.');
}

async function githubProduct(p: { owner: string; repo: string }, deps: UnderstandDeps): Promise<{ content: string; owner: OwnerIdentity; url: string }> {
  const ctx = { http: deps.http, now: () => new Date(), ...(deps.signal ? { signal: deps.signal } : {}) };
  const headers: Record<string, string> = {
    accept: 'application/vnd.github+json',
    'x-github-api-version': '2022-11-28',
    ...(deps.githubToken ? { authorization: `Bearer ${deps.githubToken}` } : {}),
  };
  const base = `https://api.github.com/repos/${p.owner}/${p.repo}`;
  let repo: Record<string, unknown>;
  try {
    repo = jsonBody('github', await callApi('github', ctx, base, { headers }));
  } catch (e) {
    throw fromSourceError(e);
  }
  if (repo['private'] === true) throw fromSourceError(new SourceError('github', 'bad_response'));

  let readme = '';
  try {
    const r = jsonBody('github', await callApi('github', ctx, `${base}/readme`, { headers }));
    if (r['encoding'] === 'base64' && typeof r['content'] === 'string') readme = Buffer.from(r['content'], 'base64').toString('utf8');
  } catch (e) {
    if (e instanceof SourceError && e.kind === 'rate_limited') throw fromSourceError(e);
    // sem README: segue com a descrição
  }

  const owner = (repo['owner'] ?? {}) as Record<string, unknown>;
  const login = typeof owner['login'] === 'string' ? owner['login'] : p.owner;
  const domains = new Set<string>();
  const add = (url: unknown): void => {
    const site = typeof url === 'string' ? githubWebsite(url) : undefined;
    const h = site ? hostOf(site) : null;
    if (h && h !== 'github.com') domains.add(h);
  };
  add(repo['homepage']);
  try {
    const u = jsonBody('github', await callApi('github', ctx, `https://api.github.com/users/${login}`, { headers }));
    add(u['blog']);
  } catch {
    // melhor esforço: só amplia a identidade do dono
  }

  const description = typeof repo['description'] === 'string' ? repo['description'] : '';
  const topics = Array.isArray(repo['topics']) ? repo['topics'].filter((t): t is string => typeof t === 'string') : [];
  const language = typeof repo['language'] === 'string' ? repo['language'] : '';
  if (description.length + readme.trim().length < MIN_PRODUCT_CHARS) {
    throw new ProductError('conteudo_insuficiente', 'O repositório não tem README ou descrição suficientes para entender o produto. Informe o site do produto ou melhore o README.');
  }
  const content = [
    `Repositório: ${p.owner}/${p.repo}`,
    description && `Descrição: ${description}`,
    topics.length > 0 && `Tópicos: ${topics.join(', ')}`,
    language && `Linguagem principal: ${language}`,
    readme && `README:\n${readme.slice(0, 20_000)}`,
  ]
    .filter(Boolean)
    .join('\n');
  return { content, owner: { logins: [login], domains: [...domains] }, url: `https://github.com/${p.owner}/${p.repo}` };
}

async function siteProduct(url: string, deps: UnderstandDeps): Promise<{ content: string; owner: OwnerIdentity; url: string }> {
  const host = hostOf(url) ?? '';
  const sig = deps.signal ? { signal: deps.signal } : {};
  let homeText: string;
  try {
    const r = await deps.http.fetch(url, { kind: 'page', ...sig });
    if (r.status < 200 || r.status >= 300) throw new Error('status');
    homeText = htmlToText(r.text());
  } catch {
    throw new ProductError('fonte_inacessivel', 'Não foi possível abrir o site (fora do ar, bloqueado por robots.txt ou recusou o acesso).');
  }
  const origin = new URL(url).origin;
  const parts = [`Página inicial (${url}):\n${homeText.slice(0, MAX_PART_CHARS)}`];
  let total = homeText.length;
  for (const path of SITE_EXTRA_PATHS) {
    try {
      const r = await deps.http.fetch(origin + path, { kind: 'page', ...sig });
      if (r.status < 200 || r.status >= 300 || hostOf(r.url) !== host) continue;
      const t = htmlToText(r.text());
      if (t.length === 0) continue;
      total += t.length;
      parts.push(`Página ${path}:\n${t.slice(0, MAX_PART_CHARS)}`);
    } catch {
      // página opcional
    }
  }
  if (total < MIN_PRODUCT_CHARS) {
    throw new ProductError('conteudo_insuficiente', 'O site tem pouco texto legível (pode depender de JavaScript). Informe o repositório do GitHub ou outro endereço com mais conteúdo.');
  }
  return { content: parts.join('\n\n'), owner: { logins: [], domains: [host] }, url };
}

export async function understandProduct(rawUrl: string, deps: UnderstandDeps): Promise<ProductUnderstanding> {
  const parsed = parseProductUrl(rawUrl);
  const got = parsed.kind === 'github' ? await githubProduct(parsed, deps) : await siteProduct(parsed.url, deps);
  let profile: ProductProfile;
  try {
    profile = await deps.llm.buildProfile({ sourceKind: parsed.kind, sourceUrl: got.url, content: got.content });
  } catch (e) {
    // Ollama local fora do ar / modelo não baixado: a mensagem (já em português, com o comando de correção) vai ao usuário
    if (e instanceof LlmError && (e.code === 'ollama_indisponivel' || e.code === 'ollama_modelo_ausente')) throw new ProductError('perfil_indisponivel', e.message);
    throw new ProductError('perfil_indisponivel', 'Não foi possível montar o perfil do produto agora. Tente de novo em instantes.');
  }
  return { profile, owner: got.owner, source: { kind: parsed.kind, url: got.url } };
}

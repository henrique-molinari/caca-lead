/**
 * GitHub via API oficial (REST search/issues; discussões por GraphQL só com token).
 * O token (opcional) vai no cabeçalho Authorization somente para api.github.com (o safe-fetch
 * já restringe kind 'api' a hosts oficiais e remove Authorization em redirecionamento entre origens).
 * NUNCA usamos o campo `email` do perfil ou de commits: ele nem é lido aqui.
 */
import { asArray, asString, callApi, excerpt, isoOrUndefined, jsonBody, memoFor, searchProgressive } from './common.js';
import { SourceError, type AuthorProfile, type ConnectorContext, type OriginalItem, type RawCandidate, type SearchQuery, type SourceConnector } from '../types.js';

const SOURCE = 'github';
const API = 'https://api.github.com';

function headers(ctx: ConnectorContext): Record<string, string> {
  return {
    accept: 'application/vnd.github+json',
    'x-github-api-version': '2022-11-28',
    ...(ctx.githubToken ? { authorization: `Bearer ${ctx.githubToken}` } : {}),
  };
}

function day(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Remove aspas e operadores que mudariam o sentido da busca. */
function searchTerms(text: string): string {
  return text.replace(/[^\p{L}\p{N}\s_-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
}

function accountType(v: unknown): AuthorProfile['accountType'] | undefined {
  return v === 'Bot' || v === 'User' || v === 'Organization' ? v : undefined;
}

export interface ParsedGithubUrl {
  owner: string;
  repo: string;
  kind: 'issues' | 'discussions';
  number: number;
  commentId?: string;
}

export function parseGithubPostUrl(url: string): ParsedGithubUrl | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.hostname !== 'github.com') return null;
  const m = /^\/([A-Za-z0-9_.-]{1,100})\/([A-Za-z0-9_.-]{1,100})\/(issues|discussions)\/(\d{1,9})$/.exec(u.pathname);
  if (!m) return null;
  const comment = /^#issuecomment-(\d{1,15})$/.exec(u.hash)?.[1];
  return { owner: m[1] ?? '', repo: m[2] ?? '', kind: m[3] === 'issues' ? 'issues' : 'discussions', number: Number(m[4]), ...(comment ? { commentId: comment } : {}) };
}

export function createGithubConnector(): SourceConnector {
  const done = new Map<string, Set<string>>();
  return {
    id: 'github',

    async search(query: SearchQuery, ctx: ConnectorContext): Promise<RawCandidate[]> {
      const perPage = Math.min(Math.max(query.limit ?? 30, 1), 100);
      if (!searchTerms(query.text)) return [];
      let usedTerms = '';
      const out = await searchProgressive(query.text, async (text) => {
        const terms = searchTerms(text);
        usedTerms = terms;
        if (!terms) return [];
        const q = `${terms} is:issue is:public created:>=${day(query.since)}`;
        const params = new URLSearchParams({ q, sort: 'created', order: 'desc', per_page: String(perPage) });
        const body = jsonBody(SOURCE, await callApi(SOURCE, ctx, `${API}/search/issues?${params.toString()}`, { headers: headers(ctx) }));
        const found: RawCandidate[] = [];
        for (const it of asArray(body['items'])) {
          if ('pull_request' in it) continue;
          const user = (it['user'] ?? {}) as Record<string, unknown>;
          const login = asString(user['login']);
          const url = asString(it['html_url']);
          const text2 = `${asString(it['title'])}. ${asString(it['body'])}`;
          if (!login || !parseGithubPostUrl(url) || !text2.trim()) continue;
          const publishedAt = isoOrUndefined(it['created_at']);
          const type = accountType(user['type']);
          found.push({
            platform: 'github',
            username: login,
            postUrl: url,
            evidenceQuote: excerpt(text2),
            ...(publishedAt ? { publishedAt } : {}),
            sourceType: 'issue',
            ...(type ? { authorProfile: { accountType: type } } : {}),
          });
        }
        return found;
      }, memoFor(done, query.since));
      const terms = usedTerms;
      if (ctx.githubToken) {
        try {
          out.push(...(await searchDiscussions(terms, query, ctx, perPage)));
        } catch {
          ctx.warn?.('github: consulta de discussões (GraphQL) falhou; seguindo só com issues');
        }
      } else ctx.warn?.('github: sem GITHUB_API_TOKEN, as discussões (GraphQL) não foram consultadas');
      return out;
    },

    async fetchOriginal(c: RawCandidate, ctx: ConnectorContext): Promise<OriginalItem | null> {
      const p = parseGithubPostUrl(c.postUrl);
      if (!p) return null;
      const repoPath = `${API}/repos/${p.owner}/${p.repo}`;
      try {
        if (p.kind === 'issues') {
          const path = p.commentId ? `${repoPath}/issues/comments/${p.commentId}` : `${repoPath}/issues/${p.number}`;
          const it = jsonBody(SOURCE, await callApi(SOURCE, ctx, path, { headers: headers(ctx) }));
          const user = (it['user'] ?? {}) as Record<string, unknown>;
          const publishedAt = isoOrUndefined(it['created_at']);
          return {
            author: asString(user['login']),
            text: `${asString(it['title'])}. ${asString(it['body'])}`,
            ...(publishedAt ? { publishedAt } : {}),
            url: c.postUrl,
          };
        }
        if (!ctx.githubToken) return null;
        const node = await discussionByNumber(p, ctx);
        return node;
      } catch (e) {
        if (e instanceof SourceError && e.kind === 'bad_response') return null;
        throw e;
      }
    },

    async fetchAuthorProfile(c: RawCandidate, ctx: ConnectorContext): Promise<AuthorProfile | null> {
      if (!/^[A-Za-z0-9-]{1,39}$/.test(c.username)) return null;
      try {
        const u = jsonBody(SOURCE, await callApi(SOURCE, ctx, `${API}/users/${c.username}`, { headers: headers(ctx) }));
        const profile: AuthorProfile = {};
        const type = accountType(u['type']);
        if (type) profile.accountType = type;
        const location = asString(u['location']).trim();
        if (location) profile.location = location.slice(0, 200);
        const site = githubWebsite(asString(u['blog']));
        if (site) profile.websiteUrl = site;
        // o campo `email` do perfil NUNCA é lido
        return profile;
      } catch (e) {
        if (e instanceof SourceError && e.kind === 'bad_response') return null;
        throw e;
      }
    },
  };
}

/** Campo `blog` do perfil -> URL https (ou undefined). Só vale o que o próprio titular declarou. */
export function githubWebsite(blog: string): string | undefined {
  const b = blog.trim();
  if (!b || /\s/.test(b)) return undefined;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(b) ? b : `https://${b}`);
    return u.protocol === 'https:' || u.protocol === 'http:' ? `https://${u.host}${u.pathname}${u.search}` : undefined;
  } catch {
    return undefined;
  }
}

async function graphql(ctx: ConnectorContext, query: string, variables: Record<string, unknown>): Promise<Record<string, unknown>> {
  const res = await callApi(SOURCE, ctx, `${API}/graphql`, {
    method: 'POST',
    headers: { ...headers(ctx), 'content-type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  const body = jsonBody(SOURCE, res);
  if (Array.isArray(body['errors']) && body['errors'].length > 0) throw new SourceError(SOURCE, 'bad_response');
  return (body['data'] ?? {}) as Record<string, unknown>;
}

const DISCUSSION_SEARCH = `query($q: String!, $n: Int!) { search(query: $q, type: DISCUSSION, first: $n) { nodes { ... on Discussion { url title body createdAt author { login __typename } } } } }`;
const DISCUSSION_ONE = `query($o: String!, $r: String!, $n: Int!) { repository(owner: $o, name: $r) { discussion(number: $n) { url title body createdAt author { login } } } }`;

async function searchDiscussions(terms: string, query: SearchQuery, ctx: ConnectorContext, perPage: number): Promise<RawCandidate[]> {
  const data = await graphql(ctx, DISCUSSION_SEARCH, { q: `${terms} created:>=${day(query.since)}`, n: Math.min(perPage, 50) });
  const nodes = asArray(((data['search'] ?? {}) as Record<string, unknown>)['nodes']);
  const out: RawCandidate[] = [];
  for (const n of nodes) {
    const author = (n['author'] ?? {}) as Record<string, unknown>;
    const login = asString(author['login']);
    const url = asString(n['url']);
    const text = `${asString(n['title'])}. ${asString(n['body'])}`;
    if (!login || !parseGithubPostUrl(url) || !text.trim()) continue;
    const publishedAt = isoOrUndefined(n['createdAt']);
    const type = asString(author['__typename']) === 'Bot' ? 'Bot' : undefined;
    out.push({
      platform: 'github',
      username: login,
      postUrl: url,
      evidenceQuote: excerpt(text),
      ...(publishedAt ? { publishedAt } : {}),
      sourceType: 'discussion',
      ...(type ? { authorProfile: { accountType: type } } : {}),
    });
  }
  return out;
}

async function discussionByNumber(p: ParsedGithubUrl, ctx: ConnectorContext): Promise<OriginalItem | null> {
  const data = await graphql(ctx, DISCUSSION_ONE, { o: p.owner, r: p.repo, n: p.number });
  const d = ((data['repository'] ?? {}) as Record<string, unknown>)['discussion'] as Record<string, unknown> | null | undefined;
  if (!d) return null;
  const publishedAt = isoOrUndefined(d['createdAt']);
  return {
    author: asString(((d['author'] ?? {}) as Record<string, unknown>)['login']),
    text: `${asString(d['title'])}. ${asString(d['body'])}`,
    ...(publishedAt ? { publishedAt } : {}),
    url: asString(d['url']),
  };
}

/**
 * Stack Exchange API 2.3 (https://api.stackexchange.com/docs).
 * search/advanced (ids, mais recentes, janela por fromdate) + /questions/{ids} com filtro withbody.
 * Respeita o campo `backoff` das respostas (não chama de novo antes do prazo) e a violação de
 * throttle (error_id 502). Usa STACKEXCHANGE_KEY quando houver (aumenta a cota diária).
 */
import { decodeEntities } from '../text.js';
import { asArray, asString, callApi, excerpt, isoFromUnix, jsonBody, plain, memoFor, searchProgressive } from './common.js';
import { SourceError, type ConnectorContext, type OriginalItem, type RawCandidate, type SearchQuery, type SourceConnector } from '../types.js';

const SOURCE = 'stackexchange';
const API = 'https://api.stackexchange.com/2.3';
export const DEFAULT_SITES: readonly string[] = ['stackoverflow'];

const SPECIAL_HOSTS: Record<string, string> = {
  'stackoverflow.com': 'stackoverflow',
  'serverfault.com': 'serverfault',
  'superuser.com': 'superuser',
  'askubuntu.com': 'askubuntu',
};

export function siteFromHost(host: string): string | null {
  const h = host.toLowerCase();
  if (SPECIAL_HOSTS[h]) return SPECIAL_HOSTS[h] ?? null;
  const m = /^([a-z0-9-]+)\.stackexchange\.com$/.exec(h);
  return m?.[1] ?? null;
}

export function createStackExchangeConnector(opts: { sites?: readonly string[]; now?: () => number } = {}): SourceConnector {
  const sites = opts.sites ?? DEFAULT_SITES;
  const clock = opts.now ?? Date.now;
  let notBefore = 0;
  const done = new Map<string, Set<string>>();

  const keyParam = (ctx: ConnectorContext): Record<string, string> => (ctx.stackExchangeKey ? { key: ctx.stackExchangeKey } : {});

  async function get(ctx: ConnectorContext, path: string, params: Record<string, string>): Promise<Record<string, unknown>> {
    const wait = notBefore - clock();
    if (wait > 0) throw new SourceError(SOURCE, 'rate_limited', wait, 'aguardando o backoff pedido pela API');
    const qs = new URLSearchParams({ ...params, ...keyParam(ctx) });
    const body = jsonBody(SOURCE, await callApi(SOURCE, ctx, `${API}${path}?${qs.toString()}`, { acceptStatuses: [400] }));
    if (typeof body['error_id'] === 'number') {
      if (body['error_id'] === 502) {
        const secs = Number(/(\d+)\s+seconds/.exec(asString(body['error_message']))?.[1] ?? 60);
        notBefore = clock() + secs * 1000;
        throw new SourceError(SOURCE, 'rate_limited', secs * 1000);
      }
      throw new SourceError(SOURCE, 'bad_response');
    }
    const backoff = body['backoff'];
    if (typeof backoff === 'number' && backoff > 0) notBefore = clock() + Math.min(backoff, 3600) * 1000;
    return body;
  }

  function toCandidate(q: Record<string, unknown>): RawCandidate | null {
    const owner = (q['owner'] ?? {}) as Record<string, unknown>;
    const name = decodeEntities(asString(owner['display_name'])).trim();
    const link = asString(q['link']);
    const text = plain(`${decodeEntities(asString(q['title']))}. ${asString(q['body'])}`);
    if (!name || !text || !siteFromLink(link)) return null;
    const publishedAt = isoFromUnix(q['creation_date']);
    return {
      platform: 'stackexchange',
      username: name,
      postUrl: link,
      evidenceQuote: excerpt(text),
      ...(publishedAt ? { publishedAt } : {}),
      sourceType: 'question',
    };
  }

  return {
    id: 'stackexchange',

    async search(query: SearchQuery, ctx: ConnectorContext): Promise<RawCandidate[]> {
      const pagesize = String(Math.min(Math.max(query.limit ?? 30, 1), 100));
      return searchProgressive(query.text, async (text) => {
        const out: RawCandidate[] = [];
        for (const site of sites) {
          const found = await get(ctx, '/search/advanced', {
            order: 'desc',
            sort: 'creation',
            q: text,
            site,
            fromdate: String(Math.floor(query.since.getTime() / 1000)),
            pagesize,
          });
          const ids = asArray(found['items'])
            .map((i) => i['question_id'])
            .filter((i): i is number => typeof i === 'number' && Number.isInteger(i) && i > 0)
            .slice(0, 100);
          if (ids.length === 0) continue;
          const full = await get(ctx, `/questions/${ids.join(';')}`, { order: 'desc', sort: 'creation', site, filter: 'withbody', pagesize });
          for (const q of asArray(full['items'])) {
            const c = toCandidate(q);
            if (c) out.push(c);
          }
        }
        return out;
      }, memoFor(done, query.since));
    },

    async fetchOriginal(c: RawCandidate, ctx: ConnectorContext): Promise<OriginalItem | null> {
      const parsed = siteFromLink(c.postUrl);
      if (!parsed) return null;
      const res = await get(ctx, `/questions/${parsed.id}`, { site: parsed.site, filter: 'withbody' });
      const q = asArray(res['items'])[0];
      if (!q) return null;
      const owner = (q['owner'] ?? {}) as Record<string, unknown>;
      const publishedAt = isoFromUnix(q['creation_date']);
      return {
        author: decodeEntities(asString(owner['display_name'])).trim(),
        text: plain(`${decodeEntities(asString(q['title']))}. ${asString(q['body'])}`),
        ...(publishedAt ? { publishedAt } : {}),
        url: c.postUrl,
      };
    },
  };
}

function siteFromLink(link: string): { site: string; id: string } | null {
  let u: URL;
  try {
    u = new URL(link);
  } catch {
    return null;
  }
  const site = siteFromHost(u.hostname);
  const id = /^\/(?:q|questions)\/(\d{1,12})(?:\/|$)/.exec(u.pathname)?.[1];
  return site && id ? { site, id } : null;
}

/**
 * Hacker News via API de busca Algolia (https://hn.algolia.com/api). Sem chave.
 * search_by_date (mais recentes) com tags (story,comment) e numericFilters por created_at_i.
 * Item original: /api/v1/items/{id}. Detalhes e limites em docs/FONTES.md.
 */
import { asArray, asString, callApi, excerpt, isoFromUnix, jsonBody, plain, memoFor, searchProgressive } from './common.js';
import type { ConnectorContext, OriginalItem, RawCandidate, SearchQuery, SourceConnector } from '../types.js';
import { SourceError } from '../types.js';

const SOURCE = 'hackernews';
const BASE = 'https://hn.algolia.com/api/v1';

export function hnItemUrl(id: string): string {
  return `https://news.ycombinator.com/item?id=${id}`;
}

export function createHackerNewsConnector(): SourceConnector {
  const done = new Map<string, Set<string>>();
  return {
    id: 'hackernews',

    async search(query: SearchQuery, ctx: ConnectorContext): Promise<RawCandidate[]> {
      const since = Math.floor(query.since.getTime() / 1000);
      return searchProgressive(query.text, async (text) => {
        const params = new URLSearchParams({
          query: text,
          tags: '(story,comment)',
          numericFilters: `created_at_i>${since}`,
          hitsPerPage: String(Math.min(Math.max(query.limit ?? 30, 1), 100)),
        });
        const body = jsonBody(SOURCE, await callApi(SOURCE, ctx, `${BASE}/search_by_date?${params.toString()}`));
        const out: RawCandidate[] = [];
        for (const h of asArray(body['hits'])) {
          const id = asString(h['objectID']);
          const author = asString(h['author']);
          if (!/^\d{1,12}$/.test(id) || !author) continue;
          const isComment = asString(h['comment_text']) !== '';
          const t = plain(isComment ? asString(h['comment_text']) : `${asString(h['title'])} ${asString(h['story_text'])}`);
          if (!t) continue;
          const publishedAt = isoFromUnix(h['created_at_i']);
          out.push({
            platform: 'hackernews',
            username: author,
            postUrl: hnItemUrl(id),
            evidenceQuote: excerpt(t),
            ...(publishedAt ? { publishedAt } : {}),
            sourceType: isComment ? 'comment' : 'story',
          });
        }
        return out;
      }, memoFor(done, query.since));
    },

    async fetchOriginal(c: RawCandidate, ctx: ConnectorContext): Promise<OriginalItem | null> {
      let u: URL;
      try {
        u = new URL(c.postUrl);
      } catch {
        return null;
      }
      const id = u.searchParams.get('id') ?? '';
      if (u.hostname !== 'news.ycombinator.com' || u.pathname !== '/item' || !/^\d{1,12}$/.test(id)) return null;
      let res;
      try {
        res = await callApi(SOURCE, ctx, `${BASE}/items/${id}`);
      } catch (e) {
        if (e instanceof SourceError && e.kind === 'bad_response') return null; // 404 = item inexistente
        throw e;
      }
      const it = jsonBody(SOURCE, res);
      const publishedAt = isoFromUnix(it['created_at_i']);
      return {
        author: asString(it['author']),
        text: plain(`${asString(it['title'])} ${asString(it['text'])}`),
        ...(publishedAt ? { publishedAt } : {}),
        url: hnItemUrl(id),
      };
    },
  };
}

/**
 * Conector web: a ferramenta oficial web_search do Claude devolve apenas CANDIDATOS.
 * Nada daqui vale sem verify.ts (a página é obtida pelo safe-fetch kind page, com robots, e o
 * autor e o trecho são conferidos no HTML). Redes sociais fechadas ficam fora já na origem
 * (blocked_domains da ferramenta) e novamente aqui.
 */
import { LlmError, type LlmClient } from '../llm.js';
import { hostOf } from '../text.js';
import { SourceError, type RawCandidate, type SearchQuery, type SourceConnector } from '../types.js';

const SOURCE = 'web';
const CLOSED_NETWORKS = ['linkedin.com', 'instagram.com', 'facebook.com', 'x.com', 'twitter.com', 'reddit.com', 'tiktok.com'];

export function createWebConnector(llm: Pick<LlmClient, 'searchWeb'>, opts: { maxUsesPerQuery?: number } = {}): SourceConnector {
  return {
    id: 'web',
    async search(query: SearchQuery): Promise<RawCandidate[]> {
      let found;
      try {
        found = await llm.searchWeb({ query: `${query.text} (publicado desde ${query.since.toISOString().slice(0, 10)})`, maxUses: opts.maxUsesPerQuery ?? 3 });
      } catch (e) {
        if (e instanceof LlmError) {
          if (e.code === 'web_search_erro') {
            throw new SourceError(SOURCE, /too_many_requests|max_uses/.test(e.message) ? 'rate_limited' : 'unavailable', 60_000);
          }
          if (e.code === 'saida_invalida') throw new SourceError(SOURCE, 'bad_response');
          if (e.code === 'limite_buscas_web') throw new SourceError(SOURCE, 'unsupported', 0, 'limite de buscas na web atingido');
        }
        throw new SourceError(SOURCE, 'unavailable', 30_000);
      }
      const out: RawCandidate[] = [];
      for (const c of found) {
        const host = hostOf(c.postUrl);
        if (!host || CLOSED_NETWORKS.some((n) => host === n || host.endsWith(`.${n}`))) continue;
        const published = c.publishedAt ? new Date(c.publishedAt) : null;
        if (published && !Number.isNaN(published.getTime()) && published < query.since) continue;
        out.push({
          platform: 'web',
          username: c.username,
          postUrl: c.postUrl,
          evidenceQuote: c.evidenceQuote,
          ...(published && !Number.isNaN(published.getTime()) ? { publishedAt: published.toISOString() } : {}),
          sourceType: 'page',
        });
      }
      return out;
    },
  };
}

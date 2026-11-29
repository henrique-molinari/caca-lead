/**
 * Provedores SINTÉTICOS do modo demonstração (`npm run demo`): LLM, fontes e HTTP falsos, com
 * dados 100% fictícios (domínios example.*, usuários inventados). Este módulo só é importado por
 * `demo.ts` e pelos testes; o servidor de produção (`main.ts`) nunca o carrega.
 *
 * Cenários, escolhidos pela URL informada na busca:
 * - qualquer URL: cenário "cheia" (mais de 20 leads verificados);
 * - URL contendo `/pouco` (ex.: https://exemplo.invalid/pouco): cenário "incompleta" (menos de 20).
 */
import type { SafeResponse } from '../net/safe-fetch.js';
import { SafeFetchError } from '../net/safe-fetch.js';
import type { AssessItem, LlmClient, LlmUsage, ProductProfile, ProposedQuery, SignalAssessment, WebCandidate } from '../engine/llm.js';
import type { EngineProviders } from '../engine/orchestrator.js';
import type { AuthorProfile, HttpClient, OriginalItem, RawCandidate, SourceConnector } from '../engine/types.js';

export type DemoScenario = 'cheia' | 'pouco';

export const DEMO_PROFILE: ProductProfile = {
  summary: { value: 'Ferramenta fictícia que automatiza relatórios financeiros mensais para equipes pequenas.', inferred: false },
  icpPrincipal: { descricao: 'Equipes pequenas que montam relatórios à mão', dores: ['relatórios manuais toda semana', 'planilhas desatualizadas'], inferred: true },
  icpAdjacente: { descricao: 'Freelancers e consultores', dores: ['cobrança e prestação de contas'], inferred: true },
  sinaisPositivos: { values: ['pede ferramenta de relatórios', 'reclama de processo manual'], inferred: true },
  desqualificadores: { values: ['quer apenas um tutorial gratuito'], inferred: true },
};

interface DemoItem {
  platform: RawCandidate['platform'];
  username: string;
  /** Texto original (para web: HTML da página). */
  text: string;
  publishedAt: string;
  sourceType: RawCandidate['sourceType'];
  profile?: AuthorProfile;
  /** Trecho alegado diferente do real (evidência falsa a ser descartada). */
  falseQuote?: string;
}

const TEMPLATES = [
  'Estamos perdendo horas exportando os relatórios financeiros à mão toda sexta-feira; alguém conhece uma ferramenta para automatizar isso?',
  'Nosso processo de conciliação mensal é uma planilha enorme e manual, e todo mês algo quebra. Procuro uma alternativa.',
  'Cansei de copiar números de três sistemas para montar o relatório do diretor. Existe algo que faça isso sozinho?',
  'Precisamos automatizar os relatórios da equipe, hoje é tudo gambiarra com macros que ninguém mais entende.',
  'Trocamos de ferramenta de relatórios no mês passado e a nova também não resolve o fechamento mensal. Recomendações?',
];

function textFor(i: number, tag: string): string {
  return `${TEMPLATES[i % TEMPLATES.length]} (caso fictício ${tag}-${i + 1})`;
}

function pageHtml(author: string, body: string, date: string): string {
  return `<html><head><title>Fórum fictício</title></head><body><main><article><time datetime="${date}">${date}</time><span class="author">${author}</span><p>${body}</p></article></main></body></html>`;
}

export function worldFor(scenario: DemoScenario): DemoItem[] {
  const items: DemoItem[] = [];
  const count = scenario === 'cheia' ? { hn: 12, gh: 10, se: 6, web: 4 } : { hn: 3, gh: 3, se: 1, web: 0 };
  for (let i = 0; i < count.hn; i++) {
    items.push({ platform: 'hackernews', username: `ana_demo_${i + 1}`, text: textFor(i, 'hn'), publishedAt: '2026-10-20T12:00:00Z', sourceType: 'comment' });
  }
  for (let i = 0; i < count.gh; i++) {
    items.push({
      platform: 'github',
      username: `dev-ficticio-${i + 1}`,
      text: `Issue: ${textFor(i, 'gh')}`,
      publishedAt: '2026-10-25T09:30:00Z',
      sourceType: 'issue',
      profile: i < 4 ? { websiteUrl: `https://estudio-${i + 1}.example.com/`, location: 'Porto Alegre, Brasil', accountType: 'User' } : { accountType: 'User' },
    });
  }
  for (let i = 0; i < count.se; i++) {
    items.push({ platform: 'stackexchange', username: `Bia Demo ${i + 1}`, text: textFor(i, 'se'), publishedAt: '2026-09-30T18:00:00Z', sourceType: 'question' });
  }
  for (let i = 0; i < count.web; i++) {
    items.push({ platform: 'web', username: `carla_web_${i + 1}`, text: textFor(i, 'web'), publishedAt: '2026-10-05T10:00:00Z', sourceType: 'page' });
  }
  // casos que devem ser descartados (aparecem nas estatísticas, nunca como lead)
  items.push({ platform: 'github', username: 'dependabot[bot]', text: 'Bump dependências do projeto fictício para a versão mais recente disponível hoje.', publishedAt: '2026-10-25T09:30:00Z', sourceType: 'issue', profile: { accountType: 'Bot' } });
  items.push({ platform: 'hackernews', username: 'invent_ada', text: 'Comentário real sobre outro assunto, sem relação com relatórios nem com planilhas.', publishedAt: '2026-10-20T12:00:00Z', sourceType: 'comment', falseQuote: 'Preciso urgentemente automatizar os relatórios financeiros da empresa' });
  return items;
}

const urlOf = (it: DemoItem, i: number): string => {
  switch (it.platform) {
    case 'hackernews':
      return `https://news.ycombinator.com/item?id=${9_000_000 + i}`;
    case 'github':
      return `https://github.com/org-demo/repo-${i}/issues/${i + 1}`;
    case 'stackexchange':
      return `https://stackoverflow.com/questions/${7_000_000 + i}/demo`;
    default:
      return `https://forum.example.org/t/${i}`;
  }
};

class DemoLlm implements LlmClient {
  scenario: DemoScenario = 'cheia';
  #calls = 0;
  #tokens = 0;
  buildProfile(input: { sourceUrl: string }): Promise<ProductProfile> {
    this.scenario = input.sourceUrl.includes('/pouco') ? 'pouco' : 'cheia';
    this.#spend();
    return Promise.resolve(DEMO_PROFILE);
  }
  proposeQueries(input: { count: number; angles?: readonly string[]; focus?: string }): Promise<ProposedQuery[]> {
    this.#spend();
    const angle = (input.angles?.[0] ?? 'dor') as ProposedQuery['angle'];
    return Promise.resolve(
      Array.from({ length: input.count }, (_, i) => ({ text: `${angle} ${input.focus ?? 'principal'} ${this.#calls}-${i}`, angle, language: i % 2 === 0 ? ('pt' as const) : ('en' as const) })),
    );
  }
  extractSignals(input: { items: readonly AssessItem[] }): Promise<SignalAssessment[]> {
    this.#spend();
    return Promise.resolve(
      input.items.map((item) => ({
        id: item.id,
        rubric: { dor: 5, aderencia: 4, momento: 5, alcance: 3, evidencia: 5 },
        signals: [{ kind: 'dor' as const, quote: item.text.slice(0, 40) }],
        flags: { minor_suspected: false, sensitive_topic: false },
      })),
    );
  }
  searchWeb(): Promise<WebCandidate[]> {
    this.#spend();
    return Promise.resolve([]);
  }
  usage(): LlmUsage {
    return { calls: this.#calls, inputTokens: this.#tokens, outputTokens: 0, webSearches: 0 };
  }
  #spend(): void {
    this.#calls++;
    this.#tokens += 400;
  }
}

class DemoConnector implements SourceConnector {
  #q: { it: DemoItem; url: string }[] | null = null;
  readonly #all = new Map<string, DemoItem>();
  constructor(
    readonly id: RawCandidate['platform'],
    private readonly llm: DemoLlm,
  ) {}
  #load(): { it: DemoItem; url: string }[] {
    if (!this.#q) {
      const world = worldFor(this.llm.scenario);
      this.#q = world.map((it, i) => ({ it, url: urlOf(it, i) })).filter((x) => x.it.platform === this.id);
      for (const x of this.#q) this.#all.set(x.url, x.it);
    }
    return this.#q;
  }
  search(): Promise<RawCandidate[]> {
    const batch = this.#load().splice(0, 6);
    return Promise.resolve(
      batch.map(({ it, url }) => ({
        platform: it.platform,
        username: it.username,
        postUrl: url,
        evidenceQuote: it.falseQuote ?? it.text.slice(0, 80),
        publishedAt: it.publishedAt,
        sourceType: it.sourceType,
        ...(it.profile?.accountType ? { authorProfile: { accountType: it.profile.accountType } } : {}),
      })),
    );
  }
  fetchOriginal(c: RawCandidate): Promise<OriginalItem | null> {
    this.#load();
    const it = this.#all.get(c.postUrl);
    return Promise.resolve(it ? { author: it.username, text: it.text, publishedAt: it.publishedAt, url: c.postUrl } : null);
  }
  fetchAuthorProfile(c: RawCandidate): Promise<AuthorProfile | null> {
    this.#load();
    return Promise.resolve(this.#all.get(c.postUrl)?.profile ?? null);
  }
}

function response(url: string, status: number, body: string, type = 'text/html'): SafeResponse {
  const buf = Buffer.from(body, 'utf8');
  return { status, url, headers: { 'content-type': type }, body: buf, text: () => buf.toString('utf8'), json: () => JSON.parse(buf.toString('utf8')) as unknown };
}

const PRODUCT_HTML = `<html><body><h1>Relatórios Fáceis (fictício)</h1><p>${'Ferramenta fictícia que automatiza relatórios financeiros mensais para equipes pequenas, com conciliação e painéis. '.repeat(4)}</p></body></html>`;

/** Página sintética de um estúdio fictício, com dados de contato em JSON-LD (schema.org). */
function studioPage(n: number): string {
  const data = {
    '@type': 'LocalBusiness',
    name: `Estúdio Fictício ${n}`,
    email: `contato@estudio-${n}.example.com`,
    telephone: `+55 51 4000-000${n}`,
    address: { '@type': 'PostalAddress', streetAddress: `Rua Fictícia, ${n}00`, addressLocality: 'Porto Alegre', addressRegion: 'RS' },
  };
  return ['<html><head>', '<script type="application/ld+json">', JSON.stringify(data), '</script>', '</head><body><h1>Estúdio ', String(n), '</h1></body></html>'].join('');
}

class DemoHttp implements HttpClient {
  constructor(private readonly llm: DemoLlm) {}
  fetch(input: string | URL): Promise<SafeResponse> {
    const url = String(input);
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      return Promise.reject(new SafeFetchError('invalid_url'));
    }
    // páginas de produto: qualquer site informado na demonstração
    {
      const m = /^https:\/\/estudio-(\d+)\.example\.com\//.exec(url);
      if (m) {
        return Promise.resolve(response(url, 200, studioPage(Number(m[1]))));
      }
      if (!u.hostname.startsWith('estudio-') && u.hostname !== 'forum.example.org') return Promise.resolve(response(url, 200, PRODUCT_HTML));
    }
    if (u.hostname === 'forum.example.org') {
      const idx = Number(/^\/t\/(\d+)$/.exec(u.pathname)?.[1] ?? -1);
      const it = worldFor(this.llm.scenario)[idx];
      if (it && it.platform === 'web') return Promise.resolve(response(url, 200, pageHtml(it.username, it.text, it.publishedAt.slice(0, 10))));
    }
    return Promise.resolve(response(url, 404, 'não encontrado'));
  }
}

/** Provedores sintéticos: cada busca recebe um LLM novo e conectores novos, ligados ao mesmo cenário. */
export function createDemoProviders(): EngineProviders {
  let current: DemoLlm | null = null;
  const http: HttpClient = {
    fetch: (input) => {
      const llm = current ?? new DemoLlm();
      return new DemoHttp(llm).fetch(input);
    },
  };
  return {
    http,
    createLlm: () => {
      current = new DemoLlm();
      return current;
    },
    createConnectors: (llm) => {
      const d = llm as DemoLlm;
      return [new DemoConnector('web', d), new DemoConnector('github', d), new DemoConnector('hackernews', d), new DemoConnector('stackexchange', d)];
    },
  };
}

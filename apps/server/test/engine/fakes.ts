import {
  LlmError,
  type AssessItem,
  type LlmClient,
  type LlmUsage,
  type ProductProfile,
  type ProposedQuery,
  type SignalAssessment,
  type WebCandidate,
} from '../../src/engine/llm.js';
import type { EngineProviders } from '../../src/engine/orchestrator.js';
import type { AuthorProfile, OriginalItem, RawCandidate, SourceConnector } from '../../src/engine/types.js';
import { FakeHttp } from './helpers.js';

export const PROFILE: ProductProfile = {
  summary: { value: 'Ferramenta fictícia de relatórios', inferred: false },
  icpPrincipal: { descricao: 'Equipes pequenas', dores: ['relatórios manuais'], inferred: true },
  icpAdjacente: { descricao: 'Freelancers', dores: ['planilhas'], inferred: true },
  sinaisPositivos: { values: ['pede ferramenta'], inferred: true },
  desqualificadores: { values: [], inferred: true },
};

export interface FakeLlmOptions {
  maxCalls?: number;
  maxTokens?: number;
  /** Decide a avaliação de cada item (padrão: nota máxima, sinal = início do texto, flags falsas). */
  assess?: (item: AssessItem) => Partial<SignalAssessment> | null;
  tokensPerCall?: number;
  failProfile?: boolean;
}

export class FakeLlm implements LlmClient {
  calls = 0;
  tokens = 0;
  webSearches = 0;
  queryCounter = 0;
  readonly queryLog: string[] = [];
  constructor(readonly o: FakeLlmOptions = {}) {}

  #tick(): void {
    if (this.calls >= (this.o.maxCalls ?? Infinity)) throw new LlmError('limite_chamadas');
    if (this.tokens >= (this.o.maxTokens ?? Infinity)) throw new LlmError('limite_tokens');
    this.calls++;
    this.tokens += this.o.tokensPerCall ?? 100;
  }

  buildProfile(): Promise<ProductProfile> {
    this.#tick();
    if (this.o.failProfile) return Promise.reject(new LlmError('falha_chamada'));
    return Promise.resolve(PROFILE);
  }

  proposeQueries(input: { count: number; angles?: readonly string[] }): Promise<ProposedQuery[]> {
    this.#tick();
    const out: ProposedQuery[] = [];
    for (let i = 0; i < input.count; i++) {
      this.queryCounter++;
      const q = `consulta ${this.queryCounter}`;
      this.queryLog.push(q);
      out.push({ text: q, angle: (input.angles?.[0] ?? 'dor') as ProposedQuery['angle'], language: i % 2 === 0 ? 'pt' : 'en' });
    }
    return Promise.resolve(out);
  }

  extractSignals(input: { items: readonly AssessItem[] }): Promise<SignalAssessment[]> {
    this.#tick();
    return Promise.resolve(
      input.items.map((item) => {
        const base: SignalAssessment = {
          id: item.id,
          rubric: { dor: 5, aderencia: 5, momento: 5, alcance: 5, evidencia: 5 },
          signals: [{ kind: 'dor', quote: item.text.slice(0, 40) }],
          flags: { minor_suspected: false, sensitive_topic: false },
        };
        return { ...base, ...(this.o.assess?.(item) ?? {}) };
      }),
    );
  }

  searchWeb(): Promise<WebCandidate[]> {
    this.#tick();
    return Promise.resolve([]);
  }

  usage(): LlmUsage {
    return { calls: this.calls, inputTokens: this.tokens, outputTokens: 0, webSearches: this.webSearches };
  }
}

export interface WorldItem {
  username: string;
  /** Texto original da fonte (o trecho de evidência é o início). */
  text: string;
  /** Texto que o candidato alega como evidência (padrão: início do texto real). */
  claimedQuote?: string;
  publishedAt?: string;
  accountType?: AuthorProfile['accountType'];
  profile?: AuthorProfile;
}

/** Conector sintético: cada search devolve os próximos `perCall` itens; fetchOriginal devolve o texto real. */
export class FakeConnector implements SourceConnector {
  searches = 0;
  readonly #byUrl = new Map<string, WorldItem>();
  readonly #queue: WorldItem[];
  failures: (() => Error | null)[] = [];
  constructor(
    readonly id: RawCandidate['platform'],
    items: WorldItem[],
    readonly perCall = 5,
    readonly sourceType: RawCandidate['sourceType'] = 'comment',
  ) {
    this.#queue = [...items];
    items.forEach((it, i) => this.#byUrl.set(this.url(it, i), it));
    this.#index = new Map(items.map((it, i) => [it, i]));
  }
  readonly #index: Map<WorldItem, number>;
  url(it: WorldItem, i = this.#index.get(it) ?? 0): string {
    return `https://${this.id}.example.com/p/${i}-${it.username}`;
  }

  search(): Promise<RawCandidate[]> {
    this.searches++;
    const f = this.failures.shift();
    const err = f?.();
    if (err) return Promise.reject(err);
    const batch = this.#queue.splice(0, this.perCall);
    return Promise.resolve(
      batch.map((it) => ({
        platform: this.id,
        username: it.username,
        postUrl: this.url(it),
        evidenceQuote: it.claimedQuote ?? it.text.slice(0, 60),
        ...(it.publishedAt ? { publishedAt: it.publishedAt } : {}),
        sourceType: this.sourceType,
        ...(it.accountType ? { authorProfile: { accountType: it.accountType } } : {}),
      })),
    );
  }

  fetchOriginal(c: RawCandidate): Promise<OriginalItem | null> {
    const it = this.#byUrl.get(c.postUrl);
    if (!it) return Promise.resolve(null);
    return Promise.resolve({ author: it.username, text: it.text, ...(it.publishedAt ? { publishedAt: it.publishedAt } : {}), url: c.postUrl });
  }

  fetchAuthorProfile(c: RawCandidate): Promise<AuthorProfile | null> {
    const it = this.#byUrl.get(c.postUrl);
    return Promise.resolve(it?.profile ?? null);
  }
}

export const NOW = new Date('2026-11-29T12:00:00Z').getTime();

/** n itens distintos, texto único, data recente. */
export function makeItems(prefix: string, n: number, extra: Partial<WorldItem> = {}): WorldItem[] {
  return Array.from({ length: n }, (_, i) => ({
    username: `${prefix}_${i}`,
    text: `Preciso automatizar os relatórios mensais da equipe número ${prefix}-${i}, hoje é tudo manual e demorado.`,
    publishedAt: '2026-10-15T10:00:00Z',
    ...extra,
  }));
}

export function providersFor(llm: FakeLlm, connectors: SourceConnector[], http: FakeHttp = new FakeHttp()): EngineProviders {
  return { http, createLlm: () => llm, createConnectors: () => connectors };
}

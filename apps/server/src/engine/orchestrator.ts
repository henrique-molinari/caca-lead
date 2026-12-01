/**
 * Orquestrador: uma busca por vez, em tarefa assíncrona.
 *
 * Fluxo: entender produto -> perfil -> rodadas de 5 ângulos em paralelo (limite SEARCH_CONCURRENCY),
 * consultas PT/EN geradas pelo LLM -> conectores -> verificação em código -> exclusões/supressão/
 * menores -> pontuação -> contatos (só código) -> dedupe -> persistência.
 *
 * Segurança: nenhuma decisão depende do LLM sozinho. O modelo propõe consultas e notas; autor e
 * trecho são confirmados em código (verify), exclusões e flags são aplicadas em código, e
 * contatos nunca vêm do modelo. `confirmedOrgDomain` NUNCA é preenchido aqui: nenhuma etapa deste
 * fluxo confirma domínio por código, e o valor não pode vir do LLM nem de link de post.
 * Logs: só códigos e contagens (nenhum nome, URL de post, trecho ou contato).
 */
import { randomUUID } from 'node:crypto';
import { DATE_UNAVAILABLE, LeadSchema, type Lead, type Search, type SearchEvent, type SearchLimits, type SearchProgress } from '@caca-lead/shared';
import { HttpError } from '../errors.js';
import { SearchRepo, emptyStats, type SearchStats } from '../searches-repo.js';
import { extractContacts } from './contacts.js';
import { hasNeedCue } from './cues.js';
import { dedupe } from './dedupe.js';
import { anySuppressed, candidateKeys, type SuppressionList } from '../suppression.js';
import { isBot, isProductOwner, screenCandidate } from './exclusions.js';
import { LlmError, type Angle, type LlmClient, type ProductProfile, type QueryFocus } from './llm.js';
import { ProductError, understandProduct } from './product.js';
import { evaluateLead } from './scoring.js';
import { hostOf } from './text.js';
import {
  SourceError,
  type AuthorProfile,
  type ConnectorContext,
  type DiscardReason,
  type HttpClient,
  type OwnerIdentity,
  type RawCandidate,
  type SourceConnector,
} from './types.js';
import { verifyCandidate, type VerifiedCandidate } from './verify.js';

export interface EngineProviders {
  http: HttpClient;
  createLlm(limits: { maxCalls: number; maxTokens: number; maxWebSearches: number; signal: AbortSignal }): LlmClient;
  createConnectors(llm: LlmClient): SourceConnector[];
  githubToken?: string | undefined;
  stackExchangeKey?: string | undefined;
  /** Avisos informativos do provedor (ex.: fonte web desativada no modo Ollama), emitidos uma vez por busca. */
  notices?: readonly { code: string; message: string }[];
  /** Filtro barato em código antes do modelo (modo Ollama): sem indício de pedido/dor, o candidato é descartado sem gastar chamada. */
  prefilter?: boolean;
}

export interface OrchestratorOptions {
  providers: EngineProviders;
  repo: SearchRepo;
  suppression: SuppressionList;
  limits: SearchLimits;
  minLeadsTarget: number;
  concurrency: number;
  now?: () => number;
  /** Espera abortável (injetável em teste). */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  /** Teto da espera indicada por uma fonte (Retry-After/backoff). */
  maxSourceWaitMs?: number;
  maxRounds?: number;
  /** Registro de eventos sem dado pessoal (códigos e contagens). */
  log?: (message: string, fields?: Record<string, number | string>) => void;
}

const ANGLES: readonly Angle[] = ['demanda', 'dor', 'gambiarra', 'troca', 'momento'];
const QUERIES_PER_ANGLE = 4;
const BATCH_SIZE = 8;
const TEXT_FOR_LLM = 3000;
const MAX_WARNINGS = 40;
const MIN_ROUNDS_BEFORE_EXHAUSTION = 6;

interface RoundPlan {
  focus: QueryFocus;
  months: number;
}

/** Rodadas sucessivas: principal/12m, sinônimos/12m, adjacente/12m, depois as mesmas com 24m (momento reduzido pela pontuação). */
export function planRound(round: number): RoundPlan {
  const focuses: QueryFocus[] = ['principal', 'sinonimos', 'adjacente'];
  const idx = round - 1;
  return { focus: focuses[idx % 3] ?? 'sinonimos', months: idx < 3 ? 12 : 24 };
}

/** Código curto e estável da mensagem (o mesmo aviso repetido não vira aviso novo). */
function shortHash(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

class Limiter {
  #active = 0;
  readonly #queue: (() => void)[] = [];
  constructor(readonly max: number) {}
  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.#active >= this.max) await new Promise<void>((r) => this.#queue.push(r));
    this.#active++;
    try {
      return await fn();
    } finally {
      this.#active--;
      this.#queue.shift()?.();
    }
  }
}

const defaultSleep = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const t = setTimeout(done, ms);
    function done(): void {
      clearTimeout(t);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done, { once: true });
  });

interface SourceState {
  blockedUntil: number;
  failures: number;
  disabled: boolean;
}

type StopReason = 'limite_leads' | 'limite_buscas_web' | 'limite_chamadas' | 'limite_tokens' | 'limite_tempo' | 'esgotado' | 'sem_fontes';

interface Run {
  id: string;
  url: string;
  controller: AbortController;
  canceled: boolean;
  listeners: Set<(e: SearchEvent) => void>;
  lastProgress: SearchProgress | null;
  done: Promise<void>;
}

const REASON_TEXT: Record<StopReason, string> = {
  limite_leads: 'o limite de leads por busca foi atingido',
  limite_buscas_web: 'o limite de buscas na web foi atingido',
  limite_chamadas: 'o limite de chamadas ao modelo foi atingido',
  limite_tokens: 'o limite de tokens foi atingido',
  limite_tempo: 'o limite de tempo da busca foi atingido',
  esgotado: 'as fontes se esgotaram: duas rodadas seguidas sem nenhum lead novo',
  sem_fontes: 'todas as fontes ficaram indisponíveis durante a busca',
};

export class SearchOrchestrator {
  readonly #o: OrchestratorOptions;
  readonly #runs = new Map<string, Run>();
  readonly #now: () => number;

  constructor(options: OrchestratorOptions) {
    this.#o = options;
    this.#now = options.now ?? Date.now;
  }

  /** Há busca em andamento? */
  active(): string | null {
    for (const r of this.#runs.values()) if (!this.#finished.has(r.id)) return r.id;
    return null;
  }
  readonly #finished = new Set<string>();

  start(url: string): Search {
    if (this.active() !== null) throw new HttpError(409, 'conflict', 'Já existe uma busca em andamento. Aguarde ou cancele a busca atual.');
    const id = randomUUID();
    this.#o.repo.create(id, url);
    const run: Run = { id, url, controller: new AbortController(), canceled: false, listeners: new Set(), lastProgress: null, done: Promise.resolve() };
    this.#runs.set(id, run);
    run.done = this.#execute(run)
      .catch(() => {
        this.#o.log?.('erro interno na busca');
      })
      .finally(() => {
        this.#finished.add(id);
      });
    return this.#o.repo.get(id) as Search;
  }

  /** Aguarda o fim da busca (testes e desligamento). */
  async whenDone(id: string): Promise<void> {
    await this.#runs.get(id)?.done;
  }

  /** Cancela: o estado `canceled` é gravado na hora; a tarefa encerra em seguida. */
  cancel(id: string): Search | null {
    const search = this.#o.repo.get(id);
    if (!search) return null;
    const run = this.#runs.get(id);
    if (run && !this.#finished.has(id) && search.status === 'running') {
      run.canceled = true;
      this.#o.repo.update(id, { status: 'canceled', reason: 'Busca cancelada pelo usuário.', finished: true });
      run.controller.abort();
    }
    return this.#o.repo.get(id);
  }

  /** Cancela se estiver rodando e espera encerrar (usado antes de apagar). */
  async cancelAndWait(id: string): Promise<void> {
    this.cancel(id);
    await this.whenDone(id);
  }

  subscribe(id: string, listener: (e: SearchEvent) => void): { unsubscribe: () => void; snapshot: SearchProgress | null; finished: boolean } {
    const run = this.#runs.get(id);
    if (!run || this.#finished.has(id)) return { unsubscribe: () => undefined, snapshot: run?.lastProgress ?? null, finished: true };
    run.listeners.add(listener);
    return { unsubscribe: () => run.listeners.delete(listener), snapshot: run.lastProgress, finished: false };
  }

  async shutdown(): Promise<void> {
    for (const r of this.#runs.values()) r.controller.abort();
    await Promise.all([...this.#runs.values()].map((r) => r.done));
  }

  // ------------------------------------------------------------------

  async #execute(run: Run): Promise<void> {
    const o = this.#o;
    const { repo, limits } = o;
    const startedAt = this.#now();
    const deadline = startedAt + limits.maxMinutes * 60_000;
    const signal = run.controller.signal;
    const stats: SearchStats = emptyStats();
    const sleep = o.sleep ?? defaultSleep;
    const capWait = o.maxSourceWaitMs ?? 30_000;
    const llm = o.providers.createLlm({ maxCalls: limits.maxLlmCalls, maxTokens: limits.maxTokens, maxWebSearches: limits.maxWebSearches, signal });
    // prazo: ao fim dos minutos, aborta a busca (chamadas em voo incluídas)
    const deadlineTimer = setTimeout(() => {
      if (!stop) stop = 'limite_tempo';
      run.controller.abort();
    }, Math.max(0, deadline - this.#now()));
    deadlineTimer.unref();
    const connectors = o.providers.createConnectors(llm);
    const sourceState = new Map<string, SourceState>(connectors.map((c) => [c.id, { blockedUntil: 0, failures: 0, disabled: false }]));
    const connectorById = new Map(connectors.map((c) => [c.id, c]));
    const limiter = new Limiter(Math.max(1, o.concurrency));
    const kept: KeptEntry[] = [];
    const seen = new Set<string>();
    const usedQueries = new Set<string>();
    let warnings = 0;
    const warned = new Set<string>();
    let stop: StopReason | null = null;
    let lastPersist = 0;
    let phase = 'produto';
    let round = 0;
    let profile: ProductProfile | null = null;
    let owner: OwnerIdentity = { logins: [], domains: [] };

    /** Operação que não pode travar o cancelamento: se a busca for abortada, devolve `null` na hora. */
    const aborted = new Promise<null>((resolve) => {
      if (signal.aborted) resolve(null);
      else signal.addEventListener('abort', () => resolve(null), { once: true });
    });
    const raced = <T>(p: Promise<T>): Promise<T | null> => Promise.race([p, aborted]);

    const emit = (e: SearchEvent): void => {
      for (const l of [...run.listeners]) {
        try {
          l(e);
        } catch {
          run.listeners.delete(l);
        }
      }
    };
    const discard = (reason: DiscardReason): void => {
      stats.discards[reason] = (stats.discards[reason] ?? 0) + 1;
    };
    const warn = (code: string, message: string): void => {
      if (warned.has(code) || warnings >= MAX_WARNINGS) return;
      warned.add(code);
      warnings++;
      emit({ type: 'warning', data: { code, message } });
    };
    const progress = (force = false): void => {
      const u = llm.usage();
      const target = Math.max(1, o.minLeadsTarget);
      const percent = Math.min(99, Math.round(Math.min(1, kept.length / target) * 70 + (round / (o.maxRounds ?? 12)) * 29));
      const p: SearchProgress = {
        phase,
        percent,
        leadCount: kept.length,
        webSearches: u.webSearches,
        llmCalls: u.calls,
        tokens: u.inputTokens + u.outputTokens,
        elapsedSeconds: Math.max(0, (this.#now() - startedAt) / 1000),
        candidates: stats.candidates,
        verified: stats.verified,
        sources: { ...stats.sources },
      };
      run.lastProgress = p;
      emit({ type: 'progress', data: p });
      const t = this.#now();
      if (force || t - lastPersist >= 500) {
        lastPersist = t;
        if (!run.canceled) repo.update(run.id, { progress: p, stats });
      }
    };
    const timeUp = (): boolean => this.#now() >= deadline;
    const shouldStop = (): boolean => {
      if (signal.aborted) return true;
      if (stop) return true;
      if (kept.length >= limits.maxLeads) stop = 'limite_leads';
      else if (timeUp()) stop = 'limite_tempo';
      return stop !== null;
    };
    const absorbLlmError = (e: unknown): boolean => {
      if (e instanceof LlmError) {
        if (e.code === 'limite_chamadas') stop = 'limite_chamadas';
        else if (e.code === 'limite_tokens') stop = 'limite_tokens';
        else return false;
        return true;
      }
      return false;
    };

    const ctx = (): ConnectorContext => ({
      http: o.providers.http,
      now: () => new Date(this.#now()),
      ...(o.providers.githubToken ? { githubToken: o.providers.githubToken } : {}),
      ...(o.providers.stackExchangeKey ? { stackExchangeKey: o.providers.stackExchangeKey } : {}),
      signal,
      warn: (m) => warn(`aviso_fonte_${shortHash(m)}`, m),
    });

    /** Chama uma operação de fonte: falhas viram aviso e espera com teto; nunca derrubam a busca. */
    const guarded = async <T>(connector: SourceConnector, op: () => Promise<T>): Promise<T | null> => {
      const st = sourceState.get(connector.id);
      if (!st || st.disabled) return null;
      for (let attempt = 0; attempt < 2; attempt++) {
        if (signal.aborted) return null;
        const wait = st.blockedUntil - this.#now();
        if (wait > 0) await sleep(Math.min(wait, capWait), signal);
        if (signal.aborted) return null;
        try {
          const r = await raced(op());
          if (r === null && signal.aborted) return null;
          st.failures = 0;
          return r;
        } catch (e) {
          if (absorbLlmError(e)) return null;
          const kind = e instanceof SourceError ? e.kind : 'unavailable';
          const retry = e instanceof SourceError ? e.retryAfterMs : 0;
          warn(`fonte_${connector.id}_${kind}`, `A fonte "${connector.id}" falhou (${kind}); a busca segue com as demais.`);
          if (kind === 'rate_limited' || kind === 'unavailable') {
            st.blockedUntil = this.#now() + Math.min(retry > 0 ? retry : 15_000, capWait);
            if (attempt === 0) continue; // uma nova tentativa depois da espera indicada
            return null;
          }
          st.failures += kind === 'bad_response' ? 1 : 3;
          if (st.failures >= 3) {
            st.disabled = true;
            warn(`fonte_${connector.id}_desativada`, `A fonte "${connector.id}" foi desativada nesta busca.`);
          }
          return null;
        }
      }
      return null;
    };

    const finish = (status: 'completed' | 'incomplete' | 'failed' | 'canceled', reason: string | null): void => {
      const p = run.lastProgress;
      if (run.canceled) {
        // o estado `canceled` já foi gravado em cancel(); só consolida estatísticas
        repo.update(run.id, { stats, ...(p ? { progress: p } : {}) });
        emit({ type: 'done', data: { status: 'canceled', leadCount: kept.length, reason: 'Busca cancelada pelo usuário.' } });
        return;
      }
      repo.update(run.id, { status, reason, stats, finished: true, ...(p ? { progress: p } : {}) });
      emit({ type: 'done', data: { status, leadCount: kept.length, ...(reason ? { reason } : {}) } });
    };

    try {
      // 1. produto e perfil
      progress(true);
      let understood;
      try {
        understood = await raced(understandProduct(run.url, { http: o.providers.http, llm, githubToken: o.providers.githubToken, signal }));
        if (understood === null) {
          if (run.canceled) return finish('canceled', null);
          return finish('incomplete', `Foram encontrados 0 leads verificados (meta: ${o.minLeadsTarget}). Motivo: ${REASON_TEXT.limite_tempo}.`);
        }
      } catch (e) {
        if (signal.aborted) return run.canceled ? finish('canceled', null) : finish('incomplete', `Foram encontrados 0 leads verificados (meta: ${o.minLeadsTarget}). Motivo: ${REASON_TEXT.limite_tempo}.`);
        if (e instanceof ProductError) {
          repo.update(run.id, { status: 'failed', reason: e.message, stats, finished: true });
          emit({ type: 'error', data: { code: e.code, message: e.message } });
          return;
        }
        throw e;
      }
      profile = understood.profile;
      owner = understood.owner;
      for (const n of o.providers.notices ?? []) warn(n.code, n.message);

      // 2. rodadas
      const maxRounds = o.maxRounds ?? 12;
      let noNewStreak = 0;
      for (round = 1; round <= maxRounds && !shouldStop(); round++) {
        const plan = planRound(round);
        phase = `rodada ${round}`;
        stats.rounds = round;
        progress(true);
        const before = kept.length;
        const since = new Date(this.#now() - plan.months * 30.4375 * 86_400_000);

        // 5 ângulos em paralelo, limitados por SEARCH_CONCURRENCY
        const perAngle = await Promise.all(
          ANGLES.map((angle) =>
            limiter.run(async () => {
              if (shouldStop()) return [];
              try {
                return await raced(llm.proposeQueries({ profile: profile as ProductProfile, count: QUERIES_PER_ANGLE, angles: [angle], focus: plan.focus, avoid: [...usedQueries].slice(-60) })) ?? [];
              } catch (e) {
                if (!absorbLlmError(e)) warn('consultas_falhou', 'Não foi possível gerar consultas para um ângulo; a busca segue.');
                return [];
              }
            }),
          ),
        );
        const queries = perAngle.flat().filter((q) => {
          const key = q.text.trim().toLowerCase();
          if (usedQueries.has(key)) return false;
          usedQueries.add(key);
          return true;
        });

        const tasks: Promise<void>[] = [];
        for (const query of queries) {
          for (const connector of connectors) {
            tasks.push(
              limiter.run(async () => {
                if (shouldStop()) return;
                const st = sourceState.get(connector.id);
                if (!st || st.disabled) return;
                if (connector.id === 'web' && llm.usage().webSearches >= limits.maxWebSearches) {
                  st.disabled = true;
                  warn('limite_buscas_web', 'O limite de buscas na web foi atingido; a busca segue com as demais fontes.');
                  return;
                }
                stats.sources[connector.id] = (stats.sources[connector.id] ?? 0) + 1;
                const found = await guarded(connector, () => connector.search({ text: query.text, since, limit: 30, language: query.language }, ctx()));
                if (!found || found.length === 0) return progress();
                await this.#processCandidates({ found, connectorById, ctx, http: o.providers.http, llm, profile: profile as ProductProfile, owner, seen, stats, kept, run, repo, emit, discard, shouldStop, absorbLlmError, guarded, raced, signal, now: this.#now, prefilter: o.providers.prefilter === true });
                progress();
              }),
            );
          }
        }
        await Promise.all(tasks);
        if (signal.aborted) break;

        const gained = kept.length - before;
        noNewStreak = gained === 0 ? noNewStreak + 1 : 0;
        emit({ type: 'lead_count', data: { count: kept.length } });
        if (!shouldStop() && sourceState.size > 0 && [...sourceState.values()].every((s) => s.disabled)) stop = 'sem_fontes';
        if (!stop && noNewStreak >= 2 && (kept.length >= o.minLeadsTarget || round >= MIN_ROUNDS_BEFORE_EXHAUSTION)) stop = 'esgotado';
        if (stop) break;
      }

      phase = 'concluindo';
      progress(true);
      if (signal.aborted && run.canceled) return finish('canceled', null);
      const target = o.minLeadsTarget;
      const n = kept.length;
      const why = stop ? REASON_TEXT[stop] : 'o número máximo de rodadas foi atingido';
      if (n >= target) finish('completed', stop && stop !== 'esgotado' ? `Busca encerrada porque ${why}.` : null);
      else finish('incomplete', `Foram encontrados ${n} leads verificados (meta: ${target}). Motivo: ${why}. Nenhum lead foi completado com dados fracos.`);
    } catch (e) {
      if (signal.aborted && run.canceled) return finish('canceled', null);
      repo.update(run.id, { status: 'failed', reason: 'Erro interno durante a busca.', stats, finished: true });
      emit({ type: 'error', data: { code: 'internal_error', message: 'Erro interno durante a busca.' } });
      this.#o.log?.('falha inesperada na busca', { tipo: e instanceof Error ? e.name : 'desconhecido' });
    } finally {
      clearTimeout(deadlineTimer);
      run.listeners.clear();
      this.#finished.add(run.id);
    }
  }

  /** Verificação, exclusões, pontuação, contatos e persistência dos candidatos de uma consulta. */
  async #processCandidates(a: ProcessArgs): Promise<void> {
    const connectors = Object.fromEntries(a.connectorById) as Partial<Record<RawCandidate['platform'], SourceConnector>>;
    const verified: { v: VerifiedCandidate; text: string }[] = [];

    for (const c of a.found) {
      if (a.shouldStop()) return;
      const key = `${c.platform}|${c.postUrl}|${c.username.toLowerCase()}`;
      if (a.seen.has(key)) continue;
      a.seen.add(key);
      a.stats.candidates++;
      // exclusões baratas antes de buscar a fonte
      if (isBot(c.platform, c.username, c.authorProfile?.accountType)) {
        a.discard('robo');
        continue;
      }
      if (isProductOwner({ username: c.username }, a.owner)) {
        a.discard('dono_do_produto');
        continue;
      }
      if (anySuppressed(this.#o.suppression, candidateKeys({ platform: c.platform, username: c.username, domains: c.platform === 'web' ? [hostOf(c.postUrl)] : [] }))) {
        a.discard('suprimido');
        continue;
      }
      // modo Ollama: sem indício de pedido/dor nem no trecho inicial, nem busca a fonte (poupa cota de API e tempo)
      if (a.prefilter && !hasNeedCue(c.evidenceQuote)) {
        a.discard('sem_sinal');
        continue;
      }
      const r = await a.raced(verifyCandidate(c, { connectors, ctx: a.ctx() }).catch(() => ({ ok: false as const, reason: 'fonte_inacessivel' as const })));
      if (r === null) return;
      if (!r.ok) {
        a.discard(r.reason);
        continue;
      }
      a.stats.verified++;
      if (a.prefilter && !hasNeedCue(r.originalText)) {
        a.discard('sem_sinal'); // sem indício de pedido ou dor: nem chega ao modelo
        continue;
      }
      verified.push({ v: r.verified, text: r.originalText });
    }

    for (let i = 0; i < verified.length && !a.shouldStop(); i += BATCH_SIZE) {
      const batch = verified.slice(i, i + BATCH_SIZE);
      let results;
      try {
        results = await a.raced(a.llm.extractSignals({ profile: a.profile, items: batch.map((b, j) => ({ id: String(j), text: b.text.slice(0, TEXT_FOR_LLM) })) }));
        if (results === null) return;
      } catch (e) {
        if (!a.absorbLlmError(e)) for (let k = 0; k < batch.length; k++) a.discard('sem_sinal');
        continue;
      }
      const byId = new Map(results.map((r) => [r.id, r]));
      for (let j = 0; j < batch.length; j++) {
        if (a.shouldStop()) return;
        const item = batch[j] as { v: VerifiedCandidate; text: string };
        const assessment = byId.get(String(j));
        if (!assessment) {
          a.discard('sem_sinal'); // o modelo não avaliou: em dúvida, descarta
          continue;
        }
        const screened = screenCandidate(
          { platform: item.v.platform, username: item.v.username, postUrl: item.v.postUrl, accountType: item.v.candidate.authorProfile?.accountType, flags: assessment.flags },
          { owner: a.owner, suppression: this.#o.suppression },
        );
        if (screened) {
          a.discard(screened);
          continue;
        }
        const ev = evaluateLead({
          rubric: assessment.rubric,
          signals: assessment.signals,
          originalText: item.text,
          publishedAt: item.v.postDate === DATE_UNAVAILABLE ? undefined : item.v.postDate,
          now: new Date(a.now()),
        });
        if (!ev.entra) {
          a.discard(ev.reason ?? 'abaixo_do_minimo');
          continue;
        }
        await this.#finishLead(a, item.v, ev.score);
      }
    }
  }

  async #finishLead(a: ProcessArgs, v: VerifiedCandidate, score: number): Promise<void> {
    const connector = a.connectorById.get(v.platform);
    let info: AuthorProfile = { ...(v.candidate.authorProfile ?? {}) };
    if (connector?.fetchAuthorProfile) {
      const fetched = await a.guarded(connector, () => (connector.fetchAuthorProfile as NonNullable<SourceConnector['fetchAuthorProfile']>)(v.candidate, a.ctx()));
      if (fetched) info = { ...info, ...fetched };
    }
    if (a.signal.aborted || a.shouldStop()) return;
    // com o site declarado no perfil, repete dono/supressão (domínio)
    const again = screenCandidate(
      { platform: v.platform, username: v.username, postUrl: v.postUrl, accountType: info.accountType, websiteUrl: info.websiteUrl, flags: { minor_suspected: false, sensitive_topic: false } },
      { owner: a.owner, suppression: this.#o.suppression },
    );
    if (again) {
      a.discard(again);
      return;
    }
    // contatos: só código; somente o site declarado no PERFIL do lead. `confirmedOrgDomain` nunca é preenchido.
    if (a.shouldStop()) return;
    const contacts = await a.raced(extractContacts(
      {
        kind: info.accountType === 'Organization' ? 'organizacao' : 'pessoa',
        siteLinks: info.websiteUrl ? [{ url: info.websiteUrl, origin: 'perfil' }] : [],
        declaredLocation: info.location,
        leadIdentity: { names: [v.username], profileUrls: v.platform === 'github' ? [`https://github.com/${v.username}`] : [] },
      },
      { http: a.http },
    ));
    if (contacts === null || a.shouldStop()) return;
    // e-mail (ou domínio do e-mail) suprimido, extraído do site declarado do próprio lead: o lead é descartado
    if (contacts.email && anySuppressed(this.#o.suppression, candidateKeys({ platform: v.platform, username: '', emails: [contacts.email] }))) {
      a.discard('suprimido');
      return;
    }
    const lead: Lead = {
      id: randomUUID(),
      username: v.username,
      network: networkLabel(v),
      postUrl: v.postUrl,
      email: contacts.email,
      phone: contacts.phone,
      address: contacts.address,
      location: contacts.location,
      score,
      evidence: { quote: v.evidenceQuote.slice(0, 1000), url: v.postUrl },
      source: v.platform,
      postDate: v.postDate,
      contactSources: contacts.contactSources.slice(0, 10),
    };
    if (!LeadSchema.safeParse(lead).success) {
      a.discard('fonte_inacessivel');
      return;
    }
    const orgDomain = contacts.contactSources.length > 0 && info.websiteUrl ? (hostOf(info.websiteUrl) ?? undefined) : undefined;
    const entry: KeptEntry = { lead, platform: v.platform, username: v.username, score, orgDomain };
    const { kept: survivors } = dedupe([...a.kept, entry]);
    if (!survivors.includes(entry)) {
      a.discard('duplicado');
      return;
    }
    for (const old of a.kept.filter((k) => !survivors.includes(k))) {
      a.repo.deleteLead(old.lead.id);
      a.discard('duplicado');
    }
    a.kept.splice(0, a.kept.length, ...survivors.filter((s) => s !== entry), entry);
    a.repo.addLead(a.run.id, lead);
    a.emit({ type: 'lead_count', data: { count: a.kept.length } });
  }
}

function networkLabel(v: VerifiedCandidate): string {
  switch (v.platform) {
    case 'github':
      return 'GitHub';
    case 'hackernews':
      return 'Hacker News';
    case 'stackexchange':
      return hostOf(v.postUrl) === 'stackoverflow.com' ? 'Stack Overflow' : 'Stack Exchange';
    default:
      return hostOf(v.postUrl) ?? 'web';
  }
}

interface KeptEntry {
  lead: Lead;
  platform: string;
  username: string;
  score: number;
  orgDomain: string | undefined;
}

interface ProcessArgs {
  found: RawCandidate[];
  connectorById: Map<string, SourceConnector>;
  ctx: () => ConnectorContext;
  http: HttpClient;
  llm: LlmClient;
  profile: ProductProfile;
  owner: OwnerIdentity;
  seen: Set<string>;
  stats: SearchStats;
  kept: KeptEntry[];
  run: Run;
  repo: SearchRepo;
  emit: (e: SearchEvent) => void;
  discard: (r: DiscardReason) => void;
  shouldStop: () => boolean;
  absorbLlmError: (e: unknown) => boolean;
  guarded: <T>(c: SourceConnector, op: () => Promise<T>) => Promise<T | null>;
  raced: <T>(p: Promise<T>) => Promise<T | null>;
  signal: AbortSignal;
  now: () => number;
  prefilter: boolean;
}

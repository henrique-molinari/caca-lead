import { existsSync } from 'node:fs';
import { z } from 'zod';
import type { SearchLimits } from '@caca-lead/shared';
import { parseOllamaHost } from './net/ollama-http.js';

export class ConfigError extends Error {
  readonly variables: string[];
  constructor(variables: string[], details: string[]) {
    super(`Configuração inválida. Corrija as variáveis de ambiente: ${details.join('; ')}`);
    this.name = 'ConfigError';
    this.variables = variables;
  }
}

/** Modelo local é mais lento e não cobra por chamada: padrões mais folgados (continuam editáveis por variável). */
const LOCAL_DEFAULTS = { maxMinutes: 60, maxLlmCalls: 400, concurrency: 2 } as const;

const positiveInt = z.coerce.number().int().positive();

export const DEFAULT_OLLAMA_HOST = 'http://127.0.0.1:11434';
export const DEFAULT_ANTHROPIC_MODEL = 'claude-sonnet-5-5';
export const DEFAULT_OLLAMA_MODEL = 'qwen2.5:7b-instruct';

const EnvSchema = z.object({
  // obrigatórias, sem valor padrão (ANTHROPIC_API_KEY só no provedor anthropic, conferida abaixo)
  ANTHROPIC_API_KEY: z.string().min(1).optional(),
  APP_PASSWORD: z.string().min(15), // NIST 800-63B-4: mínimo de 15 caracteres para senha de fator único
  SESSION_SECRET: z.string().min(32),
  // opcionais
  GITHUB_API_TOKEN: z.string().min(1).optional(),
  STACKEXCHANGE_KEY: z.string().min(1).optional(),
  LLM_PROVIDER: z.enum(['anthropic', 'ollama']).default('anthropic'),
  LLM_MODEL: z.string().min(1).optional(),
  // Ollama: SOMENTE loopback (nada do conteúdo analisado sai da máquina)
  OLLAMA_HOST: z
    .string()
    .min(1)
    .default(DEFAULT_OLLAMA_HOST)
    .refine((v) => parseOllamaHost(v) !== null),
  PORT: z.coerce.number().int().min(1).max(65535).default(8787),
  DATA_DIR: z.string().min(1).default('data'),
  RETENTION_DAYS: positiveInt.default(30),
  LIMIT_MAX_LEADS: positiveInt.default(200),
  LIMIT_MAX_WEB_SEARCHES: positiveInt.default(60),
  LIMIT_MAX_MINUTES: positiveInt.optional(),
  LIMIT_MAX_LLM_CALLS: positiveInt.optional(),
  LIMIT_MAX_TOKENS: positiveInt.default(1_500_000),
  MIN_LEADS_TARGET: positiveInt.default(20),
  SEARCH_CONCURRENCY: positiveInt.optional(),
});

export interface Config {
  llmProvider: 'anthropic' | 'ollama';
  /** Só existe com LLM_PROVIDER=anthropic. */
  anthropicApiKey?: string;
  /** Origem loopback normalizada do Ollama (usada só com LLM_PROVIDER=ollama). */
  ollamaHost: string;
  appPassword: string;
  sessionSecret: string;
  githubApiToken?: string;
  stackExchangeKey?: string;
  llmModel: string;
  port: number;
  dataDir: string;
  retentionDays: number;
  limits: SearchLimits;
  minLeadsTarget: number;
  searchConcurrency: number;
}

/** Carrega o .env (se existir) sem sobrescrever variáveis já definidas no ambiente. */
export function loadEnvFileIfExists(path = '.env'): boolean {
  if (!existsSync(path)) return false;
  process.loadEnvFile(path);
  return true;
}

/**
 * Valida o ambiente. Em caso de erro lança ConfigError citando apenas os NOMES
 * das variáveis (nunca os valores).
 */
export function loadConfig(env: Record<string, string | undefined>): Config {
  // valor vazio (ex.: linha "PORT=" do .env.example) equivale a não definido
  const cleaned: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined && v !== '') cleaned[k] = v;

  const parsed = EnvSchema.safeParse(cleaned);
  const names: string[] = [];
  const details: string[] = [];
  const report = (name: string): void => {
    if (names.includes(name)) return;
    names.push(name);
    details.push(`${name} (${cleaned[name] === undefined ? 'ausente' : 'valor inválido'})`);
  };
  if (!parsed.success) for (const issue of parsed.error.issues) report(String(issue.path[0] ?? 'desconhecida'));
  // a chave da Anthropic só é obrigatória no provedor anthropic (padrão); conferida junto das demais
  if ((cleaned['LLM_PROVIDER'] ?? 'anthropic') === 'anthropic' && cleaned['ANTHROPIC_API_KEY'] === undefined) report('ANTHROPIC_API_KEY');
  if (!parsed.success || names.length > 0) throw new ConfigError(names, details);
  const e = parsed.data;
  const local = e.LLM_PROVIDER === 'ollama';
  return {
    llmProvider: e.LLM_PROVIDER,
    ...(e.LLM_PROVIDER === 'anthropic' && e.ANTHROPIC_API_KEY !== undefined ? { anthropicApiKey: e.ANTHROPIC_API_KEY } : {}),
    ollamaHost: parseOllamaHost(e.OLLAMA_HOST)?.origin ?? DEFAULT_OLLAMA_HOST,
    appPassword: e.APP_PASSWORD,
    sessionSecret: e.SESSION_SECRET,
    ...(e.GITHUB_API_TOKEN !== undefined ? { githubApiToken: e.GITHUB_API_TOKEN } : {}),
    ...(e.STACKEXCHANGE_KEY !== undefined ? { stackExchangeKey: e.STACKEXCHANGE_KEY } : {}),
    llmModel: e.LLM_MODEL ?? (e.LLM_PROVIDER === 'ollama' ? DEFAULT_OLLAMA_MODEL : DEFAULT_ANTHROPIC_MODEL),
    port: e.PORT,
    dataDir: e.DATA_DIR,
    retentionDays: e.RETENTION_DAYS,
    limits: {
      maxLeads: e.LIMIT_MAX_LEADS,
      maxWebSearches: e.LIMIT_MAX_WEB_SEARCHES,
      maxMinutes: e.LIMIT_MAX_MINUTES ?? (local ? LOCAL_DEFAULTS.maxMinutes : 20),
      maxLlmCalls: e.LIMIT_MAX_LLM_CALLS ?? (local ? LOCAL_DEFAULTS.maxLlmCalls : 150),
      maxTokens: e.LIMIT_MAX_TOKENS,
    },
    minLeadsTarget: e.MIN_LEADS_TARGET,
    searchConcurrency: e.SEARCH_CONCURRENCY ?? (local ? LOCAL_DEFAULTS.concurrency : 4),
  };
}

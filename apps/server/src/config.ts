import { existsSync } from 'node:fs';
import { z } from 'zod';
import type { SearchLimits } from '@caca-lead/shared';

export class ConfigError extends Error {
  readonly variables: string[];
  constructor(variables: string[], details: string[]) {
    super(`Configuração inválida. Corrija as variáveis de ambiente: ${details.join('; ')}`);
    this.name = 'ConfigError';
    this.variables = variables;
  }
}

const positiveInt = z.coerce.number().int().positive();

const EnvSchema = z.object({
  // obrigatórias, sem valor padrão
  ANTHROPIC_API_KEY: z.string().min(1),
  APP_PASSWORD: z.string().min(15), // NIST 800-63B-4: mínimo de 15 caracteres para senha de fator único
  SESSION_SECRET: z.string().min(32),
  // opcionais
  GITHUB_API_TOKEN: z.string().min(1).optional(),
  STACKEXCHANGE_KEY: z.string().min(1).optional(),
  LLM_MODEL: z.string().min(1).default('claude-sonnet-5-5'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8787),
  DATA_DIR: z.string().min(1).default('data'),
  RETENTION_DAYS: positiveInt.default(30),
  LIMIT_MAX_LEADS: positiveInt.default(200),
  LIMIT_MAX_WEB_SEARCHES: positiveInt.default(60),
  LIMIT_MAX_MINUTES: positiveInt.default(20),
  LIMIT_MAX_LLM_CALLS: positiveInt.default(150),
  LIMIT_MAX_TOKENS: positiveInt.default(1_500_000),
  MIN_LEADS_TARGET: positiveInt.default(20),
  SEARCH_CONCURRENCY: positiveInt.default(4),
});

export interface Config {
  anthropicApiKey: string;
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
  if (!parsed.success) {
    const names: string[] = [];
    const details: string[] = [];
    for (const issue of parsed.error.issues) {
      const name = String(issue.path[0] ?? 'desconhecida');
      if (names.includes(name)) continue;
      names.push(name);
      details.push(`${name} (${cleaned[name] === undefined ? 'ausente' : 'valor inválido'})`);
    }
    throw new ConfigError(names, details);
  }
  const e = parsed.data;
  return {
    anthropicApiKey: e.ANTHROPIC_API_KEY,
    appPassword: e.APP_PASSWORD,
    sessionSecret: e.SESSION_SECRET,
    ...(e.GITHUB_API_TOKEN !== undefined ? { githubApiToken: e.GITHUB_API_TOKEN } : {}),
    ...(e.STACKEXCHANGE_KEY !== undefined ? { stackExchangeKey: e.STACKEXCHANGE_KEY } : {}),
    llmModel: e.LLM_MODEL,
    port: e.PORT,
    dataDir: e.DATA_DIR,
    retentionDays: e.RETENTION_DAYS,
    limits: {
      maxLeads: e.LIMIT_MAX_LEADS,
      maxWebSearches: e.LIMIT_MAX_WEB_SEARCHES,
      maxMinutes: e.LIMIT_MAX_MINUTES,
      maxLlmCalls: e.LIMIT_MAX_LLM_CALLS,
      maxTokens: e.LIMIT_MAX_TOKENS,
    },
    minLeadsTarget: e.MIN_LEADS_TARGET,
    searchConcurrency: e.SEARCH_CONCURRENCY,
  };
}

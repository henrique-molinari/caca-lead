/** Provedores reais do motor: cliente HTTP anti-SSRF, LLM Anthropic e conectores oficiais. */
import type { Config } from '../config.js';
import { SafeFetchClient } from '../net/safe-fetch.js';
import { createGithubConnector } from './connectors/github.js';
import { createHackerNewsConnector } from './connectors/hackernews.js';
import { createStackExchangeConnector } from './connectors/stackexchange.js';
import { createWebConnector } from './connectors/web.js';
import { createAnthropicLlm } from './llm.js';
import { createOllamaLlm } from './llm-ollama.js';
import type { EngineProviders } from './orchestrator.js';

export const OLLAMA_NO_WEB_NOTICE = {
  code: 'web_desativada_ollama',
  message: 'Modo gratuito (Ollama): a fonte "web" está desativada porque o modelo local não tem busca na web. A busca segue com GitHub, Hacker News e Stack Exchange.',
} as const;

export function createRealProviders(config: Config): EngineProviders {
  const http = new SafeFetchClient();
  const common = { http, githubToken: config.githubApiToken, stackExchangeKey: config.stackExchangeKey };
  if (config.llmProvider === 'ollama') {
    // Modo gratuito: modelo local (somente loopback), sem fonte web. As verificações em código são as mesmas.
    return {
      ...common,
      notices: [OLLAMA_NO_WEB_NOTICE],
      prefilter: true,
      createLlm: (limits) =>
        createOllamaLlm({ host: config.ollamaHost, model: config.llmModel, limits: { maxCalls: limits.maxCalls, maxTokens: limits.maxTokens }, signal: limits.signal }),
      createConnectors: () => [createGithubConnector(), createHackerNewsConnector(), createStackExchangeConnector()],
    };
  }
  const apiKey = config.anthropicApiKey;
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY ausente (LLM_PROVIDER=anthropic)');
  return {
    ...common,
    createLlm: (limits) => createAnthropicLlm({ apiKey, model: config.llmModel, fetch: http.asFetch(), limits, ...(limits.signal ? { signal: limits.signal } : {}) }),
    createConnectors: (llm) => [createWebConnector(llm), createGithubConnector(), createHackerNewsConnector(), createStackExchangeConnector()],
  };
}

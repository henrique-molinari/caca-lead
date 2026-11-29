/** Provedores reais do motor: cliente HTTP anti-SSRF, LLM Anthropic e conectores oficiais. */
import type { Config } from '../config.js';
import { SafeFetchClient } from '../net/safe-fetch.js';
import { createGithubConnector } from './connectors/github.js';
import { createHackerNewsConnector } from './connectors/hackernews.js';
import { createStackExchangeConnector } from './connectors/stackexchange.js';
import { createWebConnector } from './connectors/web.js';
import { createAnthropicLlm } from './llm.js';
import type { EngineProviders } from './orchestrator.js';

export function createRealProviders(config: Config): EngineProviders {
  const http = new SafeFetchClient();
  return {
    http,
    githubToken: config.githubApiToken,
    stackExchangeKey: config.stackExchangeKey,
    createLlm: (limits) => createAnthropicLlm({ apiKey: config.anthropicApiKey, model: config.llmModel, fetch: http.asFetch(), limits, ...(limits.signal ? { signal: limits.signal } : {}) }),
    createConnectors: (llm) => [createWebConnector(llm), createGithubConnector(), createHackerNewsConnector(), createStackExchangeConnector()],
  };
}

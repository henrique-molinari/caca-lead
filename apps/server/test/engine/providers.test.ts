import { describe, expect, it } from 'vitest';
import { createRealProviders } from '../../src/engine/providers.js';
import { OllamaLlmClient } from '../../src/engine/llm-ollama.js';
import { AnthropicLlmClient } from '../../src/engine/llm.js';
import { testConfig } from '../helpers/app.js';

const limits = { maxCalls: 10, maxTokens: 1000, maxWebSearches: 5, signal: new AbortController().signal };

describe('provedores reais conforme LLM_PROVIDER', () => {
  it('anthropic: LLM Claude e as 4 fontes, inclusive web, sem avisos', () => {
    const p = createRealProviders(testConfig('x'));
    const llm = p.createLlm(limits);
    expect(llm).toBeInstanceOf(AnthropicLlmClient);
    expect(p.createConnectors(llm).map((c) => c.id)).toEqual(['web', 'github', 'hackernews', 'stackexchange']);
    expect(p.notices ?? []).toEqual([]);
  });

  it('ollama: LLM local, fonte web desativada com aviso informativo, demais fontes mantidas', () => {
    const { anthropicApiKey: _k, ...rest } = testConfig('x');
    void _k;
    const p = createRealProviders({ ...rest, llmProvider: 'ollama', llmModel: 'qwen2.5:7b-instruct' });
    const llm = p.createLlm(limits);
    expect(llm).toBeInstanceOf(OllamaLlmClient);
    expect(p.createConnectors(llm).map((c) => c.id)).toEqual(['github', 'hackernews', 'stackexchange']);
    expect(p.notices).toHaveLength(1);
    expect(p.notices?.[0]?.message).toContain('web');
  });

  it('ollama com host fora do loopback não cria o cliente', () => {
    const { anthropicApiKey: _k, ...rest } = testConfig('x');
    void _k;
    const p = createRealProviders({ ...rest, llmProvider: 'ollama', ollamaHost: 'http://10.1.2.3:11434' });
    expect(() => p.createLlm(limits)).toThrow();
  });

  it('anthropic sem chave falha fechado', () => {
    const { anthropicApiKey: _k, ...rest } = testConfig('x');
    void _k;
    expect(() => createRealProviders(rest)).toThrow(/ANTHROPIC_API_KEY/);
  });
});

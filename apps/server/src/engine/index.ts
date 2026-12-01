/**
 * Superfície pública do núcleo do motor (fase 2A), para a orquestração (fase 2B).
 *
 * Fluxo sugerido por busca:
 *  1. understandProduct(url, {http, llm, githubToken}) -> perfil + identidade do dono
 *  2. llm.proposeQueries(...) -> consultas por ângulo
 *  3. para cada conector: connector.search({text, since, limit}, ctx) -> RawCandidate[]
 *     (SourceError{kind, retryAfterMs} nunca derruba: esperar ou seguir)
 *  4. screenCandidate (robô, dono, flags, supressão) e verifyCandidate (autor + trecho na fonte)
 *  5. llm.extractSignals -> notas e sinais; groundSignals(sinais, originalText); evaluateLead
 *  6. dedupe; fetchAuthorProfile + extractContacts (só código) para os que entram
 */
export * from './types.js';
export * from './scoring.js';
export * from './verify.js';
export * from './exclusions.js';
export * from './dedupe.js';
export * from './contacts.js';
export * from './llm.js';
export * from './llm-ollama.js';
export * from './fallback-queries.js';
export * from './product.js';
export { createHackerNewsConnector } from './connectors/hackernews.js';
export { createGithubConnector } from './connectors/github.js';
export { createStackExchangeConnector } from './connectors/stackexchange.js';
export { createWebConnector } from './connectors/web.js';

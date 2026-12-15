/**
 * Modo de demonstração (`npm run demo`): sobe o MESMO servidor com provedores sintéticos (LLM e
 * fontes falsos, dados fictícios). Não lê `.env`, não usa chave nem rede externa. Banco em
 * memória, senha e segredo gerados a cada execução (a senha é impressa só aqui, só para a demo).
 * Escuta somente em 127.0.0.1. Ponto de entrada separado: `main.ts` nunca importa este arquivo.
 *
 * Cenários (pela URL informada na busca): qualquer URL => mais de 20 leads;
 * https://exemplo.invalid/pouco => busca "incompleta" (menos de 20 leads).
 */
import { randomBytes } from 'node:crypto';
import { buildApp, listenLocal } from './app.js';
import type { Config } from './config.js';
import { createDemoProviders } from './demo/synthetic.js';

async function main(): Promise<void> {
  const password = randomBytes(12).toString('base64url');
  const port = Number(process.env['PORT']) || 8787;
  const config: Config = {
    llmProvider: 'anthropic',
    anthropicApiKey: 'demo-sem-chave',
    ollamaHost: 'http://127.0.0.1:11434',
    appPassword: password,
    sessionSecret: randomBytes(32).toString('hex'),
    llmModel: 'demo',
    port,
    dataDir: 'data-demo',
    retentionDays: 1,
    limits: { maxLeads: 200, maxWebSearches: 60, maxMinutes: 5, maxLlmCalls: 400, maxTokens: 1_500_000 },
    minLeadsTarget: 20,
    searchConcurrency: 4,
  };
  const app = await buildApp({ config, dbPath: ':memory:', providers: createDemoProviders(), demo: true });
  await listenLocal(app, port);
  console.log('=== MODO DEMONSTRAÇÃO: dados 100% fictícios, nenhuma chamada externa ===');
  console.log(`Endereço: http://127.0.0.1:${port}`);
  console.log(`Senha desta execução (só para a demo): ${password}`);
  console.log('Busca completa: informe qualquer URL https (ex.: https://exemplo.invalid/produto)');
  console.log('Busca incompleta (menos de 20 leads): https://exemplo.invalid/pouco');
  const stop = (): void => {
    void app.close().then(() => process.exit(0));
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

main().catch(() => {
  console.error('Falha ao iniciar a demonstração.');
  process.exit(1);
});

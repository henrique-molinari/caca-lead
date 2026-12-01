import { buildApp, listenLocal } from './app.js';
import { ConfigError, loadConfig, loadEnvFileIfExists, type Config } from './config.js';

async function main(): Promise<void> {
  loadEnvFileIfExists();
  let config: Config;
  try {
    config = loadConfig(process.env);
  } catch (e) {
    if (e instanceof ConfigError) {
      console.error(e.message);
      process.exit(1);
    }
    throw e;
  }
  const app = await buildApp({ config });
  await listenLocal(app, config.port);
  console.log(`Caça-Lead em http://127.0.0.1:${config.port}`);
  console.log(config.llmProvider === 'ollama' ? `Modo gratuito: modelo local "${config.llmModel}" via Ollama em ${config.ollamaHost} (nada é enviado a provedor externo de IA).` : `Provedor de IA: Anthropic (modelo ${config.llmModel}).`);
  const stop = (): void => {
    void app.close().then(() => process.exit(0));
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

main().catch(() => {
  console.error('Falha ao iniciar o servidor.');
  process.exit(1);
});

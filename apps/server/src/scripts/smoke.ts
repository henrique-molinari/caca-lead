/**
 * Teste de fumaça: `npm run smoke -- <url-do-site-ou-repositorio>`.
 * Faz uma busca REAL (usa as chaves do .env, que é carregado sozinho) e imprime APENAS contagens:
 * total, por fonte, descartes por motivo, preenchimento por coluna, tempo e tokens.
 * Nenhum nome, usuário, URL de post, trecho ou contato é impresso.
 * Buscas e leads vão para um banco em memória; só a lista de supressão (hashes HMAC) é lida do
 * DATA_DIR real, em modo somente leitura.
 */
import { EXPORT_COLUMNS, type Lead } from '@caca-lead/shared';
import { ConfigError, loadConfig, loadEnvFileIfExists } from '../config.js';
import { join } from 'node:path';
import { Store, copySuppressionReadOnly, openDb } from '../db.js';
import { SearchOrchestrator } from '../engine/orchestrator.js';
import { createRealProviders } from '../engine/providers.js';
import { SearchRepo } from '../searches-repo.js';

function fill(leads: readonly Lead[]): Record<string, string> {
  const get: Record<string, (l: Lead) => string> = {
    [EXPORT_COLUMNS[0]]: (l) => l.username,
    [EXPORT_COLUMNS[1]]: (l) => l.network,
    [EXPORT_COLUMNS[2]]: (l) => l.postUrl,
    [EXPORT_COLUMNS[3]]: (l) => l.email,
    [EXPORT_COLUMNS[4]]: (l) => l.phone,
    [EXPORT_COLUMNS[5]]: (l) => l.address,
    [EXPORT_COLUMNS[6]]: (l) => l.location,
  };
  return Object.fromEntries(EXPORT_COLUMNS.map((c) => [c, `${leads.filter((l) => (get[c]?.(l) ?? '') !== '').length}/${leads.length}`]));
}

async function main(): Promise<number> {
  const url = process.argv[2];
  if (!url) {
    console.error('Uso: npm run smoke -- <url-do-site-ou-repositorio>');
    return 2;
  }
  loadEnvFileIfExists();
  let config;
  try {
    config = loadConfig(process.env);
  } catch (e) {
    console.error(e instanceof ConfigError ? e.message : 'Configuração inválida.');
    return 1;
  }
  const db = openDb(':memory:');
  const store = new Store(db, config.sessionSecret);
  // A lista de supressão real (DATA_DIR) é lida em modo somente leitura; buscas e leads ficam só em memória.
  try {
    const n = copySuppressionReadOnly(join(config.dataDir, 'caca-lead.sqlite'), db);
    console.error(`Supressões carregadas do arquivo real: ${n}`);
  } catch {
    console.error('AVISO: não foi possível ler a lista de supressão do arquivo real; a busca NÃO aplica supressões.');
  }
  const repo = new SearchRepo(db);
  const orchestrator = new SearchOrchestrator({
    providers: createRealProviders(config),
    repo,
    suppression: store,
    limits: config.limits,
    minLeadsTarget: config.minLeadsTarget,
    concurrency: config.searchConcurrency,
  });
  const started = Date.now();
  const search = orchestrator.start(url);
  const warnings = new Map<string, number>();
  orchestrator.subscribe(search.id, (e) => {
    if (e.type === 'warning') warnings.set(e.data.code, (warnings.get(e.data.code) ?? 0) + 1);
  });
  process.once('SIGINT', () => orchestrator.cancel(search.id));
  await orchestrator.whenDone(search.id);

  const done = repo.get(search.id);
  const leads = repo.leads(search.id);
  const stats = repo.stats(search.id);
  const bySource: Record<string, number> = {};
  for (const l of leads) bySource[l.source] = (bySource[l.source] ?? 0) + 1;
  console.log(
    JSON.stringify(
      {
        status: done?.status,
        reason: done?.reason ?? null,
        total: leads.length,
        meta: config.minLeadsTarget,
        porFonte: bySource,
        consultasPorFonte: stats?.sources ?? {},
        candidatos: stats?.candidates ?? 0,
        verificados: stats?.verified ?? 0,
        rodadas: stats?.rounds ?? 0,
        descartadosPorMotivo: stats?.discards ?? {},
        avisosPorCodigo: Object.fromEntries(warnings),
        preenchimentoPorColuna: fill(leads),
        tempoSegundos: Math.round((Date.now() - started) / 1000),
        chamadasLlm: done?.progress?.llmCalls ?? 0,
        buscasWeb: done?.progress?.webSearches ?? 0,
        tokens: done?.progress?.tokens ?? 0,
      },
      null,
      2,
    ),
  );
  return done?.status === 'completed' || done?.status === 'incomplete' ? 0 : 1;
}

main()
  .then((code) => process.exit(code))
  .catch(() => {
    console.error('Falha inesperada no teste de fumaça.');
    process.exit(1);
  });

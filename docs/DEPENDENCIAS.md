# Dependências

Cada dependência npm direta: motivo, versão fixada e conferência (registro oficial, mantida, sem vulnerabilidade alta/crítica conhecida na data). Scripts de instalação bloqueados (`ignore-scripts=true` no `.npmrc`); quarentena de versões recém-publicadas (`min-release-age` no `.npmrc`).

| Pacote | Versão | Onde | Motivo | Licença |
|---|---|---|---|---|
| fastify | 5.12.8 | apps/server | Servidor HTTP, logger (pino) e validação de ciclo de requisição | MIT |
| @fastify/cookie | 11.1.5 | apps/server | Leitura e emissão do cookie de sessão (HttpOnly, SameSite=Strict) | MIT |
| @fastify/rate-limit | 11.3.0 | apps/server | Limite global de requisições | MIT |
| @fastify/static | 10.1.12 | apps/server | Serve `apps/web/dist` em produção | MIT |
| zod | 4.6.7 | apps/server, packages/shared | Esquemas estritos de entrada, saída, eventos e configuração | MIT |
| @anthropic-ai/sdk | 1.12.0 | apps/server | Chamadas ao modelo (`apps/server/src/engine/llm.ts`, desde a fase 2A); usa o `fetch` do cliente anti-SSRF | Apache-2.0 |
| write-excel-file | 4.1.1 | apps/server | Gera o XLSX da exportação (células de texto). Escolhido por ter uma única dependência (fflate), MIT e publicação recente (2026-06); `npm audit` e OSV limpos. Descartados: `xlsx` (SheetJS no npm, com vulnerabilidades conhecidas e sem manutenção no registro), `xlsx-js-style` (fork do xlsx, sem atualização desde 2022) e `exceljs` (última versão em 2024-12, dezenas de dependências transitivas: archiver, fast-csv, tmp, unzipper) | MIT |
| fflate | 0.8.3 | apps/server (dev) | Dependência de `write-excel-file`; nos testes, reabre o XLSX gerado (descompacta o zip) para conferir células e cabeçalhos | MIT |
| typescript | 6.0.3 | raiz (dev) | TypeScript estrito. 7.x ainda fora da faixa de versões aceita pelo typescript-eslint (`<6.1.0`) | Apache-2.0 |
| vitest | 5.1.1 | raiz (dev) | Testes | MIT |
| eslint | 10.15.0 | raiz (dev) | Lint | MIT |
| typescript-eslint | 8.73.0 | raiz (dev) | Regras de lint para TypeScript | MIT |
| tsx | 4.23.15 | raiz (dev) | Executa TypeScript em `start`, `dev` e scripts sem etapa de build | MIT |
| @types/node | 24.19.2 | raiz (dev) | Tipos do Node 24 | MIT |

Conferência em 2026-11-29: `npm audit` sem vulnerabilidades (0 alta/crítica); instalação com `ignore-scripts=true`, `save-exact=true`, `min-release-age=7`. `node:sqlite` (embutido no Node 24) dispensa dependência de banco. Sem axios/node-fetch: HTTP externo só pelo cliente anti-SSRF (`apps/server/src/net/safe-fetch.ts`).

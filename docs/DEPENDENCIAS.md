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
| react | 19.3.1 | apps/web | Biblioteca da interface (publicada em 2026-10-14) | MIT |
| react-dom | 19.3.1 | apps/web | Renderização no navegador; escapa todo texto por padrão (sem `dangerouslySetInnerHTML`) | MIT |
| vite | 8.3.8 | apps/web (dev) | Empacota o front em `apps/web/dist` (sem CDN, sem inline), proxy de desenvolvimento para 127.0.0.1:8787 | MIT |
| @vitejs/plugin-react | 6.3.0 | apps/web (dev) | Transformação JSX do Vite | MIT |
| @types/react | 19.3.0 | apps/web (dev) | Tipos do React | MIT |
| @types/react-dom | 19.3.0 | apps/web (dev) | Tipos do React DOM | MIT |
| jsdom | 31.0.1 | apps/web (dev) | Ambiente DOM dos testes de interface (escolhido por ser o padrão do Testing Library; happy-dom descartado por menos fidelidade em foco e formulários) | MIT |
| @testing-library/react | 16.3.3 | apps/web (dev) | Renderiza componentes nos testes | MIT |
| @testing-library/dom | 10.4.2 | apps/web (dev) | Consultas por papel/rótulo (peer de `@testing-library/react`) | MIT |
| @testing-library/user-event | 14.6.13 | apps/web (dev) | Simula digitação, clique e Tab (ordem de foco) | MIT |
| @testing-library/jest-dom | 8.0.0 | apps/web (dev) | Asserções de DOM e acessibilidade (`toBeInTheDocument`, `toHaveFocus`) | MIT |
| playwright-core | 1.65.1 | apps/web (dev) | Só para `apps/web/scripts/capturas.mjs` (capturas de tela e checagem de teclado na demo). Não baixa navegador: usa o Microsoft Edge já instalado (`channel: 'msedge'`). Publicada em 2026-11-13; fora do build e do runtime | Apache-2.0 |
| typescript | 6.0.3 | raiz (dev) | TypeScript estrito. 7.x ainda fora da faixa de versões aceita pelo typescript-eslint (`<6.1.0`) | Apache-2.0 |
| vitest | 5.1.1 | raiz (dev) | Testes | MIT |
| eslint | 10.15.0 | raiz (dev) | Lint | MIT |
| typescript-eslint | 8.73.0 | raiz (dev) | Regras de lint para TypeScript | MIT |
| tsx | 4.23.15 | raiz (dev) | Executa TypeScript em `start`, `dev` e scripts sem etapa de build | MIT |
| @types/node | 24.19.2 | raiz (dev) | Tipos do Node 24 | MIT |

Conferência em 2026-11-29: `npm audit` sem vulnerabilidades (0 alta/crítica); instalação com `ignore-scripts=true`, `save-exact=true`, `min-release-age=7`. `node:sqlite` (embutido no Node 24) dispensa dependência de banco. Sem axios/node-fetch: HTTP externo só pelo cliente anti-SSRF (`apps/server/src/net/safe-fetch.ts`).

Fase 3 (2026-11-29): versões exatas escolhidas pelo npm com `min-release-age=7` (todas publicadas há mais de 7 dias); `npm audit` com 0 vulnerabilidades. Sem biblioteca de UI/CSS: estilos próprios em `apps/web/src/styles.css`, sem fontes externas.

Modo gratuito (Ollama, PR-009): nenhuma dependência nova. O cliente do Ollama usa só `node:http` (`apps/server/src/net/ollama-http.ts`) e os esquemas JSON vêm de `z.toJSONSchema` do `zod` já instalado.

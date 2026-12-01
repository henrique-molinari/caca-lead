# feat(motor): modo gratuito com modelo local via Ollama

## 1. Branch e base
- Branch: `feat/provedor-ollama` (criada a partir de `development`)
- Base: `development`

## 2. O quê e por quê
Pedido do dono: rodar sem tokens pagos, com modelo local no Ollama (`http://127.0.0.1:11434`) e sem `ANTHROPIC_API_KEY`. O provedor Anthropic continua sendo o padrão. Nenhuma verificação em código foi afrouxada.

## 3. Mudanças
- `config.ts`: `LLM_PROVIDER` (`anthropic` padrão | `ollama`); `ANTHROPIC_API_KEY` só obrigatória no modo anthropic (continua listada quando falta); `OLLAMA_HOST` (padrão `http://127.0.0.1:11434`, só loopback, senão a inicialização falha citando só o nome); `LLM_MODEL` (padrão `qwen2.5:7b-instruct` com ollama); padrões mais folgados com ollama (`LIMIT_MAX_MINUTES` 60, `LIMIT_MAX_LLM_CALLS` 400, `SEARCH_CONCURRENCY` 2), todos editáveis. `APP_PASSWORD` e `SESSION_SECRET` seguem obrigatórias sem padrão.
- `net/ollama-http.ts` (novo): cliente restrito, uma função (`post`), destino exato do `OLLAMA_HOST`, só `/api/chat`, sem redirecionamento, limites de tempo e tamanho, AbortSignal, conferência do endereço remoto do socket. O `safe-fetch` não foi alterado.
- `engine/llm-ollama.ts` (novo): `OllamaLlmClient` com a interface `LlmClient`; `/api/chat` com `stream:false`, `format` = JSON Schema (`z.toJSONSchema`; se o Ollama recusar com 400, repete com `format:"json"`), temperatura 0,1, `num_ctx` 8192; conteúdo externo com `wrapUntrusted`; saída validada com os mesmos esquemas Zod estritos; até 2 retentativas de reparo; lotes de sinais divididos para caber no contexto e refeitos item a item; ids não pedidos ignorados; `org_domain` descartado; contabilidade de chamadas e tokens (`prompt_eval_count`/`eval_count`) com os mesmos tetos; sem ferramentas.
- `engine/fallback-queries.ts` (novo): consultas determinísticas PT/EN a partir de palavras do próprio perfil, usadas quando o modelo falha nas consultas.
- `providers.ts`/`orchestrator.ts`/`product.ts`: no modo ollama a fonte `web` não é criada; aviso informativo único `web_desativada_ollama`; erros "Ollama parado" e "modelo não baixado" chegam à interface em português com `ollama serve` / `ollama pull <modelo>`.
- `main.ts`: linha de início informa o provedor. `smoke` e `start` funcionam sem alteração além da config.
- Docs: README (seção "Modo gratuito (Ollama)", variáveis, solução de problemas, limitações e passo manual do `.env.example`), `docs/PRIVACIDADE.md`, `docs/FONTES.md`, `docs/DEPENDENCIAS.md` (nenhuma dependência nova), `SECURITY-REPORT.md` (seção 9), `PROGRESS.md`.
- Testes novos: `ollama-http.test.ts`, `llm-ollama.test.ts`, `fallback-queries.test.ts`, `providers.test.ts`, `e2e-ollama.test.ts`; ampliados `config.test.ts`, `orchestrator.test.ts`, `product.test.ts`.

## 4. Como testar
```
npm ci --ignore-scripts && npm run build && npm run lint && npm test
# modo gratuito de verdade (precisa do Ollama e do modelo; NÃO executado pelo agente)
winget install Ollama.Ollama ; ollama pull qwen2.5:7b-instruct
# .env: LLM_PROVIDER=ollama, APP_PASSWORD, SESSION_SECRET (sem ANTHROPIC_API_KEY)
npm start    # ou: npm run smoke -- https://github.com/<dono>/<repositório>
```

## 5. Comandos executados e saída resumida real
PowerShell, Node 24.19.0, na branch `feat/provedor-ollama`:
- `npx vitest run`: 28 arquivos, 653 testes passando (antes: 590 em 23 arquivos).
- `npm run build` (inclui `tsc` de shared, server e web): ok, "built in 280ms". `npm run lint`: sem erros.
- `semgrep scan --config p/default --config .semgrep --error --metrics=off`: 268 regras, 115 arquivos, 0 achados.
- `gitleaks git --redact`: 102 commits, no leaks found.
- `osv-scanner scan source -r .`: 326 pacotes, "No issues found". `npm audit`: 0 vulnerabilities.
- `npm start` em pasta temporária com `LLM_PROVIDER=ollama` e sem `ANTHROPIC_API_KEY`: sobe, imprime "Modo gratuito: modelo local ... via Ollama em http://127.0.0.1:11434", `/api/health` 200.
- `npm run smoke` (via tsx, pasta temporária, `LLM_PROVIDER=ollama`, sem chave) com `https://exemplo.invalid/x`: carrega a configuração, falha na leitura do produto (host `.invalid`) com 0 chamadas ao modelo; sem URL imprime o uso. Nenhuma busca real, nenhum modelo real.
- Testes do front instáveis (corrigidos): causa raiz em `apps/web/test/app.test.tsx`, uma corrida de ordem, não de tempo: o texto "Rodada 1 de busca" (e o botão Cancelar) aparece pelo estado, mas o `EventSource` só nasce no efeito seguinte; sob carga, `ES.instances[0]` ainda estava vazio (`Cannot read properties of undefined (reading 'emit')`, falha em ~10 ms). Os 3 pontos agora esperam pela condição (`waitFor(() => expect(ES.instances...))`). Além disso, `findBy*`/`waitFor` passaram de teto 1 s para 15 s em `apps/web/test/helpers.ts` (retornam assim que a condição vale; só o teto sobe). Nenhum teste apagado ou pulado. Evidência: antes, 1 falha em 10 execuções completas (`npm test`); depois, `vitest run apps/web/test` 60 vezes seguidas com 0 falhas e `npm test` 10 vezes seguidas, todas com `Test Files 28 passed (28)` e `Tests 655 passed (655)`.
- Hooks do pre-commit (gitleaks, semgrep) passaram em cada commit; nenhum `--no-verify`.

Cobertura dos testes pedidos (Ollama falso em http local sintético): perfil, consultas, sinais; JSON inválido, retentativa e reserva determinística; timeout; host não loopback recusado (configuração, criação do cliente, destinos e redirecionamento); injeção de prompt no conteúdo externo (nada vira lead sem verificação, com ids e trechos inventados pelo "modelo"); limites de chamadas e tokens; ponta a ponta com servidor real, SQLite real e fontes sintéticas: 20+ leads `completed` quando há material e `incomplete` com o número real quando não há; Ollama parado e modelo ausente.

## 6. Checklist de aceite (guia, seção 4.1)
- [x] Autenticação e autorização: N/A, nenhuma rota nova (as rotas existentes não mudaram).
- [x] Esquema de entrada estrito: `OLLAMA_HOST` e `LLM_PROVIDER` validados na configuração; saída do modelo validada com Zod estrito.
- [x] Consulta parametrizada; saída codificada: N/A, sem SQL nem HTML novos.
- [x] Limite de requisições e de tamanho: tempo, tamanho de requisição e de resposta no cliente do Ollama; tetos de chamadas e tokens por busca.
- [x] Erro falha fechado; evento registrado sem dado sensível: host inválido impede a inicialização; erros do Ollama viram mensagem sem stack nem conteúdo.
- [x] Teste de permissão negada e de entrada inválida: host não loopback, caminhos não permitidos, redirecionamento, JSON inválido e ids inventados.

## 7. Segurança e dados pessoais
- Superfície nova: cliente HTTP para o Ollama local (detalhes em `SECURITY-REPORT.md`, seção 9). O `safe-fetch` NÃO foi relaxado; o cliente novo só alcança o `OLLAMA_HOST` loopback e `/api/chat`.
- No modo ollama nenhum conteúdo vai a provedor externo de IA (`docs/PRIVACIDADE.md`). Os conectores GitHub, Hacker News e Stack Exchange continuam pelo `safe-fetch`.
- Dados pessoais: os mesmos trechos públicos de antes passam ao modelo, agora local. Dados de teste, 100% sintéticos.
- Dependências: nenhuma nova. Segredos: nenhum no diff; `.env` e `.env.example` não foram lidos nem alterados.

## 8. Riscos e NÃO VERIFICADO
- NÃO VERIFICADO com Ollama e modelo reais: aceitação do JSON Schema em `format` (há retorno automático para `format:"json"` se o Ollama responder 400), qualidade de `qwen2.5:7b-instruct`, tempos e número de leads. Passos: seção 4 e `npm run smoke`.
- Modelos de 7B julgam pior: espera-se menos leads e mais buscas "incompletas"; a verificação em código não foi afrouxada.
- `localhost` em `OLLAMA_HOST` é convertido em `127.0.0.1` na configuração: o cliente sempre conecta em IP literal loopback (sem resolução de nome); o socket continua sendo conferido após conectar.
- Passo manual do dono: acrescentar `LLM_PROVIDER`, `OLLAMA_HOST` e `LLM_MODEL` ao `.env.example` (README, seção "Modo gratuito (Ollama)").
- Com o limite padrão de tempo de 60 minutos no modo ollama, buscas longas ocupam o computador; ajuste `LIMIT_MAX_MINUTES`.

## 9. Parecer do revisor
APROVADO com 2 ressalvas BAIXA (revisor). Correções aplicadas nesta branch, com teste:
- O1 (BAIXA, `ollama-http.ts`): em resposta 3xx o cliente só chamava `res.resume()`, deixando o socket lendo um corpo possivelmente infinito. Agora rejeita e faz `res.destroy()` e `req.destroy()`; teste com servidor que envia corpo sem fim e confirma o fechamento do socket.
- O2 (BAIXA, `ollama-http.ts`): o endereço remoto só era conferido depois de conectar. Agora `localhost` é normalizado para `127.0.0.1` em `parseOllamaHost`, então só se conecta em IP literal loopback e não há resolução de nome antes de enviar o corpo; a conferência do socket permanece como defesa extra. Testes em `ollama-http.test.ts` e `config.test.ts`.

## 10. Status
Mergeado em development (parecer: APROVADO com 2 ressalvas BAIXA corrigidas; suíte 655/655 verde em 10 execuções).

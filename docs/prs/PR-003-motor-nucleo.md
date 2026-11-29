# feat(engine): núcleo do motor de busca (fase 2A)

## 1. Branch e base
- Branch: `feat/motor-nucleo` (criada a partir de `development`)
- Base: `development`

## 2. O quê e por quê
Implementa o núcleo do motor em `apps/server/src/engine/`: pontuação, verificação em código, exclusões, deduplicação, contatos por código, cliente LLM, entendimento do produto e conectores de fonte. Tudo com injeção de dependências (fontes, LLM e HTTP substituíveis em teste por dados sintéticos). A orquestração (rodadas, limites, SSE, persistência, exportação) fica para a fase 2B.

## 3. Mudanças
- `scoring.ts`: score 25/25/20/15/15 com notas inteiras 0-5 (Zod estrito); entra com score >= 50 e ao menos um sinal (dor, demanda, momento) com trecho; quem só combina com o público não entra. Janela: até 12 meses normal; 12-24 meses teto de momento = 2; mais de 24 meses `fora_da_janela`; data indisponível/inválida/futura teto de momento = 1.
- `verify.ts`: obtém a fonte (API oficial via conector, ou página via safe-fetch kind page com tokenizador de HTML sem DOM/scripts), confirma autor e trecho exato (NFKC, espaços colapsados; trecho mínimo de 20 caracteres), registra URL, tipo e data (ou "data indisponível"). Em página, o autor só é confirmado por marcação de autoria (meta author, JSON-LD, class/itemprop author): citar o nome no texto não basta (achado do teste de injeção).
- `exclusions.ts` / `dedupe.ts`: robôs (`[bot]`, tipo Bot, nomes conhecidos), dono do produto (login e domínio), flags do LLM `minor_suspected`/`sensitive_topic` (qualquer coisa diferente de dois `false` explícitos descarta), supressão pelo HMAC do `Store` (nada em claro), dedupe por (plataforma, usuário) ou domínio mantendo o maior score.
- `contacts.ts`: e-mail, telefone e endereço só por código (mailto:, tel:, JSON-LD, /contact /contato /about /sobre), apenas de site ligado ao lead por link explícito da fonte, https, safe-fetch kind page, mesma origem, com `contactSources`. Texto solto nunca vira contato; sem campo de e-mail do GitHub/commits na entrada; endereço só de nó schema.org de organização (nunca Person); localização só a declarada.
- `llm.ts`: interface `LlmClient` (buildProfile, proposeQueries, extractSignals, searchWeb, usage) e implementação Anthropic (SDK com `fetch` do safe-fetch). Conteúdo externo delimitado como dado com delimitador aleatório por chamada; sem ferramentas, exceto `web_search_20260318` (chamada direta) em `searchWeb`; saída com Zod estrito; teto de tokens de saída por chamada; contabilidade e limites (`LlmBudgetError` como `LlmError` `limite_chamadas`/`limite_tokens`).
- `product.ts`: GitHub (API oficial: repo, README, tópicos) ou site (home, /pricing, /precos, /about, /sobre); erros tipados em português (`url_invalida`, `repositorio_nao_encontrado`, `conteudo_insuficiente`, `fonte_inacessivel`, `limite_de_taxa`, `perfil_indisponivel`); identidade do dono para exclusões.
- `connectors/`: `SourceConnector` (+ `fetchOriginal`, `fetchAuthorProfile`) e conectores `hackernews`, `github` (issues; discussões por GraphQL só com token, senão aviso), `stackexchange` (respeita `backoff`), `web` (web_search). Falhas viram `SourceError{kind, retryAfterMs}`.
- `docs/FONTES.md` (consulta aos documentos oficiais), `docs/DEPENDENCIAS.md` (nota do SDK). Nenhuma dependência nova.

## 4. Como testar
```
npm run typecheck && npm run lint && npm test
semgrep scan --config p/default --config .semgrep --error --metrics=off
gitleaks git --redact ; osv-scanner scan source -r . ; npm audit
```

## 5. Comandos executados e saída resumida real
- `npm run typecheck`: sem erros. `npm run lint`: sem erros.
- `npm test`: 13 arquivos, 315 testes passando (116 no motor, em `apps/server/test/engine`).
- Semgrep (p/default + .semgrep, `--error --metrics=off`, arquivos versionados): 0 achados (74 alvos). Gitleaks: no leaks found (24 commits). OSV-Scanner: No issues found. `npm audit`: 0 vulnerabilidades.

## 6. Checklist de aceite (guia, seção 4.1)
- [x] Autenticação e autorização: N/A, sem rota nova (módulos internos do motor).
- [x] Esquema de entrada estrito e DTO de saída: Zod estrito em toda saída do LLM, notas e flags.
- [x] Consulta parametrizada; saída codificada: N/A (sem SQL novo; supressão usa `Store`); exportação neutraliza fórmulas na fase 2B (contatos preservam texto).
- [x] Limite de requisições e de tamanho: limites de tokens/chamadas do LLM; tamanho e tempo pelo safe-fetch; `hitsPerPage`/`per_page` limitados.
- [x] Erro falha fechado; sem dado sensível: erros tipados sem stack; falha do modelo não vaza detalhes (teste).
- [x] Teste de permissão negada e de entrada inválida: SSRF (host fora da lista oficial), URL inválida, saída fora do esquema.

## 7. Segurança e dados pessoais
- Toda URL externa passa pelo safe-fetch (`HttpClient`); nenhum `fetch` direto. Token do GitHub só em `api.github.com`.
- Dados pessoais: nome de usuário, trecho público e contatos profissionais publicados pelo titular. Nunca e-mail do GitHub/commits, nunca dedução de e-mail, nunca endereço residencial. Supressão só por HMAC. Fixtures 100% sintéticas (example.com/org).
- Injeção de prompt: página hostil e LLM adversarial testados; nada vira lead sem verificação em código; contatos nunca vêm do modelo.
- Sem dependência nova, sem segredo no diff.

## 8. Riscos e NÃO VERIFICADO
- Conectores testados só contra servidor HTTPS sintético; nenhuma chamada real a HN, GitHub, Stack Exchange ou Anthropic nesta fase. Passo: smoke da fase 2B com chaves reais.
- Stack Exchange: docs oficiais não puderam ser abertas nesta sessão; cotas e `backoff` seguem conhecimento prévio. A API costuma responder em gzip e o safe-fetch aceita só `identity` (falha como `bad_response`); verificar na 2B e, se preciso, decodificar gzip com limite no safe-fetch.
- Limite de 10.000 req/h do HN com ressalva na página; qualificadores `created:`/`is:issue` do GitHub não conferidos contra a API real.
- Heurística de robô e de site "profissional" (lista de hosts) é conservadora e pode descartar casos legítimos; extração de contato ignora e-mail em texto solto (só mailto/tel/JSON-LD).
- Em página, autor exige marcação de autoria: pode descartar leads reais de páginas sem esse HTML (escolha por segurança).
- Adicionado motivo `fora_da_janela` à lista de descartes (mais de 24 meses).

## 9. Parecer do revisor
(pendente)

## 10. Status
Rascunho

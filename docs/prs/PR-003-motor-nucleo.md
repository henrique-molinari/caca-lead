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
- `npm test`: 14 arquivos, 432 testes passando (após as correções da v3).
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
- Stack Exchange: docs oficiais não puderam ser abertas nesta sessão; cotas e `backoff` seguem conhecimento prévio. O safe-fetch agora decodifica gzip/deflate com limite pós-descompressão; resposta real da API continua NÃO VERIFICADO (smoke da 2B).
- Limite de 10.000 req/h do HN com ressalva na página; qualificadores `created:`/`is:issue` do GitHub não conferidos contra a API real.
- Heurística de robô e de site "profissional" (lista de hosts) é conservadora e pode descartar casos legítimos; extração de contato ignora e-mail em texto solto (só mailto/tel/JSON-LD).
- Em página, autor exige marcação de autoria: pode descartar leads reais de páginas sem esse HTML (escolha por segurança).
- Adicionado motivo `fora_da_janela` à lista de descartes (mais de 24 meses).

## 9. Parecer do revisor
**v1: REPROVADO.** Achados e correções (um commit por achado, teste que falhava antes):
- S1 ALTA (verify): autor e trecho eram checados na página inteira e `comment-author` virava autor do artigo. Corrigido: o trecho precisa estar num contêiner com exatamente um autor distinto; marcadores em comentários só valem para trechos do mesmo comentário (inclusive marcador solto e comentário aninhado em `<main>`); no nível do documento exige autor único (meta author, JSON-LD, marcadores fora de comentários); mais de um autor distinto recusa.
- S2 MÉDIA (text): `htmlToText`/`extractLinks` passaram a usar árvore HTML e ignoram hidden, aria-hidden, display:none, visibility:hidden, input hidden, head, title, style, script, noscript, template, svg/iframe e comentários.
- S3 ALTA (contacts): origem `post` só vale se o host for o `confirmedOrgDomain` informado pelo chamador; link de post para terceiro nunca é site do lead.
- S4 MÉDIA (contacts): Person só conta se for o próprio lead (`leadIdentity`: nome ou sameAs/url do perfil); `author` e demais nós não são percorridos.
- S5 BAIXA: lista de hosts não profissionais ampliada (substack, wordpress, blogspot, gitlab.io, github.io, bsky, mastodon.*, hashnode, about.me, medium, dev.to, linktr.ee, tumblr, notion.site e outros).
- S6 BAIXA (scoring): `evaluateLead` recebe `originalText` e ancora os sinais internamente (`groundSignals` movido para scoring.ts).
- S7 BAIXA (verify): `verified.username` é o autor como consta na fonte.
- T1 MÉDIA: testes de multiautor/comentários, conteúdo escondido, `<style>`, `<title>`, comentário HTML, homógrafos cirílicos e link de post para terceiro.
- Adicional: safe-fetch decodifica gzip/deflate (limite antes e depois da descompressão, teste de zip bomb); teste antigo de `content-encoding` atualizado (gzip agora é aceito; br e encadeados continuam recusados).
**v2: REPROVADO.** Achados e correções:
- S1 ALTA (verify): meta author/JSON-LD cobria trecho em comentário. Agora trecho dentro de contêiner de comentário/resposta/avaliação (class, id ou itemprop com comment, reply, response, discussion, answer, review), `<aside>`, `<footer>`, `<form>` ou `<nav>` só vale com marcador de autoria do PRÓPRIO contêiner; autoria de documento só cobre trecho em `<article>`, `[itemprop=articleBody]` ou `<main>`, com autor único; `<img alt>` não é texto nem autoria.
- S2 MÉDIA (text): também ocultos: classes hidden, sr-only, visually-hidden, d-none, invisible, screen-reader-text, offscreen e similares; `<details>` fechado (exceto summary); offsets/text-indent muito negativos, font-size:0, opacity:0, clip; regras de `<style>` por classe, id, tag ou tag.classe são aplicadas; regra de ocultação complexa ou em @media descarta a página inteira.
- N1 MÉDIA (verify): índice de texto por nó calculado uma vez; páginas com mais de 64 níveis ou 50 mil nós são descartadas; teste de ~1 MB processa em menos de 1 s.
- T1: contato de pessoa física nunca devolve endereço (só quando o lead é a organização).
**v3: REPROVADO** (S1 residual ALTA). Correções:
- S1: autoria de documento (meta/JSON-LD) só vale com contêiner único e inequívoco: exatamente um `<article>` (sem aninhado) ou, sem `<article>`, um único `[itemprop=articleBody]`/`<main>`; sem `<cite>` nem itemtype Comment/UserComments/Answer/Review/Question no documento; trecho fora de `b`/`strong`/`cite`/`footer`/`time`, `itemprop` name/author e invólucros anônimos (`div`/`li`/`blockquote`/`span` sem class/id/itemprop). Com ambiguidade (vários article, ol/li repetidos, comentário sem classe), só vale marcador de autoria do PRÓPRIO contêiner do trecho.
- S2: ocultos também class collapse, sr-only inline (largura/altura <= 1px + overflow hidden), `transform: scale(0)`, cor igual ao fundo declarado e branco sem fundo declarado. CSS externo documentado como risco aceito em `docs/FONTES.md`.
v4: (pendente de nova revisão)

## 10. Status
Rascunho

### Parecer v4 (revisor-seguranca, modelo opus)
APROVADO com riscos registrados em b900172 (432 testes, semgrep, gitleaks, osv-scanner e npm audit limpos). Quatro rodadas: v1 a v3 REPROVADO (S1 autor/trecho em página, S2 conteúdo oculto, S3/S4 contatos, N1 desempenho), todas corrigidas.
Riscos residuais registrados (não violam os invariantes de forma estrutural; a verificação de leads vindos de PÁGINAS é conservadora e descarta na dúvida):
- R1 (MÉDIA): bloco de comentário sem nenhuma marcação semântica dentro do único `<article>` ainda pode ser atribuído ao meta author. Mitigação a avaliar na auditoria (tratar h2-h6/`<a>` como bloco nomeado). Fontes por API (HN, GitHub, Stack Exchange) têm autor estruturado e não sofrem este risco.
- R2 (BAIXA): cor quase igual ao fundo, font-size:1px e CSS externo passam como visíveis (CSS externo = risco aceito, docs/FONTES.md).
- R3 (BAIXA): sem testes para R1/R2.
Status: Mergeado em development.

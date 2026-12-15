# Fontes de dados do motor

Consulta feita em 2026-11-29 (fase 2A). Só APIs oficiais e páginas públicas via cliente anti-SSRF (`apps/server/src/net/safe-fetch.ts`), respeitando robots.txt nas páginas. Sem Reddit. Sem raspagem de LinkedIn, Instagram, Facebook ou X. Itens marcados NÃO VERIFICADO não puderam ser confirmados na documentação oficial nesta sessão.

## Hacker News (Algolia)
- Documentação: https://hn.algolia.com/api (consultada em 2026-11-29).
- Endpoints: `GET /api/v1/search` (relevância) e `GET /api/v1/search_by_date` (mais recentes); item: `GET /api/v1/items/{id}`. Parâmetros usados: `query`, `tags=(story,comment)`, `numericFilters=created_at_i>{unix}`, `hitsPerPage` (máx. 100). Campos lidos: `objectID`, `author`, `comment_text`, `story_text`, `title`, `created_at_i`.
- Limite: a documentação indica cerca de 10.000 requisições por hora por IP; o valor aparece com ressalva na página, então tratamos como NÃO VERIFICADO e dependemos da resposta 429/`Retry-After`.
- Decisão: `search_by_date` com janela por `created_at_i`; a verificação reconsulta `/items/{id}` e confere autor e trecho. Sem chave.

## GitHub (REST e GraphQL)
- Documentação: https://docs.github.com/en/rest/search/search (consultada em 2026-11-29).
- `GET /search/issues`: `q` (palavras e qualificadores), `per_page` máx. 100, `page`; até 1.000 resultados por busca. Limite de busca: 30 req/min autenticado, 10 req/min sem autenticação. Qualificadores `is:issue`, `is:public` e `created:>=AAAA-MM-DD` são os de uso comum da busca de issues (a página do endpoint remete à seção "Searching issues and pull requests" para a lista; o uso de `created:` e `is:issue` nesta fase foi exercitado só contra servidor sintético: NÃO VERIFICADO contra a API real).
- Limite primário/secundário: usamos `x-ratelimit-remaining`, `x-ratelimit-reset` e `retry-after`; 403/429 com esgotamento viram `SourceError{kind:'rate_limited', retryAfterMs}`.
- Discussões: só via GraphQL (`POST /graphql`, tipo `DISCUSSION`), que exige token. Sem `GITHUB_API_TOKEN` o conector segue só com issues e emite aviso.
- Termos: o campo `email` do perfil e e-mails de commits NUNCA são lidos nem usados (o conector lê só `blog`, `location` e `type` do perfil público). Perfil: `GET /users/{login}`.
- Cabeçalho `Authorization` só é enviado a `api.github.com` (kind `api` restringe hosts; o safe-fetch remove Authorization em redirecionamento entre origens).

## Stack Exchange API 2.3
- Documentação: https://api.stackexchange.com/docs (consulta direta indisponível nesta sessão: NÃO VERIFICADO contra a página atual). Implementação segue o comportamento documentado do campo `backoff` e do erro `throttle_violation` (`error_id` 502).
- Endpoints: `GET /2.3/search/advanced` (ids; `sort=creation`, `fromdate`, `pagesize` máx. 100) e `GET /2.3/questions/{ids}` com `filter=withbody`. Chave opcional `STACKEXCHANGE_KEY` (parâmetro `key`) aumenta a cota diária. Valores de cota (≈300 req/dia por IP sem chave; ≈10.000 com chave; máx. 30 req/s): NÃO VERIFICADO nesta sessão.
- `backoff`: quando a resposta traz esse campo, o conector não faz nova chamada antes do prazo e devolve `rate_limited` com o tempo restante. `error_id` 502 (HTTP 400) vira `rate_limited` com os segundos informados na mensagem.
- Compressão: a API costuma responder em gzip. O safe-fetch agora anuncia `gzip, deflate` e decodifica em fluxo com limite de tamanho aplicado depois da descompressão (testado com resposta sintética e zip bomb); que a API real responda assim continua NÃO VERIFICADO até o smoke da fase 2B.
- Autor: `owner.display_name` (HTML decodificado).

## Busca na web (Claude web_search)
- Documentação: https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool (consultada em 2026-11-29).
- Versões: `web_search_20250305`, `web_search_20260209` (filtragem dinâmica, usa execução de código) e `web_search_20260318` (controle de inclusão da resposta). Escolhida: `web_search_20260318` com `allowed_callers: ['direct']` (sem execução de código) e `max_uses` por consulta; o SDK instalado (`@anthropic-ai/sdk` 1.12.0) tem o tipo.
- Custo: US$ 10 por 1.000 buscas, além dos tokens. Erros da ferramenta chegam como resultado `web_search_tool_result_error` (HTTP 200); `too_many_requests` vira `rate_limited`.
- `blocked_domains`: linkedin.com, instagram.com, facebook.com, x.com, twitter.com, reddit.com, tiktok.com. Resultados são apenas candidatos: a URL precisa estar entre os resultados reais da busca e a página é obtida de novo pelo safe-fetch (robots) para verificar autor (marcação de autoria) e trecho.
- Organização pode desabilitar a ferramenta no Console: nesse caso a API devolve 400, tratado como indisponível.

## Consultas curtas e cotas (HN, Stack Exchange, GitHub) — verificado com as APIs reais em 2026-12-01
- **Todas as palavras são exigidas (AND).** Medido nas APIs oficiais: a frase "preciso de uma ferramenta para converter HTML em PDF com Python" devolveu 0 resultados no Hacker News (Algolia) e no Stack Exchange, enquanto "html pdf" devolveu 30 em cada. Por isso os conectores reduzem toda consulta às **4 últimas palavras-chave** (sem artigos, preposições e verbos auxiliares PT/EN; o assunto costuma vir no fim da frase), e, se vier vazio, repetem com as **2 últimas**. A reserva e o modelo já geram consultas de 2 a 4 palavras. Uma consulta (já reduzida) não é repetida no mesmo conector e na mesma janela de tempo.
- **gzip e demais respostas**: as três APIs responderam normalmente pelo cliente anti-SSRF (sem erro de codificação).
- **Cota do GitHub sem token**: 60 requisições por hora na API principal (cada candidato verificado e cada perfil de lead gastam uma) e 10 buscas por minuto. Medido: uma única busca esgotou a cota (`/rate_limit` mostrou `core 0/60`) e `fonte_github_rate_limited` apareceu. Com `GITHUB_API_TOKEN` (token gratuito, sem escopos; ver README) o limite sobe e as discussões também são consultadas. Sem token, no modo Ollama o app também **não busca a fonte** de candidatos cujo trecho inicial não tem nenhum indício de pedido ou dor (poupa cota; só elimina, nunca promove).
- **Stack Exchange sem chave**: a cota diária é pequena (a documentação indica 300 por IP; NÃO reverificado). `STACKEXCHANGE_KEY` aumenta.

## Modo gratuito (Ollama): a fonte web fica desativada
Com `LLM_PROVIDER=ollama` a fonte `web` não é criada (a busca na web é uma ferramenta do provedor pago e o modelo local não a tem). A busca emite um aviso informativo único (`web_desativada_ollama`) e segue com GitHub, Hacker News e Stack Exchange, cujos conectores e verificações em código (autor e trecho na fonte, robô, dono do produto, supressão, janela de tempo) não mudam. `webSearches` fica em 0 no progresso.

## Risco aceito: CSS externo e ocultação de texto
O texto visível é calculado sem renderizar a página. Tratamos atributo `hidden`, `aria-hidden`, classes comuns de ocultação, estilos inline, regras de `<style>` do próprio documento (seletores simples; regra complexa descarta a página) e texto da cor do fundo declarado. Folhas de estilo externas (`<link rel="stylesheet">`) NÃO são baixadas nem interpretadas: um site que oculte texto só por CSS externo pode ter esse texto considerado visível. RISCO ACEITO, mitigado porque o lead exige autor e trecho no mesmo contêiner de autoria e a verificação descarta na dúvida. Descartar toda página com `<link rel="stylesheet">` não é necessário (quase todo site tem).

## Autoria em páginas web: ABERTO — PARA DECISÃO DO DONO (MM-IA-08-1)
A verificação de autoria em páginas (`engine/verify.ts`) é uma heurística sobre marcação HTML. As variantes conhecidas foram fechadas (contêineres de comentário, `<article>` aninhado, itemtype Comment, `<cite>`, h1-h6, links de perfil e externos, classes de nome, `img alt`, `dl/dt`), mas HTML sem semântica (comentário de outra pessoa, sem nenhuma marcação, dentro do único `<article>` com meta author) ainda pode atribuir o trecho ao autor do documento. Nenhuma exceção foi criada e não há correção adicional em andamento. Opções para o dono: (a) aceitar com exceção formal dele em `SECURITY-EXCEPTIONS.md` (com dono e validade); (b) desabilitar leads da fonte `web` vindos de páginas sem autor estruturado; (c) manter como está e conferir manualmente uma amostra dos leads `web` antes de usar. Enquanto não houver decisão, vale a opção (c) como prática operacional.

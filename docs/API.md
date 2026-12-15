# Contrato da API

Fonte de verdade dos tipos e esquemas: `packages/shared/src/schemas.ts` (Zod estrito, `import { ... } from '@caca-lead/shared'`). O front-end valida as respostas com os mesmos esquemas.

## Regras gerais
- O servidor escuta somente em `127.0.0.1:PORT` (padrão 8787). Requisições com `Host` diferente de `127.0.0.1:PORT`/`localhost:PORT` recebem 403.
- `Origin`, quando presente, precisa ser a mesma origem. Em POST/PUT/PATCH/DELETE é obrigatório `Origin` da mesma origem ou `Sec-Fetch-Site: same-origin` (navegadores enviam sozinhos); senão 403.
- Toda rota `/api` exige sessão (cookie `caca_session`), inclusive SSE e downloads, exceto `POST /api/login` e `GET /api/health`. Rota `/api` inexistente sem sessão também responde 401.
- Corpo JSON (`Content-Type: application/json`), no máximo 64 KB. Esquemas estritos: campos desconhecidos geram 400.
- Respostas de `/api` têm `Cache-Control: no-store`.
- Erro: sempre `{ "error": { "code": string, "message": string } }` (`ErrorResponseSchema`), sem stack. Códigos: `invalid_request` (400), `unauthorized` (401), `invalid_credentials` (401), `forbidden` (403), `not_found` (404), `conflict` (409), `payload_too_large` (413), `unsupported_media_type` (415), `rate_limited` e `too_many_attempts` (429), `internal_error` (500).
- Limite global de 300 requisições por minuto por IP.

## Sessão
Cookie `caca_session`: valor aleatório de 64 hex, `HttpOnly; SameSite=Strict; Path=/; Max-Age=28800` (8 h), `Secure` quando a requisição é HTTPS. O servidor guarda só o hash do id.

| Método e rota | Sessão | Corpo | Resposta |
|---|---|---|---|
| `GET /api/health` | não | - | `{ ok: true }` |
| `POST /api/login` | não | `LoginRequestSchema` `{ password }` | 200 `{ ok: true }` + cookie; 401 `invalid_credentials` (mensagem genérica); 429 `too_many_attempts` após 5 falhas em 15 min por IP |
| `POST /api/logout` | sim | `{}` ou vazio | 200 `{ ok: true }` e cookie apagado |
| `GET /api/session` | sim | - | 200 `SessionResponseSchema`: `{ ok: true }`, ou `{ ok: true, demo: true }` no modo de demonstração (`npm run demo`, dados sintéticos; o front deve exibir um aviso). 401 se não logado |

## Buscas
Uma busca por vez: `POST /api/searches` enquanto houver outra em andamento responde 409 `conflict`. A busca roda em tarefa assíncrona no servidor; o front acompanha por SSE e/ou consulta `GET /api/searches/current`.

| Método e rota | Entrada | Resposta |
|---|---|---|
| `POST /api/searches` | `CreateSearchRequestSchema` `{ url }` (https, até 2048; site ou `github.com/dono/repo`) | 202 `SearchSchema` (status `running`); 400 `invalid_request` com mensagem em português se a URL não for de site/repositório válido; 409 `conflict` |
| `GET /api/searches/current` | - | `SearchSchema` da busca atual/mais recente (404 se nenhuma) |
| `DELETE /api/searches/:id` | params `SearchIdParamsSchema` (`id` uuid) | 204; cancela se estiver rodando e apaga busca e leads; 404 se não existir |
| `POST /api/searches/:id/cancel` | `{}` | `SearchSchema` com status `canceled` (efeito imediato; os leads já verificados são mantidos); 404 |
| `GET /api/searches/:id/events` | - | SSE (`text/event-stream`), ver abaixo; 404 |
| `GET /api/searches/:id/leads` | - | `LeadsResponseSchema` `{ leads: Lead[] }` ordenados por score decrescente; 404 |
| `GET /api/searches/:id/export.csv` | - | CSV UTF-8 com BOM, separador `;`, CRLF, 7 colunas de `EXPORT_COLUMNS`; 404 |
| `GET /api/searches/:id/export.xlsx` | - | XLSX com as mesmas 7 colunas (planilha "Leads"); 404 |
| `POST /api/suppress` | `SuppressRequestSchema` `{ identifier }` | 200 `{ ok: true }` (grava só o HMAC de cada forma normalizada do identificador (e-mail, @usuário, URL de perfil, site/domínio; ver `docs/PRIVACIDADE.md`); leads já exportados não são alterados, buscas futuras o excluem) |

Exportação: todas as células são texto. Neutralização de fórmulas (CSV e XLSX): valor que comece (ignorando espaços) com `=`, `+`, `-` ou `@`, ou com tabulação, CR ou LF recebe o prefixo apóstrofo `'` (ex.: telefone `+55 11 4000-0000` sai `'+55 11 4000-0000`). Cabeçalhos exatos: `nome/username;rede social encontrada;post feito (link);email;telefone;endereço;localização`.

`Search.status`: `running` enquanto roda; `completed` (meta de leads atingida); `incomplete` (menos de `MIN_LEADS_TARGET` leads verificados: `reason` traz o número real e o motivo, e a exportação continua disponível); `failed` (ex.: URL sem conteúdo suficiente; `reason` explica); `canceled`.

Fluxo da busca: entende o produto, gera o perfil e roda rodadas sucessivas (consultas em PT e EN para 5 ângulos: demanda explícita, dor, gambiarra, troca, momento; depois sinônimos e público adjacente; janela de 12 e depois 24 meses). Continua depois de atingir a meta até 2 rodadas seguidas sem lead novo ou até um limite (`LIMIT_*`). Falha de uma fonte (limite de taxa, bloqueio) gera `warning` e a busca segue com as demais.

## Tipos principais
- `EXPORT_COLUMNS` (ordem exata): `nome/username`, `rede social encontrada`, `post feito (link)`, `email`, `telefone`, `endereço`, `localização`. `leadToExportRow(lead)` devolve os 7 valores nessa ordem.
- `Lead`: `id` (uuid), `username`, `network`, `postUrl` (https), `email`, `phone`, `address`, `location` (texto, vazio quando não houver fonte válida), `score` 0..100, `evidence { quote, url }`, `source` (`web|github|hackernews|stackexchange`), `postDate` (data ISO ou o texto `"data indisponível"`), `contactSources [{ field: 'email'|'phone'|'address', url }]`.
- `SearchStatus`: `queued | running | completed | incomplete | failed | canceled` (`incomplete` = menos de 20 leads verificados; `Search.reason` explica).
- `SearchProgress`: `phase` (etapa), `percent` 0..100, `leadCount`, `webSearches`, `llmCalls`, `tokens`, `elapsedSeconds`; opcionais: `candidates` (recebidos das fontes), `verified` (autor e trecho confirmados), `sources` (consultas por fonte: `web`, `github`, `hackernews`, `stackexchange`).
- `SearchLimits`: `maxLeads`, `maxWebSearches`, `maxMinutes`, `maxLlmCalls`, `maxTokens` (padrões 200, 60, 20, 150, 1500000).

## SSE (`GET /api/searches/:id/events`)
Cada mensagem: `event: <type>` e `data: <JSON de data>`. Tipos (`SearchEventSchema`, união discriminada por `type` com `data`):
- `progress` -> `SearchProgress`
- `lead_count` -> `{ count }`
- `warning` -> `{ code, message }` (ex.: fonte falhou; a busca continua)
- `done` -> `{ status, leadCount, reason? }` (encerra o fluxo; para `incomplete`, `reason` explica)
- `error` -> `{ code, message }` (encerra o fluxo)

Ao conectar, o servidor envia o último `progress`; se a busca já terminou, envia o evento final (`done`, ou `error` quando `failed`) e fecha. Há comentário de keep-alive a cada 15 s. Como a sessão é por cookie, use `EventSource` na mesma origem (envia o cookie sozinho).

## Front-end em desenvolvimento
O servidor serve `apps/web/dist` quando existir (com fallback para `index.html`). A CSP não permite scripts, estilos ou conexões fora de `'self'` (imagens: `'self'` e `data:`), então o front deve ser empacotado sem CDN, sem estilos/scripts inline e sem fontes externas.

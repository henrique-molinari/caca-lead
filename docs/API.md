# Contrato da API

Fonte de verdade dos tipos e esquemas: `packages/shared/src/schemas.ts` (Zod estrito, `import { ... } from '@caca-lead/shared'`). O front-end valida as respostas com os mesmos esquemas.

## Regras gerais
- O servidor escuta somente em `127.0.0.1:PORT` (padrão 8787). Requisições com `Host` diferente de `127.0.0.1:PORT`/`localhost:PORT` recebem 403.
- `Origin`, quando presente, precisa ser a mesma origem. Em POST/PUT/PATCH/DELETE é obrigatório `Origin` da mesma origem ou `Sec-Fetch-Site: same-origin` (navegadores enviam sozinhos); senão 403.
- Toda rota `/api` exige sessão (cookie `caca_session`), inclusive SSE e downloads, exceto `POST /api/login` e `GET /api/health`. Rota `/api` inexistente sem sessão também responde 401.
- Corpo JSON (`Content-Type: application/json`), no máximo 64 KB. Esquemas estritos: campos desconhecidos geram 400.
- Respostas de `/api` têm `Cache-Control: no-store`.
- Erro: sempre `{ "error": { "code": string, "message": string } }` (`ErrorResponseSchema`), sem stack. Códigos: `invalid_request` (400), `unauthorized` (401), `invalid_credentials` (401), `forbidden` (403), `not_found` (404), `payload_too_large` (413), `unsupported_media_type` (415), `rate_limited` e `too_many_attempts` (429), `not_implemented` (501), `internal_error` (500).
- Limite global de 300 requisições por minuto por IP.

## Sessão
Cookie `caca_session`: valor aleatório de 64 hex, `HttpOnly; SameSite=Strict; Path=/; Max-Age=28800` (8 h), `Secure` quando a requisição é HTTPS. O servidor guarda só o hash do id.

| Método e rota | Sessão | Corpo | Resposta |
|---|---|---|---|
| `GET /api/health` | não | - | `{ ok: true }` |
| `POST /api/login` | não | `LoginRequestSchema` `{ password }` | 200 `{ ok: true }` + cookie; 401 `invalid_credentials` (mensagem genérica); 429 `too_many_attempts` após 5 falhas em 15 min por IP |
| `POST /api/logout` | sim | `{}` ou vazio | 200 `{ ok: true }` e cookie apagado |
| `GET /api/session` | sim | - | 200 `{ ok: true }` (use para saber se está logado; 401 caso contrário) |

## Buscas (fase 2: hoje respondem 501 `not_implemented` após validar a entrada)
| Método e rota | Entrada | Resposta (fase 2) |
|---|---|---|
| `POST /api/searches` | `CreateSearchRequestSchema` `{ url }` (https, até 2048) | 201/202 `SearchSchema`; 409 se já houver busca em andamento |
| `GET /api/searches/current` | - | `SearchSchema` da busca atual/mais recente (404 se nenhuma) |
| `DELETE /api/searches/:id` | params `SearchIdParamsSchema` (`id` uuid) | 204; apaga busca e leads |
| `POST /api/searches/:id/cancel` | `{}` | `SearchSchema` com status `canceled` |
| `GET /api/searches/:id/events` | - | SSE (`text/event-stream`), ver abaixo |
| `GET /api/searches/:id/leads` | - | `LeadsResponseSchema` `{ leads: Lead[] }` ordenados por score |
| `GET /api/searches/:id/export.csv` | - | CSV UTF-8 (com BOM), 7 colunas de `EXPORT_COLUMNS`, fórmulas neutralizadas |
| `GET /api/searches/:id/export.xlsx` | - | XLSX com as mesmas colunas |
| `POST /api/suppress` | `SuppressRequestSchema` `{ identifier }` | 200 `{ ok: true }` (já implementado: grava só o HMAC do identificador normalizado) |

`id` inválido (não uuid) = 400, antes do 501.

## Tipos principais
- `EXPORT_COLUMNS` (ordem exata): `nome/username`, `rede social encontrada`, `post feito (link)`, `email`, `telefone`, `endereço`, `localização`. `leadToExportRow(lead)` devolve os 7 valores nessa ordem.
- `Lead`: `id` (uuid), `username`, `network`, `postUrl` (https), `email`, `phone`, `address`, `location` (texto, vazio quando não houver fonte válida), `score` 0..100, `evidence { quote, url }`, `source` (`web|github|hackernews|stackexchange`), `postDate` (data ISO ou o texto `"data indisponível"`), `contactSources [{ field: 'email'|'phone'|'address', url }]`.
- `SearchStatus`: `queued | running | completed | incomplete | failed | canceled` (`incomplete` = menos de 20 leads verificados; `Search.reason` explica).
- `SearchProgress`: `phase`, `percent` 0..100, `leadCount`, `webSearches`, `llmCalls`, `tokens`, `elapsedSeconds`.
- `SearchLimits`: `maxLeads`, `maxWebSearches`, `maxMinutes`, `maxLlmCalls`, `maxTokens` (padrões 200, 60, 20, 150, 1500000).

## SSE (`GET /api/searches/:id/events`)
Cada mensagem: `event: <type>` e `data: <JSON de data>`. Tipos (`SearchEventSchema`, união discriminada por `type` com `data`):
- `progress` -> `SearchProgress`
- `lead_count` -> `{ count }`
- `warning` -> `{ code, message }` (ex.: fonte falhou; a busca continua)
- `done` -> `{ status, leadCount, reason? }` (encerra o fluxo)
- `error` -> `{ code, message }` (encerra o fluxo)

Como a sessão é por cookie, use `EventSource` na mesma origem (envia o cookie sozinho).

## Front-end em desenvolvimento
O servidor serve `apps/web/dist` quando existir (com fallback para `index.html`). A CSP não permite scripts, estilos ou conexões fora de `'self'` (imagens: `'self'` e `data:`), então o front deve ser empacotado sem CDN, sem estilos/scripts inline e sem fontes externas.

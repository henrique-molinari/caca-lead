# SSRF: decisão e funcionamento

## Decisão: destinos arbitrários, sem lista fixa
O produto precisa abrir qualquer site ou repositório informado pelo usuário e as páginas citadas nas fontes de busca. Uma lista fixa de destinos (como no `ssrf.py` do kit) inviabilizaria isso. Por isso:
- `kind: 'page'` aceita qualquer nome DNS público, **mas** só depois de a validação do endereço passar, e respeitando `robots.txt`;
- `kind: 'api'` usa uma lista fixa de hosts oficiais (`api.github.com`, `hn.algolia.com`, `api.stackexchange.com`, `api.anthropic.com`), dispensa `robots.txt` e mantém todas as outras proteções;
- o risco residual de destino arbitrário é reduzido pela validação de IP em todos os saltos, e não por lista de nomes. Nenhuma variável de ambiente desliga ou relaxa essas proteções.

## Cliente único: `apps/server/src/net/safe-fetch.ts`
Toda URL externa (páginas, APIs, chamadas ao SDK da Anthropic via `asFetch()`) passa por `SafeFetchClient`. Nenhuma outra parte do código usa `fetch`, `http` ou `https` para destinos externos.

Proteções, em ordem:
1. URL: só `https` (`http` é promovido); sem usuário/senha; porta 443 (outras recusadas); máximo 2048 caracteres; **hosts que são IP são recusados** (a URL é normalizada pelo `new URL`, então `2130706433`, `0x7f.000.1`, octais e `[::1]` viram IP literal e caem aqui).
2. DNS por `Resolver` injetável. **Todos** os IPs resolvidos precisam ser públicos (`net/ip.ts`); um único IP interno recusa o destino (cobre DNS meio público, meio privado).
3. Bloqueados: `0.0.0.0/8`, `10/8`, `100.64/10` (CGNAT), `127/8`, `169.254/16` (metadata), `172.16/12`, `192.0.0/24`, `192.0.2/24`, `192.88.99/24`, `192.168/16`, `198.18/15`, `198.51.100/24`, `203.0.113/24`, multicast e reservados (`224/4`, `240/4`); IPv6: apenas `2000::/3` é aceito, e dele saem `2001::/23` (inclui Teredo), `2001:db8::/32`, `3fff::/20`; `::`, `::1`, `fc00::/7`, `fe80::/10`, `ff00::/8`, `::ffff:0:0/96` (vale o IPv4 embutido), NAT64 `64:ff9b::/96` e `64:ff9b:1::/48` (bloqueados por inteiro) e 6to4 `2002::/16` (vale o IPv4 embutido).
4. Conexão no IP validado (`host`=IP, `servername`=nome para SNI, cabeçalho `Host`=nome), com verificação TLS normal. Evita nova resolução (DNS rebinding).
5. Cada redirecionamento (máx. 5) passa de novo por todos os passos; credenciais (`Authorization`, `X-Api-Key`, `Cookie`) são removidas ao trocar de origem; em `kind: 'api'` o salto também precisa ser host oficial.
6. Tempo de conexão (10 s) e total (30 s); corpo limitado (2 MB, `Content-Length` e leitura em fluxo); anuncia `gzip, deflate`, decodifica em fluxo e aplica o limite de tamanho também DEPOIS da descompressão (anti zip bomb); qualquer outra codificação é recusada; `Content-Type` restrito por chamada (padrão: `text/html`, `application/json`, `text/plain`, `application/xhtml+xml`).
7. `robots.txt` (somente `kind: 'page'`): buscado pelo mesmo cliente, em cache por origem (1 h; 5 min quando falha). Grupo `CacaLead` ou `*`; maior correspondência vence; suporta `*` e `$`. 404/410 = permitido; 2xx que não é `text/plain` = sem regras; 401/403/5xx/timeout/erro = **não permitido**.

## Testes
`apps/server/test/ip.test.ts` (tabela de IPs) e `apps/server/test/safe-fetch.test.ts` (servidor HTTPS local com certificado autoassinado sintético gerado em memória com node:crypto (EC P-256, DER montado no teste), aceito só via opção `ca` do cliente de teste; nunca há `rejectUnauthorized: false`). Os parâmetros `ca`, `dial` e `allowedPorts` existem só no construtor, para teste; a aplicação usa os padrões.

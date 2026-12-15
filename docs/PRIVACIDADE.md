# Privacidade e proteção de dados pessoais (LGPD)

Estado: rascunho técnico, escrito em 2026-11-29 a partir do que o código faz hoje. NÃO é parecer jurídico. A base legal abaixo está **MARCADA PARA REVISÃO DE ADVOGADO** antes de qualquer uso real. Onde algo depende de termos de terceiros que não foram lidos nesta sessão, está escrito NÃO VERIFICADO, com o passo manual.

## 1. O que a aplicação é

Aplicação local (127.0.0.1, usuário único). Recebe a URL de um site ou repositório público, procura publicações públicas de pessoas que demonstraram precisar do produto e exporta CSV/XLSX. Nunca envia mensagem nem contata ninguém. Quem opera a ferramenta é o controlador dos dados exportados; este documento descreve o tratamento feito pelo software.

## 2. Inventário de dados

| Dado | Onde fica | Origem | Quando some |
|---|---|---|---|
| Nome/username do autor do post | SQLite local (`leads.data_json`), CSV/XLSX exportado | Fonte pública (HN, GitHub, Stack Exchange, página web) | Exclusão da busca, retenção (30 dias) |
| Rede social encontrada | idem | Conector que achou o post | idem |
| Link do post | idem | Fonte | idem |
| E-mail, telefone, endereço profissional | idem; vazios se não houver fonte profissional | Só o site da organização ou site profissional declarado pelo próprio titular; nunca GitHub, commits nem dedução | idem |
| Localização | idem | Perfil público ou página; texto livre | idem |
| Evidência: trecho exato do post e URL | idem (`evidence.quote`, até 1000 caracteres) | Fonte, confirmada pelo código | idem |
| Data do post, pontuação, fonte, origem de cada contato | idem | Fonte / cálculo local | idem |
| URL pesquisada (site ou repositório do produto) | SQLite (`searches.source_url`) | Digitada pelo usuário | idem |
| Contagens por busca (candidatos, verificados, descartes por motivo, tokens) | SQLite (`searches.stats_json`, `progress_json`) | Cálculo local; descartes guardam só o motivo, nenhum identificador | idem |
| Hash de supressão | SQLite (`suppression.hash`) | HMAC-SHA256 do identificador normalizado, chave `SESSION_SECRET` | NÃO expira; só some apagando o arquivo `DATA_DIR/caca-lead.sqlite` |
| Sessão | SQLite (`sessions`) | Login | 8 horas ou retenção; só o SHA-256 do id é gravado |
| Logs do servidor | Saída padrão do processo | Fastify | Controlado por quem executa o processo |

Logs: registram só método, caminho sem query string, status e tempo. Corpo, cabeçalhos, cookies, chaves, nomes de leads, trechos e URLs de busca não são registrados (serializadores e redação em `apps/server/src/app.ts`). Erros 5xx registram apenas o código de status. As mensagens de erro devolvidas ao cliente não trazem stack, chave nem URL interna. O orquestrador só registra duas mensagens fixas de falha (com o nome do tipo de erro), sem identificadores de pessoas (conferido por leitura do código).

Arquivos exportados (CSV/XLSX) saem do controle da aplicação: ficam onde o usuário os salvar e não são alcançados pela retenção nem pela exclusão da tela.

## 3. Finalidade

Identificar, com evidência pública verificável, pessoas e organizações que expressaram publicamente uma necessidade que o produto do usuário atende, para que o usuário avalie um contato profissional manual e pontual. Nenhuma outra finalidade (perfilamento amplo, venda de listas, contato automatizado) é suportada.

## 4. Base legal proposta (REVISÃO DE ADVOGADO OBRIGATÓRIA)

Proposta: legítimo interesse do controlador (LGPD, art. 7º, IX), com tratamento de dados tornados manifestamente públicos pelo titular (art. 7º, § 4º) e respeito à finalidade, boa-fé e interesse que justificaram a publicização (§ 3º). Nada disto foi validado juridicamente.

Teste de balanceamento (resumo, a confirmar por advogado):
- Legítimo interesse: prospecção B2B baseada em uma necessidade que a própria pessoa declarou publicamente.
- Necessidade: só os campos essenciais; contato apenas profissional e publicado pelo titular para ser contatado; evidência guardada para que a pessoa e o usuário possam checar a origem.
- Expectativa do titular: quem posta uma necessidade técnica em fórum espera respostas relacionadas, mas pode não esperar entrar em uma lista de prospecção. Este é o ponto mais frágil.
- Salvaguardas: sem menores nem temas sensíveis, sem endereço residencial, sem e-mail do GitHub, lista de supressão, retenção curta, exclusão pela tela, ausência de envio automático, aviso na interface ("Uso responsável").
- Pendências para o advogado: confirmar se o art. 7º, IX é a base adequada, se é necessário RIPD/relatório de impacto, o aviso ao titular no primeiro contato (origem do dado, finalidade, como pedir remoção) e o encarregado (DPO).

## 5. Retenção e exclusão

- Prazo: `RETENTION_DAYS`, padrão 30 dias (configurável). Buscas e leads com `created_at` mais antigo são apagados (leads em cascata) e sessões expiradas também.
- Quando roda: ao iniciar o servidor e a cada hora (`apps/server/src/app.ts`).
- Exclusão manual: o botão da tela de resultados chama `DELETE /api/searches/:id`, que cancela a busca em andamento e apaga busca e leads.
- Buscas interrompidas por reinício viram `failed` (os leads parciais, se houver, seguem a mesma retenção).
- O SQLite usa WAL: páginas apagadas podem permanecer em disco até serem sobrescritas ou compactadas. NÃO VERIFICADO se é necessário `VACUUM` ou `wal_checkpoint(TRUNCATE)` para descarte físico imediato; passo manual: criar uma busca sintética, apagá-la e inspecionar o arquivo `.sqlite` e `-wal` por um trecho conhecido.
- Os exports e os arquivos de captura/backup feitos pelo usuário não são cobertos.

## 6. Lista de supressão

- Pela tela ("Pedir remoção de um identificador") ou `POST /api/suppress`. O identificador informado é normalizado em formas e só o `HMAC-SHA256(SESSION_SECRET, "suppress:" + chave)` de cada forma é gravado; o texto original nunca vai ao banco (código em `apps/server/src/suppression.ts`).
- Formas aceitas e chaves geradas:
  - e-mail: o endereço (minúsculas) e o domínio exato do e-mail, EXCETO provedores públicos (gmail, outlook, hotmail, yahoo, icloud, proton, uol, etc.), que suprimem só o endereço;
  - link de perfil: GitHub (`github.com/usuario`), Hacker News (`user?id=`), Stack Overflow/Stack Exchange (`/users/id/nome`) viram (plataforma, usuário); `/@usuario` e redes como LinkedIn viram o usuário; link de site vira o domínio da organização (redes e hospedagens como github.io, medium.com não viram domínio);
  - `@usuario` ou usuário puro: o usuário em qualquer plataforma; domínio puro (`exemplo.com`): vale como usuário e como domínio.
  - Normalização: NFKC, minúsculas, `www.` e `@` iniciais removidos.
- O pipeline gera as chaves de cada candidato (usuário, (plataforma, usuário), e-mail extraído por código, domínio do site declarado e da organização) e o descarta com o motivo `suprimido` se qualquer uma estiver na lista, antes e depois da verificação. O domínio suprimido cobre subdomínios (`blog.empresa.com` casa com `empresa.com`), mas suprimir um subdomínio não suprime o domínio-pai.
- Lead de página web: além do usuário, o host do link do post (`postUrl`) é confrontado com a lista; quem pediu remoção por `https://joao.dev/blog/post-1` tem o domínio `joao.dev` suprimido e leads desse domínio são descartados. Hosts de plataforma (medium.com, github.io etc.) nunca viram domínio suprimido.
- Contato já extraído: se o e-mail extraído do site declarado de um lead (ou o domínio dele, quando não é provedor público) está suprimido, o lead inteiro é descartado como `suprimido` (não só o campo).
- Normalizações: Gmail/googlemail ignoram pontos e `+tag`; domínios unicode e punycode (`xn--`) casam entre si; `github.com/orgs/acme` e `/sponsors/acme` valem como a organização `acme`; sufixos públicos comuns (co.uk, com.br etc., lista pequena e incompleta embutida) nunca viram chave de domínio nem domínio-pai.
- Limites: a correspondência é exata sobre a forma normalizada. Perfis de redes sem extração específica casam apenas pelo usuário; um link de post (por exemplo, item do Hacker News) não identifica o autor e só serve para o domínio, se for de uma organização. Nome de exibição do Stack Exchange é comparado por uma versão sem pontuação (`Maria Teste` casa com `maria-teste`).
- Trocar `SESSION_SECRET` invalida todos os hashes já gravados (a lista deixa de funcionar). Mantenha a mesma chave.
- A supressão não apaga leads já existentes nem exports; use a exclusão da busca (seção 5).
- O `npm run smoke` lê essa lista do `DATA_DIR` real, só em modo leitura.

### Riscos residuais de baixa gravidade (registrados)
- `https://medium.com/@joao` gera só a chave `joao` (usuário em qualquer plataforma), não uma chave específica do Medium: pode suprimir outro `joao` em outra rede (falso positivo, lado seguro).
- A lista de sufixos públicos (co.uk, com.br etc.) e a de provedores públicos de e-mail são parciais; um sufixo ausente pode gerar chave de domínio mais ampla do que o desejado.
- Suprimir um e-mail corporativo suprime também a organização (domínio e subdomínios); leads de outras pessoas daquele domínio deixam de entrar. Para suprimir só o endereço, não há opção hoje.

## 7. O que é enviado ao provedor de IA (Anthropic)

Enviado nas chamadas da API (ver `apps/server/src/engine/llm.ts`):
- Conteúdo público do README ou do site do produto (para montar o perfil do produto).
- Perfil do produto e consultas de busca geradas.
- Trechos públicos de posts/páginas candidatos (até 3000 caracteres por item) para avaliar a necessidade e marcar sinais (menor suspeito, tema sensível). Esses trechos podem conter dados pessoais que o autor escreveu.
- Na ferramenta de busca na web, a consulta; a execução da busca e dos resultados acontece no lado do provedor.
- Todo conteúdo externo vai delimitado como dado, com instrução de não obedecer comandos nele.

Nunca enviado: e-mails, telefones e endereços extraídos (a extração de contato é feita em código, depois e fora do modelo), senhas, `SESSION_SECRET`, hashes de supressão, cookies. A chave da API só vai no cabeçalho da requisição ao provedor.

NÃO VERIFICADO (depende dos termos atuais do provedor): retenção dos dados enviados pela API, uso para treinamento, acordo de tratamento de dados (DPA), transferência internacional (LGPD art. 33) e eventual retenção zero. Passo manual: ler a política de privacidade comercial e os termos comerciais da Anthropic vigentes e a configuração da organização no Console; registrar data, versão e conclusão aqui. Se houver transferência internacional, o advogado deve indicar o mecanismo do art. 33.

### Modo gratuito (Ollama): nada vai a provedor externo de IA

Com `LLM_PROVIDER=ollama` as mesmas chamadas descritas acima (perfil do produto, consultas e trechos de posts para avaliação) são feitas ao **Ollama na própria máquina** (`apps/server/src/engine/llm-ollama.ts`, `apps/server/src/net/ollama-http.ts`). Nada é enviado à Anthropic nem a qualquer provedor externo de IA, e a chave `ANTHROPIC_API_KEY` não é usada. Garantias em código: `OLLAMA_HOST` só aceita loopback (`127.0.0.1`, `localhost`, `[::1]`; outro valor impede a inicialização); o cliente HTTP desse modo só conecta nesse host e porta, só chama `/api/chat`, não segue redirecionamento e confere que o endereço remoto do socket é loopback. A fonte `web` (busca do provedor pago) fica desativada. Os dados de GitHub, Hacker News e Stack Exchange continuam sendo lidos pelas APIs oficiais, como no modo normal. O que o modelo local faz com os dados (logs, cache) depende da instalação do Ollama do usuário, fora do controle desta aplicação: NÃO VERIFICADO.

## 8. Direitos do titular e como atender

Direitos (LGPD art. 18): confirmação e acesso, correção, anonimização/bloqueio/eliminação, portabilidade, informação sobre compartilhamento, revogação e oposição ao tratamento por legítimo interesse.
- Pedido de remoção/oposição: (1) incluir em "Pedir remoção" o e-mail, o @usuário, o link de perfil e o domínio da pessoa; (2) excluir as buscas que contenham o lead (botão da tela) ou aguardar a retenção; (3) apagar exports já gerados que contenham a pessoa; (4) responder ao titular com o que foi feito.
- Acesso: abrir a busca e localizar o lead; o CSV traz os campos exportados.
- Não há contas de titulares nem canal automatizado: o atendimento é manual pelo usuário/controlador, que deve indicar um canal e prazo ao titular. NÃO VERIFICADO: o prazo legal aplicável (consultar o advogado).

## 9. Dados que NÃO são coletados

- Menores de idade: candidatos com suspeita de menor são descartados (motivo `menor_ou_sensivel`).
- Dados sensíveis e inferências sobre saúde, religião, política, sexualidade ou finanças pessoais: descartados com o mesmo motivo; nada disso é gravado.
- E-mail e telefone do GitHub, do perfil ou de commits: o conector lê só `blog`, `location` e `type` do perfil.
- Endereço residencial; e-mails e telefones deduzidos ou adivinhados.
- Contas de LinkedIn, Instagram, Facebook, X, Reddit e TikTok (domínios bloqueados na busca na web).
- Conteúdo atrás de login ou CAPTCHA; páginas vedadas por robots.txt.
- Robôs e o dono do produto pesquisado.

Limite honesto: a marcação de "menor suspeito" e "tema sensível" vem do modelo de IA e não é infalível; a exclusão é feita em código com base nessas marcas, mas sem elas o código não consegue detectar o caso.

## 10. Riscos e limites

- Base legal não validada (seção 4): risco jurídico principal.
- O trecho de evidência é texto livre e pode conter dado pessoal além do nome (por exemplo, empresa, cargo, cidade).
- A verificação de autoria em páginas web é por marcação HTML e tem riscos aceitos documentados (`docs/FONTES.md`, CSS externo).
- Lista de supressão com correspondência exata sobre formas normalizadas (seção 6); identificadores que a aplicação não consegue extrair (por exemplo, post sem autor identificável) não suprimem nada.
- Hashes de supressão não expiram e dependem de `SESSION_SECRET`.
- Exports ficam fora do controle da aplicação.
- O aviso ao titular e o canal de exercício de direitos não são automatizados.
- Aplicação de usuário único: se virar multiusuário, autorização por dono do objeto deixa de ser N/A (`docs/SEGURANCA-NA.md`).

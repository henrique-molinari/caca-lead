# Caça-Lead

**Informe o site ou o repositório público do seu produto e receba leads que disseram, em público, que precisam dele, cada um com o autor e o trecho confirmados na fonte, prontos para exportar em CSV ou XLSX.**

![Node.js >=24](https://img.shields.io/badge/Node.js-%3E%3D24-339933?logo=nodedotjs&logoColor=white)
![TypeScript 6.0.3](https://img.shields.io/badge/TypeScript-6.0.3-3178C6?logo=typescript&logoColor=white)
![React 19.3.1](https://img.shields.io/badge/React-19.3.1-61DAFB?logo=react&logoColor=black)
![Fastify 5.12.8](https://img.shields.io/badge/Fastify-5.12.8-000000?logo=fastify&logoColor=white)
![Vite 8.3.8](https://img.shields.io/badge/Vite-8.3.8-646CFF?logo=vite&logoColor=white)

Os selos mostram apenas versões lidas dos `package.json`. Não há selo de CI (nenhum CI roda ainda: o projeto não tem remoto) nem de licença (o dono ainda vai definir a licença; ver [Licença e créditos](#10-contribuir-créditos-e-licenças)).

## Índice
1. [Visão geral e funcionalidades](#1-visão-geral-e-funcionalidades)
2. [Como funciona](#2-como-funciona)
3. [Início rápido](#3-início-rápido)
4. [Configuração](#4-configuração)
5. [Uso passo a passo](#5-uso-passo-a-passo)
6. [Scripts, testes e estrutura de pastas](#6-scripts-testes-e-estrutura-de-pastas)
7. [Segurança, privacidade e LGPD](#7-segurança-privacidade-e-lgpd)
8. [Solução de problemas](#8-solução-de-problemas)
9. [Limitações, próximos passos e versões de runtime](#9-limitações-próximos-passos-e-versões-de-runtime)
10. [Contribuir, créditos e licenças](#10-contribuir-créditos-e-licenças)

---

## 1. Visão geral e funcionalidades

![Tela de resultados da demonstração, com 32 leads fictícios, aviso de uso responsável e as 7 colunas exportáveis](docs/img/03-resultados.png)

*Tela de resultados no modo de demonstração. Dados fictícios (a faixa "DADOS FICTÍCIOS" aparece na própria interface).*

O Caça-Lead é uma aplicação web **local** (usuário único, escuta só em `127.0.0.1`). Você informa a URL de um site ou de um repositório público do GitHub. A aplicação entende o produto, procura publicações públicas de pessoas que expressaram uma necessidade que ele atende, **verifica no código** que o autor e o trecho existem na fonte e entrega a lista com pontuação e, quando existirem, contatos profissionais publicados pelo próprio titular.

Princípio central: **o modelo de IA propõe; o código verifica.** Um lead só existe se o código buscou a fonte e confirmou nela o autor e o trecho de evidência. Nada é inventado, e a aplicação nunca envia mensagem nem contata ninguém.

Funcionalidades:
- Busca em quatro fontes: web (ferramenta `web_search` da Anthropic, com a página obtida de novo e verificada), GitHub (issues e, com token, discussões), Hacker News (Algolia) e Stack Exchange. Detalhes em [docs/FONTES.md](docs/FONTES.md).
- Cinco ângulos de busca (demanda explícita, dor, gambiarra, troca, momento), consultas em português e inglês, em rodadas sucessivas.
- Meta mínima de 20 leads verificados por busca (`MIN_LEADS_TARGET`). Se as fontes se esgotarem antes, a aplicação mostra o número real e o motivo (busca **incompleta**); ela não afrouxa a verificação para chegar à meta.
- Pontuação de 0 a 100 determinística (o modelo só dá notas de 0 a 5; o código calcula), deduplicação e descarte de menores e de temas sensíveis.
- Contatos extraídos por código, só do site declarado no perfil público do próprio lead.
- Exportação em CSV e XLSX com neutralização de fórmulas.
- Progresso ao vivo (SSE), cancelamento, exclusão da busca, lista de supressão e retenção automática (padrão 30 dias).
- Limites de gasto configuráveis por busca (leads, buscas na web, minutos, chamadas ao modelo e tokens).
- **Demonstração sem chave**: `npm run demo` sobe o mesmo servidor com fontes e modelo sintéticos.

## 2. Como funciona

### Arquitetura

```mermaid
flowchart LR
    U["Navegador<br/>web React + Vite"] -->|"HTTP e SSE em 127.0.0.1<br/>cookie de sessão"| S["Servidor Fastify<br/>auth, rotas, exportação"]
    S --> DB[("SQLite local<br/>node:sqlite")]
    S --> O["Orquestrador da busca"]
    O --> SF["safe-fetch<br/>cliente HTTP anti-SSRF"]
    O --> LLM["Cliente do modelo"]
    SF --> W["Conector web<br/>páginas públicas"]
    SF --> G["Conector GitHub"]
    SF --> H["Conector Hacker News"]
    SF --> X["Conector Stack Exchange"]
    LLM -->|"via safe-fetch"| A["API da Anthropic<br/>modelo e web_search"]
```

Todo acesso a destino externo passa pelo `safe-fetch` ([docs/SSRF.md](docs/SSRF.md)), inclusive as chamadas ao SDK da Anthropic. O front-end é servido pelo próprio servidor (`apps/web/dist`) e não usa CDN.

### Fluxo de uma busca

```mermaid
flowchart TD
    A["URL do site ou repositório"] --> B["Entender o produto<br/>perfil do cliente ideal"]
    B --> C["Gerar consultas nos 5 ângulos<br/>demanda, dor, gambiarra, troca, momento"]
    C --> D["Coletar candidatos nas fontes<br/>web, GitHub, HN, Stack Exchange"]
    D --> T["Triagem barata em código<br/>robô, dono do produto, supressão"]
    T -->|"reprovado"| X["Descartar<br/>só o motivo é guardado"]
    T -->|"passou"| E["Verificação em código<br/>autor e trecho existem na fonte?"]
    E -->|"não"| X
    E -->|"sim"| S["Sinais do modelo e descarte<br/>de menor, tema sensível e supressão"]
    S -->|"reprovado"| X
    S -->|"passou"| F["Pontuação 0 a 100<br/>entra com 50 ou mais e sinal com trecho"]
    F --> R["Nova checagem de supressão<br/>pelo domínio do site declarado"]
    R --> G["Contatos por código<br/>só o site declarado no perfil do lead"]
    G --> M["Descarta se o e-mail extraído<br/>estiver suprimido"]
    M --> H["Deduplicação"]
    H --> I{"Meta de 20 leads<br/>atingida?"}
    I -->|"não, e ainda há rodada e limite"| C
    I -->|"sim: continua até 2 rodadas sem lead novo ou limite"| C
    I -->|"fim: limite, esgotamento ou rodadas"| J["Resultado: completa ou incompleta,<br/>com o motivo"]
    J --> K["Exportar CSV ou XLSX"]
```

Regras das rodadas (conferidas em `apps/server/src/engine/orchestrator.ts`): cada rodada gera 4 consultas por ângulo; o foco alterna entre principal, sinônimos e público adjacente, com janela de 12 meses nas três primeiras rodadas e de 24 meses depois (posts de 12 a 24 meses têm o critério "momento" limitado; acima de 24 meses são descartados). A busca para ao atingir um limite (`LIMIT_*`), ao esgotar as fontes (duas rodadas seguidas sem lead novo, depois de um mínimo de rodadas) ou ao chegar ao máximo de rodadas. Contrato completo em [docs/API.md](docs/API.md).

## 3. Início rápido

### Pré-requisitos

| Ferramenta | Versão | Observação |
|---|---|---|
| Node.js | 24 ou superior (`engines.node >=24`) | Usa `node:sqlite`, embutido no Node 24 |
| npm | 11 | Vem com o Node 24 |
| Git | qualquer recente | Testado com 2.53 |

Desenvolvido e testado em Windows 11 (PowerShell e Git Bash) com Node 24.19.0 e npm 11.17.0. **WSL2 (Ubuntu): NÃO VERIFICADO.** Os comandos abaixo são os mesmos do Linux e devem funcionar, mas não foram executados em WSL2. Se usar WSL2, mantenha o projeto no sistema de arquivos do Linux (por exemplo `~/`) e não em `/mnt/c`.

O projeto ainda não tem remoto no GitHub. Obtenha o código clonando a pasta local do dono (ou o remoto que ele criar) e entre na pasta `caca-lead`.

### Demonstração sem chave (recomendado para começar)

Não precisa de `.env`, de chave nem de rede externa. Os dados são fictícios.

**Windows (PowerShell)**
```powershell
npm ci --ignore-scripts
npm run build
npm run demo
```

**WSL2 / Ubuntu (NÃO VERIFICADO)**
```bash
npm ci --ignore-scripts
npm run build
npm run demo
```

O comando imprime o endereço (`http://127.0.0.1:8787`) e uma **senha de demonstração gerada a cada execução**. Abra o endereço, entre com essa senha e informe qualquer URL `https` (por exemplo `https://exemplo.invalid/produto`) para ver uma busca completa. A URL `https://exemplo.invalid/pouco` produz uma busca incompleta (menos de 20 leads). O banco da demonstração fica em memória. Para outra porta: `$env:PORT=8788; npm run demo` (PowerShell) ou `PORT=8788 npm run demo` (bash).

### Uso real

1. Crie o arquivo `.env` na raiz a partir de `.env.example` e preencha as variáveis obrigatórias ([seção 4](#4-configuração)).
2. Compile e inicie:

```powershell
npm ci --ignore-scripts
npm run build
npm start
```

3. Abra `http://127.0.0.1:8787` (ou a porta definida em `PORT`) e entre com `APP_PASSWORD`.

Para desenvolver com recarga automática, rode em dois terminais `npm run dev` (servidor) e `npm run dev -w apps/web` (Vite, com proxy para o servidor).

### Modo gratuito (Ollama)

Roda **100% de graça e sem tokens pagos**: o modelo de IA é local, via [Ollama](https://ollama.com), e **nenhum conteúdo é enviado a provedor externo de IA**. Não precisa de `ANTHROPIC_API_KEY`.

1. Instale o Ollama (Windows):
   ```powershell
   winget install Ollama.Ollama
   ```
2. Baixe o modelo (uma vez; o padrão é o `qwen2.5:7b-instruct`, que pede alguns GB de disco e de memória):
   ```powershell
   ollama pull qwen2.5:7b-instruct
   ```
3. Deixe o Ollama rodando (o aplicativo do Ollama abre sozinho; ou rode `ollama serve` em outro terminal). Ele escuta em `http://127.0.0.1:11434`.
4. No `.env` (veja o passo manual abaixo), **sem** `ANTHROPIC_API_KEY`:
   ```
   LLM_PROVIDER=ollama
   LLM_MODEL=qwen2.5:7b-instruct
   APP_PASSWORD=...     # obrigatória, 15+ caracteres
   SESSION_SECRET=...   # obrigatório, 32+ caracteres
   ```
   `LLM_MODEL` e `OLLAMA_HOST` são opcionais (padrões: `qwen2.5:7b-instruct` e `http://127.0.0.1:11434`).
5. `npm run build`, `npm start` e abra `http://127.0.0.1:8787`. `npm run smoke -- <url>` também funciona neste modo.

**Passo manual do dono: `.env.example`.** O agente não edita esse arquivo. Acrescente você mesmo estas linhas (todas opcionais; `ANTHROPIC_API_KEY` deixa de ser obrigatória quando `LLM_PROVIDER=ollama`):

```
# Provedor de IA: anthropic (padrão, pago) ou ollama (gratuito, modelo local)
LLM_PROVIDER=
# Só com ollama: endereço do Ollama. DEVE ser da própria máquina (127.0.0.1, localhost ou [::1]); outros são recusados
OLLAMA_HOST=
# Com ollama, o padrão é qwen2.5:7b-instruct; com anthropic, claude-sonnet-5-5
LLM_MODEL=
```

**O que muda neste modo (limitações honestas):**
- **Tempos medidos (RTX 3050 Ti 4 GB, 32 GB de RAM, `qwen2.5:7b-instruct`, código desta versão)**: avaliar um lote de 6 posts leva cerca de 6,5 s (antes eram 28 a 47 s); montar o perfil leva cerca de 10 a 20 s; as consultas são geradas numa chamada por rodada (cerca de 4 s). Os padrões com `LLM_PROVIDER=ollama` ficam mais folgados (`LIMIT_MAX_MINUTES=60`, `LIMIT_MAX_LLM_CALLS=400`, `SEARCH_CONCURRENCY=2`); todos continuam editáveis por variável.
- **Modelo recomendado: `qwen2.5:7b-instruct`** (o padrão). Em 12 posts sintéticos (6 com pedido real e 6 sem) ele concordou em 11 de 12. O `qwen2.5:3b-instruct` é 2 a 5 vezes mais rápido (1 a 3 s por lote de 6), mas concordou em só 7 de 12 (perde 4 dos 6 pedidos reais): serve se velocidade importar mais que achar leads. Para trocar de modelo, descarregue o atual antes (`ollama stop qwen2.5:7b-instruct`), porque o app mantém o modelo na memória por 30 minutos e, em GPU de 4 GB, o outro modelo fica esperando na fila.
- **Resultados reais medidos (sem `GITHUB_API_TOKEN`, 20 minutos por busca, só contagens)**:
  - repositório WeasyPrint, medição do dono antes desta versão: 5 leads em 30 minutos, 30 chamadas ao modelo (cerca de 60 s cada), 1 rodada;
  - o mesmo repositório com a versão intermediária: 16 leads em 20 minutos, todos do GitHub (Hacker News e Stack Exchange deram 0 por usarem frases longas);
  - site `weasyprint.org`, versão ANTES da correção D1 (nota do modelo inflada): 51 leads em 20 minutos. **Esse número não vale mais**;
  - site `weasyprint.org` com o código corrigido (pontuação rigorosa): **8 leads** (4 GitHub e 4 Hacker News) em 12 minutos, 26 chamadas ao modelo, 2 rodadas, status `incomplete` por tempo. Uma execução de 60 minutos (o padrão do modo Ollama) NÃO foi medida: NÃO VERIFICADO se chega a 20 leads;
  - o mesmo site depois da correção do revisor (nota do modelo >= 3, indício obrigatório, evidência fixa): **12 leads** em 12 minutos (todos Hacker News; o Stack Exchange bateu na cota diária sem chave), `incomplete`, 26 chamadas ao modelo. O 51 acima foi medido antes dessa correção e inflava notas; use 12 em 12 minutos como referência conservadora;
  - repositório WeasyPrint com esta versão: NÃO coletado.
  Os resultados dependem do produto e do dia; não são garantia. O gargalo sem token é a cota do GitHub (ver abaixo), não o modelo.
- **Contatos continuam vazios na maioria**: nos leads do site de teste, e-mail, telefone e endereço vieram vazios (0 de 8 na medição corrigida; 0 de 51 na anterior) e a localização só em 4 de 8, porque só se usa contato publicado pelo próprio titular em site profissional declarado no perfil, e Hacker News e Stack Exchange não trazem isso. O app não deduz nem completa contato.
- **Menos leads**: modelos pequenos erram mais ao julgar. Quando o modelo devolve JSON inválido, o código pede correção até 2 vezes; para as consultas de busca, se continuar inválido, usa consultas determinísticas (modelos de frase em português e inglês montados só com palavras do próprio produto). Nenhuma verificação é afrouxada: autor e trecho continuam conferidos na fonte pelo código, e o que não passa é descartado. Se as fontes se esgotarem abaixo de 20, a busca termina "incompleta" com o número real e o motivo.
- **Sem fonte web**: a busca na web é uma ferramenta do provedor pago; no modo Ollama a fonte `web` fica desativada (a interface mostra um aviso informativo, não um erro). Seguem GitHub, Hacker News e Stack Exchange.
- **Somente loopback**: `OLLAMA_HOST` fora da própria máquina é recusado na inicialização, para que nenhum texto analisado chegue a terceiros. O Ollama é acessado por um cliente restrito a esse host e porta (não pelo cliente anti-SSRF geral, que continua recusando endereços privados).
- Se o Ollama estiver parado ou o modelo não tiver sido baixado, a busca falha na hora com a instrução de correção em português (`ollama serve` ou `ollama pull <modelo>`).
- Testado só com um servidor Ollama FALSO (sintético). **NÃO VERIFICADO com um Ollama e um modelo reais**: aceitação do esquema JSON em `format`, qualidade das respostas do `qwen2.5:7b-instruct` e tempos. Para verificar: siga os passos acima e rode `npm run smoke -- https://github.com/<dono>/<repositório>`.


## 4. Configuração

O servidor lê o `.env` da pasta onde é iniciado, sem sobrescrever variáveis já definidas no ambiente. Valor vazio equivale a não definido. Se uma obrigatória faltar ou for inválida, o servidor **não inicia** e imprime só os nomes das variáveis. Fonte: `apps/server/src/config.ts`.

| Variável | Obrigatória | Padrão | Descrição |
|---|---|---|---|
| `LLM_PROVIDER` | não | `anthropic` | `anthropic` (pago) ou `ollama` ([modo gratuito](#modo-gratuito-ollama)) |
| `ANTHROPIC_API_KEY` | sim, com `LLM_PROVIDER=anthropic` | nenhum | Chave da API da Anthropic (não usada no modo `ollama`) |
| `APP_PASSWORD` | sim | nenhum | Senha de acesso à aplicação, **mínimo 15 caracteres** |
| `SESSION_SECRET` | sim | nenhum | Segredo de 32 ou mais caracteres; assina também os hashes da lista de supressão |
| `GITHUB_API_TOKEN` | não | ausente | Token do GitHub; sem ele a busca no GitHub usa limites menores e ignora discussões |
| `STACKEXCHANGE_KEY` | não | ausente | Chave do Stack Exchange; aumenta a cota diária |
| `LLM_MODEL` | não | `claude-sonnet-5-5` (`qwen2.5:7b-instruct` com `ollama`) | Modelo usado nas chamadas de IA |
| `OLLAMA_HOST` | não | `http://127.0.0.1:11434` | Endereço do Ollama; **só loopback** (`127.0.0.1`, `localhost`, `[::1]`), `http`, sem caminho; outro valor impede a inicialização |
| `PORT` | não | `8787` | Porta em `127.0.0.1` (1 a 65535) |
| `DATA_DIR` | não | `data` | Pasta do banco SQLite (`caca-lead.sqlite`) |
| `RETENTION_DAYS` | não | `30` | Dias até apagar buscas e leads |
| `LIMIT_MAX_LEADS` | não | `200` | Máximo de leads por busca |
| `LIMIT_MAX_WEB_SEARCHES` | não | `60` | Máximo de buscas na web por busca |
| `LIMIT_MAX_MINUTES` | não | `20` (`60` com `ollama`) | Tempo máximo por busca, em minutos |
| `LIMIT_MAX_LLM_CALLS` | não | `150` (`400` com `ollama`) | Máximo de chamadas ao modelo por busca |
| `LIMIT_MAX_TOKENS` | não | `1500000` | Máximo de tokens por busca |
| `MIN_LEADS_TARGET` | não | `20` | Meta mínima de leads verificados; abaixo disso a busca é "incompleta" |
| `SEARCH_CONCURRENCY` | não | `4` (`2` com `ollama`) | Consultas em paralelo |

### Como obter as chaves

- **`ANTHROPIC_API_KEY`**: crie uma chave no Console da Anthropic (https://platform.claude.com). Use uma chave dedicada a este projeto, com teto de gasto. O custo vem dos tokens e das buscas na web: **confira os preços atuais no console do provedor** (este README não informa valores) e use os `LIMIT_*` como teto de gasto por busca. A ferramenta de busca na web precisa estar habilitada para a sua organização no Console; se estiver desabilitada, a documentação do provedor indica que a API responde 400 e o código trata isso como fonte web indisponível (comportamento baseado na documentação, NÃO VERIFICADO contra a API real; ver [docs/FONTES.md](docs/FONTES.md) e [Solução de problemas](#8-solução-de-problemas)).
- **`GITHUB_API_TOKEN`** (opcional, **muito recomendado**): sem token a API do GitHub limita a 60 requisições por hora (e poucas buscas por minuto), e cada candidato verificado gasta uma requisição: a busca bate no limite (`fonte_github_rate_limited`) depois de poucas dezenas de candidatos. Com token gratuito o limite sobe (a documentação do GitHub informa 5.000 por hora; valores exatos NÃO reverificados aqui). Como obter, sem custo e **sem nenhum escopo**: GitHub, avatar, Settings, Developer settings, Personal access tokens, **Fine-grained tokens**, Generate new token; dê um nome, escolha a validade, em Repository access marque **Public repositories (read-only)**, deixe **todas as permissões em branco**, gere e copie o valor (aparece uma vez). Cole no `.env` como `GITHUB_API_TOKEN=...` (documentação: https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens). O app só lê dados públicos e só envia o token a `api.github.com`; com token ele também consulta discussões. Nunca versione nem cole o token em issues, logs ou prompts.
- **`STACKEXCHANGE_KEY`** (opcional): registre um aplicativo no Stack Apps (https://stackapps.com; documentação da API: https://api.stackexchange.com/docs; o caminho exato do cadastro não foi conferido nesta sessão). Os valores exatos de cota não foram verificados (NÃO VERIFICADO, ver [docs/FONTES.md](docs/FONTES.md)).
- **`SESSION_SECRET`**: gere um valor aleatório de 64 caracteres hexadecimais:
  ```
  node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
  ```
  Guarde-o: **trocar o `SESSION_SECRET` invalida a lista de supressão já gravada.**
- **`APP_PASSWORD`**: escolha uma senha de **no mínimo 15 caracteres**. Quem tinha senha de 12 a 14 caracteres precisa trocá-la, ou o servidor recusa a inicialização.

Nunca versione o `.env` (ele está no `.gitignore`) nem cole chaves em issues, logs ou prompts.

### Passo manual do dono: comentário do `.env.example`

O arquivo `.env.example` é bloqueado ao agente que preparou este repositório, então ele **não foi alterado**. Atualize você mesmo o comentário da linha de `APP_PASSWORD` para dizer que ela exige **no mínimo 15 caracteres** (hoje o comentário pode ainda citar um mínimo menor). O código já exige 15 desde o commit `0d2bd47`.

## 5. Uso passo a passo

**1. Entrar.** Abra o endereço e informe a senha (`APP_PASSWORD`, ou a senha impressa pela demonstração). Após 5 falhas seguidas o login é bloqueado de forma progressiva (1 min, depois 2, 4, 8, até 15 min).

![Tela de login](docs/img/01-login.png)

**2. Informar a URL.** Cole a URL do site ou de um repositório público do GitHub (`https://github.com/dono/repositorio`) e clique em **Buscar leads**. Só uma busca roda por vez. Acompanhe o progresso (etapa e porcentagem, leads verificados, fontes consultadas, candidatos, verificados e tempo) e use **Cancelar** se quiser; os leads já verificados são mantidos.

**3. Ver os resultados.** A busca termina como concluída (meta atingida) ou incompleta. Leads vêm ordenados por pontuação. Campos sem fonte válida aparecem como "—".

![Resultados da busca (dados fictícios)](docs/img/03-resultados.png)

**4. Busca incompleta.** Significa que foram verificados menos leads que a meta (`MIN_LEADS_TARGET`, padrão 20). A faixa de aviso traz o número real e o motivo (por exemplo, limite de leads, de buscas na web, de chamadas, de tokens ou de tempo, fontes esgotadas ou todas indisponíveis). A exportação continua disponível com o que foi verificado.

![Busca incompleta (dados fictícios)](docs/img/04-incompleta.png)

**5. Exportar.** **Exportar CSV** (UTF-8 com BOM, separador `;`, linhas CRLF) ou **Exportar XLSX** (planilha "Leads"). Colunas, nesta ordem exata:

| # | Coluna |
|---|---|
| 1 | `nome/username` |
| 2 | `rede social encontrada` |
| 3 | `post feito (link)` |
| 4 | `email` |
| 5 | `telefone` |
| 6 | `endereço` |
| 7 | `localização` |

Todas as células são texto. Valores que começam com `=`, `+`, `-`, `@`, tabulação ou quebra de linha recebem um apóstrofo na frente para não serem executados como fórmula na planilha (ex.: `+55 11 4000-0000` sai como `'+55 11 4000-0000`).

**6. No celular.** A interface é responsiva.

![Interface em tela estreita (dados fictícios)](docs/img/05-mobile.png)

### Por que há contatos vazios

Contato é só profissional e publicado pelo próprio titular para ser contatado. As regras, no código (`apps/server/src/engine/contacts.ts`):
- só do site (da organização ou profissional) **declarado no perfil público do próprio lead**; links dentro de posts nunca são usados como fonte de contato;
- lê apenas `mailto:`, `tel:` e dados estruturados (schema.org) em páginas públicas, respeitando `robots.txt`;
- nunca deduz e-mail (`nome@dominio`), nunca cruza por nome nem usa base de terceiros;
- nunca usa e-mail ou telefone do GitHub nem de commits (os termos do GitHub vedam uso para contato não solicitado);
- nunca usa endereço residencial; endereço só vem de dados de organização;
- perfis em redes, bio-links e hospedagens compartilhadas (GitHub, LinkedIn, Medium, github.io etc.) não contam como site profissional.

Sem uma fonte assim, o campo fica vazio. É o comportamento esperado, não um defeito.

### Supressão e exclusão

- **Apagar busca**: remove a busca e seus leads (com descarte físico no SQLite). Exports já salvos por você **não** são apagados.
- **Pedir remoção de um identificador** (seção recolhível na tela): informe e-mail, `@usuário`, link de perfil ou domínio de quem pediu para não ser listado. Só o HMAC do identificador normalizado é gravado; buscas futuras descartam esse candidato. Leads já exportados não mudam. Detalhes e limites em [docs/PRIVACIDADE.md](docs/PRIVACIDADE.md).
- **Retenção**: buscas e leads com mais de `RETENTION_DAYS` dias são apagados ao iniciar o servidor e a cada hora.

## 6. Scripts, testes e estrutura de pastas

### Scripts (`package.json` da raiz)

| Script | Comando | O que faz |
|---|---|---|
| `npm run build` | typecheck e depois build dos workspaces | Gera `apps/web/dist` |
| `npm run typecheck` | `tsc` em `packages/shared`, `apps/server` e `apps/web` | Verificação de tipos |
| `npm run lint` | `eslint .` | Lint |
| `npm test` | `vitest run` | Suíte completa |
| `npm start` | `tsx apps/server/src/main.ts` | Inicia o servidor (lê `.env`) |
| `npm run dev` | `tsx watch apps/server/src/main.ts` | Servidor com recarga |
| `npm run smoke -- <url>` | `tsx apps/server/src/scripts/smoke.ts` | Busca **real** de teste; imprime só contagens |
| `npm run demo` | `tsx apps/server/src/demo.ts` | Demonstração sintética, sem chave |

No workspace web: `npm run dev -w apps/web` (Vite) e `npm run build -w apps/web`.

### Testes

```powershell
npm test
```

Resultado real nesta versão (PowerShell, Node 24.19.0): **23 arquivos, 590 testes passando**. A suíte cobre o servidor (rotas, autenticação, safe-fetch, exportação, conectores, verificação, pontuação, contatos, supressão), o pacote `shared` e a interface (jsdom). Todos usam dados e servidores sintéticos, sem rede externa.

### Teste de fumaça com busca real (custo)

```powershell
npm run smoke -- https://github.com/dono/repositorio
```

Faz uma busca **real** com as chaves do `.env` e **gasta tokens e buscas na web** (respeita os `LIMIT_*`). Imprime só contagens (total, por fonte, descartes por motivo, preenchimento por coluna, tempo e tokens): nenhum nome, link, trecho ou contato. Carrega a lista de supressão do `DATA_DIR` real em modo somente leitura. **Ainda não foi executado com chaves reais** (NÃO VERIFICADO; ver [Limitações](#9-limitações-próximos-passos-e-versões-de-runtime)).

### Estrutura de pastas

```
caca-lead/
├── apps/
│   ├── server/            Fastify, motor de busca, SQLite, exportação
│   │   ├── src/
│   │   │   ├── engine/    orquestrador, verificação, pontuação, contatos, dedupe, LLM
│   │   │   │   └── connectors/   web, github, hackernews, stackexchange
│   │   │   ├── net/       safe-fetch (anti-SSRF) e validação de IP
│   │   │   ├── routes/    auth e searches
│   │   │   ├── export/    csv, xlsx, neutralização de fórmulas
│   │   │   ├── scripts/   smoke.ts
│   │   │   └── demo/      provedores sintéticos da demonstração
│   │   └── test/
│   └── web/               React + Vite (src, test, scripts/capturas.mjs)
├── packages/shared/       esquemas Zod e tipos compartilhados (contrato da API)
├── docs/                  API, FONTES, SSRF, PRIVACIDADE, SEGURANCA-NA, DEPENDENCIAS, PADRAO-PR, img, prs
├── .github/               CODEOWNERS, dependabot, workflow de segurança
├── .claude/               agentes, skills e configuração do assistente de desenvolvimento
├── .semgrep/              regras locais do Semgrep
├── CLAUDE.md, PROGRESS.md regras permanentes e estado da obra
└── SECURITY*.md, THIRD_PARTY_NOTICES.md
```

## 7. Segurança, privacidade e LGPD

Documentos: [SECURITY.md](SECURITY.md) (como reportar vulnerabilidade), [SECURITY-REPORT.md](SECURITY-REPORT.md) (auditoria), [SECURITY-EXCEPTIONS.md](SECURITY-EXCEPTIONS.md), [docs/PRIVACIDADE.md](docs/PRIVACIDADE.md) (LGPD), [docs/SSRF.md](docs/SSRF.md), [docs/SEGURANCA-NA.md](docs/SEGURANCA-NA.md).

### O que está implementado

- **SSRF**: toda URL externa passa por um único cliente (`safe-fetch`): só `https` na porta 443, hosts IP recusados, todos os IPs resolvidos precisam ser públicos, conexão no IP validado (anti DNS rebinding), redirecionamentos revalidados (máx. 5), credenciais removidas ao trocar de origem, limite de tempo e de tamanho (inclusive após descompressão) e `robots.txt` nas páginas. Nenhuma variável de ambiente relaxa isso.
- **Sessão local**: escuta só em `127.0.0.1`; verificação de `Host` e `Origin`; cookie `HttpOnly`, `SameSite=Strict`, 8 h, com só o hash do id no banco; toda rota `/api` exige sessão (negar por padrão); limite de requisições e bloqueio progressivo de login; CSP restritiva; respostas `no-store`.
- **Verificação**: um lead exige autor e trecho confirmados pelo código na fonte; contatos só por extração em código.
- **Injeção de prompt**: todo conteúdo externo vai ao modelo delimitado como dado, com instrução de não obedecer comandos nele; a saída do modelo é validada por esquema, e o que ele afirma é conferido no texto da fonte.
- **Planilhas**: neutralização de fórmulas em CSV e XLSX.
- **Dados**: SQL parametrizado, logs sem dado pessoal, retenção, exclusão com descarte físico e lista de supressão por HMAC.

### Riscos abertos (honestidade)

Este projeto **não afirma ser seguro**; o relatório declara o que foi verificado em 2026-11-29 e o que falta. Resumo do estado (0 críticas, 0 altas):

| ID | Gravidade | Situação |
|---|---|---|
| MM-IA-08-1 | Média | **Aberto, decisão do dono.** A verificação de autoria em páginas web é heurística sobre marcação HTML; um comentário de outra pessoa, sem nenhuma marcação, dentro do único `<article>` com autor declarado pode ser atribuído ao autor do documento. Prática operacional enquanto não houver decisão: conferir à mão uma amostra dos leads da fonte `web`. Opções em [docs/FONTES.md](docs/FONTES.md) |
| MM-AGT-01-1 | Média | Ambiente do agente sem sandbox (Windows nativo). **Exceção EXC-001**, validade 2026-12-29; recomendado migrar o trabalho do agente para WSL2 |
| MM-CRY-01-1 | Baixa | SQLite sem criptografia em repouso; mitigação: disco cifrado (decisão do dono) |
| MM-WEB-08-1 | Baixa | HTTP em loopback, cookie sem `Secure` (decisão do dono) |
| MM-SUP-06-1, MM-GIT-08-1 | Baixa | Abertos; ver [SECURITY-REPORT.md](SECURITY-REPORT.md) |

Seis achados (um de gravidade média e cinco baixos) foram corrigidos e verificados com teste. Semgrep, gitleaks, osv-scanner e `npm audit` não apontaram achados na auditoria; ausência de achado de ferramenta não é prova de segurança.

### Privacidade e LGPD

Quem opera a ferramenta é o controlador dos dados exportados. O tratamento está descrito em [docs/PRIVACIDADE.md](docs/PRIVACIDADE.md) (inventário, retenção, supressão, dados enviados ao provedor de IA, direitos do titular). **A base legal proposta (legítimo interesse) NÃO foi validada por advogado**; esse documento é um rascunho técnico, não parecer jurídico. Pontos de atenção:
- Os leads são pessoas que não consentiram em ser contatadas; use os dados conforme a LGPD e os termos de cada fonte.
- Trechos públicos de posts são enviados à API da Anthropic para avaliação; a política de retenção do provedor para esses dados está NÃO VERIFICADA (consultar os termos comerciais vigentes).
- Exports ficam fora do controle da aplicação (retenção e exclusão não os alcançam).

### Portão de segurança (guia, seção 5), checklist curto

- [ ] Portão 0: sandbox/WSL2 e orçamento (EXC-001 vigente até 2026-12-29)
- [x] Portão 1: `.env` ignorado, `deny` no `settings.json`, Semgrep sem achados
- [x] Portão 2: pre-commit instalado, gitleaks limpo, sem `--no-verify`
- [ ] Portão 3: `main` protegida, CI verde e CODEOWNERS efetivo no GitHub (NÃO VERIFICADO: sem remoto)
- [ ] Teto de gasto e alerta na chave da Anthropic (ação humana)

## 8. Solução de problemas

| Sintoma | Causa | Correção |
|---|---|---|
| `Configuração inválida. Corrija as variáveis de ambiente: X (ausente)` | Variável obrigatória faltando no `.env` | Preencha `APP_PASSWORD`, `SESSION_SECRET` e, com `LLM_PROVIDER=anthropic`, `ANTHROPIC_API_KEY` ([seção 4](#4-configuração)); rode na pasta onde está o `.env` |
| `APP_PASSWORD (valor inválido)` ou `SESSION_SECRET (valor inválido)` | Senha com menos de 15 caracteres ou segredo com menos de 32 | Use senha de 15+ caracteres; gere o segredo com o comando `node -e` da seção 4 |
| `Falha ao iniciar o servidor.` | Porta ocupada ou outro erro de inicialização | Defina outra `PORT` (`$env:PORT=8788` no PowerShell) ou feche o processo que usa a porta. Que a causa seja porta ocupada é a hipótese mais comum, não confirmada pela mensagem |
| Login responde 429 (`too_many_attempts`) | 5 falhas seguidas; bloqueio progressivo de 1 a 15 min | Aguarde. Reiniciar o processo zera o contador (fica em memória) |
| Busca "incompleta" | Menos de 20 leads verificados (limites atingidos, fontes esgotadas ou indisponíveis) | Leia o motivo na faixa; amplie `LIMIT_*` conscientemente (aumenta o gasto) ou aceite o número real. Não há como afrouxar a verificação |
| Aviso "A fonte X falhou (rate_limited / unavailable ...)" | Limite de taxa ou bloqueio da fonte | A busca segue com as outras fontes. Informe `GITHUB_API_TOKEN` e `STACKEXCHANGE_KEY` para limites maiores; tente mais tarde |
| Sem leads da fonte web | Web search não habilitado na organização, ou domínio/página bloqueados por `robots.txt` | No Console da Anthropic, habilite a ferramenta de busca na web para a organização (baseado na documentação do provedor, NÃO VERIFICADO com a API real: a API responderia 400 e a fonte ficaria indisponível) |
| Erro ou busca que falha logo no início com chave configurada | Chave inválida, revogada ou sem crédito | Confira a chave e o saldo no Console. A mensagem exata de erro de chave na interface: NÃO VERIFICADO (só foi testado com provedores simulados) |
| `Não foi possível falar com o Ollama em http://127.0.0.1:11434...` | Ollama parado (modo gratuito) | Abra o aplicativo do Ollama ou rode `ollama serve`; inicie a busca de novo |
| `O modelo "..." não está baixado no Ollama` | Modelo local não baixado | `ollama pull qwen2.5:7b-instruct` (ou o modelo de `LLM_MODEL`) |
| `OLLAMA_HOST (valor inválido)` | Endereço fora do loopback, com `https`, usuário ou caminho | Use `http://127.0.0.1:11434` (padrão) |
| `vitest` falha com "failed to find the current suite" no Git Bash | O diretório atual tem a letra do drive em minúscula (`c:\...`), e o vitest carrega o mesmo módulo duas vezes | Entre na pasta com `cd "C:/..."` (maiúscula) ou rode no PowerShell |
| Erro sobre `node:sqlite` ou versão do Node | Node abaixo de 24 | Instale o Node 24 ou superior (`node --version`) |
| Tela em branco ou 404 em `/` ao rodar `npm start` | `apps/web/dist` não existe | Rode `npm run build` antes |

## 9. Limitações, próximos passos e versões de runtime

### Limitações conhecidas
- **Páginas sem marcação de autoria perdem o lead**: a verificação descarta na dúvida, então posts em páginas sem autor estruturado não viram lead. Efeito colateral do risco MM-IA-08-1.
- **Heurísticas**: autoria em páginas, texto oculto por CSS externo (folhas de estilo externas não são interpretadas; risco aceito em [docs/FONTES.md](docs/FONTES.md)), detecção de menores e de temas sensíveis (feita pelo modelo, não é infalível) e lista de supressão com correspondência exata.
- **Fontes que exigem login** (LinkedIn, Instagram, Facebook, X, Reddit, TikTok) não são usadas; conteúdo atrás de login ou CAPTCHA nunca é acessado.
- **Modo Ollama**: só testado com Ollama falso; qualidade e velocidade com modelo real NÃO VERIFICADAS (ver [Modo gratuito](#modo-gratuito-ollama)).
- **Modo Ollama, NÃO VERIFICADO**: a qualidade em outros produtos e computadores, a velocidade com outras GPUs, a taxa de falsos positivos fora dos 12 posts sintéticos e o resultado final do repositório WeasyPrint com esta versão (execução não coletada).
- **Não verificados com API real**: nenhuma chamada real à Anthropic, GitHub, Hacker News ou Stack Exchange foi feita na auditoria. Em particular, as respostas em gzip da API do Stack Exchange, os qualificadores de busca de issues do GitHub e as cotas das APIs estão NÃO VERIFICADOS até um `npm run smoke` real.
- Aplicação de usuário único e local; sem multiusuário, sem implantação hospedada.

### Próximos passos
Rodar o `npm run smoke` com chaves reais e conferir à mão uma amostra de links; criar o remoto com proteção de branch, secret scanning e CI; decisões do dono (MM-IA-08-1, MM-CRY-01-1, MM-WEB-08-1); revisão jurídica da LGPD; definir a licença; migrar o trabalho do agente para WSL2.

### Versões de runtime

| Runtime | Situação | Fim de suporte |
|---|---|---|
| Node.js 24 (LTS) | Exigido por este projeto | 2028-04-30 (NÃO VERIFICADO nesta sessão: conferir em https://nodejs.org/en/about/previous-releases) |
| Node.js 22 (LTS) | Não suportado aqui (`engines.node >=24`) | 2027-04-30 (NÃO VERIFICADO) |
| Node.js 20 | Não suportado aqui | 2026-04-30 (NÃO VERIFICADO) |
| npm 11 | Acompanha o Node 24 | Segue o Node |

## 10. Contribuir, créditos e licenças

### Como contribuir
- Crie a branch `feat/`, `fix/`, `chore/` ou `docs/` **a partir de `development`**.
- Commits pequenos, em Conventional Commits, em português.
- Abra o PR para `development` no padrão de [docs/PADRAO-PR.md](docs/PADRAO-PR.md) e registre-o em `docs/prs/PR-NNN-slug.md`.
- Antes do PR: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, Semgrep e Gitleaks. Nunca desligue teste, lint ou regra de segurança para passar, nem use `--no-verify`.
- Dados de teste e capturas são sintéticos; dados reais de pessoas não entram no repositório.
- **`main` só recebe a promoção de `development` feita por um humano.** O roteiro está em [docs/prs/RELEASE-development-para-main.md](docs/prs/RELEASE-development-para-main.md).
- Dependência nova exige motivo em [docs/DEPENDENCIAS.md](docs/DEPENDENCIAS.md).

### Licença
**O projeto ainda não tem licença definida.** O dono vai escolhê-la; até lá, nenhum direito de uso, cópia ou distribuição é concedido por este repositório.

### Créditos
O método de busca (perfil de cliente ideal, cinco ângulos, verificação na fonte, pontuação ponderada, deduplicação) foi portado para TypeScript a partir de [carolinacherry/claude-first-customer-finder-skill](https://github.com/carolinacherry/claude-first-customer-finder-skill), licença MIT, © 2026 Daniel An, commit `2304f87`. Nenhum arquivo do repositório foi copiado, instalado ou executado. O texto da licença está em [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

### Licenças de terceiros
Licenças das dependências diretas (MIT e Apache-2.0), com motivo e versão: [docs/DEPENDENCIAS.md](docs/DEPENDENCIAS.md). Avisos: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

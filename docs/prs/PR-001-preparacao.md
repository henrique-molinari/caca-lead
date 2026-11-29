# PR-001 chore(preparacao): padrão de PR, agentes, skills e kit de segurança

## 1. Branch e base
- Branch: chore/preparacao
- Base: development

## 2. O quê e por quê
Fase 0: preparar o repositório (padrão de PR, equipe de agentes, skills, workflow, dependabot, regras Semgrep, pre-commit, SECURITY, exceções, `.env.example` completo, avisos de terceiros) antes de qualquer código.

## 3. Mudanças
docs/PADRAO-PR.md e template; .claude/agents (4) e skills (3); .claude/settings.json (kit sem o bloco sandbox, EXC-001); .github (security.yml, dependabot.yml sem docker, CODEOWNERS); .semgrep; .pre-commit-config.yaml; .npmrc (ignore-scripts, save-exact, min-release-age=7); .env.example; SECURITY.md; SECURITY-EXCEPTIONS.md; THIRD_PARTY_NOTICES.md; PROGRESS.md; docs/DEPENDENCIAS.md.

## 4. Como testar
`pre-commit run --all-files`; `semgrep scan --config .semgrep/ --metrics=off .`; `zizmor --offline --min-severity medium .github/workflows/`; `gitleaks git --redact .`.

## 5. Comandos executados e saída resumida real
- pre-commit run --all-files: detect-private-key, large-files, merge-conflict, check-yaml, gitleaks, semgrep (p/default + .semgrep): Passed.
- zizmor 1.33.1 sobre security.yml: "No findings to report (1 suppressed)".
- Cada commit passou pelo hook pre-commit.

## 6. Checklist de aceite (guia, seção 4.1)
N/A: sem rotas ou funções de aplicação neste PR (só configuração e documentação).

## 7. Segurança e dados pessoais
Nenhum segredo (`.env.example` sem valores). Sem dependências npm. Exceção EXC-001 (sem sandbox no Windows nativo, validade 30 dias). Ações do CI = as já fixadas por SHA no kit.

## 8. Riscos e NÃO VERIFICADO
- security.yml não foi executado no GitHub (sem `origin`): NÃO VERIFICADO. Passos: criar o remoto, dar push e conferir a execução.
- Subagentes `.claude/agents/*` só são carregados após reiniciar a sessão; nesta rodada os papéis são executados por subagentes genéricos com as mesmas instruções.

## 9. Parecer do revisor
APROVADO (revisor-seguranca, subagente genérico com as instruções do revisor, modelo opus). Sem achados críticos, altos ou médios. gitleaks, zizmor e pre-commit limpos; settings.json igual ao kit sem o bloco sandbox; security.yml idêntico ao kit.
Observações BAIXAS: B-01 hooks gitleaks/semgrep via sistema (versões registradas em PROGRESS.md); B-02 entradas Dockerfile e /migrations/ do CODEOWNERS só se esses caminhos surgirem (não surgirão); B-03 base real é development (confirmado).

## 10. Status
Mergeado em development.

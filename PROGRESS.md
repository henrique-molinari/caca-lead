# PROGRESS

## Ambiente (registrado na fase 0)
- Sistema: Windows 11 Pro (nativo; sem sandbox, ver SECURITY-EXCEPTIONS.md EXC-001). Shell: Git Bash/PowerShell.
- Node v24.19.0, npm 11.17.0, Git 2.53.0, gh 2.100.0 (autenticado), Python 3.14.4.
- Ferramentas instaladas por gerenciador oficial: ripgrep 16.0.0, gitleaks 8.30.1, osv-scanner 2.7.1 (winget); semgrep 1.187.0, zizmor 1.33.1, pre-commit 4.7.0 (pip).
- Modo de permissão da sessão: não exposto ao agente; o `.claude/settings.json` mantém deny/ask e `disableBypassPermissionsMode`.
- Entradas: kit e guia lidos (../kit-seguranca, seções 1, 4, 5, 8 e controles aplicáveis da 3). Repositório base clonado em pasta temporária (commit 2304f87…), lido por inteiro (rg ausente na hora; leitura manual + grep), sem instalar nem executar nada dele.

## DECISÕES
1. Pasta do projeto: `c:\desenvolvimento\caça-lead\caca-lead` (o kit está em `..\kit-seguranca`).
2. Sem `origin` configurado: modo local (sem push, sem gh pr). PRs só em `docs/prs/`.
3. Identidade Git: a global já configurada na máquina foi usada.
4. pre-commit: hooks gitleaks/semgrep usam binários do sistema (o hook oficial do gitleaks compila Go).
5. CODEOWNERS com `@henrique-molinari` (conta autenticada no gh).
6. CI: apenas `security.yml` do kit (ações já fixadas). Não adicionei workflow de testes para não introduzir ação não fixada.

## Fases
- [x] 0 Preparação (PR-001, APROVADO, mergeado)
- [x] 1 Fundação (PR-002; v1 REPROVADO por bypass de /api codificado S-01, corrigido; v2 APROVADO, mergeado)
- [x] 2A Motor núcleo (PR-003; 3 reprovações, v4 APROVADO com riscos R1-R3, mergeado)
- [x] 2B Orquestração, exportação, smoke, demo (PR-005, APROVADO com ressalvas corrigidas, mergeado)
- [x] 3 Interface (PR-004, APROVADO com ressalvas corrigidas, mergeado)
- [x] PR-006 privacidade, supressão e endurecimento (mergeado)
- [x] 4 Auditoria (SECURITY-REPORT.md); correções dos achados em `fix/achados-auditoria` (PR-007), aguardando revisão e merge
- [x] 5 README e roteiro de release (PR-008, `docs/readme-e-release`, parecer pendente; promoção para main é do humano, ver docs/prs/RELEASE-development-para-main.md)

7. Isolamento por worktree do Claude Code falhou (caminho com acento): agentes rodam em sequência na mesma árvore.
8. Subagentes `.claude/agents` não carregados na sessão: usados subagentes genéricos com as mesmas instruções (modelos sonnet/opus).
9. vitest no Git Bash exige `cd` com letra de drive maiúscula; usar PowerShell.
10. Passo manual do dono (MM-AUTHN-02-1): atualizar o comentário do `.env.example` para dizer que `APP_PASSWORD` exige no mínimo 15 caracteres (o agente não edita esse arquivo). Incluir no README.
11. Decisões pendentes do dono: MM-IA-08-1 (autoria em páginas web: opções a, b, c no SECURITY-REPORT.md e em docs/FONTES.md), MM-CRY-01-1 (disco cifrado) e MM-WEB-08-1 (HTTP em loopback).
- [ ] PR-009 modo gratuito com Ollama (`feat/provedor-ollama`, parecer pendente)

## Rodada 2 (modo gratuito)
- [x] PR-009 provedor Ollama (APROVADO; ressalvas O1/O2 corrigidas; testes web instáveis corrigidos na causa)
- [x] PR-010 desempenho Ollama (v1 e v2 REPROVADOS, corrigidos; medição real corrigida: 8 leads em 12 min no weasyprint.org; 60 min NÃO VERIFICADO)
- ABERTO: MM-SUP-05-2 cross-spawn (dev) correção 7.1.0 liberada pela quarentena em 2026-12-05 (decisão do dono).
- Modelo local: qwen2.5:7b-instruct (Ollama instalado via winget; ~4,7 GB).

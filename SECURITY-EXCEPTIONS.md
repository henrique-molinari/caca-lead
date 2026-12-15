# Exceções de segurança

| ID | Exceção | Motivo | Mitigação | Dono | Validade |
|---|---|---|---|---|---|
| EXC-001 | `.claude/settings.json` sem o bloco `sandbox` do kit (mantidos `deny`, `ask` e `disableBypassPermissionsMode`) | A sessão roda em Windows nativo, onde o sandbox do Claude Code não existe (autorizado no pedido da rodada). | Modo de permissão manual; `deny` para `.env`, chaves e `rm -rf`; `ask` para push, gh, curl e edição de `.claude/`/`.github/`; nenhuma credencial real no ambiente; segredos só no `.env` local ignorado pelo Git. Recomendado: usar WSL2 (AGT-07). | Henrique Molinari | 2026-12-29 (30 dias) |

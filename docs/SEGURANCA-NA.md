# Controles marcados como N/A (com justificativa)

| Controle (guia MM-DEV) | Situação | Justificativa |
|---|---|---|
| AUTHZ por perfil (RBAC) | N/A | Aplicação local de usuário único; há uma só função. A negação por padrão continua valendo: toda rota `/api` exige sessão. |
| AUTHZ por dono do objeto (IDOR/BOLA) | N/A | Sem contas múltiplas: todo dado (buscas, leads) pertence ao único usuário. Os ids são uuid aleatórios e as rotas validam o formato. Se um dia houver mais de um usuário, este item deixa de ser N/A. |
| Cadastro, recuperação e MFA | N/A | Não há cadastro nem recuperação: a senha vem de `APP_PASSWORD` (variável de ambiente). |
| Armazenamento de senha com hash lento (Argon2/bcrypt) | N/A | A senha não é armazenada em banco; é comparada em tempo constante com a variável de ambiente (SHA-256 de ambos + `timingSafeEqual`), com limite de tentativas e atraso fixo. |
| Upload de arquivos | N/A | A aplicação não recebe arquivos. |
| Webhooks | N/A | Nenhum webhook de entrada ou saída. |
| Containers/Dockerfile | N/A | Execução local com Node 24; sem imagem. |
| CORS | N/A | Mesma origem apenas; nenhum cabeçalho CORS é emitido e `Origin` de outra origem é negado. |

# Riscos residuais aceitos (com justificativa)

| Risco | Situação | Justificativa e mitigação |
|---|---|---|
| Negação de serviço local no login (MM-AUTHN-03-1) | Risco residual | A aplicação escuta só em 127.0.0.1, então todo processo local compartilha o mesmo IP. Em vez de bloqueio fixo de 15 min, o bloqueio é progressivo: 5 falhas seguidas bloqueiam 1 min; cada nova falha após o desbloqueio dobra o prazo (2, 4, 8 min), com teto de 15 min; login correto zera; durante o bloqueio até a senha certa é rejeitada. Um processo local malicioso ainda pode manter o dono fora até 15 min por tentativa repetida, mas quem já executa código local também alcança o banco e o `.env`. Mitigação: reiniciar o processo zera o contador (estado em memória). |

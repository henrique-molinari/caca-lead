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

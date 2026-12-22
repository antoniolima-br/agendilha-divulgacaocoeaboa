# Cadastro e acesso de divulgadores

## Publicação no Lovable Cloud

- Confirme que a função `divulgador-auth` foi publicada. O banco do projeto já recebeu as funções de cadastro e consulta de login, restritas ao serviço do servidor.
- Nas configurações de autenticação do projeto publicado, desative a criação direta de contas pelo Auth. O cadastro de divulgador usa a API administrativa no servidor. Confira também que a senha mínima é de 6 caracteres sem exigência de grupos de caracteres. A configuração do repositório não substitui a configuração do projeto publicado.
- Para enviar o código de recuperação, configure `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` e `WHATSAPP_RESET_TEMPLATE` nos segredos da função. Use um modelo de autenticação aprovado pela Meta em `pt_BR` com botão de copiar o código. Não coloque os segredos no repositório.

## Roteiro de validação

1. Sem sessão, abra `/cadastro/divulgador` (também acessível por `/cadastro` e `/cadastro-promotor`). Confira o aviso “Use uma senha fácil de lembrar. Mínimo de 6 caracteres.” antes de enviar. Cadastre uma conta de teste com WhatsApp e e-mail inéditos, preencha cidade ou bairro e use uma senha de seis letras minúsculas. Ao enviar, confira que a sessão abre e que o pedido de divulgador aparece em análise, sem código, sem reexibir a senha e sem precisar clicar em “Continuar”.
2. Saia e entre em `/auth` primeiro por e-mail e depois pelo WhatsApp com DDD, usando a mesma senha. Nenhuma das duas opções deve pedir código. Confira também o login de uma conta da equipe já existente.
3. Em `/forgot-password`, solicite a recuperação com o número do seu cadastro de teste. Confira a entrega do código, rejeição de código errado e de reutilização depois da troca, e login com a nova senha. Para contas antigas com PIN, confira que a opção de recuperação por PIN continua disponível.
4. Abra `/cadastro/publico` e confirme que leva à página inicial, sem criar conta. Confira que a entrada no Canal VIP permanece independente da autenticação.

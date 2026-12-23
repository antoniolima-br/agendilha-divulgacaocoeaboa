# Cadastro e acesso de divulgadores

## Antes de publicar

- No Lovable, confirme que a integração com o GitHub aponta para `main` e que a prévia recebeu o commit esperado. Em um checkout desse commit, rode `bun install --frozen-lockfile`, `bun run build`, `bun run tsc --noEmit -p tsconfig.app.json` e `bun run test`.
- Republique `divulgador-auth` pelo Lovable Cloud usando o mesmo commit. Confirme que as rotinas de cadastro, consulta de login, limite de tentativas e recuperação existem no banco e só podem ser executadas pelo serviço do servidor. Não reaplique manualmente as migrações antigas de `docs/migrations/` por cima do banco atual.
- Nas configurações de autenticação do Cloud, confirme que o provedor **Phone** e o cadastro direto pelo Auth estão desativados. O servidor usa um identificador interno de e-mail para autenticar com senha: não registra um telefone no Auth, não envia e-mail e não marca o WhatsApp do perfil como verificado. As opções do repositório não substituem as do Cloud.
- Nas configurações de senha da autenticação do Lovable Cloud, confirme o mínimo de 6 caracteres e desative a exigência de tipos específicos de caracteres. A configuração do repositório não altera as regras do ambiente online.
- As configurações `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` e `WHATSAPP_RESET_TEMPLATE` servem apenas à recuperação. Use um modelo de autenticação aprovado pela Meta em `pt_BR` com botão de copiar o código. Não coloque os segredos no repositório.

## Teste de aceite na prévia

1. Sem sessão, abra **Entrar → Criar conta**. Use um número inédito controlado pela equipe. Preencha **Nome, Celular, Senha e Confirme a senha**. Digite primeiro senhas diferentes: deve aparecer **As senhas não coincidem** e o formulário não deve enviar a solicitação.
2. Use uma senha de teste com 6 dígitos, repita a mesma senha e clique em **Criar Conta**. A senha deve ser aceita sem letras ou símbolos, a sessão deve abrir sem pedir código e não deve chegar nenhuma mensagem por WhatsApp ou SMS. Confira o status pendente na página de divulgação.
3. Em outra janela, entre com uma conta administrativa autorizada. Na Central de Usuários → **Cadastrados**, confirme que a conta de teste aparece como **Divulgador — Pendente**, sem aprová-la. Na janela do divulgador, confirme que a área administrativa não abre.
4. Saia da conta de teste e volte a entrar com o mesmo celular e senha, sem código. Se testar **Esqueci minha senha**, faça isso separadamente: esse é o fluxo que deve enviar o código por WhatsApp ao número de teste.
5. Saia da conta de teste. No painel de autenticação do Cloud, com acesso autorizado, identifique a conta pelo ID criado no teste e exclua apenas essa conta. Desativar pela aplicação não é excluir. Confira que a conta não aparece mais em Cadastrados e não consegue entrar; mantenha o histórico de auditoria.
6. Confira que a prévia carrega sem erros e que o painel do Lovable não mostra alertas críticos ou bloqueios para **Publish**.

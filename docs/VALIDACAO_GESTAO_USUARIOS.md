# Roteiro de validação — Gestão de Usuários

Valide na prévia após a publicação das funções `manage-senior-users`, `list-users`, `admin-reset-password` e `delete-user` no Lovable. Use contas de teste e mantenha uma conta administrativa de recuperação fora do teste.

1. Entre como administrador e abra **Gestão de Usuários → Novo usuário**. Crie uma conta para cada perfil: Administrador, Comercial, Curadoria e Divulgador. Confira o perfil atribuído na lista. Cada criação deve mostrar uma senha temporária; um e-mail repetido não deve criar outra conta.
2. Em outro navegador ou perfil de navegador, entre com o e-mail e a senha temporária. Confira se o sistema pede uma nova senha antes de continuar. Depois da troca, confira se a senha temporária deixa de funcionar e se os acessos correspondem ao perfil escolhido.
3. Em **Gerenciar → Desativar conta**, cancele primeiro e confira que o acesso não mudou. Depois confirme: a conta deve continuar na lista como desativada, o login deve ser recusado e os eventos que já estavam publicados devem continuar visíveis com seu histórico preservado.
4. Confira que o administrador não consegue desativar a própria conta nem o último administrador ativo. Contas Master também são protegidas. Valide essas proteções tanto na tela quanto na autorização do servidor.
5. Em uma conta de teste ativa, use **Gerenciar → Redefinir senha**. Confira que a senha anterior não funciona mais, que a temporária funciona e que a troca é pedida novamente. Contas desativadas não devem aceitar essa ação.

O teste automatizado do cadastro verifica a escolha de perfil; o teste dos diálogos verifica que cancelar ou apenas abrir a confirmação não executa a ação. O roteiro acima cobre a integração com o banco e o serviço de login.

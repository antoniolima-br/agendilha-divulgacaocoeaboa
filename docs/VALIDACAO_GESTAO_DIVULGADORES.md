# Gestão de Divulgadores no Comercial

## Telas e rotas

- **Comercial → Gestão de Divulgadores** (`/comercial/divulgadores`): fila de pedidos pendentes e lista pesquisável de divulgadores cadastrados. O Comercial pode aprovar ou recusar pedidos, editar nome e projeto, suspender uma conta ou remover o acesso de divulgador.
- **Gestão de Usuários** (`/admin/users`): deixa de exibir a fila de pedidos de divulgador. Continua sendo a área de administração geral de contas.
- **Status do Divulgador** (`/divulgador/status`): a pessoa continua acompanhando o próprio pedido. Novos pedidos geram notificação para o Comercial com link para o painel.

O painel sinaliza como **Destaque** um destaque vigente com data de término em rolê ou anúncio e exibe sua validade. Sem esse destaque, sinaliza **Gratuito**. O painel acompanha a situação; não contrata nem altera planos.

## Permissões

- A autorização do painel e das operações é verificada no banco por `can_manage_divulgadores`. Comercial, Administrador sem atribuição de Curadoria e Master mantêm acesso operacional; Curadoria não recebe acesso de gestão pelo seu perfil. O acesso Sênior preexistente é somente leitura nas telas administrativas que já o permitem.
- As regras de leitura da fila (`divulgador_requests`), gestão de cadastros (`divulgadores`), leitura dos perfis de divulgador (`promotor_profiles`) e consulta ao histórico de acesso (`divulgador_access_history`) usam essa permissão para as operações administrativas. A leitura do próprio pedido e a manutenção do próprio perfil são preservadas.
- A aprovação e a recusa continuam pela operação validada no banco, sem liberar atualização direta da fila. Editar, suspender e remover pelo painel também passa por validação no banco. Suspender impede o login; remover revoga o acesso de divulgador, sem excluir a conta, os eventos ou o histórico.

## Roteiro de conferência

1. Entre com uma conta apenas Comercial. Abra o painel pelo menu, localize um pedido e aprove-o. Confirme que o pedido sai da fila e a conta ativa aparece na lista.
2. Em uma conta de teste, edite nome e projeto. Suspenda e confirme que o próximo login é impedido. Em outra conta de teste, remova o acesso e confirme que a conta continua existindo sem acesso à Área do Divulgador.
3. Compare uma conta sem destaque vigente com uma que tem destaque vigente com data de término. Confira os rótulos e a data final.
4. Entre com uma conta apenas Curadoria. Confirme que o painel não aparece no menu, que a URL direta não abre o painel nem carrega a fila e que o trabalho de moderação de eventos continua disponível.
5. Entre como divulgador e confirme que o próprio status continua acessível, sem acesso à fila do Comercial.

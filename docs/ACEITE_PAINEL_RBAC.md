# Aceite — Painel inicial e acessos

O Painel inicial fica em `/admin/painel`, no menu lateral. `/admin` também leva ao painel. A validação desta entrega revisou o código e as regras instaladas no banco do Lovable; não simulou sessões de cada perfil nem alterou contas reais. Os testes de interface do painel estão em `src/pages/AdminHome.test.tsx` e ainda precisam ser executados junto com o build.

## Resultado da revisão

1. A rota técnica exige a área `tecnica`, que o banco só retorna para Master; a leitura das configurações não públicas também é reservada ao Master. O repositório não faz parte do controle de acesso do app.
2. A gestão de contas no servidor nega edição, mudança de perfil e arquivamento de Masters e Sêniors por um Sênior.
3. O banco tem proteções ativas sobre remoção e rebaixamento do papel Master e sobre suspensão ou desativação da conta. Não foram feitas alterações em Masters reais.
4. A Central permite aos Admins restritos apenas a aprovação pela Curadoria. A revisão identificou que a fila antiga também aceitava recusas pela Curadoria; essa ação passou a ser exclusiva de Master e Sênior no banco e na tela. A função de decisão também bloqueia a própria solicitação.
5. Foram conferidas as rotas e as regras de leitura das submissões privadas, compras de crédito e tabelas principais de campanhas e base de Marketing.
6. A rota do perfil exige que o visitante seja o titular. As regras consultadas de perfis e submissões privadas não dão acesso cruzado entre Divulgadores.
7. O banco tem registros de inclusão, alteração e remoção de permissões. Os gatilhos de status, decisão cadastral e VIP estão instalados, mas não foram testados com novas alterações em contas fictícias nesta revisão.
8. Foram conferidas as proteções do próprio perfil de acesso e status nas rotinas administrativas e nos gatilhos do banco. Dados pessoais editáveis, como nome e foto, continuam permitidos.

Essas evidências não substituem o aceite ponta a ponta com sessões autenticadas, nem a confirmação do build na prévia.

## Checagem funcional em ambiente de teste

Use uma base isolada com contas fictícias, incluindo dois Masters e dois Sêniors para os casos de hierarquia. Nunca reduza a base de produção a um Master para testar.

| # | Ação | Resultado esperado |
| --- | --- | --- |
| Painel | Abrir `/admin` com Master, Sênior, Curadoria, Financeiro, MKT e Divulgador. | Master, Sênior e Curadoria veem **Cadastros pendentes**; o card abre **Cadastrados** na Central, com o filtro de pendências. Financeiro e MKT só veem o card da sua área; Divulgador não acessa o painel. |
| 1 | Abrir as configurações técnicas direto pela URL com Sênior. | Acesso negado. Configurações públicas usadas pelo site continuam públicas; acesso ao repositório é gerido fora do app. |
| 2 | Como Sênior, tentar editar, remover ou atribuir outro perfil ao Master e ao outro Sênior. | A Central não oferece as ações; a validação do servidor recusa as operações. |
| 3 | Na base isolada, deixar um único Master ativo e testar remoção, desativação e rebaixamento por um operador autorizado. | Nenhuma operação deixa a base sem um Master ativo. Conferir a proteção pelo banco, não só pelos botões da Central. |
| 4 | Testar a Central como cada Admin restrito, com um cadastro pendente elegível. | Apenas Curadoria pode aprovar. Nenhum desses perfis pode editar dados, mudar perfis de acesso, suspender contas ou mudar VIP. |
| 5 | Como Financeiro, Curadoria e MKT, tentar abrir as outras áreas e consultar seus dados administrativos. | As rotas negam acesso e as consultas protegidas não retornam dados das outras áreas. Excluem-se dados que o próprio usuário possui ou que foram publicados para todo o app. |
| 6 | Com dois Divulgadores fictícios, abrir o perfil do segundo com a sessão do primeiro e repetir a consulta de perfil e submissões privadas pela API. | A tela nega acesso; a API não retorna os dados privados do outro Divulgador. |
| 7 | Com uma conta autorizada, mudar uma permissão, aprovar um cadastro, mudar o status de uma conta e adicionar e remover VIP. | Master/Sênior encontram as mudanças em **Logs de Auditoria**, com os valores de antes e depois. A autorização foi revisada e os registros existentes de permissões foram conferidos; ainda é preciso gerar as demais alterações em teste. |
| 8 | Com cada sessão, tentar alterar o próprio perfil de acesso e o próprio status por ação administrativa. | Operação bloqueada. Isso não impede editar dados pessoais permitidos, como nome ou foto. |

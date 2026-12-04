# Validação das permissões de anúncios

Use um ambiente de teste separado do Lovable Cloud de produção, com um usuário por papel, sem acumular papéis privilegiados. Use sessões separadas do navegador. Para os testes de API, use o token da própria sessão e a chave pública do projeto; não use a chave de serviço, que ignora as regras por linha. Não crie, edite ou apague anúncios reais para testar.

## Matriz de papéis

| Perfil isolado | Menu e URL `/admin/anuncios` | Moderação pela API |
| --- | --- | --- |
| Master | Abre a gestão | Permitida |
| Administrador Sênior | Abre a gestão | Permitida |
| Curadoria | Abre a gestão mesmo sem papel de Admin | Permitida |
| Admin comum, inclusive Administração | Sem link; a URL redireciona para a vitrine | Negada |
| Divulgador | Sem link; a URL redireciona para a vitrine | Negada; pode gerenciar os próprios anúncios nos estados editáveis |
| Marketing | Sem link; a URL redireciona para a vitrine | Negada |
| Financeiro | Sem link; a URL redireciona para a vitrine | Negada; as rotinas financeiras não concedem publicação |
| Desenvolvimento | Sem link; a URL redireciona para a vitrine | Negada |
| Visitante | Sem link; a URL pede login | Negada; vê somente anúncios e imagens liberados ao público |

## Roteiro de regressão

1. **URL direta e menu.** Teste cada linha da matriz. Abra a URL diretamente, inclusive após trocar de conta. A fila não deve ser consultada enquanto o servidor verifica a autorização. Os testes `AdminAds.test.tsx` e `SidebarMenu.test.tsx` cobrem a decisão da interface com resposta do servidor simulada; não substituem o teste autenticado.
2. **RPCs de moderação.** Com uma conta por perfil sem acesso, chame `moderate_ad` para um anúncio de teste, com cada ação (`aprovar`, `publicar`, `recusar`, `pedir_ajustes`, `observar`, `ativar_destaque`, `remover_destaque`). A chamada deve falhar, sem alterar o anúncio ou criar histórico. Confirme também o bloqueio de `curation_decide_ad`, o caminho legado, e que `curation_ad_queue` não retorna a fila. Com o Financeiro, `finance_manage` para anúncio não pode liberar publicação, tanto pela ação `release` quanto pela opção `p_release`.
3. **Criação e payload.** Crie um anúncio normal como Divulgador: ele deve ficar pendente e invisível ao visitante. No REST de `ads`, tente criar outro enviando `status` publicado, data de publicação, destaque, decisão/autor/data de curadoria, liberação financeira, pedido de ajustes e motivo de recusa. A escrita deve ser negada ou esses valores devem ser descartados pelo servidor; nenhuma gravação resultante pode nascer aprovada, liberada ou publicada. Tente criar em nome de outra conta: deve falhar.
4. **Edição e isolamento.** No REST de `ads`, tente atualizar um anúncio próprio pendente enviando campos de status, aprovação, publicação, liberação, decisão e observações. Nenhum deles pode mudar. Tente enviar esses campos também ao RPC `resubmit_my_ad`: ele não deve aceitá-los. Uma edição válida de descrição deve funcionar em anúncio próprio editável. Um Divulgador distinto não pode ler o rascunho ou editar o anúncio; confirme pelo estado final, pois uma linha bloqueada pode resultar em zero registros, e não em erro HTTP. O anúncio publicado continua visível na vitrine.
5. **Ações autorizadas e histórico.** Para cada papel autorizado, use anúncios de teste distintos: aprove um pendente e confirme que ainda não é público; libere a publicação e verifique a vitrine. Recuse outro e confirme o motivo; peça ajustes em outro e confirme a mensagem própria e o retorno à análise após reenvio. Registre uma observação e confirme que ela não muda o status e só aparece no histórico de moderação. Confira responsável, data, ação, anotação e decisão para cada operação, e que recusar, pedir ajustes ou observar sem texto válido é bloqueado no servidor.
6. **Fotos.** Anexe uma imagem a um anúncio de teste. Antes da publicação, o autor e a equipe de moderação podem gerar o link da imagem; visitante e outro Divulgador não podem baixar pelo endereço público nem gerar um link assinado. Após a publicação, a vitrine e o detalhe precisam carregar a foto também sem login. Retire o anúncio da publicação e confirme que o visitante não consegue gerar novos links. Links assinados já concedidos podem funcionar até expirar (até cinco minutos para links novos gerados pela interface). Uma foto ainda vinculada a outro anúncio público continua pública nesse outro contexto.

# Validação da privacidade da nota de curadoria de anúncios

A tabela `ads` mantém as regras de visibilidade das linhas. Para ler anúncios pela API, selecione explicitamente as colunas públicas necessárias; `select=*` não é um contrato público e pode falhar por incluir campos protegidos. As notas e suas cópias são lidas na gestão pela função `list_ads_for_moderation`, que verifica `can_moderate_ads()` no servidor.

## Roteiro com sessões reais

Execute em homologação, com um anúncio gratuito publicado que tenha uma nota de teste fácil de identificar e um anúncio de teste pertencente ao Divulgador. Para validar cópias, tenha também um anúncio de teste em ajustes ou recusado. Não altere anúncios nem atribua cargos na produção para montar esses cenários.

1. Faça as leituras abaixo com a chave publicável do projeto. No teste sem sessão, não envie token de usuário; nos demais, use o token da respectiva sessão. Nunca use uma chave de serviço para testar permissões de usuários.
2. Chame `GET /rest/v1/ads?select=id,title,description,status,photos&status=eq.publicado`. Confirme que o anúncio publicado aparece e que também abre na vitrine. Para o Divulgador, teste a leitura de campos permitidos do próprio anúncio e confirme que o status e o botão de reenvio continuam funcionando.
3. Chame `GET /rest/v1/ads?select=curation_note` e repita a leitura para `rejection_reason`, `adjustment_request` e `returned_draft`, filtrando por um ID de teste. As leituras explícitas devem ser negadas para todos os clientes; um `select=*` também não deve devolver o conteúdo protegido. Se houver consumo por GraphQL, confirme que esses campos não aparecem no esquema público.
4. Chame `POST /rest/v1/rpc/list_ads_for_moderation` e `POST /rest/v1/rpc/curation_ad_queue` com corpo vazio (`{}`). Valide o resultado por sessão:

| Sessão | Gestão de anúncios | Função `list_ads_for_moderation` | Fila `curation_ad_queue` |
| --- | --- | --- | --- |
| Sem sessão | Sem acesso | Sem acesso | Sem acesso |
| Divulgador, inclusive dono do anúncio | Sem acesso | Sem acesso | Lista vazia |
| Admin comum, Marketing, Financeiro ou Desenvolvimento, sem papel autorizado adicional | Sem acesso | Sem acesso | Lista vazia |
| Curadoria, Administrador Sênior ou Master | Nota visível | Retorna a nota | Retorna a nota para anúncios incluídos na fila |

5. Como Divulgador e como Financeiro, consulte também `ad_review_history` para os anúncios de teste. Entradas que trazem a nota de aprovação, recusa ou ajuste não devem aparecer. Confirme que a notificação de recusa ou ajustes continua chegando com o título e sem a nota, inclusive em tempo real. Na gestão autorizada, confira que a nota permanece no histórico de moderação.

## Verificação feita no banco ativo

O catálogo confirmou que `anon` e `authenticated` podem ler o título, mas não podem ler a nota ou suas três cópias diretamente; `anon` também não pode executar as duas funções de curadoria. Não há anúncios publicados ou notas preenchidas no banco ativo, nem conta com o papel de Curadoria atribuído. O roteiro com sessões reais e dados de teste é a validação complementar.

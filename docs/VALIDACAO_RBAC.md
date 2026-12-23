# RBAC — Coé a Boa?

O perfil de acesso é por conta, não por cadastro pessoal. O Divulgador pode editar os próprios dados cadastrais, mas ninguém pode alterar o próprio perfil **de acesso**. A agenda publicada continua pública; os dados privados e a operação não fazem parte dela. O perfil Master no app não concede, por si só, acesso externo ao GitHub nem ao painel do Lovable.

## Tabelas e restrições

- Nenhuma tabela nova. `public.user_roles` recebeu `subrole` e mantém `user_id`, `role`, `created_at` e a chave técnica já existente. O índice `user_roles_one_assignment` restringe a uma atribuição por conta e `user_roles_valid_assignment` valida a combinação de perfil e subperfil.
- `public.profiles.status_conta` guarda o estado cadastral, não a atribuição RBAC. O cadastro público de Divulgador entra como `divulgador` e `pendente`; a criação administrativa é um fluxo separado, autenticado e auditado.
- `public.audit_logs` já existia e recebe alterações de acesso; o arquivamento usa a conta existente e não apaga o histórico. A leitura administrativa exige Master ou Sênior.

## Funções do banco

- Atribuição e consulta: `has_role(uuid, app_role)`, `has_role(uuid, text)`, `current_admin_areas()`, `has_admin_area(text)`, `get_my_account_display_role()` e `rbac_staff(uuid)`.
- Gestão: `rbac_list_users()`, `rbac_manage_user(...)`, `rbac_check_assignment(...)`, `rbac_apply_profile(...)`; a criação administrativa é validada também por `provision_admin_created_account()`.
- Cadastro, integridade e auditoria: `rbac_seed_new_account()`, `rbac_assert_other_master(uuid)`, `rbac_protect_last_master()`, `rbac_preserve_account_history()`, `rbac_central_prevent_self_role()`, `rbac_central_audit_profile()` e `rbac_audit_permission()`.
- Rotinas da Central: `rbac_central_roles(uuid)`, `rbac_central_can_read(uuid)`, `rbac_central_state(jsonb, timestamptz, text)`, `rbac_central_history(uuid)` e `rbac_central_change(uuid[], text, jsonb)`. A autorização das rotinas é reavaliada no servidor.
- Sessão: `rbac_account_active(uuid)` verifica o estado persistido e `rbac_current_account_active()` é a função `SECURITY DEFINER` usada pelas políticas para a própria sessão. Assim, não basta apresentar uma credencial antiga para consultar tabelas autenticadas depois da desativação.

## Políticas RLS aplicadas ou utilizadas

- `rbac_active_session`: política restritiva nas 120 tabelas de `public`; exige conta habilitada para operações autenticadas e não dá nenhuma permissão adicional.
- `user_roles`: `rbac_assignment_read` e `rbac_assignment_private` permitem leitura da própria atribuição ou da liderança, respeitando o estado da conta. Alterações diretas por clientes não têm privilégios de escrita; as mudanças administrativas passam pelo fluxo autorizado.
- Auditoria: `rbac_audit_leadership_only`, `rbac_audit_leadership_read`, `rbac_audit_staff_only`, `rbac_audit_staff_read` e políticas por área já existentes, conforme a tabela de logs.
- Operação: `rbac_area_delete`, `rbac_area_select`, `rbac_area_select_allowed`, `rbac_area_update`, `rbac_sector_read`, `rbac_sector_scope` e `rbac_ops_write`.
- Curadoria: `rbac_artist_curation_update`, `rbac_curadoria_publication_log_insert`, `rbac_curadoria_publication_log_read`, `rbac_curadoria_requests_read`, `rbac_curation_artist_read` e `rbac_curation_catalog`.
- Financeiro e Comercial: `rbac_finance_payment_read`, `rbac_commercial_highlight_read`, `rbac_commercial_highlight_read_all`, `rbac_commercial_plans_read`, `rbac_ad_plans_delete_boundary`, `rbac_ad_plans_insert_boundary`, `rbac_ad_plans_read_boundary` e `rbac_ad_plans_update_boundary`.
- MKT: `rbac_marketing_newsletter_delete`, `rbac_marketing_notification_segments_delete`, `rbac_marketing_notification_segments_insert`, `rbac_marketing_notification_segments_read` e `rbac_marketing_notification_segments_update`.
- Configurações técnicas: `rbac_master_settings_read`, `rbac_master_collaborators_read`, `rbac_technical_delete`, `rbac_technical_insert`, `rbac_technical_select` e `rbac_technical_update`.
- Privacidade: as políticas existentes `profiles_private_account` e `divulgador_requests_private_account` restringem os dados privados do Divulgador sem fechar a agenda pública.

A gestão delegada ao Sênior trata da atribuição dos perfis operacionais; a edição direta do catálogo legado de permissões continua exclusiva do Master. A conferência de RLS em 120 tabelas se refere a `public`: o armazenamento gerenciado tem políticas próprias e não foi alterado nesta etapa.

## Validação em ambiente de teste

1. Cadastrar um Divulgador e verificar perfil Divulgador e estado Pendente. Testar que outro Divulgador não lê nem altera seus dados privados e não abre páginas administrativas por URL.
2. Com cada subperfil Admin, verificar somente a respectiva área e confirmar que gestão de usuários e auditoria estão bloqueadas no app e no backend. Curadoria deve conseguir decidir pedidos na área de Eventos.
3. Com Sênior, verificar acesso às quatro áreas operacionais e auditoria, sem acesso técnico. Confirmar que ações sobre Master, sobre outro Sênior e sobre a própria atribuição são recusadas. Com Master, repetir a tentativa de alterar a própria atribuição e verificar a trava do último Master ativo.
4. Desativar ou arquivar uma conta de teste e conferir que as tabelas autenticadas recusam uma sessão antiga, enquanto comissões, pagamentos e histórico continuam disponíveis aos perfis autorizados.

Não usar contas reais para os testes de remoção. Alterações em Edge Functions precisam ser publicadas no Lovable.

-- Adiciona exclusão segura de contas na Central de Usuários
-- Aplicada no Lovable Cloud pela extensão, com autorização do usuário.
-- Registrada por GeckoAI em 2026-12-26T13:40:14.531Z

CREATE OR REPLACE FUNCTION public.rbac_preserve_account_history()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
BEGIN
 IF TG_OP='UPDATE' AND (NEW.deleted_at IS NULL OR NEW.deleted_at IS NOT DISTINCT FROM OLD.deleted_at) THEN RETURN NEW; END IF;
 -- Only the audited removal transaction may set the tombstone; hard deletes remain blocked.
 IF TG_OP='UPDATE' AND auth.role()='service_role'
   AND current_setting('app.rbac_delete_target',true)=OLD.id::text
   AND NEW.raw_app_meta_data->>'senior_access_state'='archived'
   AND NEW.banned_until='infinity'::timestamptz AND NEW.email IS NULL AND NEW.phone IS NULL
   AND NEW.encrypted_password IS NULL AND NEW.raw_user_meta_data='{}'::jsonb
 THEN RETURN NEW; END IF;
 IF TG_OP='DELETE' AND OLD.last_sign_in_at IS NULL AND OLD.banned_until>now()
   AND OLD.raw_app_meta_data->'divulgador_registration'='true'::jsonb
   AND EXISTS (SELECT 1 FROM public.user_roles WHERE user_id=OLD.id AND role='divulgador')
   AND NOT EXISTS (SELECT 1 FROM public.divulgador_registration_logins WHERE user_id=OLD.id)
   AND NOT EXISTS (SELECT 1 FROM public.divulgador_requests WHERE user_id=OLD.id)
 THEN RETURN OLD; END IF;
 RAISE EXCEPTION 'Desative a conta para preservar o histórico.' USING ERRCODE='42501';
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.rbac_preserve_account_history() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.rbac_delete_user(p_actor uuid, p_target uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE profile_key uuid;
BEGIN
 PERFORM pg_advisory_xact_lock(51202323);
 IF auth.role() IS DISTINCT FROM 'service_role' OR NOT public.rbac_staff(p_actor)
   OR NOT public.is_restricted_senior(p_actor) THEN
   RAISE EXCEPTION 'Somente um Administrador Sênior ativo pode excluir usuários.' USING ERRCODE='42501';
 END IF;
 IF p_target IS NULL OR p_actor=p_target THEN
   RAISE EXCEPTION 'Você não pode excluir a própria conta.' USING ERRCODE='42501';
 END IF;
 PERFORM 1 FROM auth.users WHERE id=p_target AND deleted_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Conta não encontrada.' USING ERRCODE='P0002'; END IF;
 -- Preserve the current rules: this action cannot remove Master or any other Senior (including the last).
 IF EXISTS (SELECT 1 FROM public.user_roles WHERE user_id=p_target AND role::text IN ('master','senior','master_admin'))
   OR EXISTS (SELECT 1 FROM public.app_user_roles ur JOIN public.app_roles r ON r.id=ur.role_id
              WHERE ur.user_id=p_target AND r.name IN ('master','senior','master_admin')) THEN
   RAISE EXCEPTION 'Contas Master e de Administradores Sênior são protegidas contra exclusão.' USING ERRCODE='42501';
 END IF;
 SELECT id INTO profile_key FROM public.profiles WHERE user_id=p_target FOR UPDATE;
 PERFORM set_config('app.rbac_actor',p_actor::text,true);
 PERFORM set_config('app.rbac_delete_target',p_target::text,true);
 UPDATE auth.users SET deleted_at=now(), updated_at=now(), banned_until='infinity'::timestamptz,
   email=NULL, phone=NULL, encrypted_password=NULL, raw_user_meta_data='{}'::jsonb,
   raw_app_meta_data=jsonb_build_object('senior_access_state','archived'),
   confirmation_token='', recovery_token='', email_change_token_new='', email_change_token_current='',
   email_change='', phone_change='', phone_change_token='', reauthentication_token='',
   email_confirmed_at=NULL, phone_confirmed_at=NULL WHERE id=p_target;
 PERFORM set_config('app.rbac_delete_target','',true);
 DELETE FROM auth.refresh_tokens WHERE user_id=p_target::text;
 DELETE FROM auth.sessions WHERE user_id=p_target;
 DELETE FROM auth.identities WHERE user_id=p_target;
 DELETE FROM auth.mfa_factors WHERE user_id=p_target;
 DELETE FROM auth.mfa_recovery_code_sets WHERE user_id=p_target;
 DELETE FROM auth.one_time_tokens WHERE user_id=p_target;
 DELETE FROM auth.oauth_authorizations WHERE user_id=p_target;
 DELETE FROM auth.oauth_consents WHERE user_id=p_target;
 DELETE FROM auth.webauthn_challenges WHERE user_id=p_target;
 DELETE FROM auth.webauthn_credentials WHERE user_id=p_target;
 DELETE FROM public.account_link_requests WHERE source_user=p_target OR target_user=p_target;
 DELETE FROM public.google_recovery_requests WHERE target_user=p_target;
 DELETE FROM public.password_recovery_requests WHERE user_id=p_target;
 DELETE FROM public.whatsapp_access_codes WHERE user_id=p_target;
 DELETE FROM public.whatsapp_verifications WHERE user_id=p_target;
 DELETE FROM public.whatsapp_verification_log WHERE user_id=p_target;
 DELETE FROM public.divulgador_verification_challenges WHERE user_id=p_target;
 DELETE FROM public.divulgador_registration_logins WHERE user_id=p_target;
 DELETE FROM public.divulgador_access_invites WHERE user_id=p_target;
 DELETE FROM public.auth_access_log WHERE user_id=p_target;
 DELETE FROM public.pin_reset_attempts WHERE user_id=p_target;
 DELETE FROM public.admin_pin_sessions WHERE user_id=p_target;
 DELETE FROM public.admin_pin_attempts WHERE user_id=p_target;
 DELETE FROM public.admin_configs WHERE user_id=p_target;
 DELETE FROM public.user_pins WHERE user_id=p_target;
 DELETE FROM public.intranet_edit_grants WHERE user_id=p_target;
 DELETE FROM public.app_user_roles WHERE user_id=p_target;
 DELETE FROM public.user_roles WHERE user_id=p_target;
 DELETE FROM public.app_notifications WHERE user_id=p_target;
 DELETE FROM public.favorite_followups WHERE user_id=p_target;
 DELETE FROM public.user_favorites WHERE user_id=p_target;
 DELETE FROM public.follows WHERE user_id=p_target;
 DELETE FROM public.event_reviews WHERE user_id=p_target;
 DELETE FROM public.divulgador_requests WHERE user_id=p_target;
 DELETE FROM public.collaborators WHERE user_id=p_target;
 DELETE FROM public.promotor_profiles WHERE user_id=p_target;
 DELETE FROM public.contatos WHERE user_id=p_target;
 DELETE FROM public.profiles WHERE user_id=p_target;
 UPDATE public.artist_profiles SET name='Conta excluída', representative_name='Conta excluída',
   representative_phone=NULL, contact_email=NULL, whatsapp=NULL, instagram=NULL, bio=NULL,
   website_url=NULL, spotify=NULL, spotify_url=NULL, youtube=NULL, avatar_url=NULL, cover_url=NULL,
   members=NULL, work_description=NULL, differentials=NULL, technical_needs=NULL, rejection_reason=NULL,
   is_approved=false, is_verified=false WHERE user_id=p_target;
 DELETE FROM public.artist_media m USING public.artist_profiles a WHERE m.artist_id=a.id AND a.user_id=p_target;
 UPDATE public.submissions SET responsible_name=NULL, company_name=NULL, email=NULL, phone=NULL,
   responsible_person=NULL, contact_social=NULL, duvidas_name=CASE WHEN duvidas_source='promotor' THEN NULL ELSE duvidas_name END,
   responsavel_duvidas_whatsapp=CASE WHEN duvidas_source='promotor' THEN NULL ELSE responsavel_duvidas_whatsapp END,
   returned_draft=NULL WHERE user_id=p_target;
 UPDATE public.atrativos SET responsavel_nome=NULL, responsavel_telefone=NULL, responsavel_email=NULL,
   responsavel_redes=NULL, responsavel_id=NULL WHERE responsavel_id=p_target;
 UPDATE public.estabelecimentos SET responsavel_nome=NULL, responsavel_telefone=NULL, responsavel_email=NULL,
   responsavel_redes=NULL, responsavel_id=NULL WHERE responsavel_id=p_target;
 DELETE FROM public.ad_moderation_history h USING public.ads a WHERE h.ad_id=a.id AND a.user_id=p_target;
 DELETE FROM public.ads WHERE user_id=p_target;
 DELETE FROM public.business_highlight_requests h WHERE h.owner_id=p_target OR EXISTS (
   SELECT 1 FROM public.business_pages b WHERE b.id=h.business_id AND b.owner_id=p_target
 ) OR EXISTS (SELECT 1 FROM public.business_promotions p JOIN public.business_pages b ON b.id=p.business_id
              WHERE p.id=h.promotion_id AND (p.owner_id=p_target OR b.owner_id=p_target));
 DELETE FROM public.business_promotions WHERE owner_id=p_target;
 DELETE FROM public.business_pages WHERE owner_id=p_target;
 -- Keep the audit trail but discard copies of the removed profile and contact fields in snapshots.
 UPDATE public.audit_logs SET previous_value=NULL,new_value=NULL,reason=NULL
 WHERE (resource_type IN ('profiles','users') AND resource_id IN (profile_key::text,p_target::text))
   OR (resource_type='submissions' AND EXISTS (SELECT 1 FROM public.submissions s WHERE s.user_id=p_target AND s.id::text=resource_id));
 INSERT INTO public.audit_logs(actor_id,action,resource_type,resource_id,new_value)
 VALUES(p_actor,'account_delete','users',p_target::text,jsonb_build_object('access_state','deleted'));
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.rbac_delete_user(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rbac_delete_user(uuid,uuid) TO service_role;

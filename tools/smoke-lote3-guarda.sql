-- ============================================================================
-- smoke-lote3-guarda.sql — valida a 0182 (Lote 3, C-02): guarda de vínculo
-- ativo por requisição (sigo_pre_request / sigo_acesso_do_chamador) e bloqueio
-- no Auth pelos gatilhos de usuario_empresa e usuario_custom.
--
-- Transação com ROLLBACK; DUAS EMPRESAS SINTÉTICAS, cadastros (usuario_custom,
-- usuario_empresa) e contas do Auth (auth.users + auth.sessions) sintéticos,
-- e-mails @exemplo.test, ids gerados aqui; nenhum UUID fixo, nenhuma linha real
-- usada. A 0183 NÃO é necessária: o teste chama public.sigo_pre_request()
-- direto, SEMPRE com o papel da requisição (prova os grants).
--
-- Parte 1 (guarda): passam anon, service_role, authenticated sem empresa,
-- vínculo ativo por auth_user_id, por e-mail (auth_user_id nulo), e-mail com
-- caixa diferente e super admin real sem vínculo; recusam (PT403,
-- SIGO_ACESSO_DESATIVADO + motivo no detail) vínculo ativo = false, ativo NULO,
-- apagado, "Cliente", só em outra empresa, cadastro inativo, cadastro apagado,
-- usuário desconhecido, super admin só no token e e-mail de um cadastro já
-- ligado a OUTRA conta do Auth.
-- Parte 2 (bloqueio no Auth): a escrita é feita como authenticated com claim de
-- super admin (como a tela) e a conferência, como dono.
--
-- Precisa de privilégio em auth.users/auth.sessions (rodar como postgres). Sem
-- ele o teste FALHA dizendo isso.
--
-- Como rodar (com a 0182 aplicada):
--   supabase db query --linked -f tools/smoke-lote3-guarda.sql
-- Deve terminar com a linha "SMOKE LOTE3-GUARDA OK" e o número de verificações.
-- ============================================================================

begin;

-- chama a guarda com o papel ATUAL e confere o resultado (null = deve passar)
create or replace function public.smoke_lote3_pre_request(p_caso text, p_motivo text)
returns void
language plpgsql
as $f$
declare
  v_estado text;
  v_msg text;
  v_detalhe text;
  v_dica text;
begin
  begin
    perform public.sigo_pre_request();
  exception when others then
    get stacked diagnostics v_estado = returned_sqlstate, v_msg = message_text,
                            v_detalhe = pg_exception_detail, v_dica = pg_exception_hint;
    if v_estado = '42501' then
      raise exception 'FALHOU [%]: o papel % não executa sigo_pre_request (grant faltando): %',
        p_caso, current_user, v_msg;
    end if;
    if p_motivo is null then
      raise exception 'FALHOU [%]: a guarda recusou quem devia passar (% / % / %)',
        p_caso, v_estado, v_msg, v_detalhe;
    end if;
    if v_estado <> 'PT403' or v_msg <> 'SIGO_ACESSO_DESATIVADO'
       or v_detalhe is distinct from p_motivo
       or v_dica is distinct from 'Seu acesso foi desativado ou alterado. Entre novamente.' then
      raise exception 'FALHOU [%]: esperava PT403 / SIGO_ACESSO_DESATIVADO / % e veio % / % / % (hint: %)',
        p_caso, p_motivo, v_estado, v_msg, v_detalhe, v_dica;
    end if;
    return;
  end;
  if p_motivo is not null then
    raise exception 'FALHOU [%]: a guarda deixou passar (esperava a recusa %)', p_caso, p_motivo;
  end if;
end;
$f$;

create or replace function public.smoke_lote3_claims(p_sub uuid, p_email text, p_empresa uuid,
                                                     p_super boolean default false)
returns text
language sql
as $f$
  select jsonb_build_object(
    'role', 'authenticated',
    'sub', p_sub,
    'email', p_email,
    'app_metadata', jsonb_strip_nulls(jsonb_build_object('empresa_id', p_empresa, 'is_super_admin', p_super))
  )::text;
$f$;

grant execute on function public.smoke_lote3_pre_request(text, text) to anon, authenticated, service_role;
grant execute on function public.smoke_lote3_claims(uuid, text, uuid, boolean) to anon, authenticated, service_role;

-- um caso da guarda: a regra chamada pelo dono (nenhum erro é engolido) e a
-- guarda chamada com o papel da requisição. Devolve o número de verificações.
create or replace function public.smoke_lote3_caso(p_caso text, p_papel text, p_claims text, p_esperado text)
returns int
language plpgsql
as $f$
declare
  v_motivo text;
begin
  perform set_config('request.jwt.claims', p_claims, true);
  v_motivo := public.sigo_acesso_do_chamador();
  if v_motivo is distinct from p_esperado then
    raise exception 'FALHOU [%]: sigo_acesso_do_chamador devolveu % e o esperado era %',
      p_caso, coalesce(v_motivo, 'null (passa)'), coalesce(p_esperado, 'null (passa)');
  end if;
  execute format('set local role %I', p_papel);
  perform public.smoke_lote3_pre_request(p_caso, p_esperado);
  reset role;
  return 2;
end;
$f$;

-- conta sintética completa: auth.users (app_metadata como a ponte do login
-- grava) + 2 sessões + usuario_custom ligado pelo auth_user_id
create or replace function public.smoke_lote3_conta(p_quem text, p_empresa uuid, p_perfil text,
                                                    p_super boolean default false)
returns uuid
language plpgsql
as $f$
declare
  v_id uuid := gen_random_uuid();
  v_email text := 'smoke.lote3.' || p_quem || '@exemplo.test';
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data,
                          created_at, updated_at)
    values (v_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v_email,
            jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email'),
                               'empresa_id', p_empresa, 'perfil', p_perfil, 'is_super_admin', p_super),
            '{}'::jsonb, now(), now());
  insert into auth.sessions (id, user_id, created_at, updated_at)
    values (gen_random_uuid(), v_id, now(), now()),
           (gen_random_uuid(), v_id, now(), now());
  insert into public.usuario_custom (auth_user_id, email, senha_hash, nome_completo, empresa_id,
                                     is_super_admin, ativo)
    values (v_id, v_email, 'smoke-sem-senha', 'Smoke Lote3 ' || p_quem, p_empresa, p_super, true);
  return v_id;
end;
$f$;

create or replace function public.smoke_lote3_estado(p_id uuid, out sessoes int, out banido_ate timestamptz,
                                                     out meta jsonb)
language sql
as $f$
  select (select count(*)::int from auth.sessions s where s.user_id = p_id),
         (select u.banned_until from auth.users u where u.id = p_id),
         (select u.raw_app_meta_data from auth.users u where u.id = p_id);
$f$;

do $$
declare
  v_e1 uuid;
  v_e2 uuid;
  v_n int := 0;
  v_dono oid;
  v_tela text;          -- claims do super admin da tela que grava
  v_rows bigint;
  v_ses int;
  v_ban timestamptz;
  v_meta jsonb;
  v_quem text;
  v_id uuid;
  -- guarda
  v_g_ok uuid;
  v_g_super uuid;
  v_g_falso uuid;
  -- bloqueio
  v_b_unico uuid;
  v_ue_unico uuid;
  v_b_dois_a uuid;
  v_ue_dois_a_e2 uuid;
  v_b_dois_b uuid;
  v_ue_dois_b_e1 uuid;
  v_b_perfil uuid;
  v_ue_perfil uuid;
  v_b_cliente uuid;
  v_ue_cliente uuid;
  v_b_uc_inativo uuid;
  v_b_uc_apagado uuid;
  v_b_uc_delete uuid;
  v_b_super uuid;
  v_b_login uuid;
  v_ue_login uuid;
begin
  -- 0. a 0182 está aplicada? grants e privilégios ------------------------------------------------------------
  if to_regprocedure('public.sigo_acesso_do_chamador()') is null
     or to_regprocedure('public.sigo_pre_request()') is null
     or to_regprocedure('public.sigo_sincroniza_auth_do_usuario(text,uuid,boolean,uuid)') is null then
    raise exception 'A 0182 não está aplicada (faltam as funções da guarda).';
  end if;
  if not exists (select 1 from pg_trigger
                  where tgrelid = 'public.usuario_empresa'::regclass
                    and tgname = 'usuario_empresa_sincroniza_auth' and not tgisinternal)
     or not exists (select 1 from pg_trigger
                     where tgrelid = 'public.usuario_custom'::regclass
                       and tgname = 'usuario_custom_sincroniza_auth' and not tgisinternal) then
    raise exception 'A 0182 não está aplicada (faltam os gatilhos *_sincroniza_auth).';
  end if;
  v_n := v_n + 1;

  if not (has_function_privilege('anon', 'public.sigo_pre_request()', 'EXECUTE')
          and has_function_privilege('authenticated', 'public.sigo_pre_request()', 'EXECUTE')
          and has_function_privilege('service_role', 'public.sigo_pre_request()', 'EXECUTE')) then
    raise exception 'FALHOU: anon/authenticated/service_role sem EXECUTE em sigo_pre_request (ligar a 0183 derrubaria a API)';
  end if;
  v_n := v_n + 1;
  if has_function_privilege('anon', 'public.sigo_acesso_do_chamador()', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.sigo_acesso_do_chamador()', 'EXECUTE')
     or has_function_privilege('anon', 'public.sigo_sincroniza_auth_do_usuario(text,uuid,boolean,uuid)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.sigo_sincroniza_auth_do_usuario(text,uuid,boolean,uuid)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.usuario_empresa_sincroniza_auth()', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.usuario_custom_sincroniza_auth()', 'EXECUTE') then
    raise exception 'FALHOU: função interna da 0182 executável pela API (anon/authenticated)';
  end if;
  v_n := v_n + 1;

  if not has_function_privilege(current_user, 'public.sigo_acesso_do_chamador()', 'EXECUTE') then
    raise exception 'SEM PRIVILÉGIO: o papel % (que roda o teste) não executa sigo_acesso_do_chamador. Rode como postgres.',
      current_user;
  end if;
  if not (has_table_privilege(current_user, 'auth.users', 'SELECT')
          and has_table_privilege(current_user, 'auth.users', 'INSERT')
          and has_table_privilege(current_user, 'auth.users', 'UPDATE')
          and has_table_privilege(current_user, 'auth.sessions', 'SELECT')
          and has_table_privilege(current_user, 'auth.sessions', 'INSERT')
          and has_table_privilege(current_user, 'auth.sessions', 'DELETE')) then
    raise exception 'SEM PRIVILÉGIO: o papel % (que roda o teste) não lê/grava auth.users e auth.sessions; o teste do bloqueio no Auth não pode rodar. Rode como postgres.',
      current_user;
  end if;
  select p.proowner into v_dono from pg_proc p
   where p.oid = to_regprocedure('public.sigo_sincroniza_auth_do_usuario(text,uuid,boolean,uuid)');
  if not (has_table_privilege(v_dono, 'auth.users', 'SELECT')
          and has_table_privilege(v_dono, 'auth.users', 'UPDATE')
          and has_table_privilege(v_dono, 'auth.sessions', 'SELECT')
          and has_table_privilege(v_dono, 'auth.sessions', 'DELETE')) then
    raise exception 'SEM PRIVILÉGIO: o dono das funções da 0182 (%) não lê/atualiza auth.users ou não apaga auth.sessions. Os gatilhos só avisam (warning): NÃO derrubam sessão nem banem no Auth. A guarda da 0183 continua barrando a Data API.',
      pg_get_userbyid(v_dono);
  end if;
  v_n := v_n + 1;

  -- dados sintéticos ---------------------------------------------------------------------------------------------
  insert into public.empresa (nome) values ('SMOKE LOTE3 empresa sintética') returning id into v_e1;
  insert into public.empresa (nome) values ('SMOKE LOTE3 outra empresa sintética') returning id into v_e2;
  raise notice '== empresas sintéticas: % e %', v_e1, v_e2;

  -- 1. GUARDA ====================================================================================================
  v_g_ok := public.smoke_lote3_conta('g_ok', v_e1, 'Admin');
  v_g_super := public.smoke_lote3_conta('g_super', null, null, true);
  v_g_falso := public.smoke_lote3_conta('g_falso_super', v_e1, 'Admin');

  -- cadastros SEM auth_user_id (casam pelo e-mail)
  insert into public.usuario_custom (email, senha_hash, nome_completo, empresa_id, ativo, deleted_at)
    values
      ('smoke.lote3.g_email@exemplo.test', 'smoke-sem-senha', 'Smoke Lote3', v_e1, true, null),
      ('Smoke.Lote3.G_Caixa@exemplo.test', 'smoke-sem-senha', 'Smoke Lote3', v_e1, true, null),
      ('smoke.lote3.g_vinc_inativo@exemplo.test', 'smoke-sem-senha', 'Smoke Lote3', v_e1, true, null),
      ('smoke.lote3.g_vinc_nulo@exemplo.test', 'smoke-sem-senha', 'Smoke Lote3', v_e1, true, null),
      ('smoke.lote3.g_vinc_apagado@exemplo.test', 'smoke-sem-senha', 'Smoke Lote3', v_e1, true, null),
      ('smoke.lote3.g_cliente@exemplo.test', 'smoke-sem-senha', 'Smoke Lote3', v_e1, true, null),
      ('smoke.lote3.g_outra@exemplo.test', 'smoke-sem-senha', 'Smoke Lote3', v_e2, true, null),
      ('smoke.lote3.g_uc_inativo@exemplo.test', 'smoke-sem-senha', 'Smoke Lote3', v_e1, false, null),
      ('smoke.lote3.g_uc_apagado@exemplo.test', 'smoke-sem-senha', 'Smoke Lote3', v_e1, true, now());

  insert into public.usuario_empresa (empresa_id, usuario_email, perfil, ativo, deleted_at, nome_completo)
    values
      (v_e1, 'smoke.lote3.g_ok@exemplo.test', 'Admin', true, null, 'Smoke Lote3'),
      (v_e1, 'smoke.lote3.g_falso_super@exemplo.test', 'Admin', true, null, 'Smoke Lote3'),
      (v_e1, 'smoke.lote3.g_email@exemplo.test', 'Gestor', true, null, 'Smoke Lote3'),
      (v_e1, 'Smoke.Lote3.G_CAIXA@Exemplo.Test', 'Compras', true, null, 'Smoke Lote3'),
      (v_e1, 'smoke.lote3.g_vinc_inativo@exemplo.test', 'Admin', false, null, 'Smoke Lote3'),
      (v_e1, 'smoke.lote3.g_vinc_nulo@exemplo.test', 'Admin', null, null, 'Smoke Lote3'),
      (v_e1, 'smoke.lote3.g_vinc_apagado@exemplo.test', 'Admin', true, now(), 'Smoke Lote3'),
      (v_e1, 'smoke.lote3.g_cliente@exemplo.test', 'Cliente', true, null, 'Smoke Lote3'),
      (v_e2, 'smoke.lote3.g_outra@exemplo.test', 'Admin', true, null, 'Smoke Lote3'),
      (v_e1, 'smoke.lote3.g_uc_inativo@exemplo.test', 'Admin', true, null, 'Smoke Lote3'),
      (v_e1, 'smoke.lote3.g_uc_apagado@exemplo.test', 'Admin', true, null, 'Smoke Lote3');

  -- 1a. passam
  v_n := v_n + public.smoke_lote3_caso('anon', 'anon', '{"role":"anon"}', null);
  if pg_has_role(current_user, 'service_role', 'MEMBER') then
    v_n := v_n + public.smoke_lote3_caso('service_role', 'service_role', '{"role":"service_role"}', null);
  else
    raise notice '[service_role] PULADO: o usuário da consulta não pode assumir service_role';
  end if;
  v_n := v_n + public.smoke_lote3_caso('sem empresa e sem super', 'authenticated',
    public.smoke_lote3_claims(gen_random_uuid(), 'smoke.lote3.sem_empresa@exemplo.test', null, false), null);
  v_n := v_n + public.smoke_lote3_caso('vínculo ativo por auth_user_id', 'authenticated',
    public.smoke_lote3_claims(v_g_ok, 'smoke.lote3.g_ok@exemplo.test', v_e1), null);
  v_n := v_n + public.smoke_lote3_caso('vínculo ativo por e-mail (auth_user_id nulo)', 'authenticated',
    public.smoke_lote3_claims(gen_random_uuid(), 'smoke.lote3.g_email@exemplo.test', v_e1), null);
  v_n := v_n + public.smoke_lote3_caso('e-mail com caixa diferente', 'authenticated',
    public.smoke_lote3_claims(gen_random_uuid(), 'SMOKE.LOTE3.G_CAIXA@EXEMPLO.TEST', v_e1), null);
  v_n := v_n + public.smoke_lote3_caso('super admin real sem vínculo', 'authenticated',
    public.smoke_lote3_claims(v_g_super, 'smoke.lote3.g_super@exemplo.test', v_e2, true), null);
  raise notice '[guarda] OK passam anon, servidor, sem empresa, vínculo ativo (id, e-mail, caixa) e super real';

  -- 1b. recusam
  v_n := v_n + public.smoke_lote3_caso('vínculo ativo = false', 'authenticated',
    public.smoke_lote3_claims(gen_random_uuid(), 'smoke.lote3.g_vinc_inativo@exemplo.test', v_e1), 'SEM_VINCULO');
  v_n := v_n + public.smoke_lote3_caso('vínculo ativo NULO', 'authenticated',
    public.smoke_lote3_claims(gen_random_uuid(), 'smoke.lote3.g_vinc_nulo@exemplo.test', v_e1), 'SEM_VINCULO');
  v_n := v_n + public.smoke_lote3_caso('vínculo apagado', 'authenticated',
    public.smoke_lote3_claims(gen_random_uuid(), 'smoke.lote3.g_vinc_apagado@exemplo.test', v_e1), 'SEM_VINCULO');
  v_n := v_n + public.smoke_lote3_caso('perfil Cliente', 'authenticated',
    public.smoke_lote3_claims(gen_random_uuid(), 'smoke.lote3.g_cliente@exemplo.test', v_e1), 'SEM_VINCULO');
  v_n := v_n + public.smoke_lote3_caso('vínculo só em outra empresa', 'authenticated',
    public.smoke_lote3_claims(gen_random_uuid(), 'smoke.lote3.g_outra@exemplo.test', v_e1), 'SEM_VINCULO');
  v_n := v_n + public.smoke_lote3_caso('usuario_custom inativo', 'authenticated',
    public.smoke_lote3_claims(gen_random_uuid(), 'smoke.lote3.g_uc_inativo@exemplo.test', v_e1), 'USUARIO_INATIVO');
  v_n := v_n + public.smoke_lote3_caso('usuario_custom apagado', 'authenticated',
    public.smoke_lote3_claims(gen_random_uuid(), 'smoke.lote3.g_uc_apagado@exemplo.test', v_e1), 'USUARIO_INATIVO');
  v_n := v_n + public.smoke_lote3_caso('usuário desconhecido com empresa', 'authenticated',
    public.smoke_lote3_claims(gen_random_uuid(), 'smoke.lote3.ninguem@exemplo.test', v_e1), 'USUARIO_INATIVO');
  v_n := v_n + public.smoke_lote3_caso('super admin só no token', 'authenticated',
    public.smoke_lote3_claims(v_g_falso, 'smoke.lote3.g_falso_super@exemplo.test', v_e1, true), 'SUPER_ADMIN_REVOGADO');
  v_n := v_n + public.smoke_lote3_caso('e-mail de cadastro ligado a OUTRA conta do Auth', 'authenticated',
    public.smoke_lote3_claims(gen_random_uuid(), 'smoke.lote3.g_ok@exemplo.test', v_e1), 'USUARIO_INATIVO');
  raise notice '[guarda] OK recusas com PT403 / SIGO_ACESSO_DESATIVADO e o motivo no detail';

  -- 2. BLOQUEIO NO AUTH ==========================================================================================
  v_b_unico := public.smoke_lote3_conta('b_unico', v_e1, 'Admin');
  insert into public.usuario_empresa (empresa_id, usuario_email, perfil, ativo, nome_completo)
    values (v_e1, 'smoke.lote3.b_unico@exemplo.test', 'Admin', true, 'Smoke Lote3') returning id into v_ue_unico;

  v_b_dois_a := public.smoke_lote3_conta('b_dois_a', v_e1, 'Admin');
  insert into public.usuario_empresa (empresa_id, usuario_email, perfil, ativo, nome_completo)
    values (v_e1, 'smoke.lote3.b_dois_a@exemplo.test', 'Admin', true, 'Smoke Lote3');
  insert into public.usuario_empresa (empresa_id, usuario_email, perfil, ativo, nome_completo)
    values (v_e2, 'smoke.lote3.b_dois_a@exemplo.test', 'Gestor', true, 'Smoke Lote3') returning id into v_ue_dois_a_e2;

  v_b_dois_b := public.smoke_lote3_conta('b_dois_b', v_e1, 'Admin');
  insert into public.usuario_empresa (empresa_id, usuario_email, perfil, ativo, nome_completo)
    values (v_e1, 'smoke.lote3.b_dois_b@exemplo.test', 'Admin', true, 'Smoke Lote3') returning id into v_ue_dois_b_e1;
  insert into public.usuario_empresa (empresa_id, usuario_email, perfil, ativo, nome_completo)
    values (v_e2, 'smoke.lote3.b_dois_b@exemplo.test', 'Gestor', true, 'Smoke Lote3');

  v_b_perfil := public.smoke_lote3_conta('b_perfil', v_e1, 'Compras');
  insert into public.usuario_empresa (empresa_id, usuario_email, perfil, ativo, nome_completo)
    values (v_e1, 'smoke.lote3.b_perfil@exemplo.test', 'Compras', true, 'Smoke Lote3') returning id into v_ue_perfil;

  v_b_cliente := public.smoke_lote3_conta('b_cliente', v_e1, 'Admin');
  insert into public.usuario_empresa (empresa_id, usuario_email, perfil, ativo, nome_completo)
    values (v_e1, 'smoke.lote3.b_cliente@exemplo.test', 'Admin', true, 'Smoke Lote3') returning id into v_ue_cliente;

  v_b_uc_inativo := public.smoke_lote3_conta('b_uc_inativo', v_e1, 'Admin');
  v_b_uc_apagado := public.smoke_lote3_conta('b_uc_apagado', v_e1, 'Admin');
  v_b_uc_delete := public.smoke_lote3_conta('b_uc_delete', v_e1, 'Admin');
  insert into public.usuario_empresa (empresa_id, usuario_email, perfil, ativo, nome_completo)
    values (v_e1, 'smoke.lote3.b_uc_inativo@exemplo.test', 'Admin', true, 'Smoke Lote3'),
           (v_e1, 'smoke.lote3.b_uc_apagado@exemplo.test', 'Admin', true, 'Smoke Lote3'),
           (v_e1, 'smoke.lote3.b_uc_delete@exemplo.test', 'Admin', true, 'Smoke Lote3');

  v_b_super := public.smoke_lote3_conta('b_super', v_e1, 'Admin', true);   -- super admin SEM vínculo

  v_b_login := public.smoke_lote3_conta('b_login', v_e1, 'Admin');
  insert into public.usuario_empresa (empresa_id, usuario_email, perfil, ativo, nome_completo)
    values (v_e1, 'smoke.lote3.b_login@exemplo.test', 'Admin', true, 'Smoke Lote3') returning id into v_ue_login;

  -- 2.0 criar vínculo (gatilho de INSERT) não derruba nem bane ninguém
  foreach v_id in array array[v_b_unico, v_b_dois_a, v_b_dois_b, v_b_perfil, v_b_cliente, v_b_uc_inativo,
                              v_b_uc_apagado, v_b_uc_delete, v_b_super, v_b_login] loop
    select * into v_ses, v_ban, v_meta from public.smoke_lote3_estado(v_id);
    if v_ses <> 2 or v_ban is not null then
      raise exception 'FALHOU [insert]: criar vínculo mexeu na conta % (sessões %, banida até %)', v_id, v_ses, v_ban;
    end if;
    v_n := v_n + 1;
  end loop;

  v_tela := public.smoke_lote3_claims(gen_random_uuid(), 'smoke.lote3.tela_super@exemplo.test', v_e1, true);

  -- 2.1 desativar o ÚNICO vínculo: sessões apagadas, empresa_id fora do app_metadata, conta banida
  perform set_config('request.jwt.claims', v_tela, true);
  set local role authenticated;
  update public.usuario_empresa set ativo = false where id = v_ue_unico;
  get diagnostics v_rows = row_count;
  reset role;
  if v_rows <> 1 then raise exception 'FALHOU [b_unico]: a tela do super admin não desativou o vínculo'; end if;
  select * into v_ses, v_ban, v_meta from public.smoke_lote3_estado(v_b_unico);
  if v_ses <> 0 then raise exception 'FALHOU [b_unico]: sobraram % sessões', v_ses; end if;
  v_n := v_n + 1;
  if v_meta ? 'empresa_id' or v_meta ? 'perfil' then
    raise exception 'FALHOU [b_unico]: empresa_id/perfil continuam no app_metadata (%)', v_meta;
  end if;
  v_n := v_n + 1;
  if v_ban is null or v_ban <= now() + interval '50 years' then
    raise exception 'FALHOU [b_unico]: conta não foi banida (banned_until %)', v_ban;
  end if;
  v_n := v_n + 1;
  raise notice '[b_unico] OK desativar o único vínculo derruba, limpa o app_metadata e bane';

  -- 2.2 reativar: banimento retirado, sessão nova intacta
  insert into auth.sessions (id, user_id, created_at, updated_at) values (gen_random_uuid(), v_b_unico, now(), now());
  perform set_config('request.jwt.claims', v_tela, true);
  set local role authenticated;
  update public.usuario_empresa set ativo = true where id = v_ue_unico;
  get diagnostics v_rows = row_count;
  reset role;
  if v_rows <> 1 then raise exception 'FALHOU [reativar]: a tela do super admin não reativou o vínculo'; end if;
  select * into v_ses, v_ban, v_meta from public.smoke_lote3_estado(v_b_unico);
  if v_ban is not null then raise exception 'FALHOU [reativar]: banimento não foi retirado (%)', v_ban; end if;
  v_n := v_n + 1;
  if v_ses <> 1 then raise exception 'FALHOU [reativar]: reativar derrubou sessão (sobraram %)', v_ses; end if;
  v_n := v_n + 1;
  raise notice '[reativar] OK banimento retirado sem derrubar';

  -- 2.3 desativar um vínculo de quem tem OUTRO vínculo interno ativo
  --     a) o desativado NÃO é o do app_metadata: empresa_id fica
  perform set_config('request.jwt.claims', v_tela, true);
  set local role authenticated;
  update public.usuario_empresa set ativo = false where id = v_ue_dois_a_e2;
  get diagnostics v_rows = row_count;
  reset role;
  if v_rows <> 1 then raise exception 'FALHOU [b_dois_a]: a tela do super admin não desativou o vínculo'; end if;
  select * into v_ses, v_ban, v_meta from public.smoke_lote3_estado(v_b_dois_a);
  if v_ses <> 0 then raise exception 'FALHOU [b_dois_a]: sobraram % sessões', v_ses; end if;
  v_n := v_n + 1;
  if v_ban is not null then raise exception 'FALHOU [b_dois_a]: baniu quem ainda tem vínculo ativo'; end if;
  v_n := v_n + 1;
  if v_meta ->> 'empresa_id' is distinct from v_e1::text then
    raise exception 'FALHOU [b_dois_a]: tirou empresa_id que não apontava para a empresa desativada (%)', v_meta;
  end if;
  v_n := v_n + 1;
  --     b) o desativado É o do app_metadata: empresa_id sai, conta não é banida
  perform set_config('request.jwt.claims', v_tela, true);
  set local role authenticated;
  update public.usuario_empresa set ativo = false where id = v_ue_dois_b_e1;
  get diagnostics v_rows = row_count;
  reset role;
  if v_rows <> 1 then raise exception 'FALHOU [b_dois_b]: a tela do super admin não desativou o vínculo'; end if;
  select * into v_ses, v_ban, v_meta from public.smoke_lote3_estado(v_b_dois_b);
  if v_ses <> 0 then raise exception 'FALHOU [b_dois_b]: sobraram % sessões', v_ses; end if;
  v_n := v_n + 1;
  if v_ban is not null then raise exception 'FALHOU [b_dois_b]: baniu quem ainda tem vínculo ativo'; end if;
  v_n := v_n + 1;
  if v_meta ? 'empresa_id' then
    raise exception 'FALHOU [b_dois_b]: empresa_id da empresa desativada ficou no app_metadata (%)', v_meta;
  end if;
  v_n := v_n + 1;
  raise notice '[b_dois] OK derruba sem banir; empresa_id só sai se era a desativada';

  -- 2.4 mudar o perfil entre internos: sessões apagadas, não banida
  perform set_config('request.jwt.claims', v_tela, true);
  set local role authenticated;
  update public.usuario_empresa set perfil = 'Financeiro' where id = v_ue_perfil;
  get diagnostics v_rows = row_count;
  reset role;
  if v_rows <> 1 then raise exception 'FALHOU [b_perfil]: a tela do super admin não mudou o perfil'; end if;
  select * into v_ses, v_ban, v_meta from public.smoke_lote3_estado(v_b_perfil);
  if v_ses <> 0 then raise exception 'FALHOU [b_perfil]: mudar o perfil não derrubou (sobraram %)', v_ses; end if;
  v_n := v_n + 1;
  if v_ban is not null then raise exception 'FALHOU [b_perfil]: baniu quem só mudou de perfil'; end if;
  v_n := v_n + 1;
  raise notice '[b_perfil] OK mudar o perfil reemite a sessão sem banir';

  -- 2.5 virar "Cliente": como desativar
  perform set_config('request.jwt.claims', v_tela, true);
  set local role authenticated;
  update public.usuario_empresa set perfil = 'Cliente' where id = v_ue_cliente;
  get diagnostics v_rows = row_count;
  reset role;
  if v_rows <> 1 then raise exception 'FALHOU [b_cliente]: a tela do super admin não mudou o perfil'; end if;
  select * into v_ses, v_ban, v_meta from public.smoke_lote3_estado(v_b_cliente);
  if v_ses <> 0 then raise exception 'FALHOU [b_cliente]: sobraram % sessões', v_ses; end if;
  v_n := v_n + 1;
  if v_meta ? 'empresa_id' then raise exception 'FALHOU [b_cliente]: empresa_id ficou no app_metadata (%)', v_meta; end if;
  v_n := v_n + 1;
  if v_ban is null or v_ban <= now() + interval '50 years' then
    raise exception 'FALHOU [b_cliente]: virar Cliente não baniu (banned_until %)', v_ban;
  end if;
  v_n := v_n + 1;
  raise notice '[b_cliente] OK virar Cliente derruba e bane';

  -- 2.6 usuario_custom.ativo = false e deleted_at (tela do super admin): sessões apagadas e banida
  perform set_config('request.jwt.claims', v_tela, true);
  set local role authenticated;
  update public.usuario_custom set ativo = false where auth_user_id = v_b_uc_inativo;
  get diagnostics v_rows = row_count;
  reset role;
  if v_rows <> 1 then raise exception 'FALHOU [b_uc_inativo]: a tela do super admin não desativou o usuário'; end if;
  perform set_config('request.jwt.claims', v_tela, true);
  set local role authenticated;
  update public.usuario_custom set deleted_at = now() where auth_user_id = v_b_uc_apagado;
  get diagnostics v_rows = row_count;
  reset role;
  if v_rows <> 1 then raise exception 'FALHOU [b_uc_apagado]: a tela do super admin não apagou o usuário'; end if;
  -- apagar a linha de vez (servidor/dono)
  delete from public.usuario_custom where auth_user_id = v_b_uc_delete;
  get diagnostics v_rows = row_count;
  if v_rows <> 1 then raise exception 'FALHOU [b_uc_delete]: não apagou a linha'; end if;

  foreach v_quem in array array['b_uc_inativo', 'b_uc_apagado', 'b_uc_delete'] loop
    v_id := case v_quem when 'b_uc_inativo' then v_b_uc_inativo
                        when 'b_uc_apagado' then v_b_uc_apagado
                        else v_b_uc_delete end;
    select * into v_ses, v_ban, v_meta from public.smoke_lote3_estado(v_id);
    if v_ses <> 0 then raise exception 'FALHOU [%]: sobraram % sessões', v_quem, v_ses; end if;
    v_n := v_n + 1;
    if v_ban is null or v_ban <= now() + interval '50 years' then
      raise exception 'FALHOU [%]: conta não foi banida (banned_until %)', v_quem, v_ban;
    end if;
    v_n := v_n + 1;
    if v_meta ? 'empresa_id' then
      raise exception 'FALHOU [%]: empresa_id ficou no app_metadata (%)', v_quem, v_meta;
    end if;
    v_n := v_n + 1;
  end loop;
  raise notice '[usuario_custom] OK inativo, apagado (lógico) e apagado (linha) derrubam e banem';

  -- 2.6b usuário recriado: o cadastro antigo (apagado) segue ligado à conta banida; o novo ainda não tem
  --      auth_user_id (o login-custom adota a conta pelo e-mail). Um vínculo novo tem de tirar o banimento,
  --      senão o login do recriado não abre sessão.
  insert into public.usuario_custom (email, senha_hash, nome_completo, empresa_id, ativo)
    values ('smoke.lote3.b_uc_apagado@exemplo.test', 'smoke-sem-senha', 'Smoke Lote3 recriado', v_e2, true);
  insert into public.usuario_empresa (empresa_id, usuario_email, perfil, ativo, nome_completo)
    values (v_e2, 'smoke.lote3.b_uc_apagado@exemplo.test', 'Gestor', true, 'Smoke Lote3 recriado');
  select * into v_ses, v_ban, v_meta from public.smoke_lote3_estado(v_b_uc_apagado);
  if v_ban is not null then
    raise exception 'FALHOU [recriado]: a conta do usuário recriado seguiu banida (%)', v_ban;
  end if;
  v_n := v_n + 1;
  raise notice '[recriado] OK vínculo novo do usuário recriado tira o banimento';

  -- 2.7 perder o super admin: sessões apagadas e is_super_admin = false no app_metadata
  perform set_config('request.jwt.claims', v_tela, true);
  set local role authenticated;
  update public.usuario_custom set is_super_admin = false where auth_user_id = v_b_super;
  get diagnostics v_rows = row_count;
  reset role;
  if v_rows <> 1 then raise exception 'FALHOU [b_super]: a tela do super admin não tirou o super admin'; end if;
  select * into v_ses, v_ban, v_meta from public.smoke_lote3_estado(v_b_super);
  if v_ses <> 0 then raise exception 'FALHOU [b_super]: sobraram % sessões', v_ses; end if;
  v_n := v_n + 1;
  if v_meta -> 'is_super_admin' is distinct from 'false'::jsonb then
    raise exception 'FALHOU [b_super]: app_metadata segue com is_super_admin (%)', v_meta;
  end if;
  v_n := v_n + 1;
  -- sem nenhum vínculo, perder o super admin é perder o acesso
  if v_ban is null or v_ban <= now() + interval '50 years' then
    raise exception 'FALHOU [b_super]: ex-super admin sem vínculo não foi banido (banned_until %)', v_ban;
  end if;
  v_n := v_n + 1;
  raise notice '[b_super] OK perder o super admin derruba e limpa o app_metadata';

  -- 2.8 updates que NÃO mudam o acesso não derrubam ninguém
  --     a) o login-custom (servidor): regrava hash e auth_user_id; e um update com o objeto inteiro
  if pg_has_role(current_user, 'service_role', 'MEMBER') then
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
    set local role service_role;
  else
    raise notice '[b_login] service_role indisponível: o update do login roda como dono';
  end if;
  update public.usuario_custom set senha_hash = 'smoke-hash-novo', auth_user_id = v_b_login
   where auth_user_id = v_b_login;
  get diagnostics v_rows = row_count;
  if v_rows <> 1 then reset role; raise exception 'FALHOU [b_login]: o update do login não pegou a linha'; end if;
  update public.usuario_custom
     set senha_hash = 'smoke-hash-de-novo', ativo = true, deleted_at = null, is_super_admin = false
   where auth_user_id = v_b_login;
  get diagnostics v_rows = row_count;
  reset role;
  if v_rows <> 1 then raise exception 'FALHOU [b_login]: o update com o objeto inteiro não pegou a linha'; end if;
  --     b) o próprio usuário salva "Meu Perfil" mandando o vínculo inteiro (perfil e ativo iguais)
  perform set_config('request.jwt.claims',
    public.smoke_lote3_claims(v_b_login, 'smoke.lote3.b_login@exemplo.test', v_e1), true);
  set local role authenticated;
  update public.usuario_empresa set nome_completo = 'Smoke Lote3 nome novo', perfil = 'Admin', ativo = true
   where id = v_ue_login;
  get diagnostics v_rows = row_count;
  reset role;
  if v_rows <> 1 then raise exception 'FALHOU [b_login]: Meu Perfil não gravou o próprio vínculo'; end if;
  select * into v_ses, v_ban, v_meta from public.smoke_lote3_estado(v_b_login);
  if v_ses <> 2 then raise exception 'FALHOU [b_login]: update sem mudança de acesso derrubou sessão (sobraram %)', v_ses; end if;
  v_n := v_n + 1;
  if v_ban is not null then raise exception 'FALHOU [b_login]: update sem mudança de acesso baniu a conta'; end if;
  v_n := v_n + 1;
  if v_meta ->> 'empresa_id' is distinct from v_e1::text then
    raise exception 'FALHOU [b_login]: update sem mudança de acesso mexeu no app_metadata (%)', v_meta;
  end if;
  v_n := v_n + 1;
  raise notice '[b_login] OK login e Meu Perfil não derrubam sessão';

  perform set_config('request.jwt.claims', '', true);
  perform set_config('smoke.lote3_ok', v_n::text, true);
  raise notice '============ SMOKE LOTE3-GUARDA OK (% verificações) ============', v_n;
end;
$$;

select 'SMOKE LOTE3-GUARDA OK: guarda de vínculo ativo e bloqueio no Auth (0182)' as res,
       current_setting('smoke.lote3_ok', true)::int as verificacoes_ok;

rollback;

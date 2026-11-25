-- ============================================================================
-- 0182 — Lote 3 (C-02, varredura nov/2026): quem é desativado, vira "Cliente" ou
-- perde o super admin perde o acesso NA HORA (guarda por requisição + bloqueio
-- no Auth)
--
-- FURO (C-02): toda a RLS e as RPCs confiam só no JWT: current_empresa_id() e
-- current_user_is_super_admin() (0014) leem a claim do app_metadata, e ninguém
-- confere se o vínculo continua ativo. Desativar o vínculo, desativar ou apagar
-- o usuário, rebaixá-lo a "Cliente" ou tirar o super admin não mexe no Supabase
-- Auth: o JWT antigo segue valendo (até 1 hora), o refresh token renova para
-- sempre, e a mesma senha do SIGO abre sessão nova direto no GoTrue com o
-- empresa_id antigo. Um ex-funcionário seguiria lendo e gravando os dados da
-- empresa pelo PostgREST; um ex-super admin, de todas as empresas.
--
-- AGORA (regra aprovada pelo dono: desativado, "Cliente" ou sem super admin cai
-- na hora):
--   1. sigo_acesso_do_chamador(): diz se o chamador autenticado ainda tem acesso
--      à empresa do token (usuario_custom ativo + vínculo ativo = true, não
--      apagado e não "Cliente"; ou super admin de verdade na tabela). Critério
--      ESTRITO: ativo nulo NÃO é ativo (o mesmo do login-custom, do
--      trocar-empresa e do tem_permissao da 0147);
--   2. sigo_pre_request(): a guarda que o PostgREST roda antes de CADA
--      requisição da Data API (db_pre_request). Recusa com HTTP 403
--      (SIGO_ACESSO_DESATIVADO). Cobre tabelas e RPCs de uma vez, sem mexer em
--      current_empresa_id(), current_user_is_super_admin() nem
--      exigir_empresa_do_chamador() (centenas de policies e 31 RPCs). NÃO cobre
--      Storage nem Realtime. Esta migração só CRIA a guarda; quem liga é a 0183;
--   3. gatilhos em usuario_empresa e usuario_custom: ao perder o acesso, apagam
--      as sessões do Auth (o refresh deixa de valer), tiram empresa_id/perfil do
--      app_metadata e banem a conta no Auth (nem login nem getUser); ao ganhar o
--      acesso de volta, tiram o banimento (inclusive no INSERT de um cadastro
--      novo, que só pode tirar o banimento). Não há função central de escrita
--      nesses cadastros (telas do super admin gravam direto pela API, e o
--      servidor também grava), por isso é gatilho.
--
-- POR QUE ASSIM:
--   * a guarda engole erro inesperado (raise warning e deixa passar): um defeito
--     nela derrubaria a API inteira, e a RLS continua valendo como hoje;
--   * o bloqueio no Auth também engole erro, passo a passo: desativar um usuário
--     NUNCA pode falhar por causa do Auth (por exemplo, se o papel dono destas
--     funções não tiver privilégio no schema auth). Nesse caso a guarda da 0183
--     continua barrando a Data API;
--   * uma função de gatilho POR TABELA (as colunas são diferentes; lição do
--     Lote 2: função compartilhada quebrou todo UPDATE com 42703);
--   * o login-custom regrava usuario_custom a cada login (hash, auth_user_id):
--     o gatilho compara old e new e só age quando ativo, deleted_at ou
--     is_super_admin MUDAM de fato — login comum não derruba sessão.
--
-- Deploy (Javerson): pode ir antes do site novo (a guarda fica desligada até a
-- 0183; os gatilhos já passam a derrubar quem perde o acesso):
--   supabase db query --linked -f supabase/migrations/0182_guarda_vinculo_ativo.sql
-- Teste: tools/smoke-lote3-guarda.sql (termina em ROLLBACK).
-- Desfazer:
--   drop trigger if exists usuario_empresa_sincroniza_auth on public.usuario_empresa;
--   drop trigger if exists usuario_custom_sincroniza_auth on public.usuario_custom;
--   (e, com a 0183 desfeita antes) drop function public.sigo_pre_request(),
--   public.sigo_acesso_do_chamador(), public.usuario_empresa_sincroniza_auth(),
--   public.usuario_custom_sincroniza_auth(),
--   public.sigo_sincroniza_auth_do_usuario(text, uuid, boolean, uuid, boolean).
--   Contas já banidas seguem banidas: tirar com
--   update auth.users set banned_until = null where id = '<id>';
-- ============================================================================

begin;
-- Se der "canceling statement due to lock timeout" (tabela ocupada), é só rodar de novo.
set local lock_timeout = '10s';

-- 1. A regra: o chamador ainda tem acesso? ------------------------------------
-- null = pode seguir; senão o motivo (USUARIO_INATIVO, SUPER_ADMIN_REVOGADO,
-- SEM_VINCULO). Lê a empresa e o super admin do token pelas MESMAS funções da
-- RLS (current_empresa_id/current_user_is_super_admin), para a guarda e a RLS
-- nunca discordarem sobre o que o token diz.
create or replace function public.sigo_acesso_do_chamador()
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_empresa uuid;
  v_super_claim boolean;
  v_uid uuid;
  v_email text;
  v_por_id boolean := false;
begin
  -- anon e service_role não têm vínculo a conferir (portais e servidor)
  if coalesce(auth.jwt() ->> 'role', '') <> 'authenticated' then
    return null;
  end if;

  v_empresa := public.current_empresa_id();
  v_super_claim := public.current_user_is_super_admin();

  -- sem empresa e sem super admin no token, a RLS já devolve vazio
  if v_empresa is null and v_super_claim is not true then
    return null;
  end if;

  v_uid := auth.uid();
  v_email := public.current_user_email();

  -- QUAIS cadastros valem para este token (mesmo critério de
  -- usuarioCustomDoCaller):
  --   1º os NÃO apagados ligados à conta pelo auth_user_id que a ponte do login
  --      grava;
  --   2º se não houver nenhum, os NÃO apagados com o e-mail do token que ainda
  --      não têm auth_user_id (quem abriu no Auth uma conta com o e-mail de um
  --      usuário já ligado a outra conta não herda o acesso dele).
  -- Linha apagada nunca vale: o usuário recriado (cadastro antigo apagado
  -- ainda ligado à conta, novo sem auth_user_id) cai no 2º.
  -- REGRA com duplicata (o unique do e-mail caiu na 0023): o acesso, o super
  -- admin e o vínculo valem se ALGUMA linha válida e ativa os tiver. Logo,
  -- desativar (ou tirar o super admin de) TODAS as linhas vivas barra, e uma
  -- linha apagada não concede nada.
  if v_uid is not null then
    v_por_id := exists (
      select 1 from public.usuario_custom u
       where u.auth_user_id = v_uid and u.deleted_at is null
    );
  end if;

  if not exists (
       select 1
         from public.usuario_custom u
        where u.deleted_at is null
          and u.ativo is true
          and ((v_por_id and u.auth_user_id = v_uid)
               or (not v_por_id and u.auth_user_id is null and lower(u.email) = v_email))
     ) then
    return 'USUARIO_INATIVO';
  end if;

  -- token de super admin: só vale se a tabela ainda diz que é (em qualquer
  -- empresa, com ou sem vínculo)
  if v_super_claim is true then
    if exists (
         select 1
           from public.usuario_custom u
          where u.deleted_at is null
            and u.ativo is true
            and u.is_super_admin is true
            and ((v_por_id and u.auth_user_id = v_uid)
                 or (not v_por_id and u.auth_user_id is null and lower(u.email) = v_email))
       ) then
      return null;
    end if;
    return 'SUPER_ADMIN_REVOGADO';
  end if;

  if v_empresa is not null and exists (
       select 1
         from public.usuario_custom u
         join public.usuario_empresa ue on lower(ue.usuario_email) = lower(u.email)
        where u.deleted_at is null
          and u.ativo is true
          and ((v_por_id and u.auth_user_id = v_uid)
               or (not v_por_id and u.auth_user_id is null and lower(u.email) = v_email))
          and ue.empresa_id = v_empresa
          and ue.ativo = true
          and ue.deleted_at is null
          and ue.perfil <> 'Cliente'
     ) then
    return null;
  end if;

  return 'SEM_VINCULO';
end;
$$;

comment on function public.sigo_acesso_do_chamador() is
  'null = o chamador autenticado ainda tem acesso à empresa do token; senão o motivo (USUARIO_INATIVO, SUPER_ADMIN_REVOGADO, SEM_VINCULO). Usada pela guarda sigo_pre_request (0182).';

revoke all on function public.sigo_acesso_do_chamador() from public, anon, authenticated;
grant execute on function public.sigo_acesso_do_chamador() to service_role;

-- 2. A guarda por requisição (o PostgREST chama com o papel da requisição) ----
create or replace function public.sigo_pre_request()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_motivo text;
begin
  begin
    v_motivo := public.sigo_acesso_do_chamador();
  exception when others then
    -- defeito na guarda não pode derrubar a API inteira: a RLS segue valendo
    raise warning 'sigo_pre_request: guarda falhou e a requisição seguiu só com a RLS (%: %)',
      sqlstate, sqlerrm;
    v_motivo := null;
  end;

  -- a recusa fica FORA do bloco acima (senão seria engolida)
  if v_motivo is not null then
    raise sqlstate 'PT403' using
      message = 'SIGO_ACESSO_DESATIVADO',
      detail = v_motivo,
      hint = 'Seu acesso foi desativado ou alterado. Entre novamente.';
  end if;
end;
$$;

comment on function public.sigo_pre_request() is
  'Guarda do PostgREST (pgrst.db_pre_request, ligada na 0183): recusa com 403 SIGO_ACESSO_DESATIVADO quem perdeu o vínculo ativo ou o super admin (0182).';

revoke all on function public.sigo_pre_request() from public, anon, authenticated;
-- OBRIGATÓRIO: o PostgREST chama a função com o papel da requisição; sem estes
-- grants, toda requisição da API cai depois da 0183.
grant execute on function public.sigo_pre_request() to anon, authenticated, service_role;

-- 3. Bloqueio no Auth ---------------------------------------------------------
-- Recalcula o acesso de cada conta do Auth ligada ao usuário e:
--   * p_derrubar: apaga as sessões (refresh deixa de valer) e tira
--     empresa_id/perfil do app_metadata quando a empresa afetada é a que está lá
--     (p_empresa_id nulo = mudança do usuário inteiro); sem super admin, grava
--     is_super_admin = false;
--   * banimento: sem acesso → banned_until daqui a 100 anos; com acesso → nulo.
-- p_auth_user_id (gatilho de usuario_custom): age só nessa conta. Sem ele, as
-- contas vêm dos cadastros com esse e-mail que têm auth_user_id; sem nenhuma,
-- não faz nada (a guarda cobre quem casa só por e-mail).
-- p_so_desbanir (INSERT de usuario_custom): só pode TIRAR o banimento; nunca
-- bane nem derruba (inserir um cadastro só pode aumentar o acesso).
-- Cada passo tem o próprio bloco de exceção: desativar um usuário nunca falha
-- por causa do Auth, e a falha de um passo não desfaz os outros.

-- Um rascunho desta função tinha 4 argumentos. Se ele existir no banco, as
-- chamadas dos gatilhos ficam ambíguas (42725) e toda escrita em
-- usuario_empresa/usuario_custom cai: tira antes de criar a de 5.
drop function if exists public.sigo_sincroniza_auth_do_usuario(text, uuid, boolean, uuid);

create or replace function public.sigo_sincroniza_auth_do_usuario(
  p_email text,
  p_empresa_id uuid,
  p_derrubar boolean,
  p_auth_user_id uuid default null,
  p_so_desbanir boolean default false
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text := nullif(lower(p_email), '');
  v_ids uuid[];
  v_id uuid;
  v_tem_acesso boolean;
  v_super boolean;
  v_meta jsonb;
  v_meta_novo jsonb;
  v_ban timestamptz;
begin
  begin
    if p_auth_user_id is not null then
      v_ids := array[p_auth_user_id];
    elsif v_email is not null then
      select array_agg(distinct u.auth_user_id)
        into v_ids
        from public.usuario_custom u
       where lower(u.email) = v_email
         and u.auth_user_id is not null;
    end if;

    foreach v_id in array coalesce(v_ids, array[]::uuid[]) loop
      -- "tem acesso": cadastro ativo e não apagado, e super admin ou algum
      -- vínculo ativo = true, não apagado e não "Cliente" em QUALQUER empresa.
      -- Conta o cadastro ligado a esta conta do Auth e também o cadastro com o
      -- mesmo e-mail ainda SEM auth_user_id: é o caso do usuário recriado (o
      -- antigo apagado segue ligado à conta), que o login-custom vai adotar
      -- pelo e-mail; sem isso a conta ficaria banida e o login não abriria
      -- sessão. É o mesmo critério da guarda (e-mail só entre os sem
      -- auth_user_id).
      select
        exists (
          select 1
            from public.usuario_custom u
           where (u.auth_user_id = v_id
                  or (u.auth_user_id is null and v_email is not null and lower(u.email) = v_email))
             and u.ativo is true
             and u.deleted_at is null
             and (u.is_super_admin is true
                  or exists (
                    select 1
                      from public.usuario_empresa ue
                     where lower(ue.usuario_email) = lower(u.email)
                       and ue.ativo = true
                       and ue.deleted_at is null
                       and ue.perfil <> 'Cliente'))
        ),
        exists (
          select 1
            from public.usuario_custom u
           where (u.auth_user_id = v_id
                  or (u.auth_user_id is null and v_email is not null and lower(u.email) = v_email))
             and u.ativo is true
             and u.deleted_at is null
             and u.is_super_admin is true
        )
        into v_tem_acesso, v_super;

      if p_derrubar and not p_so_desbanir then
        begin
          delete from auth.sessions s where s.user_id = v_id;
        exception when others then
          raise warning 'sigo_sincroniza_auth_do_usuario: não apagou as sessões de % (%: %)',
            v_id, sqlstate, sqlerrm;
        end;

        begin
          select au.raw_app_meta_data into v_meta from auth.users au where au.id = v_id;
          if found then
            v_meta_novo := coalesce(v_meta, '{}'::jsonb);
            if p_empresa_id is null
               or not v_tem_acesso
               or lower(coalesce(v_meta_novo ->> 'empresa_id', '')) = lower(p_empresa_id::text) then
              v_meta_novo := (v_meta_novo - 'empresa_id') - 'perfil';
            end if;
            if not v_super and coalesce(v_meta_novo ->> 'is_super_admin', 'false') <> 'false' then
              v_meta_novo := jsonb_set(v_meta_novo, '{is_super_admin}', 'false'::jsonb, true);
            end if;
            if v_meta_novo is distinct from v_meta then
              update auth.users set raw_app_meta_data = v_meta_novo where id = v_id;
            end if;
          end if;
        exception when others then
          raise warning 'sigo_sincroniza_auth_do_usuario: não limpou o app_metadata de % (%: %)',
            v_id, sqlstate, sqlerrm;
        end;
      end if;

      begin
        select au.banned_until into v_ban from auth.users au where au.id = v_id;
        if found then
          if not v_tem_acesso then
            -- 100 anos (não 'infinity'); só grava se ainda não está banida assim
            if not p_so_desbanir and (v_ban is null or v_ban < now() + interval '99 years') then
              update auth.users set banned_until = now() + interval '100 years' where id = v_id;
            end if;
          elsif v_ban is not null then
            update auth.users set banned_until = null where id = v_id;
          end if;
        end if;
      exception when others then
        raise warning 'sigo_sincroniza_auth_do_usuario: não ajustou o banimento de % (%: %)',
          v_id, sqlstate, sqlerrm;
      end;
    end loop;
  exception when others then
    raise warning 'sigo_sincroniza_auth_do_usuario: falhou para % (%: %)',
      coalesce(v_email, p_auth_user_id::text, '?'), sqlstate, sqlerrm;
  end;
end;
$$;

revoke all on function public.sigo_sincroniza_auth_do_usuario(text, uuid, boolean, uuid, boolean)
  from public, anon, authenticated;

-- 3a. Gatilho de usuario_empresa (só colunas de usuario_empresa) ---------------
-- Derruba quando o vínculo ERA de acesso interno ativo e deixou de ser
-- (desativado, apagado, virou "Cliente", linha apagada, e-mail ou empresa
-- trocados) ou quando o perfil mudou num vínculo ativo (rebaixar ou promover
-- reemite a sessão). Insert e reativação só recalculam o banimento.
create or replace function public.usuario_empresa_sincroniza_auth()
returns trigger
language plpgsql
security definer -- o gatilho dispara como authenticated (tela do super admin)
set search_path = public
as $$
declare
  v_era boolean := false;
  v_e boolean := false;
begin
  if tg_op in ('UPDATE', 'DELETE') then
    v_era := old.ativo is true and old.deleted_at is null and old.perfil is distinct from 'Cliente';
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    v_e := new.ativo is true and new.deleted_at is null and new.perfil is distinct from 'Cliente';
  end if;

  if tg_op = 'INSERT' then
    perform public.sigo_sincroniza_auth_do_usuario(new.usuario_email, new.empresa_id, false);
    return null;
  end if;

  if tg_op = 'DELETE' then
    perform public.sigo_sincroniza_auth_do_usuario(old.usuario_email, old.empresa_id, v_era);
    return null;
  end if;

  -- UPDATE: vínculo mudou de dono ou de empresa → trata o antigo e o novo
  if lower(old.usuario_email) is distinct from lower(new.usuario_email)
     or old.empresa_id is distinct from new.empresa_id then
    perform public.sigo_sincroniza_auth_do_usuario(old.usuario_email, old.empresa_id, v_era);
    perform public.sigo_sincroniza_auth_do_usuario(new.usuario_email, new.empresa_id, false);
    return null;
  end if;

  perform public.sigo_sincroniza_auth_do_usuario(
    new.usuario_email,
    new.empresa_id,
    (v_era and not v_e)
      or (old.perfil is distinct from new.perfil and (v_era or v_e))
  );
  return null;
end;
$$;

revoke all on function public.usuario_empresa_sincroniza_auth() from public, anon, authenticated;

drop trigger if exists usuario_empresa_sincroniza_auth on public.usuario_empresa;
create trigger usuario_empresa_sincroniza_auth
  after insert or update of ativo, deleted_at, perfil, usuario_email, empresa_id or delete
  on public.usuario_empresa
  for each row execute function public.usuario_empresa_sincroniza_auth();

-- 3b. Gatilho de usuario_custom (só colunas de usuario_custom) -----------------
-- Compara old e new: o login-custom grava senha_hash/auth_user_id a cada login
-- e não pode derrubar sessão. Sem auth_user_id não há conta no Auth a tratar
-- (exceto no INSERT, abaixo).
-- INSERT: usuário apagado e cadastrado de novo. A tela grava o vínculo ANTES do
-- cadastro (SaasAdmin.jsx), então o gatilho do vínculo ainda não via o cadastro
-- novo e a conta antiga (que o login-custom adota pelo e-mail) seguia banida:
-- login sem sessão. Aqui só se TIRA o banimento (p_so_desbanir): inserir um
-- cadastro nunca derruba sessão nem bane.
create or replace function public.usuario_custom_sincroniza_auth()
returns trigger
language plpgsql
security definer -- o gatilho dispara como authenticated (tela do super admin)
set search_path = public
as $$
declare
  v_auth uuid;
begin
  if tg_op = 'INSERT' then
    -- sem auth_user_id: as contas vêm dos cadastros com o mesmo e-mail
    perform public.sigo_sincroniza_auth_do_usuario(new.email, null, false, new.auth_user_id, true);
    return null;
  end if;

  if tg_op = 'DELETE' then
    if old.auth_user_id is not null then
      perform public.sigo_sincroniza_auth_do_usuario(old.email, null, true, old.auth_user_id);
    end if;
    return null;
  end if;

  -- UPDATE
  v_auth := coalesce(new.auth_user_id, old.auth_user_id);
  if v_auth is null then
    return null;
  end if;

  if (old.ativo is true and new.ativo is not true)
     or (old.deleted_at is null and new.deleted_at is not null)
     or (old.is_super_admin is true and new.is_super_admin is not true) then
    perform public.sigo_sincroniza_auth_do_usuario(new.email, null, true, v_auth);
  elsif (old.ativo, old.deleted_at, old.is_super_admin)
        is distinct from (new.ativo, new.deleted_at, new.is_super_admin) then
    -- reativação (ou promoção a super admin): só recalcula o banimento
    perform public.sigo_sincroniza_auth_do_usuario(new.email, null, false, v_auth);
  end if;
  return null;
end;
$$;

revoke all on function public.usuario_custom_sincroniza_auth() from public, anon, authenticated;

drop trigger if exists usuario_custom_sincroniza_auth on public.usuario_custom;
create trigger usuario_custom_sincroniza_auth
  after insert or update of ativo, deleted_at, is_super_admin or delete
  on public.usuario_custom
  for each row execute function public.usuario_custom_sincroniza_auth();

notify pgrst, 'reload schema';

commit;
select 'ok' as res;

-- ============================================================================
-- 0183 — Lote 3 (C-02, varredura nov/2026): liga a guarda de vínculo ativo em
-- toda requisição da Data API (PostgREST db_pre_request)
--
-- *** SÓ APLICAR DEPOIS DO SITE NOVO PUBLICADO *** (e da 0182 aplicada e com o
-- smoke tools/smoke-lote3-guarda.sql passando). O site antigo não sabe mostrar
-- a recusa: quem perdeu o acesso veria erro genérico em vez de "Entre
-- novamente". Ordem: 0182 → smoke → publicar o site → conferir → aplicar esta.
--
-- O QUE FAZ: o PostgREST passa a rodar public.sigo_pre_request() (0182) UMA vez
-- antes de cada requisição, já com o papel da requisição (anon, authenticated
-- ou service_role) e com request.jwt.claims preenchido. Quem perdeu o vínculo
-- ativo, virou "Cliente" ou perdeu o super admin recebe HTTP 403
-- { code: "PT403", message: "SIGO_ACESSO_DESATIVADO", details: <motivo>, hint }.
-- Não vale para Storage nem Realtime (só Data API: tabelas e RPCs).
--
-- POR QUE A CONFERÊNCIA ANTES: se a função não existir ou se anon,
-- authenticated ou service_role não puderem executá-la, TODA a API cai (o
-- PostgREST chama a função com o papel da requisição). O bloco abaixo aborta
-- antes de ligar. Também aborta se o authenticator já tiver OUTRO
-- pgrst.db_pre_request (não sobrescreve calado o que alguém ligou antes).
--
-- Deploy (Javerson, depois do site novo publicado):
--   supabase db query --linked -f supabase/migrations/0183_liga_guarda_pre_request.sql
-- Conferir: abrir o site com um usuário ativo (tem de funcionar normal).
-- DESFAZER (volta ao comportamento de antes na hora):
--   alter role authenticator reset pgrst.db_pre_request;
--   notify pgrst, 'reload config';
-- ============================================================================

begin;
-- Se der "canceling statement due to lock timeout" (tabela ocupada), é só rodar de novo.
set local lock_timeout = '10s';

do $$
declare
  v_outro text;
begin
  -- já existe OUTRA função de pre-request no authenticator? Não troca calado
  -- (reaplicar com o mesmo valor segue funcionando).
  select string_agg(s.cfg, ', ')
    into v_outro
    from pg_db_role_setting d
    cross join lateral unnest(d.setconfig) as s(cfg)
   where d.setrole = 'authenticator'::regrole
     and split_part(s.cfg, '=', 1) = 'pgrst.db_pre_request'
     and substr(s.cfg, length('pgrst.db_pre_request=') + 1) <> 'public.sigo_pre_request';
  if v_outro is not null then
    raise exception 'ABORTADO: o papel authenticator já tem outro pre-request (%). Confira com o dono antes de trocar.',
      v_outro;
  end if;

  if to_regprocedure('public.sigo_pre_request()') is null then
    raise exception 'ABORTADO: public.sigo_pre_request() não existe. Aplique a 0182 antes.';
  end if;
  if not has_function_privilege('anon', 'public.sigo_pre_request()', 'EXECUTE') then
    raise exception 'ABORTADO: anon não executa public.sigo_pre_request(); ligar derrubaria a API.';
  end if;
  if not has_function_privilege('authenticated', 'public.sigo_pre_request()', 'EXECUTE') then
    raise exception 'ABORTADO: authenticated não executa public.sigo_pre_request(); ligar derrubaria a API.';
  end if;
  if not has_function_privilege('service_role', 'public.sigo_pre_request()', 'EXECUTE') then
    raise exception 'ABORTADO: service_role não executa public.sigo_pre_request(); ligar derrubaria a API.';
  end if;
end;
$$;

alter role authenticator set pgrst.db_pre_request = 'public.sigo_pre_request';
notify pgrst, 'reload config';

commit;
select 'ok' as res;

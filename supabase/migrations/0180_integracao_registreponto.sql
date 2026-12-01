-- ============================================================================
-- 0180_integracao_registreponto.sql — o RH envia o cadastro de funcionários ao
-- Registre Ponto (24/11/2026)
--
-- Por quê: a empresa que usa o Registre Ponto (o relógio de ponto da casa) cadastrava o
-- funcionário duas vezes, aqui e lá. Com a integração ligada, o SIGO passa a ser a origem: a cada
-- 15 minutos (e pelo botão "Sincronizar agora") o servidor manda ao ponto quem é novo, quem mudou e
-- quem foi desligado. O ponto casa por CPF, cria ficha para quem não existe e desativa quem saiu.
-- O SIGO sempre inicia a chamada; o ponto nunca guarda credencial do SIGO.
--
--   integracao_registreponto               por empresa: ligada ou não, a chave do ponto (só o id do
--                                          segredo no Vault e os 4 últimos caracteres), quem ligou e o
--                                          resultado da última rodada. Só o servidor lê e grava.
--   integracao_registreponto_funcionario   por funcionário: o id da ficha no ponto, o SHA-256 do que
--                                          foi enviado (para só reenviar o que mudou, sem guardar
--                                          cópia de dado pessoal) e o resultado. O resultado
--                                          'sem_dados' marca o cadastro que nem saiu do SIGO (sem CPF
--                                          válido, sem nome ou com CPF repetido); 'divergente', o que o
--                                          ponto não ligou porque o status lá é outro. Só o servidor.
--   integracao_registreponto_estado(empresa)      RPC da tela: o que mostrar no cartão. Exige
--                                          Segurança do Trabalho → RH.
--   integracao_registreponto_configurar(empresa, chave)  liga e guarda a chave no Vault. Exige
--                                          Segurança do Trabalho → RH → editar. Trocar a chave manda
--                                          todo mundo de novo na próxima rodada.
--   integracao_registreponto_desligar(empresa)    desliga e apaga a chave do Vault. Mesma permissão.
--   integracao_registreponto_chave(empresa)       só servidor: a chave em claro, para a função
--                                          registreponto-sync.
--   integracao_registreponto_acionar()     só servidor: se alguma empresa tem a integração ligada,
--                                          chama a função registreponto-sync (pg_net).
--   cron registreponto_sync                a cada 15 minutos.
--
-- Nada é alterado nas tabelas existentes (a tabela funcionario não ganha coluna). Não há DROP de
-- dado. Se o Vault não existir no projeto, a migração aborta inteira (roda numa transação) sem
-- alterar nada. Número conferido em 25/11/2026: a 0179 (portal do fornecedor) já está na master e a
-- 0180 é a próxima livre.
--
-- Aplicar (Javerson): supabase db query --linked -f supabase/migrations/0180_integracao_registreponto.sql
-- Depois: deploy da função registreponto-sync (--no-verify-jwt) e publicação do site.
-- ============================================================================

begin;

do $$
begin
  -- pelo nome: a assinatura muda entre versões (algumas têm new_key_id)
  if not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'vault' and p.proname = 'create_secret'
  ) then
    raise exception 'O Vault não está disponível neste projeto: a chave do Registre Ponto não teria onde ficar';
  end if;
end $$;

-- 1. Estado por empresa (só servidor) ----------------------------------------
create table if not exists public.integracao_registreponto (
  empresa_id uuid primary key references public.empresa(id) on delete cascade,
  ativo boolean not null default false,
  chave_secret_id uuid,
  chave_final text,
  configurado_por text,
  ultimo_sync_em timestamptz,
  rodada_iniciada_em timestamptz,   -- reserva da rodada em andamento (uma por empresa de cada vez)
  ultimo_resultado jsonb,
  ultimo_erro text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint integracao_registreponto_ligada_com_chave check (not ativo or chave_secret_id is not null)
);

comment on table public.integracao_registreponto is
  'Integração do RH com o Registre Ponto, por empresa. Só o servidor lê e grava: a tela usa integracao_registreponto_estado/configurar/desligar.';
comment on column public.integracao_registreponto.chave_secret_id is
  'id do segredo em vault.secrets com a chave do Registre Ponto. Ler só pelo servidor: integracao_registreponto_chave(empresa).';

-- coluna acrescentada depois da primeira versão deste arquivo: garante que exista mesmo se a tabela já existia
alter table public.integracao_registreponto add column if not exists rodada_iniciada_em timestamptz;

select attach_updated_at_trigger('integracao_registreponto');
alter table public.integracao_registreponto enable row level security;
revoke all on table public.integracao_registreponto from public, anon, authenticated;
grant all on table public.integracao_registreponto to service_role;

-- 2. Vínculo por funcionário (só servidor) -----------------------------------
create table if not exists public.integracao_registreponto_funcionario (
  funcionario_id uuid primary key references public.funcionario(id) on delete cascade,
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  registreponto_id uuid,
  resumo text not null,
  resultado text not null,
  mensagem text,
  enviado_em timestamptz not null default now()
);

comment on table public.integracao_registreponto_funcionario is
  'O que o SIGO já enviou ao Registre Ponto, por funcionário: id da ficha lá, SHA-256 do envio (resumo) e resultado. Só o servidor.';

create index if not exists integracao_registreponto_funcionario_empresa_idx
  on public.integracao_registreponto_funcionario (empresa_id, resultado);

alter table public.integracao_registreponto_funcionario enable row level security;
revoke all on table public.integracao_registreponto_funcionario from public, anon, authenticated;
grant all on table public.integracao_registreponto_funcionario to service_role;

-- O funcionário do vínculo tem de ser da mesma empresa (0118).
drop trigger if exists referencias_da_empresa on public.integracao_registreponto_funcionario;
create trigger referencias_da_empresa
  before insert or update of funcionario_id, empresa_id on public.integracao_registreponto_funcionario
  for each row execute function public.exigir_referencias_da_empresa('funcionario_id:funcionario');

-- 3. O que a tela mostra ------------------------------------------------------
create or replace function public.integracao_registreponto_estado(p_empresa_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v public.integracao_registreponto;
  v_problemas jsonb;
begin
  perform public.exigir_empresa_do_chamador(p_empresa_id, 'integração com o Registre Ponto');
  if not public.tem_permissao('Segurança do Trabalho', 'RH') then
    raise exception 'Sem permissão: Segurança do Trabalho → RH' using errcode = '42501';
  end if;

  select * into v from public.integracao_registreponto where empresa_id = p_empresa_id;

  -- Quem precisa de atenção: o ponto recusou, achou mais de uma ficha com o CPF, tem o status diferente do
  -- SIGO na primeira ligação, ou o cadastro nem saiu do SIGO (sem CPF válido, sem nome ou com o CPF repetido
  -- em outro cadastro ativo). Aviso de quem está desligado ou apagado aqui e nunca foi ao ponto não entra: não
  -- há o que corrigir. Os problemas do ponto vêm antes dos avisos, para o limite de 30 não escondê-los.
  select coalesce(jsonb_agg(p.item order by p.ordem, p.nome), '[]'::jsonb) into v_problemas
    from (
      select f.nome_completo as nome,
             case i.resultado when 'erro' then 0 when 'ambiguo' then 1 when 'divergente' then 2 else 3 end as ordem,
             jsonb_build_object('nome', f.nome_completo, 'resultado', i.resultado, 'mensagem', i.mensagem) as item
        from public.integracao_registreponto_funcionario i
        join public.funcionario f on f.id = i.funcionario_id and f.empresa_id = i.empresa_id
       where i.empresa_id = p_empresa_id
         and i.resultado in ('erro', 'ambiguo', 'divergente', 'sem_dados')
         and (i.resultado <> 'sem_dados'
              or i.registreponto_id is not null
              or (f.deleted_at is null and coalesce(f.ativo, true)))
       order by case i.resultado when 'erro' then 0 when 'ambiguo' then 1 when 'divergente' then 2 else 3 end,
                f.nome_completo
       limit 30
    ) p;

  return jsonb_build_object(
    'ativo', coalesce(v.ativo, false),
    'chave_final', v.chave_final,
    'configurado_por', v.configurado_por,
    'ultimo_sync_em', v.ultimo_sync_em,
    'ultimo_resultado', v.ultimo_resultado,
    'ultimo_erro', v.ultimo_erro,
    'problemas', v_problemas
  );
end;
$$;

comment on function public.integracao_registreponto_estado(uuid) is
  'Cartão "Integração com o Registre Ponto" (RH): ligada ou não, final da chave, última rodada e quem precisa de atenção. Exige Segurança do Trabalho → RH.';

-- 4. Ligar (e trocar a chave) ------------------------------------------------
create or replace function public.integracao_registreponto_configurar(p_empresa_id uuid, p_chave text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  -- chave colada costuma vir com espaço ou quebra de linha em volta
  v_chave text := regexp_replace(coalesce(p_chave, ''), '\s', '', 'g');
  v_secret uuid;
begin
  perform public.exigir_empresa_do_chamador(p_empresa_id, 'integração com o Registre Ponto');
  if not public.tem_permissao('Segurança do Trabalho', 'RH', 'editar') then
    raise exception 'Sem permissão: Segurança do Trabalho → RH → Editar (ligar a integração com o Registre Ponto)'
      using errcode = '42501';
  end if;
  if v_chave !~ '^rps_[0-9a-f]{48}$' then
    raise exception 'Chave inválida: copie a chave inteira gerada no Registre Ponto (ela começa com rps_)'
      using errcode = '22023';
  end if;

  -- Um "Ligar" por empresa de cada vez: dois cliques simultâneos não deixam segredo sem dono no Vault.
  perform pg_advisory_xact_lock(hashtextextended('integracao_registreponto:' || p_empresa_id::text, 0));

  select chave_secret_id into v_secret
    from public.integracao_registreponto
   where empresa_id = p_empresa_id
     for update;

  if v_secret is null then
    v_secret := vault.create_secret(
      v_chave, null, 'Chave do Registre Ponto (integracao_registreponto, empresa ' || p_empresa_id || ')'
    );
  else
    perform vault.update_secret(v_secret, v_chave);
  end if;

  insert into public.integracao_registreponto
    (empresa_id, ativo, chave_secret_id, chave_final, configurado_por, ultimo_erro)
  values (p_empresa_id, true, v_secret, right(v_chave, 4), public.current_user_email(), null)
  on conflict (empresa_id) do update
    set ativo = true,
        chave_secret_id = excluded.chave_secret_id,
        chave_final = excluded.chave_final,
        configurado_por = excluded.configurado_por,
        ultimo_erro = null;

  -- Chave nova pode ser de outra empresa do ponto: a próxima rodada manda todo mundo de novo
  -- (para quem já está lá, o ponto responde "inalterado").
  update public.integracao_registreponto_funcionario set resumo = '' where empresa_id = p_empresa_id;

  return public.integracao_registreponto_estado(p_empresa_id);
end;
$$;

comment on function public.integracao_registreponto_configurar(uuid, text) is
  'Liga a integração com o Registre Ponto e guarda a chave no Vault (a chave em claro não fica em tabela). Exige Segurança do Trabalho → RH → editar.';

-- 5. Desligar ----------------------------------------------------------------
create or replace function public.integracao_registreponto_desligar(p_empresa_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_secret uuid;
begin
  perform public.exigir_empresa_do_chamador(p_empresa_id, 'integração com o Registre Ponto');
  if not public.tem_permissao('Segurança do Trabalho', 'RH', 'editar') then
    raise exception 'Sem permissão: Segurança do Trabalho → RH → Editar (desligar a integração com o Registre Ponto)'
      using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('integracao_registreponto:' || p_empresa_id::text, 0));

  select chave_secret_id into v_secret
    from public.integracao_registreponto
   where empresa_id = p_empresa_id
     for update;

  update public.integracao_registreponto
     set ativo = false, chave_secret_id = null, chave_final = null, ultimo_erro = null
   where empresa_id = p_empresa_id;

  if v_secret is not null then
    delete from vault.secrets where id = v_secret;
  end if;

  return public.integracao_registreponto_estado(p_empresa_id);
end;
$$;

comment on function public.integracao_registreponto_desligar(uuid) is
  'Desliga a integração com o Registre Ponto e apaga a chave do Vault. As fichas que já estão no ponto continuam como estão. Exige Segurança do Trabalho → RH → editar.';

-- 6. Só servidor: a chave em claro e o acionamento ----------------------------
create or replace function public.integracao_registreponto_chave(p_empresa_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_secret uuid;
  v_chave text;
begin
  if not public.chamador_eh_servidor() then
    raise exception 'Acesso negado: chave do Registre Ponto só no servidor' using errcode = '42501';
  end if;

  select chave_secret_id into v_secret
    from public.integracao_registreponto
   where empresa_id = p_empresa_id and ativo;

  if v_secret is null then
    return null;
  end if;

  select decrypted_secret into v_chave from vault.decrypted_secrets where id = v_secret;
  return v_chave;
end;
$$;

comment on function public.integracao_registreponto_chave(uuid) is
  'Só servidor (função registreponto-sync): a chave do Registre Ponto da empresa, lida do Vault. Nula se a integração está desligada.';

-- Sem chave no cabeçalho: a função registreponto-sync não aceita entrada do agendamento, só envia o
-- cadastro das empresas com a integração ligada e respeita um intervalo mínimo por empresa. O pedido
-- do pg_net só sai quando a transação de quem chamou é confirmada.
create or replace function public.integracao_registreponto_acionar()
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.chamador_eh_servidor() then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;

  if not exists (select 1 from public.integracao_registreponto where ativo) then
    return false;
  end if;

  begin
    perform net.http_post(
      url := 'https://fpyvdwpvxrubrkdwrqbs.supabase.co/functions/v1/registreponto-sync',
      headers := jsonb_build_object('Content-Type', 'application/json'),
      body := '{}'::jsonb,
      timeout_milliseconds := 120000
    );
  exception when others then
    raise warning 'integracao_registreponto_acionar: não foi possível acionar o envio ao Registre Ponto (%)', sqlerrm;
  end;

  return true;
end;
$$;

comment on function public.integracao_registreponto_acionar() is
  'Registre Ponto: se alguma empresa tem a integração ligada, chama a Edge Function registreponto-sync e devolve true; senão devolve false sem chamar nada. Só servidor (pg_cron).';

-- 7. Permissões ---------------------------------------------------------------
revoke all on function public.integracao_registreponto_estado(uuid) from public, anon, authenticated;
revoke all on function public.integracao_registreponto_configurar(uuid, text) from public, anon, authenticated;
revoke all on function public.integracao_registreponto_desligar(uuid) from public, anon, authenticated;
revoke all on function public.integracao_registreponto_chave(uuid) from public, anon, authenticated;
revoke all on function public.integracao_registreponto_acionar() from public, anon, authenticated;

grant execute on function public.integracao_registreponto_estado(uuid) to authenticated, service_role;
grant execute on function public.integracao_registreponto_configurar(uuid, text) to authenticated, service_role;
grant execute on function public.integracao_registreponto_desligar(uuid) to authenticated, service_role;
grant execute on function public.integracao_registreponto_chave(uuid) to service_role;
grant execute on function public.integracao_registreponto_acionar() to service_role;

-- 8. Agendamento: a cada 15 minutos -------------------------------------------
do $$
begin
  perform cron.unschedule('registreponto_sync');
exception
  when others then null;
end $$;

select cron.schedule(
  'registreponto_sync',
  '*/15 * * * *',
  $$ select public.integracao_registreponto_acionar(); $$
);

notify pgrst, 'reload schema';

commit;

-- Conferência (só leitura). Esperado: o job ativo a cada 15 minutos; as duas tabelas com RLS ligada
-- e fechadas para o authenticated; as três RPCs da tela para o authenticated e não para o anon; a
-- chave e o acionamento só para o service_role.
select jobname, schedule, active from cron.job where jobname = 'registreponto_sync';
select c.relname as tabela, c.relrowsecurity as rls_ligada,
       has_table_privilege('authenticated', c.oid, 'select') as authenticated_le
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public'
   and c.relname in ('integracao_registreponto', 'integracao_registreponto_funcionario')
 order by c.relname;
select has_function_privilege('authenticated', 'public.integracao_registreponto_estado(uuid)', 'execute') as authenticated_estado,
       has_function_privilege('authenticated', 'public.integracao_registreponto_configurar(uuid, text)', 'execute') as authenticated_configura,
       has_function_privilege('authenticated', 'public.integracao_registreponto_desligar(uuid)', 'execute') as authenticated_desliga,
       has_function_privilege('anon', 'public.integracao_registreponto_estado(uuid)', 'execute') as anon_estado,
       has_function_privilege('authenticated', 'public.integracao_registreponto_chave(uuid)', 'execute') as authenticated_chave,
       has_function_privilege('authenticated', 'public.integracao_registreponto_acionar()', 'execute') as authenticated_aciona,
       has_function_privilege('service_role', 'public.integracao_registreponto_chave(uuid)', 'execute') as service_role_chave,
       has_function_privilege('service_role', 'public.integracao_registreponto_acionar()', 'execute') as service_role_aciona;

select 'ok' as res;

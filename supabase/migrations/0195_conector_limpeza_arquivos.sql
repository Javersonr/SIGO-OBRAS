-- ============================================================================
-- 0195 — Conector de IA: apagar arquivo enviado e nunca registrado
-- ============================================================================
-- Um arquivo mandado por link de envio (ou pelo envio direto, enviar_arquivo) vai para o Storage ANTES
-- de ser registrado. Se a pessoa não conclui, ou a conferência recusa, ele ficava lá para sempre: a
-- limpeza da 0149 apaga só a linha do link, e sem a linha ninguém mais sabe que o arquivo existe.
--
-- O banco não apaga objeto do Storage; quem apaga é a Edge Function mcp-oauth (ação limpar_envios,
-- _shared/conector/limpeza-envio.ts), acionada por aqui quando há link vencido por limpar. Ela só apaga
-- o que venceu há mais de 3 horas, não foi registrado e não está em nenhuma linha (nem excluída).
-- O mesmo vale para as partes do anexar_arquivo_do_chat (<empresa>/conector-partes/…) de um arquivo que
-- nunca se completou: saem depois de 1 dia.
--
--   * mcp_link_envio.arquivos_limpos_em: quando a limpeza passou por aquele link;
--   * conector_limpeza_envio (0149): a linha só sai 30 dias depois de vencer E depois da limpeza;
--   * conector_partes_vencidas: os caminhos das partes com mais de 1 dia (até 500 por vez);
--   * conector_limpeza_arquivos_acionar: chama a função se há o que limpar (cron a cada 6 horas).
--
-- Ordem: aplicar ANTES do deploy do mcp-oauth (a ação lê a coluna nova). Sem o deploy, o acionamento só
-- recebe "Ação desconhecida" ou "sessão inválida" e nada é apagado. Aditiva e idempotente.
-- Desfazer: select cron.unschedule('conector_limpeza_arquivos'); e recriar conector_limpeza_envio da 0149.
-- ============================================================================

alter table public.mcp_link_envio add column if not exists arquivos_limpos_em timestamptz;
comment on column public.mcp_link_envio.arquivos_limpos_em is
  'Quando a limpeza apagou do Storage o que foi enviado e não registrado neste link. Nulo = falta limpar.';

create index if not exists mcp_link_envio_por_limpar_idx
  on public.mcp_link_envio (expira_em) where arquivos_limpos_em is null;

create or replace function public.conector_limpeza_envio()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n integer;
begin
  if not public.chamador_eh_servidor() then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  delete from public.mcp_link_envio
   where expira_em < now() - interval '30 days'
     and arquivos_limpos_em is not null;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

create or replace function public.conector_partes_vencidas()
returns setof text
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.chamador_eh_servidor() then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  return query
    select o.name::text
      from storage.objects o
     where o.bucket_id = 'anexos-oportunidade'
       and o.name like '%/conector-partes/%'
       and coalesce(o.updated_at, o.created_at) < now() - interval '1 day'
     order by o.name
     limit 500;
end;
$$;

comment on function public.conector_partes_vencidas() is
  'Conector de IA: partes de arquivo do anexar_arquivo_do_chat paradas há mais de 1 dia (o arquivo nunca se completou). Só o servidor lê; quem apaga é o mcp-oauth (limpar_envios).';

-- Sem chave no cabeçalho: a ação não aceita entrada e só apaga o que já podia ser apagado.
create or replace function public.conector_limpeza_arquivos_acionar()
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.chamador_eh_servidor() then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;

  if not exists (
    select 1
      from public.mcp_link_envio l
     where l.arquivos_limpos_em is null
       and l.expira_em < now() - interval '3 hours'
  ) and not exists (select 1 from public.conector_partes_vencidas()) then
    return false;
  end if;

  begin
    perform net.http_post(
      url := 'https://fpyvdwpvxrubrkdwrqbs.supabase.co/functions/v1/mcp-oauth',
      headers := jsonb_build_object('Content-Type', 'application/json'),
      body := jsonb_build_object('acao', 'limpar_envios'),
      timeout_milliseconds := 60000
    );
  exception when others then
    raise warning 'conector_limpeza_arquivos_acionar: não foi possível acionar a limpeza (%)', sqlerrm;
  end;

  return true;
end;
$$;

comment on function public.conector_limpeza_arquivos_acionar() is
  'Conector de IA: se há link de envio vencido há mais de 3 horas com arquivos por limpar, ou parte de arquivo parada há mais de 1 dia, chama o mcp-oauth (ação limpar_envios) e devolve true; senão false. Cron a cada 6 horas.';

revoke all on function public.conector_limpeza_envio() from public, anon, authenticated;
revoke all on function public.conector_partes_vencidas() from public, anon, authenticated;
revoke all on function public.conector_limpeza_arquivos_acionar() from public, anon, authenticated;
grant execute on function public.conector_limpeza_envio() to service_role;
grant execute on function public.conector_partes_vencidas() to service_role;
grant execute on function public.conector_limpeza_arquivos_acionar() to service_role;

do $$ begin perform cron.unschedule('conector_limpeza_arquivos'); exception when others then null; end $$;
select cron.schedule('conector_limpeza_arquivos', '50 */6 * * *', $$ select public.conector_limpeza_arquivos_acionar(); $$);

notify pgrst, 'reload schema';

select 'ok' as res;

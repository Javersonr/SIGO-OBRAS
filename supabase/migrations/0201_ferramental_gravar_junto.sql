-- ============================================================================
-- 0201: o Ferramental grava tudo de uma vez.
-- ============================================================================
-- Uma entrega muda a peça, divide o lote, fecha a entrega anterior, grava o registro e atualiza o pedido. A tela fazia
-- uma gravação de cada vez: internet que caía no meio deixava a peça com a pessoa e sem registro, e repetir tirava
-- outra do lote. Aqui a lista inteira entra, ou não entra nada.
--
-- Cada gravação da lista: { tabela, dados } inclui; com `id`, altera a linha, e só se ela ainda estiver como a tela leu
-- (`antes`). Se alguém mexeu nesse meio tempo, nada é gravado e a tela lê de novo.
--
-- Roda com as permissões de quem chamou (security invoker): não deixa ninguém gravar o que já não podia gravar.
-- ============================================================================

create or replace function public.ferramental_gravar(p_lista jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  g jsonb;
  tabela text;
  colunas text;
  linhas integer;
begin
  for g in select * from jsonb_array_elements(p_lista) loop
    tabela := g ->> 'tabela';
    if tabela is null or tabela not in ('ferramenta', 'movimentacao_ferramenta', 'entrega_ferramental', 'manutencao_ferramenta') then
      raise exception 'tabela fora do Ferramental: %', tabela;
    end if;
    select string_agg(format('%I', c), ', ') into colunas from jsonb_object_keys(g -> 'dados') as c;

    if g ? 'id' then
      execute format(
        'update public.%1$I t set (%2$s) = (select %2$s from jsonb_populate_record(null::public.%1$I, $1))'
        ' where t.id = $2 and t.deleted_at is null and to_jsonb(t) @> $3',
        tabela, colunas
      ) using g -> 'dados', (g ->> 'id')::uuid, coalesce(g -> 'antes', '{}'::jsonb);
    else
      execute format(
        'insert into public.%1$I (%2$s) select %2$s from jsonb_populate_record(null::public.%1$I, $1)',
        tabela, colunas
      ) using g -> 'dados';
    end if;

    get diagnostics linhas = row_count;
    if linhas = 0 then
      -- PT409: a API responde "conflito" (o mesmo jeito do PT403 da 0182)
      raise exception 'a linha mudou depois que a tela leu: % %', tabela, g ->> 'id' using errcode = 'PT409';
    end if;
  end loop;
end;
$$;

revoke all on function public.ferramental_gravar(jsonb) from public, anon;
grant execute on function public.ferramental_gravar(jsonb) to authenticated, service_role;

notify pgrst, 'reload schema';
select 'ok' as res;

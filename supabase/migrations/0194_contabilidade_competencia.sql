-- 0194_contabilidade_competencia.sql
-- Contabilidade por regime de competência (complementa a 0193).
--   * a nota fiscal vira evento próprio (custo/receita na emissão); pagamento e
--     recebimento baixam Fornecedores e Clientes;
--   * recebimento sem nota: a pessoa diz se é de nota anterior à abertura ou receita nova;
--   * nota que não é compra nem venda (remessa, devolução) pode ficar de fora;
--   * saldos de abertura: só uma abertura valendo, e dá para desfazer (com motivo);
--   * despesa ou receita parcelada: um evento por parcela paga (igual ao extrato, 0155);
--   * imposto retido pelo cliente: baixa Clientes, sem passar pelo banco;
--   * corrige o índice do vínculo pagamento x nota: era parcial, e o ON CONFLICT da tela
--     não conseguia usá-lo (erro 42P10 ao aceitar uma nota).
-- Não altera dados nem tabelas do Financeiro. Idempotente.

begin;

-- 1. Contas de apoio novas ----------------------------------------------------------------
alter table public.contabil_plano_conta drop constraint if exists contabil_plano_conta_funcao_check;
alter table public.contabil_plano_conta add constraint contabil_plano_conta_funcao_check
  check (funcao in ('pendente_documentacao','despesa_a_classificar','receita_a_classificar',
    'disponivel_a_classificar','fornecedores','clientes','recebimento_a_identificar',
    'inss_retido','iss_retido'));

-- 2. Nota fiscal como evento --------------------------------------------------------------
alter table public.contabil_evento drop constraint if exists contabil_evento_origem_check;
alter table public.contabil_evento add constraint contabil_evento_origem_check
  check (origem in ('sigo_financeiro','sigo_transferencia','sigo_nota','importacao','manual'));
alter table public.contabil_evento drop constraint if exists contabil_evento_tipo_check;
alter table public.contabil_evento add constraint contabil_evento_tipo_check
  check (tipo in ('despesa','receita','transferencia','nota_recebida','nota_emitida','imposto_retido'));

-- 2b. Parcela: 0 = transação inteira; n = parcela n, paga na sua própria data -------------
alter table public.contabil_evento
  add column if not exists origem_parcela integer not null default 0 check (origem_parcela >= 0);
drop index if exists public.contabil_evento_origem_uq;
create unique index contabil_evento_origem_uq
  on public.contabil_evento(empresa_id, origem, origem_id, origem_parcela);

create or replace function public.contabil_gravar_lancamentos(p_empresa_id uuid, p_itens jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_item jsonb; v_ev jsonb; v_lan jsonb;
  v_evento_id uuid; v_lanc_id uuid;
  v_lancados integer := 0; v_estornos integer := 0; v_eventos integer := 0;
  v_tipo text;
begin
  perform public.exigir_empresa_do_chamador(p_empresa_id, 'lançamento contábil');
  if jsonb_typeof(p_itens) is distinct from 'array' then
    raise exception 'Itens inválidos' using errcode = '22023';
  end if;

  for v_item in select * from jsonb_array_elements(p_itens) loop
    v_ev := v_item -> 'evento';
    v_evento_id := null;

    if jsonb_typeof(v_ev) = 'object' then
      insert into public.contabil_evento (empresa_id, origem, origem_id, origem_parcela, tipo, valor, data,
        conta_financeira_id, conta_destino_id, categoria_id, centro_custo_id, projeto_id,
        contraparte_cnpj, contraparte_nome, descricao, situacao_documento, removido, created_by)
      values (p_empresa_id, v_ev->>'origem', (v_ev->>'origem_id')::uuid,
        coalesce(nullif(v_ev->>'origem_parcela','')::integer, 0), v_ev->>'tipo',
        (v_ev->>'valor')::numeric, (v_ev->>'data')::date,
        nullif(v_ev->>'conta_financeira_id','')::uuid, nullif(v_ev->>'conta_destino_id','')::uuid,
        nullif(v_ev->>'categoria_id','')::uuid, nullif(v_ev->>'centro_custo_id','')::uuid,
        nullif(v_ev->>'projeto_id','')::uuid,
        nullif(v_ev->>'contraparte_cnpj',''), nullif(v_ev->>'contraparte_nome',''),
        nullif(v_ev->>'descricao',''),
        coalesce(nullif(v_ev->>'situacao_documento',''), 'sem_documento'),
        coalesce((v_ev->>'removido')::boolean, false), auth.uid())
      on conflict (empresa_id, origem, origem_id, origem_parcela) do update set
        tipo = excluded.tipo, valor = excluded.valor, data = excluded.data,
        conta_financeira_id = excluded.conta_financeira_id,
        conta_destino_id = excluded.conta_destino_id,
        categoria_id = excluded.categoria_id, centro_custo_id = excluded.centro_custo_id,
        projeto_id = excluded.projeto_id, contraparte_cnpj = excluded.contraparte_cnpj,
        contraparte_nome = excluded.contraparte_nome, descricao = excluded.descricao,
        situacao_documento = excluded.situacao_documento, removido = excluded.removido
      returning id into v_evento_id;
      v_eventos := v_eventos + 1;
    end if;

    if coalesce((v_item->>'estornar_anteriores')::boolean, false) and v_evento_id is not null then
      v_estornos := v_estornos + public._contabil_estornar_evento(
        p_empresa_id, v_evento_id, nullif(v_item->>'data_ajuste','')::date);
    end if;

    v_lan := v_item -> 'lancamento';
    if jsonb_typeof(v_lan) = 'object' then
      v_tipo := coalesce(nullif(v_lan->>'tipo',''), 'normal');
      if v_tipo not in ('normal','abertura','ajuste') then
        raise exception 'Tipo de lançamento inválido: %', v_tipo using errcode = '22023';
      end if;
      insert into public.contabil_lancamento (empresa_id, data, historico, tipo, evento_id, created_by)
      values (p_empresa_id, (v_lan->>'data')::date,
              coalesce(nullif(btrim(v_lan->>'historico'),''), 'Lançamento'), v_tipo, v_evento_id, auth.uid())
      returning id into v_lanc_id;

      insert into public.contabil_partida (empresa_id, lancamento_id, conta_id, natureza, valor, centro_custo_id, projeto_id)
      select p_empresa_id, v_lanc_id, (p->>'conta_id')::uuid, p->>'natureza', (p->>'valor')::numeric,
             nullif(p->>'centro_custo_id','')::uuid, nullif(p->>'projeto_id','')::uuid
        from jsonb_array_elements(coalesce(v_lan->'partidas', '[]'::jsonb)) p;
      v_lancados := v_lancados + 1;
    end if;
  end loop;

  -- confere já os fechamentos (em vez de só no commit), para a mensagem sair daqui
  set constraints public.contabil_lancamento_fecha immediate;
  set constraints public.contabil_lancamento_fecha deferred;

  return jsonb_build_object('eventos', v_eventos, 'lancamentos', v_lancados, 'estornos', v_estornos);
end $$;

-- 3. Recebimento sem nota: de onde veio ---------------------------------------------------
-- Antes, recebimento "não exigia documento" por padrão, e a tela gravava isso ao ligar a
-- categoria. Na competência isso contaria a receita duas vezes (na nota e no recebimento).
-- Roda uma vez só: na segunda aplicação a coluna já existe e a escolha da pessoa é mantida.
do $$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'contabil_evento'
                    and column_name = 'recebimento_destino') then
    update public.contabil_mapa_categoria m set regra_documento = 'exige_nota'
      from public.categoria_financeira c
     where c.id = m.categoria_id and c.tipo = 'Receita' and m.regra_documento = 'nao_exige';
  end if;
end $$;

alter table public.contabil_evento
  add column if not exists recebimento_destino text
    check (recebimento_destino in ('saldo_anterior','receita')),
  add column if not exists recebimento_por uuid,
  add column if not exists recebimento_em timestamptz;

create or replace function public.contabil_definir_recebimento(
  p_empresa_id uuid, p_evento_id uuid, p_destino text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform public.exigir_empresa_do_chamador(p_empresa_id, 'identificação do recebimento');
  if p_destino is not null and p_destino not in ('saldo_anterior','receita') then
    raise exception 'Destino do recebimento inválido' using errcode = '22023';
  end if;
  update public.contabil_evento
     set recebimento_destino = p_destino, recebimento_por = auth.uid(), recebimento_em = now()
   where id = p_evento_id and empresa_id = p_empresa_id and tipo = 'receita';
  if not found then
    raise exception 'Recebimento não encontrado' using errcode = 'P0002';
  end if;
  return jsonb_build_object('evento_id', p_evento_id, 'destino', p_destino);
end $$;

-- 4. Tratamento da nota (não é compra; categoria escolhida pela pessoa) -------------------
create table if not exists public.contabil_nota_tratamento (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  nota_id uuid not null references public.nota_fiscal_eletronica(id) on delete cascade,
  lancar boolean,          -- null = o sistema decide pela natureza da operação
  categoria_id uuid references public.categoria_financeira(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid
);
create unique index if not exists contabil_nota_tratamento_uq
  on public.contabil_nota_tratamento(empresa_id, nota_id);
select public.attach_updated_at_trigger('contabil_nota_tratamento');

alter table public.contabil_nota_tratamento enable row level security;
revoke all on table public.contabil_nota_tratamento from anon;
grant select, insert, update, delete on table public.contabil_nota_tratamento to authenticated;
drop policy if exists tenant_isolation on public.contabil_nota_tratamento;
create policy tenant_isolation on public.contabil_nota_tratamento for all to authenticated
  using (empresa_id = public.current_empresa_id() or public.current_user_is_super_admin())
  with check (empresa_id = public.current_empresa_id() or public.current_user_is_super_admin());
drop trigger if exists referencias_da_empresa on public.contabil_nota_tratamento;
create trigger referencias_da_empresa before insert or update on public.contabil_nota_tratamento
  for each row execute function public.exigir_referencias_da_empresa(
    'nota_id:nota_fiscal_eletronica', 'categoria_id:categoria_financeira');

-- 5. Índice do vínculo: inteiro, para o ON CONFLICT (evento_id, nota_id) da tela ----------
-- (nota_id nulo continua podendo repetir: nulos não conflitam entre si)
drop index if exists public.contabil_vinculo_evento_nota_uq;
create unique index contabil_vinculo_evento_nota_uq
  on public.contabil_vinculo_documento(evento_id, nota_id);

-- 6. Saldos de abertura: uma só valendo, e com como desfazer ------------------------------
create or replace function public._contabil_abertura_unica()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- duas gravações ao mesmo tempo: a segunda espera a primeira
  perform pg_advisory_xact_lock(hashtextextended('contabil_abertura:' || new.empresa_id::text, 0));
  if exists (select 1 from public.contabil_lancamento l
              where l.empresa_id = new.empresa_id and l.tipo = 'abertura'
                and not exists (select 1 from public.contabil_lancamento e where e.estorna_id = l.id)) then
    raise exception 'Os saldos de abertura desta empresa já foram gravados. Desfaça a abertura antes de gravar outra.'
      using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists contabil_abertura_unica on public.contabil_lancamento;
create trigger contabil_abertura_unica
  before insert on public.contabil_lancamento
  for each row when (new.tipo = 'abertura') execute function public._contabil_abertura_unica();

create or replace function public.contabil_desfazer_abertura(p_empresa_id uuid, p_motivo text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  l record; v_novo uuid; v_n integer := 0;
begin
  perform public.exigir_empresa_do_chamador(p_empresa_id, 'saldos de abertura');
  if length(btrim(coalesce(p_motivo, ''))) < 10 then
    raise exception 'Escreva o motivo (pelo menos 10 letras)' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('contabil_abertura:' || p_empresa_id::text, 0));
  -- com qualquer mês fechado, mudar a abertura mudaria os saldos dele
  if exists (select 1 from public.contabil_periodo
              where empresa_id = p_empresa_id and status = 'fechado') then
    raise exception 'Há mês fechado: reabra os meses antes de desfazer os saldos de abertura'
      using errcode = 'P0001';
  end if;
  for l in
    select x.* from public.contabil_lancamento x
     where x.empresa_id = p_empresa_id and x.tipo = 'abertura'
       and not exists (select 1 from public.contabil_lancamento e where e.estorna_id = x.id)
  loop
    insert into public.contabil_lancamento (empresa_id, data, historico, tipo, estorna_id, created_by)
    values (p_empresa_id, l.data, left('Estorno da abertura: ' || btrim(p_motivo), 300),
            'estorno', l.id, auth.uid())
    returning id into v_novo;
    insert into public.contabil_partida (empresa_id, lancamento_id, conta_id, natureza, valor, centro_custo_id, projeto_id)
    select p_empresa_id, v_novo, conta_id, case natureza when 'D' then 'C' else 'D' end,
           valor, centro_custo_id, projeto_id
      from public.contabil_partida where lancamento_id = l.id;
    v_n := v_n + 1;
  end loop;
  if v_n = 0 then
    raise exception 'Não há saldos de abertura para desfazer' using errcode = 'P0002';
  end if;
  return jsonb_build_object('estornados', v_n);
end $$;

-- 7. Fechamento: a mensagem agora fala também de recebimento ------------------------------
create or replace function public.contabil_fechar_periodo(p_empresa_id uuid, p_ano_mes date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_mes date := date_trunc('month', p_ano_mes)::date;
  v_pend integer; v_classificar integer;
begin
  perform public.exigir_empresa_do_chamador(p_empresa_id, 'fechamento do mês');

  select count(*) into v_pend from public.contabil_evento
   where empresa_id = p_empresa_id and not removido
     and data >= v_mes and data < (v_mes + interval '1 month')
     and situacao_documento in ('sem_documento','divergente');
  if v_pend > 0 then
    raise exception 'O mês não fecha: há % pagamento(s) ou recebimento(s) sem documento. Vincule a nota, justifique o pagamento ou identifique o recebimento.', v_pend
      using errcode = 'P0001';
  end if;

  -- só avisa: lançamentos ainda em contas "a classificar"
  select count(*) into v_classificar
    from public.contabil_partida p
    join public.contabil_lancamento l on l.id = p.lancamento_id
    join public.contabil_plano_conta c on c.id = p.conta_id
   where p.empresa_id = p_empresa_id
     and l.data >= v_mes and l.data < (v_mes + interval '1 month')
     and c.funcao in ('despesa_a_classificar','receita_a_classificar','disponivel_a_classificar')
     and l.tipo <> 'estorno'
     and not exists (select 1 from public.contabil_lancamento e where e.estorna_id = l.id);

  insert into public.contabil_periodo (empresa_id, ano_mes, status, fechado_por, fechado_em)
  values (p_empresa_id, v_mes, 'fechado', auth.uid(), now())
  on conflict (empresa_id, ano_mes) do update
    set status = 'fechado', fechado_por = auth.uid(), fechado_em = now();

  return jsonb_build_object('ano_mes', v_mes, 'status', 'fechado', 'a_classificar', v_classificar);
end $$;

-- Quem pode chamar o quê
revoke all on function public._contabil_abertura_unica() from public, anon, authenticated;
do $$
declare f text;
begin
  foreach f in array array[
    'contabil_definir_recebimento(uuid, uuid, text)',
    'contabil_desfazer_abertura(uuid, text)',
    'contabil_fechar_periodo(uuid, date)',
    'contabil_gravar_lancamentos(uuid, jsonb)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
end $$;

commit;

notify pgrst, 'reload schema';

select 'ok' as res;

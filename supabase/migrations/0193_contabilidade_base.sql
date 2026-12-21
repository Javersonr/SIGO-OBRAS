-- ============================================================================
-- 0193 — Contabilidade base: partidas dobradas e conferência de documentos
-- ============================================================================
-- Por quê: o SIGO tem Financeiro (entradas e saídas) e notas fiscais, mas não
-- tem contabilidade. Esta migração cria a base para balancete, DRE e balanço,
-- e para conferir se cada pagamento tem nota fiscal ou outro documento.
--
-- O que NÃO faz: não altera nenhuma tabela do Financeiro e não põe gatilho
-- nelas. A contabilidade só lê o Financeiro; quem grava aqui são as funções
-- desta migração, chamadas pela tela.
--
-- Travas no banco (valem mesmo que a tela erre):
--   * lançamento tem de fechar: total de débitos = total de créditos;
--   * lançamento e partida não se alteram nem se apagam (corrige-se por estorno);
--   * mês fechado não recebe lançamento;
--   * mês não fecha com pagamento sem documento e sem justificativa;
--   * tudo isolado por empresa (RLS + conferência nas funções).
--
-- Só acrescenta. Idempotente. Spec: docs/superpowers/plans/2026-12-21-contabilidade-base.md
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 0. Liberação por empresa (a tela fica oculta até ligar)
-- ----------------------------------------------------------------------------
alter table public.empresa_config_fiscal
  add column if not exists contabilidade_ativa boolean not null default false;

-- ----------------------------------------------------------------------------
-- 1. Plano de contas
-- ----------------------------------------------------------------------------
create table if not exists public.contabil_plano_conta (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  codigo text not null,
  nome text not null,
  natureza text not null check (natureza in
    ('ativo','passivo','patrimonio_liquido','receita','despesa')),
  tipo text not null check (tipo in ('sintetica','analitica')),
  -- conta de apoio que o sistema procura (ex.: pendente de documentação)
  funcao text check (funcao in ('pendente_documentacao','despesa_a_classificar',
    'receita_a_classificar','disponivel_a_classificar')),
  conta_pai_id uuid references public.contabil_plano_conta(id) on delete restrict,
  ativo boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid
);
create unique index if not exists contabil_plano_codigo_uq
  on public.contabil_plano_conta(empresa_id, codigo);
create unique index if not exists contabil_plano_funcao_uq
  on public.contabil_plano_conta(empresa_id, funcao) where funcao is not null;
create index if not exists contabil_plano_pai_idx
  on public.contabil_plano_conta(conta_pai_id) where conta_pai_id is not null;
select public.attach_updated_at_trigger('contabil_plano_conta');

-- ----------------------------------------------------------------------------
-- 2. Mapeamentos: categoria e conta bancária do Financeiro -> conta contábil
-- ----------------------------------------------------------------------------
create table if not exists public.contabil_mapa_categoria (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  categoria_id uuid not null references public.categoria_financeira(id) on delete cascade,
  conta_id uuid references public.contabil_plano_conta(id) on delete restrict,
  regra_documento text not null default 'exige_nota'
    check (regra_documento in ('exige_nota','aceita_outro','nao_exige')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid
);
create unique index if not exists contabil_mapa_categoria_uq
  on public.contabil_mapa_categoria(empresa_id, categoria_id);
select public.attach_updated_at_trigger('contabil_mapa_categoria');

create table if not exists public.contabil_mapa_conta_financeira (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  conta_financeira_id uuid not null references public.conta_financeira(id) on delete cascade,
  conta_id uuid not null references public.contabil_plano_conta(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid
);
create unique index if not exists contabil_mapa_conta_fin_uq
  on public.contabil_mapa_conta_financeira(empresa_id, conta_financeira_id);
select public.attach_updated_at_trigger('contabil_mapa_conta_financeira');

-- ----------------------------------------------------------------------------
-- 3. Evento: a porta de entrada da contabilidade
-- ----------------------------------------------------------------------------
-- Um fato financeiro normalizado. O Financeiro do SIGO é uma das origens;
-- importação de extrato/planilha (empresa que não usa o Financeiro) é outra.
-- Sem chave estrangeira para a origem de propósito: o módulo não depende dela.
create table if not exists public.contabil_evento (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  origem text not null check (origem in ('sigo_financeiro','sigo_transferencia','importacao','manual')),
  origem_id uuid not null,
  tipo text not null check (tipo in ('despesa','receita','transferencia')),
  valor numeric(14,2) not null check (valor > 0),
  data date not null,
  conta_financeira_id uuid,
  conta_destino_id uuid,
  categoria_id uuid,
  centro_custo_id uuid,
  projeto_id uuid,
  contraparte_cnpj text,
  contraparte_nome text,
  descricao text,
  situacao_documento text not null default 'sem_documento' check (situacao_documento in
    ('nao_exige','com_nota','com_outro_documento','sem_documento','divergente','justificado')),
  removido boolean not null default false,  -- a origem foi apagada/cancelada
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid
);
create unique index if not exists contabil_evento_origem_uq
  on public.contabil_evento(empresa_id, origem, origem_id);
create index if not exists contabil_evento_data_idx
  on public.contabil_evento(empresa_id, data);
create index if not exists contabil_evento_pendente_idx
  on public.contabil_evento(empresa_id, data)
  where situacao_documento in ('sem_documento','divergente') and not removido;
select public.attach_updated_at_trigger('contabil_evento');

-- ----------------------------------------------------------------------------
-- 4. Lançamento e partidas (imutáveis)
-- ----------------------------------------------------------------------------
create table if not exists public.contabil_lancamento (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  data date not null,
  historico text not null,
  tipo text not null default 'normal'
    check (tipo in ('normal','abertura','estorno','ajuste')),
  evento_id uuid references public.contabil_evento(id) on delete restrict,
  estorna_id uuid references public.contabil_lancamento(id) on delete restrict,
  created_at timestamptz not null default now(),
  created_by uuid
);
create index if not exists contabil_lanc_data_idx on public.contabil_lancamento(empresa_id, data);
create index if not exists contabil_lanc_evento_idx
  on public.contabil_lancamento(evento_id) where evento_id is not null;
create unique index if not exists contabil_lanc_estorna_uq
  on public.contabil_lancamento(estorna_id) where estorna_id is not null;

create table if not exists public.contabil_partida (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  lancamento_id uuid not null references public.contabil_lancamento(id) on delete cascade,
  conta_id uuid not null references public.contabil_plano_conta(id) on delete restrict,
  natureza text not null check (natureza in ('D','C')),
  valor numeric(14,2) not null check (valor > 0),
  centro_custo_id uuid,
  projeto_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists contabil_partida_lanc_idx on public.contabil_partida(lancamento_id);
create index if not exists contabil_partida_conta_idx on public.contabil_partida(empresa_id, conta_id);

-- ----------------------------------------------------------------------------
-- 5. Documentos: vínculo pagamento x nota, e justificativa de pendência
-- ----------------------------------------------------------------------------
create table if not exists public.contabil_vinculo_documento (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  evento_id uuid not null references public.contabil_evento(id) on delete cascade,
  tipo text not null check (tipo in ('nota','outro')),
  nota_id uuid references public.nota_fiscal_eletronica(id) on delete cascade,
  anexo_ref text,          -- "bucket/caminho" do outro documento (nunca URL assinada)
  descricao text,
  valor numeric(14,2) not null check (valor > 0),  -- parte deste pagamento coberta
  origem_vinculo text not null default 'pessoa' check (origem_vinculo in ('regra','ia','pessoa')),
  confianca text check (confianca in ('alta','media','baixa')),
  motivo text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  check ((tipo = 'nota' and nota_id is not null) or (tipo = 'outro' and nota_id is null))
);
create index if not exists contabil_vinculo_evento_idx on public.contabil_vinculo_documento(evento_id);
create index if not exists contabil_vinculo_nota_idx
  on public.contabil_vinculo_documento(nota_id) where nota_id is not null;
create unique index if not exists contabil_vinculo_evento_nota_uq
  on public.contabil_vinculo_documento(evento_id, nota_id) where nota_id is not null;
select public.attach_updated_at_trigger('contabil_vinculo_documento');

create table if not exists public.contabil_pendencia_justificativa (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  evento_id uuid not null references public.contabil_evento(id) on delete cascade,
  texto text not null check (length(btrim(texto)) >= 10),
  autor_id uuid,
  autor_nome text,
  created_at timestamptz not null default now()
);
create unique index if not exists contabil_justificativa_evento_uq
  on public.contabil_pendencia_justificativa(evento_id);

-- ----------------------------------------------------------------------------
-- 6. Período (mês) e controle da busca de notas na Receita
-- ----------------------------------------------------------------------------
create table if not exists public.contabil_periodo (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  ano_mes date not null check (extract(day from ano_mes) = 1),
  status text not null default 'aberto' check (status in ('aberto','fechado')),
  fechado_por uuid,
  fechado_em timestamptz,
  reaberto_por uuid,
  reaberto_em timestamptz,
  motivo_reabertura text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists contabil_periodo_uq on public.contabil_periodo(empresa_id, ano_mes);
select public.attach_updated_at_trigger('contabil_periodo');

create table if not exists public.contabil_dfe_controle (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null unique references public.empresa(id) on delete cascade,
  ultimo_nsu text not null default '0',
  max_nsu text,
  ultima_consulta timestamptz,
  proxima_consulta_apos timestamptz,   -- a Receita bloqueia quem consulta demais
  ultimo_status text,
  ultimo_motivo text,
  notas_gravadas integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
select public.attach_updated_at_trigger('contabil_dfe_controle');

-- De onde veio a nota (XML importado, consulta à Receita...). Só acrescenta coluna.
alter table public.nota_fiscal_eletronica
  add column if not exists origem_captura text,
  add column if not exists nsu text;

-- ----------------------------------------------------------------------------
-- 7. Travas
-- ----------------------------------------------------------------------------
create or replace function public._contabil_periodo_fechado(p_empresa_id uuid, p_data date)
returns boolean language sql stable set search_path = public as $$
  select exists (
    select 1 from public.contabil_periodo
    where empresa_id = p_empresa_id
      and ano_mes = date_trunc('month', p_data)::date
      and status = 'fechado');
$$;

-- Lançamento e partida não mudam: erro se corrige com estorno, e fica o rastro.
create or replace function public._contabil_imutavel()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if public.chamador_eh_servidor() then
    -- manutenção pelo servidor (ex.: exclusão da empresa)
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  raise exception 'Lançamento contábil não pode ser alterado nem apagado: faça um estorno'
    using errcode = 'P0001';
end $$;

drop trigger if exists contabil_lancamento_imutavel on public.contabil_lancamento;
create trigger contabil_lancamento_imutavel
  before update or delete on public.contabil_lancamento
  for each row execute function public._contabil_imutavel();
drop trigger if exists contabil_partida_imutavel on public.contabil_partida;
create trigger contabil_partida_imutavel
  before update or delete on public.contabil_partida
  for each row execute function public._contabil_imutavel();

-- Mês fechado não recebe lançamento.
create or replace function public._contabil_lancamento_mes_aberto()
returns trigger language plpgsql set search_path = public as $$
begin
  if public._contabil_periodo_fechado(new.empresa_id, new.data) then
    raise exception 'O mês % está fechado: não recebe lançamento', to_char(new.data, 'MM/YYYY')
      using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists contabil_lancamento_mes_aberto on public.contabil_lancamento;
create trigger contabil_lancamento_mes_aberto
  before insert on public.contabil_lancamento
  for each row execute function public._contabil_lancamento_mes_aberto();

-- Partida só em conta analítica, ativa e da mesma empresa do lançamento.
create or replace function public._contabil_partida_valida()
returns trigger language plpgsql set search_path = public as $$
declare
  v_conta public.contabil_plano_conta;
  v_emp uuid;
begin
  select empresa_id into v_emp from public.contabil_lancamento where id = new.lancamento_id;
  if v_emp is distinct from new.empresa_id then
    raise exception 'Partida de empresa diferente do lançamento' using errcode = '42501';
  end if;
  select * into v_conta from public.contabil_plano_conta where id = new.conta_id;
  if v_conta.id is null or v_conta.empresa_id <> new.empresa_id then
    raise exception 'Conta contábil não pertence à empresa' using errcode = '42501';
  end if;
  if v_conta.tipo <> 'analitica' then
    raise exception 'Conta % é sintética: só conta analítica recebe lançamento', v_conta.codigo
      using errcode = 'P0001';
  end if;
  if not v_conta.ativo then
    raise exception 'Conta % está inativa', v_conta.codigo using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists contabil_partida_valida on public.contabil_partida;
create trigger contabil_partida_valida
  before insert on public.contabil_partida
  for each row execute function public._contabil_partida_valida();

-- Débitos = créditos, conferido no fim da transação (todas as partidas já entraram).
create or replace function public._contabil_lancamento_fecha()
returns trigger language plpgsql set search_path = public as $$
declare
  v_d numeric; v_c numeric; v_n integer;
begin
  select coalesce(sum(valor) filter (where natureza = 'D'), 0),
         coalesce(sum(valor) filter (where natureza = 'C'), 0),
         count(*)
    into v_d, v_c, v_n
    from public.contabil_partida where lancamento_id = new.id;
  if v_n < 2 or v_d = 0 or v_d <> v_c then
    raise exception 'Lançamento não fecha: débitos % e créditos %', v_d, v_c
      using errcode = 'P0001';
  end if;
  return null;
end $$;
drop trigger if exists contabil_lancamento_fecha on public.contabil_lancamento;
create constraint trigger contabil_lancamento_fecha
  after insert on public.contabil_lancamento
  deferrable initially deferred
  for each row execute function public._contabil_lancamento_fecha();

-- Conta com lançamento não muda de natureza nem vira sintética.
create or replace function public._contabil_conta_com_movimento()
returns trigger language plpgsql set search_path = public as $$
begin
  if (new.natureza <> old.natureza or new.tipo <> old.tipo)
     and exists (select 1 from public.contabil_partida where conta_id = old.id) then
    raise exception 'Conta % já tem lançamentos: não pode mudar de natureza nem de tipo', old.codigo
      using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists contabil_conta_com_movimento on public.contabil_plano_conta;
create trigger contabil_conta_com_movimento
  before update on public.contabil_plano_conta
  for each row execute function public._contabil_conta_com_movimento();

-- ----------------------------------------------------------------------------
-- 8. RLS
-- ----------------------------------------------------------------------------
do $$
declare
  t text;
  -- a tela lê e grava direto (sempre dentro da própria empresa)
  editaveis text[] := array['contabil_plano_conta','contabil_mapa_categoria',
    'contabil_mapa_conta_financeira','contabil_vinculo_documento'];
  -- a tela só lê; quem grava são as funções abaixo
  so_leitura text[] := array['contabil_evento','contabil_lancamento','contabil_partida',
    'contabil_pendencia_justificativa','contabil_periodo','contabil_dfe_controle'];
begin
  foreach t in array editaveis || so_leitura loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon', t);
    execute format('drop policy if exists super_admin_all on public.%I', t);
    execute format('drop policy if exists tenant_isolation on public.%I', t);
    execute format('drop policy if exists tenant_select on public.%I', t);
  end loop;

  foreach t in array editaveis loop
    execute format('grant select, insert, update, delete on table public.%I to authenticated', t);
    execute format($p$create policy tenant_isolation on public.%I for all to authenticated
      using (empresa_id = public.current_empresa_id() or public.current_user_is_super_admin())
      with check (empresa_id = public.current_empresa_id() or public.current_user_is_super_admin())$p$, t);
  end loop;

  foreach t in array so_leitura loop
    execute format('revoke insert, update, delete on table public.%I from authenticated', t);
    execute format('grant select on table public.%I to authenticated', t);
    execute format($p$create policy tenant_select on public.%I for select to authenticated
      using (empresa_id = public.current_empresa_id() or public.current_user_is_super_admin())$p$, t);
  end loop;
end $$;

-- Referências só para registros da própria empresa (mesmo padrão da 0118).
drop trigger if exists referencias_da_empresa on public.contabil_plano_conta;
create trigger referencias_da_empresa before insert or update on public.contabil_plano_conta
  for each row execute function public.exigir_referencias_da_empresa('conta_pai_id:contabil_plano_conta');
drop trigger if exists referencias_da_empresa on public.contabil_mapa_categoria;
create trigger referencias_da_empresa before insert or update on public.contabil_mapa_categoria
  for each row execute function public.exigir_referencias_da_empresa(
    'categoria_id:categoria_financeira', 'conta_id:contabil_plano_conta');
drop trigger if exists referencias_da_empresa on public.contabil_mapa_conta_financeira;
create trigger referencias_da_empresa before insert or update on public.contabil_mapa_conta_financeira
  for each row execute function public.exigir_referencias_da_empresa(
    'conta_financeira_id:conta_financeira', 'conta_id:contabil_plano_conta');
drop trigger if exists referencias_da_empresa on public.contabil_vinculo_documento;
create trigger referencias_da_empresa before insert or update on public.contabil_vinculo_documento
  for each row execute function public.exigir_referencias_da_empresa(
    'evento_id:contabil_evento', 'nota_id:nota_fiscal_eletronica');

-- Leitura das partidas já com a data e o histórico do lançamento (relatórios).
create or replace view public.contabil_partida_v
with (security_invoker = true) as
select p.id, p.empresa_id, p.lancamento_id, p.conta_id, p.natureza, p.valor,
       p.centro_custo_id, p.projeto_id,
       l.data, l.historico, l.tipo, l.evento_id, l.estorna_id,
       exists (select 1 from public.contabil_lancamento e where e.estorna_id = l.id) as estornado
  from public.contabil_partida p
  join public.contabil_lancamento l on l.id = p.lancamento_id;
revoke all on public.contabil_partida_v from anon;
grant select on public.contabil_partida_v to authenticated;

-- ----------------------------------------------------------------------------
-- 9. Funções chamadas pela tela
-- ----------------------------------------------------------------------------

-- 9.1 Importa/atualiza o plano de contas pelo código (resolve a conta-pai aqui).
create or replace function public.contabil_importar_plano(p_empresa_id uuid, p_contas jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v jsonb; v_n integer := 0;
begin
  perform public.exigir_empresa_do_chamador(p_empresa_id, 'plano de contas');
  if jsonb_typeof(p_contas) is distinct from 'array' then
    raise exception 'Plano de contas inválido' using errcode = '22023';
  end if;

  for v in select * from jsonb_array_elements(p_contas) loop
    insert into public.contabil_plano_conta (empresa_id, codigo, nome, natureza, tipo, funcao, created_by)
    values (p_empresa_id, btrim(v->>'codigo'), btrim(v->>'nome'), v->>'natureza', v->>'tipo',
            nullif(v->>'funcao', ''), auth.uid())
    on conflict (empresa_id, codigo) do update
      set nome = excluded.nome, natureza = excluded.natureza, tipo = excluded.tipo,
          funcao = coalesce(excluded.funcao, public.contabil_plano_conta.funcao);
    v_n := v_n + 1;
  end loop;

  update public.contabil_plano_conta c
     set conta_pai_id = pai.id
    from jsonb_array_elements(p_contas) as j(item)
    left join public.contabil_plano_conta pai
      on pai.empresa_id = p_empresa_id and pai.codigo = nullif(btrim(j.item->>'codigo_pai'), '')
   where c.empresa_id = p_empresa_id and c.codigo = btrim(j.item->>'codigo')
     and c.conta_pai_id is distinct from pai.id;

  if exists (select 1 from public.contabil_plano_conta c
              join public.contabil_plano_conta pai on pai.id = c.conta_pai_id
             where c.empresa_id = p_empresa_id and pai.tipo <> 'sintetica') then
    raise exception 'Plano inválido: conta-pai precisa ser sintética' using errcode = 'P0001';
  end if;
  return jsonb_build_object('contas', v_n);
end $$;

-- 9.2 Estorna os lançamentos vigentes de um evento (uso interno).
-- Mês aberto: o estorno leva a data do lançamento original.
-- Mês fechado: o estorno entra na data de ajuste (mês aberto), e o fechado fica intacto.
create or replace function public._contabil_estornar_evento(
  p_empresa_id uuid, p_evento_id uuid, p_data_ajuste date)
returns integer language plpgsql security definer set search_path = public as $$
declare
  l record; v_data date; v_novo uuid; v_n integer := 0;
begin
  for l in
    select x.* from public.contabil_lancamento x
     where x.empresa_id = p_empresa_id and x.evento_id = p_evento_id and x.tipo <> 'estorno'
       and not exists (select 1 from public.contabil_lancamento e where e.estorna_id = x.id)
     order by x.created_at
  loop
    v_data := l.data;
    if public._contabil_periodo_fechado(p_empresa_id, l.data) then
      if p_data_ajuste is null then
        raise exception 'Lançamento de mês fechado: informe a data do ajuste' using errcode = 'P0001';
      end if;
      v_data := p_data_ajuste;
    end if;
    insert into public.contabil_lancamento (empresa_id, data, historico, tipo, evento_id, estorna_id, created_by)
    values (p_empresa_id, v_data, 'Estorno: ' || l.historico, 'estorno', p_evento_id, l.id, auth.uid())
    returning id into v_novo;
    insert into public.contabil_partida (empresa_id, lancamento_id, conta_id, natureza, valor, centro_custo_id, projeto_id)
    select p_empresa_id, v_novo, conta_id, case natureza when 'D' then 'C' else 'D' end,
           valor, centro_custo_id, projeto_id
      from public.contabil_partida where lancamento_id = l.id;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- 9.3 Grava eventos e lançamentos de uma vez (tudo ou nada).
-- p_itens: [{ evento?: {...}, estornar_anteriores?: bool, data_ajuste?: 'AAAA-MM-DD',
--             lancamento?: { data, historico, tipo?, partidas: [{conta_id, natureza, valor,
--                            centro_custo_id?, projeto_id?}] } }]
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
      insert into public.contabil_evento (empresa_id, origem, origem_id, tipo, valor, data,
        conta_financeira_id, conta_destino_id, categoria_id, centro_custo_id, projeto_id,
        contraparte_cnpj, contraparte_nome, descricao, situacao_documento, removido, created_by)
      values (p_empresa_id, v_ev->>'origem', (v_ev->>'origem_id')::uuid, v_ev->>'tipo',
        (v_ev->>'valor')::numeric, (v_ev->>'data')::date,
        nullif(v_ev->>'conta_financeira_id','')::uuid, nullif(v_ev->>'conta_destino_id','')::uuid,
        nullif(v_ev->>'categoria_id','')::uuid, nullif(v_ev->>'centro_custo_id','')::uuid,
        nullif(v_ev->>'projeto_id','')::uuid,
        nullif(v_ev->>'contraparte_cnpj',''), nullif(v_ev->>'contraparte_nome',''),
        nullif(v_ev->>'descricao',''),
        coalesce(nullif(v_ev->>'situacao_documento',''), 'sem_documento'),
        coalesce((v_ev->>'removido')::boolean, false), auth.uid())
      on conflict (empresa_id, origem, origem_id) do update set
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

-- 9.4 Justifica um pagamento sem documento (quem justificou fica gravado).
create or replace function public.contabil_justificar_pendencia(
  p_empresa_id uuid, p_evento_id uuid, p_texto text, p_autor_nome text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_ev public.contabil_evento;
begin
  perform public.exigir_empresa_do_chamador(p_empresa_id, 'justificativa');
  if length(btrim(coalesce(p_texto, ''))) < 10 then
    raise exception 'Escreva a justificativa (pelo menos 10 letras)' using errcode = '22023';
  end if;
  select * into v_ev from public.contabil_evento
   where id = p_evento_id and empresa_id = p_empresa_id for update;
  if v_ev.id is null then
    raise exception 'Pagamento não encontrado' using errcode = 'P0002';
  end if;

  insert into public.contabil_pendencia_justificativa (empresa_id, evento_id, texto, autor_id, autor_nome)
  values (p_empresa_id, p_evento_id, btrim(p_texto), auth.uid(), nullif(btrim(p_autor_nome), ''))
  on conflict (evento_id) do update
    set texto = excluded.texto, autor_id = excluded.autor_id,
        autor_nome = excluded.autor_nome, created_at = now();

  if v_ev.situacao_documento in ('sem_documento','divergente') then
    update public.contabil_evento set situacao_documento = 'justificado' where id = p_evento_id;
  end if;
  return jsonb_build_object('evento_id', p_evento_id, 'situacao', 'justificado');
end $$;

-- 9.5 Fecha o mês. Não fecha com pagamento sem documento e sem justificativa.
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
    raise exception 'O mês não fecha: há % pagamento(s) sem documento. Vincule a nota, anexe o documento ou justifique.', v_pend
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

-- 9.6 Reabre o mês, com motivo.
create or replace function public.contabil_reabrir_periodo(p_empresa_id uuid, p_ano_mes date, p_motivo text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_mes date := date_trunc('month', p_ano_mes)::date;
begin
  perform public.exigir_empresa_do_chamador(p_empresa_id, 'reabertura do mês');
  if length(btrim(coalesce(p_motivo, ''))) < 10 then
    raise exception 'Escreva o motivo da reabertura (pelo menos 10 letras)' using errcode = '22023';
  end if;
  update public.contabil_periodo
     set status = 'aberto', reaberto_por = auth.uid(), reaberto_em = now(),
         motivo_reabertura = btrim(p_motivo)
   where empresa_id = p_empresa_id and ano_mes = v_mes and status = 'fechado';
  if not found then
    raise exception 'O mês não está fechado' using errcode = 'P0001';
  end if;
  return jsonb_build_object('ano_mes', v_mes, 'status', 'aberto');
end $$;

-- Quem pode chamar o quê
revoke all on function public._contabil_periodo_fechado(uuid, date) from public, anon;
revoke all on function public._contabil_estornar_evento(uuid, uuid, date) from public, anon, authenticated;
grant execute on function public._contabil_estornar_evento(uuid, uuid, date) to service_role;

do $$
declare f text;
begin
  foreach f in array array[
    'contabil_importar_plano(uuid, jsonb)',
    'contabil_gravar_lancamentos(uuid, jsonb)',
    'contabil_justificar_pendencia(uuid, uuid, text, text)',
    'contabil_fechar_periodo(uuid, date)',
    'contabil_reabrir_periodo(uuid, date, text)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
end $$;

commit;

notify pgrst, 'reload schema';

select 'ok' as res;

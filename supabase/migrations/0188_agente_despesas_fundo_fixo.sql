-- 0188 — Agente de Despesas (WhatsApp): grupos de fundo fixo.
--
-- No grupo de fundo fixo, quem gastou o dinheiro do fundo manda o cupom, a nota ou o comprovante do PIX: o gasto
-- JÁ FOI PAGO. Por decisão do dono (15/12/2026), o agente lança essa despesa PAGA, na conta do fundo do grupo, com a
-- data do comprovante; o fechamento do fundo sai pelo filtro Conta + período da tela de despesas.
--
-- Só os grupos ligados nesta tabela (pelo servidor, com o OK do dono) lançam pago. Os outros grupos seguem como
-- antes: despesa em aberto, que só uma pessoa paga. A decisão de "pago" é do banco (o grupo do lote, gravado na
-- abertura), nunca do corpo do pedido.

-- 1. Grupo de fundo fixo → conta do fundo ------------------------------------------
create table if not exists public.agente_despesas_fundo_fixo (
  config_id uuid not null references public.agente_despesas_config(id) on delete cascade,
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  grupo_hash text not null check (grupo_hash ~ '^[0-9a-f]{64}$'),
  conta_id uuid not null references public.conta_financeira(id) on delete restrict,
  created_at timestamptz not null default now(),
  primary key (config_id, grupo_hash)
);

-- canal e conta da mesma empresa da linha
create or replace function public.tg_agente_despesas_fundo_fixo_valida()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if not exists (
    select 1 from public.agente_despesas_config c
     where c.id = new.config_id and c.empresa_id = new.empresa_id
  ) then
    raise exception 'agente_despesas:fundo_fixo:canal' using errcode = 'P0001';
  end if;
  if not exists (
    select 1 from public.conta_financeira f
     where f.id = new.conta_id and f.empresa_id = new.empresa_id
  ) then
    raise exception 'agente_despesas:fundo_fixo:conta' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists agente_despesas_fundo_fixo_valida on public.agente_despesas_fundo_fixo;
create trigger agente_despesas_fundo_fixo_valida
  before insert or update on public.agente_despesas_fundo_fixo
  for each row execute function public.tg_agente_despesas_fundo_fixo_valida();

alter table public.agente_despesas_fundo_fixo enable row level security;
revoke all on table public.agente_despesas_fundo_fixo from anon, authenticated;
grant all on table public.agente_despesas_fundo_fixo to service_role;
revoke all on function public.tg_agente_despesas_fundo_fixo_valida() from public, anon, authenticated;

-- 2. Lançar paga -------------------------------------------------------------------
-- Cria a despesa pela agente_despesas_lancar (as mesmas regras, anexos, marcas e retomada) e, na mesma transação,
-- marca paga na conta do fundo: status, conta, data do pagamento (= competência = vencimento) e forma.
-- p_pagamento: {"data_pagamento": "AAAA-MM-DD" | null, "forma_pagamento": "pix" | ... | null}.
-- A data vale de 60 dias antes da mensagem até o dia dela; fora disso (ou sem data), o dia da mensagem.
create or replace function public.agente_despesas_lancar_paga(
  p_empresa_id uuid, p_lote_id uuid, p_indice integer,
  p_despesa jsonb, p_anexos jsonb, p_marcas jsonb, p_pagamento jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lote public.agente_despesas_lote;
  v_conta public.conta_financeira;
  v_r jsonb;
  v_tx uuid;
  v_msg date;
  v_texto text;
  v_data date;
  v_forma text;
  v_n integer;
  v_status text;
  v_conta_nome text;
  v_pago_em date;
begin
  if not public.chamador_eh_servidor() then
    raise exception 'agente_despesas:acesso' using errcode = '42501';
  end if;
  if p_empresa_id is null or p_lote_id is null then
    raise exception 'agente_despesas:modo' using errcode = 'P0001';
  end if;

  select * into v_lote from public.agente_despesas_lote
   where id = p_lote_id and empresa_id = p_empresa_id;
  if not found then
    raise exception 'agente_despesas:modo' using errcode = 'P0001';
  end if;

  -- o grupo do lote é fundo fixo deste canal, ainda escutado por ele, com conta ativa da mesma empresa
  select f.* into v_conta
    from public.agente_despesas_fundo_fixo g
    join public.agente_despesas_config c on c.id = g.config_id and c.empresa_id = g.empresa_id
    join public.conta_financeira f on f.id = g.conta_id and f.empresa_id = g.empresa_id
   where g.config_id = v_lote.config_id
     and g.empresa_id = p_empresa_id
     and g.grupo_hash = v_lote.grupo_hash
     and v_lote.grupo_hash = any (c.grupos_hash)
     and c.revogado_em is null
     and f.deleted_at is null
     and coalesce(f.ativo, true);
  if not found then
    raise exception 'agente_despesas:fundo_fixo' using errcode = 'P0001';
  end if;

  v_msg := (v_lote.primeira_mensagem_em at time zone 'America/Sao_Paulo')::date;
  v_texto := p_pagamento ->> 'data_pagamento';
  if v_texto ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    begin
      v_data := v_texto::date;
    exception when others then
      v_data := null;
    end;
  end if;
  if v_data is null or v_data > v_msg or v_data < v_msg - 60 then
    v_data := v_msg;
  end if;
  v_forma := lower(nullif(trim(p_pagamento ->> 'forma_pagamento'), ''));
  if v_forma is not null and v_forma not in ('pix', 'dinheiro', 'cartao', 'transferencia', 'boleto') then
    v_forma := null;
  end if;

  v_r := public.agente_despesas_lancar(p_empresa_id, p_lote_id, p_indice, p_despesa, p_anexos, p_marcas);
  v_tx := (v_r ->> 'transacao_id')::uuid;

  -- só a despesa que ESTA chamada criou; na retomada ela já está paga (ou alguém já mexeu) e nada muda
  if coalesce((v_r ->> 'criada')::boolean, false) then
    update public.transacao_financeira t
       set status = 'pago',
           conta_id = v_conta.id,
           conta_nome = v_conta.nome,
           data_pagamento = v_data,
           data = v_data,
           data_vencimento = v_data,
           forma_pagamento = coalesce(v_forma, t.forma_pagamento)
     where t.id = v_tx
       and t.empresa_id = p_empresa_id
       and t.status = 'em_aberto'
       and t.data_pagamento is null
       and t.conta_id is null;
    get diagnostics v_n = row_count;
    if v_n = 1 then
      insert into public.audit_log (
        empresa_id, usuario_email, usuario_nome, tipo_acao, entidade, entidade_id, descricao, modulo,
        dados_novos, status
      ) values (
        p_empresa_id, 'agente-despesas', 'Agente de Despesas (WhatsApp)', 'editar', 'transacao_financeira', v_tx,
        'Gasto do fundo fixo lançado pago pelo agente de Despesas (WhatsApp)', 'Financeiro',
        jsonb_build_object('lote_id', p_lote_id, 'conta_id', v_conta.id, 'data_pagamento', v_data,
          'forma_pagamento', v_forma),
        'sucesso'
      );
    end if;
  end if;

  select t.status, t.conta_nome, t.data_pagamento into v_status, v_conta_nome, v_pago_em
    from public.transacao_financeira t
   where t.id = v_tx and t.empresa_id = p_empresa_id;
  if lower(coalesce(v_status, '')) = 'pago' then
    v_r := v_r || jsonb_build_object(
      'paga', jsonb_build_object('conta_nome', v_conta_nome, 'data_pagamento', v_pago_em)
    );
  end if;
  return v_r;
end;
$$;

revoke all on function public.agente_despesas_lancar_paga(uuid, uuid, integer, jsonb, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.agente_despesas_lancar_paga(uuid, uuid, integer, jsonb, jsonb, jsonb, jsonb) to service_role;

select 'ok' as res;

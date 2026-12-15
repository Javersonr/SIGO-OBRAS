-- 0188 — Agente de Despesas (WhatsApp): grupos de fundo fixo.
--
-- No grupo de fundo fixo, quem gastou o dinheiro do fundo manda o cupom, a nota ou o comprovante do PIX: o gasto
-- JÁ FOI PAGO. Por decisão do dono (15/12/2026), o agente lança essa despesa PAGA, na conta do fundo do grupo, com a
-- data do comprovante; o fechamento do fundo sai pelo filtro Conta + período da tela de despesas.
--
-- Só os grupos ligados nesta tabela (pelo servidor, com o OK do dono) lançam pago. Os outros grupos seguem como
-- antes: despesa em aberto, que só uma pessoa paga. A decisão de "pago" é do banco (o grupo do lote, gravado na
-- abertura), nunca do corpo do pedido.
--
-- Publicação: aplicar esta migração ANTES de publicar a função agente-despesas que a usa (a função lê a tabela nova
-- em todo concluir_lote).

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

-- O gasto pago pelo fundo lançado com o cupom, a nota, o recibo ou o comprovante lido fica marcado: a varredura de
-- "paga sem comprovante" aceita o anexo dele (ver 3). O gasto só de texto ("paguei R$ ...") não é marcado.
alter table public.agente_despesas_lancamento
  add column if not exists prova_no_fundo boolean not null default false;

-- 2. Lançar paga -------------------------------------------------------------------
-- Cria a despesa pela agente_despesas_lancar (as mesmas regras, anexos, marcas e retomada) e, na mesma transação,
-- marca paga na conta do fundo: status, conta, data do pagamento (= competência = vencimento) e forma.
-- p_pagamento: {"data_pagamento": "AAAA-MM-DD" | null, "forma_pagamento": "pix" | ... | null,
--               "com_prova": true | false (o gasto vai com o cupom/nota/recibo/comprovante lido)}.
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
  v_retomada boolean;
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

  -- retomada (o mesmo lote e índice já lançado): devolve o que já existe, sem conferir de novo o fundo (a conta pode
  -- ter sido inativada no fechamento depois do lançamento) e sem mexer na despesa
  v_retomada := exists (
    select 1 from public.agente_despesas_lancamento l
     where l.lote_id = p_lote_id and l.indice = p_indice and l.empresa_id = p_empresa_id
  );

  if not v_retomada then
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
  end if;

  v_r := public.agente_despesas_lancar(p_empresa_id, p_lote_id, p_indice, p_despesa, p_anexos, p_marcas);
  v_tx := (v_r ->> 'transacao_id')::uuid;

  -- só a despesa que ESTA chamada criou; na retomada ela já está paga (ou alguém já mexeu) e nada muda
  if not v_retomada and coalesce((v_r ->> 'criada')::boolean, false) then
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
      if jsonb_typeof(p_pagamento -> 'com_prova') = 'boolean' and (p_pagamento ->> 'com_prova')::boolean then
        update public.agente_despesas_lancamento l
           set prova_no_fundo = true
         where l.transacao_id = v_tx and l.empresa_id = p_empresa_id;
      end if;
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

-- 3. Paga com comprovante (a 0185 com mais um caso) ------------------------------------
-- O gasto do fundo fixo lançado pago pelo agente tem como prova o próprio cupom, nota ou comprovante que veio do
-- grupo: com um anexo vivo, não é "paga sem comprovante" na varredura semanal. Os outros casos são os da 0185.
create or replace function public.agente_despesas_tem_comprovante(p_tx public.transacao_financeira)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    exists (
      select 1 from public.transacao_anexo a
       where a.transacao_id = p_tx.id
         and a.empresa_id = p_tx.empresa_id
         and a.deleted_at is null
         and lower(btrim(coalesce(a.tipo, ''))) = 'comprovante'
    )
    or (
      p_tx.data_pagamento is not null
      and exists (
        select 1 from public.transacao_anexo a
         where a.transacao_id = p_tx.id
           and a.empresa_id = p_tx.empresa_id
           and a.deleted_at is null
           and a.url not like 'comprovantes/%/agente-despesas/%'
           and a.created_at >= (p_tx.data_pagamento::timestamp at time zone 'America/Sao_Paulo')
      )
    )
    or (
      lower(btrim(coalesce(p_tx.status, ''))) = 'pago'
      and exists (
        select 1 from public.agente_despesas_lancamento l
         where l.transacao_id = p_tx.id
           and l.empresa_id = p_tx.empresa_id
           and l.prova_no_fundo
      )
      and exists (
        select 1 from public.transacao_anexo a
         where a.transacao_id = p_tx.id
           and a.empresa_id = p_tx.empresa_id
           and a.deleted_at is null
      )
    )
    or (
      coalesce(p_tx.parcelado, false)
      and exists (
        select 1
          from jsonb_array_elements(
                 case when jsonb_typeof(public._jsonb_desembrulhar(p_tx.parcelas)) = 'array'
                      then public._jsonb_desembrulhar(p_tx.parcelas) else '[]'::jsonb end) p
         where lower(btrim(coalesce(p ->> 'status', ''))) in ('pago', 'realizado')
      )
      and not exists (
        select 1
          from jsonb_array_elements(
                 case when jsonb_typeof(public._jsonb_desembrulhar(p_tx.parcelas)) = 'array'
                      then public._jsonb_desembrulhar(p_tx.parcelas) else '[]'::jsonb end) p
         where lower(btrim(coalesce(p ->> 'status', ''))) in ('pago', 'realizado')
           and nullif(btrim(coalesce(p ->> 'comprovante_url', '')), '') is null
      )
    );
$$;

revoke all on function public.agente_despesas_tem_comprovante(public.transacao_financeira) from public, anon, authenticated;
grant execute on function public.agente_despesas_tem_comprovante(public.transacao_financeira) to service_role;

-- 4. Candidatas da nota sozinha (a 0185 com tem_documento) ---------------------------
-- A nota que chega depois só é anexada pelo nome à despesa SEM CPF/CNPJ conhecido: despesa de fornecedor com outro
-- documento nunca é "a mesma compra". O resto é a 0185.
create or replace function public.agente_despesas_candidatas_nota(
  p_empresa_id uuid, p_documento text, p_valor numeric, p_hoje date, p_lote_excluido uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_documento text := nullif(regexp_replace(coalesce(p_documento, ''), '[^0-9]', '', 'g'), '');
  v_res jsonb;
begin
  if not public.chamador_eh_servidor() then
    raise exception 'agente_despesas:acesso' using errcode = '42501';
  end if;
  if p_hoje is null then
    raise exception 'agente_despesas:campo:p_hoje' using errcode = 'P0001';
  end if;

  with base as (
    select t.id, t.descricao, t.fornecedor_nome, t.projeto_nome, t.valor, t.status, t.data,
           t.data_vencimento,
           (v_documento is not null and (
              exists (select 1 from public.fornecedor f
                       where f.id = t.fornecedor_id and f.empresa_id = p_empresa_id
                         and regexp_replace(coalesce(f.cnpj, ''), '[^0-9]', '', 'g') = v_documento)
              or exists (select 1 from public.agente_despesas_lancamento l
                          where l.transacao_id = t.id and l.empresa_id = p_empresa_id
                            and l.documento_favorecido = v_documento))) as mesmo_documento,
           (exists (select 1 from public.fornecedor f
                     where f.id = t.fornecedor_id and f.empresa_id = p_empresa_id
                       and regexp_replace(coalesce(f.cnpj, ''), '[^0-9]', '', 'g') <> '')
            or exists (select 1 from public.agente_despesas_lancamento l
                        where l.transacao_id = t.id and l.empresa_id = p_empresa_id
                          and l.documento_favorecido is not null)) as tem_documento,
           (p_valor is not null and abs(t.valor - p_valor) <= 0.10) as mesmo_valor,
           public.agente_despesas_tem_nota_ou_recibo(t) as tem_nota
      from public.transacao_financeira t
     where t.empresa_id = p_empresa_id
       and lower(btrim(coalesce(t.tipo, ''))) = 'despesa'
       and t.deleted_at is null
       and lower(btrim(coalesce(t.status, ''))) <> 'cancelado'
       and t.data >= p_hoje - 90
       and (p_lote_excluido is null or not exists (
             select 1 from public.agente_despesas_lancamento l
              where l.transacao_id = t.id and l.lote_id = p_lote_excluido))
  ),
  janela as (
    select b.*, (b.mesmo_documento and b.mesmo_valor and not b.tem_nota) as exata
      from base b
     where b.mesmo_documento or (b.mesmo_valor and b.data >= p_hoje - 30)
  ),
  corte as (
    select j.*,
           row_number() over (order by j.exata desc, j.mesmo_documento desc, j.mesmo_valor desc,
                                       j.data desc, j.id) as ordem
      from janela j
  )
  select jsonb_build_object(
           'exatas_total', (select count(*) from janela where exata),
           'candidatas', coalesce((
             select jsonb_agg(jsonb_build_object(
                      'transacao_id', c.id, 'descricao', c.descricao, 'fornecedor_nome', c.fornecedor_nome,
                      'projeto_nome', c.projeto_nome, 'valor', c.valor, 'status', c.status, 'data', c.data,
                      'data_vencimento', c.data_vencimento, 'mesmo_documento', c.mesmo_documento,
                      'mesmo_valor', c.mesmo_valor, 'tem_nota', c.tem_nota,
                      'tem_documento', c.tem_documento) order by c.ordem)
               from corte c where c.ordem <= 20), '[]'::jsonb))
    into v_res;
  return v_res;
end;
$$;

revoke all on function public.agente_despesas_candidatas_nota(uuid, text, numeric, date, uuid) from public, anon, authenticated;
grant execute on function public.agente_despesas_candidatas_nota(uuid, text, numeric, date, uuid) to service_role;

select 'ok' as res;

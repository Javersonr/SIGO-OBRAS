-- ============================================================================
-- 0185 — Agente de Despesas (WhatsApp): o pedido de pagamento do grupo vira
-- despesa EM ABERTO no SIGO, com o documento anexado
--
-- Spec: docs/superpowers/specs/2026-11-26-agente-despesas-whatsapp-design.md (§5).
--
-- POR QUÊ: hoje os pedidos de pagamento chegam no grupo de WhatsApp e alguém
-- redigita cada um no Financeiro. A ponte do WhatsApp junta as mensagens de um
-- remetente num lote e chama a Edge Function agente-despesas (sem JWT; a porta
-- é a chave do canal, guardada aqui só como SHA-256). A função lê o pedido e
-- grava pelas RPCs desta migração, sempre como servidor:
--   * agente_despesas_lancar: cria a despesa em aberto (sem conta, sem
--     pagamento; nada no extrato) e anexa o documento a pagar;
--   * agente_despesas_anexar / agente_despesas_descartar: nota fiscal ou recibo
--     recebido vira anexo de uma despesa ou sai da lista;
--   * agente_despesas_candidatas_nota, agente_despesas_buscar e
--     agente_despesas_pendencias: só leitura (casamento da nota, busca da ponte
--     e varredura semanal);
--   * agente_despesas_retencao (pg_cron, 06:50 UTC): apaga o ensaio velho e
--     expurga texto e marcas pessoais nos prazos da §5.12.
--
-- GARANTIAS: nenhum UPDATE nem DELETE em transacao_financeira; a despesa nasce
-- com status 'em_aberto' e conta_id nulo; o modo ensaio nunca grava despesa; as
-- cinco tabelas novas são só do servidor (RLS ligada, sem policy, sem
-- privilégio para anon/authenticated); toda função é só do service_role.
-- Única mudança em tabela existente: o índice único parcial em transacao_anexo
-- (só os anexos do agente, que ainda não existem).
--
-- Nenhuma linha de configuração: o dono insere a do canal na instalação (§12,
-- passo 5). Idempotente: pode ser aplicada de novo.
--
-- Aplicar (Javerson):
--   supabase db query --linked -f supabase/migrations/0185_agente_despesas.sql
-- Conferir: saída ok; select count(*) from agente_despesas_config = 0;
--   select jobname from cron.job where jobname = 'agente_despesas_retencao' = 1 linha.
-- Desfazer (só antes de existir lote real): tools/desfazer-agente-despesas.sql.
-- Teste de banco: supabase/tests/financeiro/t0185.mjs (PGlite).
-- ============================================================================

-- 1. Tabelas novas -----------------------------------------------------------

-- Canal do agente: uma linha por empresa e agente. A chave fica só como SHA-256.
create table if not exists public.agente_despesas_config (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  nome text not null default 'despesas' check (nome ~ '^[a-z0-9-]{3,40}$'),
  chave_hash text not null unique check (chave_hash ~ '^[0-9a-f]{64}$'),
  modo text not null default 'ensaio' check (modo in ('ensaio', 'real')),
  -- SHA-256 do identificador do grupo (minúsculas, sem espaços nas pontas)
  grupos_hash text[] not null default '{}'
    check (array_to_string(grupos_hash, ',') ~ '^([0-9a-f]{64}(,[0-9a-f]{64})*)?$'),
  cota_leituras_dia integer not null default 60 check (cota_leituras_dia between 1 and 1000),
  -- aviso valor_alto (só na ponte) a partir deste valor; nulo = sem aviso (T29; §3.3, item 2)
  valor_alerta numeric(14,2) check (valor_alerta > 0),
  -- a varredura só olha despesas com data ou vencimento a partir daqui (D16, T28)
  data_corte date not null default '2026-01-01',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  revogado_em timestamptz
);
create unique index if not exists agente_despesas_config_ativa_uidx
  on public.agente_despesas_config (empresa_id, nome) where revogado_em is null;

-- Lote: mensagens do mesmo remetente juntadas pela ponte (T12).
create table if not exists public.agente_despesas_lote (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  config_id uuid not null references public.agente_despesas_config(id) on delete restrict,
  chave text not null check (chave ~ '^[0-9a-f]{64}$'),
  modo text not null check (modo in ('ensaio', 'real')),
  grupo_hash text not null check (grupo_hash ~ '^[0-9a-f]{64}$'),
  remetente_hash text not null check (remetente_hash ~ '^[0-9a-f]{64}$'),
  remetente_nome text check (char_length(remetente_nome) <= 80),
  -- hash_mensagem de cada mensagem do lote (§6.4): acha o lote numa edição e barra a mensagem repetida (T24)
  mensagens_hash text[] not null default '{}',
  mensagens_repetidas smallint not null default 0 check (mensagens_repetidas between 0 and 10),
  primeira_mensagem_em timestamptz not null,
  ultima_mensagem_em timestamptz not null,
  texto_original text check (char_length(texto_original) <= 10000),
  situacao text not null default 'aberto' check (situacao in ('aberto', 'concluido')),
  resultado text check (resultado in ('lancada', 'anexada', 'aguardando', 'ignorada', 'nao_lido')),
  motivo_ignorada text
    check (motivo_ignorada in ('conversa', 'comprovante', 'sem_pedido', 'audio', 'eco', 'formato', 'repetida')),
  resposta jsonb,
  editada_em timestamptz,
  apagada_em timestamptz,
  texto_expurgado_em timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (empresa_id, chave),
  check ((situacao = 'concluido') = (resultado is not null)),
  check ((resultado = 'ignorada') = (motivo_ignorada is not null))
);
create index if not exists agente_despesas_lote_recentes_idx
  on public.agente_despesas_lote (empresa_id, created_at desc);
create index if not exists agente_despesas_lote_mensagens_idx
  on public.agente_despesas_lote using gin (mensagens_hash);

-- Item do lote: o texto (índice 0) e cada arquivo.
create table if not exists public.agente_despesas_item (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  lote_id uuid not null references public.agente_despesas_lote(id) on delete cascade,
  indice smallint not null check (indice between 0 and 10),
  tipo text not null check (tipo in ('texto', 'arquivo', 'audio', 'outro')),
  arquivo_nome text check (char_length(arquivo_nome) <= 200),
  arquivo_mime text check (arquivo_mime in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  arquivo_tamanho integer check (arquivo_tamanho between 1 and 10485760),
  arquivo_sha256 text check (arquivo_sha256 ~ '^[0-9a-f]{64}$'),
  arquivo_ref text check (char_length(arquivo_ref) <= 300),
  estado text not null
    check (estado in ('pendente', 'aguardando_envio', 'lido', 'nao_lido', 'recusado', 'sem_sinal')),
  motivo text check (char_length(motivo) <= 60),
  classe text check (classe in ('documento_a_pagar', 'nota_ou_recibo', 'comprovante_pagamento',
                                'pedido_em_texto', 'conversa', 'outro')),
  leitura jsonb,
  ia_tentativas smallint not null default 0 check (ia_tentativas between 0 and 20),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (lote_id, indice)
);

-- Despesa criada pelo agente: marcas para duplicidade, D6(b) e a lista "com dado faltando".
create table if not exists public.agente_despesas_lancamento (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  lote_id uuid not null references public.agente_despesas_lote(id) on delete restrict,
  indice smallint not null check (indice between 0 and 4),
  transacao_id uuid not null,
  documento_favorecido text check (documento_favorecido ~ '^([0-9]{11}|[0-9]{14})$'),
  chaves_pix text[] not null default '{}',          -- forma normalizada (§7.5)
  linha_digitavel text check (linha_digitavel ~ '^[0-9]{47,48}$'),
  copia_e_cola_sha256 text check (copia_e_cola_sha256 ~ '^[0-9a-f]{64}$'),
  arquivos_sha256 text[] not null default '{}',
  valor_lido numeric(14,2) check (valor_lido >= 0),
  faltando text[] not null default '{}',
  -- vencimento posto pelo agente quando o pedido não trouxe (D9); nulo = vencimento lido (T30)
  vencimento_padrao date,
  marcas_expurgadas_em timestamptz,
  created_at timestamptz not null default now(),
  unique (lote_id, indice),
  unique (transacao_id)
);
create index if not exists agente_despesas_lancamento_recentes_idx
  on public.agente_despesas_lancamento (empresa_id, created_at desc);
create index if not exists agente_despesas_lancamento_doc_idx
  on public.agente_despesas_lancamento (empresa_id, documento_favorecido) where documento_favorecido is not null;
create index if not exists agente_despesas_lancamento_linha_idx
  on public.agente_despesas_lancamento (empresa_id, linha_digitavel) where linha_digitavel is not null;
create index if not exists agente_despesas_lancamento_chaves_idx
  on public.agente_despesas_lancamento using gin (chaves_pix);
create index if not exists agente_despesas_lancamento_arquivos_idx
  on public.agente_despesas_lancamento using gin (arquivos_sha256);

-- Nota fiscal ou recibo recebido: anexado, aguardando uma pessoa ou descartado.
create table if not exists public.agente_despesas_documento (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  lote_id uuid not null references public.agente_despesas_lote(id) on delete restrict,
  indice smallint not null check (indice between 0 and 10),
  tipo text not null check (tipo in ('nota_fiscal', 'recibo')),
  arquivo_ref text not null check (char_length(arquivo_ref) <= 300),
  arquivo_nome text check (char_length(arquivo_nome) <= 200),
  arquivo_sha256 text not null check (arquivo_sha256 ~ '^[0-9a-f]{64}$'),
  emitente_nome text check (char_length(emitente_nome) <= 200),
  emitente_documento text check (emitente_documento ~ '^([0-9]{11}|[0-9]{14})$'),
  valor numeric(14,2) check (valor >= 0),
  data_emissao date,
  numero text check (char_length(numero) <= 60),
  chave_nfe text check (chave_nfe ~ '^[0-9]{44}$'),
  situacao text not null default 'aguardando' check (situacao in ('aguardando', 'anexado', 'descartado')),
  transacao_id uuid,
  candidatas jsonb not null default '[]'::jsonb,
  resolvido_em timestamptz,
  resolvido_por text check (resolvido_por in ('agente', 'ponte')),
  motivo_descarte text check (char_length(motivo_descarte) between 3 and 300),
  arquivo_removido_em timestamptz,              -- descartado: o objeto sai do Storage em 30 dias (limpeza)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (lote_id, indice),
  check ((situacao = 'anexado') = (transacao_id is not null)),
  check ((situacao = 'descartado') = (motivo_descarte is not null))
);
create index if not exists agente_despesas_documento_aguardando_idx
  on public.agente_despesas_documento (empresa_id, created_at desc) where situacao = 'aguardando';
create index if not exists agente_despesas_documento_tx_idx
  on public.agente_despesas_documento (transacao_id) where transacao_id is not null;

-- 2. Única mudança em tabela existente: índice único parcial em transacao_anexo --
-- A RPC de anexo usa "on conflict ... do nothing" para ser idempotente nas
-- reentregas. Só pega os anexos do agente, que ainda não existem (precedente:
-- transacao_anexo_recibo_quitado_uniq, 0107).
create unique index if not exists transacao_anexo_agente_despesas_uniq
  on public.transacao_anexo (transacao_id, url)
  where deleted_at is null and url like 'comprovantes/%/agente-despesas/real/%';

-- 3. Gatilhos ------------------------------------------------------------------
select public.attach_updated_at_trigger('agente_despesas_config');
select public.attach_updated_at_trigger('agente_despesas_lote');
select public.attach_updated_at_trigger('agente_despesas_item');
select public.attach_updated_at_trigger('agente_despesas_documento');

-- Referência para outra tabela de negócio só da mesma empresa (0118).
drop trigger if exists referencias_da_empresa on public.agente_despesas_lote;
create trigger referencias_da_empresa
  before insert or update of config_id, empresa_id on public.agente_despesas_lote
  for each row execute function public.exigir_referencias_da_empresa('config_id:agente_despesas_config');

drop trigger if exists referencias_da_empresa on public.agente_despesas_item;
create trigger referencias_da_empresa
  before insert or update of lote_id, empresa_id on public.agente_despesas_item
  for each row execute function public.exigir_referencias_da_empresa('lote_id:agente_despesas_lote');

drop trigger if exists referencias_da_empresa on public.agente_despesas_lancamento;
create trigger referencias_da_empresa
  before insert or update of lote_id, transacao_id, empresa_id on public.agente_despesas_lancamento
  for each row execute function public.exigir_referencias_da_empresa(
    'lote_id:agente_despesas_lote', 'transacao_id:transacao_financeira');

drop trigger if exists referencias_da_empresa on public.agente_despesas_documento;
create trigger referencias_da_empresa
  before insert or update of lote_id, transacao_id, empresa_id on public.agente_despesas_documento
  for each row execute function public.exigir_referencias_da_empresa(
    'lote_id:agente_despesas_lote', 'transacao_id:transacao_financeira');

-- 4. RLS e permissões: só do servidor (molde da 0121) ---------------------------
do $$
declare t text;
begin
  foreach t in array array['agente_despesas_config', 'agente_despesas_lote', 'agente_despesas_item', 'agente_despesas_lancamento', 'agente_despesas_documento'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon, authenticated', t);
    execute format('grant all on table public.%I to service_role', t);
  end loop;
end $$;

-- 5. Funções auxiliares de critério (§5.5) -------------------------------------

-- Paga com comprovante? O tipo do anexo não é marcador confiável (o front grava
-- 'comprovante', o MIME ou 'recibo'): conta também o anexo que não é do agente
-- posto no dia do pagamento ou depois, e a parcelada com toda parcela paga com
-- comprovante_url (pelo menos uma paga). Anexo do agente nunca é comprovante.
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

-- Tem nota fiscal ou recibo? Chave ou número do documento fiscal, anexo fiscal
-- (tipo ou bucket nfe-xml/nfe-pdf ou XML), NF-e importada, recibo confirmado
-- pelo fornecedor ou documento do agente anexado.
create or replace function public.agente_despesas_tem_nota_ou_recibo(p_tx public.transacao_financeira)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    nullif(btrim(p_tx.chave_nfe), '') is not null
    or nullif(btrim(p_tx.numero_documento), '') is not null
    or exists (
      select 1 from public.transacao_anexo a
       where a.transacao_id = p_tx.id
         and a.empresa_id = p_tx.empresa_id
         and a.deleted_at is null
         and (
           lower(btrim(coalesce(a.tipo, ''))) in ('nota_fiscal', 'recibo', 'text/xml', 'application/xml')
           or a.url like 'nfe-xml/%'
           or a.url like 'nfe-pdf/%'
           or lower(a.url) like '%.xml'
         )
    )
    or exists (
      select 1 from public.nota_fiscal_eletronica n
       where n.transacao_id = p_tx.id
         and n.empresa_id = p_tx.empresa_id
         and n.deleted_at is null
    )
    or exists (
      select 1 from public.recibo_pagamento r
       where r.transacao_id = p_tx.id
         and r.empresa_id = p_tx.empresa_id
         and r.status = 'confirmada'
         and r.deleted_at is null
    )
    or exists (
      select 1 from public.agente_despesas_documento d
       where d.transacao_id = p_tx.id
         and d.empresa_id = p_tx.empresa_id
         and d.situacao = 'anexado'
    );
$$;

revoke all on function public.agente_despesas_tem_nota_ou_recibo(public.transacao_financeira) from public, anon, authenticated;
grant execute on function public.agente_despesas_tem_nota_ou_recibo(public.transacao_financeira) to service_role;

-- 6. RPC agente_despesas_lancar (§5.6) -----------------------------------------
-- Cria a despesa em aberto do item p_indice do lote, anexa o documento a pagar e
-- grava as marcas. Idempotente por (lote_id, indice). Valida tudo antes de
-- gravar; qualquer recusa desfaz a chamada inteira.
create or replace function public.agente_despesas_lancar(
  p_empresa_id uuid, p_lote_id uuid, p_indice integer,
  p_despesa jsonb, p_anexos jsonb, p_marcas jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lote public.agente_despesas_lote;
  v_existente public.agente_despesas_lancamento;
  v_chave text;
  v_tipo text;
  v_valor numeric;
  v_data date;
  v_vencimento date;
  v_descricao text;
  v_projeto_id uuid;
  v_projeto_nome text;
  v_fornecedor_id uuid;
  v_fornecedor_nome text;
  v_forma text;
  v_numero text;
  v_chave_nfe text;
  v_observacoes text;
  v_anexos jsonb := coalesce(p_anexos, '[]'::jsonb);
  v_marcas jsonb := coalesce(p_marcas, '{}'::jsonb);
  v_anexo jsonb;
  v_ref_re text;
  v_documento_favorecido text;
  v_chaves_pix text[];
  v_linha text;
  v_copia text;
  v_arquivos text[];
  v_valor_lido numeric;
  v_faltando text[];
  v_venc_padrao date;
  v_tx uuid;
  v_descartada boolean := false;
begin
  if not public.chamador_eh_servidor() then
    raise exception 'agente_despesas:acesso' using errcode = '42501';
  end if;
  if p_empresa_id is null or p_lote_id is null then
    raise exception 'agente_despesas:modo' using errcode = 'P0001';
  end if;
  if p_indice is null or p_indice not between 0 and 4 then
    raise exception 'agente_despesas:campo:p_indice' using errcode = 'P0001';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_lote_id::text || ':' || p_indice::text, 0));

  -- T6: só no modo real, com lote aberto e canal ativo da mesma empresa
  select * into v_lote from public.agente_despesas_lote
   where id = p_lote_id and empresa_id = p_empresa_id;
  if not found or v_lote.modo <> 'real' or v_lote.situacao <> 'aberto' then
    raise exception 'agente_despesas:modo' using errcode = 'P0001';
  end if;
  if not exists (
    select 1 from public.agente_despesas_config c
     where c.id = v_lote.config_id and c.empresa_id = p_empresa_id
       and c.modo = 'real' and c.revogado_em is null
  ) then
    raise exception 'agente_despesas:modo' using errcode = 'P0001';
  end if;

  -- Retomada: devolve a mesma despesa e o mesmo aviso, sem gravar nada
  select * into v_existente from public.agente_despesas_lancamento
   where lote_id = p_lote_id and indice = p_indice;
  if found then
    return jsonb_build_object(
      'transacao_id', v_existente.transacao_id,
      'criada', false,
      'chave_nfe_descartada',
        coalesce(
          case when jsonb_typeof(p_despesa) = 'object' then nullif(btrim(p_despesa ->> 'chave_nfe'), '') end
            is not null
          and (select nullif(btrim(t.chave_nfe), '') from public.transacao_financeira t
                where t.id = v_existente.transacao_id) is null,
          false)
    );
  end if;

  -- p_despesa: só as chaves da §5.6, cada uma no seu formato
  if p_despesa is null or jsonb_typeof(p_despesa) <> 'object' then
    raise exception 'agente_despesas:campo:p_despesa' using errcode = 'P0001';
  end if;
  select k into v_chave from jsonb_object_keys(p_despesa) k
   where k <> all (array['valor', 'data', 'data_vencimento', 'descricao', 'projeto_id', 'projeto_nome',
                         'fornecedor_id', 'fornecedor_nome', 'forma_pagamento', 'numero_documento',
                         'chave_nfe', 'observacoes'])
   limit 1;
  if v_chave is not null then
    raise exception 'agente_despesas:campo:%', v_chave using errcode = 'P0001';
  end if;
  -- texto ou nulo
  foreach v_chave in array array['data', 'data_vencimento', 'descricao', 'projeto_id', 'projeto_nome',
                                 'fornecedor_id', 'fornecedor_nome', 'forma_pagamento', 'numero_documento',
                                 'chave_nfe', 'observacoes'] loop
    v_tipo := jsonb_typeof(p_despesa -> v_chave);
    if v_tipo is not null and v_tipo not in ('string', 'null') then
      raise exception 'agente_despesas:campo:%', v_chave using errcode = 'P0001';
    end if;
  end loop;

  if jsonb_typeof(p_despesa -> 'valor') is distinct from 'number' then
    raise exception 'agente_despesas:campo:valor' using errcode = 'P0001';
  end if;
  v_valor := (p_despesa ->> 'valor')::numeric;
  if v_valor < 0 or v_valor >= 10000000 then
    raise exception 'agente_despesas:campo:valor' using errcode = 'P0001';
  end if;

  if coalesce(p_despesa ->> 'data', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception 'agente_despesas:campo:data' using errcode = 'P0001';
  end if;
  begin
    v_data := (p_despesa ->> 'data')::date;
  exception when others then
    raise exception 'agente_despesas:campo:data' using errcode = 'P0001';
  end;
  if coalesce(p_despesa ->> 'data_vencimento', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception 'agente_despesas:campo:data_vencimento' using errcode = 'P0001';
  end if;
  begin
    v_vencimento := (p_despesa ->> 'data_vencimento')::date;
  exception when others then
    raise exception 'agente_despesas:campo:data_vencimento' using errcode = 'P0001';
  end;

  v_descricao := p_despesa ->> 'descricao';
  if v_descricao is null or btrim(v_descricao) = '' or char_length(v_descricao) > 600 then
    raise exception 'agente_despesas:campo:descricao' using errcode = 'P0001';
  end if;

  v_forma := nullif(btrim(p_despesa ->> 'forma_pagamento'), '');
  if v_forma is not null and v_forma not in ('pix', 'boleto', 'cartao', 'dinheiro', 'transferencia') then
    raise exception 'agente_despesas:campo:forma_pagamento' using errcode = 'P0001';
  end if;
  v_numero := nullif(btrim(p_despesa ->> 'numero_documento'), '');
  if char_length(v_numero) > 60 then
    raise exception 'agente_despesas:campo:numero_documento' using errcode = 'P0001';
  end if;
  v_chave_nfe := nullif(btrim(p_despesa ->> 'chave_nfe'), '');
  if v_chave_nfe is not null and v_chave_nfe !~ '^[0-9]{44}$' then
    raise exception 'agente_despesas:campo:chave_nfe' using errcode = 'P0001';
  end if;
  v_observacoes := p_despesa ->> 'observacoes';
  if char_length(v_observacoes) > 12000 then
    raise exception 'agente_despesas:campo:observacoes' using errcode = 'P0001';
  end if;
  v_projeto_nome := nullif(btrim(p_despesa ->> 'projeto_nome'), '');
  if char_length(v_projeto_nome) > 200 then
    raise exception 'agente_despesas:campo:projeto_nome' using errcode = 'P0001';
  end if;
  v_fornecedor_nome := nullif(btrim(p_despesa ->> 'fornecedor_nome'), '');
  if char_length(v_fornecedor_nome) > 200 then
    raise exception 'agente_despesas:campo:fornecedor_nome' using errcode = 'P0001';
  end if;

  -- T7: projeto e fornecedor só da mesma empresa, vivos
  begin
    v_projeto_id := nullif(btrim(p_despesa ->> 'projeto_id'), '')::uuid;
  exception when others then
    raise exception 'agente_despesas:campo:projeto_id' using errcode = 'P0001';
  end;
  if v_projeto_id is not null and not exists (
    select 1 from public.projeto p
     where p.id = v_projeto_id and p.empresa_id = p_empresa_id and p.deleted_at is null
  ) then
    raise exception 'agente_despesas:referencia:projeto_id' using errcode = 'P0001';
  end if;
  begin
    v_fornecedor_id := nullif(btrim(p_despesa ->> 'fornecedor_id'), '')::uuid;
  exception when others then
    raise exception 'agente_despesas:campo:fornecedor_id' using errcode = 'P0001';
  end;
  if v_fornecedor_id is not null and not exists (
    select 1 from public.fornecedor f
     where f.id = v_fornecedor_id and f.empresa_id = p_empresa_id and f.deleted_at is null
  ) then
    raise exception 'agente_despesas:referencia:fornecedor_id' using errcode = 'P0001';
  end if;

  -- p_anexos: 0 a 5 objetos {ref, nome, tipo}; só o documento a pagar, só desta empresa, só do modo real
  if jsonb_typeof(v_anexos) <> 'array' or jsonb_array_length(v_anexos) > 5 then
    raise exception 'agente_despesas:campo:p_anexos' using errcode = 'P0001';
  end if;
  v_ref_re := '^comprovantes/' || p_empresa_id::text
           || '/agente-despesas/real/[0-9]{4}/[0-9]{2}/[0-9a-f-]{36}\.(pdf|jpg|png|webp)$';
  for v_anexo in select e from jsonb_array_elements(v_anexos) e loop
    if jsonb_typeof(v_anexo) <> 'object' then
      raise exception 'agente_despesas:campo:p_anexos' using errcode = 'P0001';
    end if;
    select k into v_chave from jsonb_object_keys(v_anexo) k
     where k <> all (array['ref', 'nome', 'tipo']) limit 1;
    if v_chave is not null then
      raise exception 'agente_despesas:campo:%', v_chave using errcode = 'P0001';
    end if;
    if jsonb_typeof(v_anexo -> 'ref') is distinct from 'string' or (v_anexo ->> 'ref') !~ v_ref_re then
      raise exception 'agente_despesas:referencia:ref' using errcode = 'P0001';
    end if;
    if (v_anexo ->> 'tipo') is distinct from 'documento' or jsonb_typeof(v_anexo -> 'tipo') <> 'string' then
      raise exception 'agente_despesas:campo:tipo' using errcode = 'P0001';
    end if;
    if jsonb_typeof(v_anexo -> 'nome') is distinct from 'string'
       or char_length(v_anexo ->> 'nome') not between 1 and 200 then
      raise exception 'agente_despesas:campo:nome' using errcode = 'P0001';
    end if;
  end loop;

  -- p_marcas: só as chaves da §5.6 (os CHECKs da tabela validam os formatos)
  if jsonb_typeof(v_marcas) <> 'object' then
    raise exception 'agente_despesas:campo:p_marcas' using errcode = 'P0001';
  end if;
  select k into v_chave from jsonb_object_keys(v_marcas) k
   where k <> all (array['documento_favorecido', 'chaves_pix', 'linha_digitavel', 'copia_e_cola_sha256',
                         'arquivos_sha256', 'valor_lido', 'faltando', 'vencimento_padrao'])
   limit 1;
  if v_chave is not null then
    raise exception 'agente_despesas:campo:%', v_chave using errcode = 'P0001';
  end if;
  foreach v_chave in array array['documento_favorecido', 'linha_digitavel', 'copia_e_cola_sha256',
                                 'vencimento_padrao'] loop
    v_tipo := jsonb_typeof(v_marcas -> v_chave);
    if v_tipo is not null and v_tipo not in ('string', 'null') then
      raise exception 'agente_despesas:campo:%', v_chave using errcode = 'P0001';
    end if;
  end loop;
  foreach v_chave in array array['chaves_pix', 'arquivos_sha256', 'faltando'] loop
    v_tipo := jsonb_typeof(v_marcas -> v_chave);
    if v_tipo is not null and v_tipo not in ('array', 'null') then
      raise exception 'agente_despesas:campo:%', v_chave using errcode = 'P0001';
    end if;
    if v_tipo = 'array' and exists (
      select 1 from jsonb_array_elements(v_marcas -> v_chave) e where jsonb_typeof(e) <> 'string'
    ) then
      raise exception 'agente_despesas:campo:%', v_chave using errcode = 'P0001';
    end if;
  end loop;
  v_tipo := jsonb_typeof(v_marcas -> 'valor_lido');
  if v_tipo is not null and v_tipo not in ('number', 'null') then
    raise exception 'agente_despesas:campo:valor_lido' using errcode = 'P0001';
  end if;

  v_documento_favorecido := v_marcas ->> 'documento_favorecido';
  v_linha := v_marcas ->> 'linha_digitavel';
  v_copia := v_marcas ->> 'copia_e_cola_sha256';
  v_valor_lido := (v_marcas ->> 'valor_lido')::numeric;
  v_chaves_pix := array(select jsonb_array_elements_text(
                    case when jsonb_typeof(v_marcas -> 'chaves_pix') = 'array'
                         then v_marcas -> 'chaves_pix' else '[]'::jsonb end));
  v_arquivos := array(select jsonb_array_elements_text(
                  case when jsonb_typeof(v_marcas -> 'arquivos_sha256') = 'array'
                       then v_marcas -> 'arquivos_sha256' else '[]'::jsonb end));
  v_faltando := array(select jsonb_array_elements_text(
                  case when jsonb_typeof(v_marcas -> 'faltando') = 'array'
                       then v_marcas -> 'faltando' else '[]'::jsonb end));
  begin
    v_venc_padrao := (v_marcas ->> 'vencimento_padrao')::date;
  exception when others then
    raise exception 'agente_despesas:campo:vencimento_padrao' using errcode = 'P0001';
  end;
  if v_venc_padrao is not null and v_venc_padrao <> v_vencimento then
    raise exception 'agente_despesas:campo:vencimento_padrao' using errcode = 'P0001';
  end if;

  -- A despesa: em aberto, sem conta, sem pagamento. Chave da NF-e repetida
  -- (tx_chave_nfe_unique_idx, 0027) não barra o pedido: grava sem a chave.
  loop
    begin
      insert into public.transacao_financeira (
        empresa_id, tipo, status, valor, data, data_vencimento, data_pagamento,
        conta_id, conta_nome, categoria_id, categoria_nome, centro_custo_id, centro_custo_nome,
        projeto_id, projeto_nome, fornecedor_id, fornecedor_nome, cliente_id, cliente_nome,
        descricao, forma_pagamento, numero_documento, chave_nfe, observacoes,
        conciliado, parcelado, parcelas, referencia_tipo, referencia_id, pre_lancamento_id, created_by
      ) values (
        p_empresa_id, 'Despesa', 'em_aberto', v_valor, v_data, v_vencimento, null,
        null, null, null, null, null, null,
        v_projeto_id, v_projeto_nome, v_fornecedor_id, v_fornecedor_nome, null, null,
        v_descricao, v_forma, v_numero, v_chave_nfe, v_observacoes,
        false, false, '[]'::jsonb, null, null, null, null
      ) returning id into v_tx;
      exit;
    exception when unique_violation then
      if v_chave_nfe is null then
        raise;
      end if;
      v_chave_nfe := null;
      v_descartada := true;
    end;
  end loop;

  for v_anexo in select e from jsonb_array_elements(v_anexos) e loop
    insert into public.transacao_anexo (empresa_id, transacao_id, nome, url, tipo)
    values (p_empresa_id, v_tx, v_anexo ->> 'nome', v_anexo ->> 'ref', 'documento')
    on conflict (transacao_id, url)
      where deleted_at is null and url like 'comprovantes/%/agente-despesas/real/%'
      do nothing;
  end loop;

  insert into public.agente_despesas_lancamento (
    empresa_id, lote_id, indice, transacao_id, documento_favorecido, chaves_pix, linha_digitavel,
    copia_e_cola_sha256, arquivos_sha256, valor_lido, faltando, vencimento_padrao
  ) values (
    p_empresa_id, p_lote_id, p_indice, v_tx, v_documento_favorecido, v_chaves_pix, v_linha,
    v_copia, v_arquivos, v_valor_lido, v_faltando, v_venc_padrao
  );

  insert into public.audit_log (
    empresa_id, usuario_email, usuario_nome, tipo_acao, entidade, entidade_id, descricao, modulo,
    dados_novos, status
  ) values (
    p_empresa_id, 'agente-despesas', 'Agente de Despesas (WhatsApp)', 'criar', 'transacao_financeira', v_tx,
    'Despesa criada em aberto pelo agente de Despesas (WhatsApp)', 'Financeiro',
    jsonb_build_object('lote_id', p_lote_id, 'valor', v_valor, 'faltando', to_jsonb(v_faltando)), 'sucesso'
  );

  return jsonb_build_object('transacao_id', v_tx, 'criada', true, 'chave_nfe_descartada', v_descartada);
end;
$$;

revoke all on function public.agente_despesas_lancar(uuid, uuid, integer, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.agente_despesas_lancar(uuid, uuid, integer, jsonb, jsonb, jsonb) to service_role;

-- 7. RPC agente_despesas_anexar (§5.7) -----------------------------------------
-- Nota fiscal ou recibo aguardando vira anexo de uma despesa (pelo agente ou
-- ligado na ponte). Só anexa: a despesa não muda.
create or replace function public.agente_despesas_anexar(
  p_empresa_id uuid, p_documento_id uuid, p_transacao_id uuid, p_por text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_doc public.agente_despesas_documento;
  v_anexo uuid;
begin
  if not public.chamador_eh_servidor() then
    raise exception 'agente_despesas:acesso' using errcode = '42501';
  end if;
  if p_por is null or p_por not in ('agente', 'ponte') then
    raise exception 'agente_despesas:campo:p_por' using errcode = 'P0001';
  end if;

  select * into v_doc from public.agente_despesas_documento
   where id = p_documento_id and empresa_id = p_empresa_id
   for update;
  if not found then
    raise exception 'agente_despesas:documento_nao_encontrado' using errcode = 'P0001';
  end if;

  if not exists (
    select 1
      from public.agente_despesas_lote l
      join public.agente_despesas_config c on c.id = l.config_id
     where l.id = v_doc.lote_id and l.empresa_id = p_empresa_id
       and c.empresa_id = p_empresa_id and c.modo = 'real' and c.revogado_em is null
  ) then
    raise exception 'agente_despesas:modo' using errcode = 'P0001';
  end if;

  if v_doc.situacao = 'anexado' and v_doc.transacao_id = p_transacao_id then
    select a.id into v_anexo from public.transacao_anexo a
     where a.transacao_id = p_transacao_id and a.empresa_id = p_empresa_id
       and a.url = v_doc.arquivo_ref and a.deleted_at is null
     order by a.created_at
     limit 1;
    return jsonb_build_object('anexo_id', v_anexo, 'ja_estava', true);
  end if;
  if v_doc.situacao <> 'aguardando' then
    raise exception 'agente_despesas:documento_ja_resolvido' using errcode = 'P0001';
  end if;

  if p_transacao_id is null or not exists (
    select 1 from public.transacao_financeira t
     where t.id = p_transacao_id and t.empresa_id = p_empresa_id
       and lower(btrim(coalesce(t.tipo, ''))) = 'despesa' and t.deleted_at is null
  ) then
    raise exception 'agente_despesas:despesa_invalida' using errcode = 'P0001';
  end if;

  if left(v_doc.arquivo_ref, char_length('comprovantes/' || p_empresa_id::text || '/agente-despesas/real/'))
     <> 'comprovantes/' || p_empresa_id::text || '/agente-despesas/real/' then
    raise exception 'agente_despesas:referencia:arquivo_ref' using errcode = 'P0001';
  end if;

  insert into public.transacao_anexo (empresa_id, transacao_id, nome, url, tipo)
  values (
    p_empresa_id, p_transacao_id,
    coalesce(nullif(btrim(v_doc.arquivo_nome), ''),
             case v_doc.tipo when 'nota_fiscal' then 'Nota fiscal (WhatsApp)' else 'Recibo (WhatsApp)' end),
    v_doc.arquivo_ref, v_doc.tipo
  )
  on conflict (transacao_id, url)
    where deleted_at is null and url like 'comprovantes/%/agente-despesas/real/%'
    do nothing
  returning id into v_anexo;
  if v_anexo is null then
    select a.id into v_anexo from public.transacao_anexo a
     where a.transacao_id = p_transacao_id and a.url = v_doc.arquivo_ref and a.deleted_at is null
     limit 1;
  end if;

  update public.agente_despesas_documento
     set situacao = 'anexado', transacao_id = p_transacao_id, resolvido_em = now(), resolvido_por = p_por
   where id = v_doc.id;

  insert into public.audit_log (
    empresa_id, usuario_email, usuario_nome, tipo_acao, entidade, entidade_id, descricao, modulo,
    dados_novos, status
  ) values (
    p_empresa_id,
    case p_por when 'agente' then 'agente-despesas' else 'agente-despesas (ponte)' end,
    'Agente de Despesas (WhatsApp)', 'anexar', 'transacao_anexo', v_anexo,
    case p_por when 'agente' then 'Nota fiscal ou recibo anexado pelo agente de Despesas'
               else 'Nota fiscal ou recibo ligado na ponte' end,
    'Financeiro',
    jsonb_build_object('documento_id', v_doc.id, 'transacao_id', p_transacao_id), 'sucesso'
  );

  return jsonb_build_object('anexo_id', v_anexo, 'ja_estava', false);
end;
$$;

revoke all on function public.agente_despesas_anexar(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.agente_despesas_anexar(uuid, uuid, uuid, text) to service_role;

-- 8. RPC agente_despesas_descartar (§5.8) --------------------------------------
-- "Não é despesa": o documento sai da lista e da varredura; o arquivo sai do
-- Storage depois (ação limpeza). Só mexe no documento e grava a auditoria.
create or replace function public.agente_despesas_descartar(
  p_empresa_id uuid, p_documento_id uuid, p_motivo text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_doc public.agente_despesas_documento;
begin
  if not public.chamador_eh_servidor() then
    raise exception 'agente_despesas:acesso' using errcode = '42501';
  end if;
  if p_motivo is null or char_length(p_motivo) not between 3 and 300 then
    raise exception 'agente_despesas:campo:p_motivo' using errcode = 'P0001';
  end if;

  select * into v_doc from public.agente_despesas_documento
   where id = p_documento_id and empresa_id = p_empresa_id
   for update;
  if not found then
    raise exception 'agente_despesas:documento_nao_encontrado' using errcode = 'P0001';
  end if;
  if v_doc.situacao = 'descartado' then
    return jsonb_build_object('documento_id', v_doc.id, 'ja_estava', true);
  end if;
  if v_doc.situacao = 'anexado' then
    raise exception 'agente_despesas:documento_ja_resolvido' using errcode = 'P0001';
  end if;

  update public.agente_despesas_documento
     set situacao = 'descartado', motivo_descarte = p_motivo, resolvido_em = now(), resolvido_por = 'ponte'
   where id = v_doc.id;

  insert into public.audit_log (
    empresa_id, usuario_email, usuario_nome, tipo_acao, entidade, entidade_id, descricao, modulo,
    dados_novos, status
  ) values (
    p_empresa_id, 'agente-despesas (ponte)', 'Agente de Despesas (WhatsApp)', 'descartar',
    'agente_despesas_documento', p_documento_id,
    'Documento recebido pelo agente de Despesas marcado como não despesa', 'Financeiro',
    jsonb_build_object('documento_id', p_documento_id), 'sucesso'
  );

  return jsonb_build_object('documento_id', p_documento_id, 'ja_estava', false);
end;
$$;

revoke all on function public.agente_despesas_descartar(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.agente_despesas_descartar(uuid, uuid, text) to service_role;

-- 9. RPC agente_despesas_candidatas_nota (§5.9, só leitura) ---------------------
-- Despesas vivas de até 90 dias com o mesmo documento do emitente, ou de até 30
-- dias com o mesmo valor (±0,10). exatas_total conta a janela inteira; a lista
-- traz até 20, as exatas primeiro. p_lote_excluido tira as do próprio lote (T27).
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
                      'mesmo_valor', c.mesmo_valor, 'tem_nota', c.tem_nota) order by c.ordem)
               from corte c where c.ordem <= 20), '[]'::jsonb))
    into v_res;
  return v_res;
end;
$$;

revoke all on function public.agente_despesas_candidatas_nota(uuid, text, numeric, date, uuid) from public, anon, authenticated;
grant execute on function public.agente_despesas_candidatas_nota(uuid, text, numeric, date, uuid) to service_role;

-- 10. RPC agente_despesas_buscar (§5.10, só leitura) ----------------------------
-- Busca da ponte por texto (descrição ou fornecedor) e/ou valor, em despesas de
-- até 180 dias. O texto é escapado (\, % e _) e nunca vai a filtro do PostgREST.
create or replace function public.agente_despesas_buscar(
  p_empresa_id uuid, p_texto text, p_valor numeric, p_hoje date
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_texto text := nullif(btrim(coalesce(p_texto, '')), '');
  v_padrao text;
  v_res jsonb;
begin
  if not public.chamador_eh_servidor() then
    raise exception 'agente_despesas:acesso' using errcode = '42501';
  end if;
  if v_texto is null and p_valor is null then
    raise exception 'agente_despesas:campo:p_texto' using errcode = 'P0001';
  end if;
  if p_hoje is null then
    raise exception 'agente_despesas:campo:p_hoje' using errcode = 'P0001';
  end if;
  if v_texto is not null then
    v_padrao := '%' || replace(replace(replace(v_texto, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'transacao_id', x.id, 'descricao', x.descricao, 'fornecedor_nome', x.fornecedor_nome,
           'projeto_nome', x.projeto_nome, 'valor', x.valor, 'status', x.status, 'data', x.data,
           'data_vencimento', x.data_vencimento, 'mesmo_documento', null, 'mesmo_valor', null,
           'tem_nota', x.tem_nota) order by x.data desc, x.created_at desc, x.id), '[]'::jsonb)
    into v_res
    from (
      select t.id, t.descricao, t.fornecedor_nome, t.projeto_nome, t.valor, t.status, t.data,
             t.data_vencimento, t.created_at, public.agente_despesas_tem_nota_ou_recibo(t) as tem_nota
        from public.transacao_financeira t
       where t.empresa_id = p_empresa_id
         and lower(btrim(coalesce(t.tipo, ''))) = 'despesa'
         and t.deleted_at is null
         and lower(btrim(coalesce(t.status, ''))) <> 'cancelado'
         and t.data >= p_hoje - 180
         and (v_padrao is null
              or coalesce(t.descricao, '') ilike v_padrao escape '\'
              or coalesce(t.fornecedor_nome, '') ilike v_padrao escape '\')
         and (p_valor is null or abs(t.valor - p_valor) <= 0.10)
       order by t.data desc, t.created_at desc, t.id
       limit 20
    ) x;
  return v_res;
end;
$$;

revoke all on function public.agente_despesas_buscar(uuid, text, numeric, date) from public, anon, authenticated;
grant execute on function public.agente_despesas_buscar(uuid, text, numeric, date) to service_role;

-- 11. RPC agente_despesas_pendencias (§5.11 e §8, só leitura) -------------------
-- As cinco listas da varredura semanal, cada uma com o total e até p_limite
-- itens; por_projeto e valor_vencido sobre o total (T31). Só despesas com data
-- ou vencimento a partir de p_corte (D16, T28).
create or replace function public.agente_despesas_pendencias(
  p_empresa_id uuid, p_hoje date, p_limite integer, p_corte date
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_res jsonb;
begin
  if not public.chamador_eh_servidor() then
    raise exception 'agente_despesas:acesso' using errcode = '42501';
  end if;
  if p_hoje is null then
    raise exception 'agente_despesas:campo:p_hoje' using errcode = 'P0001';
  end if;
  if p_limite is null or p_limite not between 1 and 2000 then
    raise exception 'agente_despesas:campo:p_limite' using errcode = 'P0001';
  end if;
  if p_corte is null then
    raise exception 'agente_despesas:campo:p_corte' using errcode = 'P0001';
  end if;

  with base as (
    select t.id, t.descricao, t.fornecedor_nome, t.projeto_id,
           coalesce(nullif(btrim(pr.nome), ''), t.projeto_nome) as projeto_nome,
           t.fornecedor_id, t.valor, t.status, lower(btrim(coalesce(t.status, ''))) as st,
           t.data, t.data_vencimento, t.data_pagamento, t.referencia_tipo,
           coalesce(t.parcelado, false) as parcelado,
           case when jsonb_typeof(public._jsonb_desembrulhar(t.parcelas)) = 'array'
                then public._jsonb_desembrulhar(t.parcelas) else '[]'::jsonb end as lista_parcelas,
           public.agente_despesas_tem_comprovante(t) as tem_comprovante,
           public.agente_despesas_tem_nota_ou_recibo(t) as tem_nota,
           l.id as lancamento_id, l.vencimento_padrao, l.created_at as lancado_em
      from public.transacao_financeira t
      left join public.projeto pr on pr.id = t.projeto_id and pr.empresa_id = t.empresa_id
      left join public.agente_despesas_lancamento l on l.transacao_id = t.id and l.empresa_id = t.empresa_id
     where t.empresa_id = p_empresa_id
       and lower(btrim(coalesce(t.tipo, ''))) = 'despesa'
       and t.deleted_at is null
       and lower(btrim(coalesce(t.status, ''))) <> 'cancelado'
       and (t.data >= p_corte or t.data_vencimento >= p_corte)
  ),
  b as (
    select x.*,
           s.simples,
           (s.simples and x.vencimento_padrao is not null
              and x.data_vencimento = x.vencimento_padrao) as venc_padrao_intocado
      from base x
      cross join lateral (
        select (not x.parcelado or jsonb_array_length(x.lista_parcelas) = 0) as simples
      ) s
  ),
  vencidas as (
    select v.*, row_number() over (order by v.vence, v.id, v.parcela_ordem) as ordem
      from (
        select b.id, b.projeto_id, b.projeto_nome, b.valor as valor_vencido, b.data_vencimento as vence,
               0::bigint as parcela_ordem,
               jsonb_build_object(
                 'transacao_id', b.id, 'descricao', b.descricao, 'fornecedor_nome', b.fornecedor_nome,
                 'projeto_id', b.projeto_id, 'projeto_nome', b.projeto_nome, 'valor', b.valor,
                 'status', b.status, 'data', b.data, 'data_vencimento', b.data_vencimento,
                 'data_pagamento', b.data_pagamento, 'parcela', null, 'faltando', '[]'::jsonb) as item
          from b
         where b.simples
           and b.st in ('em_aberto', 'pendente', 'atrasado', 'previsto', 'agendado')
           and b.data_vencimento < p_hoje
           and not b.venc_padrao_intocado
        union all
        select b.id, b.projeto_id, b.projeto_nome, coalesce(public._numero_br(p.e ->> 'valor'), 0),
               public._data_iso(p.e ->> 'data_vencimento'), p.n,
               jsonb_build_object(
                 'transacao_id', b.id, 'descricao', b.descricao, 'fornecedor_nome', b.fornecedor_nome,
                 'projeto_id', b.projeto_id, 'projeto_nome', b.projeto_nome, 'valor', b.valor,
                 'status', b.status, 'data', b.data, 'data_vencimento', b.data_vencimento,
                 'data_pagamento', b.data_pagamento,
                 'parcela', jsonb_build_object(
                   'numero', coalesce(p.e -> 'numero', to_jsonb(p.n)),
                   'valor', public._numero_br(p.e ->> 'valor'),
                   'data_vencimento', public._data_iso(p.e ->> 'data_vencimento')),
                 'faltando', '[]'::jsonb)
          from b
          cross join lateral jsonb_array_elements(b.lista_parcelas) with ordinality as p(e, n)
         where not b.simples
           and lower(btrim(coalesce(p.e ->> 'status', ''))) not in ('pago', 'realizado')
           and public._data_iso(p.e ->> 'data_vencimento') < p_hoje
      ) v
  ),
  pagas as (
    select b.id, b.projeto_id, b.projeto_nome,
           row_number() over (order by b.data_pagamento desc nulls last, b.id) as ordem,
           jsonb_build_object(
             'transacao_id', b.id, 'descricao', b.descricao, 'fornecedor_nome', b.fornecedor_nome,
             'projeto_id', b.projeto_id, 'projeto_nome', b.projeto_nome, 'valor', b.valor,
             'status', b.status, 'data', b.data, 'data_vencimento', b.data_vencimento,
             'data_pagamento', b.data_pagamento, 'parcela', null, 'faltando', '[]'::jsonb) as item
      from b
     where (b.st in ('pago', 'realizado')
            or (not b.simples and exists (
                  select 1 from jsonb_array_elements(b.lista_parcelas) e
                   where lower(btrim(coalesce(e ->> 'status', ''))) in ('pago', 'realizado'))))
       and not b.tem_comprovante
  ),
  sem_nota as (
    select b.id, b.projeto_id, b.projeto_nome,
           row_number() over (order by b.data desc, b.id) as ordem,
           jsonb_build_object(
             'transacao_id', b.id, 'descricao', b.descricao, 'fornecedor_nome', b.fornecedor_nome,
             'projeto_id', b.projeto_id, 'projeto_nome', b.projeto_nome, 'valor', b.valor,
             'status', b.status, 'data', b.data, 'data_vencimento', b.data_vencimento,
             'data_pagamento', b.data_pagamento, 'parcela', null, 'faltando', '[]'::jsonb) as item
      from b
     where not b.tem_nota
       and coalesce(b.referencia_tipo, '') <> 'medicao_obra_imposto'
  ),
  com_falta as (
    select f.id, f.projeto_id, f.projeto_nome,
           row_number() over (order by f.lancado_em desc, f.id) as ordem,
           jsonb_build_object(
             'transacao_id', f.id, 'descricao', f.descricao, 'fornecedor_nome', f.fornecedor_nome,
             'projeto_id', f.projeto_id, 'projeto_nome', f.projeto_nome, 'valor', f.valor,
             'status', f.status, 'data', f.data, 'data_vencimento', f.data_vencimento,
             'data_pagamento', f.data_pagamento, 'parcela', null, 'faltando', to_jsonb(f.faltando)) as item
      from (
        select b.*,
               array_remove(array[
                 case when b.valor = 0 then 'valor' end,
                 case when b.venc_padrao_intocado then 'vencimento' end,
                 case when b.projeto_id is null then 'projeto' end,
                 case when b.fornecedor_id is null then 'fornecedor' end,
                 case when coalesce(b.descricao, '') ilike 'A COMPLETAR%' then 'marca_a_completar' end
               ], null) as faltando
          from b
         where b.lancamento_id is not null
      ) f
     where cardinality(f.faltando) > 0
  ),
  documentos as (
    select row_number() over (order by d.created_at desc, d.id) as ordem,
           jsonb_build_object(
             'documento_id', d.id, 'tipo', d.tipo, 'emitente_nome', d.emitente_nome, 'valor', d.valor,
             'data_emissao', d.data_emissao, 'recebido_em', d.created_at,
             'candidatas', case when jsonb_typeof(d.candidatas) = 'array'
                                then jsonb_array_length(d.candidatas) else 0 end) as item
      from public.agente_despesas_documento d
     where d.empresa_id = p_empresa_id
       and d.situacao = 'aguardando'
       and (d.data_emissao >= p_corte
            or (d.created_at at time zone 'America/Sao_Paulo')::date >= p_corte)
  ),
  contagens as (
    select projeto_id, projeto_nome, 1 as vencidas, valor_vencido, 0 as pagas, 0 as sem_nota, 0 as falta
      from vencidas
    union all select projeto_id, projeto_nome, 0, 0, 1, 0, 0 from pagas
    union all select projeto_id, projeto_nome, 0, 0, 0, 1, 0 from sem_nota
    union all select projeto_id, projeto_nome, 0, 0, 0, 0, 1 from com_falta
  ),
  por_projeto as (
    select projeto_id,
           case when projeto_id is null then 'Sem projeto'
                else coalesce(max(projeto_nome), 'Sem nome') end as projeto_nome,
           sum(vencidas)::int as vencidas, coalesce(sum(valor_vencido), 0) as valor_vencido,
           sum(pagas)::int as pagas, sum(sem_nota)::int as sem_nota, sum(falta)::int as falta
      from contagens
     group by projeto_id
  )
  select jsonb_build_object(
    'vencidas', jsonb_build_object(
      'total', (select count(*) from vencidas),
      'itens', coalesce((select jsonb_agg(item order by ordem) from vencidas where ordem <= p_limite),
                        '[]'::jsonb)),
    'pagas_sem_comprovante', jsonb_build_object(
      'total', (select count(*) from pagas),
      'itens', coalesce((select jsonb_agg(item order by ordem) from pagas where ordem <= p_limite),
                        '[]'::jsonb)),
    'sem_nota_ou_recibo', jsonb_build_object(
      'total', (select count(*) from sem_nota),
      'itens', coalesce((select jsonb_agg(item order by ordem) from sem_nota where ordem <= p_limite),
                        '[]'::jsonb)),
    'agente_com_falta', jsonb_build_object(
      'total', (select count(*) from com_falta),
      'itens', coalesce((select jsonb_agg(item order by ordem) from com_falta where ordem <= p_limite),
                        '[]'::jsonb)),
    'documentos_sem_despesa', jsonb_build_object(
      'total', (select count(*) from documentos),
      'itens', coalesce((select jsonb_agg(item order by ordem) from documentos where ordem <= p_limite),
                        '[]'::jsonb)),
    'por_projeto', coalesce((
      select jsonb_agg(jsonb_build_object(
               'projeto_id', pp.projeto_id, 'projeto_nome', pp.projeto_nome, 'vencidas', pp.vencidas,
               'valor_vencido', pp.valor_vencido, 'pagas_sem_comprovante', pp.pagas,
               'sem_nota_ou_recibo', pp.sem_nota, 'agente_com_falta', pp.falta)
             order by (pp.vencidas + pp.pagas + pp.sem_nota + pp.falta) desc, pp.projeto_nome, pp.projeto_id)
        from por_projeto pp), '[]'::jsonb),
    'valor_vencido', coalesce((select sum(valor_vencido) from vencidas), 0)
  ) into v_res;
  return v_res;
end;
$$;

revoke all on function public.agente_despesas_pendencias(uuid, date, integer, date) from public, anon, authenticated;
grant execute on function public.agente_despesas_pendencias(uuid, date, integer, date) to service_role;

-- 12. Retenção (§5.12), agendada no pg_cron ------------------------------------
-- Ensaio sai em 30 dias; texto e nome do remetente do real em 90; marcas
-- pessoais do lançamento em 180 (faltando e vencimento_padrao ficam: não são
-- dado pessoal e a varredura precisa deles, T30). Não toca em despesa, anexo,
-- documento nem no Storage.
create or replace function public.agente_despesas_retencao()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n integer;
  v_total integer := 0;
begin
  if not public.chamador_eh_servidor() then
    raise exception 'agente_despesas:acesso' using errcode = '42501';
  end if;

  delete from public.agente_despesas_lote l
   where l.modo = 'ensaio'
     and l.created_at < now() - interval '30 days'
     and not exists (select 1 from public.agente_despesas_lancamento x where x.lote_id = l.id)
     and not exists (select 1 from public.agente_despesas_documento x where x.lote_id = l.id);
  get diagnostics v_n = row_count;
  v_total := v_total + v_n;

  update public.agente_despesas_lote
     set texto_original = null, remetente_nome = null, resposta = null, texto_expurgado_em = now()
   where modo = 'real'
     and created_at < now() - interval '90 days'
     and texto_expurgado_em is null;
  get diagnostics v_n = row_count;
  v_total := v_total + v_n;

  update public.agente_despesas_item i
     set leitura = null
    from public.agente_despesas_lote l
   where i.lote_id = l.id
     and l.modo = 'real'
     and l.created_at < now() - interval '90 days'
     and i.leitura is not null;

  update public.agente_despesas_lancamento
     set documento_favorecido = null, linha_digitavel = null, copia_e_cola_sha256 = null,
         chaves_pix = '{}', arquivos_sha256 = '{}', marcas_expurgadas_em = now()
   where created_at < now() - interval '180 days'
     and marcas_expurgadas_em is null;
  get diagnostics v_n = row_count;
  v_total := v_total + v_n;

  return v_total;
end;
$$;

revoke all on function public.agente_despesas_retencao() from public, anon, authenticated;
grant execute on function public.agente_despesas_retencao() to service_role;

-- 06:50 UTC (~03:50 BRT), depois das rotinas do financeiro (0037)
do $$ begin perform cron.unschedule('agente_despesas_retencao'); exception when others then null; end $$;
select cron.schedule('agente_despesas_retencao', '50 6 * * *', $$ select public.agente_despesas_retencao(); $$);

select 'ok' as res;

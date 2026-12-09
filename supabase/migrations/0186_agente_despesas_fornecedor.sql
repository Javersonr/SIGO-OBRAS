-- ============================================================================
-- 0186 — Agente de Despesas (WhatsApp): o favorecido fora do cadastro vira
-- fornecedor, ligado à despesa, na mesma transação que cria a despesa
--
-- POR QUÊ: regra do dono (26/11/2026): "fornecedor que não está no cadastro, o
-- agente CADASTRA". Até a 0185 a despesa saía só com o nome em texto
-- (fornecedor_id nulo, "faltando fornecedor") e alguém cadastrava à mão.
--
-- O QUE FAZ:
--   * agente_despesas_fornecedor_do_pedido (ajudante, só chamado pela lancar):
--     confere o fornecedor_novo (CPF/CNPJ só dígitos com DV válido, nunca o da
--     própria empresa; nome; endereço; dados bancários; observações), trava por
--     empresa + documento (pg_advisory_xact_lock) e procura entre os
--     fornecedores VIVOS da empresa pelo documento (com ou sem máscara no
--     cadastro). Achou um: só liga (nunca altera fornecedor existente). Achou
--     mais de um: não liga nem cria. Não achou: insere (empresa_id, nome_razao,
--     tipo_pessoa PF/PJ pelo tamanho, cnpj só dígitos, endereco, dados_bancarios,
--     observacoes, ativo) e registra no audit_log (com o lote e o índice).
--   * agente_despesas_lancar (create or replace, MESMA assinatura e o mesmo
--     corpo da 0185): p_despesa aceita a chave opcional fornecedor_novo (objeto
--     ou null; com fornecedor_id junto é recusa). Com ela, o ajudante roda depois
--     de todas as conferências e antes do INSERT da despesa: a despesa nasce com
--     fornecedor_id/fornecedor_nome do cadastro e o "fornecedor" sai do
--     faltando. A resposta ganha fornecedor_id, fornecedor_nome e
--     fornecedor_criado (na retomada, pelo audit_log do mesmo lote e índice).
--
-- CONCORRÊNCIA: dois lotes ao mesmo tempo com o mesmo documento esperam a
-- mesma trava; o segundo já enxerga o fornecedor do primeiro (READ COMMITTED:
-- cada comando vê o que foi gravado antes dele) e só liga.
--
-- GARANTIAS: nenhum UPDATE nem DELETE em transacao_financeira, transacao_anexo
-- ou fornecedor; o modo ensaio continua sem gravar nada (a lancar recusa o lote
-- de ensaio antes de tudo); o ajudante não é de ninguém (nem do service_role):
-- só a lancar, security definer, o chama. Compatível com a função da versão
-- anterior: sem fornecedor_novo, a lancar faz exatamente o que fazia.
--
-- Aplicar (Javerson), DEPOIS da 0185 e ANTES de publicar a função nova:
--   supabase db query --linked -f supabase/migrations/0186_agente_despesas_fornecedor.sql
-- Conferir: saída ok; select count(*) from pg_proc where proname =
--   'agente_despesas_fornecedor_do_pedido' = 1.
-- Desfazer só a 0186: tools/desfazer-agente-despesas.sql (seção da 0186).
-- Teste de banco: supabase/tests/financeiro/t0186.mjs (PGlite).
-- ============================================================================

-- 1. Ajudante: acha ou cadastra o fornecedor do pedido ----------------------
create or replace function public.agente_despesas_fornecedor_do_pedido(
  p_empresa_id uuid, p_fornecedor jsonb, p_lote_id uuid, p_indice integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_chave text;
  v_tipo text;
  v_documento text;
  v_nome text;
  v_endereco text;
  v_dados text;
  v_observacoes text;
  v_soma integer;
  v_dv integer;
  v_ids uuid[];
  v_id uuid;
begin
  if not public.chamador_eh_servidor() then
    raise exception 'agente_despesas:acesso' using errcode = '42501';
  end if;
  if p_empresa_id is null or p_fornecedor is null or jsonb_typeof(p_fornecedor) <> 'object' then
    raise exception 'agente_despesas:campo:fornecedor_novo' using errcode = 'P0001';
  end if;
  select k into v_chave from jsonb_object_keys(p_fornecedor) k
   where k <> all (array['documento', 'nome', 'endereco', 'dados_bancarios', 'observacoes'])
   limit 1;
  if v_chave is not null then
    raise exception 'agente_despesas:campo:fornecedor_novo.%', v_chave using errcode = 'P0001';
  end if;
  foreach v_chave in array array['documento', 'nome', 'endereco', 'dados_bancarios', 'observacoes'] loop
    v_tipo := jsonb_typeof(p_fornecedor -> v_chave);
    if v_tipo is not null and v_tipo not in ('string', 'null') then
      raise exception 'agente_despesas:campo:fornecedor_novo.%', v_chave using errcode = 'P0001';
    end if;
  end loop;

  -- CPF (11) ou CNPJ (14): só dígitos, não todos iguais, DV conferido
  v_documento := p_fornecedor ->> 'documento';
  if v_documento is null or v_documento !~ '^([0-9]{11}|[0-9]{14})$' or v_documento ~ '^(.)\1*$' then
    raise exception 'agente_despesas:campo:fornecedor_novo.documento' using errcode = 'P0001';
  end if;
  if char_length(v_documento) = 11 then
    for k in 1..2 loop
      v_soma := 0;
      for i in 1..(8 + k) loop
        v_soma := v_soma + substr(v_documento, i, 1)::integer * (10 + k - i);
      end loop;
      v_dv := (v_soma * 10) % 11;
      if v_dv = 10 then v_dv := 0; end if;
      if v_dv <> substr(v_documento, 9 + k, 1)::integer then
        raise exception 'agente_despesas:campo:fornecedor_novo.documento' using errcode = 'P0001';
      end if;
    end loop;
  else
    for k in 1..2 loop
      v_soma := 0;
      for i in 1..(11 + k) loop
        v_soma := v_soma + substr(v_documento, i, 1)::integer * (((11 + k - i) % 8) + 2);
      end loop;
      v_dv := case when v_soma % 11 < 2 then 0 else 11 - v_soma % 11 end;
      if v_dv <> substr(v_documento, 12 + k, 1)::integer then
        raise exception 'agente_despesas:campo:fornecedor_novo.documento' using errcode = 'P0001';
      end if;
    end loop;
  end if;
  -- a própria empresa nunca é fornecedor dela
  if exists (
    select 1 from public.empresa e
     where e.id = p_empresa_id and regexp_replace(coalesce(e.cnpj, ''), '[^0-9]', '', 'g') = v_documento
  ) then
    raise exception 'agente_despesas:campo:fornecedor_novo.documento' using errcode = 'P0001';
  end if;

  v_nome := btrim(p_fornecedor ->> 'nome');
  if v_nome is null or char_length(v_nome) not between 2 and 200 then
    raise exception 'agente_despesas:campo:fornecedor_novo.nome' using errcode = 'P0001';
  end if;
  v_endereco := nullif(btrim(p_fornecedor ->> 'endereco'), '');
  if char_length(v_endereco) > 300 then
    raise exception 'agente_despesas:campo:fornecedor_novo.endereco' using errcode = 'P0001';
  end if;
  v_dados := nullif(btrim(p_fornecedor ->> 'dados_bancarios'), '');
  if char_length(v_dados) > 500 then
    raise exception 'agente_despesas:campo:fornecedor_novo.dados_bancarios' using errcode = 'P0001';
  end if;
  v_observacoes := btrim(p_fornecedor ->> 'observacoes');
  if v_observacoes is null or char_length(v_observacoes) not between 1 and 1000 then
    raise exception 'agente_despesas:campo:fornecedor_novo.observacoes' using errcode = 'P0001';
  end if;

  -- um documento por vez nesta empresa: dois lotes juntos não criam dois fornecedores
  perform pg_advisory_xact_lock(hashtextextended('agente_despesas:fornecedor:' || p_empresa_id::text || ':' || v_documento, 0));

  -- já cadastrado (00.000.000/0000-00 ou só dígitos): só liga, nunca altera
  select array_agg(f.id order by f.created_at, f.id) into v_ids
    from public.fornecedor f
   where f.empresa_id = p_empresa_id and f.deleted_at is null
     and regexp_replace(coalesce(f.cnpj, ''), '[^0-9]', '', 'g') = v_documento;
  if coalesce(array_length(v_ids, 1), 0) = 1 then
    select coalesce(nullif(btrim(f.nome_razao), ''), nullif(btrim(f.nome_fantasia), ''), v_nome)
      into v_nome from public.fornecedor f where f.id = v_ids[1];
    return jsonb_build_object('fornecedor_id', v_ids[1], 'nome', v_nome, 'criado', false);
  end if;
  if coalesce(array_length(v_ids, 1), 0) > 1 then
    -- mais de um com o mesmo documento: ambíguo, não liga nem cria
    return jsonb_build_object('fornecedor_id', null, 'nome', null, 'criado', false);
  end if;

  insert into public.fornecedor (
    empresa_id, nome_razao, tipo_pessoa, cnpj, endereco, dados_bancarios, observacoes, ativo
  ) values (
    p_empresa_id, v_nome, case when char_length(v_documento) = 11 then 'PF' else 'PJ' end, v_documento,
    v_endereco, v_dados, v_observacoes, true
  ) returning id into v_id;

  insert into public.audit_log (
    empresa_id, usuario_email, usuario_nome, tipo_acao, entidade, entidade_id, entidade_nome, descricao, modulo,
    dados_novos, status
  ) values (
    p_empresa_id, 'agente-despesas', 'Agente de Despesas (WhatsApp)', 'criar', 'fornecedor', v_id, v_nome,
    'Fornecedor cadastrado pelo agente de Despesas (WhatsApp)', 'Financeiro',
    jsonb_build_object('lote_id', p_lote_id, 'indice', p_indice), 'sucesso'
  );

  return jsonb_build_object('fornecedor_id', v_id, 'nome', v_nome, 'criado', true);
end;
$$;

revoke all on function public.agente_despesas_fornecedor_do_pedido(uuid, jsonb, uuid, integer) from public, anon, authenticated, service_role;

-- 2. RPC agente_despesas_lancar (0185, §5.6) com o fornecedor do pedido -------
-- Igual à 0185, mais: p_despesa.fornecedor_novo (opcional) e, na resposta,
-- fornecedor_id, fornecedor_nome e fornecedor_criado.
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
  v_fornecedor_novo jsonb;
  v_achado jsonb;
  v_fornecedor_criado boolean := false;
  v_tx_existente public.transacao_financeira;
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

  -- Retomada: devolve a mesma despesa e o mesmo aviso, sem gravar nada (o fornecedor
  -- é o da despesa; "criado" só se ESTA chamada o cadastrou, pelo audit_log do ajudante)
  select * into v_existente from public.agente_despesas_lancamento
   where lote_id = p_lote_id and indice = p_indice;
  if found then
    select * into v_tx_existente from public.transacao_financeira t
     where t.id = v_existente.transacao_id;
    return jsonb_build_object(
      'transacao_id', v_existente.transacao_id,
      'criada', false,
      'chave_nfe_descartada',
        coalesce(
          case when jsonb_typeof(p_despesa) = 'object' then nullif(btrim(p_despesa ->> 'chave_nfe'), '') end
            is not null
          and nullif(btrim(v_tx_existente.chave_nfe), '') is null,
          false),
      'fornecedor_id', v_tx_existente.fornecedor_id,
      'fornecedor_nome', v_tx_existente.fornecedor_nome,
      'fornecedor_criado',
        v_tx_existente.fornecedor_id is not null and exists (
          select 1 from public.audit_log a
           where a.empresa_id = p_empresa_id and a.entidade = 'fornecedor' and a.tipo_acao = 'criar'
             and a.usuario_email = 'agente-despesas' and a.entidade_id = v_tx_existente.fornecedor_id
             and a.dados_novos ->> 'lote_id' = p_lote_id::text
             and a.dados_novos ->> 'indice' = p_indice::text)
    );
  end if;

  -- p_despesa: só as chaves da §5.6 (e o fornecedor_novo da 0186), cada uma no seu formato
  if p_despesa is null or jsonb_typeof(p_despesa) <> 'object' then
    raise exception 'agente_despesas:campo:p_despesa' using errcode = 'P0001';
  end if;
  select k into v_chave from jsonb_object_keys(p_despesa) k
   where k <> all (array['valor', 'data', 'data_vencimento', 'descricao', 'projeto_id', 'projeto_nome',
                         'fornecedor_id', 'fornecedor_nome', 'forma_pagamento', 'numero_documento',
                         'chave_nfe', 'observacoes', 'fornecedor_novo'])
   limit 1;
  if v_chave is not null then
    raise exception 'agente_despesas:campo:%', v_chave using errcode = 'P0001';
  end if;
  -- fornecedor_novo: objeto ou nulo (o conteúdo, o ajudante confere)
  v_tipo := jsonb_typeof(p_despesa -> 'fornecedor_novo');
  if v_tipo is not null and v_tipo not in ('object', 'null') then
    raise exception 'agente_despesas:campo:fornecedor_novo' using errcode = 'P0001';
  end if;
  v_fornecedor_novo := case when v_tipo = 'object' then p_despesa -> 'fornecedor_novo' end;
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
  -- fornecedor do cadastro e fornecedor a cadastrar ao mesmo tempo: defeito de quem chamou
  if v_fornecedor_id is not null and v_fornecedor_novo is not null then
    raise exception 'agente_despesas:campo:fornecedor_novo' using errcode = 'P0001';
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

  -- 0186: o favorecido fora do cadastro — o ajudante confere, acha pelo documento ou cadastra
  -- (trava por empresa + documento); qualquer recusa daqui para baixo desfaz o fornecedor junto
  if v_fornecedor_novo is not null then
    v_achado := public.agente_despesas_fornecedor_do_pedido(p_empresa_id, v_fornecedor_novo, p_lote_id, p_indice);
    if (v_achado ->> 'fornecedor_id') is not null then
      v_fornecedor_id := (v_achado ->> 'fornecedor_id')::uuid;
      v_fornecedor_nome := left(coalesce(v_achado ->> 'nome', v_fornecedor_nome), 200);
      v_fornecedor_criado := coalesce((v_achado ->> 'criado')::boolean, false);
    end if;
  end if;
  if v_fornecedor_id is not null then
    v_faltando := array_remove(v_faltando, 'fornecedor');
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

  return jsonb_build_object(
    'transacao_id', v_tx, 'criada', true, 'chave_nfe_descartada', v_descartada,
    'fornecedor_id', v_fornecedor_id, 'fornecedor_nome', v_fornecedor_nome,
    'fornecedor_criado', v_fornecedor_criado
  );
end;
$$;

revoke all on function public.agente_despesas_lancar(uuid, uuid, integer, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.agente_despesas_lancar(uuid, uuid, integer, jsonb, jsonb, jsonb) to service_role;

select 'ok' as res;

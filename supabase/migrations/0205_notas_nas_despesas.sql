-- 0205_notas_nas_despesas.sql
-- Liga a nota fiscal recebida à despesa do Financeiro:
--   * ligar: completa SÓ o que está vazio na despesa (chave, número, fornecedor) e anexa o XML,
--     quando o SIGO tem o XML;
--   * criar: nota sem despesa vira despesa em aberto;
--   * desligar: desfaz a ligação;
--   * autorizar: o Financeiro autoriza a despesa sem nota (quem, quando e por quê).
-- Não muda dados existentes nem colunas do Financeiro. Idempotente.

begin;

create table if not exists public.despesa_sem_nota_autorizacao (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  transacao_id uuid not null references public.transacao_financeira(id) on delete cascade,
  motivo text not null,
  autorizado_por uuid,
  autorizado_por_nome text,
  created_at timestamptz not null default now(),
  revogado_em timestamptz,
  revogado_por uuid
);
-- uma autorização valendo por despesa; as revogadas ficam no histórico
create unique index if not exists despesa_sem_nota_autorizacao_uq
  on public.despesa_sem_nota_autorizacao(transacao_id) where revogado_em is null;
create index if not exists despesa_sem_nota_autorizacao_empresa_idx
  on public.despesa_sem_nota_autorizacao(empresa_id);

alter table public.despesa_sem_nota_autorizacao enable row level security;
revoke all on table public.despesa_sem_nota_autorizacao from anon, authenticated;
grant select on table public.despesa_sem_nota_autorizacao to authenticated;
grant all on table public.despesa_sem_nota_autorizacao to service_role;
drop policy if exists tenant_select on public.despesa_sem_nota_autorizacao;
create policy tenant_select on public.despesa_sem_nota_autorizacao for select to authenticated
  using (empresa_id = public.current_empresa_id() or public.current_user_is_super_admin());

-- Guarda comum: empresa do chamador e permissão em Financeiro > Despesas -------------------
create or replace function public._nota_despesa_guarda(p_empresa_id uuid, p_funcao text)
returns void language plpgsql stable security definer set search_path = public as $$
begin
  perform public.exigir_empresa_do_chamador(p_empresa_id, 'nota da despesa');
  if not coalesce(public.tem_permissao('Financeiro', 'Despesas', p_funcao), false) then
    raise exception 'Você não tem permissão para isso em Financeiro > Despesas' using errcode = '42501';
  end if;
end $$;

-- XML guardado + despesa ligada = anexo na despesa (vale também para o XML que chega depois) --
create or replace function public._nota_anexar_xml()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.transacao_id is null or coalesce(new.xml_url, '') = '' or new.deleted_at is not null then
    return new;
  end if;
  if exists (select 1 from public.transacao_financeira t
              where t.id = new.transacao_id and t.empresa_id = new.empresa_id and t.deleted_at is null)
     and not exists (select 1 from public.transacao_anexo a
              where a.transacao_id = new.transacao_id and a.url = new.xml_url and a.deleted_at is null) then
    insert into public.transacao_anexo (empresa_id, transacao_id, nome, url, tipo)
    values (new.empresa_id, new.transacao_id,
            'NF-e ' || coalesce(new.numero, new.chave_nfe, '') || '.xml', new.xml_url, 'nota_fiscal');
  end if;
  return new;
end $$;
drop trigger if exists nota_anexar_xml on public.nota_fiscal_eletronica;
create trigger nota_anexar_xml
  after insert or update of xml_url, transacao_id on public.nota_fiscal_eletronica
  for each row execute function public._nota_anexar_xml();

-- Nota recebida, valendo e livre ------------------------------------------------------------
create or replace function public._nota_livre(p_empresa_id uuid, p_nota_id uuid)
returns public.nota_fiscal_eletronica
language plpgsql security definer set search_path = public as $$
declare n public.nota_fiscal_eletronica;
begin
  select * into n from public.nota_fiscal_eletronica
   where id = p_nota_id and empresa_id = p_empresa_id and deleted_at is null for update;
  if n.id is null then
    raise exception 'Nota não encontrada' using errcode = 'P0002';
  end if;
  if n.tipo not in ('NFe_recebida','NFSe_recebida') then
    raise exception 'Só nota recebida vira ou completa despesa' using errcode = '22023';
  end if;
  if n.status in ('Cancelada','Inutilizada','Substituida') then
    raise exception 'Esta nota está cancelada, inutilizada ou substituída' using errcode = '22023';
  end if;
  return n;
end $$;

create or replace function public._fornecedor_da_nota(p_empresa_id uuid, n public.nota_fiscal_eletronica)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_doc text := regexp_replace(coalesce(n.emit_cnpj, ''), '\D', '', 'g'); v_id uuid;
begin
  if length(v_doc) not in (11, 14) then return null; end if;
  -- duas notas do mesmo fornecedor novo ao mesmo tempo não criam dois cadastros
  perform pg_advisory_xact_lock(hashtextextended('fornecedor:' || p_empresa_id::text || v_doc, 0));
  select f.id into v_id from public.fornecedor f
   where f.empresa_id = p_empresa_id and f.deleted_at is null
     and regexp_replace(coalesce(f.cnpj, ''), '\D', '', 'g') = v_doc
   order by f.created_at limit 1;
  if v_id is null then
    insert into public.fornecedor (empresa_id, nome_razao, cnpj, tipo_pessoa, ativo)
    values (p_empresa_id, coalesce(nullif(btrim(n.emit_nome), ''), 'Fornecedor ' || v_doc), v_doc,
            case when length(v_doc) = 11 then 'PF' else 'PJ' end, true)
    returning id into v_id;
  end if;
  return v_id;
end $$;

create or replace function public.financeiro_ligar_nota(
  p_empresa_id uuid, p_nota_id uuid, p_transacao_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare n public.nota_fiscal_eletronica; t public.transacao_financeira; v_forn uuid;
begin
  perform public._nota_despesa_guarda(p_empresa_id, 'editar');
  n := public._nota_livre(p_empresa_id, p_nota_id);
  select * into t from public.transacao_financeira
   where id = p_transacao_id and empresa_id = p_empresa_id and deleted_at is null for update;
  if t.id is null or lower(t.tipo) <> 'despesa' then
    raise exception 'Despesa não encontrada' using errcode = 'P0002';
  end if;
  if lower(coalesce(t.status, '')) like 'cancelad%' then
    raise exception 'Esta despesa está cancelada' using errcode = '22023';
  end if;
  if n.transacao_id is not null and n.transacao_id <> t.id
     and exists (select 1 from public.transacao_financeira x where x.id = n.transacao_id and x.deleted_at is null) then
    raise exception 'Esta nota já está ligada a outra despesa' using errcode = 'P0001';
  end if;
  if n.chave_nfe is not null and exists (
       select 1 from public.transacao_financeira x
        where x.empresa_id = p_empresa_id and x.chave_nfe = n.chave_nfe
          and x.id <> t.id and x.deleted_at is null) then
    raise exception 'Esta nota já foi lançada em outra despesa' using errcode = 'P0001';
  end if;

  if t.fornecedor_id is null then v_forn := public._fornecedor_da_nota(p_empresa_id, n); end if;
  update public.transacao_financeira set
    chave_nfe = coalesce(nullif(chave_nfe, ''), n.chave_nfe),
    numero_documento = coalesce(nullif(numero_documento, ''), n.numero),
    fornecedor_id = coalesce(fornecedor_id, v_forn),
    fornecedor_nome = coalesce(nullif(fornecedor_nome, ''), n.emit_nome)
  where id = t.id;
  update public.nota_fiscal_eletronica set
    transacao_id = t.id, fornecedor_id = coalesce(fornecedor_id, t.fornecedor_id, v_forn)
  where id = n.id;
  return jsonb_build_object('transacao_id', t.id, 'nota_id', n.id,
                            'xml_anexado', coalesce(n.xml_url, '') <> '');
end $$;

create or replace function public.financeiro_criar_despesa_da_nota(
  p_empresa_id uuid, p_nota_id uuid, p_conta_id uuid, p_categoria_id uuid default null,
  p_vencimento date default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  n public.nota_fiscal_eletronica; v_forn uuid; v_tx uuid; v_conta text; v_cat text; v_data date;
begin
  perform public._nota_despesa_guarda(p_empresa_id, 'criar');
  n := public._nota_livre(p_empresa_id, p_nota_id);
  if coalesce(n.valor_total, 0) <= 0 then
    raise exception 'Nota sem valor' using errcode = '22023';
  end if;
  if exists (select 1 from public.transacao_financeira x
              where x.empresa_id = p_empresa_id and x.deleted_at is null
                and (x.id = n.transacao_id or (n.chave_nfe is not null and x.chave_nfe = n.chave_nfe))) then
    raise exception 'Esta nota já tem despesa' using errcode = 'P0001';
  end if;
  select nome into v_conta from public.conta_financeira
   where id = p_conta_id and empresa_id = p_empresa_id and deleted_at is null;
  if v_conta is null then
    raise exception 'Escolha a conta da despesa' using errcode = '22023';
  end if;
  if p_categoria_id is not null then
    select nome into v_cat from public.categoria_financeira
     where id = p_categoria_id and empresa_id = p_empresa_id and deleted_at is null;
    if v_cat is null then
      raise exception 'Categoria não encontrada' using errcode = '22023';
    end if;
  end if;
  v_data := coalesce(n.data_emissao, (now() at time zone 'America/Sao_Paulo')::date);
  v_forn := public._fornecedor_da_nota(p_empresa_id, n);
  insert into public.transacao_financeira (
    empresa_id, tipo, conta_id, conta_nome, categoria_id, categoria_nome, valor, data, data_vencimento,
    fornecedor_id, fornecedor_nome, descricao, status, chave_nfe, numero_documento, observacoes)
  values (
    p_empresa_id, 'Despesa', p_conta_id, v_conta, p_categoria_id, v_cat, n.valor_total, v_data,
    coalesce(p_vencimento, v_data), v_forn, n.emit_nome,
    'NF ' || coalesce(n.numero, 'S/N') || ' - ' || coalesce(n.emit_nome, 'Fornecedor'),
    'em_aberto', n.chave_nfe, n.numero,
    'Criada pela nota fiscal.' ||
      case when p_vencimento is null then ' Confira o vencimento: a data usada é a da emissão.' else '' end)
  returning id into v_tx;
  update public.nota_fiscal_eletronica
     set transacao_id = v_tx, fornecedor_id = coalesce(fornecedor_id, v_forn) where id = n.id;
  return jsonb_build_object('transacao_id', v_tx, 'nota_id', n.id,
                            'xml_anexado', coalesce(n.xml_url, '') <> '');
end $$;

create or replace function public.financeiro_desligar_nota(p_empresa_id uuid, p_nota_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare n public.nota_fiscal_eletronica;
begin
  perform public._nota_despesa_guarda(p_empresa_id, 'editar');
  select * into n from public.nota_fiscal_eletronica
   where id = p_nota_id and empresa_id = p_empresa_id and deleted_at is null for update;
  if n.id is null then
    raise exception 'Nota não encontrada' using errcode = 'P0002';
  end if;
  -- nota importada pelo XML pode estar ligada só pela chave
  update public.transacao_financeira set
    chave_nfe = null,
    numero_documento = case when numero_documento in (n.numero, n.chave_nfe) then null else numero_documento end
  where empresa_id = p_empresa_id and deleted_at is null and n.chave_nfe is not null and chave_nfe = n.chave_nfe;
  -- só o anexo desta nota sai; os outros ficam
  update public.transacao_anexo set deleted_at = now()
   where empresa_id = p_empresa_id and transacao_id = n.transacao_id
     and url = n.xml_url and deleted_at is null;
  update public.nota_fiscal_eletronica set transacao_id = null where id = n.id;
  return jsonb_build_object('nota_id', n.id, 'transacao_id', n.transacao_id);
end $$;

create or replace function public.financeiro_autorizar_sem_nota(
  p_empresa_id uuid, p_transacao_id uuid, p_motivo text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_nome text; v_id uuid;
begin
  perform public._nota_despesa_guarda(p_empresa_id, 'editar');
  if length(btrim(coalesce(p_motivo, ''))) < 10 then
    raise exception 'Escreva o motivo (pelo menos 10 letras)' using errcode = '22023';
  end if;
  perform 1 from public.transacao_financeira
   where id = p_transacao_id and empresa_id = p_empresa_id and deleted_at is null
     and lower(tipo) = 'despesa' for update;
  if not found then
    raise exception 'Despesa não encontrada' using errcode = 'P0002';
  end if;
  select ue.nome_completo into v_nome from public.usuario_empresa ue
   where ue.empresa_id = p_empresa_id and lower(ue.usuario_email) = public.current_user_email()
     and ue.deleted_at is null order by ue.created_at limit 1;
  update public.despesa_sem_nota_autorizacao set revogado_em = now(), revogado_por = auth.uid()
   where transacao_id = p_transacao_id and revogado_em is null;
  insert into public.despesa_sem_nota_autorizacao
    (empresa_id, transacao_id, motivo, autorizado_por, autorizado_por_nome)
  values (p_empresa_id, p_transacao_id, btrim(p_motivo), auth.uid(),
          coalesce(nullif(btrim(v_nome), ''), public.current_user_email()))
  returning id into v_id;
  return jsonb_build_object('id', v_id);
end $$;

create or replace function public.financeiro_revogar_sem_nota(p_empresa_id uuid, p_transacao_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform public._nota_despesa_guarda(p_empresa_id, 'editar');
  update public.despesa_sem_nota_autorizacao set revogado_em = now(), revogado_por = auth.uid()
   where transacao_id = p_transacao_id and empresa_id = p_empresa_id and revogado_em is null;
  if not found then
    raise exception 'Esta despesa não tem autorização' using errcode = 'P0002';
  end if;
  return jsonb_build_object('transacao_id', p_transacao_id);
end $$;

-- Quem pode chamar o quê --------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array[
    '_nota_despesa_guarda(uuid, text)', '_nota_anexar_xml()', '_nota_livre(uuid, uuid)',
    '_fornecedor_da_nota(uuid, public.nota_fiscal_eletronica)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array[
    'financeiro_ligar_nota(uuid, uuid, uuid)',
    'financeiro_criar_despesa_da_nota(uuid, uuid, uuid, uuid, date)',
    'financeiro_desligar_nota(uuid, uuid)',
    'financeiro_autorizar_sem_nota(uuid, uuid, text)',
    'financeiro_revogar_sem_nota(uuid, uuid)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
end $$;

commit;

notify pgrst, 'reload schema';

select 'ok' as res;

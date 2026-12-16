-- ============================================================================
-- 0191 — Agente de Despesas (WhatsApp): Documentos do WhatsApp no SIGO
--
-- Spec: docs/superpowers/specs/2026-11-26-agente-despesas-whatsapp-design.md (§7.15 e §9.1).
--
-- POR QUÊ: a lista da ponte para ligar à mão o documento que ficou aguardando
-- nunca foi construída. Por decisão do dono (16/12/2026), quem resolve é uma
-- pessoa no SIGO: Financeiro → aba "Documentos do WhatsApp", para quem vê a aba
-- Despesas. E no grupo de fundo fixo o boleto e o comprovante que não entraram
-- num gasto pago passam a ficar guardados como documento aguardando (antes
-- saíam do Storage no fim do lote).
--
-- O QUE MUDA:
--   1. agente_despesas_documento: tipo aceita também 'boleto' e 'comprovante';
--      resolvido_por aceita também 'usuario' (quem resolveu pela tela).
--   2. Anexo criado de documento: transacao_anexo.tipo = 'nota_fiscal',
--      'recibo', 'documento' (boleto) ou 'comprovante'; nome padrão
--      "Boleto (WhatsApp)" e "Comprovante (WhatsApp)" para os novos. A regra
--      fica num lugar só (_agente_despesas_anexar_nucleo), usado pela
--      agente_despesas_anexar (servidor) e pela RPC da tela: as duas não se
--      separam. Para nota e recibo a agente_despesas_anexar faz o mesmo que na
--      0185 (mesmas recusas, mesmo anexo, mesma auditoria).
--   3. agente_despesas_tem_nota_ou_recibo: documento do agente anexado só conta
--      se for nota fiscal ou recibo (boleto e comprovante não são nota).
--   4. RPCs da tela, só para authenticated, com a empresa sempre a do JWT
--      (nunca parâmetro) e Financeiro → Despesas (tem_permissao):
--        agente_despesas_documentos_tela()                       os aguardando, até 200
--        agente_despesas_anexar_documento(documento, despesa)    só põe o arquivo na despesa
--        agente_despesas_descartar_documento(documento, motivo)  "Não é despesa"
--      Documento de outra empresa ou de lote de ensaio = documento_nao_encontrado.
--      Na tela vale o lote: lote real (o arquivo está em agente-despesas/real/).
--      Canal revogado ou voltado para ensaio depois não prende o documento
--      real que já chegou (o agente, pela agente_despesas_anexar, continua
--      recusando com agente_despesas:modo). A auditoria leva o e-mail de quem
--      clicou; o arquivo descartado sai do Storage em 30 dias (ação limpeza).
--
-- GARANTIAS: nenhum UPDATE nem DELETE em transacao_financeira; as tabelas do
-- agente continuam só do servidor (a tela lê e grava só pelas RPCs); a
-- agente_despesas_anexar e a agente_despesas_descartar continuam só do
-- service_role (a descartar não muda); as funções auxiliares (prefixo _) não
-- são executáveis por anon, authenticated nem service_role.
--
-- Publicação: aplicar esta migração ANTES de publicar a função agente-despesas
-- que grava boleto e comprovante como documento (o CHECK antigo recusaria) e o
-- site com a aba.
--
-- Aplicar (Javerson):
--   supabase db query --linked -f supabase/migrations/0191_agente_despesas_documentos_tela.sql
-- Conferir: saída ok; e
--   select conname, pg_get_constraintdef(oid) from pg_constraint
--    where conrelid = 'public.agente_despesas_documento'::regclass
--      and conname in ('agente_despesas_documento_tipo_check', 'agente_despesas_documento_resolvido_por_check');
--     → 2 linhas, com 'boleto', 'comprovante' e 'usuario';
--   select proname, has_function_privilege('authenticated', oid, 'execute') as app,
--          has_function_privilege('anon', oid, 'execute') as anon
--     from pg_proc
--    where pronamespace = 'public'::regnamespace and proname like '%agente_despesas_%'
--      and proname ~ '(documentos_tela|anexar|descartar|nucleo|usuario_da_tela)'
--    order by 1;
--     → app = true só em agente_despesas_documentos_tela, agente_despesas_anexar_documento e
--       agente_despesas_descartar_documento; anon = false em todas.
-- Desfazer (só antes de existir documento boleto/comprovante ou resolvido por
-- 'usuario'; depois, deixar as checagens largas e só tirar as RPCs da tela):
--   publicar antes o site sem a aba e a função sem os documentos novos; então
--   1. drop function if exists public.agente_despesas_documentos_tela();
--      drop function if exists public.agente_despesas_anexar_documento(uuid, uuid);
--      drop function if exists public.agente_despesas_descartar_documento(uuid, text);
--   2. reaplicar 0185, 0186 e 0188, nesta ordem (idempotentes: voltam a
--      agente_despesas_anexar e a agente_despesas_tem_nota_ou_recibo da 0185, e
--      as redefinições da 0186 e da 0188 por cima);
--   3. drop function if exists public._agente_despesas_anexar_nucleo(uuid, uuid, uuid, text, text, text);
--      drop function if exists public._agente_despesas_usuario_da_tela();
--   4. recriar os dois CHECKs como na 0185 (tipo in ('nota_fiscal','recibo');
--      resolvido_por in ('agente','ponte')).
--   Desfazer o agente inteiro: tools/desfazer-agente-despesas.sql (tira também as funções desta).
-- Teste de banco: supabase/tests/financeiro/t0191.mjs (PGlite).
-- ============================================================================

begin;
-- o CHECK pede trava exclusiva na tabela de documentos; sem ela em 10 s, desfaz tudo
set local lock_timeout = '10s';

-- 1. Tipos de documento e quem resolveu ------------------------------------------
alter table public.agente_despesas_documento
  drop constraint if exists agente_despesas_documento_tipo_check;
alter table public.agente_despesas_documento
  add constraint agente_despesas_documento_tipo_check
  check (tipo in ('nota_fiscal', 'recibo', 'boleto', 'comprovante'));

alter table public.agente_despesas_documento
  drop constraint if exists agente_despesas_documento_resolvido_por_check;
alter table public.agente_despesas_documento
  add constraint agente_despesas_documento_resolvido_por_check
  check (resolvido_por in ('agente', 'ponte', 'usuario'));

-- 2. Anexar documento: a regra num lugar só ----------------------------------------
-- Usada pela agente_despesas_anexar (servidor: agente ou ponte) e pela
-- agente_despesas_anexar_documento (tela). Quem chama já conferiu a porta; p_por
-- diz de onde vem:
--   'agente'/'ponte': documento da empresa, com o canal do lote real e ativo
--                     (senão agente_despesas:modo), como na 0185;
--   'usuario':        documento da empresa num lote real (ensaio = não
--                     encontrado); a auditoria leva p_usuario_email.
-- Só anexa: a despesa não muda. Não é SECURITY DEFINER: roda com o dono das
-- RPCs que a chamam, e ninguém mais a executa.
create or replace function public._agente_despesas_anexar_nucleo(
  p_empresa_id uuid, p_documento_id uuid, p_transacao_id uuid, p_por text,
  p_usuario_email text default null, p_usuario_nome text default null
)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_doc public.agente_despesas_documento;
  v_anexo uuid;
  v_prefixo text := 'comprovantes/' || p_empresa_id::text || '/agente-despesas/real/';
  v_nota boolean;
begin
  if p_por is null or p_por not in ('agente', 'ponte', 'usuario') then
    raise exception 'agente_despesas:campo:p_por' using errcode = 'P0001';
  end if;
  if p_por = 'usuario' and nullif(btrim(coalesce(p_usuario_email, '')), '') is null then
    raise exception 'agente_despesas:acesso' using errcode = '42501';
  end if;

  select d.* into v_doc
    from public.agente_despesas_documento d
   where d.id = p_documento_id
     and d.empresa_id = p_empresa_id
     and (p_por <> 'usuario' or exists (
           select 1 from public.agente_despesas_lote l
            where l.id = d.lote_id and l.empresa_id = p_empresa_id and l.modo = 'real'))
   for update of d;
  if not found then
    raise exception 'agente_despesas:documento_nao_encontrado' using errcode = 'P0001';
  end if;

  if p_por <> 'usuario' and not exists (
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

  if left(v_doc.arquivo_ref, char_length(v_prefixo)) <> v_prefixo then
    raise exception 'agente_despesas:referencia:arquivo_ref' using errcode = 'P0001';
  end if;

  -- boleto vira anexo 'documento' (o mesmo do documento a pagar lançado); os outros guardam o próprio tipo
  insert into public.transacao_anexo (empresa_id, transacao_id, nome, url, tipo)
  values (
    p_empresa_id, p_transacao_id,
    coalesce(nullif(btrim(v_doc.arquivo_nome), ''),
             case v_doc.tipo
               when 'nota_fiscal' then 'Nota fiscal (WhatsApp)'
               when 'recibo' then 'Recibo (WhatsApp)'
               when 'boleto' then 'Boleto (WhatsApp)'
               else 'Comprovante (WhatsApp)'
             end),
    v_doc.arquivo_ref,
    case v_doc.tipo when 'boleto' then 'documento' else v_doc.tipo end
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

  v_nota := v_doc.tipo in ('nota_fiscal', 'recibo');
  insert into public.audit_log (
    empresa_id, usuario_email, usuario_nome, tipo_acao, entidade, entidade_id, descricao, modulo,
    dados_novos, status
  ) values (
    p_empresa_id,
    case p_por when 'agente' then 'agente-despesas'
               when 'ponte' then 'agente-despesas (ponte)'
               else p_usuario_email end,
    case p_por when 'usuario' then p_usuario_nome else 'Agente de Despesas (WhatsApp)' end,
    'anexar', 'transacao_anexo', v_anexo,
    case when v_nota then 'Nota fiscal ou recibo' else 'Boleto ou comprovante' end
      || case p_por when 'agente' then ' anexado pelo agente de Despesas'
                    when 'ponte' then ' ligado na ponte'
                    else ' do WhatsApp anexado à despesa em Documentos do WhatsApp' end,
    'Financeiro',
    jsonb_build_object('documento_id', v_doc.id, 'transacao_id', p_transacao_id), 'sucesso'
  );

  return jsonb_build_object('anexo_id', v_anexo, 'ja_estava', false);
end;
$$;

revoke all on function public._agente_despesas_anexar_nucleo(uuid, uuid, uuid, text, text, text)
  from public, anon, authenticated, service_role;

-- agente_despesas_anexar (0185, §5.7): mesma porta (só servidor, p_por 'agente' ou 'ponte'); o resto é o núcleo.
create or replace function public.agente_despesas_anexar(
  p_empresa_id uuid, p_documento_id uuid, p_transacao_id uuid, p_por text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.chamador_eh_servidor() then
    raise exception 'agente_despesas:acesso' using errcode = '42501';
  end if;
  if p_por is null or p_por not in ('agente', 'ponte') then
    raise exception 'agente_despesas:campo:p_por' using errcode = 'P0001';
  end if;
  return public._agente_despesas_anexar_nucleo(p_empresa_id, p_documento_id, p_transacao_id, p_por);
end;
$$;

revoke all on function public.agente_despesas_anexar(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.agente_despesas_anexar(uuid, uuid, uuid, text) to service_role;

-- 3. Tem nota fiscal ou recibo? (a 0185 com o tipo do documento) -------------------
-- Igual à 0185, menos o documento do agente anexado: só conta nota fiscal ou
-- recibo (boleto e comprovante anexados não tiram a despesa de "sem nota").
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
         and d.tipo in ('nota_fiscal', 'recibo')
    );
$$;

revoke all on function public.agente_despesas_tem_nota_ou_recibo(public.transacao_financeira) from public, anon, authenticated;
grant execute on function public.agente_despesas_tem_nota_ou_recibo(public.transacao_financeira) to service_role;

-- 4. RPCs da tela "Documentos do WhatsApp" ------------------------------------------

-- Quem usa a tela: usuário logado (authenticated, com e-mail), a empresa do JWT
-- e Financeiro → Despesas (Admin, dono e super admin passam pelo tem_permissao).
-- Devolve a empresa, o e-mail (minúsculas) e o nome do vínculo, para a auditoria.
create or replace function public._agente_despesas_usuario_da_tela(
  out o_empresa_id uuid, out o_email text, out o_nome text
)
language plpgsql
stable
set search_path = public
as $$
begin
  if auth.uid() is null or coalesce(auth.jwt() ->> 'role', '') <> 'authenticated' then
    raise exception 'agente_despesas:acesso' using errcode = '42501';
  end if;
  o_empresa_id := public.current_empresa_id();
  o_email := public.current_user_email();
  if o_empresa_id is null or o_email is null
     or not coalesce(public.tem_permissao('Financeiro', 'Despesas'), false) then
    raise exception 'agente_despesas:acesso' using errcode = '42501';
  end if;
  select nullif(btrim(ue.nome_completo), '') into o_nome
    from public.usuario_empresa ue
   where lower(ue.usuario_email) = o_email
     and ue.empresa_id = o_empresa_id
     and ue.ativo = true
     and ue.deleted_at is null
   order by ue.created_at asc
   limit 1;
end;
$$;

revoke all on function public._agente_despesas_usuario_da_tela() from public, anon, authenticated, service_role;

-- A lista: documentos aguardando da empresa, de lotes reais, mais recentes
-- primeiro (chegada do lote, depois a ordem no lote), no máximo 200. As
-- candidatas gravadas saem só as que ainda são despesa viva da empresa, com os
-- dados de hoje (descrição, valor, status...) e tem_nota recalculado.
create or replace function public.agente_despesas_documentos_tela()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_quem record;
  v_res jsonb;
begin
  select * into v_quem from public._agente_despesas_usuario_da_tela();

  with docs as (
    select d.id, d.empresa_id, d.lote_id, d.indice, d.tipo, d.arquivo_ref, d.arquivo_nome, d.valor,
           d.emitente_nome, d.emitente_documento, d.data_emissao, d.candidatas,
           l.primeira_mensagem_em as recebido_em, l.remetente_nome, l.config_id, l.grupo_hash
      from public.agente_despesas_documento d
      join public.agente_despesas_lote l on l.id = d.lote_id and l.empresa_id = d.empresa_id
     where d.empresa_id = v_quem.o_empresa_id
       and d.situacao = 'aguardando'
       and l.modo = 'real'
     order by l.primeira_mensagem_em desc, d.lote_id, d.indice
     limit 200
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', x.id, 'tipo', x.tipo, 'arquivo_ref', x.arquivo_ref, 'arquivo_nome', x.arquivo_nome,
           'valor', x.valor, 'emitente_nome', x.emitente_nome, 'emitente_documento', x.emitente_documento,
           'data_emissao', x.data_emissao, 'recebido_em', x.recebido_em, 'remetente_nome', x.remetente_nome,
           'conta_fundo_nome', f.nome,
           'candidatas', coalesce((
             select jsonb_agg(c.cand || jsonb_build_object(
                      'transacao_id', t.id, 'descricao', t.descricao, 'fornecedor_nome', t.fornecedor_nome,
                      'projeto_nome', t.projeto_nome, 'valor', t.valor, 'status', t.status, 'data', t.data,
                      'data_vencimento', t.data_vencimento,
                      'tem_nota', public.agente_despesas_tem_nota_ou_recibo(t))
                    order by c.ordem)
               from jsonb_array_elements(
                      case when jsonb_typeof(x.candidatas) = 'array' then x.candidatas else '[]'::jsonb end)
                    with ordinality as c(cand, ordem)
               join public.transacao_financeira t
                 on t.id = case
                             when (c.cand ->> 'transacao_id')
                                  ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                             then (c.cand ->> 'transacao_id')::uuid
                           end
                and t.empresa_id = x.empresa_id
                and lower(btrim(coalesce(t.tipo, ''))) = 'despesa'
                and t.deleted_at is null
              where jsonb_typeof(c.cand) = 'object'), '[]'::jsonb))
           order by x.recebido_em desc, x.lote_id, x.indice), '[]'::jsonb)
    into v_res
    from docs x
    left join public.agente_despesas_fundo_fixo g
      on g.config_id = x.config_id and g.grupo_hash = x.grupo_hash and g.empresa_id = x.empresa_id
    left join public.conta_financeira f on f.id = g.conta_id and f.empresa_id = x.empresa_id;

  return v_res;
end;
$$;

revoke all on function public.agente_despesas_documentos_tela() from public, anon, authenticated;
grant execute on function public.agente_despesas_documentos_tela() to authenticated;

comment on function public.agente_despesas_documentos_tela() is
  'Financeiro → Documentos do WhatsApp (0191): documentos aguardando da empresa do JWT, de lotes reais, até 200, mais recentes primeiro. Exige Financeiro → Despesas.';

-- Anexar a uma despesa: as mesmas conferências e o mesmo efeito da
-- agente_despesas_anexar (o núcleo é o mesmo), com resolvido_por = 'usuario'.
create or replace function public.agente_despesas_anexar_documento(p_documento_id uuid, p_transacao_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_quem record;
begin
  select * into v_quem from public._agente_despesas_usuario_da_tela();
  return public._agente_despesas_anexar_nucleo(
    v_quem.o_empresa_id, p_documento_id, p_transacao_id, 'usuario', v_quem.o_email, v_quem.o_nome
  );
end;
$$;

revoke all on function public.agente_despesas_anexar_documento(uuid, uuid) from public, anon, authenticated;
grant execute on function public.agente_despesas_anexar_documento(uuid, uuid) to authenticated;

comment on function public.agente_despesas_anexar_documento(uuid, uuid) is
  'Financeiro → Documentos do WhatsApp (0191): põe o arquivo do documento aguardando numa despesa viva da empresa do JWT (a despesa não muda). Idempotente na mesma despesa. Exige Financeiro → Despesas.';

-- "Não é despesa": como a agente_despesas_descartar (0185, §5.8), com o motivo
-- sem brancos nas pontas, resolvido_por = 'usuario' e o e-mail na auditoria. O
-- motivo é texto livre e não vai para a auditoria. Só mexe no documento.
-- Brancos = os que o trim() do JavaScript tira (espaço, tab, quebra de linha,
-- espaço sem quebra e os outros espaços do Unicode): a tela conta igual, e
-- motivo só de quebras de linha ou tabs não passa. O btrim(texto) sem lista
-- tira só o espaço comum.
create or replace function public.agente_despesas_descartar_documento(p_documento_id uuid, p_motivo text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_quem record;
  v_motivo text := btrim(
    p_motivo,
    E'\u0009\u000A\u000B\u000C\u000D\u0020\u00A0\u1680\u2000\u2001\u2002\u2003\u2004\u2005'
      || E'\u2006\u2007\u2008\u2009\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF'
  );
  v_doc public.agente_despesas_documento;
begin
  select * into v_quem from public._agente_despesas_usuario_da_tela();
  if v_motivo is null or char_length(v_motivo) not between 3 and 300 then
    raise exception 'agente_despesas:campo:p_motivo' using errcode = 'P0001';
  end if;

  select d.* into v_doc
    from public.agente_despesas_documento d
   where d.id = p_documento_id
     and d.empresa_id = v_quem.o_empresa_id
     and exists (
           select 1 from public.agente_despesas_lote l
            where l.id = d.lote_id and l.empresa_id = d.empresa_id and l.modo = 'real')
   for update of d;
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
     set situacao = 'descartado', motivo_descarte = v_motivo, resolvido_em = now(), resolvido_por = 'usuario'
   where id = v_doc.id;

  insert into public.audit_log (
    empresa_id, usuario_email, usuario_nome, tipo_acao, entidade, entidade_id, descricao, modulo,
    dados_novos, status
  ) values (
    v_quem.o_empresa_id, v_quem.o_email, v_quem.o_nome, 'descartar',
    'agente_despesas_documento', v_doc.id,
    'Documento do WhatsApp marcado como não despesa em Documentos do WhatsApp', 'Financeiro',
    jsonb_build_object('documento_id', v_doc.id), 'sucesso'
  );

  return jsonb_build_object('documento_id', v_doc.id, 'ja_estava', false);
end;
$$;

revoke all on function public.agente_despesas_descartar_documento(uuid, text) from public, anon, authenticated;
grant execute on function public.agente_despesas_descartar_documento(uuid, text) to authenticated;

comment on function public.agente_despesas_descartar_documento(uuid, text) is
  'Financeiro → Documentos do WhatsApp (0191): marca o documento aguardando como não despesa (motivo de 3 a 300 caracteres); o arquivo sai do Storage em 30 dias. Exige Financeiro → Despesas.';

commit;

select 'ok' as res;

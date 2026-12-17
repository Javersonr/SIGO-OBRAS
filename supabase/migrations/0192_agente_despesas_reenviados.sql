-- ============================================================================
-- 0192 — Agente de Despesas (WhatsApp): arquivo reenviado fecha a cópia velha
--
-- Spec: docs/superpowers/specs/2026-11-26-agente-despesas-whatsapp-design.md (§7.16).
--
-- POR QUÊ: quando o agente não lança um arquivo, ele fica em "Documentos do
-- WhatsApp" (aguardando) e o aviso pede para mandar de novo. Mandado de novo e
-- aproveitado, a cópia velha continuava na lista, e alguém tinha de descartar à
-- mão um arquivo que já está no SIGO.
--
-- O QUE MUDA: uma RPC nova, só do servidor, chamada pela função agente-despesas
-- no fim do lote real (melhor esforço: se falhar, o lote segue igual):
--   agente_despesas_resolver_reenviados(p_empresa_id, p_lote_id, p_shas)
--     p_empresa_id = a empresa do canal, que a camada da função injeta em toda RPC
--     do agente (como na agente_despesas_descartar): lote de outra empresa = não achado.
--     p_shas = SHA-256 dos arquivos que o lote GUARDOU (anexo de despesa lançada
--     ou anexada, ou documento gravado). Para cada um, o documento 'aguardando'
--     com o mesmo SHA-256, de um lote real MAIS VELHO do mesmo canal e do mesmo
--     grupo, vira 'descartado' (resolvido_por 'agente', motivo fixo) com uma
--     linha na auditoria: quem carrega o arquivo agora é o envio mais novo.
--   Regras:
--     * só conta SHA-256 que é de fato de um item do lote (o resto é ignorado);
--     * "mais velho" = (primeira_mensagem_em, id) estritamente menor que o do
--       lote: dois lotes que terminam juntos nunca fecham a cópia um do outro;
--     * só fecha a cópia de lote que já terminou (concluido): o lote que ainda grava, ou que
--       vai ser retomado depois de uma falha, não perde o documento que ele mesmo vai anexar;
--     * lote de ensaio não fecha nada, e documento de lote de ensaio não é fechado;
--     * outra empresa, outro canal ou outro grupo: não mexe;
--     * trava os documentos em ordem (FOR UPDATE, por id): anexar ou descartar
--       pela tela ao mesmo tempo espera; o que deixou de estar aguardando fica;
--     * idempotente: a segunda chamada não acha nada.
--   O arquivo da cópia velha sai do Storage em 30 dias, como todo descartado
--   (ação limpeza); o da cópia nova fica (cada item tem o seu objeto).
--
-- GARANTIAS: nenhum UPDATE nem DELETE em transacao_financeira nem em
-- transacao_anexo; só documento 'aguardando' muda; nenhuma tabela nem CHECK
-- muda; a RPC é só do service_role.
--
-- Publicação: aplicar esta migração ANTES de publicar a função agente-despesas
-- que chama a RPC (sem ela a função só registra a falha e segue).
--
-- Aplicar (Javerson):
--   supabase db query --linked -f supabase/migrations/0192_agente_despesas_reenviados.sql
-- Conferir: saída ok; e
--   select pg_get_function_identity_arguments(oid) as args,
--          has_function_privilege('service_role', oid, 'execute') as servidor,
--          has_function_privilege('authenticated', oid, 'execute') as app,
--          has_function_privilege('anon', oid, 'execute') as anon
--     from pg_proc
--    where pronamespace = 'public'::regnamespace and proname = 'agente_despesas_resolver_reenviados';
--     → 1 linha: args = 'p_empresa_id uuid, p_lote_id uuid, p_shas text[]', servidor = true,
--       app = false, anon = false.
--   Depois de publicada a função, os fechados por ela:
--   select d.id, d.lote_id, d.resolvido_em from public.agente_despesas_documento d
--    where d.resolvido_por = 'agente' and d.situacao = 'descartado'
--      and d.motivo_descarte = 'O mesmo arquivo foi reenviado no grupo: ficou o envio mais novo.'
--    order by d.resolvido_em desc;
-- Desfazer: publicar antes a função sem a chamada; então
--   drop function if exists public.agente_despesas_resolver_reenviados(uuid, uuid, text[]);
--   Os documentos já fechados continuam descartados. Para devolvê-los à lista
--   (só os que ainda têm o arquivo, arquivo_removido_em nulo):
--   update public.agente_despesas_documento
--      set situacao = 'aguardando', motivo_descarte = null, resolvido_em = null, resolvido_por = null
--    where resolvido_por = 'agente' and situacao = 'descartado' and arquivo_removido_em is null
--      and motivo_descarte = 'O mesmo arquivo foi reenviado no grupo: ficou o envio mais novo.';
--   Desfazer o agente inteiro: tools/desfazer-agente-despesas.sql (tira também esta função).
-- Teste de banco: supabase/tests/financeiro/t0192.mjs (PGlite).
-- ============================================================================

begin;
set local lock_timeout = '10s';

-- rascunho sem p_empresa_id (a camada nunca acharia essa assinatura), se tiver sido aplicado em algum banco
drop function if exists public.agente_despesas_resolver_reenviados(uuid, text[]);

create or replace function public.agente_despesas_resolver_reenviados(
  p_empresa_id uuid, p_lote_id uuid, p_shas text[]
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lote public.agente_despesas_lote;
  v_shas text[];
  v_doc record;
  v_ids uuid[] := '{}';
begin
  if not public.chamador_eh_servidor() then
    raise exception 'agente_despesas:acesso' using errcode = '42501';
  end if;
  if p_shas is null or cardinality(p_shas) = 0 then
    return jsonb_build_object('resolvidos', 0, 'documentos', '[]'::jsonb);
  end if;
  if cardinality(p_shas) > 200
     or exists (select 1 from unnest(p_shas) s where s is null or s !~ '^[0-9a-f]{64}$') then
    raise exception 'agente_despesas:campo:p_shas' using errcode = 'P0001';
  end if;

  select l.* into v_lote from public.agente_despesas_lote l
   where l.id = p_lote_id and l.empresa_id = p_empresa_id;
  if not found then
    raise exception 'agente_despesas:lote_nao_encontrado' using errcode = 'P0001';
  end if;
  if v_lote.modo <> 'real' then
    return jsonb_build_object('resolvidos', 0, 'documentos', '[]'::jsonb);
  end if;

  -- só vale o SHA-256 de um arquivo deste lote
  select coalesce(array_agg(distinct i.arquivo_sha256), '{}') into v_shas
    from public.agente_despesas_item i
   where i.lote_id = v_lote.id
     and i.empresa_id = v_lote.empresa_id
     and i.arquivo_sha256 = any(p_shas);
  if cardinality(v_shas) = 0 then
    return jsonb_build_object('resolvidos', 0, 'documentos', '[]'::jsonb);
  end if;

  -- cópias aguardando de lotes reais já concluídos, estritamente mais velhos, do mesmo canal e grupo,
  -- travadas por id (a tela que anexa ou descarta ao mesmo tempo espera; a que mudou sai)
  for v_doc in
    select d.id
      from public.agente_despesas_documento d
      join public.agente_despesas_lote l on l.id = d.lote_id
     where d.empresa_id = v_lote.empresa_id
       and d.situacao = 'aguardando'
       and d.arquivo_sha256 = any(v_shas)
       and d.lote_id <> v_lote.id
       and l.empresa_id = v_lote.empresa_id
       and l.modo = 'real'
       and l.situacao = 'concluido'
       and l.config_id = v_lote.config_id
       and l.grupo_hash = v_lote.grupo_hash
       and (l.primeira_mensagem_em, l.id) < (v_lote.primeira_mensagem_em, v_lote.id)
     order by d.id
     for update of d
  loop
    update public.agente_despesas_documento
       set situacao = 'descartado',
           motivo_descarte = 'O mesmo arquivo foi reenviado no grupo: ficou o envio mais novo.',
           resolvido_em = now(),
           resolvido_por = 'agente'
     where id = v_doc.id and situacao = 'aguardando';
    if found then
      insert into public.audit_log (
        empresa_id, usuario_email, usuario_nome, tipo_acao, entidade, entidade_id, descricao, modulo,
        dados_novos, status
      ) values (
        v_lote.empresa_id, 'agente-despesas', 'Agente de Despesas (WhatsApp)', 'descartar',
        'agente_despesas_documento', v_doc.id,
        'Documento do WhatsApp fechado sozinho: o mesmo arquivo foi reenviado no grupo', 'Financeiro',
        jsonb_build_object('documento_id', v_doc.id, 'lote_novo', v_lote.id), 'sucesso'
      );
      v_ids := v_ids || v_doc.id;
    end if;
  end loop;

  return jsonb_build_object('resolvidos', cardinality(v_ids), 'documentos', to_jsonb(v_ids));
end;
$$;

revoke all on function public.agente_despesas_resolver_reenviados(uuid, uuid, text[]) from public, anon, authenticated;
grant execute on function public.agente_despesas_resolver_reenviados(uuid, uuid, text[]) to service_role;

comment on function public.agente_despesas_resolver_reenviados(uuid, uuid, text[]) is
  'Agente de Despesas (0192): fecha (descartado, resolvido_por agente) o documento aguardando de lote real concluído mais velho do mesmo canal e grupo cujo arquivo (SHA-256) o lote p_lote_id guardou. Só servidor; idempotente.';

commit;

select 'ok' as res;

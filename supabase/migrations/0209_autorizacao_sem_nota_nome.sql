-- ============================================================================
-- 0209: a autorização de despesa sem nota fica com o nome de quem autorizou.
-- ============================================================================
-- A 0205 pegava o nome do cadastro mais antigo do e-mail na empresa, mesmo removido. Quando o e-mail de quem saiu passa
-- para outra pessoa (gerenciar-usuario), a autorização da nova sairia com o nome da antiga. Agora, o do cadastro ativo.
-- Só a função muda: é a da 0205 com o filtro a mais. As autorizações já gravadas ficam como estão. Rodar de novo não
-- muda nada. Desfazer: a função como está na 0205.
-- ============================================================================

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
     and ue.ativo and ue.deleted_at is null order by ue.created_at limit 1;
  update public.despesa_sem_nota_autorizacao set revogado_em = now(), revogado_por = auth.uid()
   where transacao_id = p_transacao_id and revogado_em is null;
  insert into public.despesa_sem_nota_autorizacao
    (empresa_id, transacao_id, motivo, autorizado_por, autorizado_por_nome)
  values (p_empresa_id, p_transacao_id, btrim(p_motivo), auth.uid(),
          coalesce(nullif(btrim(v_nome), ''), public.current_user_email()))
  returning id into v_id;
  return jsonb_build_object('id', v_id);
end $$;

select 'ok' as res;

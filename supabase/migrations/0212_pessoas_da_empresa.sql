-- ============================================================================
-- 0212: a lista de pessoas da empresa, para quem não é super admin.
-- ============================================================================
-- Desde a 0115 a tabela usuario_empresa só devolve a cada um o próprio cadastro, porque ela guarda CPF, endereço e
-- telefone. As telas que escolhem ou mostram colegas (responsável da oportunidade, da obra e da tarefa, participantes do
-- chat, responsável do fundo fixo e do exame, filtro por pessoa) seguiram lendo a tabela e passaram a mostrar só a
-- própria pessoa.
--
-- pessoas_da_empresa devolve o que essas telas usam, e só isso: o id do vínculo (é por ele que elas guardam o
-- responsável), o e-mail, o nome e o perfil. Documento, telefone, endereço e permissões não saem. A empresa tem de ser a
-- do token; o super admin pede qualquer uma, como já faz na tabela. Entram os cadastros ativos, menos os de perfil
-- "Cliente", que não têm acesso interno (o mesmo critério da 0182).
--
-- Não muda tabela, regra nem dado. Rodar de novo não muda nada.
-- Desfazer: drop function public.pessoas_da_empresa(uuid);  (o site volta a mostrar só a própria pessoa)
-- ============================================================================

create or replace function public.pessoas_da_empresa(p_empresa_id uuid)
returns table (id uuid, usuario_email text, nome_completo text, perfil text)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  perform public.exigir_empresa_do_chamador(p_empresa_id, 'pessoas');
  return query
    select ue.id, ue.usuario_email, nullif(btrim(ue.nome_completo), ''), ue.perfil
      from public.usuario_empresa ue
     where ue.empresa_id = p_empresa_id
       and ue.ativo is true
       and ue.deleted_at is null
       and ue.perfil <> 'Cliente'
     order by lower(coalesce(nullif(btrim(ue.nome_completo), ''), ue.usuario_email)), ue.id;
end;
$$;

comment on function public.pessoas_da_empresa(uuid) is
  'Pessoas ativas da empresa do token (super admin: qualquer uma): id do vínculo, e-mail, nome e perfil. Sem documento, telefone, endereço nem permissões.';

revoke all on function public.pessoas_da_empresa(uuid) from public, anon, authenticated;
grant execute on function public.pessoas_da_empresa(uuid) to authenticated, service_role;

notify pgrst, 'reload schema';

select 'ok' as res;

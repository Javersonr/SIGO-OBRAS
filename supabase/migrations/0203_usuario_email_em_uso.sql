-- ============================================================================
-- 0203: um e-mail é de uma pessoa só (trava no banco).
-- ============================================================================
-- 1. A 0023 tirou as regras de unicidade para importar os dados antigos e elas não voltaram: a tela cadastrou duas
--    pessoas com o mesmo e-mail na mesma empresa (28/12). Como a conta e a senha são do e-mail, as duas ficaram com um
--    login só. A função gerenciar-usuario já recusa; a trava cobre dois cadastros no mesmo instante e gravação direta na
--    tabela. Vale para o que está em uso: conta não apagada e cadastro ativo. Quem foi removido continua no histórico, e
--    o e-mail pode ser cadastrado de novo.
-- 2. O próprio usuário lê e altera os cadastros do e-mail dele (0115), também os removidos. Quando o e-mail passa para
--    outra pessoa, o cadastro de quem saiu (CPF, endereço, telefone) ficava ao alcance dela pela API. Agora, só os ativos.
-- 3. O checklist dos caminhões gravava "quem fez" com o nome do cadastro mais antigo do e-mail, mesmo removido. Agora, o
--    do ativo.
-- Não altera dados. Conferido em produção em 28/12: não há repetição que impeça criar os índices, e o site só lê os
-- cadastros ativos de quem está logado.
-- ORDEM: depois de publicar a gerenciar-usuario e o site. Rodar de novo não muda nada.
-- Desfazer: drop index public.usuario_custom_email_em_uso; drop index public.usuario_empresa_email_em_uso; as duas regras
-- como estão na 0115 e a _cam_quem como está na 0196.
-- ============================================================================

create unique index if not exists usuario_custom_email_em_uso
  on public.usuario_custom (lower(btrim(email)))
  where deleted_at is null;

create unique index if not exists usuario_empresa_email_em_uso
  on public.usuario_empresa (empresa_id, lower(btrim(usuario_email)))
  where ativo and deleted_at is null;

alter policy usuario_empresa_self_select on public.usuario_empresa
  using (lower(usuario_email) = public.current_user_email() and ativo and deleted_at is null);

alter policy usuario_empresa_self_update on public.usuario_empresa
  using (
    lower(usuario_email) = public.current_user_email()
    and empresa_id = public.current_empresa_id()
    and ativo
    and deleted_at is null
  )
  with check (
    lower(usuario_email) = public.current_user_email()
    and empresa_id = public.current_empresa_id()
    and ativo
    and deleted_at is null
  );

create or replace function public._cam_quem(p_empresa_id uuid, out email text, out nome text)
language sql stable security definer set search_path = public as $$
  select coalesce(public.current_user_email(), 'servidor'),
         coalesce((select nullif(btrim(ue.nome_completo), '') from public.usuario_empresa ue
                    where ue.empresa_id = p_empresa_id and lower(ue.usuario_email) = public.current_user_email()
                      and ue.ativo and ue.deleted_at is null order by ue.created_at limit 1),
                  public.current_user_email(), 'servidor');
$$;

select 'ok' as res;

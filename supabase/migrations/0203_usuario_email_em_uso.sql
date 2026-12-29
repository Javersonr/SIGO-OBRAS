-- ============================================================================
-- 0203: um e-mail é de uma pessoa só (trava no banco), e o próprio usuário alcança só o cadastro em uso.
-- ============================================================================
-- 1. A 0023 tirou as regras de unicidade para importar os dados antigos e elas não voltaram: a tela cadastrou duas
--    pessoas com o mesmo e-mail na mesma empresa (28/12). Como a conta e a senha são do e-mail, as duas ficaram com um
--    login só. A função gerenciar-usuario já recusa; a trava cobre dois cadastros no mesmo instante e gravação direta na
--    tabela. Vale para o que está em uso: conta não apagada e cadastro ativo. Quem foi removido continua no histórico, e
--    o e-mail pode ser cadastrado de novo.
-- 2. O próprio usuário lê e altera os cadastros do e-mail dele (0115), também os removidos. Quando o e-mail passa para
--    outra pessoa, o cadastro de quem saiu (CPF, endereço, telefone) ficava ao alcance dela pela API. Agora, só os ativos.
-- 3. O próprio usuário não troca mais o `id` do cadastro dele, que o projeto e a oportunidade guardam como responsável. E
--    só se altera um cadastro com a sessão aberta, também o super admin: o token vale até 1 hora depois de ela cair, e com
--    ele ainda dava para trocar o telefone que recebe o código da senha nova.
-- 4. O checklist dos caminhões gravava "quem fez" com o nome do cadastro mais antigo do e-mail, mesmo removido. Agora, o
--    do ativo.
-- Não altera dados. Conferido em produção em 28/12: não há repetição que impeça criar os índices.
-- ORDEM: ANTES de publicar a gerenciar-usuario e o site: é por eles que um e-mail passa de uma pessoa para outra, e sem o
-- item 2 a nova leria o CPF e o endereço da antiga. Com o site antigo no ar, só muda Meu Perfil: abre o cadastro ativo
-- (abria o primeiro do e-mail, às vezes o removido), e salvar com a sessão já encerrada leva ao login. Rodar de novo não
-- muda nada.
-- Desfazer: drop index public.usuario_custom_email_em_uso; drop index public.usuario_empresa_email_em_uso; as duas regras e
-- a usuario_empresa_protege_vinculo como estão na 0115 e a _cam_quem como está na 0196.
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

create or replace function public.usuario_empresa_protege_vinculo()
returns trigger
language plpgsql
security definer -- chamador_eh_servidor() não é executável por authenticated (0110)
set search_path = public
as $$
begin
  if public.chamador_eh_servidor() then
    return new;
  end if;

  if auth.jwt() ? 'session_id' and not exists (
       select 1 from auth.sessions s where s.id = (auth.jwt() ->> 'session_id')::uuid
     ) then
    -- o sinal da guarda da 0182: o site encerra a sessão dele e leva a pessoa ao login, com o aviso
    raise sqlstate 'PT403' using
      message = 'SIGO_ACESSO_DESATIVADO',
      detail = 'SESSAO_ENCERRADA',
      hint = 'Seu acesso foi desativado ou alterado. Entre novamente.';
  end if;

  if not public.current_user_is_super_admin()
     and (new.id, new.usuario_email, new.empresa_id, new.grupo_id, new.perfil, new.permissoes,
          new.is_owner, new.ativo, new.deleted_at, new.projeto_id, new.projeto_nome,
          new.senha_hash, new.usuario_id)
         is distinct from
         (old.id, old.usuario_email, old.empresa_id, old.grupo_id, old.perfil, old.permissoes,
          old.is_owner, old.ativo, old.deleted_at, old.projeto_id, old.projeto_nome,
          old.senha_hash, old.usuario_id) then
    raise exception 'Acesso negado: perfil, permissões e vínculo só pelo administrador'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

revoke all on function public.usuario_empresa_protege_vinculo() from public, anon, authenticated;

create or replace function public._cam_quem(p_empresa_id uuid, out email text, out nome text)
language sql stable security definer set search_path = public as $$
  select coalesce(public.current_user_email(), 'servidor'),
         coalesce((select nullif(btrim(ue.nome_completo), '') from public.usuario_empresa ue
                    where ue.empresa_id = p_empresa_id and lower(ue.usuario_email) = public.current_user_email()
                      and ue.ativo and ue.deleted_at is null order by ue.created_at limit 1),
                  public.current_user_email(), 'servidor');
$$;

select 'ok' as res;

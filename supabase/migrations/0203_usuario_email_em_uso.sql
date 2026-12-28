-- ============================================================================
-- 0203: um e-mail é de uma pessoa só (trava no banco).
-- ============================================================================
-- A 0023 tirou as regras de unicidade para importar os dados antigos e elas não voltaram: a tela cadastrou duas pessoas
-- com o mesmo e-mail na mesma empresa (28/12). Como a conta e a senha são do e-mail, as duas ficaram com um login só.
-- A função gerenciar-usuario já recusa; a trava cobre dois cadastros no mesmo instante e gravação direta na tabela.
-- Vale para o que está em uso: conta não apagada e cadastro ativo. Quem foi removido continua no histórico, e o e-mail
-- pode ser cadastrado de novo.
-- Não altera dados. Conferido em produção em 28/12: não há repetição que impeça criar os índices.
-- ORDEM: depois de publicar a gerenciar-usuario e o site. Rodar de novo não muda nada.
-- Desfazer: drop index public.usuario_custom_email_em_uso; drop index public.usuario_empresa_email_em_uso;
-- ============================================================================

create unique index if not exists usuario_custom_email_em_uso
  on public.usuario_custom (lower(btrim(email)))
  where deleted_at is null;

create unique index if not exists usuario_empresa_email_em_uso
  on public.usuario_empresa (empresa_id, lower(btrim(usuario_email)))
  where ativo and deleted_at is null;

select 'ok' as res;

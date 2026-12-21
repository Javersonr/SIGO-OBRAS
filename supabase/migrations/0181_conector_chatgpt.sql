-- ============================================================================
-- 0181 — Conector: o ChatGPT passa a ser um aplicativo aceito
--
-- O servidor de autorização do conector (mcp-oauth) só registrava clientes do
-- Claude (claude.ai / claude.com) e programas no próprio computador (loopback).
-- Agora aceita também os retornos oficiais do ChatGPT, conferidos em
-- supabase/functions/_shared/conector/redirect.ts:
--   https://chatgpt.com/connector_platform_oauth_redirect
--   https://chatgpt.com/connector/oauth/{callback_id}
--
-- Aqui só se amplia a regra de conector_cliente.tipo para 'chatgpt'. Nada que
-- existe muda: os clientes 'claude' e 'loopback' continuam como estão.
--
-- A regra criada na 0121 é inline (nome automático conector_cliente_tipo_check);
-- o bloco abaixo apaga qualquer CHECK da tabela sobre a coluna tipo, para não
-- depender do nome.
--
-- Como aplicar (quem aplica é o Javerson, depois do OK):
--   supabase db query --linked -f supabase/migrations/0181_conector_chatgpt.sql
-- Depois: supabase db query --linked -f tools/smoke-conector-chatgpt.sql
-- Volta atrás (só se nenhum cliente 'chatgpt' existir):
--   alter table public.conector_cliente drop constraint conector_cliente_tipo_check;
--   alter table public.conector_cliente add constraint conector_cliente_tipo_check
--     check (tipo in ('claude', 'loopback'));
-- ============================================================================

begin;

do $$
declare
  v_nome text;
begin
  for v_nome in
    select c.conname
      from pg_constraint c
     where c.conrelid = 'public.conector_cliente'::regclass
       and c.contype = 'c'
       and pg_get_constraintdef(c.oid) ilike '%tipo%'
  loop
    execute format('alter table public.conector_cliente drop constraint %I', v_nome);
  end loop;
end $$;

alter table public.conector_cliente
  add constraint conector_cliente_tipo_check
  check (tipo in ('claude', 'chatgpt', 'loopback'));

commit;

select 'ok' as res;

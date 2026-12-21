-- ============================================================================
-- smoke-conector-chatgpt.sql — valida a 0181 (ChatGPT aceito no conector)
--
-- Roda TUDO dentro de uma transação que termina em ROLLBACK e confere:
--   1. conector_cliente aceita tipo 'chatgpt' (e continua aceitando 'claude' e
--      'loopback');
--   2. um tipo desconhecido continua recusado (23514, check_violation);
--   3. sobra uma única regra CHECK sobre a coluna tipo.
-- Nada é persistido.
--
-- Como rodar (com a 0181 já aplicada; quem roda é o Javerson):
--   supabase db query --linked -f tools/smoke-conector-chatgpt.sql
-- Deve terminar imprimindo "SMOKE TEST OK".
-- ============================================================================

begin;

do $$
declare
  v_n int;
begin
  begin
    insert into public.conector_cliente (client_id, nome, redirect_uris, tipo)
    values ('sigo_c_smoke_gpt_' || gen_random_uuid(), 'ChatGPT',
            array['https://chatgpt.com/connector_platform_oauth_redirect'], 'chatgpt');
  exception when check_violation then
    raise exception 'FALHOU: a 0181 não foi aplicada (tipo chatgpt recusado)';
  end;

  insert into public.conector_cliente (client_id, nome, redirect_uris, tipo)
  values
    ('sigo_c_smoke_cla_' || gen_random_uuid(), 'Claude',
     array['https://claude.ai/api/mcp/auth_callback'], 'claude'),
    ('sigo_c_smoke_loc_' || gen_random_uuid(), 'Local',
     array['http://localhost/callback'], 'loopback');

  begin
    insert into public.conector_cliente (client_id, nome, redirect_uris, tipo)
    values ('sigo_c_smoke_x_' || gen_random_uuid(), 'X', array['https://evil.example/cb'], 'outro');
    raise exception 'FALHOU: tipo desconhecido foi aceito';
  exception when check_violation then
    null; -- esperado
  end;

  select count(*) into v_n
    from pg_constraint c
   where c.conrelid = 'public.conector_cliente'::regclass
     and c.contype = 'c'
     and pg_get_constraintdef(c.oid) ilike '%tipo%';
  if v_n <> 1 then
    raise exception 'FALHOU: esperava 1 regra CHECK sobre tipo e há %', v_n;
  end if;

  raise notice 'SMOKE TEST OK';
end $$;

select 'SMOKE TEST OK' as resultado;

rollback;

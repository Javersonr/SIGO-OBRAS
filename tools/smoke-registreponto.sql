-- ============================================================================
-- smoke-registreponto.sql — confere a integração do RH com o Registre Ponto (migração 0180).
--
-- Roda TUDO dentro de uma transação que termina em ROLLBACK: numa empresa real que ainda não tem a
-- integração configurada, liga com uma chave de mentira, lê a chave de volta pelo Vault, registra um
-- vínculo com problema, confere o que a tela mostraria e desliga. Nada é persistido e nada é enviado
-- (o acionamento do pg_net não é chamado aqui).
--
-- Como rodar (precisa da 0180 aplicada):
--   supabase db query --linked -f tools/smoke-registreponto.sql
--
-- Executa como postgres (servidor): exigir_empresa_do_chamador e tem_permissao deixam passar. A
-- recusa para usuário sem permissão é conferida pelas consultas no fim da própria migração.
-- Esperado no fim: NOTICE "SMOKE REGISTREPONTO OK".
-- ============================================================================

begin;

do $$
declare
  v_empresa uuid;
  v_func uuid;
  v_chave constant text := 'rps_' || repeat('ab12', 12);
  v_estado jsonb;
begin
  select e.id into v_empresa
    from public.empresa e
   where e.deleted_at is null
     and not exists (select 1 from public.integracao_registreponto i where i.empresa_id = e.id)
   order by e.created_at
   limit 1;
  if v_empresa is null then
    raise exception 'smoke: não há empresa sem a integração configurada para testar';
  end if;

  -- 1. começa desligada
  v_estado := public.integracao_registreponto_estado(v_empresa);
  if (v_estado ->> 'ativo')::boolean then
    raise exception 'smoke: a empresa já aparece com a integração ligada';
  end if;

  -- 2. chave fora do formato é recusada
  begin
    perform public.integracao_registreponto_configurar(v_empresa, 'rp_chave_de_outro_tipo');
    raise exception 'smoke: chave fora do formato foi aceita';
  exception
    when sqlstate '22023' then null;
  end;

  -- 3. liga (com espaço e quebra de linha em volta, como numa colagem) e lê a chave pelo Vault
  v_estado := public.integracao_registreponto_configurar(v_empresa, '  ' || v_chave || E'\n');
  if not (v_estado ->> 'ativo')::boolean or v_estado ->> 'chave_final' is distinct from right(v_chave, 4) then
    raise exception 'smoke: a integração não ligou como esperado: %', v_estado;
  end if;
  if public.integracao_registreponto_chave(v_empresa) is distinct from v_chave then
    raise exception 'smoke: a chave lida do Vault não é a que foi gravada';
  end if;

  -- 4. um vínculo com problema aparece para a tela, com o nome do funcionário
  select f.id into v_func from public.funcionario f where f.empresa_id = v_empresa limit 1;
  if v_func is not null then
    insert into public.integracao_registreponto_funcionario
      (funcionario_id, empresa_id, resumo, resultado, mensagem)
    values (v_func, v_empresa, 'smoke', 'erro', 'mensagem de teste do smoke');
    v_estado := public.integracao_registreponto_estado(v_empresa);
    if jsonb_array_length(v_estado -> 'problemas') <> 1
       or v_estado -> 'problemas' -> 0 ->> 'mensagem' <> 'mensagem de teste do smoke' then
      raise exception 'smoke: o problema do vínculo não apareceu no estado: %', v_estado -> 'problemas';
    end if;

    -- trocar a chave zera o resumo: todo mundo é reenviado na próxima rodada
    perform public.integracao_registreponto_configurar(v_empresa, v_chave);
    if exists (
      select 1 from public.integracao_registreponto_funcionario
       where empresa_id = v_empresa and resumo <> ''
    ) then
      raise exception 'smoke: trocar a chave não marcou os vínculos para reenvio';
    end if;
  else
    raise notice 'smoke: a empresa de teste não tem funcionário; a parte do vínculo foi pulada';
  end if;

  -- 5. desliga: a chave some do Vault e o servidor não a lê mais
  v_estado := public.integracao_registreponto_desligar(v_empresa);
  if (v_estado ->> 'ativo')::boolean or public.integracao_registreponto_chave(v_empresa) is not null then
    raise exception 'smoke: a integração não desligou como esperado: %', v_estado;
  end if;

  raise notice 'SMOKE REGISTREPONTO OK';
end $$;

rollback;

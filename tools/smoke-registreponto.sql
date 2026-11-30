-- ============================================================================
-- smoke-registreponto.sql — confere a integração do RH com o Registre Ponto (migração 0180).
--
-- Roda TUDO dentro de uma transação que termina em ROLLBACK: numa empresa real que ainda não tem a
-- integração configurada, liga com uma chave de mentira, lê a chave de volta pelo Vault, registra
-- vínculos de teste, confere o que a tela mostraria e desliga. Depois repete as partes da tela como
-- usuário comum (papel authenticated, com JWT sintético): de outra empresa, só com RH → visualizar e com
-- RH → editar. Nada é persistido e nada é enviado (o acionamento do pg_net não é chamado aqui).
--
-- Como rodar (precisa da 0180 aplicada):
--   supabase db query --linked -f tools/smoke-registreponto.sql
-- Esperado: uma linha "SMOKE TEST OK: integração Registre Ponto (0180)". Se a empresa escolhida não tiver
-- funcionário, a linha diz "OK PARCIAL" e qual parte ficou sem conferir.
-- ============================================================================

begin;

create or replace function public.smoke_rp_claims(p_quem text, p_empresa uuid)
returns text
language sql
as $f$
  select jsonb_build_object(
    'role', 'authenticated',
    'sub', md5('smoke-rp-' || p_quem)::uuid,
    'email', 'smoke.rp.' || p_quem || '@exemplo.test',
    'app_metadata', jsonb_build_object('empresa_id', p_empresa)
  )::text;
$f$;

do $$
declare
  v_empresa uuid;
  v_func uuid;
  v_desligado uuid;
  v_chave constant text := 'rps_' || repeat('ab12', 12);
  v_estado jsonb;
  v_parcial text := '';
begin
  -- empresa de teste: sem a integração, de preferência com funcionário ativo e com um desligado
  select e.id into v_empresa
    from public.empresa e
   where e.deleted_at is null
     and not exists (select 1 from public.integracao_registreponto i where i.empresa_id = e.id)
   order by (exists (select 1 from public.funcionario f
                      where f.empresa_id = e.id and f.deleted_at is null and coalesce(f.ativo, true))
             and exists (select 1 from public.funcionario f
                          where f.empresa_id = e.id and (f.deleted_at is not null or f.ativo = false))) desc,
            exists (select 1 from public.funcionario f
                     where f.empresa_id = e.id and f.deleted_at is null and coalesce(f.ativo, true)) desc,
            e.created_at
   limit 1;
  if v_empresa is null then
    raise exception 'FALHOU: não há empresa sem a integração configurada para testar';
  end if;
  select f.id into v_func from public.funcionario f
   where f.empresa_id = v_empresa and f.deleted_at is null and coalesce(f.ativo, true) limit 1;
  select f.id into v_desligado from public.funcionario f
   where f.empresa_id = v_empresa and (f.deleted_at is not null or f.ativo = false) limit 1;

  -- 1. começa desligada
  v_estado := public.integracao_registreponto_estado(v_empresa);
  if (v_estado ->> 'ativo')::boolean then
    raise exception 'FALHOU: a empresa já aparece com a integração ligada';
  end if;

  -- 2. chave fora do formato é recusada
  begin
    perform public.integracao_registreponto_configurar(v_empresa, 'rp_chave_de_outro_tipo');
    raise exception 'FALHOU: chave fora do formato foi aceita';
  exception
    when sqlstate '22023' then null;
  end;

  -- 3. liga (com espaço e quebra de linha em volta, como numa colagem) e lê a chave pelo Vault
  v_estado := public.integracao_registreponto_configurar(v_empresa, '  ' || v_chave || E'\n');
  if not (v_estado ->> 'ativo')::boolean or v_estado ->> 'chave_final' is distinct from right(v_chave, 4) then
    raise exception 'FALHOU: a integração não ligou como esperado: %', v_estado;
  end if;
  if public.integracao_registreponto_chave(v_empresa) is distinct from v_chave then
    raise exception 'FALHOU: a chave lida do Vault não é a que foi gravada';
  end if;

  -- 4. o que a tela mostra como "precisa de atenção"
  if v_func is not null then
    insert into public.integracao_registreponto_funcionario
      (funcionario_id, empresa_id, resumo, resultado, mensagem)
    values (v_func, v_empresa, 'smoke', 'erro', 'mensagem de teste do smoke');
    v_estado := public.integracao_registreponto_estado(v_empresa);
    if jsonb_array_length(v_estado -> 'problemas') <> 1
       or v_estado -> 'problemas' -> 0 ->> 'mensagem' <> 'mensagem de teste do smoke' then
      raise exception 'FALHOU: o problema do vínculo não apareceu no estado: %', v_estado -> 'problemas';
    end if;

    -- trocar a chave zera o resumo: todo mundo é reenviado na próxima rodada
    perform public.integracao_registreponto_configurar(v_empresa, v_chave);
    if exists (
      select 1 from public.integracao_registreponto_funcionario
       where empresa_id = v_empresa and resumo <> ''
    ) then
      raise exception 'FALHOU: trocar a chave não marcou os vínculos para reenvio';
    end if;
  else
    v_parcial := v_parcial || ' empresa sem funcionário ativo: vínculo e troca de chave não conferidos;';
  end if;

  -- aviso de desligado ou apagado que nunca foi ao ponto não aparece (não há o que o RH corrigir)
  if v_desligado is not null then
    insert into public.integracao_registreponto_funcionario
      (funcionario_id, empresa_id, resumo, resultado, mensagem)
    values (v_desligado, v_empresa, '', 'sem_dados', 'aviso de desligado do smoke');
    if (public.integracao_registreponto_estado(v_empresa) -> 'problemas')::text like '%aviso de desligado do smoke%' then
      raise exception 'FALHOU: aviso de desligado que nunca foi ao ponto apareceu na tela';
    end if;
  else
    v_parcial := v_parcial || ' empresa sem desligado: filtro de avisos não conferido;';
  end if;

  -- 5. desliga: a chave some do Vault e o servidor não a lê mais
  v_estado := public.integracao_registreponto_desligar(v_empresa);
  if (v_estado ->> 'ativo')::boolean or public.integracao_registreponto_chave(v_empresa) is not null then
    raise exception 'FALHOU: a integração não desligou como esperado: %', v_estado;
  end if;

  -- 6. como usuário comum (authenticated) ----------------------------------------------------------------
  insert into public.usuario_empresa
    (empresa_id, usuario_email, perfil, is_owner, ativo, permissoes, nome_completo, created_at)
  values
    (v_empresa, 'smoke.rp.ver@exemplo.test', 'Gestor', false, true,
       '{"Segurança do Trabalho":{"RH":{"visualizar":true}}}'::jsonb, 'Smoke RP Ver', now()),
    (v_empresa, 'smoke.rp.editar@exemplo.test', 'Gestor', false, true,
       '{"Segurança do Trabalho":{"RH":{"visualizar":true,"editar":true}}}'::jsonb, 'Smoke RP Editar', now());

  -- 6.1 de outra empresa: nem lê
  perform set_config('request.jwt.claims', public.smoke_rp_claims('editar', gen_random_uuid()), true);
  set local role authenticated;
  begin
    perform public.integracao_registreponto_estado(v_empresa);
    raise exception 'FALHOU: usuário de outra empresa leu o estado da integração';
  exception when sqlstate '42501' then
    if sqlerrm not like '%outra empresa%' then
      raise exception 'FALHOU: a recusa a outra empresa veio com outra mensagem: %', sqlerrm;
    end if;
  end;
  reset role;

  -- 6.2 só RH → visualizar: lê, mas não liga, não desliga e não vê a chave
  perform set_config('request.jwt.claims', public.smoke_rp_claims('ver', v_empresa), true);
  set local role authenticated;
  v_estado := public.integracao_registreponto_estado(v_empresa);
  if (v_estado ->> 'ativo')::boolean then
    raise exception 'FALHOU: o estado lido como usuário comum veio errado: %', v_estado;
  end if;
  begin
    perform public.integracao_registreponto_configurar(v_empresa, v_chave);
    raise exception 'FALHOU: quem só visualiza ligou a integração';
  exception when sqlstate '42501' then
    if sqlerrm not like 'Sem permissão%' then
      raise exception 'FALHOU: a recusa ao ligar veio com outra mensagem: %', sqlerrm;
    end if;
  end;
  begin
    perform public.integracao_registreponto_desligar(v_empresa);
    raise exception 'FALHOU: quem só visualiza desligou a integração';
  exception when sqlstate '42501' then
    if sqlerrm not like 'Sem permissão%' then
      raise exception 'FALHOU: a recusa ao desligar veio com outra mensagem: %', sqlerrm;
    end if;
  end;
  begin
    perform public.integracao_registreponto_chave(v_empresa);
    raise exception 'FALHOU: usuário comum leu a chave';
  exception when sqlstate '42501' then
    if sqlerrm not like 'permission denied%' then
      raise exception 'FALHOU: a recusa da chave veio com outra mensagem: %', sqlerrm;
    end if;
  end;
  reset role;

  -- 6.3 RH → editar: liga e desliga (é o caminho do cartão)
  perform set_config('request.jwt.claims', public.smoke_rp_claims('editar', v_empresa), true);
  set local role authenticated;
  v_estado := public.integracao_registreponto_configurar(v_empresa, v_chave);
  if not (v_estado ->> 'ativo')::boolean or v_estado ->> 'configurado_por' <> 'smoke.rp.editar@exemplo.test' then
    raise exception 'FALHOU: quem tem RH → editar não ligou como esperado: %', v_estado;
  end if;
  v_estado := public.integracao_registreponto_desligar(v_empresa);
  if (v_estado ->> 'ativo')::boolean then
    raise exception 'FALHOU: quem tem RH → editar não desligou: %', v_estado;
  end if;
  reset role;
  perform set_config('request.jwt.claims', '', true);

  perform set_config('smoke.registreponto',
    case when v_parcial = '' then 'OK' else 'OK PARCIAL:' || v_parcial end, true);
end $$;

-- só chega aqui se o bloco acima terminou sem erro
select 'SMOKE TEST OK: integração Registre Ponto (0180) — ' || current_setting('smoke.registreponto', true) as res;

rollback;

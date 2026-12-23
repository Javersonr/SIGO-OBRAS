-- ============================================================================
-- smoke-campo-checklist.sql — valida a 0196 (checklist diário do caminhão) no banco de verdade
--
-- Roda TUDO dentro de uma transação que termina em ROLLBACK. Cria DUAS EMPRESAS SINTÉTICAS ("SMOKE CAMPO …"), pessoas,
-- usuários (@exemplo.test), telefones e placas inventados. Os CPFs são os de exemplo que circulam em manual (a conta
-- fecha, e eles só existem aqui dentro das empresas inventadas). Nenhum dado real é lido, mostrado ou alterado.
--
-- O que confere:
--   1. sem gestor não liga; com gestor, encarregado e motorista, liga;
--   2. o celular entra pelo link com nome e CPF; link errado e CPF errado são recusados e não criam celular;
--   3. o checklist entra inteiro, uma vez só (mandado duas vezes, vale uma), a KM sobe no cadastro e o CPF digitado não
--      fica guardado;
--   4. o freio ruim para o caminhão e avisa o gestor e o encarregado; o estepe ruim não para;
--   5. quem não é o gestor não decide; o gestor manda consertar, registra o conserto e o caminhão volta;
--   6. a vistoria das ferramentas abre a pendência, e o escritório resolve;
--   7. todas as telas do escritório respondem (painel, irregular, defeito, checklist, vistoria, cadastro, ferramentas, mês);
--   8. usuário sem permissão é recusado, e a tela não lê tabela nem chama as funções do servidor;
--   9. a outra empresa não vê nem mexe em nada, e o celular de uma não grava no caminhão da outra;
--  10. as DUAS tarefas agendadas rodam com o comando que está gravado no cron, e a empresa que não ligou não recebe nada;
--  11. desligada, o celular fica sabendo.
--
-- O WhatsApp NÃO sai daqui: os avisos ficam em habilitacao_lembrete_fila sem envio, e o pedido do pg_net só é atendido se
-- a transação for confirmada. Os dois somem no ROLLBACK (como na 0160). Se já houver empresa de verdade com os avisos
-- ligados, as tarefas do passo 10 também preparam os avisos dela, e eles somem junto.
--
-- O único rastro é o número da sequência cam_ordem_seq, que anda (só a ordem importa, não o valor).
--
-- Como rodar (com a 0196 aplicada):
--   npx supabase@2.118.0 db query --linked -f tools/smoke-campo-checklist.sql
-- Tem de terminar com res = ok. Qualquer outra coisa é falha: a mensagem "FALHOU: …" diz onde.
-- Antes disso, roda também no banco de teste: novoBanco() de supabase/tests/campo/banco.mjs (PGlite, migrações reais).
-- ============================================================================

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- As ajudas ficam no esquema temporário: nem com o banco caindo no meio sobra função em public. O grant é preciso porque
-- a 0175 tirou o EXECUTE de PUBLIC nas funções novas.
create function pg_temp.confere(p_certo boolean, p_oque text) returns void language plpgsql as $f$
begin
  if p_certo is not true then
    raise exception 'FALHOU: %', p_oque;
  end if;
  perform set_config('smoke.campo', (coalesce(nullif(current_setting('smoke.campo', true), ''), '0')::integer + 1)::text, true);
end;
$f$;

-- o comando tem de ser recusado, e pelo motivo certo (p_padrao olha "SQLSTATE mensagem")
create function pg_temp.recusa(p_sql text, p_padrao text, p_oque text) returns void language plpgsql as $f$
declare
  v_erro text;
begin
  begin
    execute p_sql;
  exception when others then
    v_erro := sqlstate || ' ' || sqlerrm;
  end;
  if v_erro is null then
    raise exception 'FALHOU: era para recusar: %', p_oque;
  end if;
  perform pg_temp.confere(v_erro ~ p_padrao, p_oque || ' (recusou com outra mensagem: ' || v_erro || ')');
end;
$f$;

-- quem está chamando: 'dono' (como o cron), 'service_role' (como a portal-campo) ou 'authenticated' (como a tela)
create function pg_temp.papel(p_papel text, p_email text default null, p_empresa uuid default null)
returns void language plpgsql as $f$
begin
  perform set_config('request.jwt.claims', case p_papel
    when 'dono' then ''
    when 'service_role' then '{"role":"service_role"}'
    else jsonb_build_object('role', 'authenticated', 'sub', gen_random_uuid(), 'email', p_email,
           'app_metadata', jsonb_build_object('empresa_id', p_empresa))::text end, true);
  perform set_config('role', case p_papel when 'dono' then current_setting('smoke.dono') else p_papel end, true);
end;
$f$;

grant execute on function pg_temp.confere(boolean, text), pg_temp.recusa(text, text, text), pg_temp.papel(text, text, uuid)
  to authenticated, service_role;
select set_config('smoke.dono', current_user, true), set_config('smoke.campo', '0', true);

do $smoke$
declare
  v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  -- nunca antes da meia-noite: rodando 0h02, o checklist continua sendo o de hoje
  v_inicio timestamptz := greatest(now() - interval '6 minutes', v_hoje::timestamp at time zone 'America/Sao_Paulo');
  c_sst constant text := 'smoke.campo.sst@exemplo.test';
  c_gestor constant text := 'smoke.campo.gestor@exemplo.test';
  c_nada constant text := 'smoke.campo.nada@exemplo.test';
  c_outra constant text := 'smoke.campo.outra@exemplo.test';
  c_cpf constant text := '12345678909';        -- o do motorista
  c_cpf_errado constant text := '98765432100';  -- de ninguém
  v_e1 uuid;
  v_e2 uuid;
  v_dirige uuid;
  v_encarregado uuid;
  v_c1 uuid;
  v_c2 uuid;
  v_link text;
  v_cel uuid;
  v_check uuid := gen_random_uuid();
  v_freio uuid := gen_random_uuid();
  v_estepe uuid := gen_random_uuid();
  v_vist uuid := gen_random_uuid();
  v_intruso uuid := gen_random_uuid();
  v_ferramenta uuid;
  v_pendencia uuid;
  v_itens jsonb;
  v_registro jsonb;
  v_n integer;
  v_cmd text;
  r jsonb;
begin
  perform pg_temp.confere(public.chamador_eh_servidor(), 'rode como dono do banco (supabase db query --linked)');
  perform pg_temp.confere(
    (select count(*) = 2 from cron.job j where j.jobname in ('cam_avisos_manha','cam_avisos_tarde') and j.active),
    'as duas tarefas agendadas existem e estão ativas');
  perform pg_temp.confere(
    exists (select 1 from storage.buckets b where b.id = 'campo-arquivos' and b.public is false)
      and exists (select 1 from pg_policies y where y.schemaname = 'storage' and y.tablename = 'objects'
                     and y.policyname = 'campo_arquivos_ler' and y.cmd = 'SELECT')
      and not exists (select 1 from pg_policies y where y.schemaname = 'storage' and y.tablename = 'objects'
                         and y.cmd <> 'SELECT' and coalesce(y.qual, '') || coalesce(y.with_check, '') like '%campo-arquivos%'),
    'as fotos ficam num bucket privado, em que a tela só lê');

  -- os dados inventados ----------------------------------------------------------------------------------------------
  insert into public.empresa (nome) values ('SMOKE CAMPO empresa sintética') returning id into v_e1;
  insert into public.empresa (nome) values ('SMOKE CAMPO outra empresa sintética') returning id into v_e2;
  insert into public.funcionario (empresa_id, nome_completo, cpf, telefone)
    values (v_e1, 'Bento Sintético', '123.456.789-09', null) returning id into v_dirige;
  insert into public.funcionario (empresa_id, nome_completo, cpf, telefone)
    values (v_e1, 'Caio Sintético', '11144477735', '(31) 90000-0002') returning id into v_encarregado;
  insert into public.caminhao (empresa_id, placa, modelo, km_atual)
    values (v_e1, 'SMK0A01', 'Sintético', 1000) returning id into v_c1;
  insert into public.caminhao (empresa_id, placa, modelo, km_atual)
    values (v_e2, 'SMK0A02', 'Sintético', 2000) returning id into v_c2;
  insert into public.usuario_empresa (empresa_id, usuario_email, perfil, ativo, nome_completo, permissoes) values
    (v_e1, c_sst, 'Gestor', true, 'Smoke Segurança',
      '{"Segurança do Trabalho":{"Inspeção de Caminhão":{"visualizar":true,"criar":true,"editar":true}}}'::jsonb),
    (v_e1, c_gestor, 'Gestor', true, 'Smoke Gestor', null),
    (v_e1, c_nada, 'Gestor', true, 'Smoke Sem Acesso', '{"Estoque":{"Lista":{"visualizar":true}}}'::jsonb),
    (v_e2, c_outra, 'Admin', true, 'Smoke Outra Empresa', null);

  -- 1. ligar ---------------------------------------------------------------------------------------------------------
  perform pg_temp.papel('authenticated', c_sst, v_e1);
  perform public.cam_salvar_ficha(v_c1, '{"apelido":"Caminhão Smoke","tem_munck":true}'::jsonb);
  perform public.cam_salvar_pessoas(v_c1, jsonb_build_array(
    jsonb_build_object('funcionario_id', v_dirige, 'papeis', '["dirige","eletricista"]'::jsonb),
    jsonb_build_object('funcionario_id', v_encarregado, 'papeis', '["encarregado"]'::jsonb)));
  perform pg_temp.recusa(format('select public.cam_ligar(%L, true, true)', v_e1), 'Antes de ligar', 'sem gestor não liga');
  perform public.cam_salvar_gestores(v_e1, jsonb_build_object('email', c_gestor, 'telefone', '(31) 90000-0001'), null);
  perform public.cam_marcar_dia(v_e1, v_hoje, true, 'smoke');   -- para valer também no fim de semana
  r := public.cam_ligar(v_e1, true, true);
  perform pg_temp.confere((r ->> 'ativo')::boolean and (r ->> 'avisos')::boolean, 'a empresa ligou');
  r := public.cam_ferramentas_salvar(v_e1, '[{"nome":"Cones de teste","caminhao":true,"quantidade":4}]'::jsonb);
  v_ferramenta := (r #>> '{itens,0,id}')::uuid;

  -- 2. o celular entra ------------------------------------------------------------------------------------------------
  perform pg_temp.papel('dono');
  select c.link into v_link from public.cam_config c where c.empresa_id = v_e1 and c.ativo;
  perform pg_temp.papel('service_role');
  r := public.cam_aparelho_liberar(jsonb_build_object('link', repeat('0', 32), 'nome', 'Bento', 'cpf', c_cpf,
    'resumo', encode(sha256('smoke link errado'), 'hex')));
  perform pg_temp.confere(r ->> 'ok' = 'false', 'link errado é recusado');
  r := public.cam_aparelho_liberar(jsonb_build_object('link', v_link, 'nome', 'Bento', 'cpf', c_cpf_errado,
    'resumo', encode(sha256('smoke cpf errado'), 'hex')));
  perform pg_temp.confere(r ->> 'ok' = 'false', 'CPF errado é recusado');
  perform pg_temp.papel('dono');
  perform pg_temp.confere(not exists (select 1 from public.cam_aparelho a where a.empresa_id = v_e1),
    'recusa não cria celular');
  perform pg_temp.papel('service_role');
  r := public.cam_aparelho_liberar(jsonb_build_object('link', v_link, 'nome', 'Bento', 'cpf', c_cpf,
    'resumo', encode(sha256('smoke certo'), 'hex'), 'descricao', 'celular do smoke', 'versao_pagina', 'smoke'));
  perform pg_temp.confere(r ->> 'ok' = 'true', 'o celular entra pelo link com nome e CPF (' || coalesce(r ->> 'motivo', '') || ')');
  v_cel := (r ->> 'id')::uuid;
  r := public.cam_aparelho_ver(encode(sha256('smoke certo'), 'hex'));
  perform pg_temp.confere(r ->> 'id' = v_cel::text and r ->> 'empresa_id' = v_e1::text and r ->> 'caiu' is null,
    'o celular é reconhecido pelo segredo dele');
  perform public.cam_aparelho_contato(v_cel, 0, 'smoke');
  r := public.cam_baixar(v_cel);
  perform pg_temp.confere(jsonb_array_length(r -> 'caminhoes') = 1 and r #>> '{caminhoes,0,id}' = v_c1::text
    and jsonb_array_length(r #> '{caminhoes,0,equipe}') = 2 and r #>> '{gestor,nome}' = 'Smoke Gestor',
    'o celular baixa o caminhão, a equipe e o gestor');

  -- 3. o checklist, com o freio e o estepe ruins ----------------------------------------------------------------------
  perform pg_temp.papel('dono');
  select jsonb_agg(case i ->> 'chave'
           when 'freio' then jsonb_build_object('chave', 'freio', 'resposta', 'problema', 'problema_id', v_freio,
                               'texto', 'Pedal baixo ou mole')
           when 'estepe' then jsonb_build_object('chave', 'estepe', 'resposta', 'problema', 'problema_id', v_estepe,
                                'texto', 'Murcho')
           else jsonb_build_object('chave', i ->> 'chave', 'resposta', 'ok') end)
    into v_itens
    from public.cam_checklist_modelo m cross join lateral jsonb_array_elements(m.itens) i
   where m.versao = 1;
  v_registro := jsonb_build_array(jsonb_build_object('id', v_check, 'tipo', 'checklist', 'dados', jsonb_build_object(
    'caminhao_id', v_c1, 'parte', 'motorista', 'modelo_versao', 1, 'terminado', true, 'resposta', 'nao_saia', 'km', 1010,
    'opera_tambem', false, 'inicio', v_inicio, 'fim', now(), 'itens', v_itens, 'arquivos', '[]'::jsonb,
    'feito_por', jsonb_build_object('nome', 'Bento', 'cpf', c_cpf))));
  perform pg_temp.papel('service_role');
  r := public.cam_receber(v_cel, 0, v_registro);
  perform pg_temp.confere(r #>> '{registros,0,ok}' = 'true' and r #>> '{registros,0,separado}' is null,
    'o checklist entra inteiro');
  r := public.cam_receber(v_cel, 0, v_registro);
  perform pg_temp.confere(r #>> '{registros,0,repetido}' = 'true', 'mandado duas vezes, vale uma');
  perform pg_temp.papel('dono');
  perform pg_temp.confere(coalesce((select k.empresa_id = v_e1 and k.feito_por_id = v_dirige and k.cpf_confere
                                           and not k.fora_da_lista and k.terminado and k.dia = v_hoje
                                      from public.cam_checklist k where k.id = v_check), false),
    'o checklist fica no nome de quem fez, com o CPF conferido');
  perform pg_temp.confere(
    (select count(*) from public.cam_checklist_item i where i.checklist_id = v_check) = jsonb_array_length(v_itens),
    'todas as respostas ficam gravadas');
  perform pg_temp.confere(not exists (select 1 from public.cam_envio e where e.empresa_id = v_e1 and e.dados::text like '%' || c_cpf || '%'),
    'o CPF digitado não fica guardado');
  perform pg_temp.confere((select c.km_atual = 1010 from public.caminhao c where c.id = v_c1), 'a KM sobe no cadastro');

  -- 4. o que para e o que não para ------------------------------------------------------------------------------------
  perform pg_temp.confere((select s.parado and s.situacao = 'decidir' from public._cam_situacao(v_freio) s),
    'freio ruim para o caminhão');
  perform pg_temp.confere((select not s.parado and s.situacao = 'decidir' from public._cam_situacao(v_estepe) s),
    'estepe ruim não para');
  select count(*) into v_n from public.habilitacao_lembrete_fila f
   where f.empresa_id = v_e1 and f.dedup_key like 'cam:parou:' || v_c1::text || ':%';
  perform pg_temp.confere(v_n = 2, 'a parada avisa o gestor e o encarregado, uma vez cada (' || v_n || ')');

  -- 5. o gestor decide e o caminhão volta -----------------------------------------------------------------------------
  perform pg_temp.papel('authenticated', c_sst, v_e1);
  perform pg_temp.recusa(format('select public.cam_decidir(%L, ''corretiva'', ''{"quem_conserta":"equipe"}'')', v_freio),
    '^42501 Só o gestor', 'quem não é o gestor não decide');
  perform pg_temp.papel('authenticated', c_gestor, v_e1);
  perform pg_temp.recusa(format('select public.cam_decidir(%L, ''programada'', %L)', v_freio,
    jsonb_build_object('data_limite', v_hoje + 1, 'motivo', 'smoke')), 'só vale corretiva', 'freio não se programa');
  r := public.cam_decidir(v_freio, 'corretiva', '{"quem_conserta":"equipe"}'::jsonb);
  perform pg_temp.confere(r ->> 'situacao' = 'conserto' and (r ->> 'parado')::boolean, 'mandou consertar: continua parado');
  r := public.cam_registrar_conserto(v_freio, jsonb_build_object('feito', 'Troca da pastilha', 'pecas', 'Pastilha',
    'quem_fez', 'Oficina sintética', 'dia', v_hoje, 'pode_voltar', true));
  perform pg_temp.confere(r ->> 'situacao' = 'fechado' and not (r ->> 'parado')::boolean, 'consertado: o caminhão volta');
  r := public.cam_painel(v_e1);
  perform pg_temp.confere(jsonb_array_length(r -> 'caminhoes') = 1 and r #> '{caminhoes,0,parado}' = '[]'::jsonb
    and jsonb_array_length(r #> '{caminhoes,0,checklists}') = 1 and (r ->> 'eu_decido')::boolean,
    'o painel do gestor mostra o checklist e nada parado');
  perform pg_temp.papel('dono');
  perform pg_temp.confere(exists (select 1 from public.habilitacao_lembrete_fila f
                                   where f.empresa_id = v_e1 and f.dedup_key like 'cam:liberou:' || v_c1::text || ':%'),
    'a volta também avisa');

  -- 6. as ferramentas -------------------------------------------------------------------------------------------------
  perform pg_temp.papel('service_role');
  r := public.cam_receber(v_cel, 0, jsonb_build_array(jsonb_build_object('id', v_vist, 'tipo', 'vistoria', 'dados',
    jsonb_build_object('caminhao_id', v_c1, 'de', 'caminhao', 'terminado', true, 'inicio', v_inicio, 'fim', now(),
      'feito_por', jsonb_build_object('nome', 'Bento', 'cpf', c_cpf), 'arquivos', '[]'::jsonb,
      'itens', jsonb_build_array(jsonb_build_object('ferramenta_id', v_ferramenta, 'nome', 'Cones de teste',
        'quantidade', 4, 'resposta', 'falta', 'faltam', 1))))));
  perform pg_temp.confere(r #>> '{registros,0,ok}' = 'true' and r #>> '{registros,0,separado}' is null, 'a vistoria entra');
  perform pg_temp.papel('dono');
  select p.id into v_pendencia from public.cam_pendencia p where p.empresa_id = v_e1 and p.ferramenta_id = v_ferramenta;
  perform pg_temp.papel('authenticated', c_sst, v_e1);
  r := public.cam_irregular(v_e1);
  perform pg_temp.confere(r #>> '{ferramentas,0,id}' = v_pendencia::text and r #>> '{problemas,0,id}' = v_estepe::text
    and jsonb_array_length(r -> 'problemas') = 1, 'a lista do irregular traz a ferramenta que falta e o estepe');
  perform public.cam_ferramenta_resolver(v_pendencia, 'chegou_outra', 'smoke');
  perform pg_temp.confere(public.cam_irregular(v_e1) -> 'ferramentas' = '[]'::jsonb, 'resolvida, sai da lista');

  -- 7. as outras telas ------------------------------------------------------------------------------------------------
  perform pg_temp.confere(jsonb_array_length(public.cam_checklist_ver(v_check) -> 'itens') = jsonb_array_length(v_itens),
    'o checklist abre com todos os itens');
  perform pg_temp.confere(public.cam_problema_ver(v_freio) ->> 'fechado_como' = 'conserto', 'o defeito abre com o conserto');
  perform pg_temp.confere(jsonb_array_length(public.cam_vistoria_ver(v_vist) -> 'itens') = 1, 'a vistoria abre');
  r := public.cam_cadastro(v_e1);
  perform pg_temp.confere(jsonb_array_length(r -> 'aparelhos') = 1 and r ->> 'link' = v_link, 'o cadastro mostra o celular e o link');
  perform pg_temp.confere(public.cam_ferramentas_do_sigo(v_e1) ? 'kits', 'as listas do SIGO são lidas');
  perform pg_temp.confere((public.cam_relatorio_mes(v_e1, v_hoje) #>> '{caminhoes,0,feitos}') = '1', 'o relatório do mês conta o checklist');

  -- 8. sem permissão --------------------------------------------------------------------------------------------------
  perform pg_temp.papel('authenticated', c_nada, v_e1);
  perform pg_temp.recusa(format('select public.cam_painel(%L)', v_e1), '^42501 Você não tem permissão', 'sem permissão não vê');
  perform pg_temp.recusa(format('select public.cam_checklist_ver(%L)', v_check), '^42501 Você não tem permissão',
    'sem permissão não abre o checklist');
  perform pg_temp.recusa(format('select public.cam_ligar(%L, false, false)', v_e1), '^42501 Você não tem permissão',
    'sem permissão não desliga');
  perform pg_temp.papel('authenticated', c_gestor, v_e1);
  perform pg_temp.recusa('select 1 from public.cam_checklist', '^42501 .*cam_checklist', 'nem o gestor lê a tabela direto');
  perform pg_temp.recusa('delete from public.cam_problema', '^42501 .*cam_problema', 'nem o gestor apaga registro');
  perform pg_temp.recusa(format('select public.cam_receber(%L, 0, ''[]'')', v_cel), '^42501 .*cam_receber',
    'a tela não chama a função do celular');
  perform pg_temp.recusa('select public.cam_avisos_manha()', '^42501 .*cam_avisos_manha', 'a tela não dispara os avisos');

  -- 9. a outra empresa ------------------------------------------------------------------------------------------------
  perform pg_temp.papel('authenticated', c_outra, v_e2);
  perform pg_temp.recusa(format(x.cmd, x.id), '^42501 .*outra empresa', 'a outra empresa não alcança: ' || x.cmd)
    from (values ('select public.cam_painel(%L)', v_e1), ('select public.cam_irregular(%L)', v_e1),
                 ('select public.cam_cadastro(%L)', v_e1), ('select public.cam_relatorio_mes(%L, current_date)', v_e1),
                 ('select public.cam_ferramentas(%L)', v_e1), ('select public.cam_ligar(%L, false, false)', v_e1),
                 ('select public.cam_checklist_ver(%L)', v_check), ('select public.cam_vistoria_ver(%L)', v_vist),
                 ('select public.cam_problema_ver(%L)', v_estepe),
                 ('select public.cam_decidir(%L, ''nao_defeito'', ''{"motivo":"x"}'')', v_estepe),
                 ('select public.cam_salvar_ficha(%L, ''{"apelido":"x"}'')', v_c1),
                 ('select public.cam_cancelar_aparelho(%L, ''x'')', v_cel)) as x(cmd, id);
  r := jsonb_build_array(public.cam_painel(v_e2), public.cam_irregular(v_e2), public.cam_cadastro(v_e2), public.cam_ferramentas(v_e2));
  perform pg_temp.confere(r #> '{0,caminhoes}' = '[]'::jsonb and r #>> '{0,ativo}' = 'false'
    and r::text !~ concat_ws('|', v_e1, v_c1, v_dirige, v_check, v_estepe, v_cel, v_ferramenta), 'a outra empresa não vê nada desta');
  perform pg_temp.papel('service_role');
  r := public.cam_receber(v_cel, 0, jsonb_build_array(jsonb_build_object('id', v_intruso, 'tipo', 'problema', 'dados',
    jsonb_build_object('caminhao_id', v_c2, 'item', 'freio', 'origem', 'avulso', 'texto', 'intruso', 'modelo_versao', 1,
      'feito_em', now(), 'feito_por', jsonb_build_object('nome', 'Bento', 'cpf', c_cpf)))));
  perform pg_temp.papel('dono');
  perform pg_temp.confere(r #>> '{registros,0,separado}' = 'nao_entendido'
    and not exists (select 1 from public.cam_problema p where p.id = v_intruso or p.caminhao_id = v_c2),
    'o celular de uma empresa não grava no caminhão da outra');

  -- 10. as tarefas agendadas, com o comando gravado no cron, como o cron as chama ------------------------------------
  for v_cmd in select j.command from cron.job j where j.jobname in ('cam_avisos_manha','cam_avisos_tarde') order by j.jobname loop
    execute v_cmd;
    execute v_cmd;   -- de novo no mesmo dia não repete o aviso
  end loop;
  select count(*) into v_n from public.habilitacao_lembrete_fila f
   where f.empresa_id = v_e1 and f.dedup_key like 'cam:manha:%' and f.texto like '%Caminhão Smoke: munck sem conferir%';
  perform pg_temp.confere(v_n = 2, 'às 8h, o gestor e o encarregado sabem do munck que falta conferir (' || v_n || ')');
  select count(*) into v_n from public.habilitacao_lembrete_fila f
   where f.empresa_id = v_e1 and f.dedup_key like 'cam:tarde:%' and f.texto like '%Falta decidir%estepe%';
  perform pg_temp.confere(v_n = 1, 'no fim da tarde, o gestor sabe do estepe (' || v_n || ')');
  perform pg_temp.confere(not exists (select 1 from public.habilitacao_lembrete_fila f where f.empresa_id = v_e2),
    'a empresa que não ligou não recebe nada');
  perform pg_temp.confere((select bool_and(f.enviado_em is null and f.tentativas = 0 and f.reivindicado_em is null
                                           and f.telefone in ('31900000001','31900000002'))
                             from public.habilitacao_lembrete_fila f where f.empresa_id = v_e1),
    'nenhum aviso saiu: todos estão na fila, para os telefones inventados');

  -- 11. desligar ------------------------------------------------------------------------------------------------------
  perform pg_temp.papel('authenticated', c_sst, v_e1);
  perform public.cam_ligar(v_e1, false, false);
  perform pg_temp.papel('service_role');
  perform pg_temp.confere(public.cam_baixar(v_cel) ->> 'desligado' = 'true', 'desligada, o celular fica sabendo');
  perform pg_temp.papel('dono');

  -- a trava de sessão é a única coisa que passa pelo ROLLBACK: é por ela que o select do fim sabe que chegou até aqui
  perform pg_advisory_lock(1960196);
end;
$smoke$;

select current_setting('smoke.campo') || ' conferências' as passou;

rollback;

select case when not pg_advisory_unlock(1960196) then 'FALHOU: ver a mensagem acima'
            when exists (select 1 from public.empresa e where e.nome like 'SMOKE CAMPO %')
              or exists (select 1 from public.habilitacao_lembrete_fila f where f.usuario_email like 'smoke.campo.%')
              or exists (select 1 from public.cam_aparelho a where a.descricao = 'celular do smoke')
            then 'FALHOU: sobrou registro do teste'
            else 'ok' end as res;

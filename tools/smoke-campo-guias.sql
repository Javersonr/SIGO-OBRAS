-- ============================================================================
-- smoke-campo-guias.sql: valida a 0199 (guias mensais, laudos e datas) no banco de verdade
--
-- Roda TUDO dentro de uma transação que termina em ROLLBACK. Cria duas empresas inventadas ("SMOKE GUIAS ..."), com
-- pessoas, usuários (@exemplo.test), telefones e placas inventados. Nenhum dado real é lido, mostrado ou alterado.
--
-- O que confere:
--   1. os guias só ligam com o checklist ligado; ao ligar, o laudo que falta para o munck e avisa;
--   2. o laudo em dia solta o munck na hora; arquivo de outra empresa é recusado;
--   3. o laudo vencido para o munck, o gestor não fecha à mão, e a tarefa agendada roda e não repete o problema;
--   4. o celular baixa os 83 itens da pessoa e manda o guia: 103 linhas, uma vez só, com o laudo vencido em Não Conforme;
--   5. as telas: a lista dos guias, o guia aberto e os documentos;
--   6. o laudo novo solta o munck, e o guia feito não muda;
--   7. quem só vê não grava; a tela não lê tabela nem chama função do servidor;
--   8. a outra empresa não vê nem mexe em nada, e o celular não manda guia do caminhão dela;
--   9. desligar fecha o que é do Sistema e deixa o defeito que a pessoa viu.
--
-- O WhatsApp NÃO sai: os avisos ficam na fila e o pedido do pg_net só é atendido se a transação for confirmada. Os dois
-- somem no ROLLBACK. Se já houver empresa de verdade com os guias ligados, a tarefa do passo 3 também a confere, e o
-- resultado some junto. O único rastro é o número da sequência cam_ordem_seq, que anda.
--
-- Como rodar (com a 0199 aplicada):  npx supabase@2.118.0 db query --linked -f tools/smoke-campo-guias.sql
-- Tem de terminar com res = ok. Qualquer outra coisa é falha: a mensagem "FALHOU: ..." diz onde.
-- ============================================================================

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create function pg_temp.confere(p_certo boolean, p_oque text) returns void language plpgsql as $f$
begin
  if p_certo is not true then
    raise exception 'FALHOU: %', p_oque;
  end if;
  perform set_config('smoke.guias', (coalesce(nullif(current_setting('smoke.guias', true), ''), '0')::integer + 1)::text, true);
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
select set_config('smoke.dono', current_user, true), set_config('smoke.guias', '0', true);

do $smoke$
declare
  v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  v_mes date := date_trunc('month', now() at time zone 'America/Sao_Paulo')::date;
  v_inicio timestamptz := greatest(now() - interval '30 minutes', v_hoje::timestamp at time zone 'America/Sao_Paulo');
  c_sst constant text := 'smoke.guias.sst@exemplo.test';
  c_gestor constant text := 'smoke.guias.gestor@exemplo.test';
  c_ver constant text := 'smoke.guias.ver@exemplo.test';
  c_outra constant text := 'smoke.guias.outra@exemplo.test';
  c_cpf constant text := '12345678909';   -- o de exemplo, que circula em manual
  v_e1 uuid;
  v_e2 uuid;
  v_dirige uuid;
  v_encarregado uuid;
  v_tecnico uuid;
  v_c1 uuid;
  v_c2 uuid;
  v_link text;
  v_cel uuid;
  v_guia uuid := gen_random_uuid();
  v_intruso uuid := gen_random_uuid();
  v_defeito uuid := gen_random_uuid();
  v_laudo uuid;
  v_sistema uuid;
  v_testes jsonb;
  v_itens jsonb;
  v_registros jsonb;
  v_cmd text;
  v_n integer;
  r jsonb;
begin
  perform pg_temp.confere(public.chamador_eh_servidor(), 'rode como dono do banco (supabase db query --linked)');
  select j.command into v_cmd from cron.job j where j.jobname = 'cam_controles' and j.schedule = '30 9 * * *' and j.active;
  perform pg_temp.confere(v_cmd is not null, 'a tarefa agendada dos laudos existe e está ativa');
  perform pg_temp.confere(exists (select 1 from storage.buckets b where b.id = 'laudos' and b.public is false),
    'o balde dos laudos existe e é privado');
  perform pg_temp.confere((select count(*) = 5 and bool_and(c.relrowsecurity)
      and not bool_or(has_table_privilege('authenticated', c.oid, 'select, insert, update, delete'))
      and not bool_or(has_table_privilege('anon', c.oid, 'select, insert, update, delete'))
      from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
       and c.relname in ('cam_guia_modelo','cam_documento','cam_documento_registro','cam_guia','cam_guia_item')),
    'as cinco tabelas novas, com RLS e fechadas para a tela');

  -- os dados inventados ----------------------------------------------------------------------------------------------
  insert into public.empresa (nome) values ('SMOKE GUIAS empresa sintética') returning id into v_e1;
  insert into public.empresa (nome) values ('SMOKE GUIAS outra empresa sintética') returning id into v_e2;
  insert into public.funcionario (empresa_id, nome_completo, cpf, telefone)
    values (v_e1, 'Bento Sintético', '123.456.789-09', null) returning id into v_dirige;
  insert into public.funcionario (empresa_id, nome_completo, cpf, telefone)
    values (v_e1, 'Caio Sintético', '11144477735', '(31) 90000-0002') returning id into v_encarregado;
  insert into public.funcionario (empresa_id, nome_completo, cpf, telefone)
    values (v_e1, 'Dora Sintética', '52998224725', null) returning id into v_tecnico;
  insert into public.caminhao (empresa_id, placa, modelo, km_atual)
    values (v_e1, 'SMK0A01', 'Sintético', 1000) returning id into v_c1;
  insert into public.caminhao (empresa_id, placa, modelo, km_atual)
    values (v_e2, 'SMK0A02', 'Sintético', 2000) returning id into v_c2;
  insert into public.usuario_empresa (empresa_id, usuario_email, perfil, ativo, nome_completo, permissoes) values
    (v_e1, c_sst, 'Gestor', true, 'Smoke Segurança',
      '{"Segurança do Trabalho":{"Inspeção de Caminhão":{"visualizar":true,"criar":true,"editar":true}}}'::jsonb),
    (v_e1, c_gestor, 'Gestor', true, 'Smoke Gestor', null),
    (v_e1, c_ver, 'Gestor', true, 'Smoke Só Vê',
      '{"Segurança do Trabalho":{"Inspeção de Caminhão":{"visualizar":true}}}'::jsonb),
    (v_e2, c_outra, 'Admin', true, 'Smoke Outra Empresa', null);

  -- 1. ligar ---------------------------------------------------------------------------------------------------------
  perform pg_temp.papel('authenticated', c_sst, v_e1);
  perform public.cam_salvar_ficha(v_c1, '{"apelido":"Caminhão Smoke","tem_munck":true}'::jsonb);
  perform public.cam_salvar_pessoas(v_c1, jsonb_build_array(
    jsonb_build_object('funcionario_id', v_dirige, 'papeis', '["dirige"]'::jsonb),
    jsonb_build_object('funcionario_id', v_encarregado, 'papeis', '["encarregado"]'::jsonb)));
  perform public.cam_salvar_gestores(v_e1, jsonb_build_object('email', c_gestor, 'telefone', '(31) 90000-0001'), null);
  perform pg_temp.recusa(format('select public.cam_guias_ligar(%L, true)', v_e1), 'Ligue primeiro o checklist',
    'sem o checklist, os guias não ligam');
  perform public.cam_ligar(v_e1, true, true);
  perform public.cam_equipamento_salvar(v_c1, jsonb_build_object('ano_fabricacao', extract(year from v_hoje)::integer - 3,
    'munck_ano', extract(year from v_hoje)::integer - 3, 'munck_fabricante', 'Sintético', 'munck_serie', 'S-1',
    'munck_capacidade', 10, 'controle_remoto', false));
  perform public.cam_equipe_salvar(v_e1, jsonb_build_array(jsonb_build_object('funcionario_id', v_tecnico, 'papel', 'tecnico')));
  r := public.cam_guias(v_e1, v_mes);
  perform pg_temp.confere(r ->> 'ligado' = 'false' and jsonb_array_length(r -> 'vai_parar') = 1
    and r #>> '{tecnicos,0,nome}' = 'Dora Sintética', 'antes de ligar, a tela diz o que vai parar e quem é o técnico');
  select jsonb_agg(t -> 'chave') into v_testes from jsonb_array_elements(r -> 'testes') t;
  perform pg_temp.confere(jsonb_array_length(v_testes) = 9, 'os nove testes do laudo do munck');
  r := public.cam_guias_ligar(v_e1, true);
  perform pg_temp.confere((r ->> 'ligado')::boolean, 'os guias ligaram');
  perform pg_temp.papel('dono');
  select p.id into v_sistema from public.cam_problema p
   where p.caminhao_id = v_c1 and p.origem = 'documento' and p.item_chave = 'doc:laudo_munck';
  perform pg_temp.confere((select s.parado and s.situacao = 'decidir' from public._cam_situacao(v_sistema) s),
    'sem laudo, o munck para');
  select count(*) into v_n from public.habilitacao_lembrete_fila f
   where f.empresa_id = v_e1 and f.dedup_key like 'cam:parou:' || v_c1::text || ':%' and f.texto like '%Falta o laudo%';
  perform pg_temp.confere(v_n = 2, 'a parada avisa o gestor e o encarregado, uma vez cada (' || v_n || ')');

  -- 2. lançar o laudo ------------------------------------------------------------------------------------------------
  perform pg_temp.papel('authenticated', c_sst, v_e1);
  perform pg_temp.recusa(format('select public.cam_documento_lancar(%L, ''laudo_munck'', %L)', v_c1, jsonb_build_object(
    'dia', v_hoje - 10, 'responsavel', 'Sintético', 'registro', 'S-1', 'aprovado', true,
    'arquivo_ref', 'laudos/' || v_e2 || '/smoke.pdf')), 'lugar certo', 'arquivo de outra empresa é recusado');
  r := public.cam_documento_lancar(v_c1, 'laudo_munck', jsonb_build_object('dia', v_hoje - 10, 'responsavel', 'Sintético',
    'registro', 'S-1', 'aprovado', true, 'testes', v_testes, 'arquivo_ref', 'laudos/' || v_e1 || '/smoke.pdf'));
  v_laudo := (r ->> 'id')::uuid;
  perform public.cam_documento_registrar(v_laudo, 'entrega', jsonb_build_object('dia', v_hoje, 'quem', 'Sintético'));
  perform pg_temp.papel('dono');
  perform pg_temp.confere((select not s.parado and s.situacao = 'fechado' from public._cam_situacao(v_sistema) s),
    'o laudo em dia solta o munck na hora');

  -- 3. o laudo vencido -----------------------------------------------------------------------------------------------
  perform pg_temp.papel('authenticated', c_sst, v_e1);
  perform public.cam_documento_registrar(v_laudo, 'anulado', '{"motivo":"smoke"}'::jsonb);
  perform public.cam_documento_lancar(v_c1, 'laudo_munck', jsonb_build_object('dia', v_hoje - 400, 'validade', v_hoje - 40,
    'responsavel', 'Sintético', 'registro', 'S-1', 'aprovado', true, 'testes', v_testes,
    'arquivo_ref', 'laudos/' || v_e1 || '/smoke-velho.pdf'));
  perform pg_temp.papel('dono');
  select p.id into v_sistema from public.cam_problema p cross join lateral public._cam_situacao(p.id) s
   where p.caminhao_id = v_c1 and p.item_chave = 'doc:laudo_munck' and s.situacao <> 'fechado';
  perform pg_temp.confere((select s.parado from public._cam_situacao(v_sistema) s)
    and public._cam_problema_json(v_sistema) ->> 'texto' = 'Vencido em ' || to_char(v_hoje - 40, 'DD/MM/YYYY'),
    'o laudo vencido para o munck e diz desde quando');
  perform pg_temp.papel('authenticated', c_gestor, v_e1);
  perform pg_temp.recusa(format('select public.cam_decidir(%L, ''nao_defeito'', ''{"motivo":"x"}'')', v_sistema),
    'fecha sozinho', 'nem o gestor fecha à mão o que é do Sistema');
  perform pg_temp.papel('dono');
  execute v_cmd;
  execute v_cmd;   -- de novo no mesmo dia não repete
  select count(*) into v_n from public._cam_abertos(v_e1, v_c1) a where a.item_chave = 'doc:laudo_munck';
  perform pg_temp.confere(v_n = 1, 'a tarefa agendada roda e o problema continua um só (' || v_n || ')');

  -- 4. o celular e o guia --------------------------------------------------------------------------------------------
  select c.link into v_link from public.cam_config c where c.empresa_id = v_e1;
  perform pg_temp.papel('service_role');
  r := public.cam_aparelho_liberar(jsonb_build_object('link', v_link, 'nome', 'Bento', 'cpf', c_cpf,
    'resumo', encode(sha256('smoke guias'), 'hex'), 'descricao', 'celular do smoke dos guias', 'versao_pagina', 'smoke'));
  perform pg_temp.confere(r ->> 'ok' = 'true', 'o celular entra (' || coalesce(r ->> 'motivo', '') || ')');
  v_cel := (r ->> 'id')::uuid;
  r := public.cam_baixar(v_cel);
  perform pg_temp.confere(jsonb_array_length(r #> '{guia,itens}') = 83 and jsonb_array_length(r #> '{guia,lugares}') = 9
    and r #>> '{guia,tecnicos,0,id}' = v_tecnico::text and r #>> '{guia,mes}' = to_char(v_mes, 'YYYY-MM')
    and r #>> '{caminhoes,0,guia}' is null and r #>> '{caminhoes,0,parado,munck}' = 'true',
    'o celular baixa os itens da pessoa, o técnico e o munck parado');
  select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('chave', i.v ->> 'chave', 'em', v_inicio,
           'resposta', case when i.v ->> 'chave' = '10.05' then 'nao_conforme' else 'conforme' end,
           'problema_id', case when i.v ->> 'chave' = '10.05' then v_defeito end)))
    into v_itens from jsonb_array_elements(r #> '{guia,itens}') i(v) where i.v ->> 'quando' is null;
  v_registros := jsonb_build_array(
    jsonb_build_object('id', v_defeito, 'tipo', 'problema', 'dados', jsonb_build_object('caminhao_id', v_c1,
      'origem', 'guia', 'guia_item', '10.05', 'item', 'guia:10.05', 'texto', 'Faz barulho', 'modelo_versao', 1,
      'feito_em', v_inicio, 'arquivos', '[]'::jsonb, 'feito_por', jsonb_build_object('nome', 'Bento', 'cpf', c_cpf))),
    jsonb_build_object('id', v_guia, 'tipo', 'guia', 'dados', jsonb_build_object('caminhao_id', v_c1, 'modelo_versao', 1,
      'terminado', true, 'inicio', v_inicio, 'fim', now(), 'sem_internet', false, 'tecnico_id', v_tecnico,
      'itens', v_itens, 'arquivos', '[]'::jsonb, 'feito_por', jsonb_build_object('nome', 'Bento', 'cpf', c_cpf))));
  r := public.cam_receber(v_cel, 0, v_registros);
  perform pg_temp.confere(r #>> '{registros,0,ok}' = 'true' and r #>> '{registros,1,ok}' = 'true'
    and r #>> '{registros,0,separado}' is null and r #>> '{registros,1,separado}' is null
    and r #>> '{caminhoes,0,guia,por}' = 'Bento Sintético', 'o guia e o defeito dele entram inteiros');
  r := public.cam_receber(v_cel, 0, v_registros);
  perform pg_temp.confere(r #>> '{registros,1,repetido}' = 'true', 'mandado duas vezes, vale um');
  perform pg_temp.papel('dono');
  perform pg_temp.confere((select count(*) = 103 from public.cam_guia_item i where i.guia_id = v_guia)
    and (select g.terminado and g.mes = v_mes and g.feito_por_id = v_dirige and g.cpf_confere and not g.fora_da_lista
                and g.tecnico_id = v_tecnico and g.anexos = array[10,16] from public.cam_guia g where g.id = v_guia),
    'as 103 linhas, no mês certo, com quem fez e o técnico');
  perform pg_temp.confere((select i.resposta = 'nao_conforme' and i.origem = 'data' and i.problema_id = v_sistema
                             from public.cam_guia_item i where i.guia_id = v_guia and i.chave = '10.30'),
    'o laudo vencido sai Não Conforme no guia, ligado ao problema do Sistema');
  perform pg_temp.confere((select s.parado and p.area = 'munck' and p.titulo = 'Rolamento do giro'
                             from public.cam_problema p cross join lateral public._cam_situacao(p.id) s where p.id = v_defeito),
    'o defeito visto no guia para o munck');
  perform pg_temp.confere(not exists (select 1 from public.cam_envio e where e.empresa_id = v_e1 and e.dados::text like '%' || c_cpf || '%'),
    'o CPF digitado não fica guardado');

  -- 5. as telas ------------------------------------------------------------------------------------------------------
  perform pg_temp.papel('authenticated', c_ver, v_e1);
  r := public.cam_guias(v_e1, v_mes);
  perform pg_temp.confere(r #>> '{caminhoes,0,guia,id}' = v_guia::text and r #>> '{caminhoes,0,guia,tecnico}' = 'Dora Sintética'
    and r ->> 'posso_editar' = 'false' and r -> 'funcionarios' = '[]'::jsonb, 'quem só vê encontra o guia do mês');
  r := public.cam_guia_ver(v_guia);
  perform pg_temp.confere(jsonb_array_length(r -> 'itens') = 103 and (r ->> 'vale')::boolean
    and r #>> '{cabecalho,caminhao,placa}' = 'SMK0A01', 'o guia abre inteiro');
  perform pg_temp.confere(jsonb_array_length(public.cam_documentos(v_c1)) = 2, 'os dois laudos lançados, também o anulado');

  -- 6. o laudo novo --------------------------------------------------------------------------------------------------
  perform pg_temp.papel('authenticated', c_sst, v_e1);
  perform public.cam_documento_lancar(v_c1, 'laudo_munck', jsonb_build_object('dia', v_hoje, 'responsavel', 'Sintético',
    'registro', 'S-1', 'aprovado', true, 'testes', v_testes, 'arquivo_ref', 'laudos/' || v_e1 || '/smoke-novo.pdf'));
  perform pg_temp.papel('dono');
  perform pg_temp.confere((select s.situacao = 'fechado' and s.decidido_por = 'Smoke Segurança' from public._cam_situacao(v_sistema) s)
    and (select i.resposta = 'nao_conforme' from public.cam_guia_item i where i.guia_id = v_guia and i.chave = '10.30'),
    'o laudo novo fecha o problema, e o guia feito não muda');

  -- 7. sem permissão -------------------------------------------------------------------------------------------------
  perform pg_temp.papel('authenticated', c_ver, v_e1);
  perform pg_temp.recusa(format(x.cmd, x.id), '^42501 Você não tem permissão', 'quem só vê não grava: ' || x.cmd)
    from (values ('select public.cam_guias_ligar(%L, false)', v_e1), ('select public.cam_equipe_salvar(%L, ''[]'')', v_e1),
                 ('select public.cam_equipamento_salvar(%L, ''{"leve":true}'')', v_c1),
                 ('select public.cam_documento_lancar(%L, ''licenciamento'', ''{}'')', v_c1),
                 ('select public.cam_documento_registrar(%L, ''copia'', ''{}'')', v_laudo)) as x(cmd, id);
  perform pg_temp.recusa('select 1 from public.cam_guia', '^42501 .*cam_guia', 'a tela não lê a tabela direto');
  perform pg_temp.recusa('delete from public.cam_documento', '^42501 .*cam_documento', 'a tela não apaga documento');
  perform pg_temp.recusa('select public.cam_controles_rodar()', '^42501 .*cam_controles_rodar', 'a tela não chama a tarefa');
  perform pg_temp.papel('dono');
  perform pg_temp.recusa(format('update public.cam_guia_item set resposta = ''conforme'' where guia_id = %L', v_guia),
    '^42501 .*cam_guia_item', 'nem o servidor muda um guia');

  -- 8. a outra empresa -----------------------------------------------------------------------------------------------
  perform pg_temp.papel('authenticated', c_outra, v_e2);
  perform pg_temp.recusa(format(x.cmd, x.id), '^42501 .*outra empresa', 'a outra empresa não alcança: ' || x.cmd)
    from (values ('select public.cam_guias(%L, current_date)', v_e1), ('select public.cam_guia_ver(%L)', v_guia),
                 ('select public.cam_documentos(%L)', v_c1), ('select public.cam_guias_ligar(%L, false)', v_e1),
                 ('select public.cam_equipe_salvar(%L, ''[]'')', v_e1),
                 ('select public.cam_equipamento_salvar(%L, ''{"leve":true}'')', v_c1),
                 ('select public.cam_documento_lancar(%L, ''licenciamento'', ''{}'')', v_c1),
                 ('select public.cam_documento_registrar(%L, ''anulado'', ''{"motivo":"x"}'')', v_laudo)) as x(cmd, id);
  perform pg_temp.recusa(format('select public.cam_equipe_salvar(%L, %L)', v_e2,
    jsonb_build_array(jsonb_build_object('funcionario_id', v_tecnico, 'papel', 'tecnico'))), 'cadastro de funcionários',
    'pessoa de outra empresa não entra na equipe');
  r := public.cam_guias(v_e2, v_mes);
  perform pg_temp.confere(r -> 'caminhoes' = '[]'::jsonb and r ->> 'ligado' = 'false'
    and r::text !~ concat_ws('|', v_e1, v_c1, v_dirige, v_tecnico, v_guia, v_laudo), 'a outra empresa não vê nada desta');
  perform pg_temp.papel('service_role');
  r := public.cam_receber(v_cel, 0, jsonb_build_array(jsonb_build_object('id', v_intruso, 'tipo', 'guia',
    'dados', jsonb_set(v_registros #> '{1,dados}', '{caminhao_id}', to_jsonb(v_c2)))));
  perform pg_temp.papel('dono');
  perform pg_temp.confere(r #>> '{registros,0,separado}' = 'nao_entendido'
    and not exists (select 1 from public.cam_guia g where g.id = v_intruso or g.caminhao_id = v_c2),
    'o celular de uma empresa não manda guia do caminhão da outra');

  -- 9. desligar ------------------------------------------------------------------------------------------------------
  perform pg_temp.papel('authenticated', c_sst, v_e1);
  perform public.cam_guias_ligar(v_e1, false);
  perform pg_temp.papel('service_role');
  r := public.cam_baixar(v_cel);
  perform pg_temp.papel('dono');
  perform pg_temp.confere(r ->> 'guia' is null
    and (select count(*) = 1 and bool_and(a.id = v_defeito) from public._cam_abertos(v_e1, v_c1) a),
    'desligou: fecha o que é do Sistema e fica o defeito que a pessoa viu');
  perform pg_temp.confere((select bool_and(f.enviado_em is null and f.tentativas = 0 and f.reivindicado_em is null
                                           and f.telefone in ('31900000001','31900000002'))
                             from public.habilitacao_lembrete_fila f where f.empresa_id = v_e1)
    and not exists (select 1 from public.habilitacao_lembrete_fila f where f.empresa_id = v_e2),
    'nenhum aviso saiu: todos estão na fila, para os telefones inventados');

  -- a trava de sessão é a única coisa que passa pelo ROLLBACK: é por ela que o select do fim sabe que chegou até aqui
  perform pg_advisory_lock(1960199);
end;
$smoke$;

select current_setting('smoke.guias') || ' conferências' as passou;

rollback;

select case when not pg_advisory_unlock(1960199) then 'FALHOU: ver a mensagem acima'
            when exists (select 1 from public.empresa e where e.nome like 'SMOKE GUIAS %')
              or exists (select 1 from public.habilitacao_lembrete_fila f where f.usuario_email like 'smoke.guias.%')
              or exists (select 1 from public.cam_aparelho a where a.descricao = 'celular do smoke dos guias')
            then 'FALHOU: sobrou registro do teste'
            else 'ok' end as res;

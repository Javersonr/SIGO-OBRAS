-- ============================================================================
-- 0210: Campo, a ferramenta que precisa de manutenção entra na vistoria.
-- ============================================================================
-- Na vistoria das ferramentas, RUIM só sabia dizer que a ferramenta falta ou está com defeito. A que vai para o
-- almoxarifado para manutenção não tinha como ser dita, e nos dias seguintes a pergunta certa é se ela já voltou.
-- São duas respostas novas:
--   * "manutencao": precisa de manutenção, com o que a pessoa disse e a foto. Abre a pendência, como a que falta.
--   * "na_manutencao": ainda não voltou, sem texto nem foto. A pendência continua aberta, vista de novo, e mostra o que
--     foi dito antes. Se o escritório já tinha dito que consertou, abre outra, sem texto.
-- Para o celular e para as telas, a pendência é sempre "falta", "quebrada" ou "manutencao", nunca "na_manutencao".
-- Com uma só no caminhão, vale o que foi dito por último. Com várias iguais, a que precisa de manutenção é uma e o
-- RUIM de depois pode ser de outra: a pendência continua "manutencao" até fechar, com o que foi dito por último.
-- Vai junto um conserto: enquanto ninguém era marcado na lista das ferramentas, toda vistoria ficava como feita por
-- quem não está na lista. Agora só fica quando há alguém marcado e não é quem fez. As que já entraram não mudam.
-- As funções da 0196 e da 0199 que mudam são refeitas aqui, inteiras; a 0207 (vistoria dos laudos) não refaz nenhuma
-- delas. Reaplicou a 0196 ou a 0199? Reaplique esta depois.
-- ORDEM: antes do site novo. Sem ela, a vistoria com uma resposta nova não entra: fica separada para o gestor.
-- Rodar de novo não muda nada enquanto a 0211 não entrou. Com a 0211 já no banco, reaplique a 0211 logo depois desta:
-- ela refaz duas funções daqui (_cam_receber_vistoria e _cam_pendencias), e esta, sozinha, as devolve ao que eram antes
-- de existir envio. A ferramenta que está com o fornecedor deixaria de ser "manutencao" para o celular.
-- ============================================================================

begin;
-- trocar o check pede trava; sem ela em 10 s, desfaz tudo
set local lock_timeout = '10s';

alter table public.cam_vistoria_item
  drop constraint if exists cam_vistoria_item_resposta_check,
  add constraint cam_vistoria_item_resposta_check check (
    resposta in ('boa','falta','quebrada','manutencao','na_manutencao','sem_resposta'));

-- As ferramentas do caminhão são de quem tem papel na empresa: técnico, supervisor, engenheiro ou almoxarife. Enquanto
-- ninguém tem, vale quem trabalha nele.
create or replace function public._cam_receber_vistoria(p_envio public.cam_envio)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  d jsonb := p_envio.dados;
  v_caminhao uuid := public._cam_caminhao_do_envio(p_envio);
  v_de text := d ->> 'de';
  v_inicio timestamptz := public._cam_corrigir(d ->> 'inicio', p_envio.diferenca_relogio_s);
  v_fim timestamptz := case when d ->> 'fim' is not null
                            then public._cam_corrigir(d ->> 'fim', p_envio.diferenca_relogio_s) end;
  v_quando timestamptz := coalesce(v_fim, v_inicio);
  v_por record;
  i jsonb;
  f public.cam_ferramenta%rowtype;
  v_resp text;
  v_pend uuid;
begin
  if v_de is null or v_de not in ('caminhao','eletricista') then
    raise exception 'vistoria desconhecida';
  end if;
  select * into v_por from public._cam_feito_por(p_envio);
  insert into public.cam_vistoria (id, empresa_id, caminhao_id, de, dia, inicio, fim, terminado, feito_por_id,
    feito_por_nome, cpf_confere, celular_de_nome, aparelho_id, fora_da_lista, sem_internet, diferenca_relogio_s)
  values (p_envio.id, p_envio.empresa_id, v_caminhao, v_de, public._cam_dia(v_inicio), v_inicio, v_fim,
    coalesce((d ->> 'terminado')::boolean, false), v_por.id, v_por.nome, v_por.confere, v_por.celular_de,
    p_envio.aparelho_id,
    -- só está fora da lista quando há alguém nela e não é quem fez
    (select count(*) > 0 and count(*) filter (where x.funcionario_id = v_por.id) = 0
       from public.cam_pessoa x
      where x.empresa_id = p_envio.empresa_id and public._cam_vale(x)
        and case when v_de = 'eletricista' then x.papel = 'eletricista'
                 when exists (select 1 from public.cam_pessoa y where y.empresa_id = p_envio.empresa_id
                                 and y.papel in ('tecnico','supervisor','engenheiro','almoxarife')
                                 and public._cam_vale(y))
                   then x.papel in ('tecnico','supervisor','engenheiro','almoxarife')
                 else x.caminhao_id = v_caminhao end),
    coalesce((d ->> 'sem_internet')::boolean, false) or coalesce(now() - v_fim > interval '10 minutes', false),
    p_envio.diferenca_relogio_s);

  if jsonb_typeof(d -> 'itens') = 'array' then
    for i in select value from jsonb_array_elements(d -> 'itens') limit 500 loop
      v_resp := coalesce(i ->> 'resposta', 'sem_resposta');
      if v_resp not in ('boa','falta','quebrada','manutencao','na_manutencao','sem_resposta') then
        raise exception 'resposta desconhecida: %', left(v_resp, 40);
      end if;
      select * into f from public.cam_ferramenta x
       where x.id = public._cam_uuid(i ->> 'ferramenta_id') and x.empresa_id = p_envio.empresa_id;
      if not found then
        raise exception 'ferramenta desconhecida: %', left(coalesce(i ->> 'nome', ''), 60);
      end if;
      v_pend := null;
      if v_resp in ('falta','quebrada','manutencao','na_manutencao') then
        v_pend := public._cam_pendencia_achar(f.id, v_de, v_caminhao, v_por.id, v_quando);
        if v_pend is null then
          insert into public.cam_pendencia (empresa_id, ferramenta_id, de, caminhao_id, funcionario_id, em, dia)
          values (p_envio.empresa_id, f.id, v_de, v_caminhao, case when v_de = 'eletricista' then v_por.id end, v_quando,
            public._cam_dia(v_quando))
          returning id into v_pend;
          -- uma vistoria mais nova, que chegou antes, já disse que está boa
          insert into public.cam_pendencia_baixa (pendencia_id, empresa_id, como, vistoria_id, por_nome, em)
          select v_pend, p_envio.empresa_id, 'conferida', x.id, x.feito_por_nome, coalesce(x.fim, x.inicio)
            from public.cam_vistoria x join public.cam_vistoria_item y on y.vistoria_id = x.id
           where y.ferramenta_id = f.id and y.resposta = 'boa' and x.de = v_de and coalesce(x.fim, x.inicio) > v_quando
             and case v_de when 'caminhao' then x.caminhao_id = v_caminhao
                           else x.feito_por_id is not distinct from v_por.id end
           order by coalesce(x.fim, x.inicio) limit 1;
        end if;
      elsif v_resp = 'boa' then
        insert into public.cam_pendencia_baixa (pendencia_id, empresa_id, como, vistoria_id, por_nome, em)
        select p.id, p_envio.empresa_id, 'conferida', p_envio.id, v_por.nome, v_quando
          from public.cam_pendencia p
         where p.id = public._cam_pendencia_achar(f.id, v_de, v_caminhao, v_por.id, v_quando) and p.em < v_quando
           and not exists (select 1 from public.cam_pendencia_baixa b where b.pendencia_id = p.id)
           -- ficou ruim de novo numa vistoria mais nova, que chegou antes desta
           and not exists (select 1 from public.cam_vistoria_item y join public.cam_vistoria x on x.id = y.vistoria_id
                            where y.pendencia_id = p.id and coalesce(x.fim, x.inicio) > v_quando);
      end if;
      insert into public.cam_vistoria_item (vistoria_id, ferramenta_id, empresa_id, nome, quantidade, resposta, faltam,
        texto, pendencia_id)
      values (p_envio.id, f.id, p_envio.empresa_id, coalesce(public._cam_texto(i ->> 'nome', 60), f.nome),
        case when i ->> 'quantidade' ~ '^\d{1,3}$' then (i ->> 'quantidade')::integer
             when v_de = 'caminhao' then f.quantidade else f.quantidade_eletricista end,
        v_resp, case when v_resp = 'falta' and i ->> 'faltam' ~ '^\d{1,3}$' then (i ->> 'faltam')::integer end,
        public._cam_texto(i ->> 'texto'), v_pend)
      on conflict (vistoria_id, ferramenta_id) do nothing;
    end loop;
  end if;
  perform public._cam_arquivos_receber(p_envio, 'vistoria', p_envio.id, v_caminhao);
  return v_caminhao;
end;
$$;

-- As ferramentas que faltam, estão com defeito ou foram para a manutenção, e ninguém resolveu. A que saiu da lista, ou
-- que este caminhão não tem, não aparece. O que a pessoa disse vem da última vistoria que a encontrou ruim. "Ainda não
-- voltou" só conta como vista de novo: não apaga o que foi dito.
-- Com várias iguais, a que precisa de manutenção é uma e o RUIM de depois pode ser de outra: muda o que foi dito, e a
-- pendência continua sendo de manutenção até fechar. Se o RUIM de depois veio sem texto (a falta não tem), fica o que
-- foi dito por último da que precisa de manutenção: é o motivo que vai no papel do envio.
create or replace function public._cam_pendencias(p_empresa_id uuid)
returns table (id uuid, caminhao_id uuid, funcionario_id uuid, de text, ferramenta_id uuid, ferramenta text, foto_ref text,
  tipo text, faltam integer, texto text, por text, em timestamptz, visto_em timestamptz, vistoria_id uuid)
language sql stable security definer set search_path = public as $$
  select p.id, p.caminhao_id, p.funcionario_id, p.de, f.id, f.nome, f.foto_ref,
         case when u.resposta = 'na_manutencao' or (u.quantidade > 1 and u.pediu_manutencao) then 'manutencao'
              else u.resposta end, u.faltam,
         case when u.quantidade > 1 and u.pediu_manutencao then coalesce(u.texto, u.da_manutencao) else u.texto end,
         u.feito_por_nome, p.em, u.quando, u.vistoria_id
    from public.cam_pendencia p join public.cam_ferramenta f on f.id = p.ferramenta_id
    left join public.cam_ferramenta_caminhao x on x.ferramenta_id = f.id and x.caminhao_id = p.caminhao_id
   cross join lateral (
     select i.resposta, i.faltam, i.texto, i.quantidade, v.feito_por_nome,
            max(coalesce(v.fim, v.inicio)) over () as quando,
            bool_or(i.resposta = 'manutencao') over () as pediu_manutencao, v.id as vistoria_id,
            first_value(i.texto) over (order by i.resposta = 'manutencao' desc, coalesce(v.fim, v.inicio) desc)
              as da_manutencao
       from public.cam_vistoria_item i join public.cam_vistoria v on v.id = i.vistoria_id
      where i.pendencia_id = p.id
      order by i.resposta = 'na_manutencao', coalesce(v.fim, v.inicio) desc limit 1) u
   where p.empresa_id = p_empresa_id and f.ativo
     and case p.de when 'caminhao' then f.caminhao and coalesce(x.quantidade, 1) > 0 else f.eletricista end
     and not exists (select 1 from public.cam_pendencia_baixa b where b.pendencia_id = p.id);
$$;

-- Uma vistoria em números. "manutencao" soma as duas respostas; "na_manutencao" diz quantas delas são "ainda não
-- voltou", para a tela separar a que precisa ir das que já estão com o fornecedor.
create or replace function public._cam_vistoria_json(p_vistoria_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', v.id, 'de', v.de, 'funcionario_id', v.feito_por_id, 'por', v.feito_por_nome,
           'cpf_confere', v.cpf_confere, 'celular_de', v.celular_de_nome, 'inicio', v.inicio, 'fim', v.fim,
           'em', coalesce(v.fim, v.inicio),
           'terminado', v.terminado, 'sem_internet', v.sem_internet, 'fora_da_lista', v.fora_da_lista,
           'total', i.total, 'boas', i.boas, 'faltando', i.faltando, 'quebradas', i.quebradas,
           'manutencao', i.manutencao, 'na_manutencao', i.na_manutencao, 'sem_resposta', i.sem_resposta,
           'fotos', a.fotos, 'fotos_chegaram', a.chegaram)
    from public.cam_vistoria v
   cross join lateral (
     select count(*) as total, count(*) filter (where x.resposta = 'boa') as boas,
            count(*) filter (where x.resposta = 'falta') as faltando,
            count(*) filter (where x.resposta = 'quebrada') as quebradas,
            count(*) filter (where x.resposta in ('manutencao','na_manutencao')) as manutencao,
            count(*) filter (where x.resposta = 'na_manutencao') as na_manutencao,
            count(*) filter (where x.resposta = 'sem_resposta') as sem_resposta
       from public.cam_vistoria_item x where x.vistoria_id = v.id) i
   cross join lateral (
     select count(*) as fotos, count(c.arquivo_id) as chegaram
       from public.cam_arquivo x left join public.cam_arquivo_chegada c on c.arquivo_id = x.id
      where x.registro_id = v.id and x.motivo is null and x.ponto not like 'audio%') a
   where v.id = p_vistoria_id;
$$;

-- O que está irregular. O tipo da ferramenta já resolvida segue a regra da que está aberta.
create or replace function public.cam_irregular(p_empresa_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public._cam_exigir(p_empresa_id, 'visualizar');
  return jsonb_build_object(
    'hoje', public._cam_hoje(), 'eu_decido', (public._cam_gestor(p_empresa_id)).id is not null,
    'posso_editar', public._cam_pode(p_empresa_id, 'editar'),
    'gestor', public._cam_decide_json(p_empresa_id, 'gestor') ->> 'nome',
    'substituto', public._cam_decide_json(p_empresa_id, 'substituto') ->> 'nome',
    'meu_email', public.current_user_email(),
    'problemas', (select coalesce(jsonb_agg(public._cam_problema_json(a.id)
                           || jsonb_build_object('arquivos', public._cam_arquivos_json(a.id))), '[]'::jsonb)
                    from public._cam_abertos(p_empresa_id) a),
    'ferramentas', (select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'caminhao_id', q.caminhao_id,
                       'caminhao', public._cam_apelido(q.caminhao_id), 'de', q.de, 'ferramenta_id', q.ferramenta_id,
                       'ferramenta', q.ferramenta, 'foto_ref', q.foto_ref,
                       'quem', (select f.nome_completo from public.funcionario f where f.id = q.funcionario_id),
                       'tipo', q.tipo, 'faltam', q.faltam, 'texto', q.texto, 'por', q.por, 'em', q.em, 'visto_em', q.visto_em,
                       -- quantas a lista pedia no dia: é quantas podem ir para o conserto
                       'quantidade', (select i.quantidade from public.cam_vistoria_item i
                                       where i.vistoria_id = q.vistoria_id and i.ferramenta_id = q.ferramenta_id),
                       'dias', public._cam_hoje() - public._cam_dia(q.em),
                       'arquivos', public._cam_arquivos_json(q.vistoria_id, q.ferramenta_id::text)
                                   || public._cam_arquivos_json(q.vistoria_id, 'audio:' || q.ferramenta_id::text))
                       order by q.em, q.ferramenta), '[]'::jsonb)
                      from public._cam_pendencias(p_empresa_id) q),
    'ferramentas_resolvidas', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'caminhao', public._cam_apelido(p.caminhao_id),
                       'de', p.de, 'ferramenta', f.nome,
                       'quem', (select g.nome_completo from public.funcionario g where g.id = p.funcionario_id),
                       'tipo', (select case when i.resposta = 'na_manutencao'
                                              or (i.quantidade > 1 and bool_or(i.resposta = 'manutencao') over ())
                                            then 'manutencao' else i.resposta end
                                  from public.cam_vistoria_item i join public.cam_vistoria v on v.id = i.vistoria_id
                                 where i.pendencia_id = p.id
                                 order by i.resposta = 'na_manutencao', coalesce(v.fim, v.inicio) desc limit 1),
                       'em', p.em, 'como', b.como, 'texto', b.texto, 'por', b.por_nome, 'resolvido_em', b.em)
                       order by b.em desc), '[]'::jsonb)
                      from public.cam_pendencia_baixa b join public.cam_pendencia p on p.id = b.pendencia_id
                      join public.cam_ferramenta f on f.id = p.ferramenta_id
                     where b.empresa_id = p_empresa_id and b.em >= now() - interval '7 days'),
    'trocados', (select coalesce(jsonb_agg(jsonb_build_object('caminhao', public._cam_apelido(k.caminhao_id),
                          'pergunta', split_part(i.pergunta, ':', 1), 'texto', i.texto, 'por', k.feito_por_nome,
                          'em', coalesce(k.fim, k.inicio), 'checklist_id', k.id,
                          'ainda_aberto', exists (select 1 from public._cam_abertos(p_empresa_id, k.caminhao_id) a
                                                   where a.item_chave = i.chave),
                          'arquivos', public._cam_arquivos_json(k.id, 'item:' || i.chave)) order by k.inicio desc), '[]'::jsonb)
                   from public.cam_checklist_item i join public.cam_checklist k on k.id = i.checklist_id
                  where i.empresa_id = p_empresa_id and i.trocou and k.dia >= public._cam_hoje() - 7),
    'separados', (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'tipo', e.tipo, 'motivo', e.separado,
                           'erro', e.erro, 'chegou_em', e.chegou_em, 'dados', e.dados - 'arquivos',
                           'caminhao', (select public._cam_apelido(c.id) from public.caminhao c
                                         where c.id = public._cam_uuid(e.dados ->> 'caminhao_id') and c.empresa_id = p_empresa_id),
                           'itens_ruins', (
                             select coalesce(jsonb_agg(jsonb_build_object('chave', x.chave,
                                      'nome', coalesce(public._cam_item(null, x.chave) ->> 'nome', x.chave))), '[]'::jsonb)
                               from (select i ->> 'chave' as chave
                                       from jsonb_array_elements(case when jsonb_typeof(e.dados -> 'itens') = 'array'
                                                                      then e.dados -> 'itens' else '[]'::jsonb end) i
                                      where e.tipo = 'checklist' and i ->> 'resposta' = 'problema'
                                     union all
                                     select coalesce(i ->> 'item', 'guia:' || (i ->> 'chave'))
                                       from jsonb_array_elements(case when jsonb_typeof(e.dados -> 'itens') = 'array'
                                                                      then e.dados -> 'itens' else '[]'::jsonb end) i
                                      where e.tipo = 'guia' and i ->> 'resposta' = 'nao_conforme'
                                     union all
                                     select e.dados ->> 'item' where e.tipo = 'problema') x
                              where x.chave is not null),
                           'celular_de', f.nome_completo, 'cancelado_em', a.cancelado_em, 'cancelado_motivo', a.cancelado_motivo,
                           'arquivos', public._cam_arquivos_json(e.id)) order by e.ordem), '[]'::jsonb)
                    from public.cam_envio e join public.cam_aparelho a on a.id = e.aparelho_id
                    join public.funcionario f on f.id = a.funcionario_id
                   where e.empresa_id = p_empresa_id and e.separado is not null
                     and not exists (select 1 from public.cam_envio_decisao d where d.envio_id = e.id)),
    'resolvidos', (select coalesce(jsonb_agg(public._cam_problema_json(q.id) order by q.em desc), '[]'::jsonb)
                     from (select p.id, s.fechado_em as em from public.cam_problema p
                            cross join lateral public._cam_situacao(p.id) s
                            where p.empresa_id = p_empresa_id and p.dia >= public._cam_hoje() - 60
                              and s.situacao = 'fechado' and s.decidido_em >= now() - interval '7 days'
                            order by s.fechado_em desc limit 20) q));
end;
$$;

-- As linhas da 0196 e, com os guias ligados e só para o gestor, as de 10 em diante: o que vence em 30, 15, 7, 3, 1 ou 0
-- dias, o guia do mês nos 7 últimos dias, o laudo sem a entrega ou sem a cópia e o que está vencido ou faltando.
create or replace function public._cam_avisos_tarde_empresa(p_empresa_id uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_hoje date := public._cam_hoje();
  g record;
  v_texto text;
  v_n integer := 0;
begin
  for g in select * from public.cam_pessoa x where x.empresa_id = p_empresa_id and x.papel in ('gestor','substituto')
              and x.telefone is not null and public._cam_vale(x) loop
    with p as (
      select (j ->> 'situacao') as situacao, (j ->> 'caminhao') || ', ' || lower(j ->> 'titulo') || ': '
               || left(public._cam_sem_repetir(j ->> 'titulo', j ->> 'texto'), 80) as nome,
             (j ->> 'data_limite')::date as limite, (j ->> 'parado')::boolean as parado, j ->> 'area_nome' as area,
             case when (j -> 'telefone' ->> 'quem_ativo')::boolean then j -> 'telefone' ->> 'quem_email' end as tel_email,
             j -> 'rodou' ->> 'texto' as rodou, j ->> 'origem' as origem,
             (j ->> 'caminhao_id')::uuid as caminhao_id
        from public._cam_abertos(p_empresa_id) a cross join lateral public._cam_problema_json(a.id) j
    ), cam as materialized (
      select f.caminhao_id as id, f.apelido from public.cam_ficha f join public.caminhao c on c.id = f.caminhao_id
       where f.empresa_id = p_empresa_id and f.no_checklist and f.sem_uso_desde is null and coalesce(c.ativo, true)
         and c.deleted_at is null and g.papel = 'gestor' and public._cam_guias_ligados(p_empresa_id)
    ), k as materialized (
      select c.id, c.apelido || ', ' || lower(k.nome) as nome, k.chave, k.situacao, k.vence, k.vence - v_hoje as dias,
             k.documento_id
        from cam c cross join lateral public._cam_controles(c.id) k where k.situacao in ('em_dia','vence')
    ), linhas(n, texto) as (
      select 1, 'Confirme a liberação por telefone. ' || p.nome from p
       where p.situacao = 'confirmar_telefone' and coalesce(p.tel_email, g.usuario_email) = g.usuario_email
      union all
      select 2, 'Falta decidir. ' || p.nome || case when p.parado then ' (' || p.area || ' parado)' else '' end from p
       where p.situacao = 'decidir' and p.origem <> 'documento' and g.papel = 'gestor'
      union all
      select 3, 'Passou da data (' || to_char(p.limite, 'DD/MM') || '). ' || p.nome from p
       where p.situacao = 'programada' and p.limite < v_hoje and g.papel = 'gestor'
      union all
      select 4, 'Vence ' || case when p.limite = v_hoje then 'hoje' else 'amanhã' end || '. ' || p.nome from p
       where p.situacao = 'programada' and p.limite between v_hoje and v_hoje + 1 and g.papel = 'gestor'
      union all
      select 5, 'Rodou sem liberação. ' || p.nome from p where p.rodou is not null and p.situacao <> 'confirmar_telefone' and g.papel = 'gestor'
      union all
      select 6, 'Ferramentas, ' || public._cam_apelido(q.caminhao_id) || ': ' || concat_ws(', ',
               case q.falta when 0 then null when 1 then 'falta 1' else 'faltam ' || q.falta end,
               case q.quebrada when 0 then null else q.quebrada || ' com defeito' end,
               case q.manutencao when 0 then null else q.manutencao || ' para manutenção' end) || '.'
        from (select x.caminhao_id, count(*) filter (where x.tipo = 'falta') as falta,
                     count(*) filter (where x.tipo = 'quebrada') as quebrada,
                     count(*) filter (where x.tipo = 'manutencao') as manutencao
                from public._cam_pendencias(p_empresa_id) x group by 1) q where g.papel = 'gestor'
      union all
      select 7, 'Fez o checklist sem estar na lista. ' || public._cam_apelido(k.caminhao_id) || ', ' || k.feito_por_nome
        from public.cam_checklist k where k.empresa_id = p_empresa_id and k.fora_da_lista and k.dia = v_hoje and g.papel = 'gestor'
      union all
      select distinct 8, 'O CPF digitado não confere. ' || public._cam_apelido(k.caminhao_id) || ', ' || k.feito_por_nome
        from (select x.caminhao_id, x.feito_por_nome from public.cam_checklist x
               where x.empresa_id = p_empresa_id and x.dia = v_hoje and x.cpf_confere is false
              union all
              select x.caminhao_id, x.feito_por_nome from public.cam_vistoria x
               where x.empresa_id = p_empresa_id and x.dia = v_hoje and x.cpf_confere is false) k where g.papel = 'gestor'
      union all
      select 9, count(*) || ' registro(s) separado(s) para você conferir.' from public.cam_envio e
       where e.empresa_id = p_empresa_id and e.separado is not null and g.papel = 'gestor'
         and not exists (select 1 from public.cam_envio_decisao d where d.envio_id = e.id) having count(*) > 0
      union all
      select 10, 'Vence ' || case k.dias when 0 then 'hoje' when 1 then 'amanhã' else 'em ' || k.dias || ' dias' end
               || ' (' || to_char(k.vence, 'DD/MM') || '). ' || k.nome || '.'
        from k where k.dias in (30, 15, 7, 3, 1, 0) and public._cam_documento_nome(k.chave) is not null
      union all
      select 11, 'Falta o guia do mês, até ' || to_char(m.ultimo, 'DD/MM') || '. ' || c.apelido || '.'
        from cam c cross join (select date_trunc('month', v_hoje)::date as mes,
                                      (date_trunc('month', v_hoje) + interval '1 month - 1 day')::date as ultimo) m
       where v_hoje > m.ultimo - 7 and public._cam_guia_vale(c.id, m.mes) is null
      union all
      select 12, 'Falta ' || concat_ws(' e ', case when not q.entrega then 'entregar à concessionária' end,
                                              case when not q.copia then 'pôr a cópia no caminhão' end)
               || '. ' || k.nome || '.'
        from k cross join lateral (select coalesce(bool_or(r.tipo = 'entrega'), false) as entrega,
                                          coalesce(bool_or(r.tipo = 'copia'), false) as copia
                                     from public.cam_documento_registro r where r.documento_id = k.documento_id) q
       where k.chave like 'laudo%' and not (q.entrega and q.copia)
      union all
      -- por último: estes também estão em Irregular, para onde vai o que não couber na mensagem; os de cima, não
      select 13, 'Laudos e datas. ' || p.nome || case when not p.parado then ''
               else ' (' || p.area || case when p.area like 'escada%' then ' parada' when p.area like '% e %' then ' parados'
                                           else ' parado' end || ')' end
        from p join cam c on c.id = p.caminhao_id where p.situacao = 'decidir' and p.origem = 'documento'
    )
    select public._cam_juntar(array_agg('• ' || l.texto order by l.n, l.texto), 1150) into v_texto from linhas l;
    if v_texto is not null and public._cam_enfileirar(p_empresa_id, g.usuario_email, g.telefone,
         'Caminhões, fim do dia ' || to_char(v_hoje, 'DD/MM') || E':\n' || v_texto || E'\n' || public._cam_link(p_empresa_id),
         'cam:tarde:' || g.id::text || ':' || v_hoje::text) then
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end;
$$;

notify pgrst, 'reload schema';

commit;

select 'ok' as res;

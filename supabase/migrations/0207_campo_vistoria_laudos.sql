-- 0207_campo_vistoria_laudos.sql
-- A vistoria só do que tem laudo, no celular: quantas ferramentas tem de cada uma e, de cada uma, a foto dela e a da
-- etiqueta do laudo; e o tacógrafo do caminhão, com a foto do certificado. Vale para o caminhão e para o estoque, que não é
-- de caminhão nenhum. É separada da vistoria de todo dia: não marca as ferramentas do caminhão como conferidas nem abre ou
-- fecha pendência. No escritório, quem confere lê a etiqueta na foto e escreve o número e o vencimento.
-- Só acrescenta: uma coluna, três tabelas, um tipo de registro e três funções da tela. Redefine cam_receber,
-- cam_ferramentas e cam_ferramentas_salvar (0196), _cam_processar e cam_baixar (0199).
begin;

-- Não fica esperando outra transação com a lista das ferramentas travada: desiste, e é só aplicar de novo.
set local lock_timeout = '10s';

-- ----------------------------------------------------------------------------
-- 1. As tabelas
-- ----------------------------------------------------------------------------
-- Tem laudo: entra na vistoria dos laudos, seja do caminhão, do eletricista ou só do estoque.
alter table public.cam_ferramenta add column if not exists laudo boolean not null default false;

-- Uma ferramenta de um lugar (ou o tacógrafo do caminhão), como a pessoa a viu. Vai uma por registro, assim que fica
-- pronta. A mesma refeita na mesma vistoria é outra linha: vale a última (ordem).
-- chave 'fecho' não é ferramenta: só diz que a pessoa terminou, quando a lista encolheu no meio e a última pronta saiu
-- sem esse aviso.
create table if not exists public.cam_laudo_item (
  id uuid primary key,
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  vistoria_id uuid not null,                     -- o mesmo em tudo o que foi visto na vez
  caminhao_id uuid references public.caminhao(id),   -- vazio = estoque
  ferramenta_id uuid references public.cam_ferramenta(id),   -- vazio = o que está em chave
  chave text not null,                           -- o número da ferramenta, 'tacografo' ou 'fecho'
  nome text not null,                            -- congelado: o que a pessoa leu
  quantas integer not null check (quantas between 0 and 999),   -- quantas ela achou; zero = não tem
  terminou boolean not null default false,       -- com esta, todas as da lista ficaram respondidas
  dia date not null,
  inicio timestamptz not null,
  fim timestamptz not null,
  feito_por_id uuid references public.funcionario(id),
  feito_por_nome text not null,
  cpf_confere boolean,
  celular_de_nome text,
  aparelho_id uuid references public.cam_aparelho(id),
  sem_internet boolean,
  diferenca_relogio_s integer,
  chegou_em timestamptz not null default now(),
  ordem bigint not null default nextval('public.cam_ordem_seq'),
  constraint cam_laudo_item_chave_chk check (case when ferramenta_id is null
    then (chave = 'tacografo' and caminhao_id is not null) or (chave = 'fecho' and terminou and quantas = 0)
    else chave = ferramenta_id::text end)
);
create index if not exists cam_laudo_item_empresa_idx on public.cam_laudo_item (empresa_id, dia desc);
create index if not exists cam_laudo_item_vistoria_idx
  on public.cam_laudo_item (vistoria_id, chave, ordem desc);

-- Cada uma delas. As fotos estão em cam_arquivo, com o registro_id da linha de cima e o n da unidade: ponto = a chave (a
-- foto dela), 'laudo:<chave>' (a da etiqueta) ou 'audio:<chave>' (o que a pessoa falou).
create table if not exists public.cam_laudo_unidade (
  laudo_id uuid not null references public.cam_laudo_item(id),
  n integer not null check (n between 1 and 999),
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  resposta text not null check (resposta in ('boa','ruim')),
  texto text,                                    -- o que aconteceu com a ruim
  primary key (laudo_id, n)
);

-- O que o escritório leu na foto da etiqueta. Só se acrescenta: vale a última (ordem).
create table if not exists public.cam_laudo_etiqueta (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  laudo_id uuid not null references public.cam_laudo_item(id),
  n integer not null,
  numero text,                                   -- como está escrito; vazio = não dá para ler
  vence_em date,
  por_nome text not null,
  por_email text,
  em timestamptz not null default now(),
  ordem bigint not null default nextval('public.cam_ordem_seq'),
  foreign key (laudo_id, n) references public.cam_laudo_unidade (laudo_id, n)
);
create index if not exists cam_laudo_etiqueta_idx on public.cam_laudo_etiqueta (laudo_id, n, ordem desc);

do $$
declare
  r record;
begin
  for r in select * from (values
    ('cam_laudo_item', array['caminhao_id:caminhao', 'ferramenta_id:cam_ferramenta', 'feito_por_id:funcionario',
                                   'aparelho_id:cam_aparelho']),
    ('cam_laudo_unidade', array['laudo_id:cam_laudo_item']),
    ('cam_laudo_etiqueta', array['laudo_id:cam_laudo_item'])
  ) as t(tabela, refs) loop
    execute format('drop trigger if exists referencias_da_empresa on public.%I', r.tabela);
    execute format(
      'create trigger referencias_da_empresa before insert or update on public.%I
         for each row execute function public.exigir_referencias_da_empresa(%s)',
      r.tabela, (select string_agg(quote_literal(x), ', ') from unnest(r.refs) x));
    execute format('drop trigger if exists cam_imutavel on public.%I', r.tabela);
    execute format('create trigger cam_imutavel before update or delete on public.%I
                      for each row execute function public.cam_imutavel()', r.tabela);
    execute format('drop trigger if exists cam_imutavel_truncate on public.%I', r.tabela);
    execute format('create trigger cam_imutavel_truncate before truncate on public.%I
                      for each statement execute function public.cam_imutavel()', r.tabela);
    execute format('alter table public.%I enable row level security', r.tabela);
    execute format('revoke all on public.%I from public, anon, authenticated', r.tabela);
    execute format('grant all on public.%I to service_role', r.tabela);
  end loop;
end $$;

comment on table public.cam_laudo_item is
  '0207: uma ferramenta com laudo, ou o tacógrafo, num caminhão ou no estoque (caminhao_id vazio), como foi visto. Vale a última por vistoria e chave.';
comment on table public.cam_laudo_etiqueta is
  '0207: o número e o vencimento que o escritório leu na foto da etiqueta. Só se acrescenta: vale a última.';

-- ----------------------------------------------------------------------------
-- 2. A chegada
-- ----------------------------------------------------------------------------
-- caminhao_id = 'estoque': não é de caminhão nenhum, e a função devolve vazio.
create or replace function public._cam_receber_laudo(p_envio public.cam_envio)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  d jsonb := p_envio.dados;
  v_vistoria uuid := public._cam_uuid(d ->> 'vistoria_id');
  v_caminhao uuid;
  v_inicio timestamptz := public._cam_corrigir(d ->> 'inicio', p_envio.diferenca_relogio_s);
  v_fim timestamptz := public._cam_corrigir(coalesce(d ->> 'fim', d ->> 'inicio'), p_envio.diferenca_relogio_s);
  v_por record;
  f public.cam_ferramenta%rowtype;
  v_fecho boolean := coalesce(d ->> 'chave' = 'fecho', false);
  u jsonb;
begin
  if d ->> 'caminhao_id' is distinct from 'estoque' then
    v_caminhao := public._cam_caminhao_do_envio(p_envio);
  end if;
  if v_vistoria is null then
    raise exception 'vistoria dos laudos sem número';
  end if;
  if v_fecho then
    f.nome := 'Fecho';
  elsif v_caminhao is not null and d ->> 'chave' = 'tacografo' then
    f.nome := 'Tacógrafo';
  else
    select * into f from public.cam_ferramenta x
     where x.id = public._cam_uuid(d ->> 'chave') and x.empresa_id = p_envio.empresa_id;
    if not found then
      raise exception 'ferramenta desconhecida: %', left(coalesce(d ->> 'nome', ''), 60);
    end if;
  end if;
  if coalesce(d ->> 'quantas', '') !~ '^\d{1,3}$' then
    raise exception 'quantidade inválida: %', left(coalesce(d ->> 'quantas', ''), 20);
  end if;
  select * into v_por from public._cam_feito_por(p_envio);

  insert into public.cam_laudo_item (id, empresa_id, vistoria_id, caminhao_id, ferramenta_id, chave, nome, quantas, terminou,
    dia, inicio, fim, feito_por_id, feito_por_nome, cpf_confere, celular_de_nome, aparelho_id, sem_internet,
    diferenca_relogio_s)
  values (p_envio.id, p_envio.empresa_id, v_vistoria, v_caminhao, f.id,
    case when v_fecho then 'fecho' else coalesce(f.id::text, 'tacografo') end,
    coalesce(public._cam_texto(d ->> 'nome', 60), f.nome), case when v_fecho then 0 else (d ->> 'quantas')::integer end,
    v_fecho or coalesce((d ->> 'terminou')::boolean, false), public._cam_dia(v_fim), v_inicio, v_fim,
    v_por.id, v_por.nome, v_por.confere, v_por.celular_de, p_envio.aparelho_id,
    coalesce((d ->> 'sem_internet')::boolean, false) or coalesce(now() - v_fim > interval '10 minutes', false),
    p_envio.diferenca_relogio_s);

  if not v_fecho and jsonb_typeof(d -> 'unidades') = 'array' then
    for u in select value from jsonb_array_elements(d -> 'unidades') limit 999 loop
      if coalesce(u ->> 'resposta', '') not in ('boa','ruim') then
        raise exception 'resposta desconhecida: %', left(coalesce(u ->> 'resposta', ''), 40);
      end if;
      insert into public.cam_laudo_unidade (laudo_id, n, empresa_id, resposta, texto)
      values (p_envio.id, (u ->> 'n')::integer, p_envio.empresa_id, u ->> 'resposta', public._cam_texto(u ->> 'texto'))
      on conflict (laudo_id, n) do nothing;
    end loop;
  end if;
  perform public._cam_arquivos_receber(p_envio, 'laudo', p_envio.id, v_caminhao);
  return v_caminhao;
end;
$$;

create or replace function public._cam_processar(p_envio public.cam_envio)
returns uuid language plpgsql security definer set search_path = public as $$
begin
  case p_envio.tipo
    when 'problema' then return public._cam_receber_problema(p_envio);
    when 'registro' then return public._cam_receber_registro(p_envio);
    when 'liberacao' then return public._cam_receber_liberacao(p_envio);
    when 'checklist' then return public._cam_receber_checklist(p_envio);
    when 'vistoria' then return public._cam_receber_vistoria(p_envio);
    when 'guia' then return public._cam_receber_guia(p_envio);
    when 'laudo' then return public._cam_receber_laudo(p_envio);
    else raise exception 'tipo de registro desconhecido: %', left(p_envio.tipo, 40);
  end case;
end;
$$;

-- Igual à da 0196, menos por aceitar o registro que não é de caminhão nenhum.
create or replace function public.cam_receber(p_aparelho_id uuid, p_diferenca_s integer, p_registros jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  a public.cam_aparelho%rowtype;
  e public.cam_envio%rowtype;
  r jsonb;
  v_antes uuid[];
  v_dados jsonb;
  v_quando timestamptz;
  v_saida jsonb := '[]'::jsonb;
  v_avisos jsonb;
  v_caminhoes uuid[] := '{}';
  v_caminhao uuid;
  v_dona uuid;
  v_msg text;
begin
  perform public._cam_exigir_servidor();
  select * into a from public.cam_aparelho where id = p_aparelho_id;
  if not found then
    raise exception 'celular não encontrado' using errcode = '42501';
  end if;
  if jsonb_typeof(p_registros) is distinct from 'array' or jsonb_array_length(p_registros) > 100 then
    raise exception 'lista de registros inválida' using errcode = '22023';
  end if;
  perform public._cam_trava(a.empresa_id);
  v_antes := public._cam_parados(a.empresa_id);

  for r in select value from jsonb_array_elements(p_registros) loop
    e := null;
    e.id := public._cam_uuid(r ->> 'id');
    if e.id is null then
      v_saida := v_saida || jsonb_build_object('id', r -> 'id', 'ok', false, 'motivo', 'sem_numero');
      continue;
    end if;
    select x.empresa_id into v_dona from public.cam_envio x where x.id = e.id;
    if found then
      v_saida := v_saida || case when v_dona = a.empresa_id
        then jsonb_build_object('id', e.id, 'ok', true, 'repetido', true)
        else jsonb_build_object('id', e.id, 'ok', false, 'motivo', 'numero_repetido') end;
      continue;
    end if;

    v_dados := case when jsonb_typeof(r -> 'dados') = 'object' then r -> 'dados' else '{}'::jsonb end;
    v_dados := public._cam_identificar(a.empresa_id, v_dados);
    e.empresa_id := a.empresa_id;
    e.aparelho_id := a.id;
    e.tipo := left(coalesce(r ->> 'tipo', '?'), 40);
    e.dados := v_dados;
    e.diferenca_relogio_s := p_diferenca_s;
    e.separado := null;
    e.erro := null;
    e.chegou_em := now();
    e.ordem := nextval('public.cam_ordem_seq');

    begin
      v_quando := public._cam_corrigir(coalesce(v_dados ->> 'feito_em', v_dados ->> 'fim', v_dados ->> 'inicio'), p_diferenca_s);
    exception when data_exception then
      v_quando := now();
    end;

    -- a hora é o celular que diz: de celular cancelado, liberação nenhuma solta o caminhão sem o gestor
    if a.cancelado_em is not null and (v_quando > a.cancelado_em or e.tipo = 'liberacao') then
      e.separado := 'celular_cancelado';
      insert into public.cam_envio select e.*;
    else
      begin
        insert into public.cam_envio select e.*;
        v_caminhao := public._cam_processar(e);
        if v_caminhao is not null and not (v_caminhao = any (v_caminhoes)) then   -- o do estoque vem vazio
          v_caminhoes := v_caminhoes || v_caminhao;
        end if;
      -- só erro de conteúdo separa o registro. Falta de trava, espaço ou memória sobe: o celular tenta de novo.
      exception when data_exception or integrity_constraint_violation or raise_exception or insufficient_privilege then
        get stacked diagnostics v_msg = message_text;
        e.separado := 'nao_entendido';
        e.erro := left(v_msg, 300);
        insert into public.cam_envio select e.*;
      end;
    end if;
    if e.separado is not null then
      perform public._cam_arquivos_receber(e, e.tipo, e.id, null);   -- as fotos dele também não se perdem
    end if;
    v_saida := v_saida || jsonb_strip_nulls(jsonb_build_object('id', e.id, 'ok', true, 'separado', e.separado));
  end loop;

  v_avisos := public._cam_avisar_mudancas(a.empresa_id, v_antes, true);
  return jsonb_build_object('registros', v_saida, 'avisos', v_avisos, 'agora', now(),
    'caminhoes', (select coalesce(jsonb_agg(public._cam_caminhao_json(x)), '[]'::jsonb)
                    from unnest(v_caminhoes) x));
end;
$$;

-- ----------------------------------------------------------------------------
-- 3. O que o celular baixa
-- ----------------------------------------------------------------------------
-- A última vistoria dos laudos terminada em cada lugar: { "<caminhão>": { por, em }, "estoque": { por, em } }
create or replace function public._cam_laudos_feitos(p_empresa_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(q.lugar, jsonb_build_object('por', q.feito_por_nome, 'em', q.fim)), '{}'::jsonb)
    from (select distinct on (x.caminhao_id) coalesce(x.caminhao_id::text, 'estoque') as lugar, x.feito_por_nome, x.fim
            from public.cam_laudo_item x where x.empresa_id = p_empresa_id and x.terminou
           order by x.caminhao_id, x.fim desc) q;
$$;

-- Igual à da 0199, com a marca do laudo em cada ferramenta e "laudos".
create or replace function public.cam_baixar(p_aparelho_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  a public.cam_aparelho%rowtype;
begin
  perform public._cam_exigir_servidor();
  select * into a from public.cam_aparelho where id = p_aparelho_id;
  if not found then
    return null;
  end if;
  if not exists (select 1 from public.cam_config c where c.empresa_id = a.empresa_id and c.ativo) then
    return jsonb_build_object('desligado', true, 'agora', now());
  end if;
  return jsonb_build_object(
    'agora', now(), 'hoje', public._cam_hoje(),
    'trabalha_hoje', public._cam_dia_de_trabalho(a.empresa_id, public._cam_hoje()),
    'empresa', (select jsonb_build_object('id', e.id, 'nome', coalesce(e.nome_fantasia, e.nome)) from public.empresa e where e.id = a.empresa_id),
    'gestor', public._cam_decide_json(a.empresa_id, 'gestor'),
    'substituto', public._cam_decide_json(a.empresa_id, 'substituto'),
    'avisos', public._cam_avisos_ligados(a.empresa_id),
    'modelo', (select jsonb_build_object('versao', m.versao, 'itens', m.itens)
                 from public.cam_checklist_modelo m order by m.versao desc limit 1),
    -- só os itens que a pessoa responde
    'guia', case when public._cam_guias_ligados(a.empresa_id) then (
      select jsonb_build_object('mes', to_char(public._cam_hoje(), 'YYYY-MM'),
               'ultimo_dia', (date_trunc('month', public._cam_hoje()) + interval '1 month - 1 day')::date,
               'versao', m.versao, 'lugares', m.lugares,
               'itens', (select jsonb_agg(i.item order by i.n) from jsonb_array_elements(m.itens) with ordinality i(item, n)
                          where i.item ? 'lugar'),
               'tecnicos', (select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'nome', f.nome_completo)
                                                      order by f.nome_completo), '[]'::jsonb)
                              from public.cam_pessoa x join public.funcionario f on f.id = x.funcionario_id
                             where x.empresa_id = a.empresa_id and x.papel = 'tecnico' and public._cam_vale(x)))
        from public.cam_guia_modelo m order by m.versao desc limit 1) end,
    -- foto = a versão da foto cadastrada: mudou, o celular baixa de novo (cam_ferramenta_fotos)
    'ferramentas', jsonb_build_object(
      'foto', (select g.foto_ferramentas from public.cam_config g where g.empresa_id = a.empresa_id),
      'itens', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'nome', x.nome, 'caminhao', x.caminhao,
                         'eletricista', x.eletricista, 'laudo', x.laudo, 'quantidade', x.quantidade,
                         'quantidade_eletricista', x.quantidade_eletricista, 'foto', left(md5(x.foto_ref), 12))
                         order by x.ordem, x.nome), '[]'::jsonb)
                  from public.cam_ferramenta x
                 where x.empresa_id = a.empresa_id and x.ativo and (x.caminhao or x.eletricista or x.laudo))),
    'laudos', jsonb_build_object('feitos', public._cam_laudos_feitos(a.empresa_id)),
    'caminhoes', (select coalesce(jsonb_agg(public._cam_caminhao_json(c.id) order by f.apelido, c.placa), '[]'::jsonb)
                    from public.cam_ficha f join public.caminhao c on c.id = f.caminhao_id
                   where f.empresa_id = a.empresa_id and f.no_checklist
                     and coalesce(c.ativo, true) and c.deleted_at is null));
end;
$$;

-- ----------------------------------------------------------------------------
-- 4. O escritório
-- ----------------------------------------------------------------------------
-- As linhas que valem de uma vistoria: a última de cada ferramenta e a do tacógrafo. O fecho não é ferramenta.
-- Sempre com a empresa: o número da vistoria nasce no celular e outra empresa pode mandar um igual.
create or replace function public._cam_laudo_valem(p_empresa_id uuid, p_vistoria_id uuid)
returns setof public.cam_laudo_item language sql stable security definer set search_path = public as $$
  select distinct on (x.chave) x.* from public.cam_laudo_item x
   where x.empresa_id = p_empresa_id and x.vistoria_id = p_vistoria_id and x.chave <> 'fecho'
   order by x.chave, x.ordem desc;
$$;

-- Cada uma das que valem, com o que o escritório leu na etiqueta. tem_etiqueta = a pessoa tirou a foto dela.
create or replace function public._cam_laudo_unidades(p_empresa_id uuid, p_vistoria_id uuid)
returns table (laudo_id uuid, n integer, resposta text, texto text, tem_etiqueta boolean, lida boolean, numero text,
  vence_em date, lida_por text, lida_em timestamptz)
language sql stable security definer set search_path = public as $$
  select u.laudo_id, u.n, u.resposta, u.texto,
         exists (select 1 from public.cam_arquivo a where a.registro_id = u.laudo_id and a.n = u.n and a.sha256 is not null
                                                       and a.ponto = 'laudo:' || l.chave),
         e.id is not null, e.numero, e.vence_em, e.por_nome, e.em
    from public._cam_laudo_valem(p_empresa_id, p_vistoria_id) l
    join public.cam_laudo_unidade u on u.laudo_id = l.id
    left join lateral (select x.* from public.cam_laudo_etiqueta x where x.laudo_id = u.laudo_id and x.n = u.n
                        order by x.ordem desc limit 1) e on true;
$$;

-- Uma vistoria em números. lugar = o caminhão, ou 'estoque'. Terminou = algum registro dela disse, ferramenta ou fecho.
create or replace function public._cam_laudo_json(p_empresa_id uuid, p_vistoria_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', p_vistoria_id, 'lugar', coalesce(v.caminhao_id::text, 'estoque'),
           'nome', coalesce(public._cam_apelido(v.caminhao_id), 'Estoque'),
           'placa', (select c.placa from public.caminhao c where c.id = v.caminhao_id),
           'por', v.feito_por_nome, 'cpf_confere', v.cpf_confere, 'celular_de', v.celular_de_nome,
           'inicio', v.inicio, 'fim', v.fim,
           'terminou', exists (select 1 from public.cam_laudo_item t
                                where t.empresa_id = p_empresa_id and t.vistoria_id = p_vistoria_id and t.terminou),
           'ferramentas', v.ferramentas, 'nao_tem', v.nao_tem,
           'pecas', u.pecas, 'ruins', u.ruins, 'sem_etiqueta', u.sem_etiqueta, 'lidas', u.lidas)
    from (select (array_agg(x.caminhao_id))[1] as caminhao_id, min(x.inicio) as inicio, max(x.fim) as fim,
                 count(*) as ferramentas, count(*) filter (where x.quantas = 0) as nao_tem,
                 (array_agg(x.feito_por_nome order by x.ordem desc))[1] as feito_por_nome,
                 (array_agg(x.cpf_confere order by x.ordem desc))[1] as cpf_confere,
                 (array_agg(x.celular_de_nome order by x.ordem desc))[1] as celular_de_nome
            from public._cam_laudo_valem(p_empresa_id, p_vistoria_id) x) v
   cross join (select count(*) as pecas, count(*) filter (where x.resposta = 'ruim') as ruins,
                      count(*) filter (where not x.tem_etiqueta) as sem_etiqueta, count(*) filter (where x.lida) as lidas
                 from public._cam_laudo_unidades(p_empresa_id, p_vistoria_id) x) u
   where v.ferramentas > 0;
$$;

-- As vistorias dos laudos, da mais nova para a mais velha.
create or replace function public.cam_laudos(p_empresa_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public._cam_exigir(p_empresa_id, 'visualizar');
  return jsonb_build_object(
    'posso_editar', public._cam_pode(p_empresa_id, 'editar'),
    'feitas', (select coalesce(jsonb_agg(public._cam_laudo_json(p_empresa_id, q.vistoria_id) order by q.fim desc), '[]'::jsonb)
                 from (select x.vistoria_id, max(x.fim) as fim from public.cam_laudo_item x
                        where x.empresa_id = p_empresa_id and x.chave <> 'fecho' group by 1 order by 2 desc limit 200) q));
end;
$$;

-- Uma vistoria inteira: cada ferramenta e o tacógrafo, cada unidade e as fotos (ponto e n, como em cam_laudo_unidade).
create or replace function public.cam_laudo_ver(p_vistoria_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_empresa uuid;
begin
  -- a da empresa de quem pede; o servidor e o suporte, sem empresa, pegam a primeira que chegou
  select x.empresa_id into v_empresa from public.cam_laudo_item x
   where x.vistoria_id = p_vistoria_id and x.chave <> 'fecho'
   order by (x.empresa_id = public.current_empresa_id()) desc nulls last, x.ordem limit 1;
  perform public.exigir_empresa_do_chamador(v_empresa, 'vistoria');
  perform public._cam_exigir(v_empresa, 'visualizar');
  return public._cam_laudo_json(v_empresa, p_vistoria_id) || jsonb_build_object(
    'posso_editar', public._cam_pode(v_empresa, 'editar'),
    'itens', (select coalesce(jsonb_agg(jsonb_build_object('laudo_id', l.id, 'chave', l.chave, 'nome', l.nome,
                       'nome_lista', f.nome_lista, 'foto_ref', f.foto_ref, 'quantas', l.quantas, 'em', l.fim,
                       'unidades', (select coalesce(jsonb_agg(to_jsonb(u) - 'laudo_id' order by u.n), '[]'::jsonb)
                                      from public._cam_laudo_unidades(v_empresa, p_vistoria_id) u where u.laudo_id = l.id),
                       'arquivos', public._cam_arquivos_json(l.id)) order by f.ordem nulls last, l.nome), '[]'::jsonb)
                from public._cam_laudo_valem(v_empresa, p_vistoria_id) l left join public.cam_ferramenta f on f.id = l.ferramenta_id));
end;
$$;

-- O que está escrito na etiqueta desta. Os dois vazios = não dá para ler.
create or replace function public.cam_laudo_anotar(p_laudo_id uuid, p_n integer, p_numero text, p_vence_em date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  u public.cam_laudo_unidade%rowtype;
  v record;
begin
  select * into u from public.cam_laudo_unidade x where x.laudo_id = p_laudo_id and x.n = p_n;
  perform public.exigir_empresa_do_chamador(u.empresa_id, 'ferramenta');
  perform public._cam_exigir(u.empresa_id, 'editar');
  if p_vence_em not between date '2000-01-01' and date '2100-12-31' then
    raise exception 'Confira o vencimento.';
  end if;
  select * into v from public._cam_quem(u.empresa_id);
  insert into public.cam_laudo_etiqueta (empresa_id, laudo_id, n, numero, vence_em, por_nome, por_email)
  values (u.empresa_id, u.laudo_id, u.n, public._cam_texto(p_numero, 60), p_vence_em, v.nome, v.email);
  return (select to_jsonb(x) - 'laudo_id' from public._cam_laudo_unidades(u.empresa_id,
            (select l.vistoria_id from public.cam_laudo_item l where l.id = u.laudo_id)) x
           where x.laudo_id = u.laudo_id and x.n = u.n);
end;
$$;

-- As duas do cadastro das ferramentas, iguais às da 0196, com a marca do laudo.
create or replace function public.cam_ferramentas(p_empresa_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public._cam_exigir(p_empresa_id, 'visualizar');
  return jsonb_build_object(
    'posso_editar', public._cam_pode(p_empresa_id, 'editar'),
    'foto', coalesce((select g.foto_ferramentas from public.cam_config g where g.empresa_id = p_empresa_id), 'todas'),
    'caminhoes', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'apelido', f.apelido) order by f.apelido, c.placa), '[]'::jsonb)
                    from public.cam_ficha f join public.caminhao c on c.id = f.caminhao_id
                   where f.empresa_id = p_empresa_id and f.no_checklist and coalesce(c.ativo, true) and c.deleted_at is null),
    'eletricistas', (select count(distinct x.funcionario_id) from public.cam_pessoa x
                      where x.empresa_id = p_empresa_id and x.papel = 'eletricista' and public._cam_vale(x)),
    'itens', (select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'nome', f.nome, 'nome_lista', f.nome_lista,
                       'caminhao', f.caminhao, 'eletricista', f.eletricista, 'laudo', f.laudo, 'quantidade', f.quantidade,
                       'quantidade_eletricista', f.quantidade_eletricista, 'foto_ref', f.foto_ref, 'ordem', f.ordem, 'ativo', f.ativo,
                       'por_caminhao', (select coalesce(jsonb_object_agg(x.caminhao_id, x.quantidade), '{}'::jsonb)
                                          from public.cam_ferramenta_caminhao x where x.ferramenta_id = f.id))
                       order by f.ordem, f.nome), '[]'::jsonb)
                from public.cam_ferramenta f where f.empresa_id = p_empresa_id));
end;
$$;

create or replace function public.cam_ferramentas_salvar(p_empresa_id uuid, p_itens jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  i jsonb;
  f public.cam_ferramenta%rowtype;
  v_quem record;
begin
  perform public._cam_exigir(p_empresa_id, 'editar');
  if jsonb_typeof(p_itens) is distinct from 'array' or jsonb_array_length(p_itens) > 400 then
    raise exception 'Lista de ferramentas inválida.';
  end if;
  select * into v_quem from public._cam_quem(p_empresa_id);
  for i in select value from jsonb_array_elements(p_itens) loop
    f := null;
    if i ->> 'id' is null then
      f.id := gen_random_uuid();
      f.caminhao := false;
      f.eletricista := false;
      f.laudo := false;
      f.quantidade := 1;
      f.quantidade_eletricista := 1;
      f.ordem := 0;
      f.ativo := true;
    else
      select * into f from public.cam_ferramenta x where x.id = public._cam_uuid(i ->> 'id') and x.empresa_id = p_empresa_id for update;
      if not found then
        raise exception 'Ferramenta não encontrada. Atualize a lista.';
      end if;
    end if;
    if i ? 'nome' then f.nome := public._cam_texto(i ->> 'nome', 60); end if;
    if i ? 'nome_lista' then f.nome_lista := public._cam_texto(i ->> 'nome_lista', 300); end if;
    if i ? 'caminhao' then f.caminhao := coalesce((i ->> 'caminhao')::boolean, false); end if;
    if i ? 'eletricista' then f.eletricista := coalesce((i ->> 'eletricista')::boolean, false); end if;
    if i ? 'laudo' then f.laudo := coalesce((i ->> 'laudo')::boolean, false); end if;
    if i ? 'quantidade' then f.quantidade := (i ->> 'quantidade')::numeric::integer; end if;
    if i ? 'quantidade_eletricista' then f.quantidade_eletricista := (i ->> 'quantidade_eletricista')::numeric::integer; end if;
    if i ? 'foto_ref' then f.foto_ref := nullif(i ->> 'foto_ref', ''); end if;
    if i ? 'ordem' then f.ordem := coalesce((i ->> 'ordem')::integer, 0); end if;
    if i ? 'ativo' then f.ativo := coalesce((i ->> 'ativo')::boolean, true); end if;
    if f.nome is null then
      raise exception 'Escreva o nome da ferramenta.';
    end if;
    if f.quantidade is null or f.quantidade not between 1 and 999 then
      raise exception '%: a quantidade no caminhão vai de 1 a 999.', f.nome;
    end if;
    if f.quantidade_eletricista is null or f.quantidade_eletricista not between 1 and 99 then
      raise exception '%: a quantidade de cada eletricista vai de 1 a 99.', f.nome;
    end if;
    if f.foto_ref is not null and f.foto_ref not like 'inspecoes/' || p_empresa_id::text || '/%' then
      raise exception 'Foto inválida.';
    end if;
    if f.ativo and exists (select 1 from public.cam_ferramenta x where x.empresa_id = p_empresa_id and x.ativo and x.id <> f.id
                              and lower(btrim(x.nome)) = lower(btrim(f.nome))) then
      raise exception 'Já existe uma ferramenta com o nome %.', f.nome;
    end if;
    insert into public.cam_ferramenta as t (id, empresa_id, nome, nome_lista, caminhao, eletricista, laudo, quantidade,
      quantidade_eletricista, foto_ref, ordem, ativo, alterado_por)
    values (f.id, p_empresa_id, f.nome, f.nome_lista, f.caminhao, f.eletricista, f.laudo, f.quantidade, f.quantidade_eletricista,
      f.foto_ref, f.ordem, f.ativo, v_quem.email)
    on conflict (id) do update set nome = excluded.nome, nome_lista = excluded.nome_lista, caminhao = excluded.caminhao,
      eletricista = excluded.eletricista, laudo = excluded.laudo, quantidade = excluded.quantidade,
      quantidade_eletricista = excluded.quantidade_eletricista, foto_ref = excluded.foto_ref, ordem = excluded.ordem,
      ativo = excluded.ativo, alterado_por = excluded.alterado_por;
    if jsonb_typeof(i -> 'por_caminhao') = 'object' then
      delete from public.cam_ferramenta_caminhao x where x.ferramenta_id = f.id;
      insert into public.cam_ferramenta_caminhao (ferramenta_id, caminhao_id, empresa_id, quantidade)
      select f.id, c.id, p_empresa_id, x.value::integer
        from jsonb_each_text(i -> 'por_caminhao') x join public.caminhao c on c.id = public._cam_uuid(x.key) and c.empresa_id = p_empresa_id
       where x.value ~ '^\d{1,3}$' and x.value::integer <> f.quantidade;
    end if;
  end loop;
  return public.cam_ferramentas(p_empresa_id);
end;
$$;

-- ----------------------------------------------------------------------------
-- 5. Quem executa cada função
-- ----------------------------------------------------------------------------
do $$
declare
  r record;
begin
  for r in select p.oid::regprocedure as f, p.proname as nome
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public'
              and p.proname in ('_cam_receber_laudo','_cam_laudos_feitos','_cam_laudo_valem','_cam_laudo_unidades',
                                '_cam_laudo_json','cam_laudos','cam_laudo_ver','cam_laudo_anotar') loop
    execute format('revoke all on function %s from public, anon, authenticated', r.f);
    execute format('grant execute on function %s to service_role', r.f);
    if r.nome in ('cam_laudos','cam_laudo_ver','cam_laudo_anotar') then
      execute format('grant execute on function %s to authenticated', r.f);
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';

commit;

select 'ok' as res;

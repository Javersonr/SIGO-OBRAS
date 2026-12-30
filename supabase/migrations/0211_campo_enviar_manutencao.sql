-- ============================================================================
-- 0211: Campo, enviar para manutenção: para quem foi, o que foi e o que voltou.
-- ============================================================================
-- A vistoria diz o que está ruim, e a ferramenta sai do caminhão sem ninguém anotar para onde foi. Agora o escritório
-- grava o envio, com número, e dele sai a lista que o fornecedor confere e assina. São três destinos:
--   * laboratorio: a ferramenta com o laudo vencido;
--   * conserto: a ferramenta quebrada ou que precisa de manutenção;
--   * oficina: os defeitos do próprio caminhão. A lista não para nem libera nada: quem decide continua sendo o gestor.
-- Vai também o que for escrito à mão. A ferramenta que falta não vai para lugar nenhum.
--
-- Enquanto a ferramenta está fora, a pendência dela é "manutencao", diga o que disser a última vistoria: o celular
-- pergunta "Já voltou da manutenção?" e o aviso das 17h10 conta certo. O que voltou bom ganha a baixa "consertou"; o que
-- voltou sem conserto continua na lista e pode ir de novo.
-- Quem encerra o envio é só o escritório, pelo Chegou ou pelo Cancelar. Nenhuma resposta do celular tira a ferramenta
-- dele: com alguma fora, o BOM da vistoria não fecha a pendência; e o que a equipe disser de ruim depois do envio
-- aparece nele e segura a pendência aberta quando as outras voltarem boas.
-- O fornecedor e o nome de cada linha ficam como saíram no papel, mesmo que o cadastro mude. Envio não se apaga:
-- cancela-se, com o motivo, enquanto nada voltou.
--
-- O fornecedor novo entra no cadastro na hora do envio. A migração, sozinha, não muda nenhum dado que já existia.
-- São quatro as funções que já existiam e são refeitas aqui, inteiras: _cam_pendencias (0210) e _cam_caminhao_json
-- (0199), para o celular e as telas saberem o que está fora; _cam_receber_vistoria (0210), porque é só aqui que se sabe
-- quantas estão fora na hora em que a vistoria chega; e cam_ferramenta_resolver (0196), que não vale para a que está
-- fora. Reaplicou a 0196, a 0199 ou a 0210? Reaplique esta depois: as duas primeiras também fecham para a tela as
-- funções novas, e a 0210 devolve a vistoria ao que era antes do envio.
-- ORDEM: depois da 0210 e antes do site novo. Sem ela, o site novo funciona sem os botões de enviar.
-- Rodar de novo não muda nada.
-- ============================================================================

begin;
-- as tabelas novas apontam para as que já existem, e isso pede trava nelas; sem ela em 10 s, desfaz tudo
set local lock_timeout = '10s';

-- ----------------------------------------------------------------------------
-- 1. O envio, o que foi nele e os arquivos que chegaram depois
-- ----------------------------------------------------------------------------
create table if not exists public.cam_manutencao (
  id uuid primary key,                           -- vem da tela: mandar de novo não cria outro
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  numero integer not null,                       -- 1, 2, 3... em cada empresa
  tipo text not null check (tipo in ('laboratorio','conserto','oficina')),
  caminhao_id uuid references public.caminhao(id),
  fornecedor_id uuid references public.fornecedor(id) on delete set null,
  fornecedor text not null,                      -- congelados: é o que saiu no papel
  fornecedor_telefone text,
  fornecedor_cnpj text,
  saiu_em date not null,
  volta_prevista date,
  observacao text,
  por_nome text not null,
  por_email text,
  em timestamptz not null default now(),
  voltou_em date,                                -- só na oficina: o dia em que o caminhão voltou
  voltou_por text,
  cancelado_em timestamptz,
  cancelado_por text,
  cancelado_motivo text,
  unique (empresa_id, numero),
  constraint cam_manutencao_caminhao_chk check ((tipo = 'oficina') = (caminhao_id is not null))
);

-- Uma linha da lista: a ferramenta da vistoria, o defeito do caminhão ou, sem nenhum dos dois, o que foi escrito à mão.
create table if not exists public.cam_manutencao_item (
  id uuid primary key default gen_random_uuid(),
  manutencao_id uuid not null references public.cam_manutencao(id),
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  ordem integer not null,
  pendencia_id uuid references public.cam_pendencia(id),
  problema_id uuid references public.cam_problema(id),
  nome text not null,
  caminhao text,                                 -- o apelido, congelado
  quantidade integer not null default 1 check (quantidade between 1 and 999),
  motivo text,
  serie text,
  vence text,                                    -- como sai no papel: "02/01/2027"
  boas integer not null default 0,               -- quantas voltaram, somando todas as vezes
  sem_conserto integer not null default 0,
  volta_texto text,
  volta_por text,                                -- a última vez que voltou alguma coisa
  volta_em timestamptz,
  constraint cam_manutencao_item_um_chk check (pendencia_id is null or problema_id is null),
  constraint cam_manutencao_item_volta_chk check (boas >= 0 and sem_conserto >= 0 and boas + sem_conserto <= quantidade)
);
create index if not exists cam_manutencao_item_idx on public.cam_manutencao_item (manutencao_id, ordem);
-- achar os envios de uma ferramenta ou de um defeito; e, em cada envio, uma vez só
create unique index if not exists cam_manutencao_item_pendencia_idx
  on public.cam_manutencao_item (pendencia_id, manutencao_id) where pendencia_id is not null;
create unique index if not exists cam_manutencao_item_problema_idx
  on public.cam_manutencao_item (problema_id, manutencao_id) where problema_id is not null;

-- O laudo novo, a nota ou a lista assinada.
create table if not exists public.cam_manutencao_arquivo (
  id uuid primary key default gen_random_uuid(),
  manutencao_id uuid not null references public.cam_manutencao(id),
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  ref text not null,                             -- bucket/caminho, nunca URL assinada
  nome text not null,
  por_nome text not null,
  por_email text,
  em timestamptz not null default now(),
  unique (manutencao_id, ref),
  constraint cam_manutencao_arquivo_ref_chk check (ref like 'laudos/' || empresa_id::text || '/%')
);

-- Travas, como na seção 5 da 0196: referência da mesma empresa, nada se apaga e sem acesso direto.
do $$
declare
  r record;
begin
  for r in select * from (values
    ('cam_manutencao', array['caminhao_id:caminhao', 'fornecedor_id:fornecedor']),
    ('cam_manutencao_item', array['manutencao_id:cam_manutencao', 'pendencia_id:cam_pendencia', 'problema_id:cam_problema']),
    ('cam_manutencao_arquivo', array['manutencao_id:cam_manutencao'])
  ) as t(tabela, refs) loop
    execute format('drop trigger if exists referencias_da_empresa on public.%I', r.tabela);
    execute format(
      'create trigger referencias_da_empresa before insert or update on public.%I
         for each row execute function public.exigir_referencias_da_empresa(%s)',
      r.tabela, (select string_agg(quote_literal(x), ', ') from unnest(r.refs) x));
    execute format('drop trigger if exists cam_imutavel on public.%I', r.tabela);
    execute format('create trigger cam_imutavel before delete on public.%I
                      for each row execute function public.cam_imutavel()', r.tabela);
    execute format('drop trigger if exists cam_imutavel_truncate on public.%I', r.tabela);
    execute format('create trigger cam_imutavel_truncate before truncate on public.%I
                      for each statement execute function public.cam_imutavel()', r.tabela);
    execute format('alter table public.%I enable row level security', r.tabela);
    execute format('revoke all on public.%I from public, anon, authenticated', r.tabela);
    execute format('grant all on public.%I to service_role', r.tabela);
  end loop;
end $$;

comment on table public.cam_manutencao is
  '0211: cada envio para laboratório, conserto ou oficina. Se está aberto é calculado por _cam_manutencao_aberta().';
comment on table public.cam_manutencao_item is
  '0211: o que foi em cada envio e quanto voltou. A situação da linha é calculada por _cam_manutencao_situacao().';

-- ----------------------------------------------------------------------------
-- 2. O que está fora
-- ----------------------------------------------------------------------------
-- fora | voltou | sem_conserto | resolvida | cancelado. A ferramenta só deixa de estar fora pelo Chegou ou pelo
-- Cancelar: a baixa da pendência (o Resolver da tela Irregular) não conta, senão o envio se encerra sozinho e o
-- escritório perde o que ficou com o fornecedor. Resolvida é só o defeito do caminhão que fechou por outro caminho (o
-- gestor registrou o conserto). O que não foi feito quando o caminhão voltou fica sem conserto.
create or replace function public._cam_manutencao_situacao(i public.cam_manutencao_item)
returns text language sql stable security definer set search_path = public as $$
  select case
           when m.cancelado_em is not null then 'cancelado'
           when i.boas = i.quantidade then 'voltou'
           when i.boas + i.sem_conserto = i.quantidade then 'sem_conserto'
           when (select s.situacao from public._cam_situacao(i.problema_id) s) = 'fechado' then 'resolvida'
           when m.voltou_em is not null then 'sem_conserto'
           else 'fora' end
    from public.cam_manutencao m where m.id = i.manutencao_id;
$$;

-- O da oficina só fecha quando o caminhão volta; os outros, quando não há mais nada fora.
create or replace function public._cam_manutencao_aberta(m public.cam_manutencao)
returns boolean language sql stable security definer set search_path = public as $$
  select m.cancelado_em is null and m.voltou_em is null
     and (m.tipo = 'oficina' or exists (select 1 from public.cam_manutencao_item i
                                         where i.manutencao_id = m.id and public._cam_manutencao_situacao(i) = 'fora'));
$$;

-- Quantas desta ferramenta estão fora, ou nulo.
create or replace function public._cam_pendencia_fora(p_pendencia_id uuid)
returns integer language sql stable security definer set search_path = public as $$
  select sum(i.quantidade - i.boas - i.sem_conserto)::integer
    from public.cam_manutencao_item i
   where i.pendencia_id = p_pendencia_id and public._cam_manutencao_situacao(i) = 'fora';
$$;

-- O que a equipe disse da ferramenta desde que ela entrou na lista, e se já foi arrumado. Quem arruma é o envio que voltou
-- todo bom: defeito, e não falta; só o que foi dito até a ferramenta sair; e no máximo um defeito por ferramenta que foi,
-- do último para trás, porque a equipe diz uma coisa por vez e pode haver outra ruim no caminhão. Quando foram todas,
-- arruma tudo o que foi dito antes. O escritório pode registrar a saída dias depois: por isso o dia em que ela saiu também
-- conta. A falta dita entre a saída e o registro é a da própria ferramenta. O conserto não renova laudo: o que venceu só o
-- laboratório arruma. "Venceu" é o que a tela também entende assim (destinoDe, em manutencao.js).
-- Recebe todas de uma vez: perguntar uma por uma, com muita vistoria, deixava a lista várias vezes mais lenta.
create or replace function public._cam_manutencao_avisos(p_pendencias uuid[])
returns table (pendencia_id uuid, resposta text, faltam integer, texto text, quantidade integer, por text,
  quando timestamptz, dia date, vistoria_id uuid, o_que text, arrumado boolean)
language sql stable security definer set search_path = public as $$
  select p.id, x.* from unnest(p_pendencias) p(id) cross join lateral (
    with a as (
      select i.resposta, i.faltam, i.texto, coalesce(i.quantidade, 1) as quantidade, v.feito_por_nome as por, q.quando,
             (q.quando at time zone 'America/Sao_Paulo')::date as dia, v.id as vistoria_id,
             coalesce(lower(i.texto), i.resposta) as o_que
        from public.cam_vistoria_item i join public.cam_vistoria v on v.id = i.vistoria_id
       cross join lateral (select coalesce(v.fim, v.inicio) as quando) q
       where i.pendencia_id = p.id
    ), e as (
      select k.id, m.em, m.saiu_em, m.tipo = 'conserto' as conserto, public._cam_dia(k.volta_em) as voltou,
             k.quantidade >= (select max(a.quantidade) from a) as todas,
             sum(k.quantidade) over (order by m.em, m.numero) as ate_aqui   -- com as dos envios de antes
        from public.cam_manutencao_item k join public.cam_manutencao m on m.id = k.manutencao_id
       where k.pendencia_id = p.id and k.boas = k.quantidade and m.cancelado_em is null
    ), d as (   -- os defeitos diferentes que a equipe disse até cada envio sair, do último para trás
      select e.id, a.o_que, count(*) over (partition by e.id order by max(a.quando) desc) as lugar
        from e join a on a.resposta in ('quebrada','manutencao') and a.quando <= e.em and a.dia <= e.saiu_em
                     and not (e.conserto and public.sem_acento(a.o_que) ~ '\mvenc')
       group by e.id, a.o_que
    )
    select a.*, exists (
             select 1 from e
              where a.quando <= e.em and (a.dia <= e.saiu_em or a.resposta = 'falta') and a.dia <= e.voltou
                and not (e.conserto and public.sem_acento(a.o_que) ~ '\mvenc')
                and (e.todas or a.resposta <> 'falta' and exists (
                  select 1 from d where d.id = e.id and d.o_que = a.o_que and d.lugar <= e.ate_aqui)))
      from a) x;
$$;

-- Voltou sem conserto, ou reprovada, e ninguém resolveu. Quem só olha não vê o que o laboratório viu, e o banco não sabe
-- qual das iguais foi de novo: só deixa de contar quando, depois, foram todas. A que o laboratório reprovou, só quando
-- foram todas a um laboratório: o conserto arruma, e não aprova.
create or replace function public._cam_manutencao_reprovada(p_pendencia_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.cam_manutencao_item k join public.cam_manutencao m on m.id = k.manutencao_id
     where k.pendencia_id = p_pendencia_id and k.sem_conserto > 0 and not exists (
       select 1 from public.cam_manutencao_item z join public.cam_manutencao n on n.id = z.manutencao_id
        where z.pendencia_id = p_pendencia_id and n.cancelado_em is null and (n.em, n.numero) > (m.em, m.numero)
          and (n.tipo = 'laboratorio' or m.tipo <> 'laboratorio')
          and z.quantidade >= (select max(coalesce(y.quantidade, 1)) from public.cam_vistoria_item y
                                where y.pendencia_id = p_pendencia_id)));
$$;

-- A da 0210, com duas diferenças: a que está fora é "manutencao"; e o que já foi arrumado só aparece quando não há outra
-- coisa. O que a pessoa disse e a foto continuam os da última vistoria que a encontrou ruim.
create or replace function public._cam_pendencias(p_empresa_id uuid)
returns table (id uuid, caminhao_id uuid, funcionario_id uuid, de text, ferramenta_id uuid, ferramenta text, foto_ref text,
  tipo text, faltam integer, texto text, por text, em timestamptz, visto_em timestamptz, vistoria_id uuid)
language sql stable security definer set search_path = public as $$
  select p.id, p.caminhao_id, p.funcionario_id, p.de, f.id, f.nome, f.foto_ref,
         case when u.resposta = 'na_manutencao' or (u.quantidade > 1 and u.pediu_manutencao)
                or exists (select 1 from public.cam_manutencao_item k
                            where k.pendencia_id = p.id and public._cam_manutencao_situacao(k) = 'fora') then 'manutencao'
              else u.resposta end, u.faltam,
         case when u.quantidade > 1 and u.pediu_manutencao then coalesce(u.texto, u.da_manutencao) else u.texto end,
         u.feito_por_nome, p.em, u.quando, u.vistoria_id
    from public.cam_pendencia p join public.cam_ferramenta f on f.id = p.ferramenta_id
    left join public.cam_ferramenta_caminhao x on x.ferramenta_id = f.id and x.caminhao_id = p.caminhao_id
    join (
     select distinct on (a.pendencia_id) a.pendencia_id, a.resposta, a.faltam, a.texto, a.quantidade,
            a.por as feito_por_nome, a.vistoria_id, max(a.quando) over (partition by a.pendencia_id) as quando,
            bool_or(a.resposta = 'manutencao' and not a.arrumado) over (partition by a.pendencia_id) as pediu_manutencao,
            first_value(a.texto) over (partition by a.pendencia_id
              order by a.resposta = 'manutencao' and not a.arrumado desc, a.quando desc) as da_manutencao
       from public._cam_manutencao_avisos(array(
              select z.id from public.cam_pendencia z where z.empresa_id = p_empresa_id
                 and not exists (select 1 from public.cam_pendencia_baixa b where b.pendencia_id = z.id))) a
      order by a.pendencia_id, a.resposta = 'na_manutencao', a.arrumado, a.quando desc) u on u.pendencia_id = p.id
   where p.empresa_id = p_empresa_id and f.ativo
     and case p.de when 'caminhao' then f.caminhao and coalesce(x.quantidade, 1) > 0 else f.eletricista end
     and not exists (select 1 from public.cam_pendencia_baixa b where b.pendencia_id = p.id);
$$;

-- A da 0199, com uma chave a mais em cada pendência: quantas estão fora.
create or replace function public._cam_caminhao_json(p_caminhao_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  with aberto as (
    select a.* from public.caminhao c cross join lateral public._cam_abertos(c.empresa_id, c.id) a
     where c.id = p_caminhao_id
  ), feito as (
    select c.* from public.cam_checklist c
     where c.caminhao_id = p_caminhao_id and c.dia = public._cam_hoje()
  ), eletricista as (
    select distinct x.funcionario_id as id from public.cam_pessoa x
     where x.caminhao_id = p_caminhao_id and x.papel = 'eletricista' and public._cam_vale(x)
  )
  select jsonb_build_object(
    'id', c.id, 'apelido', f.apelido, 'placa', c.placa, 'modelo', c.modelo, 'km_atual', c.km_atual,
    'km_dia', (select max(x.dia) from public.cam_checklist x where x.caminhao_id = c.id and x.km is not null),
    'tem_munck', f.tem_munck, 'tem_cesto', f.tem_cesto, 'tem_escada', f.tem_escada, 'tem_banheiro', f.tem_banheiro,
    'tem_tacografo', f.tem_tacografo, 'tem_cabine', f.tem_cabine, 'tem_controle_remoto', f.controle_remoto,
    'sem_uso', f.sem_uso_desde is not null, 'sem_uso_motivo', f.sem_uso_motivo,
    'abastecimento', public._cam_abastecimento_json(c.id),
    'equipe', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'nome', p.nome_completo, 'papeis', q.papeis,
                                'confere', public._cam_confere(p.id, p.cpf)) order by p.nome_completo), '[]'::jsonb)
                 from (select x.funcionario_id, jsonb_agg(x.papel order by x.papel) as papeis
                         from public.cam_pessoa x where x.empresa_id = c.empresa_id and public._cam_vale(x)
                          and (x.caminhao_id = c.id or x.papel in ('tecnico','supervisor','engenheiro','almoxarife'))
                        group by 1) q
                 join public.funcionario p on p.id = q.funcionario_id),
    'parado', jsonb_build_object(
      'caminhao', exists (select 1 from aberto a where a.parado and a.area = 'caminhao'),
      'munck', exists (select 1 from aberto a where a.parado and a.area = 'munck'),
      'escada', exists (select 1 from aberto a where a.parado and a.area = 'escada'),
      'cesto', exists (select 1 from aberto a where a.parado and a.area = 'cesto'),
      'escada_mao', exists (select 1 from aberto a where a.parado and a.area = 'escada_mao')),
    'guia', (select jsonb_build_object('por', g.feito_por_nome, 'em', coalesce(g.fim, g.inicio)) from public.cam_guia g
              where g.id = public._cam_guia_vale(c.id, date_trunc('month', public._cam_hoje())::date)),
    -- o e-mail do gestor não vai para o celular
    'problemas', (select coalesce(jsonb_agg(public._cam_problema_json(a.id) #- '{telefone,quem_email}'), '[]'::jsonb) from aberto a),
    'ferramentas_dif', (select coalesce(jsonb_object_agg(x.ferramenta_id, x.quantidade), '{}'::jsonb)
                          from public.cam_ferramenta_caminhao x where x.caminhao_id = c.id),
    -- as do caminhão e as de quem é eletricista nele, em qualquer caminhão que tenha aparecido
    'pendencias', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'ferramenta_id', p.ferramenta_id,
                            'funcionario_id', p.funcionario_id, 'de', p.de, 'tipo', p.tipo, 'em', p.em, 'por', p.por,
                            'fora', public._cam_pendencia_fora(p.id))), '[]'::jsonb)
                     from public._cam_pendencias(c.empresa_id) p
                    where case p.de when 'caminhao' then p.caminhao_id = c.id
                                    else p.funcionario_id in (select e.id from eletricista e) end),
    'hoje', jsonb_build_object(
      'motorista', (select jsonb_build_object('id', x.id, 'por', x.feito_por_nome, 'em', coalesce(x.fim, x.inicio),
                             'resposta', x.resposta, 'opera_tambem', x.opera_tambem)
                      from feito x where x.parte = 'motorista' and x.terminado order by x.inicio desc limit 1),
      'munck', (select jsonb_build_object('por', x.feito_por_nome, 'em', coalesce(x.fim, x.inicio))
                  from feito x where x.terminado and (x.parte = 'operador' or x.opera_tambem)
                 order by x.inicio desc limit 1),
      'ferramentas', (select public._cam_vistoria_json(x.id) from public.cam_vistoria x
                       where x.caminhao_id = c.id and x.de = 'caminhao' and x.dia = public._cam_hoje() and x.terminado
                       order by x.inicio desc limit 1),
      'eletricistas', (select coalesce(jsonb_agg(public._cam_vistoria_json(q.id)), '[]'::jsonb) from (
                         select distinct on (x.feito_por_id) x.id from public.cam_vistoria x
                          where x.empresa_id = c.empresa_id and x.de = 'eletricista' and x.dia = public._cam_hoje() and x.terminado
                            and x.feito_por_id in (select e.id from eletricista e)
                          order by x.feito_por_id, x.inicio desc) q)))
    from public.caminhao c join public.cam_ficha f on f.caminhao_id = c.id
   where c.id = p_caminhao_id;
$$;

-- A da 0210, com três diferenças, para a ferramenta que está com o fornecedor ou que voltou dele. O celular que não sabe
-- do envio (a página velha, ou a nova sem sinal) só tem BOM, FALTA e RUIM para dizer:
--   * BOM, com alguma fora, não fecha a pendência: é das que ficaram no caminhão, e quem encerra o envio é o
--     escritório. A resposta fica gravada como veio;
--   * BOM, quando alguma voltou sem conserto ou reprovada, também não fecha: a tela disse que ela fica na lista até
--     alguém resolver. Se foram todas de novo e voltaram boas, o BOM volta a fechar;
--   * FALTA, quando saíram todas, é gravada como "ainda não voltou": não é notícia, e o que foi dito antes continua.
--     Com só uma parte fora, fica como veio: não dá para saber se quem respondeu contou as que saíram.
-- É aqui, e não na 0210, porque só esta migração sabe quantas estão fora.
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
  v_quantas integer;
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
      v_quantas := case when i ->> 'quantidade' ~ '^\d{1,3}$' then (i ->> 'quantidade')::integer
                        when v_de = 'caminhao' then f.quantidade else f.quantidade_eletricista end;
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
        elsif v_resp = 'falta' and public._cam_pendencia_fora(v_pend) >= greatest(v_quantas, 1) then
          v_resp := 'na_manutencao';   -- saíram todas: falta porque está com o fornecedor
        end if;
      elsif v_resp = 'boa' then
        insert into public.cam_pendencia_baixa (pendencia_id, empresa_id, como, vistoria_id, por_nome, em)
        select p.id, p_envio.empresa_id, 'conferida', p_envio.id, v_por.nome, v_quando
          from public.cam_pendencia p
         where p.id = public._cam_pendencia_achar(f.id, v_de, v_caminhao, v_por.id, v_quando) and p.em < v_quando
           and not exists (select 1 from public.cam_pendencia_baixa b where b.pendencia_id = p.id)
           -- com alguma fora, ou sem conserto, só o escritório fecha
           and public._cam_pendencia_fora(p.id) is null and not public._cam_manutencao_reprovada(p.id)
           -- ficou ruim de novo numa vistoria mais nova, que chegou antes desta
           and not exists (select 1 from public.cam_vistoria_item y join public.cam_vistoria x on x.id = y.vistoria_id
                            where y.pendencia_id = p.id and coalesce(x.fim, x.inicio) > v_quando);
      end if;
      insert into public.cam_vistoria_item (vistoria_id, ferramenta_id, empresa_id, nome, quantidade, resposta, faltam,
        texto, pendencia_id)
      values (p_envio.id, f.id, p_envio.empresa_id, coalesce(public._cam_texto(i ->> 'nome', 60), f.nome), v_quantas,
        v_resp, case when v_resp = 'falta' and i ->> 'faltam' ~ '^\d{1,3}$' then (i ->> 'faltam')::integer end,
        public._cam_texto(i ->> 'texto'), v_pend)
      on conflict (vistoria_id, ferramenta_id) do nothing;
    end loop;
  end if;
  perform public._cam_arquivos_receber(p_envio, 'vistoria', p_envio.id, v_caminhao);
  return v_caminhao;
end;
$$;

-- A da 0196, com a trava da empresa e uma recusa a mais. A tela não mostra o Resolver na ferramenta que está fora, mas
-- uma tela aberta antes do envio mostra. Resolvida ali, a que voltasse reprovada não estaria mais na lista: quem diz
-- como ela ficou é o Chegou, ou o Cancelar.
create or replace function public.cam_ferramenta_resolver(p_pendencia_id uuid, p_como text, p_texto text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  q public.cam_pendencia%rowtype;
  v record;
  v_envio integer;
begin
  select * into q from public.cam_pendencia where id = p_pendencia_id;
  perform public.exigir_empresa_do_chamador(q.empresa_id, 'ferramenta');
  perform public._cam_exigir(q.empresa_id, 'editar');
  if p_como is null or p_como not in ('chegou_outra','consertou','apareceu','nao_precisa') then
    raise exception 'Escolha como foi resolvido.';
  end if;
  perform public._cam_trava(q.empresa_id);
  select m.numero into v_envio from public.cam_manutencao_item k join public.cam_manutencao m on m.id = k.manutencao_id
   where k.pendencia_id = q.id and public._cam_manutencao_situacao(k) = 'fora' limit 1;
  if found then
    raise exception 'Esta ferramenta foi para a manutenção no envio %. Atualize a lista.', v_envio;
  end if;
  select * into v from public._cam_quem(q.empresa_id);
  insert into public.cam_pendencia_baixa (pendencia_id, empresa_id, como, texto, por_nome, por_email)
  values (q.id, q.empresa_id, p_como, public._cam_texto(p_texto), v.nome, v.email)
  on conflict (pendencia_id) do nothing;
  if not found then
    raise exception 'Esta ferramenta já foi resolvida. Atualize a lista.';
  end if;
end;
$$;

-- ----------------------------------------------------------------------------
-- 3. As telas do escritório
-- ----------------------------------------------------------------------------
-- O envio inteiro, para a tela e para o papel. Em cada ferramenta da vistoria vai o que a equipe disse dela em vistoria
-- mais nova que o envio: "depois" é o ruim mais novo (falta, defeito ou precisa de manutenção; "ainda não voltou" não
-- conta) e "boa_em", a hora do BOM mais novo. Se a saída foi registrada dias depois, o defeito dito nesses dias também é
-- de depois. Nas outras linhas, os dois nulos.
create or replace function public._cam_manutencao_json(p_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', m.id, 'numero', m.numero, 'tipo', m.tipo, 'caminhao_id', m.caminhao_id,
    'caminhao', public._cam_apelido(m.caminhao_id), 'fornecedor_id', m.fornecedor_id, 'fornecedor', m.fornecedor,
    'fornecedor_telefone', m.fornecedor_telefone, 'fornecedor_cnpj', m.fornecedor_cnpj, 'saiu_em', m.saiu_em,
    'volta_prevista', m.volta_prevista, 'observacao', m.observacao, 'por', m.por_nome, 'em', m.em,
    'voltou_em', m.voltou_em, 'voltou_por', m.voltou_por, 'cancelado_em', m.cancelado_em,
    'cancelado_por', m.cancelado_por, 'cancelado_motivo', m.cancelado_motivo, 'aberto', public._cam_manutencao_aberta(m),
    'itens', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'pendencia_id', i.pendencia_id,
                       'problema_id', i.problema_id, 'nome', i.nome, 'caminhao', i.caminhao, 'quantidade', i.quantidade,
                       -- o eletricista dono dela: o nome se repete de um para outro
                       'quem', (select f.nome_completo from public.cam_pendencia p
                                  join public.funcionario f on f.id = p.funcionario_id where p.id = i.pendencia_id),
                       'motivo', i.motivo, 'serie', i.serie, 'vence', i.vence, 'boas', i.boas,
                       'sem_conserto', i.sem_conserto,
                       'fora', case s.situacao when 'fora' then i.quantidade - i.boas - i.sem_conserto else 0 end,
                       'situacao', s.situacao, 'volta_texto', i.volta_texto,
                       'depois', (select jsonb_build_object('tipo', y.resposta, 'faltam', y.faltam, 'texto', y.texto,
                                           'por', x.feito_por_nome, 'em', coalesce(x.fim, x.inicio))
                                    from public.cam_vistoria_item y join public.cam_vistoria x on x.id = y.vistoria_id
                                   where y.pendencia_id = i.pendencia_id and y.resposta in ('falta','quebrada','manutencao')
                                     and (coalesce(x.fim, x.inicio) > m.em or (y.resposta <> 'falta'
                                       and public._cam_dia(coalesce(x.fim, x.inicio)) > m.saiu_em))
                                   order by coalesce(x.fim, x.inicio) desc limit 1),
                       -- o BOM não aponta para a pendência: casa pela ferramenta e pelo dono, como a vistoria faz
                       'boa_em', (select max(coalesce(x.fim, x.inicio))
                                    from public.cam_pendencia p
                                    join public.cam_vistoria_item y on y.ferramenta_id = p.ferramenta_id
                                    join public.cam_vistoria x on x.id = y.vistoria_id
                                   where p.id = i.pendencia_id and y.resposta = 'boa' and x.de = p.de
                                     and coalesce(x.fim, x.inicio) > m.em
                                     and case p.de when 'caminhao' then x.caminhao_id = p.caminhao_id
                                                   else x.feito_por_id is not distinct from p.funcionario_id end))
                       order by i.ordem), '[]'::jsonb)
                from public.cam_manutencao_item i
               cross join lateral (select public._cam_manutencao_situacao(i) as situacao) s
               where i.manutencao_id = m.id),
    'arquivos', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'ref', a.ref, 'nome', a.nome,
                          'por', a.por_nome, 'em', a.em) order by a.em), '[]'::jsonb)
                   from public.cam_manutencao_arquivo a where a.manutencao_id = m.id))
    from public.cam_manutencao m where m.id = p_id;
$$;

-- Os abertos, do mais velho para o mais novo; depois os que acabaram nos últimos 90 dias, do último para trás, até 40.
-- Conta o dia em que acabou, e não o da saída: o laudo ainda pode chegar. Acabou quando foi cancelado, quando o caminhão
-- voltou ou quando a última linha voltou; o dia em que a ferramenta foi resolvida em Irregular não conta.
create or replace function public.cam_manutencoes(p_empresa_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public._cam_exigir(p_empresa_id, 'visualizar');
  return (
    with e as materialized (
      select m.id, m.numero, m.saiu_em, public._cam_manutencao_aberta(m) as aberto,
             coalesce(m.cancelado_em, m.voltou_em,
               (select max(i.volta_em) from public.cam_manutencao_item i where i.manutencao_id = m.id)) as acabou
        from public.cam_manutencao m where m.empresa_id = p_empresa_id
    ), acabados as (
      select * from e where not e.aberto and e.acabou > now() - interval '90 days'
       order by e.acabou desc, e.numero desc limit 40
    )
    select jsonb_build_object('hoje', public._cam_hoje(), 'posso_editar', public._cam_pode(p_empresa_id, 'editar'),
      'envios', (select coalesce(jsonb_agg(public._cam_manutencao_json(e.id) order by e.saiu_em, e.numero), '[]'::jsonb)
                   from e where e.aberto)
             || (select coalesce(jsonb_agg(public._cam_manutencao_json(a.id) order by a.acabou desc, a.numero desc),
                                 '[]'::jsonb) from acabados a)));
end;
$$;

-- p_dados: { id, tipo, caminhao_id, fornecedor_id ou fornecedor_novo { nome, telefone, cnpj }, saiu_em, volta_prevista,
-- observacao, itens [{ pendencia_id, problema_id ou nenhum, nome, quantidade, motivo, serie, vence }] }. A tela confere
-- quase tudo antes (manutencao.js).
create or replace function public.cam_manutencao_enviar(p_empresa_id uuid, p_dados jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  m public.cam_manutencao%rowtype;
  f public.fornecedor%rowtype;
  i record;
  v_quem record;
  v_dona uuid;
  v_hoje date := public._cam_hoje();
  v_linhas integer := case when jsonb_typeof(p_dados -> 'itens') = 'array' then jsonb_array_length(p_dados -> 'itens')
                           else 0 end;
  v_nome text := public._cam_texto(p_dados -> 'fornecedor_novo' ->> 'nome', 120);
  v_telefone text := public._cam_texto(p_dados -> 'fornecedor_novo' ->> 'telefone', 40);
  v_cnpj text := public._cam_texto(p_dados -> 'fornecedor_novo' ->> 'cnpj', 40);
  v_quantas integer;
  v_fora text;
begin
  perform public._cam_exigir(p_empresa_id, 'editar');
  -- antes de conferir: de dois envios ao mesmo tempo com a mesma ferramenta, só um passa
  perform public._cam_trava(p_empresa_id);
  m.id := public._cam_uuid(p_dados ->> 'id');
  select x.empresa_id into v_dona from public.cam_manutencao x where x.id = m.id;
  if v_dona = p_empresa_id then
    return public._cam_manutencao_json(m.id);   -- clique duplo, ou a internet caiu na volta
  elsif m.id is null or v_dona is not null then
    raise exception 'Não deu para gravar. Atualize a tela e tente de novo.';
  end if;

  m.tipo := p_dados ->> 'tipo';
  if m.tipo is null or m.tipo not in ('laboratorio','conserto','oficina') then
    raise exception 'Escolha para onde vai.';
  end if;
  if m.tipo = 'oficina' then
    select c.id into m.caminhao_id from public.caminhao c
     where c.id = public._cam_uuid(p_dados ->> 'caminhao_id') and c.empresa_id = p_empresa_id and c.deleted_at is null;
    if not found then
      raise exception 'Escolha o caminhão.';
    end if;
  end if;
  if v_linhas = 0 then
    raise exception '%', case m.tipo when 'oficina' then 'Marque pelo menos um defeito.'
                                     else 'Marque pelo menos uma ferramenta.' end;
  elsif v_linhas > 300 then
    raise exception 'Vão no máximo 300 de cada vez.';
  end if;
  m.saiu_em := coalesce(nullif(p_dados ->> 'saiu_em', '')::date, v_hoje);
  if m.saiu_em not between v_hoje - 30 and v_hoje then
    raise exception 'Confira o dia em que saiu: de % até hoje.', to_char(v_hoje - 30, 'DD/MM/YYYY');
  end if;
  m.volta_prevista := nullif(p_dados ->> 'volta_prevista', '')::date;
  if m.volta_prevista not between m.saiu_em and m.saiu_em + interval '1 year' then
    raise exception 'Confira o dia de voltar: de % até %.', to_char(m.saiu_em, 'DD/MM/YYYY'),
      to_char(m.saiu_em + interval '1 year', 'DD/MM/YYYY');
  end if;

  if nullif(p_dados ->> 'fornecedor_id', '') is not null then
    select * into f from public.fornecedor x
     where x.id = public._cam_uuid(p_dados ->> 'fornecedor_id') and x.empresa_id = p_empresa_id and x.deleted_at is null;
    if not found then
      raise exception 'Este fornecedor não está mais no cadastro. Escolha outro.';
    end if;
  elsif jsonb_typeof(p_dados -> 'fornecedor_novo') = 'object' then
    if v_nome is null then
      raise exception 'Escreva o nome do fornecedor.';
    end if;
    -- Pode já estar no cadastro: o CNPJ diz mais do que o nome. "mesmo" é sim, não, ou nulo quando falta o CNPJ de um
    -- dos dois, e só aí vale o nome: o mesmo nome com outro CNPJ é outra empresa, e entra no cadastro.
    -- O CNPJ pode ter letras: com o tamanho de um CNPJ, compara com elas, sem a pontuação e em maiúscula. O que não é um
    -- CNPJ inteiro (um CPF, "CNPJ:" na frente, "isento") vale só pelos algarismos.
    select x.* into f from public.fornecedor x
     cross join lateral (
       select case when count(k.limpo) = 2 then min(k.limpo) = max(k.limpo) end as mesmo
         from (values (x.cnpj), (v_cnpj)) t(cnpj)
        cross join lateral (select upper(regexp_replace(t.cnpj, '[^0-9A-Za-z]', '', 'g')) as letras) a
        cross join lateral (select case when a.letras ~ '^[0-9A-Z]{12}[0-9]{2}$' then a.letras
                                        else nullif(regexp_replace(t.cnpj, '\D', '', 'g'), '') end as limpo) k) n
     where x.empresa_id = p_empresa_id and x.deleted_at is null
       and (n.mesmo or (n.mesmo is null
                        and public.sem_acento(v_nome) in (public.sem_acento(public._cam_texto(x.nome_razao, 120)),
                                                          public.sem_acento(public._cam_texto(x.nome_fantasia, 120)))))
     order by n.mesmo is true desc, coalesce(x.ativo, true) desc, x.created_at limit 1;
    if found then   -- o que falta no cadastro sai no papel como foi escrito; o cadastro não muda
      f.telefone := coalesce(public._cam_texto(f.telefone), v_telefone);
      f.cnpj := coalesce(public._cam_texto(f.cnpj), v_cnpj);
    else
      insert into public.fornecedor (empresa_id, nome_razao, telefone, cnpj, ativo)
      values (p_empresa_id, v_nome, v_telefone, v_cnpj, true) returning * into f;
    end if;
  else
    raise exception 'Escolha para quem vai.';
  end if;

  select * into v_quem from public._cam_quem(p_empresa_id);
  select coalesce(max(x.numero), 0) + 1 into m.numero from public.cam_manutencao x where x.empresa_id = p_empresa_id;
  insert into public.cam_manutencao (id, empresa_id, numero, tipo, caminhao_id, fornecedor_id, fornecedor,
    fornecedor_telefone, fornecedor_cnpj, saiu_em, volta_prevista, observacao, por_nome, por_email)
  values (m.id, p_empresa_id, m.numero, m.tipo, m.caminhao_id, f.id,
    coalesce(public._cam_texto(f.nome_fantasia), public._cam_texto(f.nome_razao)), public._cam_texto(f.telefone),
    public._cam_texto(f.cnpj), m.saiu_em, m.volta_prevista, public._cam_texto(p_dados ->> 'observacao'), v_quem.nome,
    v_quem.email);

  -- A mesma ferramenta só está em um envio de cada vez. A folha pode ter ficado aberta enquanto outra pessoa enviava:
  -- diz todas de uma vez, para ninguém descobrir uma a cada tentativa.
  select string_agg(case q.n when 1 then q.nomes[1] || ' já está'
                             else array_to_string(q.nomes[1 : q.n - 1], ', ') || ' e ' || q.nomes[q.n] || ' já estão' end
                    || ' no envio ' || q.numero || '.', ' ' order by q.numero) into v_fora
    from (select e.numero, count(*)::integer as n, array_agg(x.nome order by x.ordem) as nomes
            from public.cam_manutencao_item x join public.cam_manutencao e on e.id = x.manutencao_id
           where x.empresa_id = p_empresa_id and public._cam_manutencao_situacao(x) = 'fora'
             and x.pendencia_id in (select public._cam_uuid(l ->> 'pendencia_id')
                                      from jsonb_array_elements(p_dados -> 'itens') l)
           group by e.numero) q;
  if v_fora is not null then
    raise exception '% Atualize a tela e confira.', v_fora;
  end if;

  for i in
    select x.linha, x.ordem, x.linha ->> 'pendencia_id' as pediu_pendencia, x.linha ->> 'problema_id' as pediu_problema,
           q.id as pendencia_id, q.tipo, q.caminhao_id, p.id as problema_id, t.texto,
           coalesce(q.ferramenta, case p.item_chave when 'dano' then t.texto else p.titulo end,
                    public._cam_texto(x.linha ->> 'nome', 60)) as nome,
           -- quantas a lista pedia no dia em que a ferramenta foi vista ruim: o número que a tela Irregular mostra
           (select y.quantidade from public.cam_vistoria_item y
             where y.vistoria_id = q.vistoria_id and y.ferramenta_id = q.ferramenta_id) as tem
      from jsonb_array_elements(p_dados -> 'itens') with ordinality x(linha, ordem)
      left join public._cam_pendencias(p_empresa_id) q on q.id = public._cam_uuid(x.linha ->> 'pendencia_id')
      left join public._cam_abertos(p_empresa_id, m.caminhao_id) a on a.id = public._cam_uuid(x.linha ->> 'problema_id')
      left join public.cam_problema p on p.id = a.id
     cross join lateral (select public._cam_problema_texto(p) as texto) t
     order by x.ordem
  loop
    if i.pediu_pendencia is not null and m.tipo = 'oficina' then
      raise exception 'Ferramenta vai para o laboratório ou para conserto.';
    elsif i.pediu_problema is not null and m.tipo <> 'oficina' then
      raise exception 'Defeito do caminhão vai para a oficina.';
    elsif i.pediu_pendencia is not null and i.pendencia_id is null then
      raise exception '% não está mais na lista. Atualize a tela.', coalesce(i.nome, 'Uma ferramenta');
    elsif i.pediu_problema is not null and i.problema_id is null then
      raise exception '% não está mais na lista deste caminhão. Atualize a tela.', coalesce(i.nome, 'Um defeito');
    elsif i.nome is null then
      raise exception '%', case m.tipo when 'oficina' then 'Escreva o que é para fazer.'
                                       else 'Escreva o nome da que você colocou.' end;
    elsif i.tipo = 'falta' then
      raise exception '% está faltando. Não dá para mandar.', i.nome;
    end if;
    -- o defeito é um só; as ferramentas e o que foi escrito à mão, quantos forem
    v_quantas := case when i.problema_id is not null then 1
                      else substring(coalesce(i.linha ->> 'quantidade', '1') from '^\d{1,3}$')::integer end;
    if coalesce(v_quantas, 0) = 0 then
      raise exception 'Escreva quantas vão: %.', i.nome;
    elsif v_quantas > i.tem then   -- só a ferramenta da vistoria tem teto: não sai mais do que o caminhão tem
      raise exception '%: aqui % %. Confira quantas vão.', i.nome, case i.tem when 1 then 'é' else 'são' end, i.tem;
    end if;
    insert into public.cam_manutencao_item (manutencao_id, empresa_id, ordem, pendencia_id, problema_id, nome, caminhao,
      quantidade, motivo, serie, vence)
    values (m.id, p_empresa_id, i.ordem, i.pendencia_id, i.problema_id, i.nome,
      public._cam_apelido(coalesce(m.caminhao_id, i.caminhao_id)), v_quantas,
      coalesce(i.texto, public._cam_texto(i.linha ->> 'motivo')), public._cam_texto(i.linha ->> 'serie'),
      public._cam_texto(i.linha ->> 'vence', 60))
    on conflict do nothing;
    if not found then
      raise exception '% está duas vezes na lista.', i.nome;
    end if;
  end loop;
  return public._cam_manutencao_json(m.id);
end;
$$;

-- O envio em que se vai mexer: confere de quem é e quem pode, espera a vez e só então lê como ele está.
create or replace function public._cam_manutencao_pegar(p_id uuid)
returns public.cam_manutencao language plpgsql security definer set search_path = public as $$
declare
  m public.cam_manutencao%rowtype;
begin
  select * into m from public.cam_manutencao where id = p_id;
  perform public.exigir_empresa_do_chamador(m.empresa_id, 'envio');
  perform public._cam_exigir(m.empresa_id, 'editar');
  perform public._cam_trava(m.empresa_id);
  select * into m from public.cam_manutencao where id = p_id;
  return m;
end;
$$;

-- p_dados: { dia, itens [{ id, fora, boas, sem_conserto, texto }], encerrar }. Os números somam ao que já tinha voltado.
-- encerrar: o caminhão voltou da oficina; nos outros não quer dizer nada. Com número, a linha traz o "fora" que a tela
-- mostrava nela: se já mudou, foi a mesma chamada de novo ou outra pessoa, e não soma outra vez. Sem ele, também não.
create or replace function public.cam_manutencao_voltou(p_manutencao_id uuid, p_dados jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  m public.cam_manutencao%rowtype := public._cam_manutencao_pegar(p_manutencao_id);
  i public.cam_manutencao_item%rowtype;
  l jsonb;
  v_quem record;
  v_dia date := coalesce(nullif(p_dados ->> 'dia', '')::date, public._cam_hoje());
  v_encerrar boolean := m.tipo = 'oficina' and coalesce((p_dados ->> 'encerrar')::boolean, false);
  v_boas integer;
  v_sem integer;
  v_ja boolean;            -- já tinha voltado alguma desta linha, em outra vez
  v_texto text;
  v_mudou boolean := v_encerrar;
begin
  if public._cam_manutencao_aberta(m) is not true then
    raise exception 'Este envio já foi encerrado. Atualize a lista.';
  end if;
  if v_dia not between m.saiu_em and public._cam_hoje() then
    raise exception 'Confira o dia em que voltou: de % até hoje.', to_char(m.saiu_em, 'DD/MM/YYYY');
  end if;
  select * into v_quem from public._cam_quem(m.empresa_id);
  for l in select value from jsonb_array_elements(case when jsonb_typeof(p_dados -> 'itens') = 'array'
                                                       then p_dados -> 'itens' else '[]'::jsonb end) loop
    select * into i from public.cam_manutencao_item x
     where x.manutencao_id = m.id and x.id = public._cam_uuid(l ->> 'id');
    if not found then
      raise exception 'Esta linha não é deste envio. Atualize a lista.';
    end if;
    v_boas := substring(coalesce(nullif(l ->> 'boas', ''), '0') from '^\d{1,3}$')::integer;
    v_sem := substring(coalesce(nullif(l ->> 'sem_conserto', ''), '0') from '^\d{1,3}$')::integer;
    v_texto := public._cam_texto(l ->> 'texto');
    if v_boas is null or v_sem is null then
      raise exception 'Confira quantas voltaram: %.', i.nome;
    end if;
    continue when v_boas + v_sem = 0 and v_texto is null;
    if v_boas + v_sem > 0 and i.problema_id is not null then
      raise exception 'Registre o conserto deste defeito.';
    elsif v_boas + v_sem > 0 and l ->> 'fora' is distinct from (i.quantidade - i.boas - i.sem_conserto)::text then
      raise exception 'Esta lista já mudou. Atualize e confira.';
    elsif i.boas + i.sem_conserto + v_boas + v_sem > i.quantidade then
      raise exception 'Voltou mais do que foi.';
    end if;
    v_ja := i.boas > 0;
    update public.cam_manutencao_item x
       set boas = x.boas + v_boas, sem_conserto = x.sem_conserto + v_sem,
           volta_texto = public._cam_texto(concat_ws('. ', x.volta_texto, v_texto)), volta_por = v_quem.nome,
           volta_em = case when v_dia = public._cam_hoje() then now()
                           else (v_dia + time '12:00') at time zone 'America/Sao_Paulo' end
     where x.id = i.id returning * into i;
    -- Voltaram todas boas: a ferramenta sai da lista, se não ficou reprovada nem aviso sem arrumar. Na dúvida, continua,
    -- e sai com o BOM da equipe ou com o Resolver. Um aviso de depois do envio não segura: o mesmo defeito, dito de novo
    -- enquanto a ferramenta ainda não tinha saído. Para ser isso, foram todas, voltaram de uma vez, ele foi dito antes do
    -- dia da volta, e ninguém tinha dito que ela não estava lá. O vencimento que volta do conserto segura sempre: o que
    -- já foi arrumado é o de outra, que passou pelo laboratório.
    -- Quantas o caminhão tem é a maior conta que a equipe viu: a lista pode ter mudado com elas fora. Só a linha que volta
    -- decide; escrever nela, não.
    if v_boas > 0 and i.pendencia_id is not null and i.boas = i.quantidade
       and not public._cam_manutencao_reprovada(i.pendencia_id)
       and not exists (
         with d as (
           select a.*, max(a.quantidade) over () <= i.quantidade as todas,
                  bool_or(a.resposta in ('falta','na_manutencao') and (a.quando > m.em or a.dia > m.saiu_em))
                    over (order by a.quando) as nao_estava
             from public._cam_manutencao_avisos(array[i.pendencia_id]) a)
         select 1 from d
          where d.resposta in ('falta','quebrada','manutencao') and not d.arrumado
            and not (d.resposta <> 'falta' and d.todas and not v_ja and d.dia < v_dia and not d.nao_estava
                     and not (m.tipo = 'conserto' and public.sem_acento(d.o_que) ~ '\mvenc')
                     and exists (select 1 from d z where z.o_que = d.o_que and z.arrumado))) then
      insert into public.cam_pendencia_baixa (pendencia_id, empresa_id, como, texto, por_nome, por_email)
      values (i.pendencia_id, m.empresa_id, 'consertou',
        public._cam_texto(concat_ws('. ', 'Voltou de ' || m.fornecedor || ', envio ' || m.numero, i.volta_texto)),
        v_quem.nome, v_quem.email)
      on conflict (pendencia_id) do nothing;   -- o escritório já tinha resolvido em Irregular
    end if;
    v_mudou := true;
  end loop;
  if not v_mudou then
    raise exception 'Diga quantas voltaram.';
  end if;
  if v_encerrar then
    update public.cam_manutencao set voltou_em = v_dia, voltou_por = v_quem.nome where id = m.id;
  end if;
  return public._cam_manutencao_json(m.id);
end;
$$;

-- Foi engano: as ferramentas voltam para a lista sozinhas.
create or replace function public.cam_manutencao_cancelar(p_manutencao_id uuid, p_motivo text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  m public.cam_manutencao%rowtype := public._cam_manutencao_pegar(p_manutencao_id);
  v_motivo text := public._cam_texto(p_motivo, 200);
begin
  if exists (select 1 from public.cam_manutencao_item i where i.manutencao_id = m.id and i.boas + i.sem_conserto > 0) then
    raise exception 'Já voltou alguma coisa deste envio.';
  elsif public._cam_manutencao_aberta(m) is not true then
    raise exception 'Este envio já foi encerrado. Atualize a lista.';
  elsif v_motivo is null then
    raise exception 'Escreva por que está cancelando.';
  end if;
  update public.cam_manutencao set cancelado_em = now(), cancelado_motivo = v_motivo,
         cancelado_por = (select q.nome from public._cam_quem(m.empresa_id) q)
   where id = m.id;
  return public._cam_manutencao_json(m.id);
end;
$$;

-- O laudo novo, a nota ou a lista assinada. Pode chegar depois de o envio encerrar.
create or replace function public.cam_manutencao_anexar(p_manutencao_id uuid, p_ref text, p_nome text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  m public.cam_manutencao%rowtype := public._cam_manutencao_pegar(p_manutencao_id);
begin
  if m.id is null or m.cancelado_em is not null then
    raise exception 'Este envio foi cancelado. Atualize a lista.';
  elsif coalesce(p_ref, '') not like 'laudos/' || m.empresa_id::text || '/%' then
    raise exception 'O arquivo não foi enviado para o lugar certo. Escolha de novo.';
  end if;
  insert into public.cam_manutencao_arquivo (manutencao_id, empresa_id, ref, nome, por_nome, por_email)
  select m.id, m.empresa_id, p_ref, coalesce(public._cam_texto(p_nome, 120), 'Arquivo'), q.nome, q.email
    from public._cam_quem(m.empresa_id) q
  on conflict (manutencao_id, ref) do nothing;
  return public._cam_manutencao_json(m.id);
end;
$$;

-- ----------------------------------------------------------------------------
-- 4. Quem executa cada função: função nova nasce aberta. As refeitas continuam como estavam.
-- ----------------------------------------------------------------------------
revoke all on function public._cam_manutencao_situacao(public.cam_manutencao_item),
  public._cam_manutencao_aberta(public.cam_manutencao), public._cam_pendencia_fora(uuid),
  public._cam_manutencao_avisos(uuid[]), public._cam_manutencao_reprovada(uuid), public._cam_manutencao_json(uuid),
  public._cam_manutencao_pegar(uuid), public.cam_manutencoes(uuid), public.cam_manutencao_enviar(uuid, jsonb),
  public.cam_manutencao_voltou(uuid, jsonb), public.cam_manutencao_cancelar(uuid, text),
  public.cam_manutencao_anexar(uuid, text, text) from public, anon, authenticated;
grant execute on function public._cam_manutencao_situacao(public.cam_manutencao_item),
  public._cam_manutencao_aberta(public.cam_manutencao), public._cam_pendencia_fora(uuid),
  public._cam_manutencao_avisos(uuid[]), public._cam_manutencao_reprovada(uuid), public._cam_manutencao_json(uuid),
  public._cam_manutencao_pegar(uuid) to service_role;
grant execute on function public.cam_manutencoes(uuid), public.cam_manutencao_enviar(uuid, jsonb),
  public.cam_manutencao_voltou(uuid, jsonb), public.cam_manutencao_cancelar(uuid, text),
  public.cam_manutencao_anexar(uuid, text, text) to authenticated, service_role;

notify pgrst, 'reload schema';

commit;

select 'ok' as res;

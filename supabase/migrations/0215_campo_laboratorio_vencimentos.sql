-- ============================================================================
-- 0215: Campo, mandar ao laboratório pela lista de vencimentos, e o laudo novo de volta no cadastro.
-- ============================================================================
-- O envio da 0211 só conhece a ferramenta que a equipe marcou na vistoria. As que vencem pelo cadastro do Ferramental, no
-- caminhão, no estoque ou com alguém, tinham de ser escritas à mão, e na volta ninguém mudava a data: a ferramenta
-- continuava vencida. Agora a linha pode ser uma peça do cadastro (cadastro_id):
--   * o nome, o lugar, o número de série e o vencimento são os do cadastro na hora da saída, e não os da tela;
--   * a peça só está em um envio de cada vez;
--   * depois que ela volta aprovada, o escritório escreve o número e o vencimento do laudo novo, que ficam no envio e
--     mudam o cadastro. O laudo pode chegar dias depois da ferramenta: por isso é outra função, e não o Chegou.
-- A peça que saiu não muda de situação no Ferramental, e a vistoria do celular não sabe dela: quem mostra é o escritório.
--
-- Só acrescenta colunas. São duas as funções da 0211 refeitas aqui, inteiras: _cam_manutencao_json e
-- cam_manutencao_enviar. Reaplicou a 0211? Reaplique esta depois.
-- ORDEM: antes do site novo. O site de antes continua funcionando com ela.
-- Rodar de novo não muda nada.
-- ============================================================================

begin;
-- a coluna nova aponta para o cadastro das ferramentas, e isso pede trava nele; sem ela em 10 s, desfaz tudo
set local lock_timeout = '10s';

-- ----------------------------------------------------------------------------
-- 1. A peça do cadastro e o laudo novo, na linha do envio
-- ----------------------------------------------------------------------------
alter table public.cam_manutencao_item
  -- a que for apagada de vez do cadastro não leva a linha: o nome e o número já estão nela
  add column if not exists cadastro_id uuid references public.ferramenta(id) on delete set null,
  add column if not exists laudo_numero text,
  add column if not exists laudo_vence date,
  add column if not exists laudo_por text,
  add column if not exists laudo_em timestamptz;

alter table public.cam_manutencao_item drop constraint if exists cam_manutencao_item_um_chk;
alter table public.cam_manutencao_item add constraint cam_manutencao_item_um_chk
  check (num_nonnulls(pendencia_id, problema_id, cadastro_id) <= 1);

-- achar os envios de uma peça; e, em cada envio, uma vez só
create unique index if not exists cam_manutencao_item_cadastro_idx
  on public.cam_manutencao_item (cadastro_id, manutencao_id) where cadastro_id is not null;

-- a da 0211, com a peça do cadastro: também tem de ser da mesma empresa
drop trigger if exists referencias_da_empresa on public.cam_manutencao_item;
create trigger referencias_da_empresa before insert or update on public.cam_manutencao_item
  for each row execute function public.exigir_referencias_da_empresa(
    'manutencao_id:cam_manutencao', 'pendencia_id:cam_pendencia', 'problema_id:cam_problema', 'cadastro_id:ferramenta');

-- ----------------------------------------------------------------------------
-- 2. O envio
-- ----------------------------------------------------------------------------
-- O caminhão em que a peça está, pela placa escrita no lugar dela, como a tela dos laudos faz (ondeEsta, em laudos.js).
-- O que não está no cadastro de caminhões vai pela placa. Fora de caminhão, nulo.
create or replace function public._cam_lugar_da_peca(p_empresa_id uuid, p_localizacao text)
returns text language sql stable security definer set search_path = public as $$
  select coalesce((select public._cam_apelido(c.id) from public.caminhao c
                    where c.empresa_id = p_empresa_id and c.deleted_at is null
                      and upper(regexp_replace(c.placa, '[^A-Za-z0-9]', '', 'g')) = p.placa
                    order by exists (select 1 from public.cam_ficha f where f.caminhao_id = c.id) desc, c.id limit 1),
                  p.placa)
    from (select upper(regexp_replace((regexp_match(p_localizacao, '\m[a-z]{3}[- ]?\d[a-z0-9]\d{2}\M', 'i'))[1],
                                      '[- ]', '', 'g')) as placa) p;
$$;

-- A da 0211, com a peça do cadastro: de quem ela está com, e o laudo novo.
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
                       'problema_id', i.problema_id, 'cadastro_id', i.cadastro_id, 'nome', i.nome, 'caminhao', i.caminhao,
                       'quantidade', i.quantidade, 'laudo_numero', i.laudo_numero, 'laudo_vence', i.laudo_vence,
                       -- o eletricista dono dela: o nome se repete de um para outro
                       'quem', (select f.nome_completo from public.cam_pendencia p
                                  join public.funcionario f on f.id = p.funcionario_id where p.id = i.pendencia_id),
                       -- com quem está a peça do cadastro que não é de caminhão
                       'com', (select public._cam_texto(k.funcionario_nome) from public.ferramenta k
                                where k.id = i.cadastro_id and k.funcionario_id is not null and i.caminhao is null),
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

-- A da 0211, com um tipo de linha a mais: cadastro_id, a peça do cadastro, só para o laboratório. Dela a tela manda só
-- isso e a quantidade; o resto sai do cadastro.
-- p_dados: { id, tipo, caminhao_id, fornecedor_id ou fornecedor_novo { nome, telefone, cnpj }, saiu_em, volta_prevista,
-- observacao, itens [{ pendencia_id, problema_id, cadastro_id ou nenhum, nome, quantidade, motivo, serie, vence }] }. A
-- tela confere quase tudo antes (manutencao.js).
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
    from (select z.numero, count(*)::integer as n, array_agg(z.nome order by z.ordem) as nomes
            from (select e.numero, x.nome, min(x.ordem) as ordem   -- várias peças do cadastro têm o mesmo nome
                    from public.cam_manutencao_item x join public.cam_manutencao e on e.id = x.manutencao_id
                   where x.empresa_id = p_empresa_id and public._cam_manutencao_situacao(x) = 'fora'
                     and (x.pendencia_id in (select public._cam_uuid(l ->> 'pendencia_id')
                                               from jsonb_array_elements(p_dados -> 'itens') l)
                       or x.cadastro_id in (select public._cam_uuid(l ->> 'cadastro_id')
                                              from jsonb_array_elements(p_dados -> 'itens') l))
                   group by e.numero, x.nome) z
           group by z.numero) q;
  if v_fora is not null then
    raise exception '% Atualize a tela e confira.', v_fora;
  end if;

  for i in
    select x.linha, x.ordem, x.linha ->> 'pendencia_id' as pediu_pendencia, x.linha ->> 'problema_id' as pediu_problema,
           x.linha ->> 'cadastro_id' as pediu_cadastro,
           q.id as pendencia_id, q.tipo, q.caminhao_id, p.id as problema_id, t.texto, k.id as cadastro_id,
           case when k.id is not null then public._cam_lugar_da_peca(p_empresa_id, k.localizacao) end as lugar,
           -- o papel e o registro levam o que o cadastro dizia na hora de sair
           public._cam_texto(k.numero_serie) as serie, 'Laudo ' || public._cam_texto(k.numero_laudo) as laudo,
           to_char(k.data_vencimento_laudo, 'DD/MM/YYYY') as vence,
           coalesce(q.ferramenta, case p.item_chave when 'dano' then t.texto else p.titulo end,
                    public._cam_texto(k.descricao, 120), public._cam_texto(x.linha ->> 'nome', 60)) as nome,
           -- Quantas a lista pedia no dia em que a ferramenta foi vista ruim: o número que a tela Irregular mostra.
           -- Na peça do cadastro, quantas ele diz que são; com zero, mas ali na mão, é uma, como no Ferramental.
           case when k.id is not null then greatest(1, ceil(coalesce(k.quantidade_estoque, 1)))::integer
                else (select y.quantidade from public.cam_vistoria_item y
                       where y.vistoria_id = q.vistoria_id and y.ferramenta_id = q.ferramenta_id) end as tem
      from jsonb_array_elements(p_dados -> 'itens') with ordinality x(linha, ordem)
      left join public._cam_pendencias(p_empresa_id) q on q.id = public._cam_uuid(x.linha ->> 'pendencia_id')
      left join public._cam_abertos(p_empresa_id, m.caminhao_id) a on a.id = public._cam_uuid(x.linha ->> 'problema_id')
      left join public.cam_problema p on p.id = a.id
      left join public.ferramenta k on k.id = public._cam_uuid(x.linha ->> 'cadastro_id')
            and k.empresa_id = p_empresa_id and k.deleted_at is null and k.ativo is distinct from false
            and k.status is distinct from 'Sucata'
     cross join lateral (select public._cam_problema_texto(p) as texto) t
     order by x.ordem
  loop
    if i.pediu_pendencia is not null and m.tipo = 'oficina' then
      raise exception 'Ferramenta vai para o laboratório ou para conserto.';
    elsif i.pediu_problema is not null and m.tipo <> 'oficina' then
      raise exception 'Defeito do caminhão vai para a oficina.';
    elsif i.pediu_cadastro is not null and m.tipo <> 'laboratorio' then
      raise exception 'Pela lista de vencimentos, só para o laboratório.';
    elsif i.pediu_cadastro is not null and i.cadastro_id is null then
      raise exception '% não está mais no cadastro. Atualize a tela.', coalesce(i.nome, 'Uma ferramenta');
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
    elsif v_quantas > i.tem then   -- a escrita à mão não tem teto
      raise exception '%: aqui % %. Confira quantas vão.', i.nome, case i.tem when 1 then 'é' else 'são' end, i.tem;
    end if;
    insert into public.cam_manutencao_item (manutencao_id, empresa_id, ordem, pendencia_id, problema_id, cadastro_id,
      nome, caminhao, quantidade, motivo, serie, vence)
    values (m.id, p_empresa_id, i.ordem, i.pendencia_id, i.problema_id, i.cadastro_id, i.nome,
      coalesce(i.lugar, public._cam_apelido(coalesce(m.caminhao_id, i.caminhao_id))), v_quantas,
      case when i.cadastro_id is not null then i.laudo
           else coalesce(i.texto, public._cam_texto(i.linha ->> 'motivo')) end,
      case when i.cadastro_id is not null then coalesce(i.serie, i.laudo)
           else public._cam_texto(i.linha ->> 'serie') end,
      case when i.cadastro_id is not null then i.vence else public._cam_texto(i.linha ->> 'vence', 60) end)
    on conflict do nothing;
    if not found then
      raise exception '% está duas vezes na lista.', i.nome;
    end if;
  end loop;
  return public._cam_manutencao_json(m.id);
end;
$$;

-- ----------------------------------------------------------------------------
-- 3. O laudo novo
-- ----------------------------------------------------------------------------
-- O laudo novo das que voltaram aprovadas: p_laudos é [{ id, numero, vence }], uma linha por peça. Fica no envio e muda o
-- cadastro. Sem número, o cadastro fica sem número: o antigo é do laudo que venceu, e está no envio. Escrever de novo
-- corrige, enquanto a peça não foi outra vez: aí o laudo que vale é o do envio mais novo.
create or replace function public.cam_manutencao_laudos(p_manutencao_id uuid, p_laudos jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  m public.cam_manutencao%rowtype := public._cam_manutencao_pegar(p_manutencao_id);
  i public.cam_manutencao_item%rowtype;
  l jsonb;
  v_quem record;
  v_vence date;
  v_numero text;
  v_outro integer;
  v_mudou boolean := false;
begin
  select * into v_quem from public._cam_quem(m.empresa_id);
  for l in select value from jsonb_array_elements(case when jsonb_typeof(p_laudos) = 'array' then p_laudos
                                                       else '[]'::jsonb end) loop
    select * into i from public.cam_manutencao_item x
     where x.manutencao_id = m.id and x.id = public._cam_uuid(l ->> 'id') and x.cadastro_id is not null;
    if not found then
      raise exception 'Esta linha não é deste envio. Atualize a lista.';
    elsif i.boas = 0 then
      raise exception '% ainda não voltou aprovada. Registre em Chegou.', i.nome;
    end if;
    v_vence := substring(l ->> 'vence' from '^\d{4}-\d{2}-\d{2}$')::date;
    if v_vence is null then
      raise exception 'Escreva o vencimento do laudo novo: %.', i.nome;
    elsif v_vence not between m.saiu_em + 1 and m.saiu_em + interval '10 years' then
      raise exception 'Confira o vencimento do laudo novo: %.', i.nome;
    end if;
    select n.numero into v_outro from public.cam_manutencao_item z join public.cam_manutencao n on n.id = z.manutencao_id
     where z.cadastro_id = i.cadastro_id and n.cancelado_em is null and (n.em, n.numero) > (m.em, m.numero)
     order by n.numero desc limit 1;
    if found then
      raise exception '% já foi de novo, no envio %. Escreva o laudo lá.', i.nome, v_outro;
    end if;
    v_numero := public._cam_texto(l ->> 'numero', 60);
    update public.cam_manutencao_item x
       set laudo_numero = v_numero, laudo_vence = v_vence, laudo_por = v_quem.nome, laudo_em = now() where x.id = i.id;
    update public.ferramenta k set numero_laudo = v_numero, data_vencimento_laudo = v_vence
     where k.id = i.cadastro_id and k.empresa_id = m.empresa_id;
    v_mudou := true;
  end loop;
  if not v_mudou then
    raise exception 'Escreva pelo menos um laudo novo.';
  end if;
  return public._cam_manutencao_json(m.id);
end;
$$;

-- ----------------------------------------------------------------------------
-- 4. Quem executa cada função: função nova nasce aberta. As refeitas continuam como estavam.
-- ----------------------------------------------------------------------------
revoke all on function public._cam_lugar_da_peca(uuid, text), public.cam_manutencao_laudos(uuid, jsonb)
  from public, anon, authenticated;
grant execute on function public._cam_lugar_da_peca(uuid, text) to service_role;
grant execute on function public.cam_manutencao_laudos(uuid, jsonb) to authenticated, service_role;

notify pgrst, 'reload schema';

commit;

select 'ok' as res;

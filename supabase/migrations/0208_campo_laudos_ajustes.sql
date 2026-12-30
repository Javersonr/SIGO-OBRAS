-- 0208_campo_laudos_ajustes.sql
-- Sete acertos na vistoria dos laudos (0207), achados ao conferir a tela do escritório. Três funções mudam, e nasce uma
-- de dentro, _cam_laudo_inteiro.
-- 1. _cam_laudo_json: "lidas" conta só a unidade lida que tem foto da etiqueta. Contava também a peça sem etiqueta em
--    que o escritório escreveu o número, e a lista dizia "Etiquetas lidas: 6 de 6" com uma etiqueta ainda por ler.
-- 2. _cam_laudo_json: três contas novas do que o escritório leu, para a lista mostrar sem abrir a vistoria: vencidas,
--    perto (vencem de hoje até daqui a 30 dias) e sem_data (tem número e não tem vencimento). O dia é o de Brasília.
-- 3. cam_laudo_anotar, unidade que não existe: quem usa a tela já recebia a recusa de quem pede a de outra empresa,
--    para ninguém descobrir o que existe. O servidor e o super administrador passavam pela trava e batiam num erro cru
--    do banco (empresa vazia na gravação). Agora a recusa é a mesma para todo mundo, com o mesmo código.
-- 4. cam_laudo_anotar, ferramenta refeita: se a equipe refaz a ferramenta no celular com a leitura aberta no
--    escritório, a anotação entrava no registro velho, que não vale mais, e a função devolvia vazio. Agora recusa antes
--    de gravar, com a frase que a tela mostra.
-- 5. cam_laudo_anotar, sem login: a conferência do login vem antes da busca. Hoje quem não entrou nem executa a função;
--    se um dia alguém abrir por engano, a recusa é uma só, exista ou não a unidade.
-- 6. cam_laudo_anotar, quem anotou: sem nome no cadastro da empresa, o banco guardava o e-mail no lugar do nome, e a
--    tela mostrava "Anotado por" com o e-mail a quem só vê. O suporte passa a sair "Suporte"; os outros, o que vem antes
--    do @. O e-mail inteiro continua guardado em por_email.
-- 7. cam_laudo_anotar, duas pessoas na mesma vistoria: a segunda gravava por cima do que a primeira tinha acabado de
--    ler, sem ver. A tela passa a dizer quais leituras da peça a pessoa já viu (p_conhecidas). Se a última é outra, nada
--    é gravado. O número de cada leitura nasce na tela (p_id): quando a resposta se perde, ela reconhece a que mandou.
--    Quem decide é o banco, na hora de gravar, e não a tela, que só sabe o que leu antes.
--    Devolve a vistoria inteira, como cam_laudo_ver, com `gravou`. cam_laudo_ver passa a dar o número da última leitura
--    de cada unidade (leitura).
-- O resto é o texto da 0207: permissões, limite da data e o que devolve.
-- A cam_laudo_anotar de quatro parâmetros sai: a tela que lê as etiquetas só entra no ar depois desta, e mais ninguém a
-- chama. Não cria nem altera tabela e não mexe em dado. Rodar de novo não muda nada. Reaplicou a 0207? Reaplique esta
-- depois. Desfazer: apagar a _cam_laudo_inteiro e a cam_laudo_anotar daqui, e as outras como estão na 0207.
begin;

-- Não fica esperando outra transação: desiste, e é só aplicar de novo.
set local lock_timeout = '10s';

-- Uma vistoria em números. lugar = o caminhão, ou 'estoque'. Terminou = algum registro dela disse, ferramenta ou fecho.
-- lidas = só das que têm foto da etiqueta: com pecas e sem_etiqueta, é a conta "Etiquetas lidas: 3 de 4" da lista.
-- vencidas, perto e sem_data = do que o escritório leu, com ou sem foto da etiqueta. Vence hoje ainda não venceu.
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
           'pecas', u.pecas, 'ruins', u.ruins, 'sem_etiqueta', u.sem_etiqueta, 'lidas', u.lidas,
           'vencidas', u.vencidas, 'perto', u.perto, 'sem_data', u.sem_data)
    from (select (array_agg(x.caminhao_id))[1] as caminhao_id, min(x.inicio) as inicio, max(x.fim) as fim,
                 count(*) as ferramentas, count(*) filter (where x.quantas = 0) as nao_tem,
                 (array_agg(x.feito_por_nome order by x.ordem desc))[1] as feito_por_nome,
                 (array_agg(x.cpf_confere order by x.ordem desc))[1] as cpf_confere,
                 (array_agg(x.celular_de_nome order by x.ordem desc))[1] as celular_de_nome
            from public._cam_laudo_valem(p_empresa_id, p_vistoria_id) x) v
   cross join (select count(*) as pecas, count(*) filter (where x.resposta = 'ruim') as ruins,
                      count(*) filter (where not x.tem_etiqueta) as sem_etiqueta,
                      count(*) filter (where x.lida and x.tem_etiqueta) as lidas,
                      count(*) filter (where x.vence_em < h.hoje) as vencidas,
                      count(*) filter (where x.vence_em between h.hoje and h.hoje + 30) as perto,
                      count(*) filter (where x.numero is not null and x.vence_em is null) as sem_data
                 from public._cam_laudo_unidades(p_empresa_id, p_vistoria_id) x
                cross join (select public._cam_hoje() as hoje) h) u
   where v.ferramentas > 0;
$$;

-- Uma vistoria inteira: cada ferramenta e o tacógrafo, cada unidade e as fotos (ponto e n, como em cam_laudo_unidade).
-- leitura = o número da última leitura da unidade; vazio = ninguém leu.
create or replace function public._cam_laudo_inteiro(p_empresa_id uuid, p_vistoria_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select public._cam_laudo_json(p_empresa_id, p_vistoria_id) || jsonb_build_object(
    'posso_editar', public._cam_pode(p_empresa_id, 'editar'),
    'itens', (select coalesce(jsonb_agg(jsonb_build_object('laudo_id', l.id, 'chave', l.chave, 'nome', l.nome,
                       'nome_lista', f.nome_lista, 'foto_ref', f.foto_ref, 'quantas', l.quantas, 'em', l.fim,
                       'unidades', (select coalesce(jsonb_agg((to_jsonb(u) - 'laudo_id') || jsonb_build_object('leitura',
                                             (select e.id from public.cam_laudo_etiqueta e
                                               where e.laudo_id = u.laudo_id and e.n = u.n order by e.ordem desc limit 1))
                                             order by u.n), '[]'::jsonb)
                                      from public._cam_laudo_unidades(p_empresa_id, p_vistoria_id) u where u.laudo_id = l.id),
                       'arquivos', public._cam_arquivos_json(l.id)) order by f.ordem nulls last, l.nome), '[]'::jsonb)
                from public._cam_laudo_valem(p_empresa_id, p_vistoria_id) l
                left join public.cam_ferramenta f on f.id = l.ferramenta_id));
$$;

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
  return public._cam_laudo_inteiro(v_empresa, p_vistoria_id);
end;
$$;

-- O que está escrito na etiqueta desta. Os dois vazios = não dá para ler. Só acrescenta: vale a última leitura.
-- p_id: o número desta leitura, feito na tela. p_conhecidas: as leituras desta unidade que a pessoa já viu, e as que a
-- tela já mandou; se a última não é uma delas, nada é gravado. Sem a lista, grava sem conferir.
drop function if exists public.cam_laudo_anotar(uuid, integer, text, date);
create or replace function public.cam_laudo_anotar(p_laudo_id uuid, p_n integer, p_numero text, p_vence_em date,
  p_id uuid default gen_random_uuid(), p_conhecidas uuid[] default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  u public.cam_laudo_unidade%rowtype;
  ultima public.cam_laudo_etiqueta%rowtype;
  v record;
  v_nome text;
  v_vistoria uuid;
  v_numero text := public._cam_texto(p_numero, 60);
  v_gravou boolean;
begin
  -- O login vem antes da busca: sem ele a recusa é "login obrigatório", exista ou não a unidade. Quem entrou passa aqui
  -- com a empresa do próprio token (sem empresa no token, a recusa já é a de baixo); a trava de verdade, com a empresa
  -- da unidade, vem depois da busca.
  perform public.exigir_empresa_do_chamador(public.current_empresa_id(), 'ferramenta');
  select * into u from public.cam_laudo_unidade x where x.laudo_id = p_laudo_id and x.n = p_n;
  -- Não existe: a mesma recusa de quem pede a de outra empresa (a frase e o código de exigir_empresa_do_chamador, 0110),
  -- também para o servidor e o super administrador, que passam por ela.
  if not found then
    raise exception 'Acesso negado: ferramenta de outra empresa' using errcode = '42501';
  end if;
  perform public.exigir_empresa_do_chamador(u.empresa_id, 'ferramenta');
  perform public._cam_exigir(u.empresa_id, 'editar');
  if p_vence_em not between date '2000-01-01' and date '2100-12-31' then
    raise exception 'Confira o vencimento.';
  end if;
  -- Uma de cada vez, e também com o que chega do celular: daqui para baixo se vê o que a outra pessoa acabou de gravar.
  perform public._cam_trava(u.empresa_id);
  -- A equipe refez a ferramenta: este registro não está mais entre os que valem (_cam_laudo_valem), e as fotos que o
  -- escritório está vendo são as velhas. Nada é gravado.
  select l.vistoria_id into v_vistoria from public.cam_laudo_item l where l.id = u.laudo_id;
  if not exists (select 1 from public._cam_laudo_valem(u.empresa_id, v_vistoria) x where x.id = u.laudo_id) then
    raise exception 'A equipe fez esta ferramenta de novo no celular. Feche e abra a vistoria para ver as fotos novas.';
  end if;
  select * into v from public._cam_quem(u.empresa_id);
  -- Sem nome no cadastro da empresa, _cam_quem devolve o e-mail no lugar do nome. Ele não vai para a tela: o suporte
  -- (super administrador) sai "Suporte"; os outros, o que vem antes do @.
  v_nome := v.nome;
  if position('@' in v_nome) > 0 then
    v_nome := case when public.current_user_is_super_admin() then 'Suporte'
                   else coalesce(public._cam_texto(split_part(v_nome, '@', 1), 60), 'Sem nome') end;
  end if;
  -- A última leitura desta segura a gravação quando a pessoa ainda não a viu, a não ser que diga o mesmo que se quer gravar.
  select * into ultima from public.cam_laudo_etiqueta x where x.laudo_id = u.laudo_id and x.n = u.n
   order by x.ordem desc limit 1;
  v_gravou := p_conhecidas is null or ultima.id is null or coalesce(ultima.id = any (p_conhecidas), false)
              or (ultima.numero is not distinct from v_numero and ultima.vence_em is not distinct from p_vence_em);
  if v_gravou then
    insert into public.cam_laudo_etiqueta (id, empresa_id, laudo_id, n, numero, vence_em, por_nome, por_email)
    values (p_id, u.empresa_id, u.laudo_id, u.n, v_numero, p_vence_em, v_nome, v.email)
    on conflict (id) do nothing; -- o navegador pode mandar o mesmo pedido duas vezes
  end if;
  return public._cam_laudo_inteiro(u.empresa_id, v_vistoria) || jsonb_build_object('gravou', v_gravou);
end;
$$;

-- Quem executa: como a 0207 deixou. As de dentro só o servidor; as da tela, quem está com a sessão aberta.
revoke all on function public._cam_laudo_json(uuid, uuid), public._cam_laudo_inteiro(uuid, uuid), public.cam_laudo_ver(uuid),
  public.cam_laudo_anotar(uuid, integer, text, date, uuid, uuid[]) from public, anon, authenticated;
grant execute on function public._cam_laudo_json(uuid, uuid), public._cam_laudo_inteiro(uuid, uuid) to service_role;
grant execute on function public.cam_laudo_ver(uuid), public.cam_laudo_anotar(uuid, integer, text, date, uuid, uuid[])
  to authenticated, service_role;

notify pgrst, 'reload schema';

commit;

select 'ok' as res;

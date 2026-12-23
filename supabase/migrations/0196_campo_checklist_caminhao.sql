-- ============================================================================
-- 0196 — Campo: checklist diário do caminhão, vistoria das ferramentas e decisão do gestor
-- ============================================================================
-- Por quê: hoje não há registro de quem conferiu o caminhão e as ferramentas antes de sair, do defeito achado nem de
-- quem mandou consertar. As telas antigas (inspecao_caminhao, 0008) quase não gravam e não têm item que impede a
-- saída, KM, foto com prova nem decisão. Esta migração guarda o checklist diário (feito no celular, com ou sem
-- internet), a vistoria diária das ferramentas do caminhão e de cada eletricista, o abastecimento com a média de km por
-- litro, a lista do que está irregular, a decisão do gestor (corretiva, programada ou "não é defeito") e o conserto.
--
-- Como funciona:
--   * O celular fala só com a Edge Function portal-campo, que fala com este banco só pelas funções cam_* marcadas
--     "só servidor". O escritório usa as funções cam_* liberadas para authenticated. NENHUMA tabela cam_ é lida ou
--     gravada direto pela API: RLS ligada, sem policy e sem privilégio para anon e authenticated.
--   * No campo a pessoa digita o nome, o CPF e a placa do caminhão (pedido do dono, 23/12/2026). A primeira entrada de
--     cada celular passa pelo banco: o link da equipe (cam_config.link) diz a empresa, o CPF diz a pessoa, e o aparelho
--     fica liberado (cam_aparelho). Nos outros dias o próprio celular reconhece a equipe, sem internet.
--   * O CPF digitado não fica em tabela nenhuma daqui: ao chegar, vira a pessoa do cadastro, a resposta se ele confere
--     e, quando é de outra pessoa, o nome dela (_cam_identificar).
--   * Cada registro nasce no celular com um número único (uuid). Chegou duas vezes, vale uma (cam_envio).
--   * O que veio do campo só se acrescenta: gatilho cam_imutavel recusa UPDATE e DELETE (a mesma saída de expurgo da
--     0135: set local sigo.permitir_expurgo = 'on').
--   * O servidor quase nunca recusa: registro que ele não entende, ou feito depois de o celular ser cancelado, fica
--     separado para o gestor ver (cam_envio.separado), em vez de se perder.
--   * "Parado" não é um campo que alguém marca: é calculado por _cam_situacao(), que percorre na ordem o problema, os
--     avisos, as decisões e os consertos.
--   * Só o gestor ou o substituto marcados em cam_pessoa decidem. Nem Admin nem super admin decide por eles.
--
-- Nasce desligado: cam_config.ativo = false em toda empresa. Enquanto estiver desligado, nada muda para ninguém e
-- nenhuma mensagem sai. As tarefas agendadas rodam e não acham empresa ligada.
--
-- O que NÃO faz: não altera dado de nenhuma tabela existente. De fora, as funções só gravam caminhao.km_atual (a KM
-- do checklist mais novo) e habilitacao_lembrete_fila (a fila de WhatsApp da 0160).
--
-- Só acrescenta. Idempotente. Spec: docs/superpowers/specs/2026-12-23-campo-checklist-caminhao-design.md
-- Testes (PGlite): supabase/tests/campo/
-- ============================================================================

begin;
-- a policy em storage.objects e as chaves estrangeiras pedem trava; sem ela em 10 s, desfaz tudo
set local lock_timeout = '10s';

-- ----------------------------------------------------------------------------
-- 1. Ordem de chegada, data de Brasília e a trava do que não muda
-- ----------------------------------------------------------------------------
-- Uma sequência só para tudo o que chega: diz o que veio antes sem depender do relógio de ninguém.
create sequence if not exists public.cam_ordem_seq;

create or replace function public._cam_dia(p_quando timestamptz)
returns date language sql stable set search_path = public as $$
  select (p_quando at time zone 'America/Sao_Paulo')::date;
$$;

create or replace function public._cam_hoje()
returns date language sql stable set search_path = public as $$
  select public._cam_dia(now());
$$;

-- "hoje às 7:05", "ontem às 7:04", "dia 20/12 às 7:00"
create or replace function public._cam_quando_texto(p_quando timestamptz)
returns text language sql stable set search_path = public as $$
  select case public._cam_hoje() - public._cam_dia(p_quando)
           when 0 then 'hoje' when 1 then 'ontem'
           else 'dia ' || to_char(p_quando at time zone 'America/Sao_Paulo', 'DD/MM') end
         || ' às ' || to_char(p_quando at time zone 'America/Sao_Paulo', 'FMHH24:MI');
$$;

-- A hora do celular corrigida pela diferença medida no contato. Diferença de até 2 minutos é atraso de rede: não
-- corrige, para dois registros seguidos não trocarem de ordem. Nunca passa da hora de chegada.
create or replace function public._cam_corrigir(p_quando text, p_diferenca_s integer)
returns timestamptz language plpgsql stable set search_path = public as $$
declare
  v timestamptz;
begin
  if nullif(btrim(coalesce(p_quando, '')), '') is null then
    return now();
  end if;
  v := p_quando::timestamptz;
  if not isfinite(v) then   -- "infinity" é data para o banco, e quebraria as contas de quem lê
    raise exception 'data inválida' using errcode = '22007';
  end if;
  if abs(coalesce(p_diferenca_s, 0)) > 120 then
    v := v + make_interval(secs => p_diferenca_s);
  end if;
  return least(v, now());
end;
$$;

create or replace function public._cam_texto(p_texto text, p_max integer default 500)
returns text language sql immutable set search_path = public as $$
  select nullif(left(btrim(regexp_replace(coalesce(p_texto, ''), '\s+', ' ', 'g')), p_max), '');
$$;

-- Só os algarismos, e nulo se não for um telefone. Dois números no mesmo campo do cadastro não servem: não dá para saber
-- qual é.
create or replace function public._cam_telefone(p_texto text)
returns text language sql immutable set search_path = public as $$
  select substring(regexp_replace(coalesce(p_texto, ''), '\D', '', 'g') from '^\d{10,13}$');
$$;

-- Os 11 algarismos de um CPF que existe, ou nulo. Cadastro que veio de planilha perde os zeros da frente.
create or replace function public._cam_cpf(p_texto text)
returns text language plpgsql immutable set search_path = public as $$
declare
  d text := regexp_replace(coalesce(p_texto, ''), '\D', '', 'g');
  v_soma integer;
begin
  if char_length(d) in (9, 10) then
    d := lpad(d, 11, '0');
  end if;
  if d !~ '^\d{11}$' or d ~ '^(\d)\1{10}$' then
    return null;
  end if;
  for n in 9..10 loop
    select sum(substr(d, i, 1)::integer * (n + 2 - i)) into v_soma from generate_series(1, n) i;
    if v_soma * 10 % 11 % 10 <> substr(d, n + 1, 1)::integer then
      return null;
    end if;
  end loop;
  return d;
end;
$$;

-- O nome digitado é o do cadastro? Basta uma palavra dele, sem acento, inteira ou só o começo (a partir de 3 letras).
-- A mesma conta de mesmoNome() na página (campo/nucleo/pessoa.js).
create or replace function public._cam_palavras(p_nome text)
returns text[] language sql immutable set search_path = public as $$
  select array_remove(regexp_split_to_array(translate(lower(coalesce(p_nome, '')),
    'áàâãäéèêëíìîïóòôõöúùûüçñ', 'aaaaaeeeeiiiiooooouuuucn'), '[^a-z]+'), '');
$$;

create or replace function public._cam_mesmo_nome(p_digitado text, p_cadastro text)
returns boolean language sql immutable set search_path = public as $$
  select exists (select 1 from unnest(public._cam_palavras(p_digitado)) d, unnest(public._cam_palavras(p_cadastro)) c
                  where d not in ('da','das','de','do','dos')
                    and (c = d or (char_length(d) >= 3 and starts_with(c, d))));
$$;

-- O que o celular guarda para reconhecer a pessoa sem internet: 3 letras do resumo do CPF. Pega o número errado (passa
-- 1 em 4.096) e não diz qual é o certo: mais de 200 mil CPFs dão as mesmas 3, e a entrada, onde se poderia testar um por
-- um, tem limite de erros (função portal-campo). Nulo: o cadastro está sem CPF que sirva.
create or replace function public._cam_confere(p_funcionario_id uuid, p_cpf text)
returns text language sql immutable set search_path = public as $$
  select left(encode(sha256(convert_to(p_funcionario_id::text || ':' || public._cam_cpf(p_cpf), 'UTF8')), 'hex'), 3);
$$;

create or replace function public.cam_imutavel()
returns trigger language plpgsql set search_path = public as $$
begin
  if coalesce(current_setting('sigo.permitir_expurgo', true), '') = 'on' then
    if tg_op = 'DELETE' then
      return old;
    elsif tg_op = 'TRUNCATE' then
      return null;
    end if;
    return new;
  end if;
  raise exception 'Acesso negado: registro do checklist do caminhão (%) não pode ser %', tg_table_name,
    case tg_op when 'UPDATE' then 'alterado' when 'DELETE' then 'apagado' else 'esvaziado' end
    using errcode = '42501', hint = 'Expurgo por retenção ou limpeza de teste: ver o cabeçalho da migração 0196.';
end;
$$;

-- ----------------------------------------------------------------------------
-- 2. Cadastro: o que a empresa marca (pode mudar)
-- ----------------------------------------------------------------------------
create table if not exists public.cam_config (
  empresa_id uuid primary key references public.empresa(id) on delete cascade,
  ativo boolean not null default false,
  avisos boolean not null default false,
  ligado_em date,                                -- o primeiro dia: antes dele, ninguém é cobrado no relatório
  foto_ferramentas text not null default 'todas' check (foto_ferramentas in ('todas','dez','ruins')),
  -- o link da equipe: um só, o mesmo para todos, até alguém trocar. Fica legível porque o escritório manda o mesmo para
  -- cada pessoa nova. Só entra quem tem também o CPF de alguém do cadastro; como dá para ir tentando, a função
  -- portal-campo limita os erros por link
  link text not null unique default replace(gen_random_uuid()::text, '-', '') check (link ~ '^[0-9a-f]{32}$'),
  alterado_por text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
select public.attach_updated_at_trigger('cam_config');

-- O sistema não tem calendário de dias úteis: vale de segunda a sexta, menos feriado nacional (_cam_feriado). Aqui ficam
-- só as exceções.
create table if not exists public.cam_dia (
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  dia date not null,
  trabalha boolean not null,
  motivo text,
  marcado_por text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (empresa_id, dia)
);
select public.attach_updated_at_trigger('cam_dia');

-- O que o caminhão tem. Ter ficha com no_checklist = true é participar do checklist.
create table if not exists public.cam_ficha (
  caminhao_id uuid primary key references public.caminhao(id) on delete cascade,
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  apelido text not null check (char_length(btrim(apelido)) between 1 and 40),
  no_checklist boolean not null default true,
  tem_munck boolean not null default false,
  tem_cesto boolean not null default false,
  tem_escada boolean not null default false,     -- escada presa ao caminhão (giratória)
  tem_cabine boolean not null default false,     -- cabine da turma
  tem_banheiro boolean not null default false,
  tem_tacografo boolean not null default false,
  locado boolean not null default false,
  sem_uso_desde date,                            -- na oficina ou sem uso: não gera aviso das 8h
  sem_uso_motivo text,
  alterado_por text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists cam_ficha_empresa_idx on public.cam_ficha (empresa_id);
select public.attach_updated_at_trigger('cam_ficha');

-- Quem dirige, opera, é da turma, eletricista ou encarregado (por caminhão, funcionário) e quem decide (por empresa,
-- usuário do SIGO). Eletricista = tem ferramentas dele para conferir todo dia. Sai da lista = ativo false: a linha
-- fica, porque decisões antigas apontam para ela.
create table if not exists public.cam_pessoa (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  papel text not null check (papel in ('dirige','opera','turma','eletricista','encarregado','gestor','substituto')),
  caminhao_id uuid references public.caminhao(id) on delete cascade,
  funcionario_id uuid references public.funcionario(id) on delete cascade,
  usuario_email text,
  nome text not null,
  telefone text,
  ativo boolean not null default true,
  marcado_por text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint cam_pessoa_papel_chk check (
    (papel in ('gestor','substituto') and caminhao_id is null and funcionario_id is null
      and usuario_email is not null and usuario_email = lower(btrim(usuario_email)))
    or (papel in ('dirige','opera','turma','eletricista','encarregado') and caminhao_id is not null
      and funcionario_id is not null and usuario_email is null))
);
create unique index if not exists cam_pessoa_decide_uidx
  on public.cam_pessoa (empresa_id, papel) where ativo and papel in ('gestor','substituto');
create unique index if not exists cam_pessoa_encarregado_uidx
  on public.cam_pessoa (caminhao_id) where ativo and papel = 'encarregado';
create unique index if not exists cam_pessoa_equipe_uidx
  on public.cam_pessoa (caminhao_id, papel, funcionario_id) where ativo and caminhao_id is not null;
create index if not exists cam_pessoa_empresa_idx on public.cam_pessoa (empresa_id) where ativo;
select public.attach_updated_at_trigger('cam_pessoa');

-- As ferramentas que a equipe confere todo dia. caminhao e eletricista são as duas marcas do cadastro: de quem é cada
-- uma (pode ser dos dois). foto_ref é a foto que o escritório cadastra, para ninguém confundir o nome.
create table if not exists public.cam_ferramenta (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  nome text not null check (char_length(btrim(nome)) between 1 and 60),
  nome_lista text,                               -- como estava escrito na lista de onde veio
  caminhao boolean not null default false,
  eletricista boolean not null default false,
  quantidade integer not null default 1 check (quantidade between 1 and 999),                         -- em cada caminhão
  quantidade_eletricista integer not null default 1 check (quantidade_eletricista between 1 and 99),  -- com cada um
  foto_ref text,
  ordem integer not null default 0,
  ativo boolean not null default true,
  alterado_por text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint cam_ferramenta_foto_chk check (foto_ref is null or foto_ref like 'inspecoes/' || empresa_id::text || '/%')
);
create unique index if not exists cam_ferramenta_nome_uidx
  on public.cam_ferramenta (empresa_id, lower(btrim(nome))) where ativo;
select public.attach_updated_at_trigger('cam_ferramenta');

-- Só a exceção: este caminhão leva outra quantidade. Zero = não tem.
create table if not exists public.cam_ferramenta_caminhao (
  ferramenta_id uuid not null references public.cam_ferramenta(id) on delete cascade,
  caminhao_id uuid not null references public.caminhao(id) on delete cascade,
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  quantidade integer not null check (quantidade between 0 and 999),
  primary key (ferramenta_id, caminhao_id)
);

-- O celular da equipe, no nome de quem entrou nele pela internet; os outros usam o mesmo aparelho, cada um com o seu nome
-- e CPF. O segredo nasce no aparelho e aqui fica só o resumo dele (SHA-256). Vale até alguém cancelar, a pessoa ser
-- desligada ou passarem 60 dias sem contato (cabe um mês de férias).
create table if not exists public.cam_aparelho (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  funcionario_id uuid not null references public.funcionario(id),
  resumo text not null unique check (resumo ~ '^[0-9a-f]{64}$'),
  descricao text,
  versao_pagina text,
  ultimo_contato timestamptz not null default now(),
  diferenca_relogio_s integer,
  cancelado_em timestamptz,
  cancelado_por text,
  cancelado_motivo text,
  created_at timestamptz not null default now()
);
create index if not exists cam_aparelho_empresa_idx on public.cam_aparelho (empresa_id, ultimo_contato desc);
create index if not exists cam_aparelho_funcionario_idx on public.cam_aparelho (funcionario_id);

-- ----------------------------------------------------------------------------
-- 3. O modelo do checklist, em versões que só se acrescentam
-- ----------------------------------------------------------------------------
-- Sem empresa_id de propósito: é o catálogo do sistema, igual para todas (como o modelo da declaração, 0144). Mudar um
-- item = acrescentar uma versão; o checklist antigo guarda a pergunta que a pessoa viu.
-- Quem usa lê pouco (pedido do dono, 23/12/2026): por isso cada item traz os defeitos prontos, para tocar em vez de
-- escrever. A ordem é a de uma volta no caminhão, da frente para trás e pelo outro lado, e depois a cabine.
-- item: chave, grupo (fora|cabine|munck), nome e dica (na tela), defeitos (os botões depois de
--       "ruim"), aviso (o nome do problema para o gestor), area (o que para: caminhao|munck|escada), para (impede na
--       hora), so_corretiva, quando (munck_ou_cesto|tacografo|escada|banheiro), pergunta (noite_ou_chuva), foto (o toque
--       que responde já tira a foto; ela chega com ponto = chave)
create table if not exists public.cam_checklist_modelo (
  versao integer primary key,
  itens jsonb not null check (jsonb_typeof(itens) = 'array'),
  created_at timestamptz not null default now()
);

insert into public.cam_checklist_modelo (versao, itens) values (1,
$json$[
 {"chave":"farois_lanternas","grupo":"fora","nome":"Faróis e lanternas","dica":"luz de ré, luz da placa, giroflex e faixas refletivas",
  "defeitos":["Farol queimado","Lanterna queimada","Luz de ré queimada","Luz da placa queimada","Giroflex apagado","Faixa refletiva gasta"],
  "aviso":"Faróis, lanternas e luz de ré","area":"caminhao","para":false,"so_corretiva":false,"pergunta":"noite_ou_chuva","foto":true},
 {"chave":"pneu_frente_motorista","grupo":"fora","nome":"Pneu da frente, lado do motorista","dica":"cheio, sem corte, porcas firmes",
  "defeitos":["Murcho ou furado","Careca","Cortado","Porca solta ou faltando"],
  "aviso":"Pneu da frente, lado do motorista","area":"caminhao","para":true,"so_corretiva":true,"foto":true},
 {"chave":"lado_motorista","grupo":"fora","nome":"Lado do motorista","dica":"escada e ferramentas presas, tampas fechadas",
  "defeitos":["Escada solta","Ferramenta solta","Tampa não fecha"],
  "aviso":"Escada ou ferramenta solta, lado do motorista","area":"caminhao","para":true,"so_corretiva":true,"foto":true},
 {"chave":"pneus_tras_motorista","grupo":"fora","nome":"Pneus de trás, lado do motorista","dica":"cheios, sem corte, porcas firmes",
  "defeitos":["Murcho ou furado","Careca","Cortado","Porca solta ou faltando"],
  "aviso":"Pneus de trás, lado do motorista","area":"caminhao","para":true,"so_corretiva":true,"foto":true},
 {"chave":"luz_freio_setas","grupo":"fora","nome":"Luz de freio e setas","dica":"acendem dos dois lados",
  "defeitos":["Luz de freio apagada","Seta apagada","Lente quebrada"],
  "aviso":"Luz de freio e setas","area":"caminhao","para":true,"so_corretiva":true,"foto":true},
 {"chave":"pneus_tras_passageiro","grupo":"fora","nome":"Pneus de trás, lado do passageiro","dica":"cheios, sem corte, porcas firmes",
  "defeitos":["Murcho ou furado","Careca","Cortado","Porca solta ou faltando"],
  "aviso":"Pneus de trás, lado do passageiro","area":"caminhao","para":true,"so_corretiva":true,"foto":true},
 {"chave":"lado_passageiro","grupo":"fora","nome":"Lado do passageiro","dica":"escada e ferramentas presas, tampas fechadas",
  "defeitos":["Escada solta","Ferramenta solta","Tampa não fecha"],
  "aviso":"Escada ou ferramenta solta, lado do passageiro","area":"caminhao","para":true,"so_corretiva":true,"foto":true},
 {"chave":"pneu_frente_passageiro","grupo":"fora","nome":"Pneu da frente, lado do passageiro","dica":"cheio, sem corte, porcas firmes",
  "defeitos":["Murcho ou furado","Careca","Cortado","Porca solta ou faltando"],
  "aviso":"Pneu da frente, lado do passageiro","area":"caminhao","para":true,"so_corretiva":true,"foto":true},
 {"chave":"vazamento_chao","grupo":"fora","nome":"Embaixo do caminhão","dica":"chão seco, sem óleo, água ou diesel",
  "defeitos":["Óleo no chão","Água no chão","Diesel no chão"],
  "aviso":"Vazamento embaixo","area":"caminhao","para":true,"so_corretiva":true,"foto":true},
 {"chave":"braco_recolhido","grupo":"fora","nome":"Braço e sapatas","dica":"braço deitado, sapatas recolhidas e travadas",
  "defeitos":["Braço não deita","Sapata não recolhe","Trava quebrada"],
  "aviso":"Braço ou sapata fora do lugar","area":"caminhao","para":true,"so_corretiva":true,"quando":"munck_ou_cesto","foto":true},
 {"chave":"escada_caminhao","grupo":"fora","nome":"Escada do caminhão","dica":"bem presa, degraus inteiros, travando",
  "defeitos":["Não trava","Degrau quebrado","Cabo ou corda ruim","Está solta"],
  "aviso":"Escada do caminhão","area":"escada","para":true,"so_corretiva":true,"quando":"escada","foto":true},
 {"chave":"estepe","grupo":"fora","nome":"Estepe","dica":"cheio e bem preso",
  "defeitos":["Murcho","Careca ou cortado","Solto","Não tem"],
  "aviso":"Estepe","area":"caminhao","para":false,"so_corretiva":false,"foto":true},
 {"chave":"banheiro","grupo":"fora","nome":"Banheiro","dica":"limpo, com água e papel, bem preso",
  "defeitos":["Sujo","Sem água ou papel","Quebrado","Solto"],
  "aviso":"Banheiro","area":"caminhao","para":false,"so_corretiva":false,"quando":"banheiro","foto":true},
 {"chave":"cintos","grupo":"cabine","nome":"Cintos de segurança","dica":"um por pessoa, travando; bancos presos",
  "defeitos":["Não trava","Rasgado","Está faltando","Banco solto"],
  "aviso":"Cintos de segurança","area":"caminhao","para":true,"so_corretiva":true,"foto":true},
 {"chave":"extintor_triangulo_macaco","grupo":"cabine","nome":"Extintor, triângulo e macaco","dica":"extintor na validade, chave de roda, cones e calços",
  "defeitos":["Extintor vencido ou vazio","Falta o triângulo","Falta macaco ou chave","Faltam cones ou calços"],
  "aviso":"Extintor, triângulo e macaco","area":"caminhao","para":false,"so_corretiva":false},
 {"chave":"freio","grupo":"cabine","nome":"Freio","dica":"pedal firme, freio de mão segurando",
  "defeitos":["Pedal baixo ou mole","Não segura","Freio de mão solto","Faz barulho"],
  "aviso":"Freio de pé e de mão","area":"caminhao","para":true,"so_corretiva":true},
 {"chave":"direcao_vidro_espelho","grupo":"cabine","nome":"Volante, vidro e espelhos","dica":"volante sem folga, vidro sem trinca, espelhos firmes",
  "defeitos":["Volante com folga","Vidro trincado","Espelho quebrado ou solto"],
  "aviso":"Direção, para-brisa e espelhos","area":"caminhao","para":true,"so_corretiva":true},
 {"chave":"limpador_buzina_re","grupo":"cabine","nome":"Limpador e buzina","dica":"com água, e o alarme de ré tocando",
  "defeitos":["Limpador ruim","Sem água","Buzina não toca","Alarme de ré não toca"],
  "aviso":"Limpador, buzina e alarme de ré","area":"caminhao","para":false,"so_corretiva":false,"pergunta":"noite_ou_chuva"},
 {"chave":"tacografo","grupo":"cabine","nome":"Tacógrafo","dica":"marcando, com disco ou fita",
  "defeitos":["Não marca","Sem disco ou fita"],
  "aviso":"Tacógrafo","area":"caminhao","para":false,"so_corretiva":false,"quando":"tacografo"},
 {"chave":"combustivel_oleo_agua","grupo":"cabine","nome":"Combustível, óleo e água","dica":"sem luz de alerta no painel",
  "defeitos":["Luz de alerta acesa","Óleo baixo","Água baixa","Pouco combustível"],
  "aviso":"Combustível, óleo e água","area":"caminhao","para":false,"so_corretiva":false},
 {"chave":"munck_oleo_mangueiras","grupo":"munck","nome":"Óleo e mangueiras","dica":"nível certo, nada vazando",
  "defeitos":["Vazando","Mangueira ruim","Óleo baixo"],
  "aviso":"Óleo e mangueiras","area":"munck","para":true,"so_corretiva":true,"quando":"munck_ou_cesto","foto":true},
 {"chave":"munck_braco_cesto","grupo":"munck","nome":"Braço e cesto","dica":"lança, torre, soldas e pinos sem trinca",
  "defeitos":["Trinca","Pino solto","Torto ou amassado","Cesto quebrado"],
  "aviso":"Braço, lança, torre e cesto","area":"munck","para":true,"so_corretiva":true,"quando":"munck_ou_cesto","foto":true},
 {"chave":"munck_sapatas","grupo":"munck","nome":"Sapatas","dica":"abrem, firmam e travam",
  "defeitos":["Não abre","Não firma","Não trava","Vazando"],
  "aviso":"Sapatas e travas","area":"munck","para":true,"so_corretiva":true,"quando":"munck_ou_cesto","foto":true},
 {"chave":"munck_comandos","grupo":"munck","nome":"Comandos e emergência","dica":"em cima, embaixo, no controle; giro e alerta de carga",
  "defeitos":["Comando não funciona","Emergência não para","Controle não funciona","Alerta não toca"],
  "aviso":"Comandos e parada de emergência","area":"munck","para":true,"so_corretiva":true,"quando":"munck_ou_cesto","foto":true},
 {"chave":"munck_gancho_cintas","grupo":"munck","nome":"Gancho, cabo e cintas","dica":"sem corte, gancho com a trava",
  "defeitos":["Gancho sem trava","Cabo desfiado","Cinta cortada"],
  "aviso":"Gancho, cabo de aço e cintas","area":"munck","para":true,"so_corretiva":true,"quando":"munck_ou_cesto","foto":true},
 {"chave":"munck_aterramento","grupo":"munck","nome":"Fio terra e plataforma","dica":"fio inteiro, preso ao chassi",
  "defeitos":["Fio partido","Fio solto","Falta o fio","Plataforma quebrada"],
  "aviso":"Aterramento e plataforma","area":"munck","para":true,"so_corretiva":true,"quando":"munck_ou_cesto","foto":true}
]$json$::jsonb)
on conflict (versao) do nothing;

-- ----------------------------------------------------------------------------
-- 4. O que chega do celular (só se acrescenta)
-- ----------------------------------------------------------------------------
-- O registro inteiro, como o celular mandou. separado = guardado e não processado: o gestor decide.
create table if not exists public.cam_envio (
  id uuid primary key,                           -- nasce no celular
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  aparelho_id uuid not null references public.cam_aparelho(id),
  tipo text not null,
  dados jsonb not null,
  diferenca_relogio_s integer,
  separado text check (separado in ('celular_cancelado','nao_entendido')),
  erro text,
  chegou_em timestamptz not null default now(),
  ordem bigint not null default nextval('public.cam_ordem_seq')
);
create index if not exists cam_envio_separado_idx
  on public.cam_envio (empresa_id, chegou_em) where separado is not null;

create table if not exists public.cam_envio_decisao (
  envio_id uuid primary key references public.cam_envio(id),
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  vale boolean not null,
  motivo text,
  por_nome text not null,
  por_email text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.cam_checklist (
  id uuid primary key,
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  caminhao_id uuid not null references public.caminhao(id),
  parte text not null check (parte in ('motorista','operador')),
  dia date not null,
  modelo_versao integer not null references public.cam_checklist_modelo(versao),
  terminado boolean not null,
  resposta text check (resposta in ('pode_sair','sem_munck','nao_saia')),   -- o que a tela disse à pessoa
  km numeric(10,1) check (km >= 0 and km < 10000000),   -- o teto também recusa 'NaN'
  km_motivo text,
  opera_tambem boolean,
  inicio timestamptz not null,
  fim timestamptz,
  feito_por_id uuid references public.funcionario(id),
  feito_por_nome text not null,
  cpf_confere boolean,                           -- o CPF digitado é o do cadastro; nulo: a pessoa está sem CPF nele
  celular_de_nome text,                          -- preenchido quando o celular é de outra pessoa
  aparelho_id uuid references public.cam_aparelho(id),
  fora_da_lista boolean not null default false,
  sem_internet boolean,
  diferenca_relogio_s integer,
  chegou_em timestamptz not null default now(),
  ordem bigint not null default nextval('public.cam_ordem_seq')
);
create index if not exists cam_checklist_caminhao_dia_idx on public.cam_checklist (caminhao_id, dia desc);
create index if not exists cam_checklist_empresa_dia_idx on public.cam_checklist (empresa_id, dia desc);

create table if not exists public.cam_checklist_item (
  checklist_id uuid not null references public.cam_checklist(id),
  chave text not null,
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  pergunta text not null,                        -- congelada: o que a pessoa leu
  resposta text not null check (resposta in ('ok','problema','nao_se_aplica','sem_resposta')),
  trocou boolean not null default false,         -- "Já consertei agora": fica OK, e o texto diz o que trocou
  texto text,
  problema_id uuid,
  primary key (checklist_id, chave)
);
create index if not exists cam_checklist_item_trocou_idx on public.cam_checklist_item (empresa_id) where trocou;

-- O motorista abasteceu desde o último checklist: litros do comprovante e a KM daquela manhã. A média não fica gravada:
-- _cam_consumo() refaz a conta, porque um checklist feito sem internet pode chegar depois do seguinte.
create table if not exists public.cam_abastecimento (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  caminhao_id uuid not null references public.caminhao(id),
  checklist_id uuid not null unique references public.cam_checklist(id),
  dia date not null,
  km numeric(10,1) check (km > 0 and km < 10000000),
  litros numeric(8,2) check (litros > 0 and litros < 1000000),
  litros_motivo text,                            -- por que ficou sem os litros
  encheu boolean,                                -- só há média de tanque cheio a tanque cheio
  media_dita numeric(6,2) check (media_dita < 10000),   -- o que a tela disse ao motorista
  feito_por_id uuid references public.funcionario(id),
  feito_por_nome text not null,
  quando timestamptz not null,
  chegou_em timestamptz not null default now(),
  ordem bigint not null default nextval('public.cam_ordem_seq')
);
create index if not exists cam_abastecimento_caminhao_idx on public.cam_abastecimento (caminhao_id, quando desc);

-- O escritório leu o comprovante e acertou. Vale o último acerto; o que o motorista disse continua guardado.
create table if not exists public.cam_abastecimento_acerto (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  abastecimento_id uuid not null references public.cam_abastecimento(id),
  km numeric(10,1) not null check (km > 0 and km < 10000000),
  litros numeric(8,2) not null check (litros > 0 and litros < 1000000),
  encheu boolean not null,
  por_nome text not null,
  por_email text not null,
  created_at timestamptz not null default now(),
  ordem bigint not null default nextval('public.cam_ordem_seq')
);
create index if not exists cam_abastecimento_acerto_idx on public.cam_abastecimento_acerto (abastecimento_id, ordem desc);

create table if not exists public.cam_problema (
  id uuid primary key,
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  caminhao_id uuid not null references public.caminhao(id),
  origem text not null check (origem in ('checklist','avulso','foto_dano','repetido')),
  item_chave text not null,                      -- a do modelo, ou 'dano'
  titulo text not null,
  texto text not null,
  area text not null check (area in ('caminhao','munck','escada')),
  para boolean not null,                         -- impede na hora
  so_corretiva boolean not null,
  da_para_usar boolean,                          -- o que a pessoa respondeu; nulo = a tela não perguntou
  noite_ou_chuva boolean,
  visto_por_id uuid references public.funcionario(id),
  visto_por_nome text not null,
  celular_de_nome text,
  aparelho_id uuid references public.cam_aparelho(id),
  visto_em timestamptz not null,
  dia date not null,
  km numeric(10,1) check (km >= 0 and km < 10000000),   -- o teto também recusa 'NaN'
  bom_em timestamptz,                            -- chegou atrasado: o item já tinha aparecido bom, ou resolvido, nesta hora
  repetido_de uuid references public.cam_problema(id),
  chegou_em timestamptz not null default now(),
  ordem bigint not null default nextval('public.cam_ordem_seq')
);
create index if not exists cam_problema_empresa_idx on public.cam_problema (empresa_id, dia desc);
create index if not exists cam_problema_caminhao_idx on public.cam_problema (caminhao_id, item_chave);

create table if not exists public.cam_problema_registro (
  id uuid primary key,
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  problema_id uuid not null references public.cam_problema(id),
  tipo text not null check (tipo in ('de_novo','igual','piorou','km','rodou')),
  texto text,
  da_para_usar boolean,
  km numeric(10,1) check (km >= 0 and km < 10000000),   -- o teto também recusa 'NaN'
  feito_por_id uuid references public.funcionario(id),
  feito_por_nome text not null,
  aparelho_id uuid references public.cam_aparelho(id),
  checklist_id uuid,
  quando timestamptz not null,
  dia date not null,
  chegou_em timestamptz not null default now(),
  ordem bigint not null default nextval('public.cam_ordem_seq')
);
create index if not exists cam_problema_registro_idx on public.cam_problema_registro (problema_id, ordem);

-- tel_* = o gestor ou o substituto liberou por telefone, e quem está com o caminhão anotou. por_* é quem decidiu.
create table if not exists public.cam_decisao (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  problema_id uuid not null references public.cam_problema(id),
  tipo text not null check (tipo in ('corretiva','programada','adiamento','nao_defeito','mesmo',
    'tel_consertado','tel_nao_defeito','negou_telefone')),
  data_limite date,
  motivo text,
  quem_conserta text check (quem_conserta in ('oficina','equipe')),
  liberacao_id uuid references public.cam_decisao(id),   -- a liberação por telefone que esta confirma ou nega
  mesmo_que uuid references public.cam_problema(id),
  por_papel text not null check (por_papel in ('gestor','substituto')),
  por_pessoa_id uuid references public.cam_pessoa(id),
  por_nome text not null,
  por_email text,
  anotado_por_id uuid references public.funcionario(id),
  anotado_por_nome text,
  aparelho_id uuid references public.cam_aparelho(id),
  quando timestamptz not null default now(),
  chegou_em timestamptz not null default now(),
  ordem bigint not null default nextval('public.cam_ordem_seq'),
  constraint cam_decisao_campos_chk check (
    (tipo not in ('programada','adiamento') or data_limite is not null)
    and (tipo <> 'corretiva' or quem_conserta is not null)
    and (tipo not in ('adiamento','nao_defeito') or motivo is not null)
    and (tipo <> 'mesmo' or mesmo_que is not null)
    and (tipo <> 'negou_telefone' or liberacao_id is not null))
);
create index if not exists cam_decisao_problema_idx on public.cam_decisao (problema_id, ordem);
create index if not exists cam_decisao_liberacao_idx on public.cam_decisao (liberacao_id) where liberacao_id is not null;

-- Os campos que a NR-12 pede no registro da manutenção (12.11.2).
create table if not exists public.cam_conserto (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  problema_id uuid not null references public.cam_problema(id),
  feito text not null,
  pecas text not null,
  dia date not null,
  quem_fez text not null,
  capacitado boolean,                            -- munck: pessoa capacitada e autorizada, peça original ou equivalente
  pode_voltar boolean not null,
  foto_ref text,
  liberacao_id uuid references public.cam_decisao(id),
  por_papel text not null check (por_papel in ('gestor','substituto')),
  por_nome text not null,
  por_email text not null,
  created_at timestamptz not null default now(),
  ordem bigint not null default nextval('public.cam_ordem_seq')
);
create index if not exists cam_conserto_problema_idx on public.cam_conserto (problema_id, ordem);

-- A vistoria das ferramentas: as do caminhão (uma vez por dia, por qualquer um da equipe) ou as de um eletricista.
create table if not exists public.cam_vistoria (
  id uuid primary key,
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  caminhao_id uuid not null references public.caminhao(id),
  de text not null check (de in ('caminhao','eletricista')),
  dia date not null,
  inicio timestamptz not null,
  fim timestamptz,
  terminado boolean not null,
  feito_por_id uuid references public.funcionario(id),
  feito_por_nome text not null,
  cpf_confere boolean,
  celular_de_nome text,
  aparelho_id uuid references public.cam_aparelho(id),
  fora_da_lista boolean not null default false,
  sem_internet boolean,
  diferenca_relogio_s integer,
  chegou_em timestamptz not null default now(),
  ordem bigint not null default nextval('public.cam_ordem_seq')
);
create index if not exists cam_vistoria_caminhao_dia_idx on public.cam_vistoria (caminhao_id, dia desc);
create index if not exists cam_vistoria_empresa_dia_idx on public.cam_vistoria (empresa_id, dia desc);

-- A ferramenta que falta ou está com defeito. Uma só enquanto não se resolve: no dia seguinte, se continua ruim, é a mesma. O que
-- a pessoa disse (falta ou quebrada, quantas, o texto) está nos itens de vistoria que apontam para cá.
create table if not exists public.cam_pendencia (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  ferramenta_id uuid not null references public.cam_ferramenta(id),
  de text not null check (de in ('caminhao','eletricista')),
  caminhao_id uuid not null references public.caminhao(id),
  funcionario_id uuid references public.funcionario(id),   -- o eletricista, quando a ferramenta é dele
  em timestamptz not null,
  dia date not null,
  chegou_em timestamptz not null default now(),
  ordem bigint not null default nextval('public.cam_ordem_seq')
);
create index if not exists cam_pendencia_empresa_idx on public.cam_pendencia (empresa_id, dia desc);
create index if not exists cam_pendencia_ferramenta_idx on public.cam_pendencia (ferramenta_id, caminhao_id);

create table if not exists public.cam_vistoria_item (
  vistoria_id uuid not null references public.cam_vistoria(id),
  ferramenta_id uuid not null references public.cam_ferramenta(id),
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  nome text not null,                            -- congelados: o que a pessoa leu
  quantidade integer not null,
  resposta text not null check (resposta in ('boa','falta','quebrada','sem_resposta')),
  faltam integer,
  texto text,
  pendencia_id uuid references public.cam_pendencia(id),
  primary key (vistoria_id, ferramenta_id)
);
create index if not exists cam_vistoria_item_pendencia_idx
  on public.cam_vistoria_item (pendencia_id) where pendencia_id is not null;

-- Resolvida: o escritório disse como, ou a vistoria seguinte respondeu BOM (conferida).
create table if not exists public.cam_pendencia_baixa (
  pendencia_id uuid primary key references public.cam_pendencia(id),
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  como text not null check (como in ('chegou_outra','consertou','apareceu','nao_precisa','conferida')),
  texto text,
  vistoria_id uuid references public.cam_vistoria(id),
  por_nome text not null,
  por_email text,
  em timestamptz not null default now(),
  constraint cam_pendencia_baixa_chk check ((como = 'conferida') = (vistoria_id is not null))
);

-- Foto ou áudio (ponto = 'audio': a pessoa fala o que está errado em vez de escrever). A linha chega com o registro; o
-- arquivo chega depois (cam_arquivo_chegada). registro_id sem chave estrangeira: aponta para checklist, vistoria, problema
-- ou registro, conforme registro_tipo. ponto: a chave do item ou o número da ferramenta (a foto do toque que respondeu),
-- 'km', 'comprovante', 'dano', 'audio', 'audio:<ferramenta>' ou 'item:<chave>' (o que a pessoa consertou na hora).
create table if not exists public.cam_arquivo (
  id uuid primary key,
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  caminhao_id uuid references public.caminhao(id),
  registro_tipo text not null,
  registro_id uuid not null,
  ponto text not null,
  n integer not null default 1,
  motivo text,                                   -- por que não deu para tirar
  sha256 text check (sha256 is null or sha256 ~ '^[0-9a-f]{64}$'),
  tirada_em timestamptz,
  aparelho_id uuid references public.cam_aparelho(id),
  chegou_em timestamptz not null default now(),
  constraint cam_arquivo_motivo_chk check (motivo is not null or sha256 is not null)
);
create index if not exists cam_arquivo_registro_idx on public.cam_arquivo (registro_id);

create table if not exists public.cam_arquivo_chegada (
  arquivo_id uuid primary key references public.cam_arquivo(id),
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  arquivo_ref text not null,                     -- bucket/caminho, nunca URL assinada
  mime text not null check (mime in ('image/jpeg','audio/webm','audio/mp4','audio/ogg')),
  tamanho integer not null check (tamanho > 0),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  repetida_de uuid references public.cam_arquivo(id),
  chegou_em timestamptz not null default now(),
  constraint cam_arquivo_chegada_ref_chk check (arquivo_ref like 'campo-arquivos/' || empresa_id::text || '/%')
);
create index if not exists cam_arquivo_chegada_sha_idx on public.cam_arquivo_chegada (empresa_id, sha256);

-- O número que a IA leu na foto: a KM do painel ou os litros do comprovante. Por foto (sha256), porque a leitura pode vir
-- antes de o checklist chegar.
create table if not exists public.cam_leitura (
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  tipo text not null check (tipo in ('km','litros')),
  numero numeric(10,2),
  certeza text check (certeza in ('alta','media','baixa')),
  motivo text,
  modelo text,
  ms integer,
  created_at timestamptz not null default now(),
  primary key (empresa_id, sha256, tipo)
);

-- ----------------------------------------------------------------------------
-- 5. Travas: referência da mesma empresa, registro que não muda, sem acesso direto
-- ----------------------------------------------------------------------------
do $$
declare
  r record;
begin
  for r in select * from (values
    ('cam_ficha', array['caminhao_id:caminhao']),
    ('cam_pessoa', array['caminhao_id:caminhao', 'funcionario_id:funcionario']),
    ('cam_aparelho', array['funcionario_id:funcionario']),
    ('cam_envio', array['aparelho_id:cam_aparelho']),
    ('cam_envio_decisao', array['envio_id:cam_envio']),
    ('cam_checklist', array['caminhao_id:caminhao', 'feito_por_id:funcionario', 'aparelho_id:cam_aparelho']),
    ('cam_checklist_item', array['checklist_id:cam_checklist']),
    ('cam_abastecimento', array['caminhao_id:caminhao', 'checklist_id:cam_checklist', 'feito_por_id:funcionario']),
    ('cam_abastecimento_acerto', array['abastecimento_id:cam_abastecimento']),
    ('cam_problema', array['caminhao_id:caminhao', 'visto_por_id:funcionario', 'aparelho_id:cam_aparelho',
                           'repetido_de:cam_problema']),
    ('cam_problema_registro', array['problema_id:cam_problema', 'feito_por_id:funcionario']),
    ('cam_decisao', array['problema_id:cam_problema', 'por_pessoa_id:cam_pessoa', 'mesmo_que:cam_problema',
                          'liberacao_id:cam_decisao', 'anotado_por_id:funcionario']),
    ('cam_conserto', array['problema_id:cam_problema', 'liberacao_id:cam_decisao']),
    ('cam_ferramenta_caminhao', array['ferramenta_id:cam_ferramenta', 'caminhao_id:caminhao']),
    ('cam_vistoria', array['caminhao_id:caminhao', 'feito_por_id:funcionario', 'aparelho_id:cam_aparelho']),
    ('cam_vistoria_item', array['vistoria_id:cam_vistoria', 'ferramenta_id:cam_ferramenta', 'pendencia_id:cam_pendencia']),
    ('cam_pendencia', array['ferramenta_id:cam_ferramenta', 'caminhao_id:caminhao', 'funcionario_id:funcionario']),
    ('cam_pendencia_baixa', array['pendencia_id:cam_pendencia', 'vistoria_id:cam_vistoria']),
    ('cam_arquivo', array['caminhao_id:caminhao', 'aparelho_id:cam_aparelho']),
    ('cam_arquivo_chegada', array['arquivo_id:cam_arquivo', 'repetida_de:cam_arquivo'])
  ) as t(tabela, refs) loop
    execute format('drop trigger if exists referencias_da_empresa on public.%I', r.tabela);
    execute format(
      'create trigger referencias_da_empresa before insert or update on public.%I
         for each row execute function public.exigir_referencias_da_empresa(%s)',
      r.tabela, (select string_agg(quote_literal(x), ', ') from unnest(r.refs) x));
  end loop;

  for r in select unnest(array['cam_checklist_modelo','cam_envio','cam_envio_decisao','cam_checklist',
      'cam_checklist_item','cam_abastecimento','cam_abastecimento_acerto','cam_problema','cam_problema_registro',
      'cam_decisao','cam_conserto','cam_vistoria','cam_vistoria_item','cam_pendencia','cam_pendencia_baixa','cam_arquivo',
      'cam_arquivo_chegada','cam_leitura']) as tabela loop
    execute format('drop trigger if exists cam_imutavel on public.%I', r.tabela);
    execute format('create trigger cam_imutavel before update or delete on public.%I
                      for each row execute function public.cam_imutavel()', r.tabela);
    execute format('drop trigger if exists cam_imutavel_truncate on public.%I', r.tabela);
    execute format('create trigger cam_imutavel_truncate before truncate on public.%I
                      for each statement execute function public.cam_imutavel()', r.tabela);
  end loop;

  for r in select c.relname as tabela from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'cam\_%' loop
    execute format('alter table public.%I enable row level security', r.tabela);
    execute format('revoke all on public.%I from public, anon, authenticated', r.tabela);
    execute format('grant all on public.%I to service_role', r.tabela);
  end loop;
end $$;
revoke all on sequence public.cam_ordem_seq from public, anon, authenticated;
grant usage, select on sequence public.cam_ordem_seq to service_role;

comment on table public.cam_envio is
  '0196: o que cada celular mandou, como chegou. Número único do envio; separado = o gestor decide se vale.';
comment on table public.cam_problema is
  '0196: o que está irregular nos caminhões. Só se acrescenta. A situação (decidir, conserto, programada, fechado) e se está parado são calculados por _cam_situacao().';
comment on table public.cam_decisao is
  '0196: cada decisão do gestor ou do substituto, no sistema ou por telefone. Não existe a opção "sai com o defeito".';

-- ----------------------------------------------------------------------------
-- 6. A situação do problema: a regra que diz o que está parado
-- ----------------------------------------------------------------------------
-- Percorre o que aconteceu, na ordem do acontecido:
--   * o que o gestor faz no sistema vale na hora em que ele faz;
--   * a liberação por telefone vale na hora em que foi dada (o celular anota), e só fecha se ninguém negou;
--   * "piorou" que chega depois de uma decisão tomada sem saber dele conta como posterior a ela: o problema volta para
--     a lista, em vez de ficar escondido atrás da data já marcada;
--   * o que chegou atrasado (bom_em) não para o caminhão, a não ser que o vejam ruim outra vez depois disso;
--   * "não liberei" vale para todas as anotações daquela pessoa que já tinham chegado: a mesma ligação pode vir de dois
--     celulares.
-- paradas = os períodos em que segurou o caminhão, o munck ou a escada (o último, aberto, se ainda segura).
create or replace function public._cam_situacao(
  p_id uuid,
  out situacao text,            -- decidir | conserto | programada | confirmar_telefone | fechado
  out parado boolean,
  out parou_em timestamptz,
  out fechado_em timestamptz,
  out fechado_como text,        -- conserto | nao_defeito | mesmo | telefone
  out data_limite date,
  out adiado boolean,
  out exige_motivo boolean,     -- quem viu disse que não dá para usar: programar exige explicar
  out piorou boolean,
  out avisos integer,
  out tel_id uuid,
  out tel_negada boolean,
  out quem_conserta text,
  out decidido_por text,
  out decidido_em timestamptz,
  out motivo text,
  out paradas tstzrange[]
)
language plpgsql stable security definer set search_path = public as $$
declare
  p public.cam_problema%rowtype;
  ev record;
begin
  select * into p from public.cam_problema where id = p_id;
  if not found then
    return;
  end if;

  situacao := 'decidir';
  parado := p.para and p.bom_em is null;
  parou_em := case when parado then p.visto_em end;
  adiado := false;
  piorou := false;
  tel_negada := false;
  exige_motivo := p.da_para_usar is false;
  avisos := 1;
  paradas := '{}';

  for ev in
    with d as (
      select x.*, exists (select 1 from public.cam_decisao n join public.cam_decisao y on y.id = n.liberacao_id
                           where n.problema_id = p_id and n.tipo = 'negou_telefone' and x.ordem < n.ordem
                             and x.por_papel = y.por_papel and x.por_email is not distinct from y.por_email) as negada
        from public.cam_decisao x
       where x.problema_id = p_id and x.tipo <> 'negou_telefone'
    )
    select d.id, d.tipo, d.quando as em, d.ordem, d.data_limite as limite, d.motivo as porque,
           d.quem_conserta as conserta, d.por_nome as quem, null::boolean as da, null::boolean as volta, d.negada
      from d
    union all
    select r.id, r.tipo,
           case when exists (select 1 from d where d.tipo in ('corretiva','programada','adiamento')
                               and d.quando > r.quando and d.quando <= r.chegou_em)
                then r.chegou_em else r.quando end,
           r.ordem, null, r.texto, null, r.feito_por_nome, r.da_para_usar, null, false
      from public.cam_problema_registro r
     where r.problema_id = p_id and r.tipo in ('de_novo','igual','piorou')
    union all
    select k.id, 'conserto', k.created_at, k.ordem, null, k.feito, null, k.por_nome, null, k.pode_voltar, false
      from public.cam_conserto k
     where k.problema_id = p_id
    order by 3, 4
  loop
    if ev.tipo in ('de_novo','igual','piorou') then
      avisos := avisos + 1;
      if fechado_em is null and (ev.tipo = 'piorou' or ev.da is false) then
        if situacao in ('decidir','programada') then
          piorou := piorou or situacao = 'programada' or ev.tipo = 'piorou';
          situacao := 'decidir';
        end if;
        if ev.da is false then
          exige_motivo := true;
          if not parado then
            parado := true;
            parou_em := ev.em;
          end if;
        end if;
      end if;
      if p.para and situacao = 'decidir' and not parado and ev.em > p.bom_em then
        parado := true;
        parou_em := ev.em;
      end if;

    elsif ev.tipo in ('programada','adiamento') then
      if parado then
        paradas := paradas || tstzrange(least(parou_em, ev.em), ev.em);
      end if;
      situacao := 'programada';
      parado := false;
      parou_em := null;
      fechado_em := null;
      fechado_como := null;
      tel_id := null;
      data_limite := ev.limite;
      adiado := adiado or ev.tipo = 'adiamento';
      piorou := false;
      exige_motivo := false;
      quem_conserta := null;
      decidido_por := ev.quem;
      decidido_em := ev.em;
      motivo := ev.porque;

    elsif ev.tipo in ('tel_consertado','tel_nao_defeito') then
      if ev.negada then
        tel_negada := true;
      elsif fechado_em is null then
        if parado then
          paradas := paradas || tstzrange(least(parou_em, ev.em), ev.em);
        end if;
        situacao := 'confirmar_telefone';
        parado := false;
        parou_em := null;
        fechado_em := ev.em;
        fechado_como := 'telefone';
        tel_id := ev.id;
      end if;

    elsif ev.tipo in ('nao_defeito','mesmo') or (ev.tipo = 'conserto' and ev.volta) then
      if parado then
        paradas := paradas || tstzrange(least(parou_em, ev.em), ev.em);
      end if;
      situacao := 'fechado';
      parado := false;
      parou_em := null;
      fechado_em := coalesce(fechado_em, ev.em);   -- confirmou o telefone: vale a hora do telefone
      fechado_como := ev.tipo;
      tel_id := null;
      decidido_por := ev.quem;
      decidido_em := ev.em;
      motivo := ev.porque;

    else  -- corretiva, ou conserto que ainda não pode voltar a usar
      situacao := 'conserto';
      fechado_em := null;
      fechado_como := null;
      tel_id := null;
      if not parado then
        parado := true;
        parou_em := ev.em;
      end if;
      piorou := false;
      if ev.tipo = 'corretiva' then
        quem_conserta := ev.conserta;
        decidido_por := ev.quem;
        decidido_em := ev.em;
        motivo := ev.porque;
      end if;
    end if;
  end loop;

  if parado then
    paradas := paradas || tstzrange(parou_em, null);
  end if;
end;
$$;

create or replace function public._cam_dentro(p_paradas tstzrange[], p_quando timestamptz)
returns boolean language sql immutable set search_path = public as $$
  select exists (select 1 from unnest(p_paradas) r where r @> p_quando);
$$;

-- Os problemas que ainda pedem alguma coisa. O que já tem conserto liberado, "não é defeito" ou "é o mesmo" está
-- fechado para sempre (o que aparecer depois vira problema novo): sai antes de calcular.
create or replace function public._cam_abertos(p_empresa_id uuid, p_caminhao_id uuid default null)
returns table (id uuid, caminhao_id uuid, area text, item_chave text, situacao text, parado boolean)
language sql stable security definer set search_path = public as $$
  select p.id, p.caminhao_id, p.area, p.item_chave, s.situacao, s.parado
    from public.cam_problema p
   cross join lateral public._cam_situacao(p.id) s
   where p.empresa_id = p_empresa_id
     and (p_caminhao_id is null or p.caminhao_id = p_caminhao_id)
     and not exists (select 1 from public.cam_conserto k where k.problema_id = p.id and k.pode_voltar)
     and not exists (select 1 from public.cam_decisao d
                      where d.problema_id = p.id and d.tipo in ('nao_defeito','mesmo'))
     and s.situacao <> 'fechado'
   order by p.ordem;
$$;

-- Feriado nacional: os de data fixa e a Sexta-feira Santa, dois dias antes da Páscoa (a conta vale até 2048).
create or replace function public._cam_feriado(p_dia date)
returns boolean language sql immutable set search_path = public as $$
  select to_char(p_dia, 'MM-DD') in ('01-01','04-21','05-01','09-07','10-12','11-02','11-15','11-20','12-25')
      or p_dia = (select make_date(a.y, 3, 20) + b.d + (2 * (a.y % 4) + 4 * (a.y % 7) + 6 * b.d + 5) % 7
                    from (select extract(year from p_dia)::integer as y) a
                   cross join lateral (select (19 * (a.y % 19) + 24) % 30 as d) b);
$$;

create or replace function public._cam_dia_de_trabalho(p_empresa_id uuid, p_dia date)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select d.trabalha from public.cam_dia d where d.empresa_id = p_empresa_id and d.dia = p_dia),
                  extract(isodow from p_dia) < 6 and not public._cam_feriado(p_dia));
$$;

-- Km por litro, de tanque cheio a tanque cheio: os km desde a última vez que encheu, divididos por tudo o que entrou no
-- tanque desde lá. Faltando um número no caminho, não há média.
create or replace function public._cam_consumo(p_caminhao_id uuid)
returns table (id uuid, checklist_id uuid, dia date, quando timestamptz, km numeric, litros numeric, encheu boolean,
               acertado_por text, rodou numeric, gastou numeric, media numeric)
language sql stable security definer set search_path = public as $$
  with a as (
    select x.id, x.checklist_id, x.dia, x.quando, x.ordem, coalesce(c.km, x.km) as km,
           coalesce(c.litros, x.litros) as litros, coalesce(c.encheu, x.encheu, false) as encheu, c.por_nome as acertado_por
      from public.cam_abastecimento x
      left join lateral (select y.km, y.litros, y.encheu, y.por_nome from public.cam_abastecimento_acerto y
                          where y.abastecimento_id = x.id order by y.ordem desc limit 1) c on true
     where x.caminhao_id = p_caminhao_id
  ), b as (   -- volta = quantas vezes já tinha enchido antes deste
    select a.*, a.encheu and a.km is not null as cheio,
           count(*) filter (where a.encheu and a.km is not null)
             over (order by a.quando, a.ordem rows between unbounded preceding and 1 preceding) as volta
      from a
  ), s as (
    select b.*, case when bool_and(b.litros is not null) over w then sum(b.litros) over w end as gastou
      from b window w as (partition by b.volta order by b.quando, b.ordem)
  )
  select s.id, s.checklist_id, s.dia, s.quando, s.km, s.litros, s.encheu, s.acertado_por, s.km - antes.km,
         case when antes.id is not null then s.gastou end,
         case when s.km > antes.km then round((s.km - antes.km) / s.gastou, 2) end
    from s left join b antes on s.encheu and antes.cheio and antes.volta = s.volta - 1;
$$;

-- Para o celular fazer a conta sem internet: a KM da última vez que encheu, o que entrou depois disso e a última média.
-- Média fora de 1 a 15 é número errado (abastecimento.js usa a mesma faixa): o motorista não a vê como "a última vez".
create or replace function public._cam_abastecimento_json(p_caminhao_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  with a as (select * from public._cam_consumo(p_caminhao_id)),
  cheio as (select a.km, a.quando from a where a.encheu and a.km is not null order by a.quando desc limit 1)
  select jsonb_build_object(
    'km', (select c.km from cheio c),
    'litros', (select case when bool_and(a.litros is not null) is not false then coalesce(sum(a.litros), 0) end
                 from a, cheio c where a.quando > c.quando),
    'media', (select a.media from a where a.media between 1 and 15 order by a.quando desc limit 1));
$$;

-- ----------------------------------------------------------------------------
-- 7. Quem pode o quê
-- ----------------------------------------------------------------------------
-- Quem foi marcado e continua valendo: o gestor e o substituto com acesso ao SIGO, os outros com o cadastro ativo. Quem
-- saiu da empresa não recebe aviso, não aparece no celular e deixa a vaga aberta na lista do que falta.
create or replace function public._cam_vale(x public.cam_pessoa)
returns boolean language sql stable security definer set search_path = public as $$
  select x.ativo and case when x.papel in ('gestor','substituto')
    then exists (select 1 from public.usuario_empresa ue
                  where ue.empresa_id = x.empresa_id and lower(ue.usuario_email) = x.usuario_email
                    and ue.ativo = true and ue.deleted_at is null)
    else exists (select 1 from public.funcionario f
                  where f.id = x.funcionario_id and coalesce(f.ativo, true) and f.deleted_at is null) end;
$$;

-- Esta pessoa ainda decide? Pelo e-mail: trocar só o telefone dela cria outra linha.
create or replace function public._cam_decide(p_empresa_id uuid, p_email text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.cam_pessoa x
                  where x.empresa_id = p_empresa_id and x.usuario_email = p_email and public._cam_vale(x));
$$;

-- A linha do gestor ou do substituto que está com a sessão aberta (nula se não for nenhum dos dois).
create or replace function public._cam_gestor(p_empresa_id uuid)
returns public.cam_pessoa language sql stable security definer set search_path = public as $$
  select x.* from public.cam_pessoa x
   where x.empresa_id = p_empresa_id and x.usuario_email = public.current_user_email() and public._cam_vale(x)
   order by x.papel limit 1;
$$;

create or replace function public._cam_pode(p_empresa_id uuid, p_funcao text)
returns boolean language sql stable security definer set search_path = public as $$
  select public.tem_permissao('Segurança do Trabalho', 'Inspeção de Caminhão', p_funcao)
      or (public._cam_gestor(p_empresa_id)).id is not null;
$$;

create or replace function public._cam_exigir(p_empresa_id uuid, p_funcao text)
returns void language plpgsql stable security definer set search_path = public as $$
begin
  perform public.exigir_empresa_do_chamador(p_empresa_id, 'caminhão');
  if not public._cam_pode(p_empresa_id, p_funcao) then
    raise exception 'Você não tem permissão para isso em Caminhões' using errcode = '42501';
  end if;
end;
$$;

create or replace function public._cam_exigir_gestor(p_empresa_id uuid)
returns public.cam_pessoa language plpgsql stable security definer set search_path = public as $$
declare
  v public.cam_pessoa%rowtype;
begin
  perform public.exigir_empresa_do_chamador(p_empresa_id, 'caminhão');
  v := public._cam_gestor(p_empresa_id);
  if v.id is null then
    raise exception 'Só o gestor ou o substituto dele decide' using errcode = '42501';
  end if;
  return v;
end;
$$;

create or replace function public._cam_exigir_servidor()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not public.chamador_eh_servidor() then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
end;
$$;

-- E-mail e nome de quem está na tela, sempre do token.
create or replace function public._cam_quem(p_empresa_id uuid, out email text, out nome text)
language sql stable security definer set search_path = public as $$
  select coalesce(public.current_user_email(), 'servidor'),
         coalesce((select nullif(btrim(ue.nome_completo), '') from public.usuario_empresa ue
                    where ue.empresa_id = p_empresa_id and lower(ue.usuario_email) = public.current_user_email()
                      and ue.deleted_at is null order by ue.created_at limit 1),
                  public.current_user_email(), 'servidor');
$$;

-- Uma coisa por vez em cada empresa: quem chega e quem decide não se atropelam, e a comparação "o que parou, o que
-- soltou" fica certa. As operações são curtas.
create or replace function public._cam_trava(p_empresa_id uuid)
returns void language sql volatile set search_path = public as $$
  select pg_advisory_xact_lock(hashtextextended('cam:' || p_empresa_id::text, 0));
$$;

-- ----------------------------------------------------------------------------
-- 8. Avisos por WhatsApp (pela fila da 0160)
-- ----------------------------------------------------------------------------
create or replace function public._cam_link(p_empresa_id uuid)
returns text language sql immutable set search_path = public as $$
  select 'https://www.sigoobras.com.br/SegurancaTrabalho?tab=inspecao_caminhao&ver=irregular&empresa=' || p_empresa_id::text;
$$;

create or replace function public._cam_area_nome(p_caminhao_id uuid, p_area text)
returns text language sql stable security definer set search_path = public as $$
  select case p_area
    when 'caminhao' then 'caminhão'
    when 'escada' then 'escada do caminhão'
    else (select case when f.tem_munck and f.tem_cesto then 'munck e cesto'
                      when f.tem_cesto then 'cesto' else 'munck' end
            from public.cam_ficha f where f.caminhao_id = p_caminhao_id) end;
$$;

create or replace function public._cam_apelido(p_caminhao_id uuid)
returns text language sql stable security definer set search_path = public as $$
  select coalesce((select f.apelido from public.cam_ficha f where f.caminhao_id = p_caminhao_id),
                  (select 'Caminhão ' || c.placa from public.caminhao c where c.id = p_caminhao_id));
$$;

-- Quem recebe: gestor, substituto (se p_substituto) e o encarregado do caminhão, uma vez por telefone.
create or replace function public._cam_destinos(p_empresa_id uuid, p_caminhao_id uuid, p_substituto boolean default true)
returns table (papel text, nome text, telefone text, email text)
language sql stable security definer set search_path = public as $$
  with todos as (
    select x.papel, x.nome,
           public._cam_telefone(case when x.papel = 'encarregado' then f.telefone else x.telefone end) as telefone,
           coalesce(x.usuario_email, 'funcionario:' || x.funcionario_id::text) as email,
           case x.papel when 'gestor' then 1 when 'substituto' then 2 else 3 end as n
      from public.cam_pessoa x
      left join public.funcionario f on f.id = x.funcionario_id
     where x.empresa_id = p_empresa_id and public._cam_vale(x)
       and (x.papel = 'gestor' or (x.papel = 'substituto' and p_substituto)
            or (x.papel = 'encarregado' and x.caminhao_id = p_caminhao_id))
  )
  select distinct on (t.telefone) t.papel, t.nome, t.telefone, t.email
    from todos t where t.telefone is not null
   order by t.telefone, t.n;
$$;

-- As linhas de uma mensagem, até p_max letras. O que não cabe vira "e mais 3 na lista.": a mensagem não para no meio de uma
-- frase nem perde o link, que vem depois. Endereço escrito no campo chega desmontado: na mensagem, só o nosso abre.
create or replace function public._cam_juntar(p_linhas text[], p_max integer)
returns text language sql immutable set search_path = public as $$
  with l as (
    select x.linha, x.n, count(*) over () as total, sum(char_length(x.linha) + 1) over (order by x.n) as ate
      from (select regexp_replace(replace(y.linha, '://', ': '), '([^[:space:].])\.(?=[[:alnum:]]*[[:alpha:]])', '\1. ', 'g')
                     as linha, y.n
              from unnest(p_linhas) with ordinality y(linha, n)) x
  ), k as (
    select coalesce(max(l.n) filter (where l.ate <= case when l.n = l.total then p_max else p_max - 25 end), 0) as cabem,
           max(l.total) as total
      from l
  )
  select nullif(concat_ws(E'\n', (select string_agg(l.linha, E'\n' order by l.n) from l where l.n <= k.cabem),
                          case when k.total > k.cabem then 'e mais ' || (k.total - k.cabem) || ' na lista.' end), '')
    from k;
$$;

create or replace function public._cam_enfileirar(
  p_empresa_id uuid, p_email text, p_telefone text, p_texto text, p_chave text)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  insert into public.habilitacao_lembrete_fila (empresa_id, usuario_email, telefone, texto, dedup_key)
  values (p_empresa_id, p_email, p_telefone,
          left(p_texto, 1380) || E'\n' || coalesce((select left(e.nome, 80) from public.empresa e where e.id = p_empresa_id), '')
            || ', pelo SIGO Obras',
          p_chave)
  on conflict (dedup_key) do nothing;
  return found;
end;
$$;

-- Chama agora a função que esvazia a fila. Se a chamada falhar, o job da 0160 tenta de novo em até 30 minutos. Não uso
-- habilitacao_lembretes_acionar() porque ela recusa quem não é o servidor, e o gestor decide com a sessão dele.
create or replace function public._cam_acionar_envio()
returns void language plpgsql security definer set search_path = public as $$
begin
  perform net.http_post(
    url := 'https://fpyvdwpvxrubrkdwrqbs.supabase.co/functions/v1/habilitacao-lembretes',
    headers := jsonb_build_object('Content-Type', 'application/json'),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000);
exception when others then
  raise warning 'cam: não foi possível acionar o envio agora: %', sqlerrm;
end;
$$;

create or replace function public._cam_avisos_ligados(p_empresa_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.cam_config c where c.empresa_id = p_empresa_id and c.ativo and c.avisos);
$$;

-- Um celular em mãos erradas não enche o WhatsApp de ninguém: do que vem do campo, até 8 mensagens por hora de cada
-- caminhão em cada telefone. O que passar disso está na lista e no aviso do fim da tarde.
create or replace function public._cam_demais(p_chave text, p_telefone text)
returns boolean language sql stable security definer set search_path = public as $$
  select count(*) >= 8 from public.habilitacao_lembrete_fila f
   where f.telefone = p_telefone and f.criado_em > now() - interval '1 hour' and f.dedup_key like p_chave || '%';
$$;

create or replace function public._cam_parados(p_empresa_id uuid)
returns uuid[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(a.id), '{}') from public._cam_abertos(p_empresa_id) a where a.parado;
$$;

-- Compara o que estava parado antes com o que está agora: o que parou e o que foi liberado viram mensagem, uma por
-- caminhão e por pessoa. Devolve { problema_id: { em, para: [papéis] } } para a tela dizer quem foi avisado.
create or replace function public._cam_avisar_mudancas(p_empresa_id uuid, p_antes uuid[], p_do_campo boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_depois uuid[] := public._cam_parados(p_empresa_id);
  v_saida jsonb := '{}'::jsonb;
  v_papeis jsonb;
  c record;
  d record;
  v_texto text;
  v_chave text;
  v_enviou boolean := false;
begin
  if not public._cam_avisos_ligados(p_empresa_id) then
    return v_saida;
  end if;

  -- parou
  for c in
    select p.caminhao_id, array_agg(p.id order by p.ordem) as ids,
           string_agg(distinct public._cam_area_nome(p.caminhao_id, p.area), ', ') as areas,
           public._cam_juntar(array_agg(p.titulo || ': ' || left(p.texto, 140) || '. Visto por ' || p.visto_por_nome || ', '
             || public._cam_quando_texto(p.visto_em) || '.' order by p.ordem), 1100) as linhas
      from public.cam_problema p
     where p.id = any (v_depois) and not (p.id = any (p_antes))
     group by p.caminhao_id
  loop
    v_papeis := '[]'::jsonb;
    v_chave := 'cam:parou:' || c.caminhao_id::text || ':';
    for d in select * from public._cam_destinos(p_empresa_id, c.caminhao_id) loop
      continue when p_do_campo and public._cam_demais(v_chave, d.telefone);
      v_texto := public._cam_apelido(c.caminhao_id) || ': '
        || case when c.areas = 'caminhão' then 'parado'
                when c.areas ~ '( e |, )' then c.areas || ' parados'
                when c.areas like 'escada%' then c.areas || ' parada'
                else c.areas || ' parado' end || '.' || E'\n' || c.linhas || E'\n'
        || case when d.papel = 'encarregado' then 'O gestor também recebeu este aviso.'
                else 'Toque para decidir: ' || public._cam_link(p_empresa_id) end;
      if public._cam_enfileirar(p_empresa_id, d.email, d.telefone, v_texto, v_chave || gen_random_uuid()::text) then
        v_enviou := true;
        v_papeis := v_papeis || to_jsonb(d.papel);
      end if;
    end loop;
    select v_saida || jsonb_object_agg(x::text, jsonb_build_object('em', now(), 'para', v_papeis))
      into v_saida from unnest(c.ids) x;
  end loop;

  -- foi liberado
  for c in
    select p.caminhao_id,
           public._cam_juntar(array_agg(p.titulo || ': ' || case s.fechado_como
               when 'conserto' then 'consertado, registrado por ' || s.decidido_por
               when 'telefone' then 'liberado por telefone por ' || t.por_nome || ', anotado por '
                 || coalesce(t.anotado_por_nome, 'quem está com o caminhão') || '. Falta confirmar'
               when 'nao_defeito' then 'não é defeito, por ' || s.decidido_por
               when 'mesmo' then 'é o mesmo de outro aviso'
               else 'programado até ' || to_char(s.data_limite, 'DD/MM') || ', por ' || s.decidido_por end || '.'
             order by p.ordem), 1100) as linhas,
           bool_or(s.fechado_como = 'telefone') as telefone
      from public.cam_problema p
     cross join lateral public._cam_situacao(p.id) s
      left join public.cam_decisao t on t.id = s.tel_id
     where p.id = any (p_antes) and not (p.id = any (v_depois))
     group by p.caminhao_id
  loop
    select string_agg(distinct public._cam_area_nome(c.caminhao_id, a.area), ', ') into v_texto
      from public._cam_abertos(p_empresa_id, c.caminhao_id) a where a.parado;
    v_texto := public._cam_apelido(c.caminhao_id) || ': '
      || case when v_texto is null then 'liberado' else 'um defeito resolvido. Ainda parado: ' || v_texto end
      || '.' || E'\n' || c.linhas;
    v_chave := 'cam:liberou:' || c.caminhao_id::text || ':';
    for d in select * from public._cam_destinos(p_empresa_id, c.caminhao_id) loop
      continue when p_do_campo and public._cam_demais(v_chave, d.telefone);
      v_enviou := public._cam_enfileirar(p_empresa_id, d.email, d.telefone,
        v_texto || case when c.telefone and d.papel <> 'encarregado'
                        then E'\n' || 'Confirme: ' || public._cam_link(p_empresa_id) else '' end,
        v_chave || gen_random_uuid()::text) or v_enviou;
    end loop;
  end loop;

  if v_enviou then
    perform public._cam_acionar_envio();
  end if;
  return v_saida;
end;
$$;

-- ----------------------------------------------------------------------------
-- 9. O que chega do celular (só servidor)
-- ----------------------------------------------------------------------------
create or replace function public._cam_uuid(p_texto text)
returns uuid language sql immutable set search_path = public as $$
  select case when p_texto ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_texto::uuid end;
$$;

-- O funcionário deste CPF na empresa. Se a pessoa saiu e voltou, há duas linhas: vale a ativa.
create or replace function public._cam_funcionario(p_empresa_id uuid, p_cpf text)
returns public.funcionario language sql stable security definer set search_path = public as $$
  select f.* from public.funcionario f
   where f.empresa_id = p_empresa_id and regexp_replace(f.cpf, '\D', '', 'g') <> ''
     and public._cam_cpf(p_cpf) in (regexp_replace(f.cpf, '\D', '', 'g'), lpad(regexp_replace(f.cpf, '\D', '', 'g'), 11, '0'))
   order by (coalesce(f.ativo, true) and f.deleted_at is null) desc, f.updated_at desc limit 1;
$$;

-- Troca o que a pessoa digitou por quem ela é, antes de o registro ir para qualquer tabela: feito_por { id, nome, cpf }
-- vira { id, nome, confere, cpf_de }. O CPF só decide quando o id ou o nome que o celular mandou é da mesma pessoa. Se
-- não é, vale o que ela disse (a resposta a "Você é Pedro?" pode ter sido NÃO): alguém da empresa, pelo id, ou o nome
-- como foi digitado. `cpf_de` é então o nome de quem é o CPF: só o escritório vê. Nunca recusa.
create or replace function public._cam_identificar(p_empresa_id uuid, p_dados jsonb)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  q jsonb := p_dados -> 'feito_por';
  f public.funcionario%rowtype;   -- quem o celular disse que é
  d public.funcionario%rowtype;   -- de quem é o CPF
  v_confere boolean := false;
  v_cpf_de text;
begin
  if jsonb_typeof(q) is distinct from 'object' then
    return p_dados - 'feito_por';
  end if;
  select * into f from public.funcionario x where x.id = public._cam_uuid(q ->> 'id') and x.empresa_id = p_empresa_id;
  d := public._cam_funcionario(p_empresa_id, q ->> 'cpf');
  if d.id is null then
    if f.id is not null and public._cam_cpf(f.cpf) is null then
      v_confere := null;   -- o cadastro está sem CPF que sirva: não há com o que comparar
    end if;
  elsif public._cam_cpf(f.cpf) = public._cam_cpf(q ->> 'cpf')
     or public._cam_mesmo_nome(q ->> 'nome', d.nome_completo) then
    f := d;
    v_confere := true;
  else
    v_cpf_de := d.nome_completo;
  end if;
  return p_dados || jsonb_build_object('feito_por', jsonb_build_object('id', f.id,
    'nome', coalesce(f.nome_completo, public._cam_texto(q ->> 'nome', 120)), 'confere', v_confere, 'cpf_de', v_cpf_de));
end;
$$;

-- Quem fez, já trocado por _cam_identificar. Sem nome nenhum, vale quem entrou no celular. `celular_de`: o aparelho está
-- no nome de outra pessoa.
create or replace function public._cam_feito_por(
  p_envio public.cam_envio, out id uuid, out nome text, out celular_de text, out confere boolean)
language plpgsql stable security definer set search_path = public as $$
declare
  q jsonb := p_envio.dados -> 'feito_por';
  v_dono record;
begin
  select f.id, f.nome_completo as nome into v_dono
    from public.cam_aparelho a join public.funcionario f on f.id = a.funcionario_id
   where a.id = p_envio.aparelho_id;
  id := public._cam_uuid(q ->> 'id');
  nome := q ->> 'nome';
  confere := (q ->> 'confere')::boolean;
  if nome is null then
    id := v_dono.id;
    nome := v_dono.nome;
  elsif id is distinct from v_dono.id then
    celular_de := v_dono.nome;
  end if;
end;
$$;

create or replace function public._cam_caminhao_do_envio(p_envio public.cam_envio)
returns uuid language plpgsql stable security definer set search_path = public as $$
declare
  v uuid;
begin
  select c.id into v from public.caminhao c
   where c.id = public._cam_uuid(p_envio.dados ->> 'caminhao_id') and c.empresa_id = p_envio.empresa_id;
  if v is null then
    raise exception 'caminhão não encontrado';
  end if;
  return v;
end;
$$;

-- O item do modelo. Versão desconhecida ou item que saiu: procura na mais nova.
create or replace function public._cam_item(p_versao integer, p_chave text)
returns jsonb language sql stable security definer set search_path = public as $$
  select x.item from (
    select m.versao, i.item from public.cam_checklist_modelo m
     cross join lateral jsonb_array_elements(m.itens) as i(item)
     where i.item ->> 'chave' = p_chave
  ) x order by (x.versao = p_versao) desc, x.versao desc limit 1;
$$;

create or replace function public._cam_arquivos_receber(
  p_envio public.cam_envio, p_registro_tipo text, p_registro_id uuid, p_caminhao_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  f jsonb;
  v_sha text;
  v_tirada timestamptz;
begin
  if jsonb_typeof(p_envio.dados -> 'arquivos') is distinct from 'array' then
    return;
  end if;
  for f in select value from jsonb_array_elements(p_envio.dados -> 'arquivos') limit 500 loop
    continue when public._cam_uuid(f ->> 'id') is null;
    v_sha := lower(coalesce(f ->> 'sha256', ''));
    begin
      v_tirada := case when f ->> 'tirada_em' is not null
                       then public._cam_corrigir(f ->> 'tirada_em', p_envio.diferenca_relogio_s) end;
    exception when data_exception then
      v_tirada := null;   -- a foto vale mesmo sem a hora
    end;
    insert into public.cam_arquivo (id, empresa_id, caminhao_id, registro_tipo, registro_id, ponto, n, motivo, sha256,
                                 tirada_em, aparelho_id)
    values ((f ->> 'id')::uuid, p_envio.empresa_id, p_caminhao_id, p_registro_tipo, p_registro_id,
            coalesce(public._cam_texto(f ->> 'ponto', 60), 'dano'),
            case when f ->> 'n' ~ '^\d{1,3}$' then (f ->> 'n')::integer else 1 end,
            coalesce(public._cam_texto(f ->> 'motivo', 200),
                     case when v_sha !~ '^[0-9a-f]{64}$' then 'sem arquivo' end),
            case when v_sha ~ '^[0-9a-f]{64}$' then v_sha end, v_tirada, p_envio.aparelho_id)
    on conflict (id) do nothing;
  end loop;
end;
$$;

-- Chegou depois de resolvido? A última hora em que outro dia já teve este item bom, ou em que o mesmo defeito foi
-- resolvido, depois de p_quando; nula = não. "Outra coisa" não tem com o que comparar. p_fora: um problema a não olhar.
create or replace function public._cam_bom_depois(
  p_caminhao_id uuid, p_chave text, p_quando timestamptz, p_fora uuid default null)
returns timestamptz language sql stable security definer set search_path = public as $$
  select case when p_chave <> 'dano' then greatest(
    (select max(coalesce(c.fim, c.inicio)) from public.cam_checklist c
       join public.cam_checklist_item i on i.checklist_id = c.id
      where c.caminhao_id = p_caminhao_id and c.dia > public._cam_dia(p_quando) and i.chave = p_chave and i.resposta = 'ok'),
    (select max(s.fechado_em) from public.cam_problema x cross join lateral public._cam_situacao(x.id) s
      where x.caminhao_id = p_caminhao_id and x.item_chave = p_chave and x.id is distinct from p_fora
        and s.situacao = 'fechado' and s.fechado_como <> 'mesmo' and s.fechado_em > p_quando)) end;
$$;

-- Cria o problema. p_dados vem do registro "problema" ou do item do checklist.
create or replace function public._cam_problema_criar(
  p_envio public.cam_envio, p_id uuid, p_caminhao_id uuid, p_origem text, p_dados jsonb, p_quando timestamptz)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_chave text := coalesce(nullif(p_dados ->> 'item', ''), 'dano');
  v_item jsonb;
  v_da boolean := (p_dados ->> 'da_para_usar')::boolean;
  v_noite boolean := (p_dados ->> 'noite_ou_chuva')::boolean;
  v_dia date := public._cam_dia(p_quando);
  v_por record;
begin
  if v_chave = 'dano' then
    v_item := '{"aviso":"Outra coisa","area":"caminhao","para":false,"so_corretiva":false}'::jsonb;
  else
    v_item := public._cam_item(nullif(p_dados ->> 'modelo_versao', '')::integer, v_chave);
    if v_item is null or v_item ->> 'area' is null then
      raise exception 'item desconhecido: %', left(v_chave, 60);
    end if;
  end if;
  if v_noite then
    v_da := false;   -- à noite ou com chuva, farol ou limpador com defeito também impede a saída
  end if;
  select * into v_por from public._cam_feito_por(p_envio);

  insert into public.cam_problema (id, empresa_id, caminhao_id, origem, item_chave, titulo, texto, area, para,
    so_corretiva, da_para_usar, noite_ou_chuva, visto_por_id, visto_por_nome, celular_de_nome, aparelho_id, visto_em,
    dia, km, bom_em)
  values (p_id, p_envio.empresa_id, p_caminhao_id, p_origem, v_chave, v_item ->> 'aviso',
    coalesce(public._cam_texto(p_dados ->> 'texto'),
      case when p_dados -> 'arquivos' @> '[{"ponto":"audio"}]'::jsonb then 'Falou no áudio' else 'Sem descrição' end),
    v_item ->> 'area', (v_item ->> 'para')::boolean or v_da is false, (v_item ->> 'so_corretiva')::boolean,
    v_da, v_noite, v_por.id, v_por.nome, v_por.celular_de, p_envio.aparelho_id, p_quando, v_dia,
    nullif(p_dados ->> 'km', '')::numeric, public._cam_bom_depois(p_caminhao_id, v_chave, p_quando));
  return p_id;
end;
$$;

create or replace function public._cam_receber_problema(p_envio public.cam_envio)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  d jsonb := p_envio.dados;
  v_caminhao uuid := public._cam_caminhao_do_envio(p_envio);
  v_origem text := coalesce(nullif(d ->> 'origem', ''), 'avulso');
begin
  if v_origem not in ('checklist','avulso','foto_dano') then
    raise exception 'origem desconhecida';
  end if;
  -- o checklist pode ter chegado antes e criado o problema a partir do item: aí faltam só as fotos
  if not exists (select 1 from public.cam_problema x where x.id = p_envio.id and x.empresa_id = p_envio.empresa_id) then
    perform public._cam_problema_criar(p_envio, p_envio.id, v_caminhao, v_origem, d,
      public._cam_corrigir(d ->> 'feito_em', p_envio.diferenca_relogio_s));
  end if;
  perform public._cam_arquivos_receber(p_envio, 'problema', p_envio.id, v_caminhao);
  return v_caminhao;
end;
$$;

-- O problema de que o celular fala. Se já foi fechado e o mesmo defeito voltou, ele virou outro problema, ligado a este: é
-- desse que se fala. Sem internet, o celular só conhece o antigo.
create or replace function public._cam_problema_do_envio(p_envio public.cam_envio, p_quando timestamptz)
returns public.cam_problema language plpgsql stable security definer set search_path = public as $$
declare
  p public.cam_problema%rowtype;
  v public.cam_problema%rowtype;
begin
  select * into p from public.cam_problema x
   where x.id = public._cam_uuid(p_envio.dados ->> 'problema_id') and x.empresa_id = p_envio.empresa_id;
  if not found then
    raise exception 'problema não encontrado';
  end if;
  while (select s.situacao from public._cam_situacao(p.id) s) = 'fechado' loop
    select * into v from public.cam_problema x
     where x.caminhao_id = p.caminhao_id and x.repetido_de = p.id and x.visto_em <= p_quando
     order by x.visto_em desc limit 1;
    exit when not found;
    p := v;
  end loop;
  return p;
end;
$$;

-- "É o mesmo?", "Igual", "Piorou" e a KM da tela "Não saia".
create or replace function public._cam_receber_registro(p_envio public.cam_envio)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  d jsonb := p_envio.dados;
  p public.cam_problema%rowtype;
  s record;
  v_tipo text := d ->> 'tipo';
  v_quando timestamptz := public._cam_corrigir(d ->> 'feito_em', p_envio.diferenca_relogio_s);
  v_da boolean := (d ->> 'da_para_usar')::boolean;
  v_por record;
begin
  if v_tipo is null or v_tipo not in ('de_novo','igual','piorou','km') then
    raise exception 'registro desconhecido';
  end if;
  p := public._cam_problema_do_envio(p_envio, v_quando);
  select * into v_por from public._cam_feito_por(p_envio);
  select * into s from public._cam_situacao(p.id);

  if v_tipo <> 'km' and s.fechado_em is not null
     and (v_quando > s.fechado_em or (v_tipo = 'piorou' and s.fechado_como = 'nao_defeito')) then
    -- apareceu de novo depois de fechado: problema novo, ligado ao antigo
    insert into public.cam_problema (id, empresa_id, caminhao_id, origem, item_chave, titulo, texto, area, para,
      so_corretiva, da_para_usar, visto_por_id, visto_por_nome, celular_de_nome, aparelho_id, visto_em, dia, km,
      bom_em, repetido_de)
    values (p_envio.id, p.empresa_id, p.caminhao_id, 'repetido', p.item_chave, p.titulo,
      coalesce(public._cam_texto(d ->> 'texto'), p.texto), p.area,
      p.para or v_da is false, p.so_corretiva, coalesce(v_da, p.da_para_usar), v_por.id, v_por.nome, v_por.celular_de,
      p_envio.aparelho_id, v_quando, public._cam_dia(v_quando), nullif(d ->> 'km', '')::numeric,
      public._cam_bom_depois(p.caminhao_id, p.item_chave, v_quando, p.id), p.id);
    perform public._cam_arquivos_receber(p_envio, 'problema', p_envio.id, p.caminhao_id);
    return p.caminhao_id;
  end if;

  insert into public.cam_problema_registro (id, empresa_id, problema_id, tipo, texto, da_para_usar, km, feito_por_id,
    feito_por_nome, aparelho_id, checklist_id, quando, dia)
  values (p_envio.id, p.empresa_id, p.id, v_tipo, public._cam_texto(d ->> 'texto'), v_da,
    nullif(d ->> 'km', '')::numeric, v_por.id, v_por.nome, p_envio.aparelho_id,
    public._cam_uuid(d ->> 'checklist_id'), v_quando, public._cam_dia(v_quando));
  perform public._cam_arquivos_receber(p_envio, 'registro', p_envio.id, p.caminhao_id);
  return p.caminhao_id;
end;
$$;

-- "Liberou por telefone": quem liberou e um dos dois motivos que valem.
create or replace function public._cam_receber_liberacao(p_envio public.cam_envio)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  d jsonb := p_envio.dados;
  p public.cam_problema%rowtype;
  v_papel text := d ->> 'quem';
  v_tipo text := case d ->> 'disse' when 'consertado' then 'tel_consertado' when 'nao_defeito' then 'tel_nao_defeito' end;
  v_quando timestamptz := public._cam_corrigir(d ->> 'feito_em', p_envio.diferenca_relogio_s);
  v_pessoa public.cam_pessoa%rowtype;
  v_por record;
begin
  if v_tipo is null or v_papel is null or v_papel not in ('gestor','substituto') then
    raise exception 'liberação sem quem liberou ou sem o motivo';
  end if;
  p := public._cam_problema_do_envio(p_envio, v_quando);
  select * into v_pessoa from public.cam_pessoa x
   where x.empresa_id = p_envio.empresa_id and x.papel in ('gestor','substituto')
     and (x.id = public._cam_uuid(d ->> 'pessoa_id') or (x.ativo and x.papel = v_papel))
   order by (x.id = public._cam_uuid(d ->> 'pessoa_id')) desc nulls last limit 1;
  select * into v_por from public._cam_feito_por(p_envio);

  insert into public.cam_decisao (id, empresa_id, problema_id, tipo, motivo, por_papel, por_pessoa_id, por_nome,
    por_email, anotado_por_id, anotado_por_nome, aparelho_id, quando)
  values (p_envio.id, p.empresa_id, p.id, v_tipo, public._cam_texto(d ->> 'texto'), v_papel, v_pessoa.id,
    coalesce(v_pessoa.nome, case v_papel when 'gestor' then 'o gestor' else 'o substituto' end), v_pessoa.usuario_email,
    v_por.id, v_por.nome, p_envio.aparelho_id, v_quando);
  return p.caminhao_id;
end;
$$;

-- O caminhão estava parado e a KM do checklist seguinte andou mais de 1 km sem ninguém liberar: fica marcado.
create or replace function public._cam_conferir_rodou(p_checklist public.cam_checklist)
returns void language plpgsql security definer set search_path = public as $$
declare
  p record;
  v_base numeric;
begin
  for p in
    select x.id, x.km, x.visto_em, x.empresa_id
      from public.cam_problema x cross join lateral public._cam_situacao(x.id) s
     where x.caminhao_id = p_checklist.caminhao_id and x.area = 'caminhao' and x.visto_em < p_checklist.inicio
       and public._cam_dentro(s.paradas, p_checklist.inicio)
       and not exists (select 1 from public.cam_problema_registro r where r.problema_id = x.id and r.tipo = 'rodou'
                          and public._cam_dentro(s.paradas, r.quando))
  loop
    v_base := coalesce(
      (select r.km from public.cam_problema_registro r
        where r.problema_id = p.id and r.tipo = 'km' and r.km is not null and r.quando <= p_checklist.inicio
        order by r.quando desc limit 1),
      p.km,
      -- só checklist que acabou depois do defeito: a KM da manhã acusaria de "rodou" quem avisou no meio da tarde
      (select c.km from public.cam_checklist c
        where c.caminhao_id = p_checklist.caminhao_id and c.id <> p_checklist.id and c.km is not null
          and c.inicio < p_checklist.inicio and coalesce(c.fim, c.inicio) >= p.visto_em
        order by c.inicio desc limit 1));
    if v_base is not null and p_checklist.km - v_base > 1 then
      insert into public.cam_problema_registro (id, empresa_id, problema_id, tipo, texto, km, feito_por_id,
        feito_por_nome, aparelho_id, checklist_id, quando, dia)
      values (gen_random_uuid(), p.empresa_id, p.id, 'rodou',
        'Rodou ' || trim(to_char(p_checklist.km - v_base, 'FM999999990')) || ' km sem liberação',
        p_checklist.km, p_checklist.feito_por_id, p_checklist.feito_por_nome, p_checklist.aparelho_id, p_checklist.id,
        p_checklist.inicio, p_checklist.dia);
    end if;
  end loop;
end;
$$;

create or replace function public._cam_receber_checklist(p_envio public.cam_envio)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  d jsonb := p_envio.dados;
  v_caminhao uuid := public._cam_caminhao_do_envio(p_envio);
  v_parte text := d ->> 'parte';
  v_inicio timestamptz := public._cam_corrigir(d ->> 'inicio', p_envio.diferenca_relogio_s);
  v_fim timestamptz := case when d ->> 'fim' is not null
                            then public._cam_corrigir(d ->> 'fim', p_envio.diferenca_relogio_s) end;
  v_versao integer;
  v_por record;
  v_c public.cam_checklist%rowtype;
  i jsonb;
  v_item jsonb;
  v_resp text;
  v_prob uuid;
begin
  if v_parte is null or v_parte not in ('motorista','operador') then
    raise exception 'parte do checklist desconhecida';
  end if;
  select m.versao into v_versao from public.cam_checklist_modelo m
   order by (m.versao = nullif(d ->> 'modelo_versao', '')::integer) desc nulls last, m.versao desc limit 1;
  select * into v_por from public._cam_feito_por(p_envio);

  insert into public.cam_checklist (id, empresa_id, caminhao_id, parte, dia, modelo_versao, terminado, resposta, km,
    km_motivo, opera_tambem, inicio, fim, feito_por_id, feito_por_nome, cpf_confere, celular_de_nome, aparelho_id,
    fora_da_lista, sem_internet, diferenca_relogio_s)
  values (p_envio.id, p_envio.empresa_id, v_caminhao, v_parte, public._cam_dia(v_inicio), v_versao,
    coalesce((d ->> 'terminado')::boolean, false),
    case when d ->> 'resposta' in ('pode_sair','sem_munck','nao_saia') then d ->> 'resposta' end,
    case when v_parte = 'motorista' then nullif(d ->> 'km', '')::numeric end, public._cam_texto(d ->> 'km_motivo', 200),
    (d ->> 'opera_tambem')::boolean, v_inicio, v_fim, v_por.id, v_por.nome, v_por.confere, v_por.celular_de,
    p_envio.aparelho_id,
    not exists (select 1 from public.cam_pessoa x where x.caminhao_id = v_caminhao and public._cam_vale(x)
                   and x.funcionario_id = v_por.id
                   and x.papel = case v_parte when 'motorista' then 'dirige' else 'opera' end),
    -- o celular preso num Wi-Fi sem internet diz que tem sinal: a demora para chegar conta a verdade
    coalesce((d ->> 'sem_internet')::boolean, false) or coalesce(now() - v_fim > interval '10 minutes', false),
    p_envio.diferenca_relogio_s)
  returning * into v_c;

  if jsonb_typeof(d -> 'itens') = 'array' then
    for i in select value from jsonb_array_elements(d -> 'itens') limit 60 loop
      v_resp := coalesce(i ->> 'resposta', 'sem_resposta');
      if v_resp not in ('ok','problema','nao_se_aplica','sem_resposta') then
        raise exception 'resposta desconhecida: %', left(v_resp, 40);
      end if;
      v_item := public._cam_item(v_versao, i ->> 'chave');
      if v_item is null then
        raise exception 'item desconhecido: %', left(coalesce(i ->> 'chave', ''), 60);
      end if;
      v_prob := public._cam_uuid(i ->> 'problema_id');
      if v_resp = 'problema' and (v_prob is null or not exists (
           select 1 from public.cam_problema x where x.id = v_prob and x.empresa_id = p_envio.empresa_id)) then
        -- o problema viaja em registro próprio, antes; se não chegou, nasce daqui para não se perder
        v_prob := public._cam_problema_criar(p_envio, coalesce(v_prob, gen_random_uuid()), v_caminhao, 'checklist',
          i || jsonb_build_object('item', i ->> 'chave', 'modelo_versao', v_versao, 'km', d ->> 'km'),
          coalesce(v_fim, v_inicio));
      end if;
      insert into public.cam_checklist_item (checklist_id, chave, empresa_id, pergunta, resposta, trocou, texto, problema_id)
      values (v_c.id, i ->> 'chave', p_envio.empresa_id,
        (v_item ->> 'nome') || coalesce(': ' || nullif(v_item ->> 'dica', ''), ''), v_resp,
        v_resp = 'ok' and coalesce((i ->> 'trocou')::boolean, false), public._cam_texto(i ->> 'texto'),
        case when v_resp = 'problema' then v_prob end)
      on conflict (checklist_id, chave) do nothing;
    end loop;
  end if;
  perform public._cam_arquivos_receber(p_envio, 'checklist', v_c.id, v_caminhao);

  if v_parte = 'motorista' and jsonb_typeof(d -> 'abastecimento') = 'object' then
    insert into public.cam_abastecimento (empresa_id, caminhao_id, checklist_id, dia, km, litros, litros_motivo, encheu,
      media_dita, feito_por_id, feito_por_nome, quando)
    values (p_envio.empresa_id, v_caminhao, v_c.id, v_c.dia, nullif(v_c.km, 0),
      nullif(d -> 'abastecimento' ->> 'litros', '')::numeric,
      public._cam_texto(d -> 'abastecimento' ->> 'litros_motivo', 200), (d -> 'abastecimento' ->> 'encheu')::boolean,
      nullif(d -> 'abastecimento' ->> 'media', '')::numeric, v_por.id, v_por.nome, coalesce(v_fim, v_inicio));
  end if;

  if v_parte = 'motorista' and v_c.km > 0 then
    -- KM que chega atrasada não baixa a atual; KM menor no checklist mais novo só vale se a pessoa confirmou
    update public.caminhao c set km_atual = v_c.km
     where c.id = v_caminhao
       and not exists (select 1 from public.cam_checklist x
                        where x.caminhao_id = v_caminhao and x.km is not null and x.inicio > v_c.inicio)
       and (c.km_atual is null or v_c.km >= c.km_atual or coalesce((d ->> 'km_confirmada')::boolean, false));
    perform public._cam_conferir_rodou(v_c);
  end if;
  return v_caminhao;
end;
$$;

-- A mesma ferramenta, do mesmo dono, que ainda estava ruim naquela hora: aberta, ou resolvida só depois.
create or replace function public._cam_pendencia_achar(
  p_ferramenta_id uuid, p_de text, p_caminhao_id uuid, p_funcionario_id uuid, p_quando timestamptz)
returns uuid language sql stable security definer set search_path = public as $$
  select p.id from public.cam_pendencia p left join public.cam_pendencia_baixa b on b.pendencia_id = p.id
   where p.ferramenta_id = p_ferramenta_id and p.de = p_de
     and case p_de when 'caminhao' then p.caminhao_id = p_caminhao_id
                   else p.funcionario_id is not distinct from p_funcionario_id end
     and (b.pendencia_id is null or b.em > p_quando)
   order by (b.pendencia_id is null) desc, p.em desc limit 1;
$$;

-- As vistorias podem chegar fora de ordem (a de ontem, sem internet, depois da de hoje): vale a hora em que foram feitas.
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
    not exists (select 1 from public.cam_pessoa x where x.empresa_id = p_envio.empresa_id and public._cam_vale(x)
                   and x.funcionario_id = v_por.id
                   and case v_de when 'caminhao' then x.caminhao_id = v_caminhao else x.papel = 'eletricista' end),
    coalesce((d ->> 'sem_internet')::boolean, false) or coalesce(now() - v_fim > interval '10 minutes', false),
    p_envio.diferenca_relogio_s);

  if jsonb_typeof(d -> 'itens') = 'array' then
    for i in select value from jsonb_array_elements(d -> 'itens') limit 500 loop
      v_resp := coalesce(i ->> 'resposta', 'sem_resposta');
      if v_resp not in ('boa','falta','quebrada','sem_resposta') then
        raise exception 'resposta desconhecida: %', left(v_resp, 40);
      end if;
      select * into f from public.cam_ferramenta x
       where x.id = public._cam_uuid(i ->> 'ferramenta_id') and x.empresa_id = p_envio.empresa_id;
      if not found then
        raise exception 'ferramenta desconhecida: %', left(coalesce(i ->> 'nome', ''), 60);
      end if;
      v_pend := null;
      if v_resp in ('falta','quebrada') then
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

create or replace function public._cam_processar(p_envio public.cam_envio)
returns uuid language plpgsql security definer set search_path = public as $$
begin
  case p_envio.tipo
    when 'problema' then return public._cam_receber_problema(p_envio);
    when 'registro' then return public._cam_receber_registro(p_envio);
    when 'liberacao' then return public._cam_receber_liberacao(p_envio);
    when 'checklist' then return public._cam_receber_checklist(p_envio);
    when 'vistoria' then return public._cam_receber_vistoria(p_envio);
    else raise exception 'tipo de registro desconhecido: %', left(p_envio.tipo, 40);
  end case;
end;
$$;

-- A porta de entrada dos registros. Cada um é independente: o que não se entende fica separado, e o resto entra.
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
        if not (v_caminhao = any (v_caminhoes)) then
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
-- 10. O que o celular baixa (só servidor)
-- ----------------------------------------------------------------------------
-- O problema para as telas: o celular mostra "Conserto marcado" e "É o mesmo?"; o escritório acrescenta fotos e
-- histórico.
create or replace function public._cam_problema_json(p_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', p.id, 'caminhao_id', p.caminhao_id, 'caminhao', public._cam_apelido(p.caminhao_id),
    'origem', p.origem, 'item', p.item_chave, 'titulo', p.titulo, 'texto', p.texto, 'area', p.area,
    'area_nome', public._cam_area_nome(p.caminhao_id, p.area), 'para', p.para, 'so_corretiva', p.so_corretiva,
    'da_para_usar', p.da_para_usar, 'noite_ou_chuva', p.noite_ou_chuva, 'atrasado', p.bom_em is not null,
    'visto_por', p.visto_por_nome, 'celular_de', p.celular_de_nome, 'visto_em', p.visto_em, 'dia', p.dia,
    'chegou_em', p.chegou_em, 'km', p.km, 'repetido_de', p.repetido_de)
  || jsonb_build_object(
    'situacao', s.situacao, 'parado', s.parado, 'parou_em', s.parou_em, 'fechado_em', s.fechado_em,
    'fechado_como', s.fechado_como, 'data_limite', s.data_limite, 'adiado', s.adiado, 'exige_motivo', s.exige_motivo,
    'piorou', s.piorou, 'avisos', s.avisos, 'quem_conserta', s.quem_conserta, 'decidido_por', s.decidido_por,
    'decidido_em', s.decidido_em, 'motivo', s.motivo, 'tel_negada', s.tel_negada,
    'vencida', s.situacao = 'programada' and s.data_limite < public._cam_hoje(),
    'vence_amanha', s.situacao = 'programada' and s.data_limite = public._cam_hoje() + 1,
    'telefone', (select jsonb_build_object('id', t.id, 'disse', substr(t.tipo, 5), 'papel', t.por_papel, 'quem', t.por_nome,
                          'quem_email', t.por_email, 'anotado_por', t.anotado_por_nome, 'em', t.quando,
                          'quem_ativo', public._cam_decide(p.empresa_id, t.por_email))
                   from public.cam_decisao t where t.id = s.tel_id),
    -- só enquanto a hora cai num período parado: a ligação que chega depois, feita antes de sair, desfaz a marca
    'rodou', (select jsonb_build_object('texto', r.texto, 'em', r.quando, 'por', r.feito_por_nome)
                from public.cam_problema_registro r where r.problema_id = p.id and r.tipo = 'rodou'
                 and public._cam_dentro(s.paradas, r.quando) order by r.ordem limit 1))
    from public.cam_problema p cross join lateral public._cam_situacao(p.id) s
   where p.id = p_id;
$$;

-- As ferramentas que faltam ou estão com defeito e ninguém resolveu. A que saiu da lista, ou que este caminhão não tem, não
-- aparece. O que a pessoa disse vem da última vistoria que a encontrou ruim.
create or replace function public._cam_pendencias(p_empresa_id uuid)
returns table (id uuid, caminhao_id uuid, funcionario_id uuid, de text, ferramenta_id uuid, ferramenta text, foto_ref text,
  tipo text, faltam integer, texto text, por text, em timestamptz, visto_em timestamptz, vistoria_id uuid)
language sql stable security definer set search_path = public as $$
  select p.id, p.caminhao_id, p.funcionario_id, p.de, f.id, f.nome, f.foto_ref, u.resposta, u.faltam, u.texto,
         u.feito_por_nome, p.em, u.quando, u.vistoria_id
    from public.cam_pendencia p join public.cam_ferramenta f on f.id = p.ferramenta_id
    left join public.cam_ferramenta_caminhao x on x.ferramenta_id = f.id and x.caminhao_id = p.caminhao_id
   cross join lateral (
     select i.resposta, i.faltam, i.texto, v.feito_por_nome, coalesce(v.fim, v.inicio) as quando, v.id as vistoria_id
       from public.cam_vistoria_item i join public.cam_vistoria v on v.id = i.vistoria_id
      where i.pendencia_id = p.id order by coalesce(v.fim, v.inicio) desc limit 1) u
   where p.empresa_id = p_empresa_id and f.ativo
     and case p.de when 'caminhao' then f.caminhao and coalesce(x.quantidade, 1) > 0 else f.eletricista end
     and not exists (select 1 from public.cam_pendencia_baixa b where b.pendencia_id = p.id);
$$;

-- Uma vistoria em números.
create or replace function public._cam_vistoria_json(p_vistoria_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', v.id, 'de', v.de, 'funcionario_id', v.feito_por_id, 'por', v.feito_por_nome,
           'cpf_confere', v.cpf_confere, 'celular_de', v.celular_de_nome, 'inicio', v.inicio, 'fim', v.fim,
           'em', coalesce(v.fim, v.inicio),
           'terminado', v.terminado, 'sem_internet', v.sem_internet, 'fora_da_lista', v.fora_da_lista,
           'total', i.total, 'boas', i.boas, 'faltando', i.faltando, 'quebradas', i.quebradas,
           'sem_resposta', i.sem_resposta, 'fotos', a.fotos, 'fotos_chegaram', a.chegaram)
    from public.cam_vistoria v
   cross join lateral (
     select count(*) as total, count(*) filter (where x.resposta = 'boa') as boas,
            count(*) filter (where x.resposta = 'falta') as faltando,
            count(*) filter (where x.resposta = 'quebrada') as quebradas,
            count(*) filter (where x.resposta = 'sem_resposta') as sem_resposta
       from public.cam_vistoria_item x where x.vistoria_id = v.id) i
   cross join lateral (
     select count(*) as fotos, count(c.arquivo_id) as chegaram
       from public.cam_arquivo x left join public.cam_arquivo_chegada c on c.arquivo_id = x.id
      where x.registro_id = v.id and x.motivo is null and x.ponto not like 'audio%') a
   where v.id = p_vistoria_id;
$$;

-- O caminhão para o celular: o que ele tem, quem é a equipe, o que está aberto e o que já foi feito hoje.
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
    'tem_tacografo', f.tem_tacografo, 'sem_uso', f.sem_uso_desde is not null, 'sem_uso_motivo', f.sem_uso_motivo,
    'abastecimento', public._cam_abastecimento_json(c.id),
    'equipe', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'nome', p.nome_completo, 'papeis', q.papeis,
                                'confere', public._cam_confere(p.id, p.cpf)) order by p.nome_completo), '[]'::jsonb)
                 from (select x.funcionario_id, jsonb_agg(x.papel order by x.papel) as papeis
                         from public.cam_pessoa x where x.caminhao_id = c.id and public._cam_vale(x) group by 1) q
                 join public.funcionario p on p.id = q.funcionario_id),
    'parado', jsonb_build_object(
      'caminhao', exists (select 1 from aberto a where a.parado and a.area = 'caminhao'),
      'munck', exists (select 1 from aberto a where a.parado and a.area = 'munck'),
      'escada', exists (select 1 from aberto a where a.parado and a.area = 'escada')),
    -- o e-mail do gestor não vai para o celular
    'problemas', (select coalesce(jsonb_agg(public._cam_problema_json(a.id) #- '{telefone,quem_email}'), '[]'::jsonb) from aberto a),
    'ferramentas_dif', (select coalesce(jsonb_object_agg(x.ferramenta_id, x.quantidade), '{}'::jsonb)
                          from public.cam_ferramenta_caminhao x where x.caminhao_id = c.id),
    -- as do caminhão e as de quem é eletricista nele, em qualquer caminhão que tenha aparecido
    'pendencias', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'ferramenta_id', p.ferramenta_id,
                            'funcionario_id', p.funcionario_id, 'de', p.de, 'tipo', p.tipo, 'em', p.em, 'por', p.por)), '[]'::jsonb)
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

create or replace function public._cam_decide_json(p_empresa_id uuid, p_papel text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', x.id, 'nome', x.nome, 'telefone', x.telefone)
    from public.cam_pessoa x
   where x.empresa_id = p_empresa_id and x.papel = p_papel and public._cam_vale(x);
$$;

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
    -- foto = a versão da foto cadastrada: mudou, o celular baixa de novo (cam_ferramenta_fotos)
    'ferramentas', jsonb_build_object(
      'foto', (select g.foto_ferramentas from public.cam_config g where g.empresa_id = a.empresa_id),
      'itens', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'nome', x.nome, 'caminhao', x.caminhao,
                         'eletricista', x.eletricista, 'quantidade', x.quantidade,
                         'quantidade_eletricista', x.quantidade_eletricista, 'foto', left(md5(x.foto_ref), 12))
                         order by x.ordem, x.nome), '[]'::jsonb)
                  from public.cam_ferramenta x
                 where x.empresa_id = a.empresa_id and x.ativo and (x.caminhao or x.eletricista))),
    'caminhoes', (select coalesce(jsonb_agg(public._cam_caminhao_json(c.id) order by f.apelido, c.placa), '[]'::jsonb)
                    from public.cam_ficha f join public.caminhao c on c.id = f.caminhao_id
                   where f.empresa_id = a.empresa_id and f.no_checklist
                     and coalesce(c.ativo, true) and c.deleted_at is null));
end;
$$;

create or replace function public.cam_situacao_caminhao(p_aparelho_id uuid, p_caminhao_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public._cam_exigir_servidor();
  return (select public._cam_caminhao_json(c.id)
            from public.cam_aparelho a join public.caminhao c on c.empresa_id = a.empresa_id and c.id = p_caminhao_id
           where a.id = p_aparelho_id);
end;
$$;

-- As fotos cadastradas, para o celular guardar e mostrar sem internet. A função portal-campo troca a ref por um endereço
-- que vence em minutos.
create or replace function public.cam_ferramenta_fotos(p_aparelho_id uuid, p_ids jsonb)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public._cam_exigir_servidor();
  return (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'ref', x.foto_ref)), '[]'::jsonb)
            from public.cam_aparelho a join public.cam_ferramenta x on x.empresa_id = a.empresa_id
           where a.id = p_aparelho_id and p_ids ? x.id::text and x.ativo and x.foto_ref is not null);
end;
$$;

-- ----------------------------------------------------------------------------
-- 11. O celular liberado, as fotos e a leitura da KM (só servidor)
-- ----------------------------------------------------------------------------
-- 60 dias sem contato: a pessoa entra de novo, com internet.
create or replace function public._cam_vencido(p_ultimo_contato timestamptz)
returns boolean language sql stable set search_path = public as $$
  select p_ultimo_contato < now() - interval '60 days';
$$;

-- A primeira entrada de um celular (precisa de internet). O link diz a empresa; o CPF, a pessoa. Repetir com o mesmo
-- segredo devolve o mesmo aparelho: a resposta pode ter se perdido no caminho.
-- p_dados: { link, nome, cpf, sou_eu, resumo, descricao, versao_pagina }
-- Recusou: { ok: false, motivo, nome, outra }. `outra`: este celular é de outra empresa, e lá ele ainda vale.
create or replace function public.cam_aparelho_liberar(p_dados jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  g public.cam_config%rowtype;
  f public.funcionario%rowtype;
  a public.cam_aparelho%rowtype;
  v_nao jsonb := jsonb_build_object('ok', false);
begin
  perform public._cam_exigir_servidor();
  select * into g from public.cam_config where link = p_dados ->> 'link';
  if not found then
    return v_nao || jsonb_build_object('motivo', 'nao_existe');
  end if;
  select * into a from public.cam_aparelho where resumo = p_dados ->> 'resumo';
  if a.empresa_id <> g.empresa_id then
    if public.cam_aparelho_ver(a.resumo) ->> 'caiu' is null then
      v_nao := v_nao || jsonb_build_object('outra', true);
    end if;
  end if;
  if not g.ativo then
    return v_nao || jsonb_build_object('motivo', 'desligado');
  end if;
  f := public._cam_funcionario(g.empresa_id, p_dados ->> 'cpf');
  -- o CPF sozinho não abre: o "sou eu" também precisa de um nome
  if f.id is null or char_length(array_to_string(public._cam_palavras(p_dados ->> 'nome'), '')) < 2 then
    return v_nao || jsonb_build_object('motivo', 'nao_achei');
  end if;
  -- apelido, ou nome escrito de outro jeito: a tela pergunta "Você é José?" (só o primeiro nome sai daqui) e, com o SIM,
  -- pede de novo
  if p_dados ->> 'sou_eu' is distinct from 'true' and not public._cam_mesmo_nome(p_dados ->> 'nome', f.nome_completo) then
    return v_nao || jsonb_build_object('motivo', 'nome', 'nome', split_part(btrim(f.nome_completo), ' ', 1));
  end if;
  if not coalesce(f.ativo, true) or f.deleted_at is not null then
    return v_nao || jsonb_build_object('motivo', 'pessoa_inativa');
  end if;
  if a.empresa_id <> g.empresa_id or a.cancelado_em is not null or public._cam_vencido(a.ultimo_contato) then
    return jsonb_build_object('ok', false, 'motivo', 'de_novo');   -- a página faz outro segredo
  end if;
  insert into public.cam_aparelho (empresa_id, funcionario_id, resumo, descricao, versao_pagina)
  values (g.empresa_id, f.id, p_dados ->> 'resumo', public._cam_texto(p_dados ->> 'descricao', 200),
          public._cam_texto(p_dados ->> 'versao_pagina', 40))
  on conflict (resumo) do update set funcionario_id = excluded.funcionario_id, ultimo_contato = now()
  returning * into a;
  return jsonb_build_object('ok', true, 'id', a.id, 'pessoa', jsonb_build_object('id', f.id, 'nome', f.nome_completo));
end;
$$;

-- Quem é este celular, e se ele ainda vale. Pessoa desligada: o celular fica cancelado desde a última alteração do
-- cadastro dela (a data mais próxima do desligamento que o SIGO tem), e o que ele fez depois espera o gestor.
create or replace function public.cam_aparelho_ver(p_resumo text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  a public.cam_aparelho%rowtype;
  f public.funcionario%rowtype;
begin
  perform public._cam_exigir_servidor();
  select * into a from public.cam_aparelho where resumo = p_resumo;
  if not found then
    return null;
  end if;
  select * into f from public.funcionario where id = a.funcionario_id;
  if a.cancelado_em is null and (not coalesce(f.ativo, true) or f.deleted_at is not null) then
    update public.cam_aparelho x
       set cancelado_em = greatest(x.created_at, least(coalesce(f.deleted_at, f.updated_at, now()), now())),
           cancelado_por = 'o sistema', cancelado_motivo = 'Pessoa desligada'
     where x.id = a.id
    returning * into a;
  end if;
  return jsonb_build_object('id', a.id, 'empresa_id', a.empresa_id, 'funcionario_id', a.funcionario_id,
    'caiu', case when a.cancelado_em is not null then 'cancelado'
                 when public._cam_vencido(a.ultimo_contato) then 'vencido' end);
end;
$$;

-- O contato que deu certo. Celular cancelado ou vencido não volta a valer por um contato: a pessoa entra de novo.
create or replace function public.cam_aparelho_contato(p_id uuid, p_diferenca_s integer, p_versao text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public._cam_exigir_servidor();
  update public.cam_aparelho a
     set ultimo_contato = now(), diferenca_relogio_s = p_diferenca_s,
         versao_pagina = coalesce(public._cam_texto(p_versao, 40), a.versao_pagina)
   where a.id = p_id and a.cancelado_em is null and not public._cam_vencido(a.ultimo_contato);
end;
$$;

create or replace function public.cam_arquivo_ver(p_aparelho_id uuid, p_arquivo_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public._cam_exigir_servidor();
  return (select jsonb_build_object('empresa_id', f.empresa_id, 'ponto', f.ponto, 'sha256', f.sha256, 'dia', public._cam_dia(f.chegou_em),
                   'chegou', exists (select 1 from public.cam_arquivo_chegada c where c.arquivo_id = f.id))
            from public.cam_arquivo f join public.cam_aparelho a on a.empresa_id = f.empresa_id
           where f.id = p_arquivo_id and a.id = p_aparelho_id);
end;
$$;

create or replace function public.cam_arquivo_chegou(
  p_arquivo_id uuid, p_ref text, p_mime text, p_tamanho integer, p_sha256 text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_empresa uuid;
begin
  perform public._cam_exigir_servidor();
  select f.empresa_id into v_empresa from public.cam_arquivo f where f.id = p_arquivo_id;
  insert into public.cam_arquivo_chegada (arquivo_id, empresa_id, arquivo_ref, mime, tamanho, sha256, repetida_de)
  values (p_arquivo_id, v_empresa, p_ref, p_mime, p_tamanho, p_sha256,
          (select c.arquivo_id from public.cam_arquivo_chegada c
            where c.empresa_id = v_empresa and c.sha256 = p_sha256 order by c.chegou_em limit 1))
  on conflict (arquivo_id) do nothing;
end;
$$;

create or replace function public.cam_leitura_ver(p_empresa_id uuid, p_sha256 text, p_tipo text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public._cam_exigir_servidor();
  return (select jsonb_build_object('numero', l.numero, 'certeza', l.certeza, 'motivo', l.motivo)
            from public.cam_leitura l
           where l.empresa_id = p_empresa_id and l.sha256 = p_sha256 and l.tipo = p_tipo);
end;
$$;

create or replace function public.cam_leitura_gravar(p_empresa_id uuid, p_sha256 text, p_tipo text, p_numero numeric,
  p_certeza text, p_motivo text, p_modelo text, p_ms integer)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public._cam_exigir_servidor();
  insert into public.cam_leitura (empresa_id, sha256, tipo, numero, certeza, motivo, modelo, ms)
  values (p_empresa_id, p_sha256, p_tipo, p_numero, p_certeza, public._cam_texto(p_motivo, 60),
          public._cam_texto(p_modelo, 80), p_ms)
  on conflict (empresa_id, sha256, tipo) do nothing;
end;
$$;

-- ----------------------------------------------------------------------------
-- 12. O escritório: decidir e registrar (só o gestor ou o substituto)
-- ----------------------------------------------------------------------------
create or replace function public.cam_decidir(p_problema_id uuid, p_tipo text, p_dados jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  p public.cam_problema%rowtype;
  s record;
  g public.cam_pessoa%rowtype;
  v_antes uuid[];
  v_hoje date := public._cam_hoje();
  v_motivo text := public._cam_texto(p_dados ->> 'motivo');
  v_data date := nullif(p_dados ->> 'data_limite', '')::date;
  v_conserta text := p_dados ->> 'quem_conserta';
  v_mesmo uuid := public._cam_uuid(p_dados ->> 'mesmo_que');
  v_tel public.cam_decisao%rowtype;
begin
  select * into p from public.cam_problema where id = p_problema_id;
  perform public.exigir_empresa_do_chamador(p.empresa_id, 'problema');
  g := public._cam_exigir_gestor(p.empresa_id);
  perform public._cam_trava(p.empresa_id);
  v_antes := public._cam_parados(p.empresa_id);
  select * into s from public._cam_situacao(p.id);
  if s.situacao = 'fechado' then
    raise exception 'Este problema já foi resolvido. Atualize a lista.';
  end if;
  if s.situacao = 'confirmar_telefone' and p_tipo not in ('nao_defeito','negou_telefone') then
    raise exception 'Primeiro confirme a liberação por telefone, ou diga que não liberou.';
  end if;

  if p_tipo = 'corretiva' then
    if v_conserta is null or v_conserta not in ('oficina','equipe') then
      raise exception 'Escolha quem vai consertar.';
    end if;
    v_data := null;
  elsif p_tipo = 'programada' then
    if p.so_corretiva then
      raise exception 'Este defeito compromete a segurança: só vale corretiva.';
    end if;
    if s.situacao = 'programada' then
      raise exception 'Já está programada. Para mudar a data, use o adiamento.';
    end if;
    if v_data is null or v_data < v_hoje or v_data > v_hoje + 30 then
      raise exception 'Escolha uma data de hoje até %.', to_char(v_hoje + 30, 'DD/MM');
    end if;
    if s.data_limite is not null and v_data > s.data_limite then
      raise exception 'A data não pode passar da que já estava marcada, %.', to_char(s.data_limite, 'DD/MM');
    end if;
    if v_motivo is null and (s.exige_motivo or s.situacao = 'conserto') then
      raise exception 'Escreva por que dá para usar até o conserto.';
    end if;
  elsif p_tipo = 'adiamento' then
    if s.situacao <> 'programada' then
      raise exception 'Só se adia o que está programado.';
    end if;
    if s.adiado then
      raise exception 'Já foi adiada uma vez. Agora só vale corretiva.';
    end if;
    if v_data is null or v_data <= s.data_limite or v_data < v_hoje or v_data > s.data_limite + 15 then
      raise exception 'O adiamento é de até 15 dias: escolha uma data até %.', to_char(s.data_limite + 15, 'DD/MM');
    end if;
    if v_motivo is null then
      raise exception 'Escreva por que precisa adiar.';
    end if;
  elsif p_tipo = 'nao_defeito' then
    if v_motivo is null then
      raise exception 'Escreva por que não é defeito.';
    end if;
    v_data := null;
  elsif p_tipo = 'mesmo' then
    if v_mesmo is null or v_mesmo = p.id or not exists (
         select 1 from public._cam_abertos(p.empresa_id, p.caminhao_id) a
          where a.id = v_mesmo and a.area = p.area and a.situacao <> 'confirmar_telefone') then
      raise exception 'Escolha outro problema aberto do mesmo caminhão.';
    end if;
    v_data := null;
  elsif p_tipo = 'negou_telefone' then
    if s.situacao <> 'confirmar_telefone' then
      raise exception 'Não há liberação por telefone para conferir.';
    end if;
    select * into v_tel from public.cam_decisao where id = s.tel_id;
    if v_tel.por_email <> g.usuario_email and public._cam_decide(p.empresa_id, v_tel.por_email) then
      raise exception 'Só % pode dizer que não liberou.', v_tel.por_nome;
    end if;
    v_data := null;
  else
    raise exception 'Decisão desconhecida.';
  end if;

  insert into public.cam_decisao (empresa_id, problema_id, tipo, data_limite, motivo, quem_conserta, liberacao_id, mesmo_que,
    por_papel, por_pessoa_id, por_nome, por_email)
  values (p.empresa_id, p.id, p_tipo, v_data, v_motivo, case when p_tipo = 'corretiva' then v_conserta end,
    case when p_tipo in ('nao_defeito','negou_telefone') then s.tel_id end, case when p_tipo = 'mesmo' then v_mesmo end,
    g.papel, g.id, g.nome, g.usuario_email);
  if p_tipo = 'mesmo' then
    insert into public.cam_problema_registro (id, empresa_id, problema_id, tipo, texto, da_para_usar, km, feito_por_id,
      feito_por_nome, aparelho_id, quando, dia)
    values (gen_random_uuid(), p.empresa_id, v_mesmo, 'de_novo', p.texto,
      -- juntar dois avisos não solta o caminhão: se este segurava, o outro passa a segurar
      case when s.parado then false else p.da_para_usar end, p.km, p.visto_por_id, p.visto_por_nome, p.aparelho_id,
      p.visto_em, p.dia);
  end if;
  perform public._cam_avisar_mudancas(p.empresa_id, v_antes);
  return public._cam_problema_json(p.id);
end;
$$;

create or replace function public.cam_registrar_conserto(p_problema_id uuid, p_dados jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  p public.cam_problema%rowtype;
  s record;
  g public.cam_pessoa%rowtype;
  v_antes uuid[];
  v_feito text := public._cam_texto(p_dados ->> 'feito');
  v_quem text := public._cam_texto(p_dados ->> 'quem_fez', 120);
  v_dia date := nullif(p_dados ->> 'dia', '')::date;
  v_volta boolean := (p_dados ->> 'pode_voltar')::boolean;
  v_cap boolean := (p_dados ->> 'capacitado')::boolean;
  v_foto text := nullif(p_dados ->> 'foto_ref', '');
begin
  select * into p from public.cam_problema where id = p_problema_id;
  perform public.exigir_empresa_do_chamador(p.empresa_id, 'problema');
  g := public._cam_exigir_gestor(p.empresa_id);
  perform public._cam_trava(p.empresa_id);
  v_antes := public._cam_parados(p.empresa_id);
  select * into s from public._cam_situacao(p.id);
  if s.situacao = 'fechado' then
    raise exception 'Este problema já foi resolvido. Atualize a lista.';
  end if;
  if v_feito is null or v_quem is null then
    raise exception 'Escreva o que foi feito e quem fez.';
  end if;
  if v_dia is null or v_dia > public._cam_hoje() or v_dia < p.dia then
    raise exception 'Confira o dia do conserto: de % até hoje.', to_char(p.dia, 'DD/MM');
  end if;
  if v_volta is null then
    raise exception 'Diga se pode voltar a usar.';
  end if;
  if p.area in ('munck','escada') and v_volta and v_cap is not true then
    raise exception 'Confirme: feito por pessoa capacitada e autorizada, com peça original ou equivalente.';
  end if;
  if v_foto is not null and v_foto not like 'inspecoes/' || p.empresa_id::text || '/%' then
    raise exception 'Foto inválida.';
  end if;

  insert into public.cam_conserto (empresa_id, problema_id, feito, pecas, dia, quem_fez, capacitado, pode_voltar, foto_ref,
    liberacao_id, por_papel, por_nome, por_email)
  values (p.empresa_id, p.id, v_feito, coalesce(public._cam_texto(p_dados ->> 'pecas'), 'Nenhuma'), v_dia, v_quem, v_cap,
    v_volta, v_foto, s.tel_id, g.papel, g.nome, g.usuario_email);
  perform public._cam_avisar_mudancas(p.empresa_id, v_antes);
  return public._cam_problema_json(p.id);
end;
$$;

-- O registro separado (celular cancelado, ou que o sistema não entendeu): vale ou não vale.
create or replace function public.cam_envio_decidir(p_envio_id uuid, p_vale boolean, p_motivo text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  e public.cam_envio%rowtype;
  g public.cam_pessoa%rowtype;
  v_antes uuid[];
begin
  select * into e from public.cam_envio where id = p_envio_id and separado is not null;
  perform public.exigir_empresa_do_chamador(e.empresa_id, 'registro');
  g := public._cam_exigir_gestor(e.empresa_id);
  perform public._cam_trava(e.empresa_id);
  if p_vale is null then
    raise exception 'Diga se o registro vale.';
  end if;
  if exists (select 1 from public.cam_envio_decisao d where d.envio_id = e.id) then
    raise exception 'Este registro já foi decidido. Atualize a lista.';
  end if;
  v_antes := public._cam_parados(e.empresa_id);
  insert into public.cam_envio_decisao (envio_id, empresa_id, vale, motivo, por_nome, por_email)
  values (e.id, e.empresa_id, p_vale, public._cam_texto(p_motivo), g.nome, g.usuario_email);
  if p_vale then
    begin
      perform public._cam_processar(e);
    exception when data_exception or integrity_constraint_violation or raise_exception then
      raise exception 'O sistema ainda não entendeu este registro. Arquive, com o motivo, e refaça o checklist.';
    end;
    perform public._cam_avisar_mudancas(e.empresa_id, v_antes);
  end if;
end;
$$;

-- ----------------------------------------------------------------------------
-- 13. O escritório: telas
-- ----------------------------------------------------------------------------
create or replace function public._cam_arquivos_json(p_registro_id uuid, p_ponto text default null)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'ponto', f.ponto, 'n', f.n, 'motivo', f.motivo,
           'ref', c.arquivo_ref, 'mime', c.mime, 'chegou_em', c.chegou_em, 'tirada_em', f.tirada_em,
           'repetida', c.repetida_de is not null) order by f.ponto, f.n, f.id), '[]'::jsonb)
    from public.cam_arquivo f left join public.cam_arquivo_chegada c on c.arquivo_id = f.id
   where f.registro_id = p_registro_id and (p_ponto is null or f.ponto = p_ponto);
$$;

-- O que a IA leu na foto deste registro: a KM do painel ou os litros do comprovante.
create or replace function public._cam_leitura_json(p_registro_id uuid, p_ponto text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('numero', l.numero, 'certeza', l.certeza)
    from public.cam_arquivo f join public.cam_leitura l on l.empresa_id = f.empresa_id and l.sha256 = f.sha256
     and l.tipo = case f.ponto when 'comprovante' then 'litros' else 'km' end
   where f.registro_id = p_registro_id and f.ponto = p_ponto and l.numero is not null limit 1;
$$;

create or replace function public._cam_abastecimentos(p_caminhao_id uuid, p_de date, p_ate date)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'checklist_id', x.checklist_id, 'dia', x.dia, 'em', x.quando,
           'por', x.feito_por_nome, 'km', c.km, 'litros', c.litros, 'litros_motivo', x.litros_motivo,
           'litros_ia', public._cam_leitura_json(x.checklist_id, 'comprovante') -> 'numero', 'encheu', c.encheu,
           'rodou', c.rodou, 'gastou', c.gastou, 'media', c.media, 'media_dita', x.media_dita,
           'acertado_por', c.acertado_por, 'arquivos', public._cam_arquivos_json(x.checklist_id, 'comprovante'))
           order by c.quando), '[]'::jsonb)
    from public._cam_consumo(p_caminhao_id) c join public.cam_abastecimento x on x.id = c.id
   where c.dia between p_de and p_ate;
$$;

-- As ferramentas de um caminhão num dia: quantas tem na lista, quem é eletricista e o que cada um conferiu.
create or replace function public._cam_ferramentas_dia(p_caminhao_id uuid, p_dia date)
returns jsonb language sql stable security definer set search_path = public as $$
  with quem as (
    select x.funcionario_id as id, min(x.nome) as nome from public.cam_pessoa x
     where x.caminhao_id = p_caminhao_id and x.papel = 'eletricista' and public._cam_vale(x)
       and exists (select 1 from public.cam_ferramenta f where f.empresa_id = x.empresa_id and f.ativo and f.eletricista)
     group by 1
  )
  select jsonb_build_object(
    'total', (select count(*) from public.cam_ferramenta f
                left join public.cam_ferramenta_caminhao x on x.ferramenta_id = f.id and x.caminhao_id = c.id
               where f.empresa_id = c.empresa_id and f.ativo and f.caminhao and coalesce(x.quantidade, 1) > 0),
    'abertas', (select count(*) from public._cam_pendencias(c.empresa_id) p where p.caminhao_id = c.id),
    'eletricistas', (select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'nome', q.nome) order by q.nome), '[]'::jsonb) from quem q),
    'vistorias', (select coalesce(jsonb_agg(public._cam_vistoria_json(v.id) order by v.inicio), '[]'::jsonb)
                    from public.cam_vistoria v
                   where v.empresa_id = c.empresa_id and v.dia = p_dia
                     and (v.caminhao_id = c.id or (v.de = 'eletricista' and v.feito_por_id in (select q.id from quem q)))))
    from public.caminhao c where c.id = p_caminhao_id;
$$;

create or replace function public.cam_painel(p_empresa_id uuid, p_dia date default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_dia date := coalesce(p_dia, public._cam_hoje());
begin
  perform public._cam_exigir(p_empresa_id, 'visualizar');
  return jsonb_build_object(
    'dia', v_dia, 'hoje', public._cam_hoje(), 'trabalha', public._cam_dia_de_trabalho(p_empresa_id, v_dia),
    'motivo_dia', coalesce((select d.motivo from public.cam_dia d where d.empresa_id = p_empresa_id and d.dia = v_dia and not d.trabalha),
                           case when public._cam_feriado(v_dia) then 'Feriado nacional' end),
    'ativo', coalesce((select c.ativo from public.cam_config c where c.empresa_id = p_empresa_id), false),
    'ligado_em', (select c.ligado_em from public.cam_config c where c.empresa_id = p_empresa_id),
    'avisos', public._cam_avisos_ligados(p_empresa_id),
    'eu_decido', (public._cam_gestor(p_empresa_id)).id is not null,
    'posso_editar', public._cam_pode(p_empresa_id, 'editar'),
    'gestor', public._cam_decide_json(p_empresa_id, 'gestor') ->> 'nome',
    'substituto', public._cam_decide_json(p_empresa_id, 'substituto') ->> 'nome',
    'separados', (select count(*) from public.cam_envio e where e.empresa_id = p_empresa_id and e.separado is not null
                     and not exists (select 1 from public.cam_envio_decisao d where d.envio_id = e.id)),
    'caminhoes', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', c.id, 'apelido', f.apelido, 'placa', c.placa, 'modelo', c.modelo, 'km_atual', c.km_atual,
        'tem_munck', f.tem_munck or f.tem_cesto, 'munck_nome', public._cam_area_nome(c.id, 'munck'),
        'sem_uso', f.sem_uso_desde is not null, 'sem_uso_motivo', f.sem_uso_motivo, 'sem_uso_desde', f.sem_uso_desde,
        'checklists', (
          select coalesce(jsonb_agg(jsonb_build_object(
              'id', k.id, 'parte', k.parte, 'terminado', k.terminado, 'resposta', k.resposta, 'por', k.feito_por_nome,
              'cpf_confere', k.cpf_confere, 'celular_de', k.celular_de_nome, 'inicio', k.inicio, 'fim', k.fim,
              'chegou_em', k.chegou_em, 'km', k.km,
              'km_ia', public._cam_leitura_json(k.id, 'km') -> 'numero',
              'km_motivo', k.km_motivo, 'opera_tambem', k.opera_tambem, 'fora_da_lista', k.fora_da_lista,
              'sem_internet', k.sem_internet, 'relogio_s', k.diferenca_relogio_s,
              'fotos', (select count(*) from public.cam_arquivo x where x.registro_id = k.id and x.motivo is null and x.ponto <> 'audio'),
              'fotos_chegaram', (select count(*) from public.cam_arquivo x join public.cam_arquivo_chegada y on y.arquivo_id = x.id
                                  where x.registro_id = k.id and x.motivo is null and x.ponto <> 'audio'),
              'fotos_sem', (select count(*) from public.cam_arquivo x where x.registro_id = k.id and x.motivo is not null))
            order by k.inicio), '[]'::jsonb)
            from public.cam_checklist k where k.caminhao_id = c.id and k.dia = v_dia),
        'abastecimentos', public._cam_abastecimentos(c.id, v_dia, v_dia),
        'ferramentas', public._cam_ferramentas_dia(c.id, v_dia),
        'parado', (select coalesce(jsonb_agg(public._cam_problema_json(a.id)), '[]'::jsonb)
                     from public._cam_abertos(p_empresa_id, c.id) a where a.parado),
        'abertos', (select count(*) from public._cam_abertos(p_empresa_id, c.id) a))
        order by f.apelido, c.placa), '[]'::jsonb)
        from public.cam_ficha f join public.caminhao c on c.id = f.caminhao_id
       where f.empresa_id = p_empresa_id and f.no_checklist and coalesce(c.ativo, true) and c.deleted_at is null));
end;
$$;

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
                       'dias', public._cam_hoje() - public._cam_dia(q.em),
                       'arquivos', public._cam_arquivos_json(q.vistoria_id, q.ferramenta_id::text)
                                   || public._cam_arquivos_json(q.vistoria_id, 'audio:' || q.ferramenta_id::text))
                       order by q.em, q.ferramenta), '[]'::jsonb)
                      from public._cam_pendencias(p_empresa_id) q),
    'ferramentas_resolvidas', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'caminhao', public._cam_apelido(p.caminhao_id),
                       'de', p.de, 'ferramenta', f.nome,
                       'quem', (select g.nome_completo from public.funcionario g where g.id = p.funcionario_id),
                       'tipo', (select i.resposta from public.cam_vistoria_item i join public.cam_vistoria v on v.id = i.vistoria_id
                                 where i.pendencia_id = p.id order by coalesce(v.fim, v.inicio) desc limit 1),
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

-- Um problema com tudo: fotos de todos os avisos, decisões e consertos, na ordem.
create or replace function public.cam_problema_ver(p_problema_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  p public.cam_problema%rowtype;
  v_paradas tstzrange[];
begin
  select * into p from public.cam_problema where id = p_problema_id;
  perform public.exigir_empresa_do_chamador(p.empresa_id, 'problema');
  perform public._cam_exigir(p.empresa_id, 'visualizar');
  v_paradas := (public._cam_situacao(p.id)).paradas;
  return public._cam_problema_json(p.id) || jsonb_build_object(
    'eu_decido', (public._cam_gestor(p.empresa_id)).id is not null,
    'arquivos', public._cam_arquivos_json(p.id),
    'iguais', (select coalesce(jsonb_agg(public._cam_problema_json(a.id)), '[]'::jsonb)
                 from public._cam_abertos(p.empresa_id, p.caminhao_id) a
                where a.id <> p.id and a.area = p.area and a.item_chave = p.item_chave and a.situacao <> 'confirmar_telefone'),
    'historico', (
      select coalesce(jsonb_agg(h.linha order by h.em, h.ordem), '[]'::jsonb) from (
        select r.quando as em, r.ordem, jsonb_build_object('tipo', r.tipo, 'em', r.quando, 'por', r.feito_por_nome, 'texto', r.texto,
                 'km', r.km, 'da_para_usar', r.da_para_usar, 'arquivos', public._cam_arquivos_json(r.id)) as linha
          from public.cam_problema_registro r
         where r.problema_id = p.id and (r.tipo <> 'rodou' or public._cam_dentro(v_paradas, r.quando))
        union all
        select d.quando, d.ordem, jsonb_build_object('tipo', d.tipo, 'em', d.quando, 'por', d.por_nome, 'texto', d.motivo,
                 'data_limite', d.data_limite, 'quem_conserta', d.quem_conserta, 'anotado_por', d.anotado_por_nome)
          from public.cam_decisao d where d.problema_id = p.id
        union all
        select k.created_at, k.ordem, jsonb_build_object('tipo', 'conserto', 'em', k.created_at, 'por', k.por_nome, 'texto', k.feito,
                 'pecas', k.pecas, 'dia', k.dia, 'quem_fez', k.quem_fez, 'capacitado', k.capacitado,
                 'pode_voltar', k.pode_voltar, 'foto_ref', k.foto_ref)
          from public.cam_conserto k where k.problema_id = p.id) h));
end;
$$;

-- Um checklist inteiro. A foto do toque em RUIM viaja com o defeito (ponto 'dano', n 1): aqui ela volta a ser a do item, as
-- de perto viram 'dano:<chave>' e o áudio, 'audio:<chave>'. A de 'item:<chave>' é outra: o que foi consertado na hora.
create or replace function public.cam_checklist_ver(p_checklist_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  k public.cam_checklist%rowtype;
begin
  select * into k from public.cam_checklist where id = p_checklist_id;
  perform public.exigir_empresa_do_chamador(k.empresa_id, 'checklist');
  perform public._cam_exigir(k.empresa_id, 'visualizar');
  return to_jsonb(k) - 'aparelho_id' - 'ordem' || jsonb_build_object(
    'caminhao', public._cam_apelido(k.caminhao_id),
    'placa', (select c.placa from public.caminhao c where c.id = k.caminhao_id),
    'cpf_de', (select e.dados -> 'feito_por' ->> 'cpf_de' from public.cam_envio e where e.id = k.id),
    'km_ia', public._cam_leitura_json(k.id, 'km') -> 'numero',
    'abastecimento', (select a.item from jsonb_array_elements(public._cam_abastecimentos(k.caminhao_id, k.dia, k.dia)) a(item)
                       where a.item ->> 'checklist_id' = k.id::text),
    'itens', (select coalesce(jsonb_agg(jsonb_build_object('chave', i.chave, 'pergunta', i.pergunta, 'resposta', i.resposta,
                       'trocou', i.trocou, 'texto', coalesce(i.texto, p.texto), 'problema_id', i.problema_id)
                       order by m.n), '[]'::jsonb)
                from public.cam_checklist_item i
                left join public.cam_problema p on p.id = i.problema_id
                left join lateral (select x.n from public.cam_checklist_modelo v
                                     cross join lateral jsonb_array_elements(v.itens) with ordinality x(item, n)
                                    where v.versao = k.modelo_versao and x.item ->> 'chave' = i.chave) m on true
               where i.checklist_id = k.id),
    'arquivos', public._cam_arquivos_json(k.id) || (
      select coalesce(jsonb_agg(a.item || jsonb_build_object('ponto', case
                        when a.item ->> 'ponto' = 'audio' then 'audio:' || i.chave
                        when a.item ->> 'n' = '1' then i.chave
                        else 'dano:' || i.chave end) order by i.chave, a.n), '[]'::jsonb)
        from public.cam_checklist_item i
        join public.cam_problema p on p.id = i.problema_id and p.origem = 'checklist'
        -- só o defeito que nasceu aqui: o que já estava avisado ("é este mesmo") tem fotos de outro dia. A hora é a do
        -- mesmo celular, como ele escreveu: a corrigida pode trocar de ordem entre dois envios.
        join public.cam_envio dele on dele.id = p.id
        join public.cam_envio meu on meu.id = k.id and meu.aparelho_id = dele.aparelho_id
         and dele.dados ->> 'feito_em' >= meu.dados ->> 'inicio' collate "C"
       cross join lateral jsonb_array_elements(public._cam_arquivos_json(p.id)) with ordinality a(item, n)
       where i.checklist_id = k.id));
end;
$$;

-- O escritório leu o comprovante: acerta a KM, os litros e se encheu. A média se refaz sozinha.
create or replace function public.cam_abastecimento_acertar(p_id uuid, p_km numeric, p_litros numeric, p_encheu boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  x public.cam_abastecimento%rowtype;
  v record;
begin
  select * into x from public.cam_abastecimento where id = p_id;
  perform public.exigir_empresa_do_chamador(x.empresa_id, 'abastecimento');
  perform public._cam_exigir(x.empresa_id, 'editar');
  if not coalesce(p_km > 0 and p_km < 10000000, false) then
    raise exception 'Escreva a KM do painel' using errcode = '22023';
  end if;
  if not coalesce(p_litros > 0 and p_litros <= 2000, false) then
    raise exception 'Escreva os litros do comprovante (até 2.000)' using errcode = '22023';
  end if;
  select * into v from public._cam_quem(x.empresa_id);
  insert into public.cam_abastecimento_acerto (empresa_id, abastecimento_id, km, litros, encheu, por_nome, por_email)
  values (x.empresa_id, x.id, p_km, p_litros, coalesce(p_encheu, false), v.nome, v.email);
  return (select a.item from jsonb_array_elements(public._cam_abastecimentos(x.caminhao_id, x.dia, x.dia)) a(item)
           where a.item ->> 'id' = x.id::text);
end;
$$;

-- Uma vistoria inteira: cada ferramenta com a resposta, a foto cadastrada e a foto do dia (arquivos: ponto = ferramenta).
create or replace function public.cam_vistoria_ver(p_vistoria_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v public.cam_vistoria%rowtype;
begin
  select * into v from public.cam_vistoria where id = p_vistoria_id;
  perform public.exigir_empresa_do_chamador(v.empresa_id, 'vistoria');
  perform public._cam_exigir(v.empresa_id, 'visualizar');
  return to_jsonb(v) - 'aparelho_id' - 'ordem' || public._cam_vistoria_json(v.id) || jsonb_build_object(
    'caminhao', public._cam_apelido(v.caminhao_id),
    'placa', (select c.placa from public.caminhao c where c.id = v.caminhao_id),
    'cpf_de', (select e.dados -> 'feito_por' ->> 'cpf_de' from public.cam_envio e where e.id = v.id),
    'itens', (select coalesce(jsonb_agg(jsonb_build_object('ferramenta_id', i.ferramenta_id, 'nome', i.nome,
                       'quantidade', i.quantidade, 'resposta', i.resposta, 'faltam', i.faltam, 'texto', i.texto,
                       'pendencia_id', i.pendencia_id, 'foto_ref', f.foto_ref) order by f.ordem, i.nome), '[]'::jsonb)
                from public.cam_vistoria_item i join public.cam_ferramenta f on f.id = i.ferramenta_id
               where i.vistoria_id = v.id),
    'arquivos', public._cam_arquivos_json(v.id));
end;
$$;

create or replace function public.cam_ferramenta_resolver(p_pendencia_id uuid, p_como text, p_texto text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  q public.cam_pendencia%rowtype;
  v record;
begin
  select * into q from public.cam_pendencia where id = p_pendencia_id;
  perform public.exigir_empresa_do_chamador(q.empresa_id, 'ferramenta');
  perform public._cam_exigir(q.empresa_id, 'editar');
  if p_como is null or p_como not in ('chegou_outra','consertou','apareceu','nao_precisa') then
    raise exception 'Escolha como foi resolvido.';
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
-- 14. O escritório: cadastro
-- ----------------------------------------------------------------------------
-- O que falta para ligar. grave = não liga sem isso.
create or replace function public._cam_faltas(p_empresa_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  with cam as (
    select f.*, c.placa from public.cam_ficha f join public.caminhao c on c.id = f.caminhao_id
     where f.empresa_id = p_empresa_id and f.no_checklist and coalesce(c.ativo, true) and c.deleted_at is null
  ), tem as (
    select x.caminhao_id, x.papel, count(*) as n,
           bool_or(public._cam_telefone(f.telefone) is not null) as fone
      from public.cam_pessoa x left join public.funcionario f on f.id = x.funcionario_id
     where x.empresa_id = p_empresa_id and public._cam_vale(x) group by 1, 2
  ), decide as (
    select x.papel, public._cam_vale(x) as vale from public.cam_pessoa x
     where x.empresa_id = p_empresa_id and x.ativo and x.papel in ('gestor','substituto')
  ), ferr as (
    select count(*) filter (where f.caminhao) as do_caminhao, count(*) filter (where f.eletricista) as do_eletricista,
           count(*) filter (where (f.caminhao or f.eletricista) and f.foto_ref is null) as sem_foto
      from public.cam_ferramenta f where f.empresa_id = p_empresa_id and f.ativo
  ), falta(ordem, grave, tipo, caminhao_id, texto) as (
    select 1, true, 'sem_caminhao', null::uuid, 'Marque pelo menos um caminhão para o checklist.'
     where not exists (select 1 from cam)
    union all
    select 2, true, 'sem_gestor', null,
           case when exists (select 1 from decide d where d.papel = 'gestor')
                then 'O gestor marcado não tem mais acesso ao SIGO. Escolha outro, com telefone.'
                else 'Escolha o gestor que decide, com telefone.' end
     where not exists (select 1 from decide d where d.papel = 'gestor' and d.vale)
    union all
    select 3, false, 'sem_substituto', null,
           case when exists (select 1 from decide d where d.papel = 'substituto')
                then 'O substituto marcado não tem mais acesso ao SIGO. Escolha outro, com telefone.'
                else 'Escolha o substituto do gestor, com telefone.' end
     where not exists (select 1 from decide d where d.papel = 'substituto' and d.vale)
    union all
    select 4, false, 'sem_dirige', c.caminhao_id, c.apelido || ': falta quem dirige.' from cam c
     where not exists (select 1 from tem t where t.caminhao_id = c.caminhao_id and t.papel = 'dirige')
    union all
    select 5, false, 'sem_opera', c.caminhao_id, c.apelido || ': falta quem opera o munck ou o cesto.' from cam c
     where (c.tem_munck or c.tem_cesto)
       and not exists (select 1 from tem t where t.caminhao_id = c.caminhao_id and t.papel = 'opera')
    union all
    select 6, false, 'sem_encarregado', c.caminhao_id, c.apelido || ': falta o encarregado.' from cam c
     where not exists (select 1 from tem t where t.caminhao_id = c.caminhao_id and t.papel = 'encarregado')
    union all
    select 7, false, 'encarregado_sem_telefone', c.caminhao_id, c.apelido || ': o encarregado está sem um telefone que sirva no cadastro (um número só, com DDD).'
      from cam c join tem t on t.caminhao_id = c.caminhao_id and t.papel = 'encarregado' and not t.fone
    union all
    select 8, false, 'sem_placa', c.caminhao_id, c.apelido || ': falta a placa. É por ela que a pessoa abre o caminhão no celular.'
      from cam c where coalesce(btrim(c.placa), '') = ''
    union all
    select 8, false, 'sem_cpf', null, 'Sem CPF certo no cadastro de funcionários: ' || string_agg(q.nome, ', ' order by q.nome) || '.'
      from (select distinct f.id, f.nome_completo as nome from cam c
              join public.cam_pessoa x on x.caminhao_id = c.caminhao_id and public._cam_vale(x)
              join public.funcionario f on f.id = x.funcionario_id where public._cam_cpf(f.cpf) is null) q having count(*) > 0
    union all
    select 8, false, 'sem_celular', c.caminhao_id, c.apelido || ': ninguém da equipe entrou pelo celular ainda.' from cam c
     where exists (select 1 from public.cam_config g where g.empresa_id = p_empresa_id and g.ativo)
       and exists (select 1 from tem t where t.caminhao_id = c.caminhao_id)
       -- o celular serve a qualquer um: se já chegou checklist deste caminhão, alguém está usando
       and not exists (select 1 from public.cam_checklist k where k.caminhao_id = c.caminhao_id)
       and not exists (select 1 from public.cam_aparelho a
                         join public.cam_pessoa x on x.funcionario_id = a.funcionario_id and x.caminhao_id = c.caminhao_id and x.ativo
                        where a.empresa_id = p_empresa_id and a.cancelado_em is null and not public._cam_vencido(a.ultimo_contato))
    union all
    select 9, false, 'sem_ferramentas', null, 'Marque as ferramentas que são do caminhão.' from ferr where do_caminhao = 0
    union all
    select 10, false, 'sem_eletricista', null, 'Há ferramentas de eletricista, e ninguém está marcado como eletricista.'
      from ferr where do_eletricista > 0
       and not exists (select 1 from cam c join tem t on t.caminhao_id = c.caminhao_id and t.papel = 'eletricista')
    union all
    select 11, false, 'ferramenta_sem_foto', null,
           case sem_foto when 1 then 'Uma ferramenta está sem foto.' else sem_foto || ' ferramentas estão sem foto.' end
      from ferr where sem_foto > 0
  )
  select coalesce(jsonb_agg(jsonb_build_object('grave', grave, 'tipo', tipo, 'caminhao_id', caminhao_id, 'texto', texto)
                    order by ordem, texto), '[]'::jsonb) from falta;
$$;

create or replace function public.cam_cadastro(p_empresa_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_edita boolean;
begin
  perform public._cam_exigir(p_empresa_id, 'visualizar');
  v_edita := public._cam_pode(p_empresa_id, 'editar');
  return jsonb_build_object(
    'posso_editar', v_edita,
    'config', (select jsonb_build_object('ativo', coalesce(bool_or(c.ativo), false), 'avisos', coalesce(bool_or(c.avisos), false))
                 from public.cam_config c where c.empresa_id = p_empresa_id),
    'faltas', public._cam_faltas(p_empresa_id),
    'gestor', (select jsonb_build_object('email', x.usuario_email, 'nome', x.nome, 'telefone', x.telefone) from public.cam_pessoa x
                where x.empresa_id = p_empresa_id and x.ativo and x.papel = 'gestor'),
    'substituto', (select jsonb_build_object('email', x.usuario_email, 'nome', x.nome, 'telefone', x.telefone) from public.cam_pessoa x
                    where x.empresa_id = p_empresa_id and x.ativo and x.papel = 'substituto'),
    'caminhoes', (
      select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'placa', c.placa, 'modelo', c.modelo, 'marca', c.marca, 'ano', c.ano,
          'km_atual', c.km_atual,
          'ficha', (select to_jsonb(f) - 'empresa_id' - 'created_at' - 'updated_at'
                      from public.cam_ficha f where f.caminhao_id = c.id),
          'pessoas', (select coalesce(jsonb_agg(jsonb_build_object('funcionario_id', q.funcionario_id, 'nome', q.nome,
                                                                   'papeis', q.papeis) order by q.nome), '[]'::jsonb)
                        from (select x.funcionario_id, min(x.nome) as nome, jsonb_agg(x.papel order by x.papel) as papeis
                                from public.cam_pessoa x where x.caminhao_id = c.id and public._cam_vale(x) group by 1) q))
        order by coalesce((select f.apelido from public.cam_ficha f where f.caminhao_id = c.id), 'zzz'), c.placa), '[]'::jsonb)
        from public.caminhao c where c.empresa_id = p_empresa_id and coalesce(c.ativo, true) and c.deleted_at is null),
    'link', case when v_edita then (select c.link from public.cam_config c where c.empresa_id = p_empresa_id and c.ativo) end,
    'funcionarios', case when v_edita then (
      select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'nome', f.nome_completo, 'funcao', f.funcao_nome,
          'tem_telefone', public._cam_telefone(f.telefone) is not null) order by f.nome_completo), '[]'::jsonb)
        from public.funcionario f where f.empresa_id = p_empresa_id and coalesce(f.ativo, true) and f.deleted_at is null) end,
    'usuarios', case when v_edita then (
      select coalesce(jsonb_agg(jsonb_build_object('email', lower(ue.usuario_email),
               'nome', coalesce(nullif(btrim(ue.nome_completo), ''), ue.usuario_email),
          'telefone', ue.telefone, 'perfil', ue.perfil) order by ue.nome_completo), '[]'::jsonb)
        from public.usuario_empresa ue where ue.empresa_id = p_empresa_id and ue.ativo = true and ue.deleted_at is null) end,
    'aparelhos', case when v_edita then (
      select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'nome', f.nome_completo, 'descricao', a.descricao, 'entrou_em', a.created_at,
          'ultimo_contato', a.ultimo_contato, 'vencido', public._cam_vencido(a.ultimo_contato), 'versao', a.versao_pagina,
          'relogio_s', a.diferenca_relogio_s, 'cancelado_em', a.cancelado_em, 'cancelado_por', a.cancelado_por,
          'cancelado_motivo', a.cancelado_motivo) order by a.cancelado_em nulls first, a.ultimo_contato desc), '[]'::jsonb)
        from public.cam_aparelho a join public.funcionario f on f.id = a.funcionario_id
       where a.empresa_id = p_empresa_id and (a.cancelado_em is null or a.cancelado_em > now() - interval '60 days')) end,
    'dias', (select coalesce(jsonb_agg(jsonb_build_object('dia', d.dia, 'trabalha', d.trabalha, 'motivo', d.motivo) order by d.dia), '[]'::jsonb)
               from public.cam_dia d where d.empresa_id = p_empresa_id and d.dia >= public._cam_hoje() - 7),
    -- até onde a tela deixa marcar um dia com sentido: um ano e pouco
    'feriados', (select jsonb_agg(g::date order by g) from generate_series(public._cam_hoje() - 7, public._cam_hoje() + 400, interval '1 day') g
                  where public._cam_feriado(g::date)));
end;
$$;

create or replace function public.cam_salvar_ficha(p_caminhao_id uuid, p_dados jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_empresa uuid;
  v_quem record;
  v_sem_uso boolean := coalesce((p_dados ->> 'sem_uso')::boolean, false);
begin
  select c.empresa_id into v_empresa from public.caminhao c where c.id = p_caminhao_id and c.deleted_at is null;
  perform public._cam_exigir(v_empresa, 'editar');
  if public._cam_texto(p_dados ->> 'apelido', 40) is null then
    raise exception 'Dê um nome curto ao caminhão, como "Caminhão 1".';
  end if;
  if v_sem_uso and public._cam_texto(p_dados ->> 'sem_uso_motivo', 200) is null then
    raise exception 'Escreva por que o caminhão está sem uso.';
  end if;
  select * into v_quem from public._cam_quem(v_empresa);
  insert into public.cam_ficha as f (caminhao_id, empresa_id, apelido, no_checklist, tem_munck, tem_cesto, tem_escada, tem_cabine,
    tem_banheiro, tem_tacografo, locado, sem_uso_desde, sem_uso_motivo, alterado_por)
  values (p_caminhao_id, v_empresa, public._cam_texto(p_dados ->> 'apelido', 40),
    coalesce((p_dados ->> 'no_checklist')::boolean, true), coalesce((p_dados ->> 'tem_munck')::boolean, false),
    coalesce((p_dados ->> 'tem_cesto')::boolean, false), coalesce((p_dados ->> 'tem_escada')::boolean, false),
    coalesce((p_dados ->> 'tem_cabine')::boolean, false), coalesce((p_dados ->> 'tem_banheiro')::boolean, false),
    coalesce((p_dados ->> 'tem_tacografo')::boolean, false), coalesce((p_dados ->> 'locado')::boolean, false),
    case when v_sem_uso then public._cam_hoje() end, case when v_sem_uso then public._cam_texto(p_dados ->> 'sem_uso_motivo', 200) end,
    v_quem.email)
  on conflict (caminhao_id) do update set
    apelido = excluded.apelido, no_checklist = excluded.no_checklist, tem_munck = excluded.tem_munck,
    tem_cesto = excluded.tem_cesto, tem_escada = excluded.tem_escada, tem_cabine = excluded.tem_cabine,
    tem_banheiro = excluded.tem_banheiro, tem_tacografo = excluded.tem_tacografo, locado = excluded.locado,
    sem_uso_desde = case when excluded.sem_uso_desde is null then null else coalesce(f.sem_uso_desde, excluded.sem_uso_desde) end,
    sem_uso_motivo = excluded.sem_uso_motivo, alterado_por = excluded.alterado_por;
end;
$$;

-- p_pessoas: [{ funcionario_id, papeis: ["dirige", ...] }]. Quem saiu da lista fica com ativo = false.
create or replace function public.cam_salvar_pessoas(p_caminhao_id uuid, p_pessoas jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_empresa uuid;
  v_quem record;
begin
  select c.empresa_id into v_empresa from public.caminhao c where c.id = p_caminhao_id and c.deleted_at is null;
  perform public._cam_exigir(v_empresa, 'editar');
  if jsonb_typeof(p_pessoas) is distinct from 'array' then
    raise exception 'Lista de pessoas inválida.';
  end if;
  select * into v_quem from public._cam_quem(v_empresa);

  create temporary table if not exists _cam_nova (funcionario_id uuid, papel text, nome text) on commit drop;
  truncate _cam_nova;
  insert into _cam_nova
  select distinct f.id, x.papel, f.nome_completo
    from jsonb_array_elements(p_pessoas) p(v)
   cross join lateral jsonb_array_elements_text(case when jsonb_typeof(p.v -> 'papeis') = 'array' then p.v -> 'papeis' else '[]'::jsonb end) x(papel)
    join public.funcionario f on f.id = public._cam_uuid(p.v ->> 'funcionario_id') and f.empresa_id = v_empresa
     and coalesce(f.ativo, true) and f.deleted_at is null;
  if exists (select 1 from _cam_nova n where n.papel not in ('dirige','opera','turma','eletricista','encarregado')) then
    raise exception 'Papel desconhecido.';
  end if;
  if (select count(*) from _cam_nova n where n.papel = 'encarregado') > 1 then
    raise exception 'O caminhão tem um encarregado só.';
  end if;

  update public.cam_pessoa x set ativo = false, marcado_por = v_quem.email
   where x.caminhao_id = p_caminhao_id and x.ativo
     and not exists (select 1 from _cam_nova n where n.funcionario_id = x.funcionario_id and n.papel = x.papel);
  insert into public.cam_pessoa (empresa_id, papel, caminhao_id, funcionario_id, nome, marcado_por)
  select v_empresa, n.papel, p_caminhao_id, n.funcionario_id, n.nome, v_quem.email from _cam_nova n
   where not exists (select 1 from public.cam_pessoa x where x.caminhao_id = p_caminhao_id and x.ativo
                        and x.funcionario_id = n.funcionario_id and x.papel = n.papel);
end;
$$;

-- Quem decide. p_gestor e p_substituto: { email, telefone } ou nulo (deixa vago).
create or replace function public.cam_salvar_gestores(p_empresa_id uuid, p_gestor jsonb, p_substituto jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_quem record;
  r record;
  v_nome text;
  v_email text;
  v_fone text;
begin
  perform public._cam_exigir(p_empresa_id, 'editar');
  select * into v_quem from public._cam_quem(p_empresa_id);
  if lower(btrim(p_gestor ->> 'email')) = lower(btrim(p_substituto ->> 'email')) then
    raise exception 'O gestor e o substituto têm de ser pessoas diferentes.';
  end if;
  for r in select * from (values ('gestor', p_gestor), ('substituto', p_substituto)) as t(papel, dados) loop
    v_email := nullif(lower(btrim(coalesce(r.dados ->> 'email', ''))), '');
    v_fone := regexp_replace(coalesce(r.dados ->> 'telefone', ''), '\D', '', 'g');
    v_nome := null;
    if v_email is not null then
      select coalesce(nullif(btrim(ue.nome_completo), ''), ue.usuario_email) into v_nome from public.usuario_empresa ue
       where ue.empresa_id = p_empresa_id and lower(ue.usuario_email) = v_email and ue.ativo = true and ue.deleted_at is null
       order by ue.created_at limit 1;
      if v_nome is null then
        raise exception 'O % precisa ser um usuário ativo do SIGO nesta empresa.', r.papel;
      end if;
      if char_length(v_fone) not between 10 and 13 then
        raise exception 'Confira o telefone do %, com o DDD.', r.papel;
      end if;
    end if;
    update public.cam_pessoa x set ativo = false, marcado_por = v_quem.email
     where x.empresa_id = p_empresa_id and x.papel = r.papel and x.ativo
       and (v_email is null or x.usuario_email <> v_email or coalesce(x.telefone, '') <> v_fone);
    if v_email is not null and not exists (
         select 1 from public.cam_pessoa x where x.empresa_id = p_empresa_id and x.papel = r.papel and x.ativo) then
      insert into public.cam_pessoa (empresa_id, papel, usuario_email, nome, telefone, marcado_por)
      values (p_empresa_id, r.papel, v_email, v_nome, v_fone, v_quem.email);
    end if;
  end loop;
end;
$$;

create or replace function public.cam_ligar(p_empresa_id uuid, p_ativo boolean, p_avisos boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_quem record;
  v_falta text;
begin
  perform public._cam_exigir(p_empresa_id, 'editar');
  if p_ativo and not exists (select 1 from public.cam_config c where c.empresa_id = p_empresa_id and c.ativo) then
    select string_agg(x ->> 'texto', ' ') into v_falta
      from jsonb_array_elements(public._cam_faltas(p_empresa_id)) x where (x ->> 'grave')::boolean;
    if v_falta is not null then
      raise exception 'Antes de ligar: %', v_falta;
    end if;
  end if;
  select * into v_quem from public._cam_quem(p_empresa_id);
  insert into public.cam_config as c (empresa_id, ativo, avisos, ligado_em, alterado_por)
  values (p_empresa_id, coalesce(p_ativo, false), coalesce(p_avisos, false), case when p_ativo then public._cam_hoje() end, v_quem.email)
  on conflict (empresa_id) do update set ativo = excluded.ativo, avisos = excluded.avisos,
    ligado_em = coalesce(c.ligado_em, excluded.ligado_em), alterado_por = excluded.alterado_por;
  return jsonb_build_object('ativo', coalesce(p_ativo, false), 'avisos', coalesce(p_avisos, false));
end;
$$;

-- As ferramentas da empresa, também as que saíram da lista (ativo = false).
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
                       'caminhao', f.caminhao, 'eletricista', f.eletricista, 'quantidade', f.quantidade,
                       'quantidade_eletricista', f.quantidade_eletricista, 'foto_ref', f.foto_ref, 'ordem', f.ordem, 'ativo', f.ativo,
                       'por_caminhao', (select coalesce(jsonb_object_agg(x.caminhao_id, x.quantidade), '{}'::jsonb)
                                          from public.cam_ferramenta_caminhao x where x.ferramenta_id = f.id))
                       order by f.ordem, f.nome), '[]'::jsonb)
                from public.cam_ferramenta f where f.empresa_id = p_empresa_id));
end;
$$;

-- Uma ou várias. Com id, chave que não veio não muda; por_caminhao troca as exceções inteiras.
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
    insert into public.cam_ferramenta as t (id, empresa_id, nome, nome_lista, caminhao, eletricista, quantidade,
      quantidade_eletricista, foto_ref, ordem, ativo, alterado_por)
    values (f.id, p_empresa_id, f.nome, f.nome_lista, f.caminhao, f.eletricista, f.quantidade, f.quantidade_eletricista,
      f.foto_ref, f.ordem, f.ativo, v_quem.email)
    on conflict (id) do update set nome = excluded.nome, nome_lista = excluded.nome_lista, caminhao = excluded.caminhao,
      eletricista = excluded.eletricista, quantidade = excluded.quantidade,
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

-- De quais o celular pede foto: todas, dez por dia (sorteadas) ou só as ruins.
create or replace function public.cam_ferramentas_regra(p_empresa_id uuid, p_foto text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_quem record;
begin
  perform public._cam_exigir(p_empresa_id, 'editar');
  if p_foto is null or p_foto not in ('todas','dez','ruins') then
    raise exception 'Escolha de quais ferramentas a equipe tira foto.';
  end if;
  select * into v_quem from public._cam_quem(p_empresa_id);
  insert into public.cam_config (empresa_id, foto_ferramentas, alterado_por) values (p_empresa_id, p_foto, v_quem.email)
  on conflict (empresa_id) do update set foto_ferramentas = excluded.foto_ferramentas, alterado_por = excluded.alterado_por;
end;
$$;

-- As listas que o SIGO já tem: a de cada caminhão e os kits das funções de eletricista e instalador, como foram
-- escritas. A tela dá nome curto e junta as repetidas (src/lib/caminhoes/ferramentas.js).
create or replace function public.cam_ferramentas_do_sigo(p_empresa_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public._cam_exigir(p_empresa_id, 'editar');
  return jsonb_build_object(
    'caminhoes', (
      select coalesce(jsonb_agg(jsonb_build_object('nome', x.nome, 'quantidade', x.n) order by x.nome), '[]'::jsonb)
        from (select btrim(o.nome_campo) as nome, max(o.quantidade_obrigatoria) as n
                from public.caminhao_campo_obrigatorio o join public.caminhao c on c.id = o.caminhao_id
               where o.empresa_id = p_empresa_id and coalesce(o.ativo, true) and o.deleted_at is null
                 and coalesce(c.ativo, true) and c.deleted_at is null and btrim(o.nome_campo) <> '' group by 1) x),
    'kits', (
      select coalesce(jsonb_agg(jsonb_build_object('nome', x.nome, 'quantidade', x.n) order by x.nome), '[]'::jsonb)
        from (select btrim(coalesce(k.item ->> 'ferramenta', k.item ->> 'item')) as nome,
                     max(case when k.item ->> 'quantidade' ~ '^\d{1,4}([.,]\d+)?$'
                              then replace(k.item ->> 'quantidade', ',', '.')::numeric else 1 end) as n
                from public.funcao u
               cross join lateral jsonb_array_elements(public.jsonb_to_array(u.modelo_ferramentas)
                                                       || public.jsonb_to_array(u.modelo_epi)) as k(item)
               where u.empresa_id = p_empresa_id and coalesce(u.ativo, true) and u.deleted_at is null
                 and u.nome ~* '(eletricista|instalador)' and u.nome !~* 'engenh' and jsonb_typeof(k.item) = 'object'
                 and btrim(coalesce(k.item ->> 'ferramenta', k.item ->> 'item', '')) <> '' group by 1) x));
end;
$$;

-- p_trabalha nulo = volta ao normal (segunda a sexta, menos feriado nacional).
create or replace function public.cam_marcar_dia(p_empresa_id uuid, p_dia date, p_trabalha boolean, p_motivo text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_quem record;
begin
  perform public._cam_exigir(p_empresa_id, 'editar');
  if p_dia is null then
    raise exception 'Escolha o dia.';
  end if;
  if p_trabalha is null then
    delete from public.cam_dia d where d.empresa_id = p_empresa_id and d.dia = p_dia;
    return;
  end if;
  select * into v_quem from public._cam_quem(p_empresa_id);
  insert into public.cam_dia (empresa_id, dia, trabalha, motivo, marcado_por)
  values (p_empresa_id, p_dia, p_trabalha, public._cam_texto(p_motivo, 120), v_quem.email)
  on conflict (empresa_id, dia) do update
    set trabalha = excluded.trabalha, motivo = excluded.motivo, marcado_por = excluded.marcado_por;
end;
$$;

-- Outro link para a equipe: o antigo deixa de valer na hora. Os celulares que já entraram continuam.
create or replace function public.cam_link_trocar(p_empresa_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_link text;
begin
  perform public._cam_exigir(p_empresa_id, 'editar');
  update public.cam_config c set link = default, alterado_por = (public._cam_quem(p_empresa_id)).email
   where c.empresa_id = p_empresa_id and c.ativo
  returning c.link into v_link;
  if v_link is null then
    raise exception 'Ligue o checklist antes de trocar o link da equipe.';
  end if;
  return v_link;
end;
$$;

create or replace function public.cam_cancelar_aparelho(p_aparelho_id uuid, p_motivo text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_empresa uuid;
  v_quem record;
begin
  select a.empresa_id into v_empresa from public.cam_aparelho a where a.id = p_aparelho_id;
  perform public._cam_exigir(v_empresa, 'editar');
  if public._cam_texto(p_motivo) is null then
    raise exception 'Escreva por que está cancelando.';
  end if;
  select * into v_quem from public._cam_quem(v_empresa);
  update public.cam_aparelho a
     set cancelado_em = now(), cancelado_por = v_quem.nome, cancelado_motivo = public._cam_texto(p_motivo, 200)
   where a.id = p_aparelho_id and a.cancelado_em is null;
end;
$$;

-- Mensagem de teste para o gestor e o substituto, no máximo uma a cada 5 minutos. Funciona antes de ligar os avisos.
create or replace function public.cam_testar_aviso(p_empresa_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  x record;
  v_n integer := 0;
  v_espera boolean := false;
begin
  perform public._cam_exigir(p_empresa_id, 'editar');
  for x in select p.* from public.cam_pessoa p
            where p.empresa_id = p_empresa_id and p.papel in ('gestor','substituto') and p.telefone is not null
              and public._cam_vale(p) loop
    if public._cam_enfileirar(p_empresa_id, x.usuario_email, x.telefone,
         'Teste do aviso dos caminhões. Se você recebeu, está funcionando. Quando um defeito parar um caminhão, a '
         || 'mensagem chega por aqui, com o link para decidir: ' || public._cam_link(p_empresa_id),
         'cam:teste:' || x.id::text || ':' || floor(extract(epoch from now()) / 300)::bigint::text) then
      v_n := v_n + 1;
    else
      v_espera := true;
    end if;
  end loop;
  if v_n > 0 then
    perform public._cam_acionar_envio();
  end if;
  return jsonb_build_object('enviados', v_n, 'espera', v_n = 0 and v_espera);
end;
$$;

-- ----------------------------------------------------------------------------
-- 15. O relatório do mês, por caminhão
-- ----------------------------------------------------------------------------
create or replace function public.cam_relatorio_mes(p_empresa_id uuid, p_mes date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_de date := date_trunc('month', p_mes)::date;
  -- mês que ainda não chegou: um dia só, sem nada, em vez de erro
  v_ate date := greatest(v_de, least((date_trunc('month', p_mes) + interval '1 month')::date - 1, public._cam_hoje()));
  v_de_ts timestamptz := v_de::timestamp at time zone 'America/Sao_Paulo';
  v_ate_ts timestamptz := greatest(v_de_ts, least((v_ate + 1)::timestamp at time zone 'America/Sao_Paulo', now()));
  v_desde date;
begin
  perform public._cam_exigir(p_empresa_id, 'visualizar');
  select c.ligado_em into v_desde from public.cam_config c where c.empresa_id = p_empresa_id;
  return jsonb_build_object('de', v_de, 'ate', v_ate, 'desde', v_desde,
    'dias_de_trabalho', (select count(*) from generate_series(greatest(v_de, v_desde), v_ate, interval '1 day') g
                          where g::date <= public._cam_hoje() and public._cam_dia_de_trabalho(p_empresa_id, g::date)),
    'caminhoes', (
      select coalesce(jsonb_agg(jsonb_build_object(
          'id', c.id, 'apelido', f.apelido, 'placa', c.placa,
          'fora', case when not coalesce(c.ativo, true) or c.deleted_at is not null then 'desativado'
                       when not f.no_checklist then 'fora' when f.sem_uso_desde is not null then 'sem_uso' end,
          'feitos', (select count(distinct k.dia) from public.cam_checklist k
                      where k.caminhao_id = c.id and k.parte = 'motorista' and k.terminado and k.dia between v_de and v_ate),
          'nao_terminados', (select count(*) from public.cam_checklist k
                              where k.caminhao_id = c.id and not k.terminado and k.dia between v_de and v_ate),
          'problemas', (select count(*) from public.cam_problema p where p.caminhao_id = c.id and p.dia between v_de and v_ate),
          'vistorias', (select count(distinct v.dia) from public.cam_vistoria v where v.caminhao_id = c.id
                           and v.de = 'caminhao' and v.terminado and v.dia between v_de and v_ate),
          'vistorias_eletricistas', (select count(distinct (v.dia, v.feito_por_nome)) from public.cam_vistoria v
                                      where v.caminhao_id = c.id and v.de = 'eletricista' and v.terminado
                                        and v.dia between v_de and v_ate),
          'ferramentas_ruins', (select count(*) from public.cam_pendencia p where p.caminhao_id = c.id
                                   and p.dia between v_de and v_ate),
          'abastecimentos', public._cam_abastecimentos(c.id, v_de, v_ate),
          'litros', (select sum(a.litros) from public._cam_consumo(c.id) a where a.dia between v_de and v_ate),
          'media', (select round(sum(a.rodou) / sum(a.gastou), 2) from public._cam_consumo(c.id) a
                     where a.media between 1 and 15 and a.dia between v_de and v_ate),
          'nao_defeito', (select count(*) from public.cam_decisao d join public.cam_problema p on p.id = d.problema_id
                           where p.caminhao_id = c.id and d.tipo = 'nao_defeito' and public._cam_dia(d.quando) between v_de and v_ate),
          'passou_da_data', (select count(*) from public.cam_problema p cross join lateral public._cam_situacao(p.id) s
                              where p.caminhao_id = c.id and s.data_limite between v_de and v_ate and s.data_limite < public._cam_hoje()
                                and public._cam_dia(coalesce(s.fechado_em, now())) > s.data_limite),
          'rodou', (select count(distinct p.id) from public.cam_problema_registro r join public.cam_problema p on p.id = r.problema_id
                     cross join lateral public._cam_situacao(p.id) s
                     where p.caminhao_id = c.id and r.tipo = 'rodou' and r.dia between v_de and v_ate
                       and public._cam_dentro(s.paradas, r.quando)),
          'telefone_negado', (select count(*) from public.cam_decisao d join public.cam_problema p on p.id = d.problema_id
                               where p.caminhao_id = c.id and d.tipo = 'negou_telefone' and public._cam_dia(d.quando) between v_de and v_ate),
          -- horas parado: a união dos períodos, para dois defeitos ao mesmo tempo não contarem em dobro
          'horas_parado', (
            select coalesce(jsonb_object_agg(z.area, z.horas), '{}'::jsonb) from (
              select y.area, round((select sum(extract(epoch from upper(u) - lower(u))) from unnest(y.juntas) u)::numeric / 3600, 1) as horas
                from (select p.area, range_agg(r * tstzrange(v_de_ts, v_ate_ts)) as juntas
                        from public.cam_problema p cross join lateral public._cam_situacao(p.id) s
                       cross join lateral unnest(s.paradas) r
                       where p.caminhao_id = c.id and r && tstzrange(v_de_ts, v_ate_ts)
                       group by p.area) y) z))
        order by f.apelido), '[]'::jsonb)
        from public.cam_ficha f join public.caminhao c on c.id = f.caminhao_id where f.empresa_id = p_empresa_id),
    -- quem preenche: quantos fez, quanto demora e quantos problemas apontou ("tudo OK" sem olhar aparece aqui)
    'pessoas', (
      select coalesce(jsonb_agg(jsonb_build_object('nome', q.nome, 'feitos', q.n, 'minutos', q.minutos, 'problemas', q.problemas)
                order by q.nome), '[]'::jsonb)
        from (select k.feito_por_nome as nome, count(*) as n,
                     round((percentile_cont(0.5) within group (order by extract(epoch from k.fim - k.inicio)) / 60)::numeric, 1) as minutos,
                     (select count(*) from public.cam_problema p where p.empresa_id = p_empresa_id
                         and p.visto_por_nome = k.feito_por_nome and p.dia between v_de and v_ate) as problemas
                from public.cam_checklist k
               where k.empresa_id = p_empresa_id and k.terminado and k.fim is not null and k.dia between v_de and v_ate
               group by k.feito_por_nome) q));
end;
$$;

-- ----------------------------------------------------------------------------
-- 16. Os avisos com hora marcada (só servidor)
-- ----------------------------------------------------------------------------
-- 8h: o que ainda não chegou, uma linha por caminhão, para o gestor e o encarregado. Caminhão parado ou sem uso não é
-- cobrado.
create or replace function public._cam_avisos_manha_empresa(p_empresa_id uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_hoje date := public._cam_hoje();
  d record;
  v_n integer := 0;
begin
  for d in
    with cam as (
      select f.caminhao_id, f.apelido, f.tem_munck or f.tem_cesto as tem_munck,
             array(select a.area from public._cam_abertos(p_empresa_id, f.caminhao_id) a where a.parado) as parado
        from public.cam_ficha f join public.caminhao c on c.id = f.caminhao_id
       where f.empresa_id = p_empresa_id and f.no_checklist and f.sem_uso_desde is null
         and coalesce(c.ativo, true) and c.deleted_at is null
    ), feito as (
      select cam.caminhao_id, cam.apelido,
             exists (select 1 from public.cam_checklist k where k.caminhao_id = cam.caminhao_id and k.dia = v_hoje
                        and k.terminado and k.parte = 'motorista') as checklist,
             not cam.tem_munck or 'munck' = any (cam.parado)
               or exists (select 1 from public.cam_checklist k where k.caminhao_id = cam.caminhao_id and k.dia = v_hoje
                             and k.terminado and (k.parte = 'operador' or k.opera_tambem)) as munck,
             not exists (select 1 from public.cam_ferramenta x where x.empresa_id = p_empresa_id and x.ativo and x.caminhao)
               or exists (select 1 from public.cam_vistoria v where v.caminhao_id = cam.caminhao_id and v.dia = v_hoje
                             and v.de = 'caminhao' and v.terminado) as ferramentas,
             -- a vistoria do eletricista é da pessoa: feita em qualquer caminhão, vale
             (select count(*) from public.cam_pessoa x
               where x.caminhao_id = cam.caminhao_id and x.papel = 'eletricista' and public._cam_vale(x)
                 and exists (select 1 from public.cam_ferramenta y where y.empresa_id = p_empresa_id and y.ativo and y.eletricista)
                 and not exists (select 1 from public.cam_vistoria v where v.empresa_id = p_empresa_id and v.dia = v_hoje
                                    and v.de = 'eletricista' and v.terminado and v.feito_por_id = x.funcionario_id)) as eletricistas
        from cam where not 'caminhao' = any (cam.parado)
    ), texto as (
      select q.*, case when not q.munck then public._cam_area_nome(q.caminhao_id, 'munck') end as falta_munck,
             case when not q.ferramentas and q.eletricistas = 0 then 'ferramentas'
                  when not q.ferramentas or q.eletricistas > 0
                    then 'ferramentas ' || case when q.ferramentas then 'de ' else 'do caminhão e de ' end || q.eletricistas
                         || case q.eletricistas when 1 then ' eletricista' else ' eletricistas' end end as falta_ferramentas
        from feito q
    ), falta as (
      select q.caminhao_id, q.apelido || ': ' ||
             case when q.checklist then concat_ws(' e ', q.falta_munck, q.falta_ferramentas) || ' sem conferir'
                  when q.falta_ferramentas is null then 'checklist não chegou, pode estar sem internet'
                  else 'checklist e ' || q.falta_ferramentas || ' não chegaram, pode estar sem internet' end as linha
        from texto q where not q.checklist or q.falta_munck is not null or q.falta_ferramentas is not null
    )
    select q.telefone, min(q.email) as email, public._cam_juntar(array_agg(falta.linha order by falta.linha), 1250) as linhas
      from falta cross join lateral public._cam_destinos(p_empresa_id, falta.caminhao_id, false) q
     group by q.telefone
  loop
    if public._cam_enfileirar(p_empresa_id, d.email, d.telefone, 'Caminhões, ' || to_char(v_hoje, 'DD/MM') || E', 8h:\n' || d.linhas,
         'cam:manha:' || p_empresa_id::text || ':' || v_hoje::text || ':' || d.telefone) then
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end;
$$;

-- Fim da tarde: para o gestor, tudo o que espera por ele. Para o substituto, só a liberação por telefone que ele deu. Se
-- quem liberou não decide mais, a confirmação é pedida aos dois.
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
      select (j ->> 'situacao') as situacao, (j ->> 'caminhao') || ', ' || lower(j ->> 'titulo') || ': ' || left(j ->> 'texto', 80) as nome,
             (j ->> 'data_limite')::date as limite, (j ->> 'parado')::boolean as parado, j ->> 'area_nome' as area,
             case when (j -> 'telefone' ->> 'quem_ativo')::boolean then j -> 'telefone' ->> 'quem_email' end as tel_email,
             j -> 'rodou' ->> 'texto' as rodou
        from public._cam_abertos(p_empresa_id) a cross join lateral public._cam_problema_json(a.id) j
    ), linhas(n, texto) as (
      select 1, 'Confirme a liberação por telefone. ' || p.nome from p
       where p.situacao = 'confirmar_telefone' and coalesce(p.tel_email, g.usuario_email) = g.usuario_email
      union all
      select 2, 'Falta decidir. ' || p.nome || case when p.parado then ' (' || p.area || ' parado)' else '' end from p
       where p.situacao = 'decidir' and g.papel = 'gestor'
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
               case q.quebrada when 0 then null else q.quebrada || ' com defeito' end) || '.'
        from (select x.caminhao_id, count(*) filter (where x.tipo = 'falta') as falta,
                     count(*) filter (where x.tipo = 'quebrada') as quebrada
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

-- Uma empresa com erro não derruba o aviso das outras; se todas falharem, o job aparece como falho.
create or replace function public._cam_avisos_rodar(p_qual text)
returns integer language plpgsql security definer set search_path = public as $$
declare
  c record;
  v_n integer := 0;
  v_erros integer := 0;
  v_total integer := 0;
  v_msg text;
begin
  perform public._cam_exigir_servidor();
  for c in select x.empresa_id from public.cam_config x where x.ativo and x.avisos loop
    continue when not public._cam_dia_de_trabalho(c.empresa_id, public._cam_hoje());
    v_total := v_total + 1;
    begin
      v_n := v_n + case p_qual when 'manha' then public._cam_avisos_manha_empresa(c.empresa_id)
                               else public._cam_avisos_tarde_empresa(c.empresa_id) end;
    exception when others then
      v_erros := v_erros + 1;
      v_msg := sqlerrm;
      raise warning 'cam: aviso da % falhou para uma empresa: %', p_qual, sqlerrm;
    end;
  end loop;
  if v_n > 0 then
    perform public._cam_acionar_envio();
  end if;
  if v_total > 0 and v_erros = v_total then
    raise exception 'cam: o aviso da % falhou em todas as % empresas. Último erro: %', p_qual, v_total, v_msg;
  end if;
  return v_n;
end;
$$;

create or replace function public.cam_avisos_manha()
returns integer language sql security definer set search_path = public as $$ select public._cam_avisos_rodar('manha'); $$;
create or replace function public.cam_avisos_tarde()
returns integer language sql security definer set search_path = public as $$ select public._cam_avisos_rodar('tarde'); $$;

-- ----------------------------------------------------------------------------
-- 17. As fotos e os áudios: bucket privado, em que usuário nenhum envia, troca ou apaga
-- ----------------------------------------------------------------------------
-- Não uso ensure_tenant_bucket (0190) de propósito: ela deixa qualquer usuário da empresa pôr arquivo na pasta, e o
-- super admin trocar e apagar. Aqui são provas: só a service role (portal-campo) grava; ler pede a permissão da aba.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('campo-arquivos', 'campo-arquivos', false, 2097152, array['image/jpeg','audio/webm','audio/mp4','audio/ogg'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create or replace function public.cam_pode_ver_arquivos()
returns boolean language sql stable security definer set search_path = public as $$
  select public._cam_pode(public.current_empresa_id(), 'visualizar');
$$;

drop policy if exists campo_arquivos_ler on storage.objects;
create policy campo_arquivos_ler on storage.objects
  for select to authenticated
  using (bucket_id = 'campo-arquivos'
         and (storage.foldername(name))[1] = public.current_empresa_id()::text
         and (select public.cam_pode_ver_arquivos()));

-- ----------------------------------------------------------------------------
-- 18. Quem executa cada função
-- ----------------------------------------------------------------------------
do $$
declare
  r record;
begin
  for r in select p.oid::regprocedure as f, p.proname as nome
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and (p.proname like 'cam\_%' or p.proname like '\_cam\_%') loop
    execute format('revoke all on function %s from public, anon, authenticated', r.f);
    execute format('grant execute on function %s to service_role', r.f);
    if r.nome in ('cam_painel','cam_irregular','cam_problema_ver','cam_checklist_ver','cam_decidir','cam_registrar_conserto',
                  'cam_envio_decidir','cam_abastecimento_acertar','cam_vistoria_ver','cam_ferramenta_resolver','cam_cadastro',
                  'cam_ferramentas','cam_ferramentas_salvar','cam_ferramentas_regra','cam_ferramentas_do_sigo',
                  'cam_salvar_ficha','cam_salvar_pessoas','cam_salvar_gestores','cam_ligar','cam_marcar_dia',
                  'cam_cancelar_aparelho','cam_testar_aviso','cam_relatorio_mes','cam_pode_ver_arquivos',
                  'cam_link_trocar') then
      execute format('grant execute on function %s to authenticated', r.f);
    end if;
  end loop;
end $$;

-- ----------------------------------------------------------------------------
-- 19. Tarefas agendadas (UTC). Sem empresa ligada, não fazem nada.
-- ----------------------------------------------------------------------------
-- 11:02 UTC = 8:02 em Brasília; 20:10 UTC = 17:10
do $$ begin perform cron.unschedule('cam_avisos_manha'); exception when others then null; end $$;
select cron.schedule('cam_avisos_manha', '2 11 * * *', $$ select public.cam_avisos_manha(); $$);
do $$ begin perform cron.unschedule('cam_avisos_tarde'); exception when others then null; end $$;
select cron.schedule('cam_avisos_tarde', '10 20 * * *', $$ select public.cam_avisos_tarde(); $$);

notify pgrst, 'reload schema';

commit;

-- Conferência (só leitura). Esperado: 25 tabelas, todas com RLS e nenhuma legível pela tela; modelo na versão 1 com 26
-- itens; nenhuma empresa ligada; os dois jobs ativos; bucket privado.
select count(*) as tabelas, bool_and(c.relrowsecurity) as todas_com_rls,
       bool_or(has_table_privilege('authenticated', c.oid, 'select')) as alguma_legivel_pela_tela
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'cam\_%';
select versao, jsonb_array_length(itens) as itens from public.cam_checklist_modelo;
select count(*) filter (where ativo) as empresas_ligadas from public.cam_config;
select jobname, schedule, active from cron.job where jobname like 'cam\_%' order by 1;
select id, public, file_size_limit from storage.buckets where id = 'campo-arquivos';

select 'ok' as res;

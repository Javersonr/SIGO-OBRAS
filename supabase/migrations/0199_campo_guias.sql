-- ============================================================================
-- 0199: Campo, os guias mensais da concessionária (Anexo 10, guindauto; Anexo 16, veículos)
-- ============================================================================
-- Por quê: a norma ET-VCTE-0832 pede, uma vez por mês, os dois guias de inspeção de cada caminhão, com 103 itens. Quase
-- metade é o que a equipe já olha no checklist do dia (0196), e 20 não se respondem olhando o caminhão: dependem de laudo,
-- data ou documento. Esta migração guarda o guia feito no celular e os laudos e datas lançados no escritório, responde
-- esses 20 sozinha e avisa antes de cada um vencer.
--
-- Como funciona:
--   * O guia entra pela mesma porta do checklist (cam_receber), como registro do tipo "guia", com a resposta dos 83 itens
--     da pessoa. Os 20 do sistema saem de _cam_controles(), no dia em que o guia acabou. Depois disso ele não muda.
--   * Mesmo defeito, mesmo destino: o item que também se vê no checklist do dia usa a chave de lá (munck_braco_cesto); o
--     que só existe no guia usa "guia:10.05". É o que faz "É o mesmo?" funcionar entre os dois.
--   * _cam_controles() é a única fonte da situação de cada laudo, revisão, licenciamento e idade. O que está vencido ou
--     faltando vira um problema "visto por Sistema" (origem "documento", chave "doc:laudo_munck"): para o que tem de
--     parar, como outro defeito qualquer, e fecha sozinho quando o documento novo entra (_cam_controles_conferir).
--   * A idade não tem conserto: esse problema só aceita a decisão "troca", com a data da troca do equipamento.
--   * Documento lançado errado não se apaga nem se muda: anula-se, com o motivo (cam_documento_registro).
--   * Quem inspeciona: o técnico de segurança, o supervisor, o engenheiro e o almoxarife são cadastrados uma vez, para a
--     empresa toda. Vale também para o checklist e as ferramentas, com os guias ligados ou não: muda quem está "na lista".
--
-- Nasce desligado: cam_config.guias = false em toda empresa, e só liga com o checklist ligado. Enquanto estiver
-- desligado, o celular, as telas e os avisos respondem como na 0196, menos em quem está na lista.
--
-- O que NÃO faz: não altera dado de nenhuma tabela existente e não muda o relatório do mês (cam_relatorio_mes).
--
-- As funções da 0196 que precisam conhecer o guia são recriadas aqui, inteiras. Reaplicou a 0196? Reaplique esta depois.
--
-- Só acrescenta. Idempotente. Spec: docs/superpowers/specs/2026-12-23-campo-guias-design.md
-- Testes (PGlite): supabase/tests/campo/
-- ============================================================================

begin;
-- as colunas, os checks e as chaves estrangeiras pedem trava; sem ela em 10 s, desfaz tudo
set local lock_timeout = '10s';

-- ----------------------------------------------------------------------------
-- 1. Colunas novas e listas que crescem
-- ----------------------------------------------------------------------------
alter table public.cam_config
  add column if not exists guias boolean not null default false,
  add column if not exists guias_ligado_em date,                     -- o primeiro dia
  add column if not exists guias_por text;

-- Os dados do equipamento, para a folha impressa e para a conta da idade. Nulo em controle_remoto e em
-- cabine_no_documento: ninguém disse ainda.
alter table public.cam_ficha
  add column if not exists ano_fabricacao integer check (ano_fabricacao between 1950 and 2100),
  add column if not exists leve boolean not null default false,      -- leve ou médio: vale 10 anos, e não 15
  add column if not exists horimetro numeric(8,1) check (horimetro >= 0 and horimetro < 1000000),   -- as horas do munck
  add column if not exists horimetro_em date,
  add column if not exists controle_remoto boolean,
  add column if not exists munck_fabricante text,
  add column if not exists munck_ano integer check (munck_ano between 1950 and 2100),
  add column if not exists munck_serie text,
  add column if not exists munck_capacidade numeric(6,2) check (munck_capacidade > 0 and munck_capacidade < 1000),  -- em t
  add column if not exists cesto_fabricante text,
  add column if not exists cesto_ano integer check (cesto_ano between 1950 and 2100),
  add column if not exists cesto_serie text,
  add column if not exists escada_fabricante text,
  add column if not exists escada_ano integer check (escada_ano between 1950 and 2100),
  add column if not exists escada_serie text,
  add column if not exists cabine_fabricante text,
  add column if not exists cabine_ano integer check (cabine_ano between 1950 and 2100),
  add column if not exists cabine_serie text,
  add column if not exists cabine_no_documento boolean,
  add column if not exists cabine_lugares integer check (cabine_lugares between 1 and 99);

alter table public.cam_problema
  add column if not exists so_troca boolean not null default false,  -- passou da idade: só se marca a troca
  add column if not exists guia_item text;                           -- o item do guia em que o defeito apareceu

-- Técnico de segurança, supervisor, engenheiro e almoxarife são da empresa toda, sem caminhão, um papel por pessoa.
alter table public.cam_pessoa
  drop constraint if exists cam_pessoa_papel_check,
  drop constraint if exists cam_pessoa_papel_chk,
  add constraint cam_pessoa_papel_check check (
    papel in ('dirige','opera','turma','eletricista','encarregado','gestor','substituto','tecnico','supervisor','engenheiro',
      'almoxarife')),
  add constraint cam_pessoa_papel_chk check (
    (papel in ('gestor','substituto') and caminhao_id is null and funcionario_id is null
      and usuario_email is not null and usuario_email = lower(btrim(usuario_email)))
    or (papel in ('dirige','opera','turma','eletricista','encarregado') and caminhao_id is not null
      and funcionario_id is not null and usuario_email is null)
    or (papel in ('tecnico','supervisor','engenheiro','almoxarife') and caminhao_id is null
      and funcionario_id is not null and usuario_email is null));
create unique index if not exists cam_pessoa_empresa_uidx on public.cam_pessoa (empresa_id, funcionario_id)
  where ativo and papel in ('tecnico','supervisor','engenheiro','almoxarife');

alter table public.cam_problema
  drop constraint if exists cam_problema_origem_check,
  drop constraint if exists cam_problema_area_check,
  add constraint cam_problema_origem_check check (
    origem in ('checklist','avulso','foto_dano','repetido','guia','documento')),
  add constraint cam_problema_area_check check (area in ('caminhao','munck','escada','cesto','escada_mao'));

alter table public.cam_decisao
  drop constraint if exists cam_decisao_tipo_check,
  drop constraint if exists cam_decisao_campos_chk,
  add constraint cam_decisao_tipo_check check (tipo in ('corretiva','programada','adiamento','nao_defeito','mesmo',
    'tel_consertado','tel_nao_defeito','negou_telefone','troca')),
  add constraint cam_decisao_campos_chk check (
    (tipo not in ('programada','adiamento','troca') or data_limite is not null)
    and (tipo <> 'corretiva' or quem_conserta is not null)
    and (tipo not in ('adiamento','nao_defeito') or motivo is not null)
    and (tipo <> 'mesmo' or mesmo_que is not null)
    and (tipo <> 'negou_telefone' or liberacao_id is not null));

-- 'escritorio': o problema do Sistema que fechou porque o documento entrou, com o nome de quem lançou.
alter table public.cam_conserto
  drop constraint if exists cam_conserto_por_papel_check,
  add constraint cam_conserto_por_papel_check check (por_papel in ('gestor','substituto','escritorio'));

-- ----------------------------------------------------------------------------
-- 2. O modelo, os documentos e os guias
-- ----------------------------------------------------------------------------
-- Os itens dos dois anexos, na ordem das folhas, com o texto oficial. `lugar` = a pessoa responde; `controle` = o sistema
-- responde, por _cam_controles().
create table if not exists public.cam_guia_modelo (
  versao integer primary key,
  norma text not null,
  lugares jsonb not null,
  itens jsonb not null,
  created_at timestamptz not null default now()
);

-- Laudo, revisão, troca de óleo ou licenciamento, como o escritório lançou. Vale o mais novo que não foi anulado.
create table if not exists public.cam_documento (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  caminhao_id uuid not null references public.caminhao(id),
  tipo text not null check (tipo in ('laudo_munck','laudo_cesto','laudo_escada','revisao_munck','revisao_veiculo',
    'oleo_filtros','licenciamento')),
  dia date not null,
  validade date,
  km numeric(10,1) check (km >= 0 and km < 10000000),
  proximo_km numeric(10,1) check (proximo_km > 0 and proximo_km < 10000000),
  horimetro numeric(8,1) check (horimetro >= 0 and horimetro < 1000000),
  proximo_horimetro numeric(8,1) check (proximo_horimetro > 0 and proximo_horimetro < 1000000),
  responsavel text,
  registro text,                                 -- o registro profissional de quem assina
  aprovado boolean,
  testes jsonb not null default '[]'::jsonb check (jsonb_typeof(testes) = 'array'),   -- as chaves dos que o laudo traz
  arquivo_ref text,                              -- bucket/caminho, nunca URL assinada
  observacao text,
  por_nome text not null,
  por_email text not null,
  created_at timestamptz not null default now(),
  ordem bigint not null default nextval('public.cam_ordem_seq'),
  constraint cam_documento_ref_chk check (arquivo_ref like 'laudos/' || empresa_id::text || '/%')
);
create index if not exists cam_documento_caminhao_idx on public.cam_documento (caminhao_id, tipo, dia desc);

-- O que aconteceu com ele depois: entregue à concessionária, cópia posta no caminhão, ou anulado.
create table if not exists public.cam_documento_registro (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  documento_id uuid not null references public.cam_documento(id),
  tipo text not null check (tipo in ('entrega','copia','anulado')),
  dia date not null,
  quem text,                                     -- quem recebeu
  motivo text,
  por_nome text not null,
  por_email text not null,
  created_at timestamptz not null default now(),
  ordem bigint not null default nextval('public.cam_ordem_seq'),
  constraint cam_documento_registro_campos_chk check (
    (tipo <> 'entrega' or quem is not null) and (tipo <> 'anulado' or motivo is not null))
);
create index if not exists cam_documento_registro_idx on public.cam_documento_registro (documento_id, ordem);
create unique index if not exists cam_documento_registro_anulado_uidx
  on public.cam_documento_registro (documento_id) where tipo = 'anulado';

create table if not exists public.cam_guia (
  id uuid primary key,                           -- o número do envio
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  caminhao_id uuid not null references public.caminhao(id),
  mes date not null check (extract(day from mes) = 1),
  modelo_versao integer not null references public.cam_guia_modelo(versao),
  anexos integer[] not null,
  terminado boolean not null,
  cabecalho jsonb not null,                      -- congelado: a empresa, o caminhão e o equipamento naquele dia
  inicio timestamptz not null,
  fim timestamptz,
  segundos integer not null,                     -- a soma do tempo entre as respostas, cada um até 5 minutos
  tecnico_id uuid references public.funcionario(id),
  tecnico_nome text,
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
create index if not exists cam_guia_caminhao_mes_idx on public.cam_guia (caminhao_id, mes, ordem);
create index if not exists cam_guia_empresa_mes_idx on public.cam_guia (empresa_id, mes);

-- Uma linha por item da folha, também os que ninguém respondeu. O texto oficial está no modelo daquela versão.
create table if not exists public.cam_guia_item (
  guia_id uuid not null references public.cam_guia(id),
  chave text not null,
  empresa_id uuid not null references public.empresa(id) on delete cascade,
  resposta text not null check (resposta in ('conforme','nao_conforme','nao_se_aplica','sem_resposta')),
  origem text not null check (origem in ('pessoa','ficha','laudo','data')),   -- de onde a resposta saiu
  texto text,
  problema_id uuid references public.cam_problema(id),
  documento_id uuid references public.cam_documento(id),
  em timestamptz,
  primary key (guia_id, chave)
);

-- ----------------------------------------------------------------------------
-- 3. O modelo dos guias, versão 1
-- ----------------------------------------------------------------------------
-- Gerado por programa a partir do texto dos PDFs da norma. Trocar a norma é acrescentar uma versão, nunca mudar esta.
insert into public.cam_guia_modelo (versao, norma, lugares, itens)
values (1, 'ET-VCTE-0832, revisão L, de 30/09/2022; Anexo 10 e Anexo 16 de julho de 2021',
$lugares$[
{"chave":"estrutura","nome":"Braço, torre e gancho","desenho":"guia:braco"},
{"chave":"sapatas","nome":"Sapatas e aterramento","desenho":"munck_sapatas"},
{"chave":"oleo","nome":"Óleo, bomba e filtros","desenho":"munck_oleo_mangueiras"},
{"chave":"comandos","nome":"Comandos","desenho":"munck_comandos"},
{"chave":"medidores","nome":"Placas e relógios","desenho":"guia:relogio"},
{"chave":"fora","nome":"Volta no caminhão","desenho":"inicio:caminhao"},
{"chave":"cabine","nome":"Cabine do motorista","desenho":"direcao_vidro_espelho"},
{"chave":"turma","nome":"Cabine da turma","desenho":"guia:turma"},
{"chave":"escadas","nome":"Escadas","desenho":"escada_caminhao"}
]$lugares$::jsonb,
$json$[
{"chave":"10.01","anexo":10,"n":1,"texto":"Condições da chaparia","como":"dia","area":"munck","para":false,"so_corretiva":false,"lugar":"estrutura","ordem":14,"nome":"Chapa e pintura do munck","dica":"Olhe a chapa do braço e da base","defeitos":["Amassado","Ferrugem","Pintura descascando"],"desenho":"guia:braco","item":"guia:10.01"},
{"chave":"10.02","anexo":10,"n":2,"texto":"Condições das soldas","como":"dia","area":"munck","para":true,"so_corretiva":true,"lugar":"estrutura","ordem":11,"nome":"Soldas do munck","dica":"Procure trinca nas emendas","defeitos":["Trinca na solda","Solda quebrada","Ferrugem na solda"],"desenho":"guia:solda","item":"munck_braco_cesto"},
{"chave":"10.03","anexo":10,"n":3,"texto":"Pinos, mancais e articulações","como":"dia","area":"munck","para":true,"so_corretiva":true,"lugar":"estrutura","ordem":12,"nome":"Pinos e juntas","dica":"Pino no lugar, com trava e sem folga","defeitos":["Pino solto","Falta a trava do pino","Tem folga"],"desenho":"guia:pino","item":"munck_braco_cesto"},
{"chave":"10.04","anexo":10,"n":4,"texto":"Torre/coluna","como":"dia","area":"munck","para":true,"so_corretiva":true,"lugar":"estrutura","ordem":3,"nome":"Torre","dica":"A parte em pé que segura o braço","defeitos":["Trinca","Torta ou amassada","Tem folga"],"desenho":"guia:torre","item":"munck_braco_cesto"},
{"chave":"10.05","anexo":10,"n":5,"texto":"Rolamento","como":"mes","area":"munck","para":true,"so_corretiva":true,"lugar":"estrutura","ordem":4,"nome":"Rolamento do giro","dica":"Gire devagar. Tem de rodar liso","defeitos":["Faz barulho","Trava ou dá tranco","Tem folga"],"desenho":"guia:giro","item":"guia:10.05","mexe":true},
{"chave":"10.06","anexo":10,"n":6,"texto":"Base fixa (cilindro/torre)","como":"dia","area":"munck","para":true,"so_corretiva":true,"lugar":"estrutura","ordem":1,"nome":"Base do munck","dica":"Onde o munck prende no caminhão","defeitos":["Parafuso solto ou faltando","Trinca","Torta ou amassada"],"desenho":"guia:base","item":"munck_braco_cesto"},
{"chave":"10.07","anexo":10,"n":7,"texto":"Braço/torre","como":"dia","area":"munck","para":true,"so_corretiva":true,"lugar":"estrutura","ordem":5,"nome":"Junta do braço com a torre","dica":"Onde o braço prende na torre","defeitos":["Trinca","Tem folga","Pino solto"],"desenho":"guia:junta","item":"munck_braco_cesto"},
{"chave":"10.08","anexo":10,"n":8,"texto":"Torre base (mastro)","como":"dia","area":"munck","para":true,"so_corretiva":true,"lugar":"estrutura","ordem":2,"nome":"Pé da torre","dica":"A parte de baixo da torre","defeitos":["Trinca","Torto ou amassado","Tem folga"],"desenho":"guia:torre","item":"munck_braco_cesto"},
{"chave":"10.09","anexo":10,"n":9,"texto":"Braço","como":"dia","area":"munck","para":true,"so_corretiva":true,"lugar":"estrutura","ordem":6,"nome":"Braço","dica":"Olhe de ponta a ponta","defeitos":["Trinca","Torto ou amassado","Tem folga"],"desenho":"guia:braco","item":"munck_braco_cesto"},
{"chave":"10.10","anexo":10,"n":10,"texto":"Lança","como":"dia","area":"munck","para":true,"so_corretiva":true,"lugar":"estrutura","ordem":7,"nome":"Lança","dica":"A parte da frente, que estica","defeitos":["Trinca","Torta ou amassada","Não estica direito"],"desenho":"guia:lanca","item":"munck_braco_cesto"},
{"chave":"10.11","anexo":10,"n":11,"texto":"Extensões hidráulicas/manuais","como":"dia","area":"munck","para":true,"so_corretiva":true,"lugar":"estrutura","ordem":8,"nome":"Extensões da lança","dica":"Abra e feche. A trava tem de prender","defeitos":["Não abre ou não fecha","Falta a trava ou o pino","Torta ou amassada"],"desenho":"guia:extensao","item":"munck_braco_cesto","nao_tem":true,"mexe":true},
{"chave":"10.12","anexo":10,"n":12,"texto":"Gancho de carga","como":"dia","area":"munck","para":true,"so_corretiva":true,"lugar":"estrutura","ordem":9,"nome":"Gancho","dica":"Com a trava, sem trinca e sem abrir","defeitos":["Sem a trava","Aberto ou torto","Trinca","Cabo de aço desfiado"],"desenho":"munck_gancho_cintas","item":"munck_gancho_cintas"},
{"chave":"10.13","anexo":10,"n":13,"texto":"Resposta ao acionamento dos comandos","como":"dia","area":"munck","para":true,"so_corretiva":true,"lugar":"comandos","ordem":1,"nome":"Resposta das alavancas","dica":"Mexa uma por uma. O munck obedece na hora","defeitos":["Demora a responder","Não responde","Faz o movimento errado"],"desenho":"munck_comandos","item":"munck_comandos","mexe":true},
{"chave":"10.14","anexo":10,"n":14,"texto":"Funcionamento e estado de conservação do sistema hidráulico","como":"dia","area":"munck","para":true,"so_corretiva":true,"lugar":"oleo","ordem":14,"nome":"Movimento do munck","dica":"Mexa tudo. Tem de ir liso, sem tranco","defeitos":["Dá tranco","Está muito lento","Faz barulho"],"desenho":"guia:cilindro","item":"munck_oleo_mangueiras","mexe":true},
{"chave":"10.15","anexo":10,"n":15,"texto":"Válvulas","como":"mes","area":"munck","para":true,"so_corretiva":true,"lugar":"oleo","ordem":12,"nome":"Válvulas","dica":"Secas e bem presas","defeitos":["Vaza óleo","Solta","Quebrada"],"desenho":"munck_oleo_mangueiras","item":"guia:10.15"},
{"chave":"10.16","anexo":10,"n":16,"texto":"Cilindros","como":"dia","area":"munck","para":true,"so_corretiva":true,"lugar":"oleo","ordem":13,"nome":"Cilindros","dica":"Haste lisa e sem óleo escorrendo","defeitos":["Vaza óleo","Haste riscada ou torta","Desce sozinho"],"desenho":"guia:cilindro","item":"munck_oleo_mangueiras"},
{"chave":"10.17","anexo":10,"n":17,"texto":"Engate rápido, inferior/superior","como":"mes","area":"munck","para":true,"so_corretiva":true,"lugar":"oleo","ordem":11,"nome":"Engates rápidos","dica":"Encaixam firme e não vazam","defeitos":["Vaza óleo","Não encaixa","Quebrado"],"desenho":"munck_oleo_mangueiras","item":"guia:10.17","nao_tem":true},
{"chave":"10.18","anexo":10,"n":18,"texto":"Mangueiras de pressão","como":"dia","area":"munck","para":true,"so_corretiva":true,"lugar":"oleo","ordem":9,"nome":"Mangueiras","dica":"Sem corte, bolha ou dobra","defeitos":["Vaza óleo","Cortada ou ressecada","Com bolha","Está raspando"],"desenho":"munck_oleo_mangueiras","item":"munck_oleo_mangueiras"},
{"chave":"10.19","anexo":10,"n":19,"texto":"Conexões","como":"dia","area":"munck","para":true,"so_corretiva":true,"lugar":"oleo","ordem":10,"nome":"Conexões das mangueiras","dica":"Apertadas e secas","defeitos":["Vaza óleo","Solta","Amassada ou gasta"],"desenho":"munck_oleo_mangueiras","item":"munck_oleo_mangueiras"},
{"chave":"10.20","anexo":10,"n":20,"texto":"Acessórios","como":"dia","area":"munck","para":true,"so_corretiva":true,"lugar":"estrutura","ordem":10,"nome":"Cintas, correntes e manilhas","dica":"O que vai junto com o gancho","defeitos":["Cinta cortada ou desfiada","Corrente ou manilha gasta","Sem a etiqueta de carga"],"desenho":"munck_gancho_cintas","item":"munck_gancho_cintas","nao_tem":true},
{"chave":"10.21","anexo":10,"n":21,"texto":"Sapatas estabilizadoras","como":"dia","area":"munck","para":true,"so_corretiva":true,"lugar":"sapatas","ordem":1,"nome":"Sapatas","dica":"Abaixe todas. Têm de ficar firmes","defeitos":["Não abaixa ou não sobe","Desce sozinha","Trinca ou amassado"],"desenho":"munck_sapatas","item":"munck_sapatas","mexe":true},
{"chave":"10.22","anexo":10,"n":22,"texto":"Extensões laterais das sapatas estabilizadoras","como":"dia","area":"munck","para":true,"so_corretiva":true,"lugar":"sapatas","ordem":2,"nome":"Braços das sapatas","dica":"Abra os dois lados até o fim","defeitos":["Não abre até o fim","Trinca ou amassado","Tem folga"],"desenho":"munck_sapatas","item":"munck_sapatas","mexe":true},
{"chave":"10.23","anexo":10,"n":23,"texto":"Inspeção visual","como":"mes","area":"munck","para":false,"so_corretiva":false,"lugar":"estrutura","ordem":16,"nome":"Olhada geral no munck","dica":"Dê uma volta e olhe tudo","defeitos":["Peça solta","Peça faltando","Peça quebrada"],"desenho":"inicio:munck","item":"guia:10.23"},
{"chave":"10.24","anexo":10,"n":24,"texto":"Funcionamento do sistema limitador de momento (válvulas)","como":"laudo","area":"munck","para":true,"so_corretiva":true,"nome":"Limitador de momento (válvulas)","controle":"laudo_munck","teste":true},
{"chave":"10.25","anexo":10,"n":25,"texto":"Proteção das alavancas contra operação inadequada/acidental","como":"mes","area":"munck","para":true,"so_corretiva":true,"lugar":"comandos","ordem":4,"nome":"Proteção das alavancas","dica":"Grade ou capa, para ninguém esbarrar","defeitos":["Falta a proteção","Quebrada ou solta"],"desenho":"munck_comandos","item":"guia:10.25"},
{"chave":"10.26","anexo":10,"n":26,"texto":"Acionamento das alavancas (lado adequado das ações/campo de visão)","como":"mes","area":"munck","para":true,"so_corretiva":true,"lugar":"comandos","ordem":3,"nome":"Lado certo das alavancas","dica":"Quem mexe tem de ver a carga","defeitos":["Não dá para ver a carga","Alavanca do lado errado"],"desenho":"munck_comandos","item":"guia:10.26"},
{"chave":"10.27","anexo":10,"n":27,"texto":"Válvula de segurança (retenção nos estabilizadores e holding dos cilindros do braço e lança)","como":"laudo","area":"munck","para":true,"so_corretiva":true,"nome":"Válvula de segurança e de retenção dos cilindros","controle":"laudo_munck","teste":true},
{"chave":"10.28","anexo":10,"n":28,"texto":"Válvula ou sistema limitador de momento (limitador de carga); contemplando o funcionamento hidráulico e dos alertas (sonoro e luminoso)","como":"laudo","area":"munck","para":true,"so_corretiva":true,"nome":"Limitador de carga, com o alerta de som e de luz","controle":"laudo_munck","teste":true},
{"chave":"10.29","anexo":10,"n":29,"texto":"Plataforma elevada (aterrada) para operador","como":"dia","area":"munck","para":true,"so_corretiva":true,"lugar":"sapatas","ordem":7,"nome":"Plataforma do operador","dica":"Não encosta no chão, aterrada e presa ao chassi","defeitos":["Encosta no chão","Sem o aterramento","Solta do chassi","Falta a plataforma"],"desenho":"munck_aterramento","item":"munck_aterramento"},
{"chave":"10.30","anexo":10,"n":30,"texto":"Laudos (em conformidade e constando aprovação) referentes aos ensaios/testes","como":"data","area":"munck","para":true,"so_corretiva":true,"controle":"laudo_munck"},
{"chave":"10.31","anexo":10,"n":31,"texto":"Funcionamento da tomada de força cardan e cruzetas","como":"mes","area":"munck","para":true,"so_corretiva":true,"lugar":"oleo","ordem":7,"nome":"Tomada de força e cardan","dica":"Ligue. Tem de girar sem barulho","defeitos":["Faz barulho","Não engata","Tem folga","Sem a proteção"],"desenho":"guia:bomba","item":"guia:10.31","mexe":true},
{"chave":"10.32","anexo":10,"n":32,"texto":"Funcionamento da bomba hidráulica","como":"mes","area":"munck","para":true,"so_corretiva":true,"lugar":"oleo","ordem":6,"nome":"Bomba de óleo","dica":"Trabalha sem barulho e sem vazar","defeitos":["Faz barulho","Vaza óleo","Está fraca"],"desenho":"guia:bomba","item":"guia:10.32","mexe":true},
{"chave":"10.33","anexo":10,"n":33,"texto":"Rotação do motor do veículo RPM x bomba hidráulica","como":"mes","area":"munck","para":false,"so_corretiva":false,"lugar":"oleo","ordem":8,"nome":"Motor com a bomba ligada","dica":"O motor acelera certo para o munck","defeitos":["Acelera demais","Fica fraco ou morre","Não acelera"],"desenho":"guia:bomba","item":"guia:10.33","mexe":true},
{"chave":"10.34","anexo":10,"n":34,"texto":"Controles/alavancas identificadas de forma correta e fácil interpretação","como":"mes","area":"munck","para":true,"so_corretiva":true,"lugar":"medidores","ordem":1,"nome":"Nome em cada alavanca","dica":"Dá para ler o que cada uma faz","defeitos":["Sem o adesivo","Apagado","Adesivo errado"],"desenho":"munck_comandos","item":"guia:10.34"},
{"chave":"10.35","anexo":10,"n":35,"texto":"Reservatório de óleo","como":"dia","area":"munck","para":true,"so_corretiva":true,"lugar":"oleo","ordem":1,"nome":"Tanque de óleo do munck","dica":"Com tampa e sem vazar","defeitos":["Vaza óleo","Sem a tampa","Amassado ou trincado"],"desenho":"munck_oleo_mangueiras","item":"munck_oleo_mangueiras"},
{"chave":"10.36","anexo":10,"n":36,"texto":"Acelerador e componentes","como":"mes","area":"munck","para":false,"so_corretiva":false,"lugar":"comandos","ordem":7,"nome":"Acelerador do munck","dica":"Acelera e volta sozinho","defeitos":["Não acelera","Fica preso","Cabo ou botão quebrado"],"desenho":"munck_comandos","item":"guia:10.36","nao_tem":true,"mexe":true},
{"chave":"10.37","anexo":10,"n":37,"texto":"Inclinômetro (nivelamento)","como":"mes","area":"munck","para":true,"so_corretiva":true,"lugar":"sapatas","ordem":5,"nome":"Nível de bolha","dica":"Mostra se o caminhão está reto","defeitos":["Quebrado","Não dá para ver","Falta o nível"],"desenho":"guia:nivel","item":"guia:10.37"},
{"chave":"10.38","anexo":10,"n":38,"texto":"Controle remoto (joystick comandos)","como":"dia","area":"munck","para":true,"so_corretiva":true,"lugar":"comandos","ordem":5,"nome":"Controle remoto","dica":"Teste todos os botões","defeitos":["Botão não funciona","Falha ou perde o sinal","Quebrado"],"desenho":"guia:controle","item":"munck_comandos","quando":"controle_remoto","nao_tem":true,"mexe":true},
{"chave":"10.39","anexo":10,"n":39,"texto":"Dispositivo parada emergência/botão pânico","como":"dia","area":"munck","para":true,"so_corretiva":true,"lugar":"comandos","ordem":6,"nome":"Botão de emergência","dica":"Aperte. Tudo tem de parar","defeitos":["Não para","Botão quebrado","Falta o botão"],"desenho":"guia:emergencia","item":"munck_comandos","mexe":true},
{"chave":"10.40","anexo":10,"n":40,"texto":"Limpeza e conservação","como":"mes","area":"munck","para":false,"so_corretiva":false,"lugar":"estrutura","ordem":15,"nome":"Limpeza do munck","dica":"Sem barro, óleo ou graxa acumulada","defeitos":["Muito sujo","Óleo ou graxa acumulada","Mal cuidado"],"desenho":"guia:base","item":"guia:10.40"},
{"chave":"10.41","anexo":10,"n":41,"texto":"Manômetro","como":"mes","area":"munck","para":false,"so_corretiva":false,"lugar":"medidores","ordem":4,"nome":"Relógio da pressão","dica":"O ponteiro mexe e dá para ler","defeitos":["Quebrado","Ponteiro parado","Não dá para ler"],"desenho":"guia:relogio","item":"guia:10.41","nao_tem":true,"mexe":true},
{"chave":"10.42","anexo":10,"n":42,"texto":"Horímetro","como":"mes","area":"munck","para":false,"so_corretiva":false,"lugar":"medidores","ordem":5,"nome":"Relógio de horas","dica":"Os números aparecem e andam","defeitos":["Quebrado","Parado","Não dá para ler"],"desenho":"guia:relogio","item":"guia:10.42","nao_tem":true,"mexe":true},
{"chave":"10.43","anexo":10,"n":43,"texto":"Visores","como":"mes","area":"munck","para":false,"so_corretiva":false,"lugar":"medidores","ordem":6,"nome":"Visor do óleo","dica":"Dá para ver o óleo pelo vidro","defeitos":["Quebrado","Sujo, não dá para ver","Vaza óleo"],"desenho":"guia:nivel","item":"guia:10.43","nao_tem":true},
{"chave":"10.44","anexo":10,"n":44,"texto":"Demais indicadores","como":"mes","area":"munck","para":false,"so_corretiva":false,"lugar":"medidores","ordem":7,"nome":"Outras luzes e marcadores","dica":"Acendem e marcam certo","defeitos":["Não acende","Quebrado","Marca errado"],"desenho":"guia:relogio","item":"guia:10.44","nao_tem":true},
{"chave":"10.45","anexo":10,"n":45,"texto":"Sistema para manobra de emergência (funcionamento manual)","como":"mes","area":"munck","para":true,"so_corretiva":true,"lugar":"comandos","ordem":10,"nome":"Bomba de mão","dica":"Serve para fechar o munck sem o motor","defeitos":["Não funciona","Falta a alavanca","Quebrada"],"desenho":"guia:bomba_de_mao","item":"guia:10.45","mexe":true},
{"chave":"10.46","anexo":10,"n":46,"texto":"Filtro principal (sucção)","como":"mes","area":"munck","para":false,"so_corretiva":false,"lugar":"oleo","ordem":4,"nome":"Filtro de óleo principal","dica":"Sem vazar e com a troca em dia","defeitos":["Sujo ou entupido","Vaza óleo","Troca vencida"],"desenho":"guia:filtro","item":"guia:10.46","nao_tem":true},
{"chave":"10.47","anexo":10,"n":47,"texto":"Manutenção e controle","como":"data","area":"munck","para":false,"so_corretiva":false,"controle":"revisao_munck"},
{"chave":"10.48","anexo":10,"n":48,"texto":"Filtro de retorno","como":"mes","area":"munck","para":false,"so_corretiva":false,"lugar":"oleo","ordem":5,"nome":"Filtro de retorno","dica":"Sem vazar e com a troca em dia","defeitos":["Sujo ou entupido","Vaza óleo","Troca vencida"],"desenho":"guia:filtro","item":"guia:10.48","nao_tem":true},
{"chave":"10.49","anexo":10,"n":49,"texto":"Filtro de ar (respiro)","como":"mes","area":"munck","para":false,"so_corretiva":false,"lugar":"oleo","ordem":3,"nome":"Respiro do tanque","dica":"O filtro de ar, limpo e no lugar","defeitos":["Sujo ou entupido","Quebrado","Falta o respiro"],"desenho":"guia:filtro","item":"guia:10.49","nao_tem":true},
{"chave":"10.50","anexo":10,"n":50,"texto":"Graxeiras, lubrificação dos componentes","como":"mes","area":"munck","para":false,"so_corretiva":false,"lugar":"estrutura","ordem":13,"nome":"Graxa nos pontos","dica":"Graxeiras inteiras e com graxa","defeitos":["Sem graxa","Graxeira quebrada ou entupida","Falta graxeira"],"desenho":"guia:pino","item":"guia:10.50"},
{"chave":"10.51","anexo":10,"n":51,"texto":"Trava (extensor da \"sapata\" estabilizador)","como":"dia","area":"munck","para":true,"so_corretiva":true,"lugar":"sapatas","ordem":3,"nome":"Trava do braço da sapata","dica":"Com a trava, o braço não abre sozinho","defeitos":["Não trava","Falta o pino","Trava quebrada"],"desenho":"munck_sapatas","item":"munck_sapatas","mexe":true},
{"chave":"10.52","anexo":10,"n":52,"texto":"Trava do sistema estabilizador (quando guindauto está fora do \"berço\")","como":"dia","area":"munck","para":true,"so_corretiva":true,"lugar":"sapatas","ordem":4,"nome":"Trava com o munck fora do lugar","dica":"Munck aberto: a sapata não pode mexer","defeitos":["Não trava","Trava quebrada","Falta a trava"],"desenho":"munck_sapatas","item":"munck_sapatas","mexe":true},
{"chave":"10.53","anexo":10,"n":53,"texto":"Ponto(s) de aterramento (conectados ao chassi do caminhão)","como":"dia","area":"munck","para":true,"so_corretiva":true,"lugar":"sapatas","ordem":6,"nome":"Ponto do aterramento","dica":"Cabo e garra presos no chassi","defeitos":["Cabo partido","Garra solta ou quebrada","Falta o cabo"],"desenho":"munck_aterramento","item":"munck_aterramento"},
{"chave":"10.54","anexo":10,"n":54,"texto":"Sistema de giro","como":"dia","area":"munck","para":true,"so_corretiva":true,"lugar":"comandos","ordem":2,"nome":"Giro do munck","dica":"Gire para os dois lados","defeitos":["Dá tranco","Não gira para um lado","Faz barulho","Não para onde deve"],"desenho":"guia:giro","item":"munck_comandos","mexe":true},
{"chave":"10.55","anexo":10,"n":55,"texto":"Desempenho do equipamento","como":"mes","area":"munck","para":false,"so_corretiva":false,"lugar":"comandos","ordem":8,"nome":"Força do munck","dica":"Levanta e abaixa como sempre","defeitos":["Está fraco","Está lento","Esquenta demais"],"desenho":"inicio:munck","item":"guia:10.55","mexe":true},
{"chave":"10.56","anexo":10,"n":56,"texto":"Válvula de alívio","como":"laudo","area":"munck","para":true,"so_corretiva":true,"nome":"Válvula de alívio","controle":"laudo_munck","teste":true},
{"chave":"10.57","anexo":10,"n":57,"texto":"Eficiência da pressão em funcionamento da bomba","como":"laudo","area":"munck","para":true,"so_corretiva":true,"nome":"Pressão da bomba em funcionamento","controle":"laudo_munck","teste":true},
{"chave":"10.58","anexo":10,"n":58,"texto":"Teste estabilidade do equipamento (com carga)","como":"laudo","area":"munck","para":true,"so_corretiva":true,"nome":"Estabilidade com carga","controle":"laudo_munck","teste":true},
{"chave":"10.59","anexo":10,"n":59,"texto":"Teste válvula de segurança (motor desligado)","como":"mes","area":"munck","para":true,"so_corretiva":true,"lugar":"comandos","ordem":9,"nome":"Teste com o motor desligado","dica":"Desligue o motor. Nada pode descer sozinho","defeitos":["O braço desce","A carga desce","A sapata mexe"],"desenho":"guia:junta","item":"guia:10.59","mexe":true},
{"chave":"10.60","anexo":10,"n":60,"texto":"Teste operação de emergência","como":"mes","area":"munck","para":true,"so_corretiva":true,"lugar":"comandos","ordem":11,"nome":"Teste da emergência","dica":"Feche o munck com a bomba de mão","defeitos":["Não fecha","Só fecha um pouco"],"desenho":"guia:bomba_de_mao","item":"guia:10.60","mexe":true},
{"chave":"10.61","anexo":10,"n":61,"texto":"Teste válvula (travamento com carga)","como":"laudo","area":"munck","para":true,"so_corretiva":true,"nome":"Válvula de travamento com carga","controle":"laudo_munck","teste":true},
{"chave":"10.62","anexo":10,"n":62,"texto":"Indicação visível da carga máxima permitida de trabalho ou gráfico de carga (fácil visibilidade e detalhado)","como":"mes","area":"munck","para":true,"so_corretiva":true,"lugar":"medidores","ordem":2,"nome":"Tabela de carga","dica":"Colada no munck e dá para ler","defeitos":["Falta a tabela","Apagada","Rasgada"],"desenho":"guia:placa","item":"guia:10.62"},
{"chave":"10.63","anexo":10,"n":63,"texto":"Placa de identificação do equipamento","como":"mes","area":"munck","para":false,"so_corretiva":false,"lugar":"medidores","ordem":3,"nome":"Placa do munck","dica":"Com marca, ano e número de série","defeitos":["Falta a placa","Apagada","Solta"],"desenho":"guia:placa","item":"guia:10.63"},
{"chave":"10.64","anexo":10,"n":64,"texto":"Resultados dos testes em conformidade com o gráfico de cargas","como":"laudo","area":"munck","para":true,"so_corretiva":true,"nome":"Resultados de acordo com o gráfico de cargas","controle":"laudo_munck","teste":true},
{"chave":"10.65","anexo":10,"n":65,"texto":"Equipamentos devidamente projetados e construídos (oferece garantia de resistência e segurança)","como":"laudo","area":"munck","para":true,"so_corretiva":true,"nome":"Projeto e construção do equipamento","controle":"laudo_munck","teste":true},
{"chave":"10.66","anexo":10,"n":66,"texto":"Revisões dentro do prazo","como":"data","area":"munck","para":false,"so_corretiva":false,"controle":"revisao_munck"},
{"chave":"10.67","anexo":10,"n":67,"texto":"Níveis (óleos, sistemas de funcionamento)","como":"dia","area":"munck","para":true,"so_corretiva":true,"lugar":"oleo","ordem":2,"nome":"Nível do óleo do munck","dica":"Entre o mínimo e o máximo","defeitos":["Óleo baixo","Óleo sujo ou com água","Não dá para ver o nível"],"desenho":"munck_oleo_mangueiras","item":"munck_oleo_mangueiras"},
{"chave":"10.68","anexo":10,"n":68,"texto":"Tempo de fabricação compatível com as regras descritas na ET-VCTE 0832","como":"data","area":"munck","para":false,"so_corretiva":false,"controle":"idade_munck"},
{"chave":"10.69","anexo":10,"n":69,"texto":"Sistema hidráulico sem vazamento e em perfeito funcionamento","como":"dia","area":"munck","para":true,"so_corretiva":true,"lugar":"oleo","ordem":15,"nome":"Munck sem vazamento","dica":"Olhe o munck todo e o chão embaixo","defeitos":["Pinga óleo no chão","Óleo escorrendo","Mancha de óleo"],"desenho":"munck_oleo_mangueiras","item":"munck_oleo_mangueiras"},
{"chave":"16.01","anexo":16,"n":1,"texto":"Pneus em perfeitas condições de uso, inclusive estepe","como":"dia","area":"caminhao","para":true,"so_corretiva":true,"lugar":"fora","ordem":1,"nome":"Pneus e estepe","dica":"Sem careca, corte ou bolha","defeitos":["Careca","Corte ou bolha","Furado","Arame aparecendo"],"desenho":"pneu_frente_motorista","qual":{"titulo":"Qual pneu?","opcoes":[{"rotulo":"Da frente, lado do motorista","item":"pneu_frente_motorista"},{"rotulo":"De trás, lado do motorista","item":"pneus_tras_motorista"},{"rotulo":"Da frente, lado do passageiro","item":"pneu_frente_passageiro"},{"rotulo":"De trás, lado do passageiro","item":"pneus_tras_passageiro"},{"rotulo":"Estepe","item":"estepe"}]}},
{"chave":"16.02","anexo":16,"n":2,"texto":"Sistema de amarração de cargas está em conformidade com a legislação vigente","como":"dia","area":"caminhao","para":true,"so_corretiva":true,"lugar":"fora","ordem":7,"nome":"Cintas que prendem a carga","dica":"3 conjuntos de cinta, com catraca e tensionador","defeitos":["Falta cinta","Cinta cortada","Catraca quebrada"],"desenho":"lado_motorista","item":"guia:16.02"},
{"chave":"16.03","anexo":16,"n":3,"texto":"Sistema de freios em condições normais de funcionamento","como":"dia","area":"caminhao","para":true,"so_corretiva":true,"lugar":"cabine","ordem":1,"nome":"Freio de pé e de mão","dica":"Pise. Tem de ficar firme. Puxe o de mão","defeitos":["Freio fraco","Pedal baixo ou duro","Freio de mão não segura"],"desenho":"freio","item":"freio"},
{"chave":"16.04","anexo":16,"n":4,"texto":"Rodas possuindo todos os parafusos e com os mesmos bem apertados","como":"dia","area":"caminhao","para":true,"so_corretiva":true,"lugar":"fora","ordem":3,"nome":"Parafusos das rodas","dica":"Todos no lugar e apertados","defeitos":["Falta parafuso","Parafuso solto","Roda trincada"],"desenho":"guia:roda","qual":{"titulo":"Qual roda?","opcoes":[{"rotulo":"Da frente, lado do motorista","item":"pneu_frente_motorista"},{"rotulo":"De trás, lado do motorista","item":"pneus_tras_motorista"},{"rotulo":"Da frente, lado do passageiro","item":"pneu_frente_passageiro"},{"rotulo":"De trás, lado do passageiro","item":"pneus_tras_passageiro"}]}},
{"chave":"16.05","anexo":16,"n":5,"texto":"Pneus visualmente calibrados","como":"dia","area":"caminhao","para":true,"so_corretiva":true,"lugar":"fora","ordem":2,"nome":"Pneus cheios","dica":"Nenhum murcho, nem o estepe","defeitos":["Murcho","Cheio demais"],"desenho":"pneus_tras_motorista","qual":{"titulo":"Qual pneu?","opcoes":[{"rotulo":"Da frente, lado do motorista","item":"pneu_frente_motorista"},{"rotulo":"De trás, lado do motorista","item":"pneus_tras_motorista"},{"rotulo":"Da frente, lado do passageiro","item":"pneu_frente_passageiro"},{"rotulo":"De trás, lado do passageiro","item":"pneus_tras_passageiro"},{"rotulo":"Estepe","item":"estepe"}]}},
{"chave":"16.06","anexo":16,"n":6,"texto":"Revisão veícular dentro do prazo","como":"data","area":"caminhao","para":false,"so_corretiva":false,"controle":"revisao_veiculo"},
{"chave":"16.07","anexo":16,"n":7,"texto":"Tempo de fabricação (veículo) compatível com as regras descritas na ET-VCTE 0832","como":"data","area":"caminhao","para":false,"so_corretiva":false,"controle":"idade_veiculo"},
{"chave":"16.08","anexo":16,"n":8,"texto":"Pára-brisa em perfeito estado, sem trincas que comprometam a visibilidade do motorista e sem risco potencial de causar acidentes","como":"dia","area":"caminhao","para":true,"so_corretiva":true,"lugar":"cabine","ordem":3,"nome":"Vidro da frente","dica":"Sem trinca que atrapalhe ver","defeitos":["Trincado","Quebrado","Riscado, atrapalha ver"],"desenho":"direcao_vidro_espelho","item":"direcao_vidro_espelho"},
{"chave":"16.09","anexo":16,"n":9,"texto":"Direção ajustada e sem folga","como":"dia","area":"caminhao","para":true,"so_corretiva":true,"lugar":"cabine","ordem":2,"nome":"Direção","dica":"Vire o volante. Sem folga e sem peso","defeitos":["Com folga","Está dura","Puxa para um lado"],"desenho":"direcao_vidro_espelho","item":"direcao_vidro_espelho"},
{"chave":"16.10","anexo":16,"n":10,"texto":"Bancos fixados e cintos de segurança em perfeitas condições de uso","como":"dia","area":"caminhao","para":true,"so_corretiva":true,"lugar":"cabine","ordem":7,"nome":"Cintos e bancos presos","dica":"Puxe o cinto e balance o banco","defeitos":["Banco solto","Cinto cortado","Falta cinto"],"desenho":"cintos","item":"cintos"},
{"chave":"16.11","anexo":16,"n":11,"texto":"Escadas veícular (giratória) possui no máximo 15 (quinze) anos contados da data de sua fabricação","como":"data","area":"escada","para":false,"so_corretiva":false,"controle":"idade_escada","quando":"escada"},
{"chave":"16.12","anexo":16,"n":12,"texto":"Escada veícular (giratória) possui laudo (em conformidade e constando aprovação) referentes aos ensaios/testes - periodicidade mínima, uma vez por ano","como":"data","area":"escada","para":true,"so_corretiva":true,"controle":"laudo_escada","quando":"escada"},
{"chave":"16.13","anexo":16,"n":13,"texto":"Placa de identificação da cabine auxiliar","como":"mes","area":"caminhao","para":false,"so_corretiva":false,"lugar":"turma","ordem":4,"nome":"Placa da cabine da turma","dica":"Com marca, ano e número de série","defeitos":["Falta a placa","Apagada","Solta"],"desenho":"guia:placa","item":"guia:16.13","quando":"cabine"},
{"chave":"16.14","anexo":16,"n":14,"texto":"Placa de identificação da escada veícular","como":"mes","area":"escada","para":false,"so_corretiva":false,"lugar":"escadas","ordem":2,"nome":"Placa da escada giratória","dica":"Com marca, ano e número de série","defeitos":["Falta a placa","Apagada","Solta"],"desenho":"guia:placa","item":"guia:16.14","quando":"escada"},
{"chave":"16.15","anexo":16,"n":15,"texto":"Escada veícular (giratória) em perfeitas condições de uso (ganchos, longarinas, degraus, etc), sistema de travamento (pinos, correntes, facão com 04 furos, etc)","como":"dia","area":"escada","para":true,"so_corretiva":true,"lugar":"escadas","ordem":1,"nome":"Escada giratória","dica":"Ganchos, degraus, pinos e correntes","defeitos":["Degrau quebrado","Falta trava ou pino","Gancho torto","Trinca"],"desenho":"escada_caminhao","item":"escada_caminhao","quando":"escada"},
{"chave":"16.16","anexo":16,"n":16,"texto":"Escadas manuais (extensíveis) possuem limitador de curso - trava antes do fim de curso da extensão","como":"dia","area":"escada_mao","para":true,"so_corretiva":true,"lugar":"escadas","ordem":4,"nome":"Trava da escada de mão","dica":"Estique a escada. Ela tem de travar antes do fim","defeitos":["Não trava","Falta a trava"],"desenho":"guia:escada_mao","item":"guia:16.16","nao_tem":true},
{"chave":"16.17","anexo":16,"n":17,"texto":"Escadas manuais (extensíveis) em perfeitas condições de uso (ganchos, longarinas, degraus, etc)","como":"dia","area":"escada_mao","para":true,"so_corretiva":true,"lugar":"escadas","ordem":3,"nome":"Escada de mão","dica":"Degraus, ganchos e lados inteiros","defeitos":["Degrau quebrado","Lado trincado","Falta gancho ou sapata","Corda gasta"],"desenho":"guia:escada_mao","item":"guia:16.17","nao_tem":true},
{"chave":"16.18","anexo":16,"n":18,"texto":"Cabine auxiliar possui o banco fixado (trava no assento), cinto de segurança em conformidade e número adequado (conforme capacidade que consta no documento veícular), saída de emergência e maçaneta (interna e externa) em perfeito estado de conservação","como":"mes","area":"caminhao","para":true,"so_corretiva":true,"lugar":"turma","ordem":1,"nome":"Bancos, cintos e saída da turma","dica":"Um cinto por pessoa. Porta e saída abrindo","defeitos":["Falta cinto ou não trava","Banco solto","Porta não abre por dentro","Saída de emergência presa"],"desenho":"guia:turma","item":"guia:16.18","quando":"cabine"},
{"chave":"16.19","anexo":16,"n":19,"texto":"Cabine auxiliar possui comunicação sonora com a cabine principal funcionando perfeitamente","como":"mes","area":"caminhao","para":false,"so_corretiva":false,"lugar":"turma","ordem":2,"nome":"Campainha da turma","dica":"Aperte. O motorista tem de ouvir","defeitos":["Não toca","Toca fraco","Botão quebrado"],"desenho":"guia:turma","item":"guia:16.19","quando":"cabine"},
{"chave":"16.20","anexo":16,"n":20,"texto":"Cabine auxiliar está regulamentada no documento do veículo constando a quantidade de ocupantes","como":"data","area":"caminhao","para":true,"so_corretiva":true,"controle":"cabine_documento","quando":"cabine"},
{"chave":"16.21","anexo":16,"n":21,"texto":"Cabine auxiliar possui conforto térmico adequado (sistema de ventilação natural e artificial)","como":"mes","area":"caminhao","para":false,"so_corretiva":false,"lugar":"turma","ordem":3,"nome":"Ar na cabine da turma","dica":"Janela abre e ventilador liga","defeitos":["Janela não abre","Ventilador não liga","Falta ventilador"],"desenho":"guia:turma","item":"guia:16.21","quando":"cabine"},
{"chave":"16.22","anexo":16,"n":22,"texto":"Documentação do veículo em dia","como":"data","area":"caminhao","para":true,"so_corretiva":true,"controle":"licenciamento"},
{"chave":"16.23","anexo":16,"n":23,"texto":"Limpador de pára-brisa em perfeito estado de funcionamento e o reservatório de água cheio","como":"dia","area":"caminhao","para":false,"so_corretiva":false,"lugar":"cabine","ordem":5,"nome":"Limpador e água do vidro","dica":"Ligue. Limpa bem e sai água","defeitos":["Não liga","Borracha ruim","Sem água"],"desenho":"limpador_buzina_re","item":"limpador_buzina_re"},
{"chave":"16.24","anexo":16,"n":24,"texto":"Retrovisores internos e externos bem fixados e em condições de uso","como":"dia","area":"caminhao","para":true,"so_corretiva":true,"lugar":"cabine","ordem":4,"nome":"Espelhos","dica":"De dentro e de fora, firmes e inteiros","defeitos":["Quebrado","Solto","Falta espelho"],"desenho":"direcao_vidro_espelho","item":"direcao_vidro_espelho"},
{"chave":"16.25","anexo":16,"n":25,"texto":"Bancos em bom estado de conservação e bem presos","como":"mes","area":"caminhao","para":false,"so_corretiva":false,"lugar":"cabine","ordem":9,"nome":"Estado dos bancos","dica":"Inteiros, sem rasgo grande","defeitos":["Rasgado","Quebrado","Não regula"],"desenho":"guia:banco","item":"guia:16.25"},
{"chave":"16.26","anexo":16,"n":26,"texto":"Cintos de segurança em perfeito estado de fixação e travamento","como":"dia","area":"caminhao","para":true,"so_corretiva":true,"lugar":"cabine","ordem":8,"nome":"Trava dos cintos","dica":"Puxe forte. Tem de travar","defeitos":["Não trava","Não solta","Fivela quebrada"],"desenho":"cintos","item":"cintos"},
{"chave":"16.27","anexo":16,"n":27,"texto":"Vidros e máquinas dos vidros estão em perfeito estado de trânsito e funcionamento","como":"mes","area":"caminhao","para":false,"so_corretiva":false,"lugar":"cabine","ordem":6,"nome":"Vidros das portas","dica":"Sobem e descem","defeitos":["Não sobe ou não desce","Trincado","Caiu dentro da porta"],"desenho":"guia:vidro","item":"guia:16.27"},
{"chave":"16.28","anexo":16,"n":28,"texto":"Placas do veículo estão bem visíveis e seladas - conforme a placa, há dispensa do selo","como":"mes","area":"caminhao","para":false,"so_corretiva":false,"lugar":"fora","ordem":8,"nome":"Placas do caminhão","dica":"Da frente e de trás, limpas e presas","defeitos":["Solta","Apagada ou amassada","Falta a placa","Sem o lacre"],"desenho":"guia:placa","item":"guia:16.28"},
{"chave":"16.29","anexo":16,"n":29,"texto":"Veículo operacional em perfeito estado de conservação - funilaria, pintura, limpeza, etc","como":"mes","area":"caminhao","para":false,"so_corretiva":false,"lugar":"fora","ordem":9,"nome":"Lataria, pintura e limpeza","dica":"Dê uma volta no caminhão","defeitos":["Amassado","Ferrugem","Pintura ruim","Muito sujo"],"desenho":"inicio:caminhao","item":"guia:16.29"},
{"chave":"16.30","anexo":16,"n":30,"texto":"Lanternas, faróis, setas, luz de placa, buzina, giroflex e buzina em perfeito funcionamento","como":"dia","area":"caminhao","para":false,"so_corretiva":false,"lugar":"fora","ordem":6,"nome":"Luzes, setas, buzina e giroflex","dica":"Ligue tudo e olhe por fora","defeitos":["Não acende ou não toca","Quebrado","Fraco ou falhando"],"desenho":"farois_lanternas","qual":{"titulo":"O que está ruim?","opcoes":[{"rotulo":"Seta ou luz de freio","item":"luz_freio_setas"},{"rotulo":"Farol, lanterna, luz de placa ou giroflex","item":"farois_lanternas"},{"rotulo":"Buzina","item":"limpador_buzina_re"}]}},
{"chave":"16.31","anexo":16,"n":31,"texto":"Nível correto do óleo (motor, freio...) e água do sistema de arrefecimento","como":"dia","area":"caminhao","para":false,"so_corretiva":false,"lugar":"fora","ordem":5,"nome":"Óleo do motor e água","dica":"Entre o mínimo e o máximo","defeitos":["Está baixo","Está sujo"],"desenho":"combustivel_oleo_agua","qual":{"titulo":"O que está ruim?","opcoes":[{"rotulo":"Óleo do motor","item":"combustivel_oleo_agua"},{"rotulo":"Água do radiador","item":"combustivel_oleo_agua"},{"rotulo":"Óleo de freio","item":"freio"}]}},
{"chave":"16.32","anexo":16,"n":32,"texto":"Validade de óleos e filtros em conformidade (etiqueta de manutenção/troca)","como":"data","area":"caminhao","para":false,"so_corretiva":false,"controle":"oleo_filtros"},
{"chave":"16.33","anexo":16,"n":33,"texto":"Motor, tanque de combustível, caixa de marcha, sistema de freios, reservatórios, radiador etc; sem vazamentos aparentes","como":"dia","area":"caminhao","para":true,"so_corretiva":true,"lugar":"fora","ordem":4,"nome":"Caminhão sem vazamento","dica":"Olhe o chão, o motor e o tanque","defeitos":["Vazando óleo","Vazando água","Vazando combustível"],"desenho":"vazamento_chao","item":"vazamento_chao"},
{"chave":"16.34","anexo":16,"n":34,"texto":"Os acessórios obrigatórios (macaco, chave de rodas e triângulo, extintores na validade) estão sendo portados no veiculo","como":"dia","area":"caminhao","para":false,"so_corretiva":false,"lugar":"fora","ordem":10,"nome":"Macaco, chave, triângulo e extintor","dica":"Tudo no caminhão e na validade","defeitos":["Falta o macaco ou a chave","Falta o triângulo","Falta o extintor","Extintor vencido"],"desenho":"extintor_triangulo_macaco","item":"extintor_triangulo_macaco"}
]$json$::jsonb)
on conflict (versao) do nothing;

-- ----------------------------------------------------------------------------
-- 4. Travas das tabelas novas, como na seção 5 da 0196
-- ----------------------------------------------------------------------------
do $$
declare
  r record;
begin
  for r in select * from (values
    ('cam_documento', array['caminhao_id:caminhao']),
    ('cam_documento_registro', array['documento_id:cam_documento']),
    ('cam_guia', array['caminhao_id:caminhao', 'tecnico_id:funcionario', 'feito_por_id:funcionario',
                       'aparelho_id:cam_aparelho']),
    ('cam_guia_item', array['guia_id:cam_guia', 'problema_id:cam_problema', 'documento_id:cam_documento'])
  ) as t(tabela, refs) loop
    execute format('drop trigger if exists referencias_da_empresa on public.%I', r.tabela);
    execute format(
      'create trigger referencias_da_empresa before insert or update on public.%I
         for each row execute function public.exigir_referencias_da_empresa(%s)',
      r.tabela, (select string_agg(quote_literal(x), ', ') from unnest(r.refs) x));
  end loop;

  for r in select unnest(array['cam_guia_modelo','cam_documento','cam_documento_registro','cam_guia','cam_guia_item'])
             as tabela loop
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

comment on table public.cam_guia_modelo is
  '0199: os itens dos Anexos 10 e 16, por versão da norma. Guia antigo continua com a versão em que foi feito.';
comment on table public.cam_documento is
  '0199: laudos, revisões, trocas de óleo e licenciamento de cada caminhão. Só se acrescenta: o errado é anulado.';
comment on table public.cam_guia is
  '0199: cada guia mensal que chegou do celular. Vale o primeiro terminado do caminhão no mês, pela ordem de chegada.';

-- ----------------------------------------------------------------------------
-- 5. A situação do problema: entram a decisão "troca" e as áreas "cesto" e "escada_mao"
-- ----------------------------------------------------------------------------
-- A da 0196, com duas coisas a mais:
--   * "troca" (a data em que o equipamento que passou da idade vai ser trocado) vale como "programada". Outra depois dela só
--     muda a data;
--   * o telefone não substitui documento: no problema do Sistema, a liberação vale até ele ver de novo, no dia seguinte.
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
           case when exists (select 1 from d where d.tipo in ('corretiva','programada','adiamento','troca')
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
      if p.origem = 'documento' and situacao = 'confirmar_telefone' then
        situacao := 'decidir';
        fechado_em := null;
        fechado_como := null;
        tel_id := null;
      end if;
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

    elsif ev.tipo in ('programada','adiamento','troca') then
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

create or replace function public._cam_area_nome(p_caminhao_id uuid, p_area text)
returns text language sql stable security definer set search_path = public as $$
  select case p_area
    when 'caminhao' then 'caminhão'
    when 'escada' then 'escada do caminhão'
    when 'cesto' then 'cesto'
    when 'escada_mao' then 'escada de mão'
    else (select case when f.tem_munck and f.tem_cesto then 'munck e cesto'
                      when f.tem_cesto then 'cesto' else 'munck' end
            from public.cam_ficha f where f.caminhao_id = p_caminhao_id) end;
$$;

-- ----------------------------------------------------------------------------
-- 6. Laudos e datas
-- ----------------------------------------------------------------------------
create or replace function public._cam_guias_ligados(p_empresa_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.cam_config c where c.empresa_id = p_empresa_id and c.ativo and c.guias);
$$;

create or replace function public._cam_documento_nome(p_tipo text)
returns text language sql immutable set search_path = public as $$
  select case p_tipo
    when 'laudo_munck' then 'Laudo do munck'
    when 'laudo_cesto' then 'Laudo do cesto'
    when 'laudo_escada' then 'Laudo da escada'
    when 'revisao_munck' then 'Revisão do munck'
    when 'revisao_veiculo' then 'Revisão do caminhão'
    when 'oleo_filtros' then 'Troca de óleo e filtros'
    when 'licenciamento' then 'Licenciamento' end;
$$;

-- Os testes que o laudo do munck tem de trazer.
create or replace function public._cam_testes()
returns table (chave text, nome text)
language sql stable security definer set search_path = public as $$
  select i.item ->> 'chave', i.item ->> 'nome'
    from (select x.itens from public.cam_guia_modelo x order by x.versao desc limit 1) m
   cross join lateral jsonb_array_elements(m.itens) with ordinality i(item, n)
   where (i.item ->> 'teste')::boolean
   order by i.n;
$$;

-- "45.000" e "1.250,5"
create or replace function public._cam_numero(p_numero numeric)
returns text language sql immutable set search_path = public as $$
  select rtrim(translate(to_char(p_numero, 'FM999,999,990.9'), ',.', '.,'), ',');
$$;

-- A situação de cada laudo, revisão, documento e idade do caminhão em p_dia (nulo: hoje). Daqui saem a tela do escritório,
-- os 20 itens do guia, os problemas do Sistema e os avisos: nenhum outro lugar refaz esta conta.
--   situacao: em_dia | vence | falta | vencido | reprovado | incompleto (sem um dos testes) | fora (a cabine)
--   ruim      = vale Não Conforme. para = está ruim e impede o uso
--   texto     = a frase inteira: "Laudo do munck vencido em 10/03/2026"
--   motivo    = a mesma sem o nome, para o problema, que já tem título: "Vencido em 10/03/2026"
--   prova     = o que o documento diz: "Laudo de 10/03/2026, vale até 10/03/2027"
create or replace function public._cam_controles(p_caminhao_id uuid, p_dia date default null)
returns table (n integer, chave text, nome text, area text, situacao text, ruim boolean, para boolean, vence date,
  texto text, motivo text, prova text, documento_id uuid, testes jsonb)
language sql stable security definer set search_path = public as $$
  with t as (
    select f.*, coalesce(p_dia, public._cam_hoje()) as hoje, coalesce(f.ano_fabricacao, c.ano) as ano,
           -- no guia que chegou atrasado vale a KM daquele dia, não a de hoje
           coalesce((select k.km from public.cam_checklist k
                      where p_dia < public._cam_hoje() and k.caminhao_id = c.id and k.km > 0 and k.dia <= p_dia
                      order by k.inicio desc limit 1), nullif(c.km_atual, 0)) as km
      from public.cam_ficha f join public.caminhao c on c.id = f.caminhao_id
     where f.caminhao_id = p_caminhao_id
  ), doc as (
    select distinct on (d.tipo) d.*
      from t join public.cam_documento d on d.caminhao_id = t.caminhao_id and d.dia <= t.hoje
     where not exists (select 1 from public.cam_documento_registro r where r.documento_id = d.id and r.tipo = 'anulado')
     order by d.tipo, d.dia desc, d.ordem desc
  ), papel as (
    select x.*, public._cam_documento_nome(x.chave) as nome, t.hoje, d.id, d.dia, d.validade, d.aprovado, d.testes,
           case x.unidade when ' km' then d.proximo_km when ' horas' then d.proximo_horimetro end as limite,
           case x.unidade
             when ' km' then coalesce(t.km, d.km)
             when ' horas' then case when t.horimetro_em between d.dia and t.hoje then t.horimetro
                                     else coalesce(d.horimetro, t.horimetro) end end as agora,
           case when x.chave = 'laudo_munck' then (select string_agg(s.nome, ', ' order by s.chave)
                                                     from public._cam_testes() s where not d.testes ? s.chave) end as sem
      from t cross join lateral (values
        (1, 'laudo_munck',     'munck',    t.tem_munck,  'Falta o laudo',   ' do munck',             'Vencido', null),
        (2, 'laudo_cesto',     'cesto',    t.tem_cesto,  'Falta o laudo',   ' do cesto',             'Vencido', null),
        (3, 'laudo_escada',    'escada',   t.tem_escada, 'Falta o laudo',   ' da escada',            'Vencido', null),
        (4, 'revisao_munck',   'munck',    t.tem_munck,  'Falta a revisão', ' do munck',             'Vencida', ' horas'),
        (5, 'revisao_veiculo', 'caminhao', true,         'Falta a revisão', ' do caminhão',          'Vencida', ' km'),
        (6, 'oleo_filtros',    'caminhao', true,         'Falta a troca',   ' de óleo e filtros',    'Vencida', ' km'),
        (7, 'licenciamento',   'caminhao', true,         'Falta a data',    ' do licenciamento',     'Vencido', null)
      ) x(n, chave, area, existe, falta, de_que, vencido, unidade)
      left join doc d on d.tipo = x.chave
     where x.existe
  ), idade as (
    select x.*, y.anos, t.hoje, x.ano + y.anos as ultimo
      from t cross join lateral (values
        (9,  'idade_veiculo', 'caminhao', true,         ' do caminhão', 'O caminhão', t.ano,        t.leve),
        (10, 'idade_munck',   'munck',    t.tem_munck,  ' do munck',    'O munck',    t.munck_ano,  false),
        (11, 'idade_cesto',   'cesto',    t.tem_cesto,  ' do cesto',    'O cesto',    t.cesto_ano,  false),
        (12, 'idade_escada',  'escada',   t.tem_escada, ' da escada',   'A escada',   t.escada_ano, false)
      ) x(n, chave, area, existe, de_que, quem, ano, leve)
     cross join lateral (select case when x.leve then 10 else 15 end as anos) y
     where x.existe
  ), lido as (
    select p.n, p.chave, p.nome, p.area, s.situacao, p.validade as vence, p.id as documento_id, p.testes,
           case when p.id is null then p.falta || p.de_que
                else p.nome || ': ' || lower(left(s.numero, 1)) || substr(s.numero, 2) end as falta,
           case when s.situacao = 'incompleto' then 'O ' || lower(p.nome) else p.nome end as quem,
           case s.situacao
             when 'falta' then case when p.id is null then p.falta else s.numero end
             when 'reprovado' then 'Reprovado em ' || to_char(p.dia, 'DD/MM/YYYY')
             when 'incompleto' then 'Não traz: ' || p.sem
             when 'vencido' then p.vencido || case when p.validade < p.hoje then ' em ' || to_char(p.validade, 'DD/MM/YYYY')
                                                   else ' com ' || public._cam_numero(p.limite) || p.unidade end
           end as motivo,
           case when p.chave = 'licenciamento' then 'Licenciamento' else split_part(p.nome, ' ', 1) || ' de '
             || to_char(p.dia, 'DD/MM/YYYY') || ',' end
             || ' vale até ' || concat_ws(' ou ', to_char(p.validade, 'DD/MM/YYYY'),
                                          public._cam_numero(p.limite) || p.unidade) as prova
      from papel p cross join lateral (select case p.unidade when ' km' then 'Falta a KM de hoje do caminhão'
                                                             else 'Faltam as horas de hoje do munck' end as numero, case
             -- vale até tantas horas, e ninguém disse quantas o munck tem: não dá para dizer que está em dia
             when p.id is null or (p.validade is null and p.agora is null) then 'falta'
             when p.aprovado is false then 'reprovado'
             when p.validade < p.hoje or p.agora > p.limite then 'vencido'
             when p.sem is not null then 'incompleto'
             when p.validade <= p.hoje + 30 or p.limite - p.agora <= case p.unidade when ' km' then 1000 else 20 end
               then 'vence'
             else 'em_dia' end as situacao) s
    union all
    select 8, 'cabine_documento', 'Cabine da turma', 'caminhao',
           case t.cabine_no_documento when true then 'em_dia' when false then 'fora' else 'falta' end, null, null, null,
           'Falta dizer se a cabine da turma está no documento do caminhão', 'A cabine da turma',
           case when t.cabine_no_documento is false then 'Não está no documento do caminhão'
                else 'Falta dizer se está no documento do caminhão' end,
           'Está no documento do caminhão' || coalesce(', com ' || t.cabine_lugares || ' lugares', '')
      from t where t.tem_cabine
    union all
    select i.n, i.chave, 'Idade' || i.de_que, i.area, s.situacao, make_date(i.ultimo, 12, 31), null, null,
           'Falta o ano' || i.de_que, i.quem,
           case when s.situacao = 'falta' then 'Falta o ano' else 'Passou de ' || i.anos || ' anos: é de ' || i.ano end,
           'Fabricação em ' || i.ano || ', vale até 31/12/' || i.ultimo
      from idade i cross join lateral (select case
             when i.ano is null then 'falta'
             when i.hoje > make_date(i.ultimo, 12, 31) then 'vencido'
             when extract(year from i.hoje) = i.ultimo then 'vence'
             else 'em_dia' end as situacao) s
  )
  select l.n, l.chave, l.nome, l.area, l.situacao, r.ruim,
         r.ruim and (l.chave like 'laudo%' or l.situacao = 'fora' or (l.chave = 'licenciamento' and l.situacao = 'vencido')),
         l.vence,
         case when not r.ruim then l.prova when l.situacao = 'falta' then l.falta
              else l.quem || ' ' || lower(left(l.motivo, 1)) || substr(l.motivo, 2) end,
         case when r.ruim then l.motivo end, l.prova, l.documento_id, l.testes
    from lido l cross join lateral (select l.situacao not in ('em_dia','vence') as ruim) r
   order by l.n;
$$;

-- O que o problema diz agora. O do Sistema muda de motivo sem fechar (faltava o laudo e entrou um reprovado): vale o último.
create or replace function public._cam_problema_texto(p public.cam_problema)
returns text language sql stable security definer set search_path = public as $$
  select coalesce((select r.texto from public.cam_problema_registro r
                    where p.origem = 'documento' and r.problema_id = p.id and r.tipo in ('de_novo','piorou')
                      and r.aparelho_id is null
                    order by r.ordem desc limit 1), p.texto);
$$;

-- O texto que veio de "Qual pneu?" diz de novo qual é o pneu, que já está no nome do problema: ao lado dele, basta uma vez.
create or replace function public._cam_sem_repetir(p_titulo text, p_texto text)
returns text language sql immutable set search_path = public as $$
  select case when strpos(p_texto, ': ') > 1
               and right(lower(p_titulo), strpos(p_texto, ': ') - 1) = lower(split_part(p_texto, ': ', 1))
              then substr(p_texto, strpos(p_texto, ': ') + 2) else p_texto end;
$$;

-- Compara o que estava parado antes com o que está agora e avisa. O do Sistema que fechou diz o que o documento novo traz.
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
           public._cam_juntar(array_agg(p.titulo || ': ' || left(public._cam_sem_repetir(p.titulo, public._cam_problema_texto(p)), 140)
             || '. Visto por ' || p.visto_por_nome || ', '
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
               when 'conserto' then case when p.origem = 'documento' then s.motivo || ', por '
                 else 'consertado, registrado por ' end || s.decidido_por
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

-- Compara os controles do caminhão com os problemas do Sistema que estão abertos nele: fecha o que ficou bom ou deixou de
-- existir, registra o que mudou e cria o que falta. Chamar de novo não faz nada. p_nome e p_email: quem mexeu.
-- Não avisa ninguém: quem chama compara o que estava parado antes e depois (_cam_avisar_mudancas).
create or replace function public._cam_controles_conferir(p_caminhao_id uuid, p_nome text, p_email text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_empresa uuid;
  v_fora boolean;  -- saiu do checklist, foi desativado ou apagado: nada mais é cobrado dele, e o que estava aberto fecha
  v_usa boolean;   -- o sem uso não ganha cobrança nova, mas a que ele tem continua
begin
  select f.empresa_id, x.fora, not x.fora and f.sem_uso_desde is null into v_empresa, v_fora, v_usa
    from public.cam_ficha f join public.caminhao c on c.id = f.caminhao_id
   cross join lateral (select not (f.no_checklist and coalesce(c.ativo, true) and c.deleted_at is null) as fora) x
   where f.caminhao_id = p_caminhao_id;
  if not public._cam_guias_ligados(v_empresa) then
    return;
  end if;

  with k as materialized (
    select c.*, 'doc:' || c.chave as item from public._cam_controles(p_caminhao_id) c
  ), aberto as materialized (
    select p.id, p.item_chave, public._cam_problema_texto(p) as texto, s.tel_id,
           (select public._cam_dia(t.quando) from public.cam_decisao t where t.id = s.tel_id) as liberado,
           p.para or exists (select 1 from public.cam_problema_registro r
                              where r.problema_id = p.id and r.tipo = 'piorou') as para
      from public._cam_abertos(v_empresa, p_caminhao_id) a join public.cam_problema p on p.id = a.id
     cross join lateral public._cam_situacao(p.id) s
     where p.origem = 'documento'
  ), fecha as (
    insert into public.cam_conserto (empresa_id, problema_id, feito, pecas, dia, quem_fez, pode_voltar, liberacao_id,
      por_papel, por_nome, por_email)
    select v_empresa, a.id, case when v_fora then 'Não se aplica mais: o caminhão saiu do checklist'
             else coalesce(k.prova, 'Não se aplica mais: o caminhão não tem mais este equipamento') end, 'Nenhuma',
           public._cam_hoje(), p_nome, true, a.tel_id, 'escritorio', p_nome, p_email
      from aberto a left join k on k.item = a.item_chave
     where k.ruim is not true or v_fora
  ), muda as (
    insert into public.cam_problema_registro (id, empresa_id, problema_id, tipo, texto, da_para_usar, feito_por_nome,
      quando, dia)
    select gen_random_uuid(), v_empresa, a.id, case when k.para and not a.para then 'piorou' else 'de_novo' end, k.motivo,
           case when k.para then false end, 'Sistema', now(), public._cam_hoje()
      from aberto a join k on k.item = a.item_chave
     where v_usa and k.ruim and (k.motivo <> a.texto or a.liberado < public._cam_hoje())
  )
  insert into public.cam_problema (id, empresa_id, caminhao_id, origem, item_chave, titulo, texto, area, para, so_corretiva,
    so_troca, visto_por_nome, visto_em, dia)
  select gen_random_uuid(), v_empresa, p_caminhao_id, 'documento', k.item, k.nome, k.motivo, k.area, k.para, k.para,
         k.chave like 'idade%', 'Sistema', now(), public._cam_hoje()
    from k
   where v_usa and k.ruim and not exists (select 1 from aberto a where a.item_chave = k.item)
   order by k.n;
end;
$$;

-- ----------------------------------------------------------------------------
-- 7. O que chega do celular (só servidor)
-- ----------------------------------------------------------------------------
-- O item do checklist do dia ou, com "guia:10.05", o item 10.05 do guia. Versão desconhecida ou item que saiu: procura na
-- mais nova. A versão que vem no problema é a do checklist: no guia vale sempre a mais nova que tenha o item.
create or replace function public._cam_item(p_versao integer, p_chave text)
returns jsonb language sql stable security definer set search_path = public as $$
  select x.item from (
    select m.versao, i.item from public.cam_checklist_modelo m
     cross join lateral jsonb_array_elements(m.itens) as i(item)
     where i.item ->> 'chave' = p_chave
    union all
    (select null, i.item || jsonb_build_object('aviso', i.item ->> 'nome') from public.cam_guia_modelo m
      cross join lateral jsonb_array_elements(m.itens) as i(item)
      where 'guia:' || (i.item ->> 'chave') = p_chave and i.item ? 'lugar'
      order by m.versao desc limit 1)
  ) x order by (x.versao = p_versao) desc, x.versao desc limit 1;
$$;

-- Chegou depois de resolvido? A última hora em que outro dia já teve este item bom, no checklist ou no guia, ou em que o
-- mesmo defeito foi resolvido, depois de p_quando; nula = não. "Outra coisa" não tem com o que comparar. p_fora: um problema a
-- não olhar.
create or replace function public._cam_bom_depois(
  p_caminhao_id uuid, p_chave text, p_quando timestamptz, p_fora uuid default null)
returns timestamptz language sql stable security definer set search_path = public as $$
  select case when p_chave <> 'dano' then greatest(
    (select max(coalesce(c.fim, c.inicio)) from public.cam_checklist c
       join public.cam_checklist_item i on i.checklist_id = c.id
      where c.caminhao_id = p_caminhao_id and c.dia > public._cam_dia(p_quando) and i.chave = p_chave and i.resposta = 'ok'),
    (select max(i.em) from public.cam_guia g join public.cam_guia_item i on i.guia_id = g.id
      where g.caminhao_id = p_caminhao_id and 'guia:' || i.chave = p_chave and i.resposta = 'conforme'
        and public._cam_dia(i.em) > public._cam_dia(p_quando)),
    (select max(s.fechado_em) from public.cam_problema x cross join lateral public._cam_situacao(x.id) s
      where x.caminhao_id = p_caminhao_id and x.item_chave = p_chave and x.id is distinct from p_fora
        and s.situacao = 'fechado' and s.fechado_como <> 'mesmo' and s.fechado_em > p_quando)) end;
$$;

-- Cria o problema. p_dados vem do registro "problema" ou do item do checklist ou do guia.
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
    dia, km, bom_em, guia_item)
  values (p_id, p_envio.empresa_id, p_caminhao_id, p_origem, v_chave, v_item ->> 'aviso',
    coalesce(public._cam_texto(p_dados ->> 'texto'),
      case when p_dados -> 'arquivos' @> '[{"ponto":"audio"}]'::jsonb then 'Falou no áudio' else 'Sem descrição' end),
    v_item ->> 'area', (v_item ->> 'para')::boolean or v_da is false, (v_item ->> 'so_corretiva')::boolean,
    v_da, v_noite, v_por.id, v_por.nome, v_por.celular_de, p_envio.aparelho_id, p_quando, v_dia,
    nullif(p_dados ->> 'km', '')::numeric, public._cam_bom_depois(p_caminhao_id, v_chave, p_quando),
    case when p_origem = 'guia' then substring(p_dados ->> 'guia_item' from '^\d\d\.\d\d$') end);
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
  if v_origem not in ('checklist','avulso','foto_dano','guia') then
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

-- Quem inspeciona o caminhão e o munck: quem dirige e o encarregado dele, e o técnico de segurança, o engenheiro e o
-- supervisor em qualquer um. Quem só opera o munck faz tudo, menos a parte do motorista (p_opera = false).
create or replace function public._cam_inspeciona(p_caminhao_id uuid, p_funcionario_id uuid, p_opera boolean)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.caminhao c join public.cam_pessoa x on x.empresa_id = c.empresa_id
                  where c.id = p_caminhao_id and x.funcionario_id = p_funcionario_id and public._cam_vale(x)
                    and (x.papel in ('tecnico','engenheiro','supervisor')
                         or (x.caminhao_id = c.id
                             and (x.papel in ('dirige','encarregado') or (p_opera and x.papel = 'opera')))));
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
    not public._cam_inspeciona(v_caminhao, v_por.id, v_parte = 'operador'),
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
    not exists (select 1 from public.cam_pessoa x where x.empresa_id = p_envio.empresa_id and public._cam_vale(x)
                   and x.funcionario_id = v_por.id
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

-- O guia que vale: o primeiro terminado do caminhão no mês, pela ordem de chegada. Os outros ficam guardados.
create or replace function public._cam_guia_vale(p_caminhao_id uuid, p_mes date)
returns uuid language sql stable security definer set search_path = public as $$
  select g.id from public.cam_guia g
   where g.caminhao_id = p_caminhao_id and g.mes = p_mes and g.terminado
   order by g.ordem limit 1;
$$;

-- O guia do mês: as respostas da pessoa, como vieram, e as do sistema, calculadas no dia em que ele acabou. O que ninguém
-- respondeu também ganha linha. Com os guias desligados ele é guardado do mesmo jeito, sem problema do Sistema.
create or replace function public._cam_receber_guia(p_envio public.cam_envio)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  d jsonb := p_envio.dados;
  e public.cam_envio%rowtype := p_envio;
  v_caminhao uuid := public._cam_caminhao_do_envio(p_envio);
  v_inicio timestamptz := public._cam_corrigir(d ->> 'inicio', p_envio.diferenca_relogio_s);
  v_fim timestamptz := case when d ->> 'fim' is not null
                            then public._cam_corrigir(d ->> 'fim', p_envio.diferenca_relogio_s) end;
  v_itens jsonb := case when jsonb_typeof(d -> 'itens') = 'array' then d -> 'itens' else '[]'::jsonb end;
  v_acabou timestamptz;   -- sem fim, a hora da última resposta
  v_segundos integer;
  v_por record;
  v_tecnico record;
  m public.cam_guia_modelo%rowtype;
  f public.cam_ficha%rowtype;
  g public.cam_guia%rowtype;
  i jsonb;
  v_item jsonb;
  v_resp text;
  v_em timestamptz;
  v_prob uuid;
begin
  select * into m from public.cam_guia_modelo x
   order by (x.versao = nullif(d ->> 'modelo_versao', '')::integer) desc nulls last, x.versao desc limit 1;
  select * into f from public.cam_ficha x where x.caminhao_id = v_caminhao;
  select * into v_por from public._cam_feito_por(p_envio);
  -- quem acompanhou; se quem fez já é um dos técnicos, é ele
  select x.id, x.nome_completo as nome into v_tecnico from public.funcionario x
   where x.empresa_id = p_envio.empresa_id
     and x.id = coalesce(public._cam_uuid(d ->> 'tecnico_id'),
                         (select q.funcionario_id from public.cam_pessoa q
                           where q.empresa_id = p_envio.empresa_id and q.papel = 'tecnico' and q.funcionario_id = v_por.id
                             and public._cam_vale(q)));
  select coalesce(v_fim, max(q.em), v_inicio),
         coalesce(sum(least(extract(epoch from q.em - q.antes), 300)) filter (where q.antes is not null), 0)
    into v_acabou, v_segundos
    from (select x.em, lag(x.em) over (order by x.em) as antes
            from (select public._cam_corrigir(y.v ->> 'em', p_envio.diferenca_relogio_s) as em
                    from jsonb_array_elements(v_itens) y(v) where y.v ->> 'em' is not null) x) q;

  insert into public.cam_guia (id, empresa_id, caminhao_id, mes, modelo_versao, anexos, terminado, cabecalho, inicio, fim,
    segundos, tecnico_id, tecnico_nome, feito_por_id, feito_por_nome, cpf_confere, celular_de_nome, aparelho_id,
    fora_da_lista, sem_internet, diferenca_relogio_s)
  select p_envio.id, p_envio.empresa_id, v_caminhao, date_trunc('month', public._cam_dia(v_inicio)), m.versao,
    -- a resposta da pessoa vale mesmo que tenham tirado o munck da ficha depois
    case when f.tem_munck or exists (select 1 from jsonb_array_elements(v_itens) y(v) where y.v ->> 'chave' like '10.%')
         then '{10,16}'::integer[] else '{16}' end,
    coalesce((d ->> 'terminado')::boolean, false),
    jsonb_build_object(
      'empresa', jsonb_build_object('nome', q.nome, 'razao_social', coalesce(q.razao_social, q.nome), 'cnpj', q.cnpj,
        'endereco', q.endereco, 'numero', q.numero, 'complemento', q.complemento, 'bairro', q.bairro, 'cidade', q.cidade,
        'estado', q.estado, 'cep', q.cep),
      'caminhao', jsonb_build_object('placa', c.placa, 'ano', coalesce(f.ano_fabricacao, c.ano), 'marca', c.marca,
        'modelo', c.modelo, 'locado', f.locado),
      'munck', case when f.tem_munck then jsonb_build_object('fabricante', f.munck_fabricante, 'ano', f.munck_ano,
        'serie', f.munck_serie, 'capacidade', f.munck_capacidade) end,
      'cesto', case when f.tem_cesto then jsonb_build_object('fabricante', f.cesto_fabricante, 'ano', f.cesto_ano,
        'serie', f.cesto_serie) end,
      'escada', case when f.tem_escada then jsonb_build_object('fabricante', f.escada_fabricante, 'ano', f.escada_ano,
        'serie', f.escada_serie) end,
      'cabine', case when f.tem_cabine then jsonb_build_object('fabricante', f.cabine_fabricante, 'ano', f.cabine_ano,
        'serie', f.cabine_serie, 'lugares', f.cabine_lugares) end),
    v_inicio, v_fim, v_segundos, v_tecnico.id, v_tecnico.nome, v_por.id, v_por.nome, v_por.confere, v_por.celular_de,
    p_envio.aparelho_id,
    not public._cam_inspeciona(v_caminhao, v_por.id, true),
    -- o celular preso num Wi-Fi sem internet diz que tem sinal: a demora para chegar conta a verdade
    coalesce((d ->> 'sem_internet')::boolean, false) or coalesce(now() - v_fim > interval '10 minutes', false),
    p_envio.diferenca_relogio_s
    from public.caminhao c join public.empresa q on q.id = c.empresa_id
   where c.id = v_caminhao
  returning * into g;

  for i in select value from jsonb_array_elements(v_itens) limit 200 loop
    select x.item into v_item from jsonb_array_elements(m.itens) x(item)
     where x.item ->> 'chave' = i ->> 'chave' and x.item ? 'lugar';
    if not found then
      raise exception 'item desconhecido: %', left(coalesce(i ->> 'chave', ''), 60);
    end if;
    v_resp := i ->> 'resposta';
    if v_resp is null or v_resp not in ('conforme','nao_conforme','nao_se_aplica') then
      raise exception 'resposta desconhecida: %', left(coalesce(v_resp, ''), 40);
    end if;
    if v_resp = 'nao_se_aplica' and not (v_item ? 'nao_tem' or v_item ? 'quando') then
      raise exception 'o item % não aceita NÃO TEM', i ->> 'chave';
    end if;
    v_em := case when i ->> 'em' is not null then public._cam_corrigir(i ->> 'em', p_envio.diferenca_relogio_s) end;
    v_prob := null;
    if v_resp = 'nao_conforme' then
      v_prob := public._cam_uuid(i ->> 'problema_id');
      if exists (select 1 from public.cam_problema x where x.id = v_prob and x.empresa_id = p_envio.empresa_id) then
        -- "é o mesmo" de um que já tinha sido fechado virou outro problema: é desse que o item fala
        e.dados := i;
        v_prob := (public._cam_problema_do_envio(e, v_acabou)).id;
      else
        -- o defeito viaja em registro próprio, antes; se não chegou, nasce daqui para não se perder
        v_prob := public._cam_problema_criar(p_envio, coalesce(v_prob, gen_random_uuid()), v_caminhao, 'guia',
          i || jsonb_build_object('item', coalesce(i ->> 'item', v_item ->> 'item', 'guia:' || (i ->> 'chave')),
                                  'guia_item', i ->> 'chave', 'modelo_versao', null), coalesce(v_em, v_acabou));
      end if;
    end if;
    insert into public.cam_guia_item (guia_id, chave, empresa_id, resposta, origem, texto, problema_id, em)
    values (g.id, i ->> 'chave', g.empresa_id, v_resp, 'pessoa', public._cam_texto(i ->> 'texto'), v_prob, v_em)
    on conflict (guia_id, chave) do nothing;
  end loop;

  -- os problemas do Sistema que faltarem nascem antes, para os itens apontarem para eles
  perform public._cam_controles_conferir(v_caminhao, 'Sistema', 'servidor');
  insert into public.cam_guia_item (guia_id, chave, empresa_id, resposta, origem, texto, problema_id, documento_id)
  with ctl as materialized (
    select * from public._cam_controles(v_caminhao, public._cam_dia(v_acabou))
  )
  select g.id, x.item ->> 'chave', g.empresa_id,
         case when not s.tem then 'nao_se_aplica' when s.da_pessoa then 'sem_resposta' when s.bom then 'conforme'
              else 'nao_conforme' end,
         case when not s.tem then 'ficha' when s.da_pessoa then 'pessoa' else x.item ->> 'como' end,
         case when not s.tem or s.da_pessoa then null when s.bom then c.prova
              when c.situacao = 'incompleto' then split_part(c.prova, ',', 1) || ' não traz este teste' else c.texto end,
         case when s.tem and not s.da_pessoa and not s.bom then (
           select p.id from public.cam_problema p cross join lateral public._cam_situacao(p.id) y
            where p.caminhao_id = v_caminhao and p.origem = 'documento' and p.item_chave = 'doc:' || c.chave
              and (y.situacao <> 'fechado' or y.fechado_em > v_acabou)
            order by p.ordem desc limit 1) end,
         case when s.tem and not s.da_pessoa then c.documento_id end
    from jsonb_array_elements(m.itens) x(item)
    left join lateral (
      select k.* from ctl k
       where k.chave = x.item ->> 'controle'
          -- o item 10.68 fala do munck e do cesto: vale o que estiver pior
          or (x.item ->> 'controle' = 'idade_munck' and k.chave = 'idade_cesto')
       order by array_position(array['vencido','falta','vence','em_dia'], k.situacao) limit 1) c on true
   cross join lateral (
     select x.item ? 'lugar' as da_pessoa,
            case when not x.item ? 'lugar' then c.chave is not null
                 when x.item ->> 'quando' = 'cabine' then coalesce(f.tem_cabine, false)
                 when x.item ->> 'quando' = 'escada' then coalesce(f.tem_escada, false)
                 when x.item ->> 'quando' = 'controle_remoto' then f.controle_remoto is not false
                 else true end as tem,
            case when c.situacao = 'incompleto' then not x.item ? 'teste' or c.testes ? (x.item ->> 'chave')
                 else not c.ruim end as bom) s
   where (x.item ->> 'anexo')::integer = any (g.anexos)
  on conflict (guia_id, chave) do nothing;

  perform public._cam_arquivos_receber(p_envio, 'guia', g.id, v_caminhao);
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
    else raise exception 'tipo de registro desconhecido: %', left(p_envio.tipo, 40);
  end case;
end;
$$;

-- ----------------------------------------------------------------------------
-- 8. O que o celular baixa (só servidor)
-- ----------------------------------------------------------------------------
-- O problema para as telas: o celular mostra "Conserto marcado" e "É o mesmo?"; o escritório acrescenta fotos e
-- histórico.
create or replace function public._cam_problema_json(p_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', p.id, 'caminhao_id', p.caminhao_id, 'caminhao', public._cam_apelido(p.caminhao_id),
    'origem', p.origem, 'item', p.item_chave, 'titulo', p.titulo, 'texto', public._cam_problema_texto(p), 'area', p.area,
    'area_nome', public._cam_area_nome(p.caminhao_id, p.area), 'para', p.para, 'so_corretiva', p.so_corretiva,
    'da_para_usar', p.da_para_usar, 'noite_ou_chuva', p.noite_ou_chuva, 'atrasado', p.bom_em is not null,
    'visto_por', p.visto_por_nome, 'celular_de', p.celular_de_nome, 'visto_em', p.visto_em, 'dia', p.dia,
    'chegou_em', p.chegou_em, 'km', p.km, 'repetido_de', p.repetido_de, 'so_troca', p.so_troca,
    'guia_item', p.guia_item)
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

-- O caminhão para o celular: o que ele tem, quem é a equipe, o que está aberto e o que já foi feito hoje e no mês.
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

-- ----------------------------------------------------------------------------
-- 9. O escritório: decidir e registrar (só o gestor ou o substituto)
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
  if p.origem = 'documento' and (p_tipo in ('nao_defeito','mesmo')
                                 or (p_tipo = 'programada' and (p.so_corretiva or s.exige_motivo))) then
    raise exception 'Este aviso fecha sozinho quando o documento ou a data nova entra em Guias.';
  end if;
  if p.so_troca and p_tipo not in ('troca','negou_telefone') then
    raise exception 'A idade não se conserta: marque a data da troca.';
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
  elsif p_tipo = 'troca' then
    if not p.so_troca then
      raise exception 'A troca é só para o equipamento que passou da idade.';
    end if;
    if v_data is null or v_data <= v_hoje or v_data > v_hoje + 3650 then
      raise exception 'Escolha a data da troca, de amanhã em diante.';
    end if;
  elsif p_tipo = 'nao_defeito' then
    if v_motivo is null then
      raise exception 'Escreva por que não é defeito.';
    end if;
    v_data := null;
  elsif p_tipo = 'mesmo' then
    if v_mesmo is null or v_mesmo = p.id or not exists (
         select 1 from public._cam_abertos(p.empresa_id, p.caminhao_id) a
          where a.id = v_mesmo and a.area = p.area and a.situacao <> 'confirmar_telefone'
            and a.item_chave not like 'doc:%') then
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
  if p.origem = 'documento' then
    raise exception 'Este aviso fecha sozinho quando o documento ou a data nova entra em Guias.';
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

-- ----------------------------------------------------------------------------
-- 10. O escritório: telas e cadastro
-- ----------------------------------------------------------------------------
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

-- A ficha diz que equipamento o caminhão tem e se ele está em uso: os problemas do Sistema acompanham.
create or replace function public.cam_salvar_ficha(p_caminhao_id uuid, p_dados jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_empresa uuid;
  v_quem record;
  v_antes uuid[];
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
  perform public._cam_trava(v_empresa);
  v_antes := public._cam_parados(v_empresa);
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
  perform public._cam_controles_conferir(p_caminhao_id, v_quem.nome, v_quem.email);
  perform public._cam_avisar_mudancas(v_empresa, v_antes);
end;
$$;

-- Quem inspeciona em qualquer caminhão da empresa: técnico de segurança, supervisor, engenheiro e almoxarife.
create or replace function public._cam_equipe(p_empresa_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'nome', f.nome_completo, 'papel', x.papel)
                    order by f.nome_completo), '[]'::jsonb)
    from public.cam_pessoa x join public.funcionario f on f.id = x.funcionario_id
   where x.empresa_id = p_empresa_id and public._cam_vale(x)
     and x.papel in ('tecnico','supervisor','engenheiro','almoxarife');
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
    'equipe', public._cam_equipe(p_empresa_id),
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

-- p_pessoas: a lista inteira, [{ funcionario_id, papel }]. Quem saiu dela fica com ativo = false.
create or replace function public.cam_equipe_salvar(p_empresa_id uuid, p_pessoas jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_quem record;
  i jsonb;
  f public.funcionario%rowtype;
  v_ids uuid[] := '{}';
begin
  perform public._cam_exigir(p_empresa_id, 'editar');
  if jsonb_typeof(p_pessoas) is distinct from 'array' then
    raise exception 'Lista de pessoas inválida.';
  end if;
  select * into v_quem from public._cam_quem(p_empresa_id);
  perform public._cam_trava(p_empresa_id);

  -- quem saiu ou mudou de função sai antes: uma pessoa tem uma função só
  update public.cam_pessoa x set ativo = false, marcado_por = v_quem.email
   where x.empresa_id = p_empresa_id and x.ativo and x.papel in ('tecnico','supervisor','engenheiro','almoxarife')
     and not exists (select 1 from jsonb_array_elements(p_pessoas) p(v)
                      where public._cam_uuid(p.v ->> 'funcionario_id') = x.funcionario_id and p.v ->> 'papel' = x.papel);
  for i in select value from jsonb_array_elements(p_pessoas) loop
    if coalesce(i ->> 'papel', '') not in ('tecnico','supervisor','engenheiro','almoxarife') then
      raise exception 'Escolha a função da pessoa: técnico de segurança, supervisor, engenheiro ou almoxarife.';
    end if;
    select * into f from public.funcionario x where x.id = public._cam_uuid(i ->> 'funcionario_id')
       and x.empresa_id = p_empresa_id and coalesce(x.ativo, true) and x.deleted_at is null;
    if not found then
      raise exception 'Uma das pessoas não está mais no cadastro de funcionários. Atualize a tela.';
    end if;
    if f.id = any (v_ids) then
      raise exception '% está duas vezes na lista. Cada pessoa tem uma função só.', f.nome_completo;
    end if;
    v_ids := v_ids || f.id;
    insert into public.cam_pessoa (empresa_id, papel, funcionario_id, nome, marcado_por)
    select p_empresa_id, i ->> 'papel', f.id, f.nome_completo, v_quem.email
     where not exists (select 1 from public.cam_pessoa x where x.empresa_id = p_empresa_id and x.ativo
                          and x.funcionario_id = f.id and x.papel = i ->> 'papel');
  end loop;
  return jsonb_build_object('ok', true);
end;
$$;

-- Os dados do equipamento. Só muda os campos que vierem; vazio apaga.
create or replace function public.cam_equipamento_salvar(p_caminhao_id uuid, p_dados jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_empresa uuid;
  v_quem record;
  v_antes uuid[];
  v_ano integer := extract(year from public._cam_hoje());
  v_sobra text;
  v_dados jsonb;
  f public.cam_ficha%rowtype;
  r record;
begin
  select c.empresa_id into v_empresa from public.caminhao c where c.id = p_caminhao_id and c.deleted_at is null;
  perform public._cam_exigir(v_empresa, 'editar');
  select string_agg(k, ', ') into v_sobra from jsonb_object_keys(p_dados) k
   where k not in ('ano_fabricacao','leve','horimetro','controle_remoto','munck_fabricante','munck_ano','munck_serie',
     'munck_capacidade','cesto_fabricante','cesto_ano','cesto_serie','escada_fabricante','escada_ano','escada_serie',
     'cabine_fabricante','cabine_ano','cabine_serie','cabine_no_documento','cabine_lugares');
  if v_sobra is not null then
    raise exception 'Campo desconhecido: %', left(v_sobra, 100);
  end if;
  select coalesce(jsonb_object_agg(d.key, public._cam_texto(d.value, 80)), '{}'::jsonb) into v_dados
    from jsonb_each_text(p_dados) d;

  for r in select x.de, v_dados ->> x.chave as valor from (values
             ('ano_fabricacao', 'do caminhão'), ('munck_ano', 'do munck'), ('cesto_ano', 'do cesto'),
             ('escada_ano', 'da escada'), ('cabine_ano', 'da cabine da turma')) x(chave, de) loop
    if (case when r.valor ~ '^\d{4}$' then r.valor::integer not between 1950 and v_ano else r.valor is not null end) then
      raise exception 'Confira o ano %: de 1950 até %.', r.de, v_ano;
    end if;
  end loop;
  for r in select x.*, v_dados ->> x.chave as valor from (values
             ('horimetro', '^\d+(\.\d+)?$', 0, 999999, 'Confira as horas do relógio do munck.'),
             ('munck_capacidade', '^\d+(\.\d+)?$', 0.01, 200, 'Confira a capacidade do munck, em toneladas.'),
             ('cabine_lugares', '^\d+$', 1, 50, 'Confira quantas pessoas cabem na cabine da turma.')
           ) x(chave, forma, de, ate, frase) loop
    if (case when r.valor ~ r.forma then r.valor::numeric not between r.de and r.ate else r.valor is not null end) then
      raise exception '%', r.frase;
    end if;
  end loop;

  select * into v_quem from public._cam_quem(v_empresa);
  perform public._cam_trava(v_empresa);
  v_antes := public._cam_parados(v_empresa);
  select * into f from public.cam_ficha x where x.caminhao_id = p_caminhao_id;
  if not found then
    raise exception 'Faça primeiro a ficha deste caminhão, no Cadastro.';
  end if;
  f := jsonb_populate_record(f, v_dados);
  update public.cam_ficha x set
    ano_fabricacao = f.ano_fabricacao, leve = coalesce(f.leve, false), horimetro = f.horimetro,
    horimetro_em = case when not v_dados ? 'horimetro' then x.horimetro_em
                        when f.horimetro is not null then public._cam_hoje() end,
    controle_remoto = f.controle_remoto, munck_fabricante = f.munck_fabricante, munck_ano = f.munck_ano,
    munck_serie = f.munck_serie, munck_capacidade = f.munck_capacidade, cesto_fabricante = f.cesto_fabricante,
    cesto_ano = f.cesto_ano, cesto_serie = f.cesto_serie, escada_fabricante = f.escada_fabricante, escada_ano = f.escada_ano,
    escada_serie = f.escada_serie, cabine_fabricante = f.cabine_fabricante, cabine_ano = f.cabine_ano,
    cabine_serie = f.cabine_serie, cabine_no_documento = f.cabine_no_documento, cabine_lugares = f.cabine_lugares,
    alterado_por = v_quem.email
   where x.caminhao_id = p_caminhao_id;

  perform public._cam_controles_conferir(p_caminhao_id, v_quem.nome, v_quem.email);
  perform public._cam_avisar_mudancas(v_empresa, v_antes);
  return jsonb_build_object('ok', true);
end;
$$;

-- Lança um laudo, uma revisão, uma troca de óleo ou o licenciamento. A tela confere o mesmo antes (guias.js).
create or replace function public.cam_documento_lancar(p_caminhao_id uuid, p_tipo text, p_dados jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_empresa uuid;
  v_quem record;
  v_antes uuid[];
  v_hoje date := public._cam_hoje();
  v_laudo boolean := p_tipo like 'laudo%';
  v_unidade text := case when p_tipo = 'revisao_munck' then 'horas'
                         when p_tipo in ('revisao_veiculo','oleo_filtros') then 'km' end;
  d public.cam_documento%rowtype;
begin
  select c.empresa_id into v_empresa from public.caminhao c where c.id = p_caminhao_id and c.deleted_at is null;
  perform public._cam_exigir(v_empresa, 'editar');
  if public._cam_documento_nome(p_tipo) is null then
    raise exception 'Documento desconhecido.';
  end if;
  if not exists (select 1 from public._cam_controles(p_caminhao_id) k where k.chave = p_tipo) then
    raise exception '%', case when exists (select 1 from public.cam_ficha f where f.caminhao_id = p_caminhao_id)
      then 'Pela ficha, este caminhão não tem '
             || case p_tipo when 'laudo_cesto' then 'cesto' when 'laudo_escada' then 'escada' else 'munck' end
             || '. Marque primeiro na ficha, no Cadastro.'
      else 'Faça primeiro a ficha deste caminhão, no Cadastro.' end;
  end if;

  d.dia := nullif(p_dados ->> 'dia', '')::date;
  d.validade := nullif(p_dados ->> 'validade', '')::date;
  d.arquivo_ref := nullif(p_dados ->> 'arquivo_ref', '');
  d.testes := '[]'::jsonb;
  if d.arquivo_ref is null and (v_laudo or p_tipo = 'oleo_filtros') then
    raise exception '%', case when v_laudo then 'Escolha o arquivo do laudo.' else 'Ponha a foto da etiqueta da troca.' end;
  end if;
  if d.arquivo_ref not like 'laudos/' || v_empresa::text || '/%' then
    raise exception 'O arquivo não foi enviado para o lugar certo. Escolha de novo.';
  end if;
  if p_tipo = 'licenciamento' then
    d.dia := coalesce(d.dia, v_hoje);
    if d.validade is null then
      raise exception 'Escreva até quando ele vale.';
    end if;
  end if;
  -- ano digitado com dois números chega como 0026
  if d.dia is null or d.dia not between '1950-01-01' and v_hoje then
    raise exception 'Escreva o dia %, até hoje.', case when v_laudo then 'do laudo' else 'em que foi feito' end;
  end if;

  if v_laudo then
    d.validade := coalesce(d.validade, (d.dia + interval '1 year')::date);
    if d.validade not between d.dia and (d.dia + interval '1 year')::date then
      raise exception 'O laudo vale no máximo um ano: até %.', to_char(d.dia + interval '1 year', 'DD/MM/YYYY');
    end if;
    d.responsavel := public._cam_texto(p_dados ->> 'responsavel', 120);
    d.registro := public._cam_texto(p_dados ->> 'registro', 60);
    d.aprovado := (p_dados ->> 'aprovado')::boolean;
    if d.responsavel is null then
      raise exception 'Escreva o nome do engenheiro.';
    elsif d.registro is null then
      raise exception 'Escreva o registro do engenheiro.';
    elsif d.aprovado is null then
      raise exception 'Diga se foi aprovado ou reprovado.';
    end if;
    if p_tipo = 'laudo_munck' and jsonb_typeof(p_dados -> 'testes') = 'array' then
      if exists (select 1 from jsonb_array_elements_text(p_dados -> 'testes') x(chave)
                  where x.chave not in (select t.chave from public._cam_testes() t)) then
        raise exception 'Teste desconhecido. Atualize a tela.';
      end if;
      select coalesce(jsonb_agg(t.chave order by t.chave), '[]'::jsonb) into d.testes
        from public._cam_testes() t where p_dados -> 'testes' ? t.chave;
    end if;
  elsif d.validade not between '1950-01-01' and v_hoje + 1100 then
    raise exception 'Confira o ano da data.';
  end if;

  if v_unidade is not null then
    if d.validade <= d.dia then
      raise exception 'A próxima tem de ser depois do dia em que foi feito.';
    end if;
    d.km := case when v_unidade = 'km' then nullif(p_dados ->> 'km', '')::numeric end;
    d.proximo_km := case when v_unidade = 'km' then nullif(p_dados ->> 'proximo_km', '')::numeric end;
    d.horimetro := case when v_unidade = 'horas' then nullif(p_dados ->> 'horimetro', '')::numeric end;
    d.proximo_horimetro := case when v_unidade = 'horas' then nullif(p_dados ->> 'proximo_horimetro', '')::numeric end;
    if coalesce(d.proximo_km, d.proximo_horimetro) <= 0 or d.proximo_km >= 10000000 or d.proximo_horimetro >= 1000000 then
      raise exception 'Confira % da próxima.', case v_unidade when 'km' then 'a KM' else 'as horas' end;
    end if;
    if coalesce(d.km, d.horimetro) < 0 or d.km >= 10000000 or d.horimetro >= 1000000 then
      raise exception 'Confira % do dia em que foi feito.', case v_unidade when 'km' then 'a KM' else 'as horas' end;
    end if;
    if coalesce(d.validade::text, d.proximo_km::text, d.proximo_horimetro::text) is null then
      raise exception 'Escreva quando é a próxima: o dia, % ou os dois.',
        case v_unidade when 'km' then 'a KM' else 'as horas' end;
    end if;
    if d.validade is null and not exists (
         select 1 from public.cam_ficha f join public.caminhao c on c.id = f.caminhao_id
          where c.id = p_caminhao_id
            and case v_unidade when 'km' then coalesce(d.km, c.km_atual) > 0
                               else coalesce(d.horimetro, f.horimetro) >= 0 end) then
      raise exception '%', case v_unidade
        when 'km' then 'Escreva também o dia da próxima: o sistema ainda não sabe a KM deste caminhão.'
        else 'Escreva também o dia da próxima, ou ponha antes as horas do munck em Dados do equipamento.' end;
    end if;
  end if;

  select * into v_quem from public._cam_quem(v_empresa);
  perform public._cam_trava(v_empresa);
  v_antes := public._cam_parados(v_empresa);
  insert into public.cam_documento (empresa_id, caminhao_id, tipo, dia, validade, km, proximo_km, horimetro,
    proximo_horimetro, responsavel, registro, aprovado, testes, arquivo_ref, observacao, por_nome, por_email)
  values (v_empresa, p_caminhao_id, p_tipo, d.dia, d.validade, d.km, d.proximo_km, d.horimetro, d.proximo_horimetro,
    d.responsavel, d.registro, d.aprovado, d.testes, d.arquivo_ref, public._cam_texto(p_dados ->> 'observacao'),
    v_quem.nome, v_quem.email)
  returning id into d.id;
  perform public._cam_controles_conferir(p_caminhao_id, v_quem.nome, v_quem.email);
  perform public._cam_avisar_mudancas(v_empresa, v_antes);
  return jsonb_build_object('id', d.id);
end;
$$;

-- O que aconteceu com o documento depois de lançado: entrega { dia, quem }, copia { dia } ou anulado { motivo }.
create or replace function public.cam_documento_registrar(p_documento_id uuid, p_tipo text, p_dados jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  d public.cam_documento%rowtype;
  v_quem record;
  v_antes uuid[];
  v_dia date := case when p_tipo = 'anulado' then public._cam_hoje()
                     else coalesce(nullif(p_dados ->> 'dia', '')::date, public._cam_hoje()) end;
  v_recebeu text := public._cam_texto(p_dados ->> 'quem', 120);
  v_motivo text := public._cam_texto(p_dados ->> 'motivo', 200);
begin
  select * into d from public.cam_documento where id = p_documento_id;
  perform public.exigir_empresa_do_chamador(d.empresa_id, 'documento');
  perform public._cam_exigir(d.empresa_id, 'editar');
  if p_tipo is null or p_tipo not in ('entrega','copia','anulado') then
    raise exception 'Registro desconhecido.';
  end if;
  perform public._cam_trava(d.empresa_id);
  if exists (select 1 from public.cam_documento_registro r where r.documento_id = d.id and r.tipo = 'anulado') then
    raise exception 'Este documento já foi anulado. Atualize a tela.';
  end if;
  if p_tipo = 'anulado' then
    if v_motivo is null then
      raise exception 'Escreva por que está anulando.';
    end if;
  elsif d.tipo not like 'laudo%' then
    raise exception 'Só o laudo tem entrega e cópia no caminhão.';
  elsif v_dia not between d.dia and public._cam_hoje() then
    raise exception 'Confira o dia: de % até hoje.', to_char(d.dia, 'DD/MM/YYYY');
  elsif p_tipo = 'entrega' and v_recebeu is null then
    raise exception 'Escreva quem recebeu.';
  end if;

  select * into v_quem from public._cam_quem(d.empresa_id);
  v_antes := public._cam_parados(d.empresa_id);
  insert into public.cam_documento_registro (empresa_id, documento_id, tipo, dia, quem, motivo, por_nome, por_email)
  values (d.empresa_id, d.id, p_tipo, v_dia, case when p_tipo = 'entrega' then v_recebeu end,
    case when p_tipo = 'anulado' then v_motivo end, v_quem.nome, v_quem.email);
  if p_tipo = 'anulado' then
    perform public._cam_controles_conferir(d.caminhao_id, v_quem.nome, v_quem.email);
    perform public._cam_avisar_mudancas(d.empresa_id, v_antes);
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- Ligar faz nascer os problemas do Sistema; desligar fecha todos. O que falta e o que vai parar é só aviso, dito na tela.
create or replace function public.cam_guias_ligar(p_empresa_id uuid, p_ligar boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_quem record;
  v_antes uuid[];
begin
  perform public._cam_exigir(p_empresa_id, 'editar');
  if p_ligar and not exists (select 1 from public.cam_config c where c.empresa_id = p_empresa_id and c.ativo) then
    raise exception 'Ligue primeiro o checklist do caminhão, no Cadastro.';
  end if;
  select * into v_quem from public._cam_quem(p_empresa_id);
  perform public._cam_trava(p_empresa_id);
  v_antes := public._cam_parados(p_empresa_id);
  update public.cam_config c set guias = coalesce(p_ligar, false), guias_por = v_quem.email,
         guias_ligado_em = case when p_ligar then coalesce(c.guias_ligado_em, public._cam_hoje()) else c.guias_ligado_em end
   where c.empresa_id = p_empresa_id;
  if p_ligar then
    perform public._cam_controles_conferir(f.caminhao_id, v_quem.nome, v_quem.email)
       from public.cam_ficha f where f.empresa_id = p_empresa_id;
  else
    insert into public.cam_conserto (empresa_id, problema_id, feito, pecas, dia, quem_fez, pode_voltar, liberacao_id,
      por_papel, por_nome, por_email)
    select p_empresa_id, p.id, 'Não se aplica mais: os guias foram desligados', 'Nenhuma', public._cam_hoje(),
           v_quem.nome, true, s.tel_id, 'escritorio', v_quem.nome, v_quem.email
      from public._cam_abertos(p_empresa_id) a join public.cam_problema p on p.id = a.id and p.origem = 'documento'
     cross join lateral public._cam_situacao(p.id) s;
  end if;
  perform public._cam_avisar_mudancas(p_empresa_id, v_antes);
  return jsonb_build_object('ligado', coalesce(p_ligar, false));
end;
$$;

-- Enquanto o checklist está desligado ninguém confere os laudos: ao ligar de novo, fecha o que ficou bom e cria o que venceu.
create or replace function public.cam_ligar(p_empresa_id uuid, p_ativo boolean, p_avisos boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_quem record;
  v_falta text;
  v_antes uuid[];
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
  perform public._cam_trava(p_empresa_id);
  insert into public.cam_config as c (empresa_id, ativo, avisos, ligado_em, alterado_por)
  values (p_empresa_id, coalesce(p_ativo, false), coalesce(p_avisos, false), case when p_ativo then public._cam_hoje() end, v_quem.email)
  on conflict (empresa_id) do update set ativo = excluded.ativo, avisos = excluded.avisos,
    ligado_em = coalesce(c.ligado_em, excluded.ligado_em), alterado_por = excluded.alterado_por;
  if p_ativo then
    v_antes := public._cam_parados(p_empresa_id);
    perform public._cam_controles_conferir(f.caminhao_id, v_quem.nome, v_quem.email)
       from public.cam_ficha f where f.empresa_id = p_empresa_id;
    perform public._cam_avisar_mudancas(p_empresa_id, v_antes);
  end if;
  return jsonb_build_object('ativo', coalesce(p_ativo, false), 'avisos', coalesce(p_avisos, false));
end;
$$;

-- As duas marcas do documento, a última de cada: { entrega: { dia, quem }, copia: { dia } }.
create or replace function public._cam_documento_marcas(p_documento_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'entrega', (select jsonb_build_object('dia', r.dia, 'quem', r.quem) from public.cam_documento_registro r
                 where r.documento_id = p_documento_id and r.tipo = 'entrega' order by r.ordem desc limit 1),
    'copia', (select jsonb_build_object('dia', r.dia) from public.cam_documento_registro r
               where r.documento_id = p_documento_id and r.tipo = 'copia' order by r.ordem desc limit 1));
$$;

-- Tudo o que já foi lançado do caminhão, o mais novo na frente. O anulado também aparece.
create or replace function public.cam_documentos(p_caminhao_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public._cam_exigir((select c.empresa_id from public.caminhao c where c.id = p_caminhao_id), 'visualizar');
  return (
    select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'tipo', d.tipo, 'nome', public._cam_documento_nome(d.tipo),
        'dia', d.dia, 'validade', d.validade, 'km', d.km, 'proximo_km', d.proximo_km, 'horimetro', d.horimetro,
        'proximo_horimetro', d.proximo_horimetro, 'responsavel', d.responsavel, 'registro', d.registro,
        'aprovado', d.aprovado, 'testes', d.testes, 'arquivo_ref', d.arquivo_ref,
        'observacao', d.observacao, 'por', d.por_nome, 'em', d.created_at)
        || public._cam_documento_marcas(d.id)
        || jsonb_build_object('anulado', (
             select jsonb_build_object('motivo', r.motivo, 'por', r.por_nome, 'em', r.created_at)
               from public.cam_documento_registro r where r.documento_id = d.id and r.tipo = 'anulado'))
      order by d.dia desc, d.ordem desc), '[]'::jsonb)
      from public.cam_documento d where d.caminhao_id = p_caminhao_id);
end;
$$;

-- A parte Guias inteira: a chave, quem inspeciona, o guia do mês e os laudos e datas de cada caminhão. A situação dos laudos
-- é a de hoje, seja qual for o mês pedido.
create or replace function public.cam_guias(p_empresa_id uuid, p_mes date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_edita boolean;
  v_ligado boolean := public._cam_guias_ligados(p_empresa_id);
  v_mes date := date_trunc('month', coalesce(p_mes, public._cam_hoje()));
  v_equipe jsonb := public._cam_equipe(p_empresa_id);
  g public.cam_config%rowtype;
begin
  perform public._cam_exigir(p_empresa_id, 'visualizar');
  v_edita := public._cam_pode(p_empresa_id, 'editar');
  select * into g from public.cam_config c where c.empresa_id = p_empresa_id;
  return jsonb_build_object(
    'ligado', v_ligado, 'ligado_em', g.guias_ligado_em, 'checklist_ligado', coalesce(g.ativo, false),
    'posso_editar', v_edita, 'mes', v_mes, 'hoje', public._cam_hoje(), 'equipe', v_equipe,
    'tecnicos', (select coalesce(jsonb_agg(x.v - 'papel' order by x.n), '[]'::jsonb)
                   from jsonb_array_elements(v_equipe) with ordinality x(v, n) where x.v ->> 'papel' = 'tecnico'),
    'funcionarios', (select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'nome', f.nome_completo,
                                                                  'funcao', f.funcao_nome)
                                       order by f.nome_completo), '[]'::jsonb)
                       from public.funcionario f
                      where v_edita and f.empresa_id = p_empresa_id and coalesce(f.ativo, true) and f.deleted_at is null),
    'testes', (select coalesce(jsonb_agg(jsonb_build_object('chave', t.chave, 'nome', t.nome)), '[]'::jsonb)
                 from public._cam_testes() t)
  ) || (
    with cam as materialized (
      select c.id, c.placa, c.marca, c.modelo, c.ano, c.km_atual, f.apelido, f.sem_uso_desde is null as em_uso, f as ficha,
             f.no_checklist and coalesce(c.ativo, true) and c.deleted_at is null as no_checklist
        from public.cam_ficha f join public.caminhao c on c.id = f.caminhao_id
       where f.empresa_id = p_empresa_id
    ), lista as materialized (   -- o que saiu do checklist ainda mostra o guia que fez
      select * from cam c
       where c.no_checklist or exists (select 1 from public.cam_guia x where x.caminhao_id = c.id and x.mes = v_mes)
    ), ctl as materialized (   -- uma conta por caminhão
      select c.id as caminhao_id, k.* from lista c cross join lateral public._cam_controles(c.id) k
    ), falta(ordem, grave, tipo, caminhao_id, texto) as (
      select 1, true, 'sem_checklist', null::uuid, 'Ligue primeiro o checklist do caminhão, no Cadastro.'
       where g.ativo is not true
      union all
      select 2, false, 'sem_tecnico', null, 'Falta escolher o técnico de segurança.'
       where not v_equipe @> '[{"papel":"tecnico"}]'::jsonb
      union all
      select 3, false, 'sem_dados', c.id,
             c.apelido || ': faltam dados ' || regexp_replace(q.partes, ', ([^,]+)$', ' e \1') || '.'
        from lista c cross join lateral (select concat_ws(', ',
               case when coalesce((c.ficha).ano_fabricacao, c.ano) is null then 'do caminhão' end,
               case when (c.ficha).tem_munck and num_nulls((c.ficha).munck_fabricante, (c.ficha).munck_ano,
                         (c.ficha).munck_serie, (c.ficha).munck_capacidade) > 0 then 'do munck' end,
               case when (c.ficha).tem_cesto and (c.ficha).cesto_ano is null then 'do cesto' end,
               case when (c.ficha).tem_escada and num_nulls((c.ficha).escada_fabricante, (c.ficha).escada_ano,
                         (c.ficha).escada_serie) > 0 then 'da escada' end,
               case when (c.ficha).tem_cabine and num_nulls((c.ficha).cabine_fabricante, (c.ficha).cabine_ano,
                         (c.ficha).cabine_serie, (c.ficha).cabine_no_documento) > 0 then 'da cabine da turma' end
               ) as partes) q
       where c.no_checklist and c.em_uso and q.partes <> ''
    )
    select jsonb_build_object(
      'faltas', (select coalesce(jsonb_agg(jsonb_build_object('grave', x.grave, 'tipo', x.tipo, 'caminhao_id', x.caminhao_id,
                                             'texto', x.texto) order by x.ordem, x.texto), '[]'::jsonb) from falta x),
      'vai_parar', (select coalesce(jsonb_agg(jsonb_build_object('caminhao_id', c.id, 'caminhao', c.apelido,
                             'area_nome', public._cam_area_nome(c.id, k.area), 'texto', k.texto)
                             order by c.apelido, k.n), '[]'::jsonb)
                      from lista c join ctl k on k.caminhao_id = c.id and k.para
                     where c.no_checklist and c.em_uso and not v_ligado),
      'caminhoes', (
        select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'apelido', c.apelido, 'placa', c.placa, 'marca', c.marca,
            'modelo', c.modelo, 'ano', c.ano, 'km_atual', c.km_atual, 'sem_uso', not c.em_uso,
            'ficha', to_jsonb(c.ficha) - 'empresa_id' - 'created_at' - 'updated_at', 'guia', m.guia,
            'controles', (select coalesce(jsonb_agg(jsonb_build_object('chave', k.chave, 'nome', k.nome, 'area', k.area,
                                   'situacao', k.situacao, 'para', k.para, 'vence', k.vence, 'texto', k.texto,
                                   'documento_id', k.documento_id) || public._cam_documento_marcas(k.documento_id)
                                   order by k.n), '[]'::jsonb)
                            from ctl k where k.caminhao_id = c.id))
          order by c.apelido, c.placa), '[]'::jsonb)
          from lista c
          -- o que vale ou, enquanto nenhum terminou, o último que chegou
          left join lateral (
            select jsonb_build_object('id', x.id, 'terminado', x.terminado, 'por', x.feito_por_nome,
                     'tecnico', x.tecnico_nome, 'inicio', x.inicio, 'fim', x.fim, 'segundos', x.segundos,
                     -- uma resposta só não tem intervalo para medir
                     'rapido', n.respondidos > 1 and x.segundos < 3 * n.respondidos, 'conformes', n.conformes,
                     'nao_conformes', n.nao_conformes, 'nao_se_aplica', n.nao_se_aplica, 'sem_resposta', n.sem_resposta,
                     'sem_internet', x.sem_internet, 'cpf_confere', x.cpf_confere, 'celular_de', x.celular_de_nome,
                     'fora_da_lista', x.fora_da_lista, 'outros', x.total - 1,
                     'anexos', to_jsonb(x.anexos)) as guia
              from (select y.*, count(*) over () as total from public.cam_guia y
                     where y.caminhao_id = c.id and y.mes = v_mes) x
             cross join lateral (
               select count(*) filter (where i.resposta = 'conforme') as conformes,
                      count(*) filter (where i.resposta = 'nao_conforme') as nao_conformes,
                      count(*) filter (where i.resposta = 'nao_se_aplica') as nao_se_aplica,
                      count(*) filter (where i.resposta = 'sem_resposta') as sem_resposta,
                      count(*) filter (where i.origem = 'pessoa' and i.resposta <> 'sem_resposta') as respondidos
                 from public.cam_guia_item i where i.guia_id = x.id) n
             order by x.terminado desc, case when x.terminado then x.ordem else -x.ordem end limit 1) m on true)));
end;
$$;

-- Um guia inteiro, na ordem da folha. O Não Conforme fica como foi; o que muda depois é o problema
-- dele (consertado, marcado).
create or replace function public.cam_guia_ver(p_guia_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  g public.cam_guia%rowtype;
  m public.cam_guia_modelo%rowtype;
begin
  select * into g from public.cam_guia where id = p_guia_id;
  perform public.exigir_empresa_do_chamador(g.empresa_id, 'guia');
  perform public._cam_exigir(g.empresa_id, 'visualizar');
  select * into m from public.cam_guia_modelo where versao = g.modelo_versao;
  return jsonb_build_object('id', g.id, 'caminhao_id', g.caminhao_id, 'caminhao', public._cam_apelido(g.caminhao_id),
    'mes', g.mes, 'terminado', g.terminado, 'vale', g.id is not distinct from public._cam_guia_vale(g.caminhao_id, g.mes),
    'versao', g.modelo_versao, 'norma', m.norma, 'anexos', to_jsonb(g.anexos), 'cabecalho', g.cabecalho,
    'por', g.feito_por_nome, 'cpf_confere', g.cpf_confere, 'celular_de', g.celular_de_nome, 'tecnico', g.tecnico_nome,
    'inicio', g.inicio, 'fim', g.fim, 'segundos', g.segundos, 'sem_internet', g.sem_internet, 'chegou_em', g.chegou_em,
    'fora_da_lista', g.fora_da_lista,
    'itens', (
      select coalesce(jsonb_agg(jsonb_build_object('chave', i.chave, 'anexo', x.item -> 'anexo', 'n', x.item -> 'n',
          'texto', x.item ->> 'texto', 'resposta', i.resposta, 'origem', i.origem, 'observacao', i.texto,
          'arquivos', coalesce(a.arquivos, '[]'::jsonb),
          'problema', case when p.id is not null then jsonb_build_object('id', p.id, 'situacao', s.situacao,
             'titulo', p.titulo,
             -- o motivo do problema do Sistema muda com o tempo: aqui vale o que o guia encontrou
             'texto', case when p.origem = 'documento' then i.texto else p.texto end, 'visto_em', p.visto_em,
             'data_limite', s.data_limite, 'conserto', coalesce(c.conserto, ds.conserto)) end)
        order by x.ordem), '[]'::jsonb)
        from jsonb_array_elements(m.itens) with ordinality x(item, ordem)
        join public.cam_guia_item i on i.guia_id = g.id and i.chave = x.item ->> 'chave'
        left join public.cam_problema p on p.id = i.problema_id
        -- juntado com outro ("é o mesmo"): quem diz se já foi consertado é o outro. O do Sistema que fechou e voltou é outro
        -- problema do mesmo controle: vale o último
        left join lateral (
          with recursive r(id, n) as (
            select p.id, 0
            union all
            select d.mesmo_que, r.n + 1 from r join public.cam_decisao d on d.problema_id = r.id and d.tipo = 'mesmo'
             where r.n < 20)
          select case when p.origem = 'documento' then (
                   select q.id from public.cam_problema q
                    where q.caminhao_id = p.caminhao_id and q.origem = 'documento' and q.item_chave = p.item_chave
                    order by q.ordem desc limit 1) else r.id end as id
            from r order by r.n desc limit 1) fim on p.id is not null
        left join lateral public._cam_situacao(fim.id) s on fim.id is not null
        left join lateral (
          select jsonb_build_object('dia', c.dia, 'feito', c.feito) as conserto from public.cam_conserto c
           where p.origem <> 'documento' and c.problema_id = fim.id and c.pode_voltar
           order by c.ordem desc limit 1) c on true
        -- no do Sistema, o primeiro documento bom que entrou depois do guia e não foi anulado
        left join lateral (
          select jsonb_build_object('dia', c.dia, 'feito', c.feito) as conserto
            from public.cam_problema q join public.cam_conserto c on c.problema_id = q.id
           where p.origem = 'documento' and q.caminhao_id = p.caminhao_id and q.origem = 'documento'
             and q.item_chave = p.item_chave and q.ordem >= p.ordem
             and c.feito not like 'Não se aplica mais%'   -- isso não é conserto
             and not exists (
               select 1 from (
                 select x.id from public.cam_documento x   -- o que valia naquela hora
                  where x.caminhao_id = q.caminhao_id and 'doc:' || x.tipo = q.item_chave and x.created_at <= c.created_at
                    and not exists (select 1 from public.cam_documento_registro r where r.documento_id = x.id
                                       and r.tipo = 'anulado' and r.created_at <= c.created_at)
                  order by x.dia desc, x.ordem desc limit 1) v
                 join public.cam_documento_registro r on r.documento_id = v.id and r.tipo = 'anulado')
           order by c.ordem limit 1) ds on true
        -- só as fotos tiradas durante o guia: o defeito que já estava avisado tem fotos de outro dia. A hora é a do mesmo
        -- celular, como ele escreveu (como em cam_checklist_ver)
        left join lateral (
          select jsonb_agg(z.item order by e.dados ->> 'feito_em' collate "C", z.n) as arquivos
            from (select p.id union select r.id from public.cam_problema_registro r where r.problema_id = p.id) v
            join public.cam_envio e on e.id = v.id
            join public.cam_envio meu on meu.id = g.id and meu.aparelho_id = e.aparelho_id
             and e.dados ->> 'feito_em' >= meu.dados ->> 'inicio' collate "C"
             -- sem fim, até a última resposta: ele fica guardado até o mês virar
             and e.dados ->> 'feito_em' <= coalesce(meu.dados ->> 'fim', (
                   select max((x #>> '{}') collate "C") from jsonb_path_query(meu.dados, '$.itens[*].em') x)) collate "C"
           cross join lateral jsonb_array_elements(public._cam_arquivos_json(v.id)) with ordinality z(item, n)) a
          on i.origem = 'pessoa'));
end;
$$;

-- O relatório do mês da 0196, sem os avisos do Sistema em "problemas", "passou da data" e "horas parado".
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
          'problemas', (select count(*) from public.cam_problema p where p.caminhao_id = c.id and p.origem <> 'documento'
                          and p.dia between v_de and v_ate),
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
                              where p.caminhao_id = c.id and p.origem <> 'documento'
                                and s.data_limite between v_de and v_ate and s.data_limite < public._cam_hoje()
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
                       where p.caminhao_id = c.id and p.origem <> 'documento' and r && tstzrange(v_de_ts, v_ate_ts)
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
-- 11. Avisos do fim da tarde
-- ----------------------------------------------------------------------------
-- As linhas da 0196 e, com os guias ligados e só para o gestor, as de 10 em diante: o que vence em 30, 15, 7, 3, 1 ou 0 dias,
-- o guia do mês nos 7 últimos dias, o laudo sem a entrega ou sem a cópia e o que está vencido ou faltando.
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

-- ----------------------------------------------------------------------------
-- 12. Todo dia: o que venceu de ontem para hoje
-- ----------------------------------------------------------------------------
-- Uma empresa com erro não derruba as outras; se todas falharem, o job aparece como falho. Devolve quantas conferiu.
create or replace function public.cam_controles_rodar()
returns integer language plpgsql security definer set search_path = public as $$
declare
  c record;
  v_antes uuid[];
  v_n integer := 0;
  v_erros integer := 0;
  v_msg text;
begin
  perform public._cam_exigir_servidor();
  for c in select x.empresa_id from public.cam_config x where x.ativo and x.guias order by x.empresa_id loop
    begin
      perform public._cam_trava(c.empresa_id);
      v_antes := public._cam_parados(c.empresa_id);
      perform public._cam_controles_conferir(f.caminhao_id, 'Sistema', 'servidor')
         from public.cam_ficha f where f.empresa_id = c.empresa_id;
      perform public._cam_avisar_mudancas(c.empresa_id, v_antes);
      v_n := v_n + 1;
    exception when others then
      v_erros := v_erros + 1;
      v_msg := sqlerrm;
      raise warning 'cam: a conferência dos laudos falhou para uma empresa: %', sqlerrm;
    end;
  end loop;
  if v_erros > 0 and v_n = 0 then
    raise exception 'cam: a conferência dos laudos falhou em todas as % empresas. Último erro: %', v_erros, v_msg;
  end if;
  return v_n;
end;
$$;

-- 9:30 UTC = 6:30 em Brasília, antes de a equipe sair
do $$ begin perform cron.unschedule('cam_controles'); exception when others then null; end $$;
select cron.schedule('cam_controles', '30 9 * * *', $$ select public.cam_controles_rodar(); $$);

-- ----------------------------------------------------------------------------
-- 13. Quem executa cada função: a lista da 0196 e as novas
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
                  'cam_envio_decidir','cam_abastecimento_acertar','cam_vistoria_ver','cam_ferramenta_resolver',
                  'cam_cadastro','cam_ferramentas','cam_ferramentas_salvar','cam_ferramentas_regra','cam_ferramentas_do_sigo',
                  'cam_salvar_ficha','cam_salvar_pessoas','cam_salvar_gestores','cam_ligar','cam_marcar_dia',
                  'cam_cancelar_aparelho','cam_testar_aviso','cam_relatorio_mes','cam_pode_ver_arquivos',
                  'cam_link_trocar',
                  'cam_guias','cam_guia_ver','cam_guias_ligar','cam_documentos','cam_documento_lancar',
                  'cam_documento_registrar','cam_equipamento_salvar','cam_equipe_salvar') then
      execute format('grant execute on function %s to authenticated', r.f);
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';

commit;

-- Conferência (só leitura). Esperado: 30 tabelas, todas com RLS e nenhuma legível pela tela; o modelo na versão 1 com 103
-- itens (69 e 34); nenhuma empresa com os guias ligados; os três jobs ativos.
select count(*) as tabelas, bool_and(c.relrowsecurity) as todas_com_rls,
       bool_or(has_table_privilege('authenticated', c.oid, 'select')) as alguma_legivel_pela_tela
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'cam\_%';
select m.versao, count(*) as itens, count(*) filter (where i.v ->> 'anexo' = '10') as anexo_10,
       count(*) filter (where i.v ->> 'anexo' = '16') as anexo_16
  from public.cam_guia_modelo m cross join lateral jsonb_array_elements(m.itens) i(v) group by 1;
select count(*) filter (where guias) as empresas_com_guias from public.cam_config;
select jobname, schedule, active from cron.job where jobname like 'cam\_%' order by 1;

select 'ok' as res;

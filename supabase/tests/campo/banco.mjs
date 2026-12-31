// Banco de teste do checklist do caminhão (0196), dos guias mensais (0199), da vistoria dos laudos (0207 e os ajustes
// dela, 0208), da manutenção na vistoria (0210), do envio para manutenção (0211) e do laboratório pela lista de
// vencimentos (0215), no PGlite. Só dados inventados.
// As tabelas e as funções de segurança saem das migrações REAIS; só o que é do Supabase (auth, storage, cron, net) é
// de mentira. Rodar: node --test supabase/tests/campo/   (PGlite: npm i --no-save @electric-sql/pglite)
import { PGlite } from "@electric-sql/pglite";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const MIG = fileURLToPath(new URL("../../migrations/", import.meta.url));
export const ler = (f) => fs.readFileSync(path.join(MIG, f), "utf8").replace(/\r\n/g, "\n");
export const ARQUIVO = "0196_campo_checklist_caminhao.sql";
export const GUIAS = "0199_campo_guias.sql";
export const LAUDOS = "0207_campo_vistoria_laudos.sql";
export const LAUDOS_AJUSTES = "0208_campo_laudos_ajustes.sql";
export const MANUTENCAO = "0210_campo_manutencao.sql";
export const ENVIO = "0211_campo_enviar_manutencao.sql";
export const LABORATORIO = "0215_campo_laboratorio_vencimentos.sql";

// "create table public.x ( ... );" do arquivo, sem as chaves para tabelas que o teste não cria
function tabela(arquivo, nome) {
  const m = ler(arquivo).match(
    new RegExp(`create table (if not exists )?public\\.${nome} \\([\\s\\S]*?\\n\\);`)
  );
  if (!m) throw new Error(`tabela ${nome} não achada em ${arquivo}`);
  return m[0].replace(
    / references public\.(grupo_empresarial|funcao)\(id\)( on delete set null)?/g,
    ""
  );
}

/** O texto de uma função, como está no arquivo: do "create or replace" até o fim do corpo. */
export function funcao(arquivo, nome) {
  const txt = ler(arquivo);
  const ini = Math.max(
    txt.lastIndexOf(`create or replace function public.${nome}(`),
    txt.lastIndexOf(`create or replace function ${nome}(`)
  );
  if (ini < 0) throw new Error(`função ${nome} não achada em ${arquivo}`);
  const corpo = txt.indexOf("$$", ini);
  return txt.slice(ini, txt.indexOf("$$;", corpo + 2) + 3);
}

const SUPABASE = `
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
  -- como no Supabase: tabela e função novas nascem abertas para a API; a migração é que tem de fechar
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  create schema auth;
  create function auth.jwt() returns jsonb language sql stable as $$
    select nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;
  create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt() ->> 'sub')::uuid $$;
  grant usage on schema auth to public;
  create schema storage;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
  alter table storage.objects enable row level security;
  create function storage.foldername(name text) returns text[] language sql immutable as $$
    select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
  grant usage on schema storage to authenticated;
  grant select, insert, update, delete on storage.objects to authenticated;
  create schema cron;
  create table cron.job (jobname text primary key, schedule text, command text, active boolean default true);
  create function cron.schedule(n text, s text, c text) returns bigint language sql as $$
    insert into cron.job(jobname, schedule, command) values (n, s, c)
      on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command returning 1::bigint $$;
  create function cron.unschedule(n text) returns boolean language plpgsql as $$
    begin delete from cron.job where jobname = n; if not found then raise exception 'job não existe'; end if; return true; end $$;
  create schema net;
  create table net.chamada (id serial primary key, url text);
  create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}',
    timeout_milliseconds integer default 1000) returns bigint language sql as $$
    insert into net.chamada(url) values (url) returning id::bigint $$;
`;

const semNotify = (sql) => sql.replace(/^notify pgrst.*$/gm, "");

export async function novoBanco() {
  const db = new PGlite();
  const partes = [
    ["supabase", SUPABASE],
    ["0001", funcao("0001_helpers_e_auth.sql", "set_updated_at")],
    ["0001", funcao("0001_helpers_e_auth.sql", "attach_updated_at_trigger")],
    ["0014", funcao("0014_rls_policies.sql", "current_empresa_id")],
    ["0014", funcao("0014_rls_policies.sql", "current_user_is_super_admin")],
    [
      "0061",
      funcao(
        fs.readdirSync(MIG).find((f) => f.startsWith("0061")),
        "current_user_email"
      ),
    ],
    ["empresa", tabela("0001_helpers_e_auth.sql", "empresa")],
    ["usuario_empresa", tabela("0001_helpers_e_auth.sql", "usuario_empresa")],
    [
      "caminhao",
      tabela(
        fs.readdirSync(MIG).find((f) => f.startsWith("0003")),
        "caminhao"
      ),
    ],
    [
      "funcionario",
      tabela(
        fs.readdirSync(MIG).find((f) => f.startsWith("0009")),
        "funcionario"
      ),
    ],
    [
      "fornecedor",
      tabela("0003_cadastros_catalogos.sql", "fornecedor") +
        funcao("0149_conector_envio_texto.sql", "sem_acento"),
    ],
    [
      "listas de ferramentas",
      tabela("0003_cadastros_catalogos.sql", "caminhao_campo_obrigatorio") +
        tabela("0009_rh_sst.sql", "funcao") +
        funcao("0030_fix_sincronizar_projeto_jsonb_safe.sql", "jsonb_to_array"),
    ],
    ["ferramenta", tabela("0008_ferramental_inspecoes.sql", "ferramenta")],
    [
      "fila",
      tabela(
        fs.readdirSync(MIG).find((f) => f.startsWith("0160")),
        "habilitacao_lembrete_fila"
      ),
    ],
    ["fila rls", "alter table public.habilitacao_lembrete_fila enable row level security;"],
    ["0110", funcao("0110_rpc_security_definer_tenant.sql", "chamador_eh_servidor")],
    ["0110", funcao("0110_rpc_security_definer_tenant.sql", "exigir_empresa_do_chamador")],
    ["0147", funcao("0147_permissoes_ead.sql", "permissoes_como_objeto")],
    ["0147", funcao("0147_permissoes_ead.sql", "tem_permissao")],
    ["0118", funcao("0118_referencias_da_mesma_empresa.sql", "exigir_referencias_da_empresa")],
    [
      "limite de tentativas",
      tabela("0112_auth_rate_limit_reset_atomico.sql", "auth_rate_limit") +
        funcao("0112_auth_rate_limit_reset_atomico.sql", "auth_rate_limit_consumir") +
        funcao("0112_auth_rate_limit_reset_atomico.sql", "auth_rate_limit_liberar"),
    ],
    [
      "grants",
      `revoke all on function public.chamador_eh_servidor(), public.exigir_empresa_do_chamador(uuid, text),
         public.permissoes_como_objeto(jsonb), public.exigir_referencias_da_empresa() from public, anon, authenticated`,
    ],
    [ARQUIVO, semNotify(ler(ARQUIVO))],
    [GUIAS, semNotify(ler(GUIAS))],
    [LAUDOS, semNotify(ler(LAUDOS))],
    [LAUDOS_AJUSTES, semNotify(ler(LAUDOS_AJUSTES))],
    [MANUTENCAO, semNotify(ler(MANUTENCAO))],
    [ENVIO, semNotify(ler(ENVIO))],
    [LABORATORIO, semNotify(ler(LABORATORIO))],
  ];
  for (const [rotulo, sql] of partes) {
    try {
      await db.exec(sql);
    } catch (e) {
      throw new Error(`[${rotulo}] ${e.message}${e.where ? `\n${e.where}` : ""}`);
    }
  }
  return db;
}

/** Uma unidade, na vistoria dos laudos que cam_laudo_ver e cam_laudo_anotar devolvem. */
export const aUnidade = (v, laudo_id, n) =>
  v.itens.find((i) => i.laudo_id === laudo_id).unidades.find((u) => u.n === n);

const TODAS = [ARQUIVO, GUIAS, LAUDOS, LAUDOS_AJUSTES, MANUTENCAO, ENVIO, LABORATORIO];
/** Roda uma migração inteira de novo. */
export const aplicar = (db, arquivo) => db.exec(semNotify(ler(arquivo)));
// Sem `arquivos`, todas, na ordem: cada uma troca funções das anteriores, e a 0208 as da 0207.
export const reaplicar = async (db, arquivos = TODAS) => {
  for (const arquivo of arquivos) await aplicar(db, arquivo);
};

// ---------------------------------------------------------------------------------------------------------------
// Uma empresa pronta: 2 caminhões (o 1 com munck, cesto, escada, banheiro e tacógrafo), equipe, gestor e substituto
// ---------------------------------------------------------------------------------------------------------------
export const novoId = randomUUID;
export const sha = (t) => createHash("sha256").update(String(t)).digest("hex");
const VER = { "Segurança do Trabalho": { "Inspeção de Caminhão": { visualizar: true } } };
const EDITA = {
  "Segurança do Trabalho": {
    "Inspeção de Caminhão": { visualizar: true, criar: true, editar: true },
  },
};

/** Um CPF de mentira que fecha a conta. */
export function cpf(n) {
  const d = [...String(12345000 + n).padStart(9, "0")].map(Number);
  for (const peso of [10, 11]) {
    const soma = d.reduce((s, x, i) => s + x * (peso - i), 0);
    d.push(((soma * 10) % 11) % 10);
  }
  return d.join("");
}

export const comPontos = (x) => x.replace(/(...)(...)(...)(..)/, "$1.$2.$3-$4");

/** Quem trabalha no Caminhão 1. */
export const equipe = (c, doJoao = ["dirige"]) => [
  { funcionario_id: c.joao, papeis: doJoao },
  { funcionario_id: c.pedro, papeis: ["opera", "turma"] },
  { funcionario_id: c.ze, papeis: ["encarregado"] },
  { funcionario_id: c.ana, papeis: ["turma"] },
];

export async function cenario(db, { ligar = true, avisos = true } = {}) {
  const c = {
    e1: novoId(),
    e2: novoId(),
    joao: novoId(), // dirige o 1 e o 2
    pedro: novoId(), // opera o munck do 1
    ze: novoId(), // encarregado do 1
    ana: novoId(), // da turma do 1
    novato: novoId(), // não está em lista nenhuma
    deFora: novoId(), // funcionário da outra empresa
    c1: novoId(),
    c2: novoId(),
    c9: novoId(), // caminhão da outra empresa
  };
  await servidor(db);
  // cada teste tem a sua empresa: as dos testes anteriores saem dos avisos com hora marcada
  await db.query("update public.cam_config set ativo = false");
  await db.query(
    `insert into public.empresa (id, nome) values ($1, 'Empresa Um'), ($2, 'Empresa Dois')`,
    [c.e1, c.e2]
  );
  // o cadastro guarda o CPF de vários jeitos: com pontos, só os números e sem o zero da frente
  c.cpf = { joao: cpf(1), pedro: cpf(2), ze: cpf(3), ana: cpf(4), novato: cpf(5), deFora: cpf(6) };
  const pessoa = (id, empresa, nome, documento, telefone = null) =>
    db.query(
      `insert into public.funcionario (id, empresa_id, nome_completo, cpf, telefone) values ($1,$2,$3,$4,$5)`,
      [id, empresa, nome, documento, telefone]
    );
  await pessoa(c.joao, c.e1, "João Motorista", comPontos(c.cpf.joao));
  await pessoa(c.pedro, c.e1, "Pedro Operador", c.cpf.pedro.replace(/^0/, ""));
  await pessoa(c.ze, c.e1, "Zé Encarregado", c.cpf.ze, "(31) 90000-0003");
  await pessoa(c.ana, c.e1, "Ana da Turma", comPontos(c.cpf.ana));
  await pessoa(c.novato, c.e1, "Novato", c.cpf.novato);
  await pessoa(c.deFora, c.e2, "De Fora", c.cpf.deFora);
  const usuario = (email, empresa, nome, perfil, permissoes) =>
    db.query(
      `insert into public.usuario_empresa (usuario_email, empresa_id, nome_completo, perfil, permissoes)
       values ($1,$2,$3,$4,$5)`,
      [email, empresa, nome, perfil, permissoes ? JSON.stringify(permissoes) : null]
    );
  await usuario("gestor@um.test", c.e1, "Gil Gestor", "Gestor", null);
  await usuario("substituto@um.test", c.e1, "Sara Substituta", "Gestor", null);
  await usuario("sst@um.test", c.e1, "Rita da Segurança", "Gestor", EDITA);
  await usuario("ver@um.test", c.e1, "Vera só vê", "Gestor", VER);
  await usuario("nada@um.test", c.e1, "Nando sem acesso", "Gestor", {
    Estoque: { Lista: { visualizar: true } },
  });
  await usuario("admin@um.test", c.e1, "Ada Admin", "Admin", null);
  await usuario("admin@dois.test", c.e2, "Dino Dois", "Admin", null);
  await db.query(
    `insert into public.caminhao (id, empresa_id, placa, modelo, km_atual) values
       ($1,$4,'AAA1A11','Modelo A',1000), ($2,$4,'BBB2B22','Modelo B',2000), ($3,$5,'CCC3C33','Modelo C',3000)`,
    [c.c1, c.c2, c.c9, c.e1, c.e2]
  );
  const sst = quem("sst@um.test", c.e1);
  await rpc(db, sst, "cam_salvar_ficha", [
    c.c1,
    {
      apelido: "Caminhão 1",
      tem_munck: true,
      tem_cesto: true,
      tem_escada: true,
      tem_banheiro: true,
      tem_tacografo: true,
    },
  ]);
  await rpc(db, sst, "cam_salvar_ficha", [c.c2, { apelido: "Caminhão 2" }]);
  await rpc(db, sst, "cam_salvar_pessoas", [c.c1, equipe(c)]);
  await rpc(db, sst, "cam_salvar_pessoas", [
    c.c2,
    [{ funcionario_id: c.joao, papeis: ["dirige"] }],
  ]);
  await rpc(db, sst, "cam_salvar_gestores", [
    c.e1,
    { email: "gestor@um.test", telefone: "(31) 90000-0001" },
    { email: "substituto@um.test", telefone: "31 90000-0002" },
  ]);
  if (ligar) await rpc(db, sst, "cam_ligar", [c.e1, true, avisos]);
  c.sst = sst;
  c.gestor = quem("gestor@um.test", c.e1);
  c.substituto = quem("substituto@um.test", c.e1);
  c.ver = quem("ver@um.test", c.e1);
  c.nada = quem("nada@um.test", c.e1);
  c.admin = quem("admin@um.test", c.e1);
  c.admin2 = quem("admin@dois.test", c.e2);
  if (ligar) c.cel = await liberar(db, c.joao);
  return c;
}

// ---------------------------------------------------------------------------------------------------------------
// Quem está chamando
// ---------------------------------------------------------------------------------------------------------------
export const quem = (email, empresa, extra = {}) => ({
  sub: "00000000-0000-4000-8000-000000000001",
  role: "authenticated",
  email,
  app_metadata: { empresa_id: empresa, ...extra },
});

export const servidor = (db) => db.query(`select set_config('request.jwt.claims', '', false)`);

const valor = (v) => (v !== null && typeof v === "object" ? JSON.stringify(v) : v);

// Chama como o PostgREST chama: papel authenticated e o JWT da pessoa
export async function rpc(db, claims, nome, args = []) {
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify(claims)]);
  await db.query("set role authenticated");
  try {
    const marcas = args.map((_, i) => `$${i + 1}`).join(", ");
    const r = await db.query(`select public.${nome}(${marcas}) as r`, args.map(valor));
    return r.rows[0].r;
  } finally {
    await db.query("reset role");
    await servidor(db);
  }
}

// Chama como a Edge Function: service_role
export async function srv(db, nome, args = []) {
  await db.query(`select set_config('request.jwt.claims', '{"role":"service_role"}', false)`);
  await db.query("set role service_role");
  try {
    const marcas = args.map((_, i) => `$${i + 1}`).join(", ");
    const r = await db.query(`select public.${nome}(${marcas}) as r`, args.map(valor));
    return r.rows[0].r;
  } finally {
    await db.query("reset role");
    await servidor(db);
  }
}

export async function um(db, sql, params = []) {
  return (await db.query(sql, params)).rows[0];
}
export async function todos(db, sql, params = []) {
  return (await db.query(sql, params)).rows;
}
// mexe no que é imutável, para o teste "andar no tempo"
export async function noPassado(db, sql, params = []) {
  await db.query(`select set_config('sigo.permitir_expurgo', 'on', false)`);
  try {
    await db.query(sql, params);
  } finally {
    await db.query(`select set_config('sigo.permitir_expurgo', '', false)`);
  }
}
export async function recusa(promessa, padrao) {
  let erro;
  try {
    await promessa;
  } catch (e) {
    erro = e;
  }
  if (!erro) throw new Error(`era para recusar com ${padrao}`);
  if (!padrao.test(erro.message)) throw new Error(`recusou com outra mensagem: ${erro.message}`);
}

// ---------------------------------------------------------------------------------------------------------------
// O celular
// ---------------------------------------------------------------------------------------------------------------
/** O link da equipe, como está no cadastro agora. */
export const linkDe = async (db, empresa) =>
  (await um(db, "select link from public.cam_config where empresa_id = $1", [empresa])).link;
/** A primeira entrada de um celular: o link, o nome e o CPF. */
export const entrar = (db, pessoa, segredo = novoId()) =>
  srv(db, "cam_aparelho_liberar", [
    { ...pessoa, resumo: sha(segredo), descricao: "celular de teste", versao_pagina: "t" },
  ]);
export async function liberar(db, funcionario) {
  const f = await um(
    db,
    "select empresa_id, nome_completo as nome, cpf from public.funcionario where id = $1",
    [funcionario]
  );
  const link = await linkDe(db, f.empresa_id);
  const r = await entrar(db, { link, nome: f.nome, cpf: f.cpf });
  if (!r.ok) throw new Error(`celular não liberado: ${r.motivo}`);
  return r.id;
}

export const haDias = (dias, hora = 7) => {
  // hora de Brasília, em UTC
  const agora = new Date();
  const d = new Date(agora.getTime() - 3 * 3600e3 - dias * 86400e3);
  return new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hora + 3)
  ).toISOString();
};
export const agora = (menosMin = 0) => new Date(Date.now() - menosMin * 60e3).toISOString();

export const enviar = (db, cel, registros, dif = 0) =>
  srv(db, "cam_receber", [cel, dif, [].concat(registros)]);

export const problema = (caminhao, item, extra = {}) => ({
  id: novoId(),
  tipo: "problema",
  dados: {
    caminhao_id: caminhao,
    item,
    origem: "checklist",
    texto: "defeito de teste",
    modelo_versao: 1,
    feito_em: agora(5),
    ...extra,
  },
});
export const registro = (problemaId, tipo, extra = {}) => ({
  id: novoId(),
  tipo: "registro",
  dados: { problema_id: problemaId, tipo, feito_em: agora(1), ...extra },
});
export const telefone = (problemaId, extra = {}) => ({
  id: novoId(),
  tipo: "liberacao",
  dados: {
    problema_id: problemaId,
    quem: "gestor",
    disse: "consertado",
    feito_em: agora(1),
    ...extra,
  },
});

// O cadastro de ferramentas de teste: { nome: id }. Cones e escada são do caminhão, alicate do eletricista, cinto dos dois.
export async function ferramentas(db, c, extra = []) {
  const f = (nome, caminhao, eletricista, quantidade = 1, resto = {}) => ({
    nome,
    caminhao,
    eletricista,
    quantidade,
    ...resto,
  });
  const r = await rpc(db, c.sst, "cam_ferramentas_salvar", [
    c.e1,
    [
      f("Cones", true, false, 20, { foto_ref: `inspecoes/${c.e1}/cones.jpg` }),
      f("Escada de extensão", true, false, 2, { por_caminhao: { [c.c2]: 0 } }),
      f("Alicate universal", false, true),
      f("Cinto paraquedista", true, true, 2),
      ...extra,
    ],
  ]);
  return Object.fromEntries(r.itens.map((i) => [i.nome, i.id]));
}
/** `respostas`: { [ferramenta_id]: "boa" | "falta" | "quebrada" | { resposta, faltam, texto } } */
export const vistoria = (caminhao, respostas, extra = {}) => {
  const inicio = extra.inicio ?? agora(20);
  return {
    id: novoId(),
    tipo: "vistoria",
    dados: {
      caminhao_id: caminhao,
      de: "caminhao",
      inicio,
      fim: extra.fim ?? new Date(new Date(inicio).getTime() + 8 * 60e3).toISOString(),
      terminado: true,
      itens: Object.entries(respostas).map(([ferramenta_id, r]) => ({
        ferramenta_id,
        ...(typeof r === "string" ? { resposta: r } : r),
      })),
      arquivos: [],
      ...extra,
    },
  };
};

export async function chaves(db, { munck = true } = {}) {
  const r = await um(db, "select itens from public.cam_checklist_modelo where versao = 1");
  return r.itens.filter((i) => munck || i.grupo !== "munck").map((i) => i.chave);
}
export async function checklist(db, caminhao, extra = {}, respostas = {}) {
  const inicio = extra.inicio ?? agora(20);
  const itens = (await chaves(db)).map((chave) => ({
    chave,
    resposta: "ok",
    ...(respostas[chave] ?? {}),
  }));
  return {
    id: novoId(),
    tipo: "checklist",
    dados: {
      caminhao_id: caminhao,
      parte: "motorista",
      modelo_versao: 1,
      terminado: true,
      resposta: "pode_sair",
      km: 1010,
      opera_tambem: true,
      inicio,
      fim: extra.fim ?? new Date(new Date(inicio).getTime() + 5 * 60e3).toISOString(),
      itens,
      arquivos: [],
      ...extra,
    },
  };
}
// ---------------------------------------------------------------------------------------------------------------
// Os guias mensais
// ---------------------------------------------------------------------------------------------------------------
/** O dia de Brasília daqui a `mais` dias, como "2026-12-23". */
export const dia = (mais = 0) => haDias(-mais, 12).slice(0, 10);

/** Os dados do equipamento, com tudo dentro da idade. `dados` troca ou acrescenta. */
export async function equipar(db, sessao, caminhao, dados = {}) {
  const ano = Number(dia().slice(0, 4)) - 5;
  await rpc(db, sessao, "cam_equipamento_salvar", [
    caminhao,
    {
      ano_fabricacao: ano,
      controle_remoto: false,
      munck_fabricante: "Fábrica do Munck",
      munck_ano: ano,
      munck_serie: "M-1",
      munck_capacidade: 12.5,
      cesto_fabricante: "Fábrica do Cesto",
      cesto_ano: ano,
      cesto_serie: "C-1",
      escada_fabricante: "Fábrica da Escada",
      escada_ano: ano,
      escada_serie: "E-1",
      ...dados,
    },
  ]);
}

/** Um laudo, revisão ou licenciamento em dia. Devolve o id. */
export async function documento(db, sessao, caminhao, tipo, dados = {}) {
  const arquivo_ref = `laudos/${sessao.app_metadata.empresa_id}/${tipo}.pdf`;
  let base = { dia: dia(-30), validade: dia(150) };
  if (tipo.startsWith("laudo")) {
    const testes = (await todos(db, "select chave from public._cam_testes()")).map((t) => t.chave);
    base = {
      dia: dia(-30),
      responsavel: "Engenheira de Teste",
      registro: "REG-1",
      aprovado: true,
      arquivo_ref,
      ...(tipo === "laudo_munck" && { testes }),
    };
  } else if (tipo === "oleo_filtros") base.arquivo_ref = arquivo_ref;
  const r = await rpc(db, sessao, "cam_documento_lancar", [caminhao, tipo, { ...base, ...dados }]);
  return r.id;
}

/**
 * O guia do celular, com tudo o que a pessoa responde neste caminhão. `respostas`: { "10.05": {...} } troca a resposta boa;
 * nulo tira o item, como se ela não tivesse chegado nele.
 */
export async function guia(db, caminhao, extra = {}, respostas = {}) {
  const f = await um(db, "select * from public.cam_ficha where caminhao_id = $1", [caminhao]);
  const m = await um(db, "select itens from public.cam_guia_modelo where versao = 1");
  const vale = {
    cabine: f.tem_cabine,
    escada: f.tem_escada,
    controle_remoto: f.controle_remoto !== false,
  };
  const inicio = extra.inicio ?? agora(20);
  const hora = (n) => new Date(new Date(inicio).getTime() + n * 10e3).toISOString();
  const itens = m.itens
    .filter((i) => i.lugar && (i.anexo !== 10 || f.tem_munck) && (vale[i.quando] ?? true))
    .filter((i) => respostas[i.chave] !== null)
    .map((i, n) => ({
      chave: i.chave,
      resposta: "conforme",
      em: hora(n + 1),
      ...respostas[i.chave],
    }));
  return {
    id: novoId(),
    tipo: "guia",
    dados: {
      caminhao_id: caminhao,
      modelo_versao: 1,
      terminado: true,
      inicio,
      fim: itens.at(-1)?.em ?? null,
      sem_internet: false,
      tecnico_id: null,
      itens,
      arquivos: [],
      ...extra,
    },
  };
}
/** O RUIM do guia, que viaja antes dele. */
export const problemaDoGuia = (caminhao, guia_item, item, extra = {}) =>
  problema(caminhao, item, { origem: "guia", guia_item, ...extra });

export const situacao = async (db, id) =>
  (await um(db, "select to_jsonb(s) as s from public._cam_situacao($1) s", [id])).s;
export const fila = (db) =>
  todos(
    db,
    "select telefone, usuario_email, texto, dedup_key from public.habilitacao_lembrete_fila order by criado_em, dedup_key"
  );
export const limparFila = (db) => db.query("delete from public.habilitacao_lembrete_fila");

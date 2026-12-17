// Roda com Node 23.6+ (type stripping):
//   node --test supabase/functions/agente-despesas/migracao.test.ts
//
// Guarda estática da migração 0185 (spec 2026-11-26-agente-despesas-whatsapp-design.md, §5 e §10.3): o agente só
// cria despesa em aberto e nunca altera nem apaga uma transação; toda função é só do servidor; o agendamento é
// reaplicável; nenhum dado real no arquivo. O teste de banco (PGlite) fica em supabase/tests/financeiro/t0185.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ler = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const bruto = ler("../../migrations/0185_agente_despesas.sql");
const semComentarios = (texto: string) => texto.replace(/--.*$/gm, "");
const sql = semComentarios(bruto);
const desfazer = semComentarios(ler("../../../tools/desfazer-agente-despesas.sql"));

const RPCS = [
  "agente_despesas_lancar",
  "agente_despesas_anexar",
  "agente_despesas_descartar",
  "agente_despesas_candidatas_nota",
  "agente_despesas_buscar",
  "agente_despesas_pendencias",
];
const AUXILIARES = ["agente_despesas_tem_comprovante", "agente_despesas_tem_nota_ou_recibo"];
const TODAS = [...RPCS, ...AUXILIARES, "agente_despesas_retencao"];
const TABELAS = [
  "agente_despesas_config",
  "agente_despesas_lote",
  "agente_despesas_item",
  "agente_despesas_lancamento",
  "agente_despesas_documento",
];

interface Funcao {
  nome: string;
  tipos: string;
  cabecalho: string;
  corpo: string;
}

/** Tipos dos parâmetros, como o Postgres identifica a função: "p_a uuid, p_b text" → "uuid, text". */
function tiposDe(parametros: string): string {
  return parametros
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) =>
      p
        .replace(/\s+default\s+[\s\S]*$/i, "")
        .split(/\s+/)
        .slice(1)
        .join(" ")
    )
    .join(", ");
}

function funcoes(texto: string): Funcao[] {
  const re =
    /create or replace function public\.(\w+)\s*\(([\s\S]*?)\)\s*returns\s+([\s\S]*?)\bas\s+\$\$([\s\S]*?)\$\$;/g;
  return [...texto.matchAll(re)].map((m) => ({
    nome: m[1],
    tipos: tiposDe(m[2]),
    cabecalho: m[3],
    corpo: m[4],
  }));
}

const criadas = funcoes(sql);
const funcao = (nome: string) => {
  const f = criadas.find((x) => x.nome === nome);
  assert.ok(f, `função ${nome} não encontrada na 0185`);
  return f;
};
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

test("a migração cria exatamente as nove funções da §5, uma vez cada", () => {
  assert.deepEqual(criadas.map((f) => f.nome).sort(), [...TODAS].sort());
});

test("nenhum UPDATE nem DELETE em transacao_financeira (nem sem o esquema)", () => {
  assert.doesNotMatch(sql, /\bupdate\s+(public\.)?transacao_financeira\b/i);
  assert.doesNotMatch(sql, /\bdelete\s+from\s+(public\.)?transacao_financeira\b/i);
  assert.doesNotMatch(sql, /\btruncate\b/i);
  assert.doesNotMatch(
    sql,
    /\balter\s+table\s+(if\s+exists\s+)?(public\.)?transacao_(financeira|anexo)\b/i
  );
});

test("UPDATE e DELETE só nas tabelas do agente", () => {
  for (const m of sql.matchAll(/\bupdate\s+(?:public\.)?(\w+)/gi)) {
    if (/^(of|on)$/i.test(m[1])) continue;
    assert.ok(TABELAS.includes(m[1]), `update em ${m[1]}`);
  }
  for (const m of sql.matchAll(/\bdelete\s+from\s+(?:public\.)?(\w+)/gi)) {
    assert.equal(m[1], "agente_despesas_lote", `delete em ${m[1]}`);
  }
});

test("o INSERT da agente_despesas_lancar é único e tem os valores fixos da §5.6", () => {
  const inserts = [...sql.matchAll(/insert\s+into\s+(?:public\.)?transacao_financeira\b/gi)];
  assert.equal(inserts.length, 1, "um só INSERT em transacao_financeira na migração");
  const corpo = funcao("agente_despesas_lancar").corpo;
  const m = corpo.match(
    /insert\s+into\s+public\.transacao_financeira\s*\(([\s\S]*?)\)\s*values\s*\(([\s\S]*?)\)\s*returning/i
  );
  assert.ok(m, "INSERT de transacao_financeira dentro da agente_despesas_lancar");
  const colunas = m[1].split(",").map((c) => c.trim());
  const valores = m[2].split(",").map((v) => v.trim());
  assert.equal(colunas.length, valores.length);
  const v = Object.fromEntries(colunas.map((c, i) => [c, valores[i]]));
  const fixos: Record<string, string> = {
    empresa_id: "p_empresa_id",
    tipo: "'Despesa'",
    status: "'em_aberto'",
    data_pagamento: "null",
    conta_id: "null",
    conta_nome: "null",
    categoria_id: "null",
    categoria_nome: "null",
    centro_custo_id: "null",
    centro_custo_nome: "null",
    cliente_id: "null",
    cliente_nome: "null",
    conciliado: "false",
    parcelado: "false",
    parcelas: "'[]'::jsonb",
    referencia_tipo: "null",
    referencia_id: "null",
    pre_lancamento_id: "null",
    created_by: "null",
  };
  for (const [c, esperado] of Object.entries(fixos)) assert.equal(v[c], esperado, `coluna ${c}`);
  assert.equal(colunas.length, 31);
});

test("cada função: security definer, search_path, revoke de public/anon/authenticated e grant só a service_role", () => {
  for (const nome of TODAS) {
    const f = funcao(nome);
    assert.match(f.cabecalho, /security definer/i, `${nome}: security definer`);
    assert.match(f.cabecalho, /set search_path = public/i, `${nome}: search_path`);
    const assinatura = `public\\.${nome}\\(${esc(f.tipos)}\\)`;
    assert.match(
      sql,
      new RegExp(`revoke all on function ${assinatura} from public, anon, authenticated;`, "i"),
      `${nome}: revoke`
    );
    const grants = [
      ...sql.matchAll(new RegExp(`grant execute on function ${assinatura} to ([^;]+);`, "gi")),
    ];
    assert.equal(grants.length, 1, `${nome}: um grant`);
    assert.equal(grants[0][1].trim(), "service_role", `${nome}: grant só a service_role`);
  }
  assert.doesNotMatch(sql, /grant[^;]*agente_despesas[^;]*to[^;]*\b(anon|authenticated|public)\b/i);
});

test("RPCs e retenção começam pela checagem de servidor", () => {
  for (const nome of [...RPCS, "agente_despesas_retencao"]) {
    const corpo = funcao(nome).corpo.replace(/\s+/g, " ");
    assert.match(
      corpo,
      /^ ?(declare [\s\S]*?)?begin if not public\.chamador_eh_servidor\(\) then raise exception 'agente_despesas:acesso' using errcode = '42501'; end if;/i,
      `${nome}: primeira instrução`
    );
  }
});

test("as cinco tabelas são só do servidor: RLS ligada, sem policy, sem privilégio de cliente", () => {
  assert.doesNotMatch(sql, /create policy/i);
  const bloco = sql.match(/foreach t in array array\[([^\]]+)\] loop([\s\S]*?)end loop;/i);
  assert.ok(bloco, "laço das permissões das tabelas");
  const nomes = bloco[1].split(",").map((s) => s.trim().replace(/'/g, ""));
  assert.deepEqual(nomes.sort(), [...TABELAS].sort());
  assert.match(bloco[2], /enable row level security/i);
  assert.match(bloco[2], /revoke all on table public\.%I from anon, authenticated/i);
  assert.match(bloco[2], /grant all on table public\.%I to service_role/i);
});

test("índice parcial de transacao_anexo e on conflict iguais (§5.2)", () => {
  const pred = "where deleted_at is null and url like 'comprovantes/%/agente-despesas/real/%'";
  assert.match(
    sql.replace(/\s+/g, " "),
    new RegExp(
      `create unique index if not exists transacao_anexo_agente_despesas_uniq on public\\.transacao_anexo \\(transacao_id, url\\) ${esc(pred)};`,
      "i"
    )
  );
  for (const nome of ["agente_despesas_lancar", "agente_despesas_anexar"]) {
    const corpo = funcao(nome).corpo.replace(/\s+/g, " ");
    assert.ok(
      corpo.includes(`on conflict (transacao_id, url) ${pred} do nothing`),
      `${nome}: on conflict com o mesmo predicado`
    );
  }
});

test("cron.unschedule só dentro de bloco protegido; agendamento da retenção às 06:50 UTC", () => {
  const usos = [...sql.matchAll(/cron\.unschedule/gi)];
  assert.ok(usos.length >= 1);
  const protegidos = [
    ...sql.matchAll(
      /do \$\$ begin perform cron\.unschedule\('agente_despesas_retencao'\); exception when others then null; end \$\$;/gi
    ),
  ];
  assert.equal(protegidos.length, usos.length);
  assert.match(
    sql,
    /select cron\.schedule\('agente_despesas_retencao', '50 6 \* \* \*', \$\$ select public\.agente_despesas_retencao\(\); \$\$\);/
  );
});

test("motivo_ignorada aceita repetida (T24)", () => {
  const m = sql.match(/motivo_ignorada text\s+check \(motivo_ignorada in \(([^)]*)\)\)/i);
  assert.ok(m);
  const valores = m[1].split(",").map((s) => s.trim().replace(/'/g, ""));
  assert.deepEqual(valores, [
    "conversa",
    "comprovante",
    "sem_pedido",
    "audio",
    "eco",
    "formato",
    "repetida",
  ]);
});

test("sem UUID literal, sem chave, sem linha de configuração; termina em select 'ok' as res;", () => {
  assert.doesNotMatch(bruto, /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  assert.doesNotMatch(bruto, /sigo_ad_[A-Za-z0-9_-]{10,}/);
  assert.doesNotMatch(sql, /insert into public\.agente_despesas_config/i);
  assert.match(bruto.trimEnd(), /select 'ok' as res;$/);
});

test("o desfazer (§5.13) derruba cada função com a assinatura certa, o índice e as tabelas", () => {
  for (const nome of TODAS) {
    const f = funcao(nome);
    assert.match(
      desfazer,
      new RegExp(`drop function if exists public\\.${nome}\\(${esc(f.tipos)}\\);`, "i"),
      `${nome}: drop com os tipos ${f.tipos}`
    );
  }
  assert.match(desfazer, /drop index if exists public\.transacao_anexo_agente_despesas_uniq;/);
  for (const t of TABELAS) assert.match(desfazer, new RegExp(`public\\.${t}\\b`));
  assert.match(
    desfazer,
    /do \$\$ begin perform cron\.unschedule\('agente_despesas_retencao'\); exception when others then null; end \$\$;/
  );
  assert.match(desfazer.trimEnd(), /select 'ok' as res;$/);
});

// O banco falso dos testes (teste-banco.ts) recusa coluna fora de ESQUEMAS: cada coluna dali tem de existir de fato
// nas migrações (create table ou add column, sem drop column depois), senão o falso aceitaria o que o PostgREST recusa.
test("ESQUEMAS do banco falso só têm colunas que as migrações criam", async () => {
  const { ESQUEMAS } = await import("./teste-banco.ts");
  const dir = fileURLToPath(new URL("../../migrations/", import.meta.url));
  const arquivos = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((f) => semComentarios(readFileSync(dir + f, "utf8")));
  for (const [tabela, colunas] of Object.entries(ESQUEMAS)) {
    const reais = new Set<string>();
    for (const texto of arquivos) {
      const cria = new RegExp(
        String.raw`create table (?:if not exists )?(?:public\.)?${tabela}\s*\(`,
        "gi"
      );
      for (const m of texto.matchAll(cria)) {
        let i = m.index! + m[0].length;
        const inicio = i;
        for (let nivel = 1; nivel > 0 && i < texto.length; i++)
          nivel += texto[i] === "(" ? 1 : texto[i] === ")" ? -1 : 0;
        let nivel = 0;
        let parte = "";
        for (const ch of texto.slice(inicio, i - 1) + ",") {
          nivel += ch === "(" ? 1 : ch === ")" ? -1 : 0;
          if (ch === "," && nivel === 0) {
            const w = parte.trim().split(/\s+/)[0]?.replace(/"/g, "").toLowerCase();
            if (w && !/^(constraint|primary|unique|foreign|check|exclude)$/.test(w)) reais.add(w);
            parte = "";
          } else parte += ch;
        }
      }
      const altera = new RegExp(
        String.raw`alter table (?:if exists )?(?:only )?(?:public\.)?${tabela}(?![a-z_])([^;]*);`,
        "gi"
      );
      for (const m of texto.matchAll(altera)) {
        for (const a of m[1].matchAll(/add column (?:if not exists )?"?(\w+)"?/gi))
          reais.add(a[1].toLowerCase());
        for (const a of m[1].matchAll(/drop column (?:if exists )?"?(\w+)"?/gi))
          reais.delete(a[1].toLowerCase());
      }
    }
    const fora = colunas.filter((c) => !reais.has(c));
    assert.deepEqual(fora, [], `${tabela}: colunas do falso que as migrações não criam`);
  }
});

// ------------------------------------------------------------------ 0186: o agente cadastra o fornecedor do pedido
// Guarda estática da 0186 (o teste de banco fica em supabase/tests/financeiro/t0186.mjs): o agente só INSERE
// fornecedor (nunca altera nem apaga), dentro da agente_despesas_lancar, com trava por empresa + documento.

const bruto0186 = ler("../../migrations/0186_agente_despesas_fornecedor.sql");
const sql0186 = semComentarios(bruto0186);
const criadas0186 = funcoes(sql0186);
const funcao0186 = (nome: string) => {
  const f = criadas0186.find((x) => x.nome === nome);
  assert.ok(f, `função ${nome} não encontrada na 0186`);
  return f;
};
const AJUDANTE_0186 = "agente_despesas_fornecedor_do_pedido";

test("0186: só a agente_despesas_lancar (mesma assinatura da 0185) e o ajudante do fornecedor", () => {
  assert.deepEqual(criadas0186.map((f) => f.nome).sort(), [
    AJUDANTE_0186,
    "agente_despesas_lancar",
  ]);
  assert.equal(funcao0186("agente_despesas_lancar").tipos, funcao("agente_despesas_lancar").tipos);
  assert.equal(funcao0186(AJUDANTE_0186).tipos, "uuid, jsonb, uuid, integer");
  assert.doesNotMatch(sql0186, /\bdrop\s+function\b/i);
});

test("0186: nenhum UPDATE, DELETE ou ALTER em transação ou fornecedor; o INSERT em fornecedor só no ajudante", () => {
  for (const t of ["transacao_financeira", "transacao_anexo", "fornecedor"]) {
    assert.doesNotMatch(
      sql0186,
      new RegExp(String.raw`\bupdate\s+(public\.)?${t}\b`, "i"),
      `update ${t}`
    );
    assert.doesNotMatch(
      sql0186,
      new RegExp(String.raw`\bdelete\s+from\s+(public\.)?${t}\b`, "i"),
      `delete ${t}`
    );
    assert.doesNotMatch(
      sql0186,
      new RegExp(String.raw`\balter\s+table\s+(if\s+exists\s+)?(public\.)?${t}\b`, "i"),
      `alter ${t}`
    );
  }
  assert.doesNotMatch(sql0186, /\btruncate\b/i);
  assert.doesNotMatch(sql0186, /\bupdate\s+(?:public\.)?\w+\s+set\b/i);
  assert.doesNotMatch(sql0186, /\bdelete\s+from\b/i);
  const insercoes = [...sql0186.matchAll(/insert\s+into\s+(?:public\.)?fornecedor\b/gi)];
  assert.equal(insercoes.length, 1);
  assert.match(funcao0186(AJUDANTE_0186).corpo, /insert\s+into\s+public\.fornecedor\b/i);
  assert.doesNotMatch(
    funcao0186("agente_despesas_lancar").corpo,
    /insert\s+into\s+public\.fornecedor\b/i
  );
});

test("0186: o INSERT da despesa continua único e com os valores fixos da 0185", () => {
  const inserts = [...sql0186.matchAll(/insert\s+into\s+(?:public\.)?transacao_financeira\b/gi)];
  assert.equal(inserts.length, 1);
  const pegar = (corpo: string) =>
    corpo
      .match(
        /insert\s+into\s+public\.transacao_financeira\s*\(([\s\S]*?)\)\s*values\s*\(([\s\S]*?)\)\s*returning/i
      )!
      .slice(1)
      .map((s) => s.replace(/\s+/g, " ").trim());
  assert.deepEqual(
    pegar(funcao0186("agente_despesas_lancar").corpo),
    pegar(funcao("agente_despesas_lancar").corpo)
  );
});

test("0186: nenhuma recusa da 0185 sumiu da agente_despesas_lancar", () => {
  const codigos = (corpo: string) =>
    new Set(
      [...corpo.matchAll(/raise exception '(agente_despesas:[a-z_:%.]+)'/gi)].map((m) => m[1])
    );
  const antes = codigos(funcao("agente_despesas_lancar").corpo);
  const depois = codigos(funcao0186("agente_despesas_lancar").corpo);
  for (const c of antes) assert.ok(depois.has(c), `recusa ${c}`);
  // e as chaves aceitas em p_despesa são as da 0185 mais fornecedor_novo
  assert.match(
    funcao0186("agente_despesas_lancar").corpo,
    /'chave_nfe', 'observacoes', 'fornecedor_novo'\]/
  );
});

test("0186: servidor primeiro, security definer, search_path; a lancar só do service_role; o ajudante de ninguém", () => {
  for (const f of criadas0186) {
    assert.match(f.cabecalho, /security definer/i, `${f.nome}: security definer`);
    assert.match(f.cabecalho, /set search_path = public/i, `${f.nome}: search_path`);
    assert.match(
      f.corpo.replace(/\s+/g, " "),
      /^ ?(declare [\s\S]*?)?begin if not public\.chamador_eh_servidor\(\) then raise exception 'agente_despesas:acesso' using errcode = '42501'; end if;/i,
      `${f.nome}: primeira instrução`
    );
  }
  const lancar = String.raw`public\.agente_despesas_lancar\(${esc(funcao0186("agente_despesas_lancar").tipos)}\)`;
  assert.match(
    sql0186,
    new RegExp(`revoke all on function ${lancar} from public, anon, authenticated;`, "i")
  );
  const grants = [
    ...sql0186.matchAll(new RegExp(`grant execute on function ${lancar} to ([^;]+);`, "gi")),
  ];
  assert.deepEqual(
    grants.map((g) => g[1].trim()),
    ["service_role"]
  );
  const ajud = String.raw`public\.${AJUDANTE_0186}\(${esc(funcao0186(AJUDANTE_0186).tipos)}\)`;
  assert.match(
    sql0186,
    new RegExp(
      `revoke all on function ${ajud} from public, anon, authenticated, service_role;`,
      "i"
    )
  );
  assert.doesNotMatch(sql0186, new RegExp(`grant[^;]*${AJUDANTE_0186}`, "i"));
});

test("0186: trava por empresa + documento antes de procurar e de inserir o fornecedor", () => {
  const corpo = funcao0186(AJUDANTE_0186).corpo;
  const trava = corpo.search(
    /pg_advisory_xact_lock\(hashtextextended\('agente_despesas:fornecedor:' \|\| p_empresa_id::text \|\| ':' \|\| v_documento, 0\)\)/
  );
  assert.ok(trava > 0, "trava");
  assert.ok(trava < corpo.search(/from public\.fornecedor\b/i), "trava antes de procurar");
  assert.ok(
    trava < corpo.search(/insert\s+into\s+public\.fornecedor\b/i),
    "trava antes de inserir"
  );
  assert.match(corpo, /deleted_at is null/);
  assert.match(
    corpo,
    /regexp_replace\(coalesce\(f\.cnpj, ''\), '\[\^0-9\]', '', 'g'\) = v_documento/
  );
});

test("0186: sem UUID literal, sem dado real, termina em select 'ok' as res; o desfazer conhece o ajudante", () => {
  assert.doesNotMatch(bruto0186, /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  assert.doesNotMatch(bruto0186, /(?<!\d)\d{11}(?!\d)|(?<!\d)\d{14}(?!\d)/);
  assert.match(bruto0186.trimEnd(), /select 'ok' as res;$/);
  assert.match(
    desfazer,
    new RegExp(
      String.raw`drop function if exists public\.${AJUDANTE_0186}\(uuid, jsonb, uuid, integer\);`,
      "i"
    )
  );
  // só a 0186: derrubar o ajudante e reaplicar a 0185 (o create or replace devolve a lancar de antes)
  assert.match(ler("../../../tools/desfazer-agente-despesas.sql"), /0186/);
});

// ------------------------------------------------------------------ contrato da camada com o banco (todas as migrações)
// A camada (camada.ts) manda toda RPC de RPCS_AGENTE com `p_empresa_id` injetado, e o PostgREST só acha a função se os
// nomes dos parâmetros batem: sem `p_empresa_id` na assinatura a chamada falha (PGRST202) — no caso da 0192, em
// silêncio, porque é melhor esforço (§7.16).

const migracoes = () => {
  const dir = fileURLToPath(new URL("../../migrations/", import.meta.url));
  return readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((f) => ({ arquivo: f, sql: semComentarios(readFileSync(dir + f, "utf8")) }));
};
/** a última definição de cada função (a que vale depois de aplicadas as migrações em ordem) */
const ultimaDefinicao = (nome: string) => {
  let achada: { arquivo: string; parametros: string } | null = null;
  const re = new RegExp(
    String.raw`create or replace function public\.${nome}\s*\(([\s\S]*?)\)\s*returns\b`,
    "gi"
  );
  for (const m of migracoes())
    for (const d of m.sql.matchAll(re)) achada = { arquivo: m.arquivo, parametros: d[1] };
  return achada;
};
const nomesDe = (parametros: string) =>
  parametros
    .split(",")
    .map((p) => p.trim().split(/\s+/)[0]?.toLowerCase())
    .filter(Boolean);

test("toda RPC da camada recebe p_empresa_id uuid na última migração que a define", async () => {
  const { RPCS_AGENTE } = await import("./camada.ts");
  for (const nome of RPCS_AGENTE) {
    const d = ultimaDefinicao(nome);
    assert.ok(d, `${nome}: nenhuma migração cria a função`);
    assert.match(
      d.parametros,
      /(^|,)\s*p_empresa_id\s+uuid\b/i,
      `${nome} (${d.arquivo}): sem p_empresa_id uuid`
    );
  }
});

test("0192: a resolver_reenviados tem os parâmetros que a função manda; o desfazer e a §5.13 a derrubam com a assinatura dela", () => {
  const nome = "agente_despesas_resolver_reenviados";
  const d = ultimaDefinicao(nome);
  assert.ok(d, "a 0192 cria a função");
  // acoes.ts manda p_lote_id e p_shas; a camada junta o p_empresa_id
  assert.deepEqual(nomesDe(d.parametros).sort(), ["p_empresa_id", "p_lote_id", "p_shas"]);
  const drop = new RegExp(
    String.raw`drop function if exists public\.${nome}\(${esc(tiposDe(d.parametros))}\);`,
    "i"
  );
  assert.match(desfazer, drop, "tools/desfazer-agente-despesas.sql");
  assert.match(
    ler("../../../docs/superpowers/specs/2026-11-26-agente-despesas-whatsapp-design.md"),
    drop,
    "spec §5.13"
  );
});

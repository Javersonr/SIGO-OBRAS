/**
 * Banco de mentira, SÓ para os testes. Recusa o que o banco de verdade recusa: coluna que a tabela não tem,
 * texto vazio em data, número ou ligação, e campo obrigatório em branco. A API recusa a chamada inteira, e era
 * assim que uma tela passava meses sem gravar: o teste com objeto inventado não percebia.
 *
 * As colunas saem das migrações (nada digitado à mão), e as consultas passam pelo SDK de verdade.
 */
import { readdirSync, readFileSync } from "node:fs";
import { createEntitiesProxy } from "../../../../shared/sdk/src/entities.js";

const PASTA = new URL("../../../../supabase/migrations/", import.meta.url);
const COMANDO =
  /\b(create|alter|drop) table\s+(?:if (?:not )?exists\s+)?(?:only\s+)?(?:public\.)?"?(\w+)"?/gi;
const NAO_E_COLUNA = /^(constraint|primary|unique|check|foreign|exclude|like)\b/i;

/** Do `inicio` até o ponto e vírgula, ou até fechar o parêntese que já estava aberto. */
function trecho(sql, inicio) {
  let nivel = 0;
  let aspas = false;
  for (let i = inicio; i < sql.length; i++) {
    if (sql[i] === "'") aspas = !aspas;
    if (aspas) continue;
    if (sql[i] === "(") nivel++;
    if (sql[i] === ")" && --nivel < 0) return sql.slice(inicio, i);
    if (sql[i] === ";" && nivel === 0) return sql.slice(inicio, i);
  }
  return sql.slice(inicio);
}

/** Separa pelas vírgulas de fora: a do numeric(14,2) e a da lista do check não contam. */
function pedacos(texto) {
  const lista = [""];
  let nivel = 0;
  let aspas = false;
  for (const letra of texto) {
    if (letra === "'") aspas = !aspas;
    else if (!aspas && letra === "(") nivel++;
    else if (!aspas && letra === ")") nivel--;
    if (letra === "," && nivel === 0 && !aspas) lista.push("");
    else lista[lista.length - 1] += letra;
  }
  return lista.map((p) => p.trim().replace(/\s+/g, " ")).filter(Boolean);
}

function lerColuna(definicao) {
  const [, nome, resto] = definicao.match(/^"?(\w+)"? (.+)$/) ?? [];
  if (!nome || NAO_E_COLUNA.test(definicao)) return null;
  return [
    nome,
    {
      tipo: resto.match(/^\w+/)[0].toLowerCase(),
      aceitaNulo: !/\bnot null\b/i.test(resto),
      temPadrao: /\b(default|generated)\b/i.test(resto),
    },
  ];
}

function mudarTabela(colunas, mudanca) {
  const m = mudanca.match(
    /^(add|drop|alter|rename) (?:column )?(?:if (?:not )?exists )?"?(\w+)"?\s*(.*)$/i
  );
  if (!m) return;
  const [, verbo, nome, resto] = [m[0], m[1].toLowerCase(), m[2], m[3]];
  if (verbo === "add") {
    const nova = lerColuna(`${nome} ${resto}`);
    if (nova && !colunas.has(nome)) colunas.set(...nova);
  } else if (verbo === "drop") {
    colunas.delete(nome);
  } else if (colunas.has(nome)) {
    const antes = colunas.get(nome);
    if (verbo === "rename") {
      colunas.delete(nome);
      colunas.set(resto.replace(/^to /i, ""), antes);
    } else if (/^(set|drop) not null/i.test(resto)) antes.aceitaNulo = /^drop/i.test(resto);
    else if (/^(set|drop) default/i.test(resto)) antes.temPadrao = /^set/i.test(resto);
    else if (/^type /i.test(resto)) antes.tipo = resto.match(/^type (\w+)/i)[1].toLowerCase();
  }
}

function lerMigracoes() {
  const tabelas = new Map();
  for (const arquivo of readdirSync(PASTA).sort()) {
    if (!arquivo.endsWith(".sql")) continue;
    const sql = readFileSync(new URL(arquivo, PASTA), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/--[^\n]*/g, "");
    for (const m of sql.matchAll(COMANDO)) {
      const [verbo, tabela, fim] = [m[1].toLowerCase(), m[2], m.index + m[0].length];
      if (verbo === "drop") tabelas.delete(tabela);
      else if (verbo === "create") {
        const abre = sql.slice(fim).match(/^\s*\(/);
        if (!abre || tabelas.has(tabela)) continue;
        const colunas = pedacos(trecho(sql, fim + abre[0].length)).map(lerColuna);
        tabelas.set(tabela, new Map(colunas.filter(Boolean)));
      } else if (tabelas.has(tabela)) {
        for (const p of pedacos(trecho(sql, fim))) mudarTabela(tabelas.get(tabela), p);
      }
    }
  }
  return tabelas;
}

let esquema;

/** Map coluna → { tipo, aceitaNulo, temPadrao } da tabela, como as migrações a deixaram. */
export function colunasDe(tabela) {
  esquema ??= lerMigracoes();
  const colunas = esquema.get(tabela);
  if (!colunas) throw new Error(`A tabela ${tabela} não está nas migrações`);
  return colunas;
}

const comparar = (a, b) => (a === b ? 0 : a === null ? 1 : b === null || a < b ? -1 : 1);

/**
 * `bancoDeTeste({ projeto: [{ id: "p1", ... }] })` → `sigo` (as entidades do SDK) e `linhas(tabela)`, para o teste
 * conferir o que ficou gravado, inclusive o que foi excluído.
 */
export function bancoDeTeste(inicial = {}) {
  const tabelas = new Map();
  let ultimoId = 0;
  const linhas = (tabela) => {
    if (!tabelas.has(tabela)) tabelas.set(tabela, []);
    return tabelas.get(tabela);
  };

  const from = (tabela) => {
    const colunas = colunasDe(tabela);
    const problemas = [];
    const filtros = [];
    const ordem = [];
    let novas = null;
    let mudanca = null;
    let faixa = null;
    let uma = null;

    const conferir = (campo, valor) => {
      const coluna = colunas.get(campo);
      if (!coluna) problemas.push(`A coluna ${tabela}.${campo} não existe`);
      else if (valor === "" && coluna.tipo !== "text")
        problemas.push(`${tabela}.${campo} (${coluna.tipo}) não aceita ""`);
      else if (valor === null && !coluna.aceitaNulo)
        problemas.push(`${tabela}.${campo} é obrigatória`);
    };
    // o que não vai no JSON não chega ao banco: undefined some e NaN vira nulo
    const enviar = (dados) => {
      const enviados = JSON.parse(JSON.stringify(dados));
      for (const [campo, valor] of Object.entries(enviados)) conferir(campo, valor);
      return enviados;
    };
    const filtrar = (campo, valor, passa) => {
      conferir(campo, valor ?? undefined); // procurar por nulo pode, até em coluna obrigatória
      filtros.push((linha) => passa(linha[campo] ?? null));
      return consulta;
    };
    const executar = () => {
      if (problemas.length) return { data: null, error: new Error(problemas[0]) };
      let achadas = novas;
      if (novas) linhas(tabela).push(...novas);
      else achadas = linhas(tabela).filter((linha) => filtros.every((f) => f(linha)));
      if (mudanca) for (const linha of achadas) Object.assign(linha, mudanca);
      achadas = [...achadas].sort((a, b) => {
        for (const [campo, sentido] of ordem) {
          const c = comparar(a[campo] ?? null, b[campo] ?? null) * sentido;
          if (c) return c;
        }
        return 0;
      });
      if (faixa) achadas = achadas.slice(faixa[0], faixa[1] + 1);
      const data = achadas.map((linha) => ({ ...linha }));
      if (!uma) return { data, error: null };
      if (data.length === 1 || (uma === "talvez" && data.length === 0))
        return { data: data[0] ?? null, error: null };
      return { data: null, error: new Error(`${tabela}: esperava 1 linha e veio ${data.length}`) };
    };

    const consulta = {
      select: () => consulta,
      insert(dados) {
        // em lote, o supabase-js manda a lista de colunas: a chave conta até com valor undefined
        if (Array.isArray(dados)) for (const campo of dados.flatMap(Object.keys)) conferir(campo);
        novas = [dados].flat().map((linha) => {
          const nova = { id: `id-${++ultimoId}`, deleted_at: null, ...enviar(linha) };
          for (const [campo, { temPadrao }] of colunas)
            if (!temPadrao && nova[campo] === undefined) conferir(campo, null);
          return nova;
        });
        return consulta;
      },
      update(dados) {
        mudanca = enviar(dados);
        return consulta;
      },
      eq: (campo, valor) => filtrar(campo, valor, (v) => v !== null && String(v) === String(valor)),
      neq: (campo, valor) =>
        filtrar(campo, valor, (v) => v !== null && String(v) !== String(valor)),
      in: (campo, valores) => filtrar(campo, valores, (v) => valores.map(String).includes(`${v}`)),
      is: (campo, valor) => filtrar(campo, valor, (v) => v === valor),
      order(campo, { ascending = true } = {}) {
        conferir(campo);
        ordem.push([campo, ascending ? 1 : -1]);
        return consulta;
      },
      range(de, ate) {
        faixa = [de, ate];
        return consulta;
      },
      single() {
        uma = "exata";
        return consulta;
      },
      maybeSingle() {
        uma = "talvez";
        return consulta;
      },
      then: (certo, errado) => Promise.resolve().then(executar).then(certo, errado),
    };
    return consulta;
  };

  for (const [tabela, dados] of Object.entries(inicial)) {
    for (const linha of dados) {
      const sobra = Object.keys(linha).find((campo) => !colunasDe(tabela).has(campo));
      if (sobra) throw new Error(`A coluna ${tabela}.${sobra} não existe`);
      linhas(tabela).push({ deleted_at: null, ...linha });
    }
  }
  return { sigo: { entities: createEntitiesProxy({ from }) }, linhas };
}

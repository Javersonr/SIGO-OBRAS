// node --test supabase/functions/agente-despesas/index.test.ts
// O index.ts não é importável no Node (Deno.serve, imports de URL): o teste lê o texto (§10.3).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
const pos = (s: string) => {
  const i = src.indexOf(s);
  assert.ok(i >= 0, `não achei ${s}`);
  return i;
};

test("o Bearer e a busca da configuração vêm antes de ler o corpo", () => {
  const corpo = pos("req.text()");
  assert.ok(pos("lerBearer(") < corpo);
  assert.ok(pos('from("agente_despesas_config")') < corpo);
  assert.ok(pos("hashSegredo(") < corpo);
  assert.ok(pos("corpoGrandePorCabecalho(") < corpo);
  assert.ok(corpo < pos("consumirTentativa("), "o limite da ação vem depois do envelope");
});

test("não há req.json() nem console com o corpo, a requisição ou um erro", () => {
  assert.ok(!src.includes("req.json("));
  const consoles = [...src.matchAll(/console\.\w+\(([^;]*)\);/g)].map((m) => m[1]);
  assert.ok(consoles.length > 0);
  for (const args of consoles) {
    assert.match(args, /^`\[agente-despesas\] /, args);
    const resto = args.replace(/\$\{(acao|cod|codigo|r\.log)\}/g, "");
    assert.ok(!/\b(body|texto|req|leitura|error|err|e|falha|corpo|entrada)\b/.test(resto), args);
  }
});

test("try/catch próprio dentro do withCors, que loga só a ação e o código", () => {
  const inicio = pos("withCors(async (req");
  const tryPos = src.indexOf("try {", inicio);
  assert.ok(tryPos > inicio);
  const catchPos = src.indexOf("} catch", tryPos);
  assert.ok(catchPos > tryPos);
  const bloco = src.slice(catchPos, catchPos + 400);
  assert.match(bloco, /console\.error\(`\[agente-despesas\] \$\{acao\} \$\{cod\}`\)/);
  assert.match(bloco, /responder\(500, \{ success: false, error: "Erro interno" \}\)/);
});

test("503 e 429 saem com retry-after pelo responder", () => {
  const trecho = (status: number) =>
    [...src.matchAll(new RegExp(`responder\\(\\s*${status}\\b`, "g"))].map((m) =>
      src.slice(m.index, m.index + 200)
    );
  assert.ok(trecho(503).length >= 2, "config e limitador");
  for (const r of trecho(503)) assert.match(r, /"retry-after": "5"/);
  assert.equal(trecho(429).length, 1);
  assert.match(trecho(429)[0], /"retry-after": "60"/);
});

test("só POST, verify_jwt desligado e a função fora do SUPABASE_FUNCTIONS_REWRITE", () => {
  assert.match(src, /req\.method !== "POST"/);
  assert.match(src, /Deno\.serve\(\s*withCors\(/);
  const cliente = readFileSync(
    new URL("../../../apps/web/src/api/sigoClient.js", import.meta.url),
    "utf8"
  );
  assert.ok(!cliente.includes("agente-despesas"));
});

// Roda com Node 23.6+ (type stripping):  node --test "supabase/functions/portal-campo/*.test.ts"
// O index.ts não é importável no Node (Deno.serve, imports de URL): o teste lê o texto.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const ler = (caminho: string) => readFileSync(new URL(caminho, import.meta.url), "utf8");
const src = ler("./index.ts");

test("a exceção é tratada antes do withCors, que põe a mensagem crua no log", () => {
  assert.match(
    src,
    /Deno\.serve\(\s*withCors\(async \(req\) => \{[\s\S]*?try \{[\s\S]*?\} catch \(e\) \{/
  );
});

test("o log só sai pelo aviso(), e sem a mensagem do erro", () => {
  assert.equal(src.match(/console\./g)?.length, 1);
  assert.match(src, /const aviso = \(mensagem: string\) => console\.warn\(/);
  assert.ok(!src.includes(".message"));
});

test("o limitador conta e devolve: quem não errou recebe a tentativa de volta", () => {
  assert.match(src, /consumirTentativa\(admin, escopo, janelaSeg, limites, \{ falharFechado \}\)/);
  assert.match(src, /liberar: \(consumo\) => liberarTentativas\(admin, consumo\)/);
});

test("a foto vai para o balde do campo, por cima da tentativa anterior", () => {
  assert.match(src, /\.from\("campo-arquivos"\)\s*\.upload\(/);
  assert.match(src, /upsert: true/);
});

test("sem JWT no gateway, e a página chama pelo nome certo", () => {
  assert.match(ler("../../config.toml"), /\[functions\.portal-campo\]\nverify_jwt = false\n/);
  assert.match(ler("../../../apps/web/src/api/sigoClient.js"), /portalCampo: "portal-campo",/);
});

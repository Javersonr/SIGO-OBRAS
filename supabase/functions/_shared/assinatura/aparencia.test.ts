import { test } from "node:test";
import assert from "node:assert/strict";
import {
  conteudoDoCarimbo,
  dataCarimbo,
  dataPdf,
  hexUtf16,
  literalWinAnsi,
  tamanhoDoNome,
} from "./aparencia.ts";

const AGORA = new Date("2026-12-15T02:05:09Z"); // 23:05:09 do dia 14 em Brasília

test("datas na hora de Brasília (vira o dia para trás)", () => {
  assert.equal(dataPdf(AGORA), "D:20261214230509-03'00'");
  assert.equal(dataCarimbo(AGORA), "14/12/2026 23:05:09-0300");
});

test("literalWinAnsi: escapa parênteses e barra, acento em octal, o resto vira ?", () => {
  assert.equal(literalWinAnsi("A (b) \\ c"), "A \\(b\\) \\\\ c");
  assert.equal(literalWinAnsi("JOÃO Ç"), "JO\\303O \\307");
  assert.equal(literalWinAnsi("“x” – €"), "\\223x\\224 \\226 \\200");
  assert.equal(literalWinAnsi("日本"), "??");
});

test("hexUtf16 com BOM", () => {
  assert.equal(hexUtf16("Aé"), "<FEFF004100E9>");
});

test("tamanhoDoNome: 9 para nome curto, menor para nome longo, nunca abaixo de 4,5", () => {
  assert.equal(tamanhoDoNome("ANA"), 9);
  const longo = tamanhoDoNome("MARIA APARECIDA DOS SANTOS GONCALVES DE OLIVEIRA");
  assert.ok(longo < 6 && longo > 4.5);
  assert.equal(tamanhoDoNome("X".repeat(500)), 4.5);
});

test("carimbo: quatro linhas, nome em maiúsculas e negrito, só ASCII no fluxo", () => {
  const c = conteudoDoCarimbo({ nome: "João da Silva", quando: "15/12/2026 14:30:12-0300" });
  assert.ok(c.includes("(Documento assinado digitalmente) Tj"));
  assert.ok(c.includes("/F2 9 Tf 0 g 7 23 Td (JO\\303O DA SILVA) Tj"));
  assert.ok(c.includes("(Data: 15/12/2026 14:30:12-0300) Tj"));
  assert.ok(c.includes("(Verifique em https://validar.iti.gov.br) Tj"));
  assert.ok(/^[\x20-\x7e\n]*$/.test(c));
});

// Roda com Node 23.6+ (type stripping):  node --test supabase/functions/_shared/politica-senha.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_BYTES_SENHA, motivoSenhaFraca } from "./politica-senha.ts";

test("motivoSenhaFraca: senha boa passa (null)", () => {
  assert.equal(motivoSenhaFraca("Abcdefg1"), null);
  assert.equal(motivoSenhaFraca("Obra-Nova-2026"), null);
});

test("motivoSenhaFraca: o que não é texto é recusado", () => {
  for (const v of [undefined, null, 12345678, {}, ["Abcdefg1"]]) {
    assert.equal(typeof motivoSenhaFraca(v), "string", String(v));
  }
});

test("motivoSenhaFraca: menos de 8 caracteres (as mensagens atuais continuam)", () => {
  assert.equal(motivoSenhaFraca("Abc1234"), "Senha deve ter ao menos 8 caracteres");
  assert.equal(motivoSenhaFraca(""), "Senha deve ter ao menos 8 caracteres");
});

test("motivoSenhaFraca: exige minúscula, maiúscula e número", () => {
  assert.equal(motivoSenhaFraca("ABCDEFG1"), "Senha precisa de pelo menos 1 letra minúscula");
  assert.equal(motivoSenhaFraca("abcdefg1"), "Senha precisa de pelo menos 1 letra maiúscula");
  assert.equal(motivoSenhaFraca("Abcdefgh!"), "Senha precisa de pelo menos 1 número");
});

test("motivoSenhaFraca: trechos previsíveis, sem diferenciar maiúsculas", () => {
  for (const s of ["Xy12345678", "ABCDEFGHa1", "QwertyuiX1", "PassWord99", "MinhaSENHA1"]) {
    assert.equal(motivoSenhaFraca(s), "Senha muito previsível, escolha outra", s);
  }
});

test("motivoSenhaFraca: no máximo 72 BYTES em UTF-8 (o bcrypt descarta o resto)", () => {
  assert.equal(MAX_BYTES_SENHA, 72);
  const limite = "Aa1" + "x".repeat(69); // 72 bytes
  assert.equal(motivoSenhaFraca(limite), null);
  assert.match(motivoSenhaFraca(limite + "x") ?? "", /72/);
  // acento conta 2 bytes: 37 "ç" + "Aa1" = 77 bytes em 40 caracteres
  const comAcento = "Aa1" + "ç".repeat(37);
  assert.ok(comAcento.length < 72);
  assert.match(motivoSenhaFraca(comAcento) ?? "", /72/);
});

// node --test supabase/functions/_shared/conector/porta.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { mesmoRecurso, naUrlPublica, portaDaRequisicao, RECURSO_DIRETORIO } from "./porta.ts";

const DIRETO = "https://abc.supabase.co/functions/v1/mcp";

test("portaDaRequisicao: só o valor exato do repasse", () => {
  assert.equal(portaDaRequisicao(new Headers({ "x-sigo-porta": "diretorio" })), "diretorio");
  assert.equal(portaDaRequisicao(new Headers({ "x-sigo-porta": "outra" })), "direta");
  assert.equal(portaDaRequisicao(new Headers()), "direta");
});

test("mesmoRecurso: os dois endereços do conector; nenhum outro", () => {
  assert.equal(mesmoRecurso(DIRETO, DIRETO), true);
  assert.equal(mesmoRecurso(`${RECURSO_DIRETORIO}/`, DIRETO), true);
  assert.equal(
    mesmoRecurso("https://api.sigoobras.com.br.evil.test/functions/v1/mcp", DIRETO),
    false
  );
  assert.equal(mesmoRecurso("https://api.sigoobras.com.br/outra", DIRETO), false);
  assert.equal(mesmoRecurso(null, DIRETO), false);
});

test("naUrlPublica: troca só a origem", () => {
  assert.equal(
    naUrlPublica("https://abc.supabase.co/storage/v1/object/upload/sign/b/a%20b.pdf?token=x.y"),
    "https://api.sigoobras.com.br/storage/v1/object/upload/sign/b/a%20b.pdf?token=x.y"
  );
});

// node --test supabase/functions/agente-despesas/acesso.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ACOES,
  corpoGrandePorCabecalho,
  corpoGrandePorTexto,
  lerBearer,
  lerEnvelope,
  LIMITE_CORPO,
  limiteDaAcao,
} from "./acesso.ts";

const CHAVE = "sigo_ad_" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0_-x";

test("Bearer: só sigo_ad_ + 43 caracteres base64url", () => {
  assert.equal(CHAVE.length, 8 + 43);
  assert.equal(lerBearer(`Bearer ${CHAVE}`), CHAVE);
  assert.equal(lerBearer(`Basic ${CHAVE}`), null);
  assert.equal(lerBearer(`Bearer  ${CHAVE}`), null);
  assert.equal(lerBearer(`Bearer ${CHAVE} `), null);
  assert.equal(lerBearer(`bearer ${CHAVE}`), null);
  assert.equal(lerBearer(`Bearer sigo_xx_${CHAVE.slice(8)}`), null);
  assert.equal(lerBearer(`Bearer ${CHAVE}x`), null);
  assert.equal(lerBearer(`Bearer ${CHAVE.slice(0, -1)}`), null);
  assert.equal(lerBearer(`Bearer ${CHAVE.slice(0, -1)}!`), null);
  assert.equal(lerBearer(null), null);
  assert.equal(lerBearer(""), null);
});

test("corpo: 131.072 bytes passa, 131.073 não (cabeçalho e texto, em bytes e não em letras)", () => {
  assert.equal(LIMITE_CORPO, 131072);
  assert.equal(corpoGrandePorCabecalho("131072"), false);
  assert.equal(corpoGrandePorCabecalho("131073"), true);
  assert.equal(corpoGrandePorCabecalho(null), false);
  assert.equal(corpoGrandePorCabecalho("abc"), false);
  assert.equal(corpoGrandePorTexto("a".repeat(131072)), false);
  assert.equal(corpoGrandePorTexto("a".repeat(131073)), true);
  assert.equal(corpoGrandePorTexto("é".repeat(65537)), true); // 2 bytes cada
});

test("envelope: json inválido, versão diferente de 1, ação fora da lista", () => {
  assert.deepEqual(lerEnvelope("{nao json"), { ok: false, status: 400, codigo: "json_invalido" });
  assert.deepEqual(lerEnvelope("[]"), { ok: false, status: 400, codigo: "entrada_invalida" });
  assert.deepEqual(lerEnvelope('{"versao":2,"acao":"estado"}'), {
    ok: false,
    status: 400,
    codigo: "versao",
  });
  assert.deepEqual(lerEnvelope('{"acao":"estado"}'), { ok: false, status: 400, codigo: "versao" });
  assert.deepEqual(lerEnvelope('{"versao":1,"acao":"apagar_tudo"}'), {
    ok: false,
    status: 400,
    codigo: "acao_desconhecida",
  });
  assert.deepEqual(lerEnvelope('{"versao":1}'), {
    ok: false,
    status: 400,
    codigo: "acao_desconhecida",
  });
  const ok = lerEnvelope('{"versao":1,"acao":"estado"}');
  assert.ok(ok.ok);
  assert.equal(ok.acao, "estado");
});

test("limite por hora de cada ação (§6.3) e lista fechada de ações", () => {
  assert.deepEqual(
    ACOES.map((a) => [a, limiteDaAcao(a)]),
    [
      ["estado", 60],
      ["abrir_lote", 120],
      ["ler_item", 240],
      ["concluir_lote", 120],
      ["registrar_edicao", 120],
      ["pendencias", 12],
      ["documentos_aguardando", 240],
      ["buscar_despesas", 240],
      ["ligar_documento", 60],
      ["descartar_documento", 60],
      ["limpeza", 24],
    ]
  );
});

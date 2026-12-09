// node --test supabase/functions/_shared/financeiro/dados-pagamento.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { lerObservacoes, montarObservacoes, type DadosPagamento } from "./dados-pagamento.ts";
import { LINHA_BANCARIA, PIX_EXEMPLO } from "./teste-ajudantes.ts";

const PAG: DadosPagamento = {
  chaves: [
    { tipo: "email", chave: "pix@exemplo.com.br" },
    { tipo: "aleatoria", chave: "123e4567-e89b-12d3-a456-426614174000" },
  ],
  copiaECola: PIX_EXEMPLO,
  linhaDigitavel: LINHA_BANCARIA,
  recebedor: "FORNECEDOR EXEMPLO — CIDADE",
};

test("formato gravado: cabeçalho, rótulos fixos, texto original e fim", () => {
  const obs = montarObservacoes("Lançada pelo agente.", PAG, "texto do pedido\nlinha 2");
  assert.equal(
    obs,
    [
      "Lançada pelo agente.",
      "",
      "=== Dados para pagamento (copiados do pedido, sem alteração) ===",
      "Chave PIX (e-mail): pix@exemplo.com.br",
      "Chave PIX (aleatória): 123e4567-e89b-12d3-a456-426614174000",
      `PIX copia e cola: ${PIX_EXEMPLO}`,
      "Recebedor no código PIX: FORNECEDOR EXEMPLO — CIDADE",
      `Linha digitável: ${LINHA_BANCARIA}`,
      "=== Texto original do pedido ===",
      "texto do pedido",
      "linha 2",
      "=== Fim do pedido ===",
    ].join("\n")
  );
});

test("ida e volta", () => {
  const livre = "Lançada pelo agente em 01/12/2026.";
  const obs = montarObservacoes(livre, PAG, "PIX R$ 150,00\n\nchave pix@exemplo.com.br\n");
  const r = lerObservacoes(obs);
  assert.equal(r.livre, livre);
  assert.deepEqual(r.pagamento, PAG);
  assert.equal(r.textoOriginal, "PIX R$ 150,00\n\nchave pix@exemplo.com.br\n");
});

test("ida e volta: livre vazio, sem pagamento, texto vazio e texto com marcador solto", () => {
  const o1 = montarObservacoes("", null, "só texto");
  assert.ok(o1.startsWith("=== Dados"));
  const r1 = lerObservacoes(o1);
  assert.deepEqual([r1.livre, r1.pagamento, r1.textoOriginal], ["", null, "só texto"]);
  const r2 = lerObservacoes(montarObservacoes("x", PAG, ""));
  assert.equal(r2.textoOriginal, "");
  assert.deepEqual(r2.pagamento, PAG);
  const r3 = lerObservacoes(montarObservacoes("x", PAG, "a\n=== Fim do pedido ===\nb"));
  assert.equal(r3.textoOriginal, "a\n=== Fim do pedido ===\nb");
});

test("livre com um bloco inteiro de outra despesa dentro: vale o último", () => {
  const velho = montarObservacoes(
    "velha",
    {
      chaves: [{ tipo: "cpf", chave: "x" }],
      copiaECola: null,
      linhaDigitavel: null,
      recebedor: null,
    },
    "t1"
  );
  const obs = montarObservacoes(velho, PAG, "t2");
  const r = lerObservacoes(obs);
  assert.equal(r.livre, velho);
  assert.deepEqual(r.pagamento, PAG);
  assert.equal(r.textoOriginal, "t2");
});

test("sem pagamento e sem texto devolve só o livre; texto sem bloco volta igual", () => {
  assert.equal(montarObservacoes("livre  ", null, null), "livre");
  const t = "observação importada\nsegunda linha";
  const r = lerObservacoes(t);
  assert.deepEqual([r.livre, r.pagamento, r.textoOriginal], [t, null, null]);
  assert.equal(montarObservacoes(r.livre, null, null), t);
});

test("\\r\\n e \\r são aceitos", () => {
  const obs = montarObservacoes("livre", PAG, "a\nb").replace(/\n/g, "\r\n");
  const r = lerObservacoes(obs);
  assert.equal(r.livre, "livre");
  assert.deepEqual(r.pagamento, PAG);
  assert.equal(r.textoOriginal, "a\nb");
  const r2 = lerObservacoes("a\rb");
  assert.equal(r2.livre, "a\nb");
});

test("bloco que não termina na linha de fim é só texto livre", () => {
  const obs = montarObservacoes("x", PAG, "t") + "\nrabo";
  const r = lerObservacoes(obs);
  assert.equal(r.pagamento, null);
  assert.equal(r.livre, obs);
});

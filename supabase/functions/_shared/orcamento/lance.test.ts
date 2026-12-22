// node --test supabase/functions/_shared/orcamento/lance.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { aplicarDesconto, resumoOrcamento, type ItemOrcamento } from "./desconto.ts";
import { descontoParaLance, validarLance } from "./lance.ts";

const item = (id: string, quantidade: number, ref: number | null, extra = {}): ItemOrcamento => ({
  id,
  numero: id,
  etapa: false,
  quantidade,
  valor_unitario_ref: ref,
  valor_total: ref === null ? null : Math.round(quantidade * ref * 100) / 100,
  ...extra,
});
/** O total com `pct`, pelas contas da tela (o que o banco vai gravar). */
const totalCom = (itens: ItemOrcamento[], pct: number) => {
  const novos = new Map(aplicarDesconto(itens, pct).map((a) => [a.id, a.valor_total]));
  return resumoOrcamento(
    itens.map((i) => ({ ...i, valor_total: novos.get(i.id) ?? i.valor_total }))
  ).totalProposta;
};
const ITENS = [
  { id: "1", numero: "1", etapa: true },
  item("1.1", 6, 3505.49),
  item("1.2", 125.5, 10.48),
  item("1.3", 333, 7.77),
];

test("descontoParaLance: o menor desconto que não passa do lance, em toda a faixa", () => {
  const cheio = totalCom(ITENS, 0);
  for (let lance = cheio; lance > cheio * 0.02; lance -= 173.37) {
    const alvo = Math.round(lance * 100) / 100;
    const r = descontoParaLance(ITENS, alvo);
    assert.ok(r.ok, String(alvo));
    assert.equal(r.total, totalCom(ITENS, r.pct));
    assert.ok(r.total <= alvo, `${r.total} passou de ${alvo}`);
    if (r.pct > 0) {
      const umAntes = Math.round((r.pct - 0.01) * 100) / 100;
      assert.ok(totalCom(ITENS, umAntes) > alvo, `${umAntes}% já bastava para ${alvo}`);
    }
  }
});

test("descontoParaLance: lance igual ao total de referência é desconto 0, mesmo com centavos cortados no unitário", () => {
  // referência com 4 casas: o unitário da proposta é cortado na 2ª, e o total sem desconto já fica abaixo
  const itens = [item("1.1", 100, 10.4899, { valor_total: 1048.99 })];
  assert.equal(resumoOrcamento(itens).totalReferencia, 1048.99);
  assert.deepEqual(descontoParaLance(itens, 1048.99), { ok: true, pct: 0, total: 1048 });
});

test("descontoParaLance: acima da referência ou abaixo do que o desconto alcança → recusa com o limite", () => {
  const referencia = resumoOrcamento(ITENS).totalReferencia;
  assert.deepEqual(descontoParaLance(ITENS, referencia + 0.01), {
    ok: false,
    motivo: "acima_da_referencia",
    limite: referencia,
  });
  // o item incluído à mão (sem referência) não recebe desconto: o total nunca fica abaixo dele
  const comFixo = [...ITENS, item("1.4", 1, null, { valor_total: 5000 })];
  const r = descontoParaLance(comFixo, 4999);
  assert.deepEqual(r, { ok: false, motivo: "inalcancavel", limite: totalCom(comFixo, 99.99) });
  assert.ok(descontoParaLance(comFixo, 20000).ok);
});

test("validarLance: número ou texto em reais; ambíguo, negativo, zero ou com 3 casas é recusado", () => {
  for (const [entrada, valor] of [
    [12345, 12345],
    [12345.5, 12345.5],
    ["R$ 12.345,50", 12345.5],
    ["12345.5", 12345.5],
    ["1.234.567,89", 1234567.89],
    ["150.000,00", 150000],
  ] as const) {
    assert.deepEqual(validarLance(entrada), { ok: true, valor }, String(entrada));
  }
  // "150.000" pode ser 150 mil (à brasileira) ou 150; "150,000", 150 mil à americana ou 150: não adivinha
  for (const entrada of [
    "150.000",
    "150,000",
    "1500.000",
    "R$ 1.234",
    0,
    -1,
    "0",
    "",
    "abc",
    10.123,
    "10,123",
    NaN,
    {},
  ]) {
    assert.equal(validarLance(entrada).ok, false, String(entrada));
  }
});

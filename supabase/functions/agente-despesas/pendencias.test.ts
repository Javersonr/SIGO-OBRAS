// node --test supabase/functions/agente-despesas/pendencias.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { montarPendencias } from "./pendencias.ts";

const ctx = { geradoEm: "2026-12-07T11:00:03Z", hoje: "2026-12-07", dataCorte: "2026-01-01" };
const itens = (n: number, campo: Record<string, unknown> = {}) =>
  Array.from({ length: n }, (_, i) => ({ transacao_id: "t" + i, ...campo }));

test("corta cada lista no limite e preserva o total; valor_vencido vem do banco", () => {
  const r = montarPendencias(
    {
      vencidas: { total: 7, itens: itens(7, { valor: 10 }) },
      sem_nota_ou_recibo: { total: 3, itens: itens(3) },
      valor_vencido: 70,
    },
    2,
    ctx
  );
  assert.equal(r.listas.vencidas.itens.length, 2);
  assert.equal(r.listas.vencidas.total, 7);
  assert.equal(r.totais.vencidas, 7);
  assert.equal(r.totais.valor_vencido, 70);
  assert.equal(r.listas.sem_nota_ou_recibo.itens.length, 2);
  assert.equal(r.listas.agente_com_falta.total, 0);
  assert.deepEqual(r.listas.documentos_sem_despesa, { total: 0, itens: [] });
  assert.equal(r.data_corte, "2026-01-01");
  assert.equal(r.hoje, "2026-12-07");
  assert.equal(r.gerado_em, ctx.geradoEm);
});

test("ordem dos itens: vencidas por vencimento, pagas e sem nota por data decrescente", () => {
  const r = montarPendencias(
    {
      vencidas: {
        total: 3,
        itens: [
          { data_vencimento: "2026-03-01" },
          { data_vencimento: "2026-01-05" },
          { data_vencimento: "2026-02-01" },
        ],
      },
      pagas_sem_comprovante: {
        total: 2,
        itens: [{ data_pagamento: "2026-03-01" }, { data_pagamento: "2026-05-01" }],
      },
      sem_nota_ou_recibo: { total: 2, itens: [{ data: "2026-03-01" }, { data: "2026-05-01" }] },
    },
    500,
    ctx
  );
  assert.deepEqual(
    r.listas.vencidas.itens.map((i) => i.data_vencimento),
    ["2026-01-05", "2026-02-01", "2026-03-01"]
  );
  assert.deepEqual(
    r.listas.pagas_sem_comprovante.itens.map((i) => i.data_pagamento),
    ["2026-05-01", "2026-03-01"]
  );
  assert.deepEqual(
    r.listas.sem_nota_ou_recibo.itens.map((i) => i.data),
    ["2026-05-01", "2026-03-01"]
  );
});

test("por_projeto ordenado pelo total de pendências, maior primeiro; sem projeto tem nome", () => {
  const r = montarPendencias(
    {
      por_projeto: [
        {
          projeto_id: null,
          projeto_nome: null,
          vencidas: 0,
          valor_vencido: 0,
          pagas_sem_comprovante: 0,
          sem_nota_ou_recibo: 1,
          agente_com_falta: 0,
        },
        {
          projeto_id: "p1",
          projeto_nome: "Obra Exemplo",
          vencidas: 2,
          valor_vencido: 1500,
          pagas_sem_comprovante: 1,
          sem_nota_ou_recibo: 2,
          agente_com_falta: 1,
        },
      ],
    },
    10,
    ctx
  );
  assert.deepEqual(
    r.por_projeto.map((p) => p.projeto_nome),
    ["Obra Exemplo", "Sem projeto"]
  );
  assert.equal(r.por_projeto[0].valor_vencido, 1500);
});

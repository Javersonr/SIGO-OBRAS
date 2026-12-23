import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect, vi } from "vitest";

// As telas recebem os lançamentos prontos: desenho inicial sem DOM. Os lançamentos usam as grafias que o
// sistema grava ("Receita", "Pago", "Realizado"...), que antes ficavam de fora das contas.
vi.hoisted(() => {
  globalThis.window ??= {};
});
vi.mock("@/api/sigoClient", () => ({ sigo: { entities: {} } }));

import ResumoTab from "./ResumoTab";
import ApuracaoResultados from "./ApuracaoResultados";
import ResultadosTab from "../oportunidades/ResultadosTab";

const lancamentos = [
  {
    id: "1",
    tipo: "Receita",
    status: "Pago",
    data: "2026-12-10",
    valor: 1234,
    categoria_nome: "Obra",
  },
  { id: "2", tipo: "Despesa", status: "Realizado", data: "2026-12-11", valor: 234 },
  { id: "3", tipo: "Despesa", status: "Pendente", data_vencimento: "2000-01-01", valor: 77 },
];
const texto = (html) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("telas do Financeiro com grafias misturadas", () => {
  it("Resumo mostra o recebido, o pago e o vencido", () => {
    const t = texto(renderToStaticMarkup(<ResumoTab transacoes={lancamentos} contas={[]} />));
    expect(t).toContain("1.234,00");
    expect(t).toContain("234,00");
    expect(t).toContain("77,00");
  });

  it("Apuração de Resultados mostra receitas, despesas e o lucro", () => {
    const t = texto(
      renderToStaticMarkup(<ApuracaoResultados transacoes={lancamentos} categorias={[]} />)
    );
    expect(t).toContain("1.234,00");
    expect(t).toContain("234,00");
    expect(t).toContain("1.000,00");
    expect(t).toContain("Lucro");
  });

  // Antes a aba buscava por oportunidade_id com o id da OBRA: a consulta voltava vazia e tudo ficava em R$ 0,00.
  it("Resultados da obra usa os lançamentos que a obra já carregou", () => {
    const t = texto(
      renderToStaticMarkup(
        <ResultadosTab transacoes={lancamentos} orcamentoItens={[{ valor_total: 500 }]} />
      )
    );
    expect(t).toContain("1.234,00"); // recebido
    expect(t).toContain("1.000,00"); // realizado: 1.234 - 234
    expect(t).toContain("923,00"); // previsto: 1.234 - 234 - 77
    expect(t).toContain("46.8%"); // 234 de 500 do orçamento
  });

  it("Resultados da obra sem orçamento não mostra porcentagem inválida", () => {
    const t = texto(
      renderToStaticMarkup(<ResultadosTab transacoes={lancamentos} orcamentoItens={[]} />)
    );
    expect(t).not.toMatch(/NaN|Infinity/);
  });
});

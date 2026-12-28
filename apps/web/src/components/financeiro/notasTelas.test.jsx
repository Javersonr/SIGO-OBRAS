import React from "react";
import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.stubGlobal("window", { self: 1, top: 1 });
vi.mock("@/api/sigoClient", () => ({
  sigo: { functions: { invoke: vi.fn() } },
  supabase: { from: vi.fn(), rpc: vi.fn() },
}));

const { default: ConciliarNotas } = await import("./ConciliarNotas");
const { default: PreencherAliquotas } = await import("../contabilidade/PreencherAliquotas");
const { indiceDasNotas, planejarConciliacao } = await import("@/lib/notas-despesas");

const despesa = { id: "a", tipo: "Despesa", status: "em_aberto", valor: 10, data: "2026-03-01" };
const quadro = (notas) =>
  renderToStaticMarkup(
    <ConciliarNotas
      empresaId="e"
      notas={notas}
      transacoes={[despesa]}
      contas={[]}
      categorias={[]}
      soSemNota={false}
      onSoSemNota={() => {}}
    />
  );

describe("quadro das notas nas despesas", () => {
  const indice = indiceDasNotas({});
  const plano = planejarConciliacao({ despesas: [despesa], indice });
  it("conta as despesas sem nota", () => {
    const html = quadro({ dados: { instalada: true, indice }, plano });
    expect(html).toContain("1 despesa(s) sem nota");
    expect(html).not.toContain("0205");
  });
  it("sem a migração no banco, mostra a contagem e não deixa gravar", () => {
    const html = quadro({ dados: { instalada: false, indice }, plano });
    expect(html).toContain("0205");
    expect(html).toContain('disabled=""');
  });
  it("falha de leitura aparece como erro", () => {
    expect(quadro({ erro: "sem internet" })).toContain("sem internet");
  });
});

describe("preencher alíquotas", () => {
  const tela = (regime, gravadas = []) =>
    renderToStaticMarkup(
      <PreencherAliquotas
        empresa={{ id: "e", regime_tributario: regime }}
        gravadas={gravadas}
        aoGravar={() => {}}
      />
    );
  it("oferece as atividades no Lucro Presumido e avisa nos outros regimes", () => {
    expect(tela("Lucro Presumido")).toContain("Indústria de luminárias");
    expect(tela("Simples Nacional")).not.toContain("Indústria de luminárias");
  });
  it("lembra as atividades já preenchidas e mostra os benefícios delas", () => {
    expect(tela("Lucro Presumido", [{ atividade: "locacao_bens" }])).toContain("Súmula Vinculante");
  });
});

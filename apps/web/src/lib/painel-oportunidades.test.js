import { describe, expect, it } from "vitest";
import { bancoDeTeste } from "./banco-de-teste";
import { carregarPainelOportunidades } from "./painel-oportunidades";

const HOJE = new Date(2026, 11, 28, 10); // 28/12/2026
const STATUS = [
  { id: "s1", nome: "Em análise", tipo: "aberto", cor: "#111111" },
  { id: "s2", nome: "Ganho", tipo: "ganho" },
  { id: "s3", nome: "Perdido", tipo: "perdido" },
  { id: "s4", nome: "Nunca usada", tipo: "aberto" },
].map((s) => ({ empresa_id: "e1", ...s }));
const carregar = (oportunidades) =>
  carregarPainelOportunidades(
    bancoDeTeste({
      status_oportunidade: STATUS,
      oportunidade: oportunidades.map((o, i) => ({
        id: `o${i}`,
        empresa_id: "e1",
        nome: `Edital ${i}`,
        ...o,
      })),
    }).sigo,
    "e1",
    HOJE
  );

describe("carregarPainelOportunidades", () => {
  it("potencial e fechado somam o valor estimado", async () => {
    expect(
      await carregar([
        { status_id: "s1", valor_estimado: 1000 },
        { status_id: "s1", valor_estimado: null },
        { status_id: "s2", valor_estimado: 250.5 },
        { status_id: "s3", valor_estimado: 9999 },
      ])
    ).toMatchObject({
      abertas: 2,
      valorTotal: 1000,
      ganhas: 1,
      valorGanho: 250.5,
      perdidas: 1,
      total: 4,
    });
  });

  it("a arquivada sem resultado saiu da disputa: não é potencial. A ganha e a perdida continuam valendo", async () => {
    const painel = await carregar(
      ["s1", "s2", "s3"].flatMap((status_id) => [
        { status_id, valor_estimado: 10, arquivado: false },
        { status_id, valor_estimado: 10, arquivado: true },
      ])
    );
    expect(painel).toMatchObject({
      abertas: 1,
      valorTotal: 10,
      ganhas: 2,
      valorGanho: 20,
      perdidas: 2,
    });
    expect(painel.porStatus).toEqual([
      { name: "Em análise", value: 1, cor: "#111111" },
      { name: "Ganho", value: 2, cor: "#64748b" },
      { name: "Perdido", value: 2, cor: "#64748b" },
    ]);
  });

  it("novas por mês", async () => {
    const { meses } = await carregar(
      ["2026-12-02T15:00:00Z", "2026-11-30T15:00:00Z", "2026-05-10T15:00:00Z"].map(
        (created_at) => ({ status_id: "s1", created_at })
      )
    );
    expect(meses.map((m) => m.count)).toEqual([0, 0, 0, 0, 1, 1]);
  });
});

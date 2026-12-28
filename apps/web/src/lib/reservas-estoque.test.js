import { describe, expect, it } from "vitest";
import { bancoDeTeste } from "./banco-de-teste";
import { agruparReservas, cancelarReserva } from "./reservas-estoque";

const linha = (id, status, grupo_id = "g1") => ({
  id,
  empresa_id: "e1",
  numero: "RES-001",
  grupo_id,
  status,
  quantidade_reservada: 5,
});

describe("agruparReservas", () => {
  it("junta os itens da mesma reserva; a antiga, sem grupo, fica sozinha", () => {
    const grupos = agruparReservas([
      linha("a", "Ativa"),
      linha("b", "Ativa"),
      linha("c", "Ativa", null),
    ]);
    expect(grupos.map((g) => [g.grupo_id, g.itens.map((i) => i.id)])).toEqual([
      ["g1", ["a", "b"]],
      ["c", ["c"]],
    ]);
  });

  it("continua ativa enquanto faltar a baixa de um item", () => {
    const situacao = (...itens) => agruparReservas(itens)[0].status;
    expect(situacao(linha("a", "Utilizada"), linha("b", "Ativa"))).toBe("Ativa");
    expect(situacao(linha("a", "Ativa"), linha("b", "Utilizada"))).toBe("Ativa");
    expect(situacao(linha("a", "Utilizada"), linha("b", "Utilizada"))).toBe("Utilizada");
  });
});

describe("cancelarReserva", () => {
  it("cancela o que está ativo e não mexe no item que já saiu do estoque", async () => {
    const banco = bancoDeTeste({
      reserva_material: [linha("a", "Utilizada"), linha("b", "Ativa"), linha("x", "Ativa", "g2")],
    });
    const [grupo] = agruparReservas(banco.linhas("reserva_material"));
    await cancelarReserva(banco.sigo, grupo);
    expect(banco.linhas("reserva_material").map((r) => [r.id, r.status])).toEqual([
      ["a", "Utilizada"],
      ["b", "Cancelada"],
      ["x", "Ativa"],
    ]);
  });
});

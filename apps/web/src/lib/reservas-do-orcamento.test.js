import { expect, it } from "vitest";
import { bancoDeTeste } from "./banco-de-teste";
import { avisoDaReserva, reservasDoOrcamento } from "./reservas-do-orcamento";

it("reserva também o material que ainda não tem saldo, sem almoxarifado", async () => {
  const { sigo, linhas } = bancoDeTeste({});
  const reservas = reservasDoOrcamento(
    [
      { material_id: "m1", codigo: "C1", descricao: "Cabo", quantidade: 30, unidade: "m" },
      { material_id: "m2", codigo: "P1", descricao: "Poste", quantidade: 2, unidade: "un" },
    ],
    [{ material_id: "m1", almoxarifado_id: "a1", almoxarifado_nome: "Central" }],
    {
      numero: "RES-0001",
      empresa_id: "e1",
      projeto_id: "p1",
      projeto_nome: "Praça",
      data_necessidade: "",
      observacoes: "",
    }
  );
  await sigo.entities.ReservaMaterial.bulkCreate(reservas);
  expect(linhas("reserva_material")).toMatchObject([
    {
      numero: "RES-0001",
      projeto_nome: "Praça",
      material_codigo: "C1",
      material_descricao: "Cabo",
      quantidade_reservada: 30,
      almoxarifado_id: "a1",
      almoxarifado_nome: "Central",
      status: "Ativa",
      data_necessidade: null,
    },
    { material_id: "m2", quantidade_reservada: 2, almoxarifado_id: null },
  ]);
});

it("o aviso conta cada material uma vez", () => {
  expect(avisoDaReserva("RES-0001", 2, 0)).toBe("✅ Reserva RES-0001 criada com 2 item(ns)!");
  expect(avisoDaReserva("RES-0001", 2, 1)).toBe(
    "✅ Reserva RES-0001 criada com 2 item(ns)!\n\n📋 Solicitação de Compra para 1 item(ns) faltante(s) criada!"
  );
});

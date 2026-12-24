import { expect, it } from "vitest";
import { bancoDeTeste } from "./banco-de-teste";
import { registroDoVencimento } from "./vencimento-registro";

const HOJE = new Date(2026, 11, 24, 10); // 24/12/2026
const empresa = { id: "e1", nome: "Empresa Teste" };
const form = {
  titulo: "Alvará",
  tipo: "Alvará",
  data_vencimento: "2027-03-01",
  data_emissao: "",
  alerta_dias: 30,
  observacao: "",
};

it("grava sem a data de emissão, que não é obrigatória na tela", async () => {
  const { sigo, linhas } = bancoDeTeste({});
  const { id } = await sigo.entities.Vencimento.create(registroDoVencimento(form, empresa, HOJE));
  expect(linhas("vencimento")).toMatchObject([
    { titulo: "Alvará", empresa_nome: "Empresa Teste", data_emissao: null, status: "OK" },
  ]);

  // editar: a tela manda de volta a linha inteira que leu do banco
  const [lido] = await sigo.entities.Vencimento.filter({ id });
  const editado = { ...lido, data_vencimento: "2027-01-10", data_emissao: "" };
  await sigo.entities.Vencimento.update(id, registroDoVencimento(editado, empresa, HOJE));
  expect(linhas("vencimento")).toMatchObject([
    { data_vencimento: "2027-01-10", data_emissao: null, status: "A Vencer" },
  ]);
});

it("no dia do vencimento o documento ainda vale; no dia seguinte está vencido", () => {
  const status = (data_vencimento) =>
    registroDoVencimento({ ...form, data_vencimento }, empresa, HOJE).status;
  expect(status("2026-12-23")).toBe("Vencido");
  expect(status("2026-12-24")).toBe("A Vencer");
  expect(status("2027-01-23")).toBe("A Vencer"); // 30 dias
  expect(status("2027-01-24")).toBe("OK");
});

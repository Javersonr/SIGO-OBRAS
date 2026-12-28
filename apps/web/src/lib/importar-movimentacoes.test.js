import { describe, expect, it } from "vitest";
import { bancoDeTeste } from "./banco-de-teste";
import { importarMovimentacoes } from "./importar-movimentacoes";

// uma linha da planilha, como a tela a monta
const linha = (dados) => ({
  material_id: "m1",
  material_codigo: "C10",
  material_descricao: "Cabo 10 mm",
  material_unidade: "m",
  almoxarifado_id: "a1",
  almoxarifado_nome: "Central",
  quantidade: 10,
  valor_unitario: 5,
  projeto_id: null,
  projeto_nome: null,
  observacoes: "",
  ...dados,
});
const nova = (dados) =>
  linha({ material_id: null, material_codigo: "", material_descricao: "Fita", ...dados });

async function importar(linhas, tipo = "Entrada", inicial = {}) {
  const banco = bancoDeTeste(inicial);
  const gravadas = [];
  const erro = await importarMovimentacoes(banco.sigo, linhas, {
    tipo,
    empresaId: "e1",
    usuario: "Pessoa de Teste",
    aoGravar: (l) => gravadas.push(l),
  }).then(
    () => null,
    (e) => e
  );
  const saldos = banco.linhas("estoque_saldo").map((s) => [s.material_id, s.quantidade]);
  return { ...banco, gravadas, erro, saldos };
}
const saldo = (quantidade) => ({
  estoque_saldo: [
    { id: "s1", empresa_id: "e1", material_id: "m1", almoxarifado_id: "a1", quantidade },
  ],
});

describe("importarMovimentacoes", () => {
  it("a referência é uma das que o banco aceita, e a observação diz de onde veio", async () => {
    const { linhas } = await importar([linha(), linha({ observacoes: "sobra da obra" })]);
    // estoque_movimento_referencia_tipo_check não tem "Importação"
    expect(linhas("estoque_movimento")).toMatchObject([
      { referencia_tipo: "Manual", observacoes: "Importado por planilha", valor_total: 50 },
      { referencia_tipo: "Manual", observacoes: "Importado por planilha: sobra da obra" },
    ]);
  });

  it("entrada soma no saldo e saída tira, sem ficar negativo", async () => {
    expect((await importar([linha()], "Entrada", saldo(3))).saldos).toEqual([["m1", 13]]);
    expect((await importar([linha()], "Saída", saldo(30))).saldos).toEqual([["m1", 20]]);
    expect((await importar([linha()], "Saída", saldo(4))).saldos).toEqual([["m1", 0]]);
  });

  it("saída de material que não tem saldo não faz aparecer material", async () => {
    expect((await importar([linha()], "Saída")).saldos).toEqual([["m1", 0]]);
    expect((await importar([linha()], "Entrada")).saldos).toEqual([["m1", 10]]);
  });

  it("material novo em duas linhas é cadastrado uma vez só", async () => {
    const { linhas, saldos } = await importar([nova(), nova({ quantidade: 5 })]);
    expect(linhas("material")).toMatchObject([{ descricao: "Fita", codigo: null, unidade: "m" }]);
    expect(saldos).toEqual([[linhas("material")[0].id, 15]]);
  });

  it("linha recusada para a importação sem mexer no saldo, e as de cima foram avisadas", async () => {
    const [boa, ruim, depois] = [linha(), linha({ projeto_id: "" }), linha({ material_id: "m3" })];
    const { erro, gravadas, saldos, linhas } = await importar([boa, ruim, depois]);
    expect(erro).toBeInstanceOf(Error);
    expect(gravadas).toEqual([boa]);
    expect(saldos).toEqual([["m1", 10]]);
    expect(linhas("estoque_movimento")).toHaveLength(1);
  });
});

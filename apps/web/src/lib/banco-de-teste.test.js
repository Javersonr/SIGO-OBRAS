import { describe, expect, it } from "vitest";
import { bancoDeTeste, colunasDe } from "./banco-de-teste";

const EMPRESA = "00000000-0000-4000-8000-000000000001";

describe("colunasDe: a tabela como as migrações deixaram", () => {
  it("junta as colunas do create table com as dos alter table", () => {
    const colunas = colunasDe("cotacao_resposta");
    expect(colunas.has("item_id")).toBe(true); // 0007
    expect(colunas.has("aprovado")).toBe(true); // 0075
    expect(colunas.has("cotacao_item_id")).toBe(false);
  });

  it("tira a coluna que uma migração apagou", () => {
    expect(colunasDe("reserva_material").has("ordem_producao_id")).toBe(false); // 0087
  });

  it("guarda o tipo e a obrigação de preencher", () => {
    const coluna = (tabela, nome) => colunasDe(tabela).get(nome);
    expect(coluna("pagamento", "data_vencimento")).toEqual({
      tipo: "date",
      aceitaNulo: false,
      temPadrao: false,
    });
    expect(coluna("assinatura", "data_vencimento")).toMatchObject({ aceitaNulo: true });
    expect(coluna("empresa", "conector_claude")).toMatchObject({
      aceitaNulo: false,
      temPadrao: true,
    });
  });

  it("tabela que não existe é erro de quem escreveu o teste", () => {
    expect(() => colunasDe("tabela_inventada")).toThrow("tabela_inventada");
  });
});

describe("bancoDeTeste: recusa o que o banco recusa", () => {
  it("filtrar por coluna que não existe derruba a consulta inteira", async () => {
    const { sigo } = bancoDeTeste();
    for (const ativo of [true, null])
      await expect(sigo.entities.Projeto.filter({ ativo })).rejects.toThrow("projeto.ativo");
  });

  it("gravar coluna que não existe não grava nada", async () => {
    const { sigo, linhas } = bancoDeTeste();
    await expect(
      sigo.entities.Empresa.create({ nome: "Empresa Teste", is_super_admin_empresa: false })
    ).rejects.toThrow("is_super_admin_empresa");
    expect(linhas("empresa")).toEqual([]);
  });

  it("em lote, a coluna que não existe conta mesmo sem valor; sozinha, não vai no pedido", async () => {
    const { sigo, linhas } = bancoDeTeste();
    const projeto = { empresa_id: EMPRESA, nome: "Obra", ativo: undefined };
    await expect(sigo.entities.Projeto.bulkCreate([projeto])).rejects.toThrow("projeto.ativo");
    await sigo.entities.Projeto.create(projeto);
    expect(linhas("projeto")).toHaveLength(1);
  });

  it("texto vazio em ligação, data ou número é recusado; nulo passa", async () => {
    const { sigo, linhas } = bancoDeTeste();
    const reserva = { empresa_id: EMPRESA, quantidade_reservada: 1 };
    for (const vazio of [{ almoxarifado_id: "" }, { data_necessidade: "" }])
      await expect(sigo.entities.ReservaMaterial.create({ ...reserva, ...vazio })).rejects.toThrow(
        '""'
      );
    await sigo.entities.ReservaMaterial.create({ ...reserva, almoxarifado_id: null });
    expect(linhas("reserva_material")).toHaveLength(1);
  });

  it("campo obrigatório em branco é recusado", async () => {
    const { sigo } = bancoDeTeste();
    await expect(
      sigo.entities.Vencimento.create({ empresa_id: EMPRESA, tipo: "ASO", titulo: "Exame" })
    ).rejects.toThrow("data_vencimento");
  });

  it("nulo escrito não vira o valor padrão da coluna: é recusado", async () => {
    const { sigo, linhas } = bancoDeTeste();
    await expect(
      sigo.entities.Empresa.create({ nome: "Empresa Teste", conector_claude: null })
    ).rejects.toThrow("conector_claude");
    await sigo.entities.Empresa.create({ nome: "Empresa Teste" });
    expect(linhas("empresa")).toHaveLength(1);
  });

  it("lista no filtro só com $in: a lista solta não acha nada, como no banco", async () => {
    const { sigo } = bancoDeTeste({
      projeto: [
        { id: "p1", empresa_id: EMPRESA, nome: "Obra A", status_nome: "Em Andamento" },
        { id: "p2", empresa_id: EMPRESA, nome: "Obra B", status_nome: "Concluída" },
      ],
    });
    const nomes = async (status_nome) =>
      (await sigo.entities.Projeto.filter({ status_nome }, "nome")).map((p) => p.nome);
    expect(await nomes(["Em Andamento", "Concluída"])).toEqual([]);
    expect(await nomes({ $in: ["Em Andamento", "Concluída"] })).toEqual(["Obra A", "Obra B"]);
  });

  it("grava, muda, exclui e lê como o SDK de verdade", async () => {
    const { sigo, linhas } = bancoDeTeste();
    const criado = await sigo.entities.Projeto.create({ empresa_id: EMPRESA, nome: "Obra C" });
    await sigo.entities.Projeto.update(criado.id, { nome: "Obra D" });
    expect(await sigo.entities.Projeto.filter({ empresa_id: EMPRESA })).toMatchObject([
      { nome: "Obra D" },
    ]);
    await sigo.entities.Projeto.delete(criado.id);
    expect(await sigo.entities.Projeto.filter({ empresa_id: EMPRESA })).toEqual([]);
    expect(linhas("projeto")).toHaveLength(1);
    await expect(sigo.entities.Projeto.update("outro", { nome: "x" })).rejects.toThrow();
  });
});

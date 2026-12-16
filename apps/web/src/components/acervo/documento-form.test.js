import { describe, it, expect } from "vitest";
import {
  gravarDocumentoAcervo,
  paraForm,
  quantParaForm,
  validarFormAcervo,
} from "./documento-form";

function entidadesFalsas({ falharQuant = false } = {}) {
  const log = [];
  const ent = (nome) => ({
    create: async (d) => {
      log.push([nome, "create", d]);
      if (falharQuant && nome === "AcervoQuantitativo") throw new Error("rls");
      return { id: `${nome}-novo`, ...d };
    },
    update: async (id, d) => {
      log.push([nome, "update", id, d]);
      return { id, ...d };
    },
    delete: async (id) => {
      log.push([nome, "delete", id]);
    },
  });
  return {
    log,
    entities: {
      AcervoAtestado: ent("AcervoAtestado"),
      AcervoQuantitativo: ent("AcervoQuantitativo"),
    },
  };
}

describe("validarFormAcervo", () => {
  it("pede número, contratante ou objeto; valor e descrição válidos", () => {
    expect(validarFormAcervo(paraForm(null), [])).toMatch(/número, o contratante ou o objeto/);
    expect(validarFormAcervo({ ...paraForm(null), objeto: "x", valor: "abc" }, [])).toMatch(
      /Valor/
    );
    const semDescricao = quantParaForm({ quantidade: 3 });
    expect(validarFormAcervo({ ...paraForm(null), objeto: "x" }, [semDescricao])).toMatch(
      /sem descrição/
    );
    expect(validarFormAcervo({ ...paraForm(null), objeto: "x", valor: 12.5 }, [])).toBeNull();
  });
});

describe("gravarDocumentoAcervo", () => {
  it("documento novo: cria o documento e os quantitativos em ordem", async () => {
    const { entities, log } = entidadesFalsas();
    const form = { ...paraForm(null), objeto: "Obra", contratante: "Prefeitura" };
    const linhas = [
      quantParaForm({
        categoria: "poste",
        descricao: "Poste",
        quantidade: 2,
        observacao: "síntese",
      }),
      quantParaForm({ descricao: "", quantidade: "" }),
      quantParaForm({ categoria: "outro", descricao: "Cabo", quantidade: 10 }),
    ];
    const r = await gravarDocumentoAcervo(entities, { empresaId: "e1", form, linhas });
    expect(r.erroQuantitativos).toBeNull();
    expect(r.doc.id).toBe("AcervoAtestado-novo");
    const criados = log.filter(([n, op]) => n === "AcervoQuantitativo" && op === "create");
    expect(criados.map(([, , d]) => [d.descricao, d.ordem, d.atestado_id, d.observacao])).toEqual([
      ["Poste", 1, "AcervoAtestado-novo", "síntese"],
      ["Cabo", 2, "AcervoAtestado-novo", "detalhe"],
    ]);
    expect(log[0][2]).toMatchObject({ empresa_id: "e1", objeto: "Obra" });
  });

  it("documento existente: atualiza só o que mudou e apaga o quantitativo removido", async () => {
    const { entities, log } = entidadesFalsas();
    const documento = { id: "d1", tipo: "cat", objeto: "Obra", contratante: "P" };
    const quantitativos = [
      { id: "q1", categoria: "poste", descricao: "Poste", quantidade: 2, ordem: 1 },
      { id: "q2", categoria: "outro", descricao: "Cabo", quantidade: 5, ordem: 2 },
    ];
    const form = { ...paraForm(documento), objeto: "Obra nova" };
    const linhas = [quantParaForm(quantitativos[0])];
    await gravarDocumentoAcervo(entities, {
      empresaId: "e1",
      documento,
      quantitativos,
      form,
      linhas,
    });
    expect(log).toEqual([
      ["AcervoAtestado", "update", "d1", { objeto: "Obra nova" }],
      ["AcervoQuantitativo", "delete", "q2"],
    ]);
  });

  it("erro nos quantitativos não lança: volta em erroQuantitativos", async () => {
    const { entities } = entidadesFalsas({ falharQuant: true });
    const r = await gravarDocumentoAcervo(entities, {
      empresaId: "e1",
      form: { ...paraForm(null), objeto: "Obra" },
      linhas: [quantParaForm({ descricao: "Poste", quantidade: 1 })],
    });
    expect(r.doc.id).toBe("AcervoAtestado-novo");
    expect(r.erroQuantitativos?.message).toBe("rls");
  });
});

import { describe, expect, it } from "vitest";
import { emailsDosResponsaveis, responsaveisDaTarefa, responsaveisPorEmail } from "./responsaveis";

const PESSOAS = [
  { id: "v-ana", usuario_email: "ana@exemplo.com", nome_completo: "Ana Melo" },
  { id: "v-caio", usuario_email: "caio@exemplo.com", nome_completo: null },
];

describe("responsaveisPorEmail", () => {
  it("quem criou (guardado pelo id) aparece como quem foi escolhido na lista (guardado pelo e-mail)", () => {
    expect(responsaveisPorEmail(["v-ana", "caio@exemplo.com"], PESSOAS)).toEqual([
      "ana@exemplo.com",
      "caio@exemplo.com",
    ]);
  });

  it("a mesma pessoa guardada dos dois jeitos conta uma vez", () => {
    expect(responsaveisPorEmail('["v-ana","ana@exemplo.com"]', PESSOAS)).toEqual([
      "ana@exemplo.com",
    ]);
  });

  it("quem saiu da empresa fica como foi guardado: mexer em outra pessoa não o apaga", () => {
    expect(responsaveisPorEmail(["v-saiu", "saiu@exemplo.com", "v-ana"], PESSOAS)).toEqual([
      "v-saiu",
      "saiu@exemplo.com",
      "ana@exemplo.com",
    ]);
  });

  it("lista vazia ou estragada não quebra", () => {
    expect(responsaveisPorEmail(null, PESSOAS)).toEqual([]);
    expect(responsaveisPorEmail("{}", PESSOAS)).toEqual([]);
  });
});

describe("emailsDosResponsaveis", () => {
  it("só e-mails: o id de quem saiu da empresa fica de fora", () => {
    expect(emailsDosResponsaveis(["v-ana", "v-saiu", "caio@exemplo.com"], PESSOAS)).toEqual([
      "ana@exemplo.com",
      "caio@exemplo.com",
    ]);
    expect(emailsDosResponsaveis([null, ""], PESSOAS)).toEqual([]);
  });
});

describe("responsaveisDaTarefa", () => {
  const TAREFA = {
    responsavel_principal_id: "v-saiu",
    responsavel_principal_nome: "Sávio Saiu",
    responsavel_principal_email: "saiu@exemplo.com",
    responsaveis_ids: ["v-ana", "v-saiu"],
    responsaveis_nomes: '["Ana M.","Sávio Saiu"]',
  };

  it("grava o nome de quem está na lista, ou o e-mail de quem não tem nome", () => {
    const dados = { responsavel_principal_id: "v-ana", responsaveis_ids: ["v-caio"] };
    expect(responsaveisDaTarefa(dados, undefined, PESSOAS)).toEqual({
      responsavel_principal_id: "v-ana",
      responsavel_principal_nome: "Ana Melo",
      responsavel_principal_email: "ana@exemplo.com",
      responsaveis_ids: '["v-caio"]',
      responsaveis_nomes: '["caio@exemplo.com"]',
    });
  });

  it("salvar a tarefa não apaga o nome de quem saiu da empresa, e atualiza o de quem ficou", () => {
    const dados = { responsavel_principal_id: "v-saiu", responsaveis_ids: ["v-saiu", "v-ana"] };
    expect(responsaveisDaTarefa(dados, TAREFA, PESSOAS)).toEqual({
      responsavel_principal_id: "v-saiu",
      responsavel_principal_nome: "Sávio Saiu",
      responsavel_principal_email: "saiu@exemplo.com",
      responsaveis_ids: '["v-saiu","v-ana"]',
      responsaveis_nomes: '["Sávio Saiu","Ana Melo"]',
    });
  });

  it("trocar o responsável não deixa o nome do anterior; sem responsável grava vazio", () => {
    const trocou = responsaveisDaTarefa(
      { responsavel_principal_id: "v-caio", responsaveis_ids: [] },
      TAREFA,
      PESSOAS
    );
    expect(trocou.responsavel_principal_nome).toBe("caio@exemplo.com");
    expect(trocou.responsavel_principal_email).toBe("caio@exemplo.com");

    const nenhum = { responsavel_principal_id: "", responsaveis_ids: [] };
    for (const tarefa of [undefined, TAREFA, { ...TAREFA, responsavel_principal_id: null }]) {
      expect(responsaveisDaTarefa(nenhum, tarefa, PESSOAS)).toEqual({
        responsavel_principal_id: null,
        responsavel_principal_nome: "",
        responsavel_principal_email: "",
        responsaveis_ids: "[]",
        responsaveis_nomes: "[]",
      });
    }
  });
});

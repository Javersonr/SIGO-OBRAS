import { describe, expect, it } from "vitest";
import { bancoDeTeste } from "./banco-de-teste";
import { obrasAbertas } from "./projetos-da-empresa";

describe("obrasAbertas", () => {
  it("traz por nome as obras da empresa, menos as arquivadas, seja qual for o nome do status", async () => {
    const { sigo } = bancoDeTeste({
      projeto: [
        { id: "p1", empresa_id: "e1", nome: "Praça", status_nome: "Execução", arquivado: false },
        { id: "p2", empresa_id: "e1", nome: "Escola", status_nome: "Em Andamento" }, // sem a marca
        {
          id: "p3",
          empresa_id: "e1",
          nome: "Avenida",
          status_nome: "Em Andamento",
          arquivado: true,
        },
        { id: "p4", empresa_id: "e2", nome: "Outra empresa", arquivado: false },
      ],
    });
    expect((await obrasAbertas(sigo, "e1")).map((p) => p.nome)).toEqual(["Escola", "Praça"]);
  });
});

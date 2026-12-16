import { describe, it, expect } from "vitest";
import { lerComIA, LIMITE_IA_BYTES, MSG_IA } from "./leitura-ia";

const invocarCom = (data, erro) => {
  const pedidos = [];
  const invocar = async (nome, payload) => {
    pedidos.push({ nome, payload });
    if (erro) throw erro;
    return { data };
  };
  return { invocar, pedidos };
};

describe("lerComIA", () => {
  it("chama a função com o molde e a referência e devolve a leitura", async () => {
    const { invocar, pedidos } = invocarCom({
      success: true,
      resultado: { tipo: "cat" },
      avisos: ["confira"],
      fraco: false,
    });
    const r = await lerComIA(invocar, { molde: "atestado", ref: "certificados/x/a.pdf" });
    expect(pedidos).toEqual([
      { nome: "lerDocumentoIa", payload: { molde: "atestado", file_ref: "certificados/x/a.pdf" } },
    ]);
    expect(r).toEqual({ ok: true, resultado: { tipo: "cat" }, avisos: ["confira"], fraco: false });
  });

  it("arquivo acima de 15 MB nem chama a função", async () => {
    const { invocar, pedidos } = invocarCom({});
    const r = await lerComIA(invocar, {
      molde: "certidao",
      ref: "r",
      tamanho: LIMITE_IA_BYTES + 1,
    });
    expect(r).toEqual({ ok: false, codigo: "ARQUIVO_GRANDE", mensagem: MSG_IA.grande });
    expect(pedidos).toHaveLength(0);
  });

  it("traduz as falhas da função", async () => {
    const casos = [
      [{ success: false, error: "x", codigo: "COTA_IA" }, "COTA_IA", MSG_IA.cota],
      [{ success: false, error: "x", codigo: "ARQUIVO_GRANDE" }, "ARQUIVO_GRANDE", MSG_IA.grande],
      [
        { success: false, error: "Sem permissão para ler documentos da habilitação." },
        "IA_FALHOU",
        "Sem permissão para ler documentos da habilitação.",
      ],
      [{ success: true }, "IA_FALHOU", MSG_IA.falha],
      [null, "IA_FALHOU", MSG_IA.falha],
    ];
    for (const [data, codigo, mensagem] of casos) {
      const r = await lerComIA(invocarCom(data).invocar, { molde: "certidao", ref: "r" });
      expect(r).toEqual({ ok: false, codigo, mensagem });
    }
    const exc = await lerComIA(invocarCom(null, new Error("rede")).invocar, { molde: "x" });
    expect(exc).toEqual({ ok: false, codigo: "IA_FALHOU", mensagem: MSG_IA.falha });
  });
});

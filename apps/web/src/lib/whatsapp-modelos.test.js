import { describe, it, expect } from "vitest";
import { MODELOS, pedidoDoModelo, tokenDoLink } from "./whatsapp-modelos";

const F = "00000000-0000-4000-8000-000000000001";

describe("pedidoDoModelo", () => {
  it("funcionário em todos os modelos, menos o recibo (fornecedor)", () => {
    for (const tipo of Object.values(MODELOS)) {
      const p = pedidoDoModelo({ tipo, funcionarioId: F, fornecedorId: F, dados: { x: 1 } });
      expect(p.tipo).toBe(tipo);
      expect(p.dados).toEqual({ x: 1 });
      if (tipo === MODELOS.RECIBO_QUITACAO) {
        expect(p).toEqual({ tipo, fornecedor_id: F, dados: { x: 1 } });
      } else {
        expect(p).toEqual({ tipo, funcionario_id: F, dados: { x: 1 } });
      }
    }
  });

  it("sem dados vai objeto vazio", () => {
    expect(pedidoDoModelo({ tipo: MODELOS.TREINAMENTO_AVISO, funcionarioId: F }).dados).toEqual({});
  });
});

describe("tokenDoLink", () => {
  it("tira o token do url_path do recibo-fornecedor (decodificado)", () => {
    expect(tokenDoLink("/ReciboPagamento?token=abc_-1.x%2By")).toBe("abc_-1.x+y");
    expect(tokenDoLink("/ReciboPagamento?token=a.b&outra=1")).toBe("a.b");
  });

  it("sem token: null (o servidor recusa e a tela cai no wa.me)", () => {
    for (const v of [undefined, null, "", "/ReciboPagamento", "/ReciboPagamento?x=1", "?token="]) {
      expect(tokenDoLink(v)).toBeNull();
    }
  });
});

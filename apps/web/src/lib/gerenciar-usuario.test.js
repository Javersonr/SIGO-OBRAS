import { describe, it, expect, vi } from "vitest";
import { enviarPedidoDeUsuario } from "./gerenciar-usuario";

const pedido = { acao: "criar", email: "ana@exemplo.com" };
const duvida = {
  success: false,
  codigo: "CONFIRMAR",
  error: "Este e-mail era de Caio. Continuar?",
};

describe("enviarPedidoDeUsuario", () => {
  it("devolve a resposta sem perguntar quando o servidor não pede confirmação", async () => {
    for (const resposta of [{ success: true }, { success: false, codigo: "JA_CADASTRADO" }]) {
      const chamar = vi.fn(async () => resposta);
      const perguntar = vi.fn();
      expect(await enviarPedidoDeUsuario(chamar, pedido, perguntar)).toBe(resposta);
      expect(chamar).toHaveBeenCalledTimes(1);
      expect(perguntar).not.toHaveBeenCalled();
    }
  });

  it("mostra a pergunta do servidor e repete com confirmar: true", async () => {
    const chamar = vi.fn(async (p) => (p.confirmar ? { success: true } : duvida));
    const perguntar = vi.fn(() => true);
    expect(await enviarPedidoDeUsuario(chamar, pedido, perguntar)).toEqual({ success: true });
    expect(perguntar).toHaveBeenCalledWith(duvida.error);
    expect(chamar).toHaveBeenLastCalledWith({ ...pedido, confirmar: true });
  });

  it("não repete o pedido se a pessoa desistir", async () => {
    const chamar = vi.fn(async () => duvida);
    expect(await enviarPedidoDeUsuario(chamar, pedido, () => false)).toBeNull();
    expect(chamar).toHaveBeenCalledTimes(1);
  });
});

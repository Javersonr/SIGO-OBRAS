import { describe, it, expect } from "vitest";
import { pedidoDeTrocaDoLogin, resultadoDaTroca } from "./login-troca-senha";

describe("pedidoDeTrocaDoLogin", () => {
  it("resposta nova (troca_obrigatoria + token) → passo de senha nova", () => {
    const data = {
      success: true,
      troca_obrigatoria: true,
      must_change_password: true,
      token_troca: "abc.def",
      session: null,
      usuario: { email: "fulano@exemplo.test", nome_completo: "Fulano de Teste" },
    };
    expect(pedidoDeTrocaDoLogin(data)).toEqual({
      token: "abc.def",
      email: "fulano@exemplo.test",
      nome: "Fulano de Teste",
    });
  });

  it("resposta antiga (sessão + must_change_password) NÃO é o passo novo: segue para TrocarSenha", () => {
    const antiga = {
      success: true,
      session: { access_token: "a", refresh_token: "r" },
      usuario: {
        id: "1",
        email: "fulano@exemplo.test",
        empresa_id: "e",
        must_change_password: true,
      },
    };
    expect(pedidoDeTrocaDoLogin(antiga)).toBeNull();
  });

  it("sem token não há passo novo", () => {
    expect(pedidoDeTrocaDoLogin({ success: true, troca_obrigatoria: true })).toBeNull();
    expect(
      pedidoDeTrocaDoLogin({ success: true, troca_obrigatoria: true, token_troca: "" })
    ).toBeNull();
    expect(pedidoDeTrocaDoLogin(null)).toBeNull();
  });
});

describe("resultadoDaTroca", () => {
  it("sucesso", () => {
    expect(resultadoDaTroca({ data: { success: true } })).toEqual({ ok: true });
  });

  it("401 (token vencido ou inválido) → volta ao login com a mensagem do servidor", () => {
    const res = {
      data: { success: false, error: "Pedido de troca inválido ou expirado. Entre novamente." },
      error: { context: { status: 401 } },
    };
    expect(resultadoDaTroca(res)).toEqual({
      ok: false,
      voltarAoLogin: true,
      erro: "Pedido de troca inválido ou expirado. Entre novamente.",
    });
  });

  it("outra recusa (regra, 429, rede) → fica no passo com a mensagem", () => {
    const res = {
      data: { success: false, error: "Senha muito previsível, escolha outra" },
      error: { context: { status: 400 } },
    };
    expect(resultadoDaTroca(res)).toEqual({
      ok: false,
      voltarAoLogin: false,
      erro: "Senha muito previsível, escolha outra",
    });
    expect(resultadoDaTroca({ data: { success: false } })).toEqual({
      ok: false,
      voltarAoLogin: false,
      erro: "Não foi possível salvar a senha nova. Tente de novo.",
    });
  });
});

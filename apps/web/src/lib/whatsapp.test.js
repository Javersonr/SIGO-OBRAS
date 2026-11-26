import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Envio por modelo (Lote 3, E3): o servidor recebe só o modelo, o id do destinatário e os `dados`; o texto da tela
// só serve para o plano B (wa.me, com o WhatsApp de quem clicou). Dados sintéticos.
const { invoke, toast } = vi.hoisted(() => ({
  invoke: vi.fn(),
  toast: { error: vi.fn(), warning: vi.fn(), info: vi.fn(), success: vi.fn() },
}));
vi.mock("@/api/sigoClient", () => ({ sigo: { functions: { invoke } } }));
vi.mock("sonner", () => ({ toast }));

import { dispararModelo } from "./whatsapp";

const F = "00000000-0000-4000-8000-000000000001";
const FORN = "00000000-0000-4000-8000-0000000000f1";
const base = {
  tipo: "treinamento_aviso",
  funcionarioId: F,
  dados: {},
  telefone: "(11) 99999-0000",
  texto: "Mensagem de teste & link",
};

let abrir;
beforeEach(() => {
  invoke.mockReset();
  for (const f of Object.values(toast)) f.mockReset();
  abrir = vi.fn(() => ({}));
  vi.stubGlobal("window", { open: abrir });
});
afterEach(() => vi.unstubAllGlobals());

describe("dispararModelo", () => {
  it("manda o pedido por modelo (sem número e sem texto) e devolve 'evolution'", async () => {
    invoke.mockResolvedValueOnce({ data: { success: true, message: "Mensagem enviada" } });
    await expect(dispararModelo({ ...base, dados: { senha: "ABCD2345" } })).resolves.toBe(
      "evolution"
    );
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("enviarWhatsApp", {
      tipo: "treinamento_aviso",
      funcionario_id: F,
      dados: { senha: "ABCD2345" },
    });
    expect(abrir).not.toHaveBeenCalled();
  });

  it("recibo vai para o fornecedor", async () => {
    invoke.mockResolvedValueOnce({ data: { success: true } });
    await dispararModelo({
      ...base,
      tipo: "recibo_quitacao",
      funcionarioId: undefined,
      fornecedorId: FORN,
      dados: { recibo_id: F, token: "a.b" },
    });
    expect(invoke.mock.calls[0][1]).toEqual({
      tipo: "recibo_quitacao",
      fornecedor_id: FORN,
      dados: { recibo_id: F, token: "a.b" },
    });
  });

  it("sem telefone: null, sem servidor e sem wa.me", async () => {
    await expect(dispararModelo({ ...base, telefone: "" })).resolves.toBeNull();
    await expect(dispararModelo({ ...base, telefone: "não tem" })).resolves.toBeNull();
    expect(invoke).not.toHaveBeenCalled();
    expect(abrir).not.toHaveBeenCalled();
  });

  it("telefone inválido: 'invalido', avisa para corrigir o cadastro e não envia para lugar nenhum", async () => {
    await expect(dispararModelo({ ...base, telefone: "(11) 89999-0000" })).resolves.toBe(
      "invalido"
    );
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(toast.error.mock.calls[0][0]).toMatch(/corrija o cadastro/);
    expect(invoke).not.toHaveBeenCalled();
    expect(abrir).not.toHaveBeenCalled();
  });

  it("canal não configurado: cai no wa.me com o texto da tela e diz o motivo", async () => {
    invoke.mockResolvedValueOnce({
      data: { success: false, error: "EVOLUTION_NAO_CONFIGURADA" },
    });
    await expect(dispararModelo(base)).resolves.toBe("wa.me");
    expect(abrir).toHaveBeenCalledWith(
      `https://wa.me/5511999990000?text=${encodeURIComponent(base.texto)}`,
      "_blank"
    );
    expect(toast.warning.mock.calls[0][0]).toBe(
      "Envio automático falhou (canal automático não configurado). Abrimos o WhatsApp para você enviar."
    );
  });

  it("servidor recusa (404, SEM_TELEFONE, formato antigo...): cai no wa.me com o motivo do servidor", async () => {
    invoke.mockResolvedValueOnce({
      data: { success: false, error: "Registro não encontrado", codigo: "NAO_ENCONTRADO" },
      error: { context: { status: 404 } },
    });
    await expect(dispararModelo(base)).resolves.toBe("wa.me");
    expect(toast.warning.mock.calls[0][0]).toMatch(
      /^Envio automático falhou \(Registro não encontrado\)\./
    );
  });

  // M2 da revisão final: a mensagem leva a senha que o servidor acabou de dizer que não vale (ou vai a quem não
  // tem acesso): o wa.me entregaria uma senha morta. Não abre; mostra o motivo do servidor.
  for (const [codigo, status, error] of [
    [
      "CREDENCIAIS_INVALIDAS",
      400,
      "As credenciais da mensagem não conferem: gere a senha provisória de novo",
    ],
    ["SEM_ACESSO", 409, "O funcionário não tem acesso ao portal"],
  ]) {
    it(`servidor recusa com ${codigo}: NÃO abre o wa.me, mostra o motivo e devolve 'recusado'`, async () => {
      invoke.mockResolvedValueOnce({
        data: { success: false, error, codigo },
        error: { context: { status } },
      });
      await expect(
        dispararModelo({ ...base, tipo: "portal_credenciais", dados: { senha: "ABCD2345" } })
      ).resolves.toBe("recusado");
      expect(abrir).not.toHaveBeenCalled();
      expect(toast.warning).not.toHaveBeenCalled();
      expect(toast.error).toHaveBeenCalledTimes(1);
      expect(toast.error.mock.calls[0][0]).toBe(`Mensagem não enviada: ${error}`);
    });
  }

  it("recusa sem texto do servidor ainda explica (não abre o wa.me)", async () => {
    invoke.mockResolvedValueOnce({ data: { success: false, codigo: "SEM_ACESSO" } });
    await expect(dispararModelo(base)).resolves.toBe("recusado");
    expect(abrir).not.toHaveBeenCalled();
    expect(toast.error.mock.calls[0][0]).toBe(
      "Mensagem não enviada: o servidor recusou a mensagem."
    );
  });

  it("os outros códigos seguem caindo no wa.me (SEM_TELEFONE, LIMITE, 503, 502, FORMATO_ANTIGO)", async () => {
    for (const data of [
      {
        success: false,
        error: "Destinatário sem telefone válido no cadastro",
        codigo: "SEM_TELEFONE",
      },
      { success: false, error: "Limite de mensagens", codigo: "LIMITE" },
      { success: false, error: "Envio automático indisponível no momento" },
      { success: false, error: "Falha no envio: Evolution 500" },
      { success: false, error: "Formato antigo", codigo: "FORMATO_ANTIGO" },
    ]) {
      invoke.mockResolvedValueOnce({ data });
      await expect(dispararModelo(base)).resolves.toBe("wa.me");
    }
    expect(abrir).toHaveBeenCalledTimes(5);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("o invoke lançou: também cai no wa.me", async () => {
    invoke.mockRejectedValueOnce(new Error("rede"));
    await expect(dispararModelo(base)).resolves.toBe("wa.me");
    expect(toast.warning.mock.calls[0][0]).toMatch(/\(rede\)/);
  });

  it("janela bloqueada pelo navegador: aviso fixo com o botão que abre o WhatsApp", async () => {
    invoke.mockResolvedValueOnce({ data: { success: false, error: "" } });
    abrir.mockReturnValueOnce(null);
    await expect(dispararModelo(base)).resolves.toBe("wa.me");
    const [texto, opcoes] = toast.warning.mock.calls[0];
    expect(texto).toBe("Envio automático falhou. O navegador bloqueou a janela do WhatsApp.");
    expect(opcoes.duration).toBe(Infinity);
    opcoes.action.onClick();
    expect(abrir).toHaveBeenCalledTimes(2);
  });
});

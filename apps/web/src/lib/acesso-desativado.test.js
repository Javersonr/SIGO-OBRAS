import { describe, it, expect } from "vitest";
import {
  AVISO_ACESSO_DESATIVADO,
  AVISO_SESSAO_TERMINOU,
  CHAVE_AVISO_LOGIN,
  deveIrParaLogin,
  deveTratarRecusa,
  ehRecusaDeAcesso,
  guardarAvisoDoLogin,
  lerAvisoDoLogin,
  apagarAvisoDoLogin,
  temIdentidadeInterna,
} from "./acesso-desativado";

// corpo que a guarda da 0182 devolve (PostgREST, HTTP 403)
const RECUSA = {
  code: "PT403",
  message: "SIGO_ACESSO_DESATIVADO",
  details: "SEM_VINCULO",
  hint: "Seu acesso foi desativado ou alterado. Entre novamente.",
};

/** sessionStorage falso (Vitest roda em node, sem DOM). */
function armazenamento(inicial = {}) {
  const dados = { ...inicial };
  return {
    dados,
    getItem: (k) => (k in dados ? dados[k] : null),
    setItem: (k, v) => {
      dados[k] = String(v);
    },
    removeItem: (k) => {
      delete dados[k];
    },
  };
}

describe("ehRecusaDeAcesso", () => {
  it("só a recusa da guarda: 403 + PT403 + SIGO_ACESSO_DESATIVADO", () => {
    expect(ehRecusaDeAcesso(403, RECUSA)).toBe(true);
    expect(ehRecusaDeAcesso(403, { ...RECUSA, details: "USUARIO_INATIVO" })).toBe(true);
  });

  it("403 comum de RLS ou de permissão não é a recusa", () => {
    expect(ehRecusaDeAcesso(403, { code: "42501", message: "permission denied for table x" })).toBe(
      false
    );
    expect(
      ehRecusaDeAcesso(403, {
        code: "42501",
        message: 'new row violates row-level security policy for table "x"',
      })
    ).toBe(false);
    expect(ehRecusaDeAcesso(403, { code: "PT403", message: "outra coisa" })).toBe(false);
    expect(ehRecusaDeAcesso(403, { message: "SIGO_ACESSO_DESATIVADO" })).toBe(false);
  });

  it("outro status ou corpo inválido não é a recusa", () => {
    expect(ehRecusaDeAcesso(401, RECUSA)).toBe(false);
    expect(ehRecusaDeAcesso(400, RECUSA)).toBe(false);
    expect(ehRecusaDeAcesso("403", RECUSA)).toBe(false);
    expect(ehRecusaDeAcesso(403, null)).toBe(false);
    expect(ehRecusaDeAcesso(403, "SIGO_ACESSO_DESATIVADO")).toBe(false);
    expect(ehRecusaDeAcesso(403, [RECUSA])).toBe(false);
  });
});

describe("deveTratarRecusa", () => {
  it("trata a recusa fora de página pública, uma vez só", () => {
    expect(
      deveTratarRecusa({ status: 403, corpo: RECUSA, paginaPublica: false, jaTratando: false })
    ).toBe(true);
    expect(
      deveTratarRecusa({ status: 403, corpo: RECUSA, paginaPublica: false, jaTratando: true })
    ).toBe(false);
  });

  it("não age em página pública nem nos portais", () => {
    expect(
      deveTratarRecusa({ status: 403, corpo: RECUSA, paginaPublica: true, jaTratando: false })
    ).toBe(false);
  });

  it("não age em 403 comum", () => {
    expect(
      deveTratarRecusa({
        status: 403,
        corpo: { code: "42501", message: "permission denied" },
        paginaPublica: false,
        jaTratando: false,
      })
    ).toBe(false);
  });
});

describe("deveIrParaLogin", () => {
  const base = {
    evento: "SIGNED_OUT",
    temIdentidade: true,
    paginaPublica: false,
    logoutProprio: false,
  };

  it("SIGNED_OUT vindo de fora (servidor ou outra aba), com identidade interna, fora de página pública", () => {
    expect(deveIrParaLogin(base)).toBe(true);
  });

  it("logout do próprio app: não", () => {
    expect(deveIrParaLogin({ ...base, logoutProprio: true })).toBe(false);
  });

  it("sem identidade interna na aba: não", () => {
    expect(deveIrParaLogin({ ...base, temIdentidade: false })).toBe(false);
  });

  it("página pública ou portal: não", () => {
    expect(deveIrParaLogin({ ...base, paginaPublica: true })).toBe(false);
  });

  it("outros eventos: não", () => {
    for (const evento of [
      "INITIAL_SESSION",
      "SIGNED_IN",
      "TOKEN_REFRESHED",
      "USER_UPDATED",
      "PASSWORD_RECOVERY",
      undefined,
    ]) {
      expect(deveIrParaLogin({ ...base, evento })).toBe(false);
    }
  });
});

describe("temIdentidadeInterna", () => {
  const interno = { id: "u1", email: "fulano@exemplo.test", empresa_id: "e1", perfil: "Gestor" };

  it("usuário interno com id, e-mail e empresa", () => {
    expect(temIdentidadeInterna(JSON.stringify(interno))).toBe(true);
    expect(temIdentidadeInterna(JSON.stringify({ usuario: interno }))).toBe(true);
  });

  it("portais (fornecedor, cliente) não são identidade interna", () => {
    expect(
      temIdentidadeInterna(
        JSON.stringify({ ...interno, perfil: "Fornecedor", fornecedor_id: "f1" })
      )
    ).toBe(false);
    expect(temIdentidadeInterna(JSON.stringify({ ...interno, fornecedor_id: "f1" }))).toBe(false);
    expect(temIdentidadeInterna(JSON.stringify({ ...interno, perfil: "Cliente" }))).toBe(false);
  });

  it("vazio, corrompido ou incompleto: não", () => {
    expect(temIdentidadeInterna(null)).toBe(false);
    expect(temIdentidadeInterna("")).toBe(false);
    expect(temIdentidadeInterna("{nao-e-json")).toBe(false);
    expect(temIdentidadeInterna(JSON.stringify({ id: "u1", email: "x@exemplo.test" }))).toBe(false);
    expect(temIdentidadeInterna("null")).toBe(false);
  });
});

describe("aviso da página de login", () => {
  it("guarda pelo código e lê o texto exato", () => {
    const s = armazenamento();
    guardarAvisoDoLogin(s, "acesso_desativado");
    expect(s.dados[CHAVE_AVISO_LOGIN]).toBe("acesso_desativado");
    expect(lerAvisoDoLogin(s)).toBe(AVISO_ACESSO_DESATIVADO);
    expect(AVISO_ACESSO_DESATIVADO).toBe("Seu acesso foi desativado ou alterado. Entre novamente.");

    guardarAvisoDoLogin(s, "sessao_terminou");
    expect(lerAvisoDoLogin(s)).toBe(AVISO_SESSAO_TERMINOU);
    expect(AVISO_SESSAO_TERMINOU).toBe("Sua sessão terminou. Entre novamente.");
  });

  it("ler não apaga (o React pode chamar o inicializador duas vezes); apagar some com ele", () => {
    const s = armazenamento();
    guardarAvisoDoLogin(s, "sessao_terminou");
    expect(lerAvisoDoLogin(s)).toBe(AVISO_SESSAO_TERMINOU);
    expect(lerAvisoDoLogin(s)).toBe(AVISO_SESSAO_TERMINOU);
    apagarAvisoDoLogin(s);
    expect(lerAvisoDoLogin(s)).toBe(null);
  });

  it("valor desconhecido na chave não vira texto na tela", () => {
    const s = armazenamento({ [CHAVE_AVISO_LOGIN]: "<b>qualquer coisa</b>" });
    expect(lerAvisoDoLogin(s)).toBe(null);
    guardarAvisoDoLogin(s, "inventado");
    expect(lerAvisoDoLogin(s)).toBe(null);
  });

  it("armazenamento indisponível não quebra", () => {
    const quebrado = {
      getItem: () => {
        throw new Error("bloqueado");
      },
      setItem: () => {
        throw new Error("bloqueado");
      },
      removeItem: () => {
        throw new Error("bloqueado");
      },
    };
    expect(() => guardarAvisoDoLogin(quebrado, "sessao_terminou")).not.toThrow();
    expect(lerAvisoDoLogin(quebrado)).toBe(null);
    expect(() => apagarAvisoDoLogin(quebrado)).not.toThrow();
    expect(lerAvisoDoLogin(null)).toBe(null);
  });
});

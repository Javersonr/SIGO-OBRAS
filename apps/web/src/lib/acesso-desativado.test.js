import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import {
  AVISO_ACESSO_DESATIVADO,
  AVISO_SESSAO_TERMINOU,
  CHAVE_AVISO_LOGIN,
  ESPERA_MAX_ENCERRAR_MS,
  criarFetchComGuarda,
  criarLevarAoLogin,
  criarTravaDeTroca,
  dadosDoToken,
  deveIrParaLogin,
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

/** Token como o do Auth: três partes, a do meio em base64url. */
const token = (pessoa, sessao, empresa) => {
  const carga = { sub: pessoa, session_id: sessao, app_metadata: { empresa_id: empresa } };
  return `x.${Buffer.from(JSON.stringify(carga)).toString("base64url")}.y`;
};

describe("dadosDoToken", () => {
  it("lê pessoa, sessão e empresa, com ou sem o Bearer na frente", () => {
    const dados = { pessoa: "p1", sessao: "s1", empresa: "e1" };
    expect(dadosDoToken(token("p1", "s1", "e1"))).toEqual(dados);
    expect(dadosDoToken(`Bearer ${token("p1", "s1", "e1")}`)).toEqual(dados);
  });

  it("chave que não é token, vazio ou corrompido: nada", () => {
    for (const t of ["sb_publishable_abc", "", null, undefined, "a.@@@.c"]) {
      expect(dadosDoToken(t)).toEqual({});
    }
  });
});

describe("criarFetchComGuarda (o pedido que o banco recusa)", () => {
  const ENCERRADA = { ...RECUSA, details: "SESSAO_ENCERRADA" };
  const ANTIGA = token("p1", "antiga", "e1");
  const NOVA = token("p1", "nova", "e1");
  let encerradas, atual, avisos, enviados, troca;

  /** O banco: recusa as sessões encerradas; HEAD responde sem corpo, como o PostgREST. */
  const banco = async (url, opcoes) => {
    const enviado = new Headers(opcoes?.headers).get("Authorization")?.replace("Bearer ", "");
    enviados.push([opcoes?.method ?? "GET", dadosDoToken(enviado).sessao, opcoes?.body]);
    const recusa = encerradas[dadosDoToken(enviado).sessao];
    if (recusa) {
      const corpo = opcoes?.method === "HEAD" ? null : JSON.stringify(recusa);
      return new Response(corpo, { status: 403 });
    }
    return new Response(JSON.stringify([{ id: 1 }]), { status: 200 });
  };
  const pedir = (metodo, enviado = ANTIGA, body = undefined) =>
    criarFetchComGuarda({
      buscar: banco,
      tokenAtual: async () => atual,
      semTrocaEmAndamento: () => troca,
      aoPerderAcesso: (codigo) => avisos.push(codigo),
    })("http://banco/rest/v1/obra", {
      method: metodo,
      headers: { Authorization: `Bearer ${enviado}` },
      body,
    });

  beforeEach(() => {
    encerradas = { antiga: ENCERRADA };
    atual = ANTIGA;
    avisos = [];
    enviados = [];
    troca = Promise.resolve();
  });

  it("resposta que não é a recusa passa como veio, e o pedido também", async () => {
    encerradas = {};
    const semPermissao = new Response('{"code":"42501"}', { status: 403 });
    const recebidos = [];
    const buscar = criarFetchComGuarda({
      buscar: async (...pedido) => {
        recebidos.push(pedido);
        return semPermissao;
      },
    });
    const opcoes = { method: "POST", headers: { a: "b" } };
    expect(await buscar("http://x", opcoes)).toBe(semPermissao);
    expect(await semPermissao.json()).toEqual({ code: "42501" }); // o corpo segue inteiro
    expect(recebidos).toEqual([["http://x", opcoes]]);
    expect((await pedir("GET")).status).toBe(200);
    expect(avisos).toEqual([]);
  });

  it("a sessão do pedido ainda é a atual: acabou mesmo, vai ao login com o motivo", async () => {
    const resposta = await pedir("GET");
    expect(avisos).toEqual(["sessao_terminou"]);
    expect(resposta.status).toBe(403);
    expect((await resposta.json()).message).toBe(AVISO_SESSAO_TERMINOU);

    encerradas = { antiga: RECUSA };
    expect((await (await pedir("GET")).json()).message).toBe(AVISO_ACESSO_DESATIVADO);
    expect(avisos).toEqual(["sessao_terminou", "acesso_desativado"]);
    expect(enviados).toHaveLength(2); // nenhum pedido refeito
  });

  it("token antigo, sem o número da sessão: vai ao login", async () => {
    atual = token("p1", undefined, "e1");
    encerradas = { undefined: RECUSA };
    await pedir("GET", atual);
    expect(avisos).toEqual(["acesso_desativado"]);
  });

  it("a senha mudou neste navegador: espera a sessão nova e refaz, inclusive a gravação", async () => {
    let terminar;
    troca = new Promise((ok) => (terminar = ok));
    const gravacao = pedir("PATCH", ANTIGA, '{"nome":"Obra"}');
    await new Promise((ok) => setTimeout(ok, 20));
    expect(enviados).toHaveLength(1); // a troca não terminou: ninguém decide nada
    atual = NOVA;
    terminar();
    expect((await gravacao).status).toBe(200);
    expect(enviados).toEqual([
      ["PATCH", "antiga", '{"nome":"Obra"}'],
      ["PATCH", "nova", '{"nome":"Obra"}'],
    ]);
    expect(avisos).toEqual([]);
  });

  it("a contagem (HEAD) vem sem corpo: pergunta o motivo e refaz como contagem", async () => {
    atual = NOVA;
    expect((await pedir("HEAD")).status).toBe(200);
    expect(enviados.map(([metodo, sessao]) => [metodo, sessao])).toEqual([
      ["HEAD", "antiga"],
      ["GET", "antiga"],
      ["HEAD", "nova"],
    ]);
  });

  it("a empresa mudou: leitura é refeita, gravação não (a tela que pediu era da outra)", async () => {
    atual = token("p1", "nova", "e2");
    expect((await pedir("GET")).status).toBe(200);
    const gravacao = await pedir("POST");
    expect(gravacao.status).toBe(403);
    expect((await gravacao.json()).message).toContain("Isto não foi feito");
    expect(enviados.map(([metodo, sessao]) => [metodo, sessao])).toEqual([
      ["GET", "antiga"],
      ["GET", "nova"],
      ["POST", "antiga"],
    ]);
    expect(avisos).toEqual([]);
  });

  it("outra pessoa entrou neste navegador: nada é refeito com o acesso dela", async () => {
    atual = token("p2", "nova", "e1");
    expect((await pedir("GET")).status).toBe(403);
    expect(enviados).toHaveLength(1);
    expect(avisos).toEqual([]);
  });

  it("logout no meio do caminho: recusa sem aviso (quem leva ao login é o SIGNED_OUT)", async () => {
    atual = undefined;
    expect((await pedir("GET")).status).toBe(403);
    expect(avisos).toEqual([]);
  });

  it("a sessão nova também encerrada: vai ao login, sem repetir para sempre", async () => {
    atual = NOVA;
    encerradas.nova = ENCERRADA;
    await pedir("GET");
    expect(enviados).toHaveLength(2);
    expect(avisos).toEqual(["sessao_terminou"]);
  });
});

describe("criarTravaDeTroca", () => {
  afterEach(() => vi.useRealTimers());

  /**
   * A parte do navigator.locks que o site usa: um de cada vez, na ordem de chegada; o sinal só vale para quem espera;
   * com `ifAvailable` ninguém espera, e quem chega com a trava ocupada recebe `null` no lugar dela.
   */
  function travas() {
    const fila = new Set();
    return {
      async request(_nome, { signal, ifAvailable }, fazer) {
        const anteriores = [...fila];
        if (ifAvailable && anteriores.length) return fazer(null);
        const vez = new Promise((ok, falhar) => {
          signal?.addEventListener("abort", () => falhar(signal.reason));
          Promise.allSettled(anteriores).then(() => signal?.aborted || ok({}));
        }).then(fazer);
        fila.add(vez);
        return vez.finally(() => fila.delete(vez));
      },
    };
  }
  const demora = (ms) => new Promise((ok) => setTimeout(ok, ms));

  it("quem espera só segue quando a troca termina; a troca devolve o resultado dela", async () => {
    const { trocando, semTrocaEmAndamento } = criarTravaDeTroca(travas());
    const passos = [];
    const troca = trocando(async () => {
      await demora(20);
      passos.push("trocou");
      return "sessão nova";
    });
    await semTrocaEmAndamento();
    passos.push("seguiu");
    expect(await troca).toBe("sessão nova");
    expect(passos).toEqual(["trocou", "seguiu"]);
  });

  it("clique duplo: a segunda troca só começa quando a primeira termina, mesmo que ela falhe", async () => {
    const { trocando } = criarTravaDeTroca(travas());
    const passos = [];
    const trocar = (qual, fim) =>
      trocando(async () => {
        passos.push(`${qual} começou`);
        await demora(20);
        passos.push(`${qual} terminou`);
        return fim();
      });
    const primeira = trocar("primeira", () => Promise.reject(new Error("recusada")));
    const segunda = trocar("segunda", () => "sessão nova");
    await expect(primeira).rejects.toThrow("recusada");
    expect(await segunda).toBe("sessão nova");
    expect(passos).toEqual([
      "primeira começou",
      "primeira terminou",
      "segunda começou",
      "segunda terminou",
    ]);
  });

  it("troca que não termina: quem espera segue depois de 15 segundos, e a troca nova é feita uma vez só", async () => {
    vi.useFakeTimers();
    const { trocando, semTrocaEmAndamento } = criarTravaDeTroca(travas());
    trocando(() => new Promise(() => {}));
    const seguiu = vi.fn();
    const trocar = vi.fn(async () => "sessão nova");
    semTrocaEmAndamento().then(seguiu);
    const segunda = trocando(trocar);
    await vi.advanceTimersByTimeAsync(14_900);
    expect(seguiu).not.toHaveBeenCalled();
    expect(trocar).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(seguiu).toHaveBeenCalledOnce();
    expect(await segunda).toBe("sessão nova");
    expect(trocar).toHaveBeenCalledOnce();
  });

  it("pela mesma troca presa só se espera uma vez; quando ela termina, a espera volta a valer", async () => {
    vi.useFakeTimers();
    const { trocando, semTrocaEmAndamento } = criarTravaDeTroca(travas());
    let responder;
    trocando(() => new Promise((ok) => (responder = ok)));
    const entrada = vi.fn(async () => "sessão nova");
    semTrocaEmAndamento();
    await vi.advanceTimersByTimeAsync(15_100);
    // o login, logo depois: nem o pedido dele nem o da empresa escolhida esperam outros 15 segundos
    trocando(entrada);
    await vi.advanceTimersByTimeAsync(0);
    trocando(entrada);
    await vi.advanceTimersByTimeAsync(0);
    expect(entrada).toHaveBeenCalledTimes(2);

    responder();
    await vi.advanceTimersByTimeAsync(0);
    await semTrocaEmAndamento();
    trocando(() => demora(1_000));
    const seguiu = vi.fn();
    semTrocaEmAndamento().then(seguiu);
    await vi.advanceTimersByTimeAsync(900);
    expect(seguiu).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(seguiu).toHaveBeenCalledOnce();
  });

  it("troca que passa dos 15 segundos e responde: vale o resultado dela, sem refazer", async () => {
    vi.useFakeTimers();
    const { trocando } = criarTravaDeTroca(travas());
    const trocar = vi.fn(() => demora(20_000).then(() => "sessão nova"));
    const troca = trocando(trocar);
    await vi.advanceTimersByTimeAsync(20_100);
    expect(await troca).toBe("sessão nova");
    expect(trocar).toHaveBeenCalledOnce();
  });

  it("navegador sem a trava, ou que a recusa: segue sem ela", async () => {
    const recusa = { request: () => Promise.reject(new Error("SecurityError")) };
    for (const travas of [undefined, recusa]) {
      const { trocando, semTrocaEmAndamento } = criarTravaDeTroca(travas);
      await semTrocaEmAndamento();
      expect(await trocando(async () => 1)).toBe(1);
    }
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

describe("criarLevarAoLogin (encerra, grava o aviso, substitui a página)", () => {
  /**
   * Monta a sequência com tudo falso. `encerrar` simula o pior caso do E2A-I1:
   * enquanto o signOut (rede) está em andamento, o Layout já navegou pelo React
   * Router para o login, que leu e APAGOU o aviso.
   */
  function montar({ encerrar, esperar } = {}) {
    const s = armazenamento({ custom_auth: "{}", empresa_ativa: "e1" });
    const passos = [];
    const avisoNoReplace = [];
    const { levar, emAndamento } = criarLevarAoLogin({
      armazenamento: s,
      encerrar:
        encerrar ??
        (async () => {
          passos.push("encerrar");
          await Promise.resolve();
          // a página de login montada pela navegação SPA lê e apaga o aviso
          if (lerAvisoDoLogin(s)) passos.push("login-leu-o-aviso");
          apagarAvisoDoLogin(s);
        }),
      irPara: (url) => {
        passos.push(`irPara:${url}`);
        avisoNoReplace.push(lerAvisoDoLogin(s));
      },
      esperar: esperar ?? (() => new Promise(() => {})), // nunca vence: o signOut termina antes
    });
    return { s, passos, avisoNoReplace, levar, emAndamento };
  }

  it("o aviso ainda está gravado no instante do replace (gravado DEPOIS do signOut)", async () => {
    const t = montar();
    await t.levar("acesso_desativado", true);
    expect(t.passos).toEqual(["encerrar", "irPara:/EntrarSistema"]);
    expect(t.avisoNoReplace).toEqual([AVISO_ACESSO_DESATIVADO]);
    expect(t.s.dados[CHAVE_AVISO_LOGIN]).toBe("acesso_desativado");
  });

  it("vale para o aviso de sessão terminada; sem encerrar, vai direto", async () => {
    const t = montar();
    await t.levar("sessao_terminou", false);
    expect(t.passos).toEqual(["irPara:/EntrarSistema"]);
    expect(t.avisoNoReplace).toEqual([AVISO_SESSAO_TERMINOU]);
  });

  it("limpa a identidade da tela antes de tudo", async () => {
    let identidadeNoEncerrar;
    const t = montar({
      encerrar: async () => {
        identidadeNoEncerrar = [t.s.dados.custom_auth, t.s.dados.empresa_ativa];
      },
    });
    await t.levar("acesso_desativado", true);
    expect(identidadeNoEncerrar).toEqual([undefined, undefined]);
    expect("custom_auth" in t.s.dados).toBe(false);
  });

  it("age uma vez só: a segunda chamada (em voo ou depois) não faz nada", async () => {
    let soltar;
    const t = montar({
      encerrar: () =>
        new Promise((ok) => {
          t.passos.push("encerrar");
          soltar = ok;
        }),
    });
    const primeira = t.levar("acesso_desativado", true);
    expect(t.emAndamento()).toBe(true);
    await t.levar("sessao_terminou", false); // SIGNED_OUT do próprio encerramento, outra recusa em voo
    soltar();
    await primeira;
    await t.levar("acesso_desativado", true);
    expect(t.passos).toEqual(["encerrar", "irPara:/EntrarSistema"]);
    expect(t.avisoNoReplace).toEqual([AVISO_ACESSO_DESATIVADO]);
  });

  it("falha do signOut (rejeita ou lança) não impede o aviso nem o replace", async () => {
    const rejeita = montar({ encerrar: () => Promise.reject(new Error("rede")) });
    await rejeita.levar("acesso_desativado", true);
    expect(rejeita.avisoNoReplace).toEqual([AVISO_ACESSO_DESATIVADO]);

    const lanca = montar({
      encerrar: () => {
        throw new Error("sem cliente");
      },
    });
    await lanca.levar("acesso_desativado", true);
    expect(lanca.avisoNoReplace).toEqual([AVISO_ACESSO_DESATIVADO]);
  });

  it("signOut travado: espera no máximo o limite e vai ao login com o aviso", async () => {
    let esperou;
    const t = montar({
      encerrar: () => new Promise(() => {}), // nunca termina
      esperar: async (ms) => {
        esperou = ms;
      },
    });
    await t.levar("acesso_desativado", true);
    expect(esperou).toBe(ESPERA_MAX_ENCERRAR_MS);
    expect(ESPERA_MAX_ENCERRAR_MS).toBe(3000);
    expect(t.avisoNoReplace).toEqual([AVISO_ACESSO_DESATIVADO]);
  });

  it("sem armazenamento (indisponível) ainda vai ao login", async () => {
    const passos = [];
    const { levar } = criarLevarAoLogin({
      armazenamento: null,
      encerrar: async () => passos.push("encerrar"),
      irPara: (url) => passos.push(url),
    });
    await levar("acesso_desativado", true);
    expect(passos).toEqual(["encerrar", "/EntrarSistema"]);
  });
});

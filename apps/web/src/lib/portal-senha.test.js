import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  avisoDeSenhaLonga,
  confirmacaoConfere,
  confirmacaoDivergiu,
  motivoSenhaInvalida,
  normalizarUsuario,
  podeTrocarSenha,
  regrasDaSenha,
  senhaNovaIgualAtual,
  TAMANHO_MAXIMO_SENHA,
  TAMANHO_MINIMO_SENHA,
  TEXTO_REGRA_SENHA,
} from "./portal-senha";
import {
  motivoSenhaInvalida as motivoDoServidor,
  normalizarUsuario as normalizarNoServidor,
  TAMANHO_MAXIMO_SENHA_BYTES as MAXIMO_NO_SERVIDOR,
  TAMANHO_MINIMO_SENHA as MINIMO_NO_SERVIDOR,
} from "../../../../supabase/functions/_shared/portal-funcionario.ts";

// Dados sintéticos: nenhum CPF, nome, data ou senha real.
const CPF = "11122233344";

describe("portal-senha: regra nova (E4): 8 caracteres, até 72 bytes, letra e número", () => {
  it("constantes iguais às do servidor", () => {
    expect(TAMANHO_MINIMO_SENHA).toBe(8);
    expect(TAMANHO_MAXIMO_SENHA).toBe(72);
    expect(TAMANHO_MINIMO_SENHA).toBe(MINIMO_NO_SERVIDOR);
    expect(TAMANHO_MAXIMO_SENHA).toBe(MAXIMO_NO_SERVIDOR);
  });

  it("o texto único das telas", () => {
    expect(TEXTO_REGRA_SENHA).toBe(
      "Mínimo de 8 caracteres, com letra e número. Não use datas nem sequências."
    );
  });
});

describe("portal-senha: motivoSenhaInvalida (cópia da regra do servidor)", () => {
  it("aceita uma senha boa", () => {
    expect(motivoSenhaInvalida("Obra#2026x", CPF)).toBeNull();
    expect(motivoSenhaInvalida("canteiro7", "maria.souza")).toBeNull();
  });

  it("recusa menos de 8 caracteres e mais de 72 bytes", () => {
    expect(motivoSenhaInvalida("", CPF)).toBe("A senha precisa ter pelo menos 8 caracteres");
    expect(motivoSenhaInvalida("Obra#26", CPF)).toBe("A senha precisa ter pelo menos 8 caracteres");
    expect(motivoSenhaInvalida("a1".repeat(36) + "b", CPF)).toBe("Senha longa demais");
    // 49 caracteres e 73 bytes (letra acentuada ocupa 2)
    expect(motivoSenhaInvalida("éx".repeat(24) + "9", CPF)).toBe("Senha longa demais");
  });

  it("exige letra e número", () => {
    expect(motivoSenhaInvalida("canteirodeobra", CPF)).toBe(
      "A senha precisa ter pelo menos uma letra e um número"
    );
    expect(motivoSenhaInvalida("97531864", CPF)).toBe(
      "A senha precisa ter pelo menos uma letra e um número"
    );
  });

  it("recusa o próprio usuário/CPF e 6 números seguidos do CPF", () => {
    expect(motivoSenhaInvalida("x111.222.333-44", CPF)).toBe(
      "A senha não pode ser o seu usuário/CPF"
    );
    expect(motivoSenhaInvalida("Maria.Souza1", "maria.souza1")).toBe(
      "A senha não pode ser o seu usuário/CPF"
    );
    expect(motivoSenhaInvalida("obra222333", CPF)).toBe("A senha não pode ter números do seu CPF");
    expect(motivoSenhaInvalida("x33344abc", CPF)).toBeNull();
  });

  it("recusa senha fácil, repetição e sequência", () => {
    expect(motivoSenhaInvalida("SENHA123", CPF)).toBe("Senha fácil demais — escolha outra");
    expect(motivoSenhaInvalida("obra7777x", CPF)).toBe(
      "A senha não pode ter 4 caracteres iguais seguidos (como aaaa)"
    );
    expect(motivoSenhaInvalida("obra4321x", CPF)).toBe(
      "A senha não pode ter sequências (como 1234, 4321 ou abcd)"
    );
    expect(motivoSenhaInvalida("abcd9obra", CPF)).toBe(
      "A senha não pode ter sequências (como 1234, 4321 ou abcd)"
    );
  });

  it("sem o usuário conhecido (tela recarregada), só confere o que dá para conferir", () => {
    expect(motivoSenhaInvalida("Obra#2026x", "")).toBeNull();
    expect(motivoSenhaInvalida("obra222333", "")).toBeNull();
    expect(motivoSenhaInvalida("senha123", "")).toBe("Senha fácil demais — escolha outra");
  });

  it("a data de nascimento fica com o servidor (a tela não a conhece)", () => {
    expect(motivoSenhaInvalida("obra25061987", CPF)).toBeNull();
    expect(motivoDoServidor("obra25061987", CPF, { datasDeNascimento: ["1987-06-25"] })).toBe(
      "A senha não pode ter a sua data de nascimento"
    );
  });
});

/** Sorteio determinístico (sem Math.random): as mesmas entradas em toda execução. */
function* senhasSorteadas(n) {
  const alfabeto = "abcdxyzABCD0123456789éçã#.-/ ";
  let x = 2463534242;
  const proximo = () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return x >>> 0;
  };
  for (let i = 0; i < n; i++) {
    let s = "";
    const tamanho = proximo() % 14;
    for (let j = 0; j < tamanho; j++) s += alfabeto[proximo() % alfabeto.length];
    yield s;
  }
}

describe("portal-senha: sincronia com a regra do servidor", () => {
  // O servidor é quem manda (`_shared/portal-funcionario.ts`). Este teste roda as duas regras sobre as
  // mesmas entradas: se uma mudar sem a outra, ele quebra.
  const casos = [
    "",
    "a",
    "abc12",
    "abcdef",
    "aaaaaa",
    "111111",
    "123456",
    "12345678",
    "123456789",
    "654321",
    "000000",
    "SENHA1",
    "Senha123",
    "Senha1234",
    "Qwerty123",
    "Obra#2026x",
    "Obra#260",
    "Trocar#9",
    "canteiro7",
    "canteirodeobra",
    "97531864",
    "#$%&*!@?",
    "obra1234x",
    "obra4321x",
    "abcd9obra",
    "xDCBA9ob",
    "obra123x9",
    "obra7777x",
    "ZzZz9obra",
    "obra777x9",
    "789:obra",
    "9012obra",
    "obra222333",
    "x33344abc",
    "a122233344",
    "obra25061987",
    "obra25/06/87",
    "ação2580ok",
    "a1".repeat(36),
    "a1".repeat(36) + "b",
    "éx".repeat(23) + "9ab",
    "éx".repeat(24) + "9",
    "a".repeat(72),
    CPF,
    "111.222.333-44",
    "x111.222.333-44",
    "111 222 333 44",
    "Maria.Souza",
    "Maria.Souza1",
    "maria.souza1",
    "  maria.souza1  ",
  ];
  const usuarios = [CPF, "maria.souza1", ""];

  it("mesma resposta para as mesmas entradas (lista fixa)", () => {
    for (const usuario of usuarios) {
      for (const nova of casos) {
        expect(motivoSenhaInvalida(nova, usuario), JSON.stringify([nova, usuario])).toBe(
          motivoDoServidor(nova, usuario)
        );
      }
    }
  });

  it("mesma resposta para 2000 senhas sorteadas (com acento, separador e sequência)", () => {
    for (const nova of senhasSorteadas(2000)) {
      for (const usuario of usuarios) {
        expect(motivoSenhaInvalida(nova, usuario), JSON.stringify([nova, usuario])).toBe(
          motivoDoServidor(nova, usuario)
        );
      }
    }
  });

  it("normalizarUsuario: mesma resposta que a do servidor", () => {
    for (const bruto of [
      "",
      "  ",
      CPF,
      "111.222.333-44",
      " 111 222 333 44 ",
      "111/222",
      "Maria.Souza",
      "MARIA SOUZA",
      "maria1",
      "12ab",
    ]) {
      expect(normalizarUsuario(bruto), JSON.stringify(bruto)).toBe(normalizarNoServidor(bruto));
    }
  });

  it("toda senha fraca da lista do servidor também é recusada aqui", () => {
    const fonte = readFileSync(
      new URL("../../../../supabase/functions/_shared/portal-funcionario.ts", import.meta.url),
      "utf8"
    );
    const bloco = fonte.match(/SENHAS_FRACAS\s*=\s*new Set\(\[([\s\S]*?)\]\)/);
    expect(bloco, "lista SENHAS_FRACAS não encontrada no servidor").not.toBeNull();
    const fracas = [...bloco[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    expect(fracas.length).toBeGreaterThanOrEqual(30);
    for (const senha of fracas) {
      expect(motivoSenhaInvalida(senha, CPF), senha).toBe(motivoDoServidor(senha, CPF));
      expect(motivoSenhaInvalida(senha, CPF), senha).not.toBeNull();
    }
  });
});

describe("portal-senha: regrasDaSenha (lista mostrada antes de enviar)", () => {
  const ok = (lista) => Object.fromEntries(lista.map((r) => [r.id, r.ok]));
  const IDS = ["tamanho", "letra_numero", "usuario", "facil", "sequencia", "nascimento"];

  it("tem as regras na ordem em que o servidor confere", () => {
    expect(regrasDaSenha("", CPF).map((r) => r.id)).toEqual(IDS);
    for (const r of regrasDaSenha("", CPF)) expect(r.texto).toBeTruthy();
  });

  it("nada digitado ou curta demais: nenhuma regra aparece como cumprida", () => {
    for (const s of ["", "ab1"]) {
      expect(Object.values(ok(regrasDaSenha(s, CPF))).some(Boolean), s).toBe(false);
    }
  });

  it("senha boa cumpre todas, menos a da data, que o servidor confere ao salvar", () => {
    expect(ok(regrasDaSenha("Obra#2026x", CPF))).toEqual({
      tamanho: true,
      letra_numero: true,
      usuario: true,
      facil: true,
      sequencia: true,
      nascimento: false,
    });
    const data = regrasDaSenha("Obra#2026x", CPF).find((r) => r.id === "nascimento");
    expect(data.aoSalvar).toBe(true);
    expect(data.texto).toMatch(/servidor confere/i);
  });

  it("cada motivo falha a sua regra", () => {
    expect(ok(regrasDaSenha("canteirodeobra", CPF)).letra_numero).toBe(false);
    expect(ok(regrasDaSenha("obra222333", CPF)).usuario).toBe(false);
    expect(ok(regrasDaSenha("x111.222.333-44", CPF)).usuario).toBe(false);
    expect(ok(regrasDaSenha("senha123", CPF)).facil).toBe(false);
    expect(ok(regrasDaSenha("obra1234x", CPF)).sequencia).toBe(false);
    expect(ok(regrasDaSenha("obra7777x", CPF)).sequencia).toBe(false);
    expect(ok(regrasDaSenha("obra1234x", CPF)).facil).toBe(true);
  });

  it("todas as que a tela confere cumpridas se, e somente se, o servidor aceitaria (sem a data)", () => {
    for (const nova of [...senhasSorteadas(500), "Obra#2026x", "senha123", "obra1234x", CPF]) {
      for (const usuario of [CPF, "maria.souza1"]) {
        const cumpridas = regrasDaSenha(nova, usuario)
          .filter((r) => !r.aoSalvar)
          .every((r) => r.ok);
        expect(cumpridas, JSON.stringify([nova, usuario])).toBe(
          motivoDoServidor(nova, usuario) === null
        );
      }
    }
  });
});

describe("portal-senha: usuário desconhecido (tela recarregada) não mostra 'cumprida' sem avaliar (T27, M1)", () => {
  const usuarioDe = (lista) => lista.find((r) => r.id === "usuario");

  it("a regra do usuário fica pendente e diz que o servidor confere ao salvar", () => {
    for (const desconhecido of ["", undefined, null]) {
      const r = usuarioDe(regrasDaSenha("Obra#2026x", desconhecido));
      expect(r.ok, String(desconhecido)).toBe(false);
      expect(r.aoSalvar).toBe(true);
      expect(r.texto).toMatch(/CPF ou usuário/);
      expect(r.texto).toMatch(/servidor confere/i);
    }
  });

  it("com o usuário conhecido nada muda: é uma regra comum, avaliada na hora", () => {
    const boa = usuarioDe(regrasDaSenha("Obra#2026x", CPF));
    expect(boa.ok).toBe(true);
    expect(boa.aoSalvar).toBe(false);
    expect(boa.texto).toBe("Diferente do seu CPF ou usuário");
    expect(usuarioDe(regrasDaSenha("obra222333", CPF)).ok).toBe(false);
  });

  it("as regras que ficam para o servidor não travam o botão (senão a tela recarregada nunca salvaria)", () => {
    const dados = { atual: "", nova: "Obra#2026x", confirma: "Obra#2026x", obrigatoria: true };
    expect(podeTrocarSenha({ ...dados, usuario: "" })).toBe(true);
    expect(podeTrocarSenha({ ...dados, usuario: CPF })).toBe(true);
    // as outras regras continuam valendo sem o usuário
    expect(podeTrocarSenha({ ...dados, usuario: "", nova: "senha123", confirma: "senha123" })).toBe(
      false
    );
    expect(podeTrocarSenha({ ...dados, usuario: "", nova: "abc", confirma: "abc" })).toBe(false);
  });

  it("todas as regras que a tela consegue conferir cumpridas = o servidor aceitaria (usuário desconhecido)", () => {
    for (const nova of [...senhasSorteadas(300), "Obra#2026x", "senha123", "obra4321x"]) {
      const cumpridas = regrasDaSenha(nova, "")
        .filter((r) => !r.aoSalvar)
        .every((r) => r.ok);
      expect(cumpridas, nova).toBe(motivoDoServidor(nova, "") === null);
    }
  });
});

describe("portal-senha: senha longa demais avisa em vez de truncar em silêncio (T27, m4)", () => {
  it("até 72 bytes não há aviso", () => {
    expect(avisoDeSenhaLonga("")).toBeNull();
    expect(avisoDeSenhaLonga(undefined)).toBeNull();
    expect(avisoDeSenhaLonga("x".repeat(TAMANHO_MAXIMO_SENHA))).toBeNull();
    expect(avisoDeSenhaLonga("é".repeat(36))).toBeNull(); // 72 bytes
  });

  it("acima do limite o aviso diz quantos foram e qual é o máximo", () => {
    const aviso = avisoDeSenhaLonga("x".repeat(TAMANHO_MAXIMO_SENHA + 1));
    expect(aviso).toContain("73");
    expect(aviso).toContain(String(TAMANHO_MAXIMO_SENHA));
    expect(aviso).toMatch(/mais curta/i);
    expect(avisoDeSenhaLonga("y".repeat(200))).toContain("200");
  });

  it("acento conta em dobro: 37 letras acentuadas passam do limite e o aviso explica", () => {
    const aviso = avisoDeSenhaLonga("é".repeat(37));
    expect(aviso).toContain("37");
    expect(aviso).toMatch(/acento/);
  });

  it("a regra do tamanho não fica cumprida e o botão não liga com a senha acima do limite", () => {
    const longa = "Obra#26".padEnd(TAMANHO_MAXIMO_SENHA + 5, "x");
    expect(regrasDaSenha(longa, CPF).find((r) => r.id === "tamanho").ok).toBe(false);
    expect(
      podeTrocarSenha({ atual: "", nova: longa, confirma: longa, obrigatoria: true, usuario: CPF })
    ).toBe(false);
  });
});

describe("portal-senha: confirmação e senha atual", () => {
  it("confirmacaoConfere exige algo digitado e igual", () => {
    expect(confirmacaoConfere("Obra#2026x", "Obra#2026x")).toBe(true);
    expect(confirmacaoConfere("Obra#2026x", "Obra#2026y")).toBe(false);
    expect(confirmacaoConfere("", "")).toBe(false);
  });

  it("confirmacaoDivergiu só reclama quando já deu para ver que não vai bater", () => {
    // ainda digitando: o que há é o começo da nova senha, sem reclamar
    expect(confirmacaoDivergiu("Obra#2026x", "")).toBe(false);
    expect(confirmacaoDivergiu("Obra#2026x", "Obra#20")).toBe(false);
    expect(confirmacaoDivergiu("Obra#2026x", "Obra#2026x")).toBe(false);
    // saiu do caminho no meio, ou chegou ao tamanho da nova e não é igual
    expect(confirmacaoDivergiu("Obra#2026x", "Obra#2027")).toBe(true);
    expect(confirmacaoDivergiu("Obra#2026x", "obra#2026x")).toBe(true);
    expect(confirmacaoDivergiu("Obra#2026x", "Obra#2026xy")).toBe(true);
  });

  it("confirmacaoDivergiu: o único jeito de avisar é a confirmação NÃO ser o começo da nova senha (T27, m2)", () => {
    // o que sobrava do critério antigo ("chegou ao tamanho da nova") nunca valia sozinho: confirmação
    // do tamanho da nova (ou maior) que ainda é o começo dela só existe quando é igual (sem aviso)
    const novas = ["", "a", "Obra#2026x", "senha longa com espaço"];
    for (const nova of novas) {
      for (const confirma of ["", "a", "ab", "Obra", "Obra#2026x", "Obra#2026xy", "senha longa"]) {
        const esperado = !!confirma && confirma !== nova && !nova.startsWith(confirma);
        expect(confirmacaoDivergiu(nova, confirma), `${nova} | ${confirma}`).toBe(esperado);
      }
    }
    // confirmação a mais depois de igual à nova: saiu do caminho (a nova NÃO começa por ela)
    expect(confirmacaoDivergiu("abc", "abcd")).toBe(true);
    // confirmação mais curta e ainda no caminho: sem aviso
    expect(confirmacaoDivergiu("abc", "ab")).toBe(false);
    // sem nova senha digitada ainda, qualquer confirmação já destoa
    expect(confirmacaoDivergiu("", "a")).toBe(true);
  });

  it("senhaNovaIgualAtual só avisa quando as duas foram digitadas", () => {
    expect(senhaNovaIgualAtual("Obra#2026x", "Obra#2026x")).toBe(true);
    expect(senhaNovaIgualAtual("Obra#2026x", "Outra#2026")).toBe(false);
    expect(senhaNovaIgualAtual("", "")).toBe(false);
    expect(senhaNovaIgualAtual("Obra#2026x", "")).toBe(false);
  });
});

describe("portal-senha: podeTrocarSenha (habilita o botão)", () => {
  const base = { atual: "", nova: "Obra#2026x", confirma: "Obra#2026x", usuario: CPF };

  it("1º acesso (senha provisória): não pede a senha atual", () => {
    expect(podeTrocarSenha({ ...base, obrigatoria: true })).toBe(true);
  });

  it("troca voluntária: sem a senha atual o botão fica desligado", () => {
    expect(podeTrocarSenha({ ...base, obrigatoria: false })).toBe(false);
    expect(podeTrocarSenha({ ...base, obrigatoria: false, atual: "Antiga#77" })).toBe(true);
  });

  it("troca voluntária: nova igual à atual não passa", () => {
    expect(podeTrocarSenha({ ...base, obrigatoria: false, atual: "Obra#2026x" })).toBe(false);
  });

  it("senha fora da regra ou confirmação diferente não passa", () => {
    expect(
      podeTrocarSenha({ ...base, obrigatoria: true, nova: "123456", confirma: "123456" })
    ).toBe(false);
    expect(podeTrocarSenha({ ...base, obrigatoria: true, confirma: "Obra#2026y" })).toBe(false);
    expect(podeTrocarSenha({ ...base, obrigatoria: true, confirma: "" })).toBe(false);
  });
});

describe("LoginPortal: o aviso de senha longa fica sob o campo que passou do limite (A5)", () => {
  // Vitest roda sem DOM: o que dá para garantir é a posição dos avisos no próprio componente.
  const fonte = readFileSync(
    new URL("../components/portal-funcionario/LoginPortal.jsx", import.meta.url),
    "utf8"
  );
  // quantas vezes o trecho usa o aviso daquele campo
  const avisos = (trecho, campo) => trecho.split(`avisoDeSenhaLonga(${campo})`).length - 1;
  const posicao = (texto) => fonte.indexOf(texto);

  it("cada campo tem o seu aviso: o da nova sob 'Nova senha', o da confirmação sob 'Repita a nova senha'", () => {
    const campoNova = posicao('id="senha-nova"');
    const campoConfirma = posicao('id="senha-confirma"');
    expect(campoNova).toBeGreaterThan(0);
    expect(campoConfirma).toBeGreaterThan(campoNova);
    // o aviso da nova fica entre os dois campos; o da confirmação, depois do campo de confirmação
    const entre = fonte.slice(campoNova, campoConfirma);
    expect(avisos(entre, "nova")).toBeGreaterThan(0);
    expect(avisos(entre, "confirma")).toBe(0);
    const depois = fonte.slice(campoConfirma);
    expect(avisos(depois, "confirma")).toBeGreaterThan(0);
    expect(avisos(depois, "nova")).toBe(0);
  });

  it("não existe mais um aviso único que junta os dois campos", () => {
    expect(fonte).not.toMatch(/avisoDeSenhaLonga\(nova\)\s*\|\|\s*avisoDeSenhaLonga\(confirma\)/);
  });
});

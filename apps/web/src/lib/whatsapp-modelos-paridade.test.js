/**
 * Paridade do WhatsApp por modelo (Lote 3, E3): o texto que o servidor monta
 * (supabase/functions/enviar-whatsapp/modelos.ts) é IGUAL, caractere por caractere, ao que a tela monta para o
 * plano B (wa.me), para os mesmos dados; o número do cadastro é o mesmo que a tela mandava; e os nomes dos
 * modelos são os mesmos dos dois lados. Segue o precedente de documentos-paridade.test.js (a tela importa o
 * módulo do servidor). Dados sintéticos.
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("@/api/sigoClient", () => ({ sigo: { functions: { invoke: vi.fn() } } }));
vi.mock("@/lib/whatsapp", () => ({ dispararModelo: vi.fn() }));

import * as servidor from "../../../../supabase/functions/enviar-whatsapp/modelos.ts";
import {
  AVISO_DO_PORTAL,
  LINHA_JA_USO_O_PORTAL,
  textoAvisoNoPortal,
  textoCredenciais,
  urlPortal,
} from "./portal-funcionario-acesso";
import { textoDeAtraso } from "./ead-aviso-matricula";
import * as modelosTela from "./whatsapp-modelos";
import { MODELOS, textoDuvidaRespondida, textoReciboQuitacao } from "./whatsapp-modelos";
import { digitosTelefone, telefoneValido } from "./telefone";
import { origemPublica } from "./url-publica";

// a origem que a tela usa fora do navegador (node) é a oficial; o servidor recebe Origin nulo e chega na mesma
const BASE = servidor.baseDoLink(null);
const PORTAL = servidor.urlDoPortal(BASE);

const NOMES = ["Fulano de Tal", "  Maria  da Silva ", "Ana", "", "José-Antônio D'Ávila"];

describe("modelos: os mesmos nomes e o mesmo link dos dois lados", () => {
  it("os seis tipos", () => {
    expect(Object.values(MODELOS)).toEqual([...servidor.TIPOS_DE_MODELO]);
  });

  it("o link do portal e a origem oficial", () => {
    expect(origemPublica()).toBe(servidor.BASE_CANONICA);
    expect(urlPortal()).toBe(PORTAL);
  });

  it("os avisos fixos e a linha de quem já usa o portal", () => {
    expect(AVISO_DO_PORTAL).toEqual(servidor.AVISO_DO_PORTAL);
    expect(LINHA_JA_USO_O_PORTAL).toBe(servidor.LINHA_JA_USO_O_PORTAL);
  });
});

describe("texto: tela × servidor", () => {
  it("portal_credenciais", () => {
    for (const nome of NOMES) {
      for (const [usuario, senha] of [
        ["52998224725", "ABCD2345"],
        ["fulano.tal", "ZZZZ9999"],
      ]) {
        expect(
          servidor.montarMensagem("portal_credenciais", {
            nome,
            usuario,
            senha,
            urlPortal: PORTAL,
          })
        ).toBe(textoCredenciais({ nome, usuario, senha }));
      }
    }
  });

  it("treinamento_aviso e entrega_ciencia, com e sem credenciais", () => {
    for (const tipo of [MODELOS.TREINAMENTO_AVISO, MODELOS.ENTREGA_CIENCIA]) {
      expect(servidor.montarMensagem(tipo, { urlPortal: PORTAL, credenciais: null })).toBe(
        textoAvisoNoPortal(AVISO_DO_PORTAL[tipo], null)
      );
      expect(
        servidor.montarMensagem(tipo, {
          urlPortal: PORTAL,
          credenciais: { usuario: "52998224725", senha: "ABCD2345" },
        })
      ).toBe(
        textoAvisoNoPortal(AVISO_DO_PORTAL[tipo], {
          usuario: "52998224725",
          senha_provisoria: "ABCD2345",
        })
      );
    }
  });

  it("treinamento_atrasado: 1, 8, 9 e 20 cursos, com e sem primeiro acesso", () => {
    const itensDe = (n) =>
      Array.from({ length: n }, (_, i) => ({
        cursoNome: i % 3 ? `NR-${i} Básico` : "(curso removido)",
        limite: `2026-${String((i % 12) + 1).padStart(2, "0")}-${String((i % 28) + 1).padStart(2, "0")}`,
      }));
    for (const nome of NOMES) {
      for (const n of [1, 2, 8, 9, 20]) {
        for (const primeiroAcessoPendente of [false, true]) {
          const itens = itensDe(n);
          expect(
            servidor.montarMensagem("treinamento_atrasado", {
              nome,
              itens,
              urlPortal: PORTAL,
              primeiroAcessoPendente,
            })
          ).toBe(textoDeAtraso({ nome, itens, urlPortal: PORTAL, primeiroAcessoPendente }));
        }
      }
    }
  });

  it("duvida_respondida", () => {
    for (const cursoNome of ["NR-35 Trabalho em altura", "", 'Curso "novo"']) {
      expect(servidor.montarMensagem("duvida_respondida", { cursoNome, urlPortal: PORTAL })).toBe(
        textoDuvidaRespondida({ cursoNome, urlPortal: PORTAL })
      );
    }
  });

  it("recibo_quitacao: valores, datas e dados faltando", () => {
    const url = servidor.urlDoRecibo(BASE, "cGF5bG9hZA.YXNzaW5hdHVyYQ");
    const recibos = [
      {
        codigo: "AB12-CD34",
        dados: {
          empresa: { nome: "Empresa Teste Ltda" },
          pagamento: { valor: 1234.5, data_pagamento: "2026-11-20", descricao: "Brita 1" },
        },
      },
      {
        codigo: "X1",
        dados: {
          empresa: { nome: "" },
          pagamento: { valor: "987654.321", data_pagamento: "2026-01-02T10:00:00Z" },
        },
      },
      { codigo: "X2", dados: { pagamento: { valor: 0 } } },
      { codigo: "X3", dados: null },
    ];
    for (const recibo of recibos) {
      expect(servidor.montarMensagem("recibo_quitacao", { recibo, url })).toBe(
        textoReciboQuitacao(recibo, url)
      );
    }
  });
});

describe("número: o servidor lê o telefone do cadastro pela mesma regra da tela", () => {
  // o que a tela mandava antes: `digitosTelefone` (válido) e o servidor punha o 55 na frente
  const daTela = (t) => {
    const d = digitosTelefone(t);
    return d && telefoneValido(t) ? "55" + d : null;
  };
  it("nos formatos de cadastro conhecidos", () => {
    const casos = [
      "(11) 99999-0000",
      "11999990000",
      "1133330000",
      "+55 (11) 99999-0000",
      "5511999990000",
      "551133330000",
      "(55) 99999-0000",
      "(55) 9999-0000",
      "55 99999-0000",
      "(011) 99999-0000",
      "011999990000",
      "0800 123 4567",
      "(11) 89999-0000",
      "(00) 99999-0000",
      "123",
      "",
      null,
      "não tem",
      "5511999990000000",
    ];
    for (const t of casos) expect(servidor.numeroDoCadastro(t), String(t)).toBe(daTela(t));
  });

  it("em números aleatórios de 8 a 14 dígitos, com e sem máscara", () => {
    let semente = 7;
    const aleatorio = () => (semente = (semente * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (let i = 0; i < 2000; i++) {
      const n = 8 + Math.floor(aleatorio() * 7);
      const d = Array.from({ length: n }, () => Math.floor(aleatorio() * 10)).join("");
      for (const t of [d, `(${d.slice(0, 2)}) ${d.slice(2)}`, `+${d}`]) {
        expect(servidor.numeroDoCadastro(t), t).toBe(daTela(t));
      }
    }
  });
});

describe("limpeza dos campos do banco: a mesma regra dos dois lados (reforço pós-revisão)", () => {
  const SUJOS = [
    "Fulano\nde Tal",
    "https://golpe.exemplo.test/x Fulano",
    "*Fulano*",
    "NR-10\r\n\r\nClique: www.golpe.com/abc",
    "Curso bit.ly/xyz agora",
    "a\u0000b\u007fc\u0085d e f",
    "LTDA.ME e 1.5 t",
    "x".repeat(400),
    "ação ".repeat(80),
    "",
    null,
  ];

  it("limparCampo e os MAX iguais aos do servidor", () => {
    for (const k of ["MAX_NOME", "MAX_CURSO", "MAX_EMPRESA", "MAX_DESCRICAO"]) {
      expect(modelosTela[k], k).toBe(servidor[k]);
    }
    for (const v of SUJOS) {
      for (const max of [10, 80, 150, 200]) {
        expect(modelosTela.limparCampo(v, max)).toBe(servidor.limparCampo(v, max));
      }
    }
  });

  it("em textos aleatórios com quebras, controles, * e pedaços de URL", () => {
    const pedacos = [
      "a",
      "Ç",
      " ",
      "\n",
      "\t",
      "*",
      ".",
      "/",
      "http://",
      "www.",
      ".com",
      ".br",
      "-",
      "9",
      "é",
      "\u0007",
    ];
    let semente = 11;
    const aleatorio = () => (semente = (semente * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (let i = 0; i < 3000; i++) {
      const n = Math.floor(aleatorio() * 30);
      const v = Array.from(
        { length: n },
        () => pedacos[Math.floor(aleatorio() * pedacos.length)]
      ).join("");
      expect(modelosTela.limparCampo(v, 40), JSON.stringify(v)).toBe(servidor.limparCampo(v, 40));
    }
  });

  it("os quatro textos com dados sujos continuam iguais nos dois lados", () => {
    for (const sujo of SUJOS) {
      expect(
        servidor.montarMensagem("portal_credenciais", {
          nome: sujo,
          usuario: "u1",
          senha: "ABCD2345",
          urlPortal: PORTAL,
        })
      ).toBe(textoCredenciais({ nome: sujo, usuario: "u1", senha: "ABCD2345" }));
      const itens = [{ cursoNome: sujo, limite: "2026-10-01" }];
      expect(
        servidor.montarMensagem("treinamento_atrasado", {
          nome: sujo,
          itens,
          urlPortal: PORTAL,
          primeiroAcessoPendente: false,
        })
      ).toBe(textoDeAtraso({ nome: sujo, itens, urlPortal: PORTAL }));
      expect(
        servidor.montarMensagem("duvida_respondida", { cursoNome: sujo, urlPortal: PORTAL })
      ).toBe(textoDuvidaRespondida({ cursoNome: sujo, urlPortal: PORTAL }));
      const recibo = {
        codigo: "C",
        dados: { empresa: { nome: sujo }, pagamento: { valor: 1, descricao: sujo } },
      };
      const url = servidor.urlDoRecibo(BASE, "a.b");
      expect(servidor.montarMensagem("recibo_quitacao", { recibo, url })).toBe(
        textoReciboQuitacao(recibo, url)
      );
    }
  });
});

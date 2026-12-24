import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MSG_SEM_BIBLIOTECA_PDF } from "@/lib/certificado-ead-falhas";
import { baixarFolha } from "./guia-pdf";

// Anota onde caiu cada texto e cada casa, em mm; quem faz a folha continua sendo o jsPDF de verdade, sem gravar no disco.
const pdf = vi.hoisted(() => ({}));
vi.mock("jspdf", async (original) => {
  const real = await original();
  function JsPdfAnotado(...args) {
    const doc = new real.jsPDF(...args);
    const { text, rect } = doc;
    const pagina = () => doc.getCurrentPageInfo().pageNumber;
    doc.text = (texto, x, y, opcoes = {}) => {
      const letra = doc.getFontSize() * 0.3528;
      const passo = letra * (opcoes.lineHeightFactor ?? 1.15);
      [texto].flat().forEach((linha, i) => {
        const largura = doc.getTextWidth(linha);
        const de = x - largura * ({ center: 0.5, right: 1 }[opcoes.align] ?? 0);
        const [alto, base] = [y + i * passo - letra * 0.72, y + i * passo + letra * 0.21];
        if (linha)
          pdf.textos.push({ texto: linha, pagina: pagina(), de, ate: de + largura, alto, base });
      });
      return text.call(doc, texto, x, y, opcoes);
    };
    doc.rect = (x, y, w, h, ...resto) => {
      pdf.casas.push({ pagina: pagina(), de: x, ate: x + w, alto: y, base: y + h });
      return rect.call(doc, x, y, w, h, ...resto);
    };
    doc.save = (nome) => {
      pdf.arquivo = nome;
    };
    pdf.doc = doc;
    return doc;
  }
  return { ...real, jsPDF: JsPdfAnotado };
});
await import("jspdf"); // carregar demora: fica fora do tempo do primeiro teste

const oficiais = JSON.parse(
  readFileSync(
    new URL("../../../../../supabase/tests/campo/guias-oficiais.json", import.meta.url),
    "utf8"
  )
);
const cabecalho = {
  empresa: {
    razao_social: "Empresa Exemplo Ltda",
    cnpj: "11222333000181",
    cidade: "Cidade Exemplo",
  },
  caminhao: { placa: "AAA1A11", ano: 2019, marca: "Marca X", modelo: "Modelo Y", locado: false },
  munck: { fabricante: "Guindastes Z", ano: 2018, serie: "G-001", capacidade: 12.5 },
};
/** `mudou`: o que cada item tem de diferente, pela chave "10.2". */
const guia = ({ mudou = {}, ...extra } = {}) => ({
  mes: "2026-12-01",
  terminado: true,
  versao: 1,
  norma: "ET-VCTE-0832, revisão L",
  cabecalho,
  por: "Pedro Operador",
  tecnico: "Téo Técnico",
  inicio: "2026-12-12T07:05:00-03:00",
  fim: "2026-12-12T07:42:00-03:00",
  itens: oficiais.map((o) => ({
    ...o,
    resposta: "conforme",
    observacao: null,
    problema: null,
    ...mudou[`${o.anexo}.${o.n}`],
  })),
  ...extra,
});
const escrito = () => pdf.textos.map((t) => t.texto).join(" ");
const meio = ({ de, ate }) => (de + ate) / 2;

beforeEach(() => {
  Object.assign(pdf, { doc: null, arquivo: null, textos: [], casas: [] });
});

describe("a folha impressa", () => {
  it("é um A4 em pé, com o nome do arquivo e sem imagem nenhuma", async () => {
    await baixarFolha(guia(), 10);
    const { pageSize } = pdf.doc.internal;
    expect([pageSize.getWidth(), pageSize.getHeight()].map(Math.round)).toEqual([210, 297]);
    expect(pdf.arquivo).toBe("anexo-10-AAA1A11-2026-12.pdf");
    expect(pdf.doc.output()).not.toContain("/Subtype /Image");
  });

  it.each([
    [10, "Guia de Inspeção em Guindauto (Guindauto e Componentes)"],
    [16, "Guia de Inspeção em Veículos"],
  ])(
    "Anexo %i: título, todos os itens na ordem e o cabeçalho em cada página",
    async (anexo, titulo) => {
      await baixarFolha(guia(), anexo);
      expect(pdf.textos[0].texto).toBe(titulo);
      const itens = oficiais.filter((o) => o.anexo === anexo);
      let onde = 0;
      for (const { texto } of itens) {
        expect(escrito().indexOf(texto, onde), texto).toBeGreaterThan(0);
        onde = escrito().indexOf(texto, onde) + texto.length;
      }
      const paginas = pdf.doc.getNumberOfPages();
      expect(paginas).toBe(3);
      for (let pagina = 1; pagina <= paginas; pagina++) {
        const textos = pdf.textos.filter((t) => t.pagina === pagina).map((t) => t.texto);
        const comeco = textos.indexOf("ITEM");
        expect(textos.slice(comeco, comeco + 7)).toEqual([
          "ITEM",
          "Conforme",
          "Não",
          "Conforme",
          "Não",
          "Aplica",
          "Observações:",
        ]);
        expect(textos.slice(-3)).toEqual([
          "Placa AAA1A11 · Preenchido por Pedro Operador em 12/12/2026 às 7:42 · Técnico de segurança: Téo Técnico",
          "ET-VCTE-0832, revisão L · Versão 1",
          `Página ${pagina} de 3`,
        ]);
      }
    }
  );

  it("o X cai na coluna da resposta e na linha do item; sem resposta, não tem X", async () => {
    const respostas = ["conforme", "nao_conforme", "nao_se_aplica", "sem_resposta"];
    const mudou = Object.fromEntries(respostas.map((resposta, i) => [`10.${i + 1}`, { resposta }]));
    await baixarFolha(guia({ mudou }), 10);
    const xis = pdf.textos.filter((t) => t.texto === "X");
    expect(xis).toHaveLength(68);
    const comeco = pdf.textos.findIndex((t) => t.texto === "ITEM");
    [1, 3, 5].forEach((coluna, i) => {
      const item = pdf.textos.find((t) => t.texto === oficiais[i].texto);
      expect(meio(xis[i])).toBeCloseTo(meio(pdf.textos[comeco + coluna]), 1);
      expect(Math.abs(xis[i].base - item.base)).toBeLessThan(0.5);
    });
    expect(meio(xis[0])).toBeLessThan(meio(xis[1]));
    expect(meio(xis[1])).toBeLessThan(meio(xis[2]));
  });

  const comprido =
    "A trava quebrou ontem na obra e o gancho abre quando o cabo afrouxa; o encarregado mandou parar";
  const cheio = guia({
    cabecalho: {
      empresa: {
        razao_social:
          "Empresa Exemplo de Construções, Serviços Elétricos e Montagens Industriais Ltda",
        cnpj: "11222333000181",
        endereco:
          "Rodovia Exemplo, quilômetro 480, Distrito Industrial Governador Fulano de Tal, lado B",
        numero: "Sem número, lote 14",
        complemento: "ESTACIONAMENTO-DOS-FUNDOS, galpão 2",
        bairro: "Distrito Industrial Governador Fulano de Tal",
        cidade: "São Gonçalo do Rio do Exemplo de Cima",
        estado: "MG",
      },
      caminhao: {
        placa: "AAA1A11",
        ano: 2019,
        marca: "Marca-Exemplo",
        modelo: "Modelo 24.280 6x2 4p",
      },
      munck: {
        fabricante: "Indústria e Comércio de Guindastes Hidráulicos Exemplo do Brasil Ltda",
        ano: 2018,
        serie: "GEX-45007/2018-0012345-B",
        capacidade: 12.5,
      },
      escada: { fabricante: "Escadas Exemplo Indústria e Comércio Ltda", ano: 2020, serie: "E-1" },
      cabine: { fabricante: "Cabines Exemplo", ano: 2019, serie: "CAB/2019/" + "0".repeat(60) },
    },
    itens: guia().itens.map((i) => ({
      ...i,
      resposta: "nao_conforme",
      observacao: i.n % 5 ? "Trinca na solda" : `${comprido}. `.repeat(5).trim(),
      problema: { texto: i.n % 7 ? comprido : "m".repeat(500), conserto: { dia: "2026-12-14" } },
    })),
  });

  // o cadastro não tem limite: nem na menor letra estes cabem
  const enorme = guia({
    cabecalho: Object.fromEntries(
      Object.entries(cheio.cabecalho).map(([parte, campos]) => [
        parte,
        Object.fromEntries(Object.keys(campos).map((c) => [c, "texto de teste ".repeat(50)])),
      ])
    ),
  });

  it.each([
    [10, "comum", guia()],
    [16, "comum", guia()],
    [10, "cheio", cheio],
    [16, "cheio", cheio],
    [10, "com o alto enorme", enorme],
    [16, "com o alto enorme", enorme],
  ])("Anexo %i, guia %s: nada sai da casa nem pisa no pé ou no vizinho", async (anexo, _, qual) => {
    await baixarFolha(qual, anexo);
    const dentro = (t, c) =>
      c.de < t.de && t.ate < c.ate && c.alto < t.alto && t.base < c.base && c.pagina === t.pagina;
    const casas = pdf.casas.filter((c) => meio(c) !== 105); // fora a faixa e os contornos
    for (const t of pdf.textos.slice(1)) {
      const noPe = pdf.casas.every((c) => c.pagina !== t.pagina || c.base < t.alto);
      expect(noPe ? t.base < 290 : casas.filter((c) => dentro(t, c)).length, t.texto).toBeTruthy();
    }
    for (const casa of casas) {
      const linhas = pdf.textos.filter((t) => dentro(t, casa));
      linhas.slice(1).forEach((t, i) => expect(t.alto, t.texto).toBeGreaterThan(linhas[i].base));
    }
  });

  it("texto comprido dá mais páginas, e valor comprido diminui a letra em vez de partir a palavra", async () => {
    await baixarFolha(cheio, 10);
    expect(pdf.doc.getNumberOfPages()).toBeGreaterThan(4);
    expect(pdf.textos.filter((t) => t.texto === "X")).toHaveLength(69);
    expect(escrito()).toContain(" ESTACIONAMENTO-DOS-FUNDOS, ");
  });

  it.each([10, 16])("Anexo %i quase vazio: o que falta fica em branco", async (anexo) => {
    const itens = guia().itens.map((i) => ({ ...i, resposta: "sem_resposta" }));
    const vazio = { cabecalho: null, terminado: false, fim: null, tecnico: null, itens };
    await baixarFolha(guia(vazio), anexo);
    expect(escrito()).not.toMatch(/null|undefined|NaN|—| X /);
    expect(escrito()).toContain(
      "Guia não terminado · Preenchido por Pedro Operador em 12/12/2026 às 7:05 ET-VCTE"
    );
  });

  it("os acentos saem certos, e um desenho no meio do texto não estraga a linha", async () => {
    const observacao = "Trincou 😬 ontem à noite";
    await baixarFolha(guia({ mudou: { 10.2: { resposta: "nao_conforme", observacao } } }), 10);
    const arquivo = pdf.doc.output();
    expect(arquivo).toContain("(Condições das soldas)");
    expect(arquivo).toContain("(Trincou ? ontem à noite)");
  });
});

describe("quando não dá para baixar", () => {
  it("caminhão sem munck não tem o Anexo 10", async () => {
    const itens = guia().itens.filter((i) => i.anexo === 16);
    await expect(baixarFolha(guia({ itens }), 10)).rejects.toThrow("Este guia não tem o Anexo 10");
    expect(pdf.doc).toBeNull();
  });

  it("sem a biblioteca de PDF, diz o que fazer", async () => {
    vi.resetModules();
    vi.doMock("jspdf", () => {
      throw new Error("sem internet");
    });
    const semBiblioteca = await import("./guia-pdf");
    await expect(semBiblioteca.baixarFolha(guia(), 10)).rejects.toThrow(MSG_SEM_BIBLIOTECA_PDF);
  });
});

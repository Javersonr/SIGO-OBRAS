import { beforeEach, describe, expect, it, vi } from "vitest";
import { baixarLista } from "./laudos-pdf";

// Anota cada linha escrita com a página, a cor e o lugar; quem faz a folha continua sendo o jsPDF de verdade, sem gravar
// no disco.
const pdf = vi.hoisted(() => ({}));
vi.mock("jspdf", async (original) => {
  const real = await original();
  function JsPdfAnotado(...args) {
    const doc = new real.jsPDF(...args);
    const { text, rect } = doc;
    doc.text = (texto, x, y, ...resto) => {
      const pagina = doc.getCurrentPageInfo().pageNumber;
      const passo = (doc.getFontSize() * doc.getLineHeightFactor()) / doc.internal.scaleFactor;
      [texto].flat().forEach((linha, i) => {
        const largura = doc.getTextWidth(linha);
        const esquerda = resto[0]?.align === "right" ? x - largura : x;
        const direita = esquerda + largura;
        pdf.textos.push({
          texto: linha,
          pagina,
          cor: doc.getTextColor(),
          esquerda,
          direita,
          y: y + i * passo,
        });
      });
      return text.call(doc, texto, x, y, ...resto);
    };
    // a faixa escura do alto: a primeira coisa pintada
    doc.rect = (x, y, largura, altura, ...resto) => {
      pdf.faixa ??= y + altura;
      return rect.call(doc, x, y, largura, altura, ...resto);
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
await import("jspdf-autotable");

const linha = (situacao, ...colunas) => ({ situacao, colunas });
const papel = (resto) => ({
  titulo: "Vistoria dos laudos",
  detalhes: ["Caminhão 1 · AAA1A11", "Feita por João Motorista", "3 peças, 1 ruim"],
  cabecalho: ["Ferramenta", "Nº do laudo", "Vence em", "Está"],
  // a data com a palavra embaixo, na mesma célula, vem numa lista (laudos.js)
  linhas: [
    linha("vencido", "Vara de manobra (1 de 2)", "90180", ["20/12/2026", "VENCIDO"], "Boa"),
    linha(
      "perto",
      "Vara de manobra (2 de 2)",
      "90181",
      ["30/12/2026", "em 2 dias"],
      "Ruim: Quebrou"
    ),
    linha("em_dia", "Tacógrafo", "T-1", "30/12/2027", "Bom"),
  ],
  embaixo: "Não tem lá: Detector de tensão.",
  arquivo: "vistoria.pdf",
  ...resto,
});
const daPagina = (n) => pdf.textos.filter((t) => t.pagina === n).map((t) => t.texto);
const cor = (texto) => pdf.textos.find((t) => t.texto === texto).cor;
// a margem é de 12 mm; a folha tem 210 por 297
const foraDaMargem = () =>
  pdf.textos.filter((t) => t.esquerda < 11.9 || t.direita > 198.1 || t.y > 297).map((t) => t.texto);
/** Dois textos na mesma altura (menos de uma linha de diferença) que se cruzam. */
const umEmCimaDoOutro = () =>
  pdf.textos.flatMap((a, i) =>
    pdf.textos
      .slice(i + 1)
      .filter(
        (b) =>
          a.pagina === b.pagina &&
          Math.abs(a.y - b.y) < 3 &&
          a.esquerda < b.direita &&
          b.esquerda < a.direita
      )
      .map((b) => `${a.texto} x ${b.texto}`)
  );

beforeEach(() => Object.assign(pdf, { doc: null, arquivo: null, textos: [], faixa: null }));

describe("a lista em PDF", () => {
  it("é um A4 em pé, com título, lugar, empresa, a tabela e o que não tem lá", async () => {
    await baixarLista(papel(), "Empresa Exemplo Ltda");
    const { pageSize } = pdf.doc.internal;
    expect([pageSize.getWidth(), pageSize.getHeight()].map(Math.round)).toEqual([210, 297]);
    expect(pdf.arquivo).toBe("vistoria.pdf");
    const escrito = daPagina(1).join(" | ");
    for (const texto of [
      "VISTORIA DOS LAUDOS",
      "Caminhão 1 · AAA1A11",
      "3 peças, 1 ruim",
      "Empresa Exemplo Ltda",
      "Emitido em: ",
      "Nº do laudo | Vence em | Está",
      "Tacógrafo | T-1 | 30/12/2027 | Bom",
      "Não tem lá: Detector de tensão.",
      "Página 1 de 1",
    ])
      expect(escrito).toContain(texto);
    expect(cor("Página 1 de 1")).not.toBe("#ffffff"); // embaixo a folha é branca
    expect(foraDaMargem()).toEqual([]);
    expect(umEmCimaDoOutro()).toEqual([]);
  });

  it("nome comprido de quem fez e da empresa quebra em linhas: nada sai da margem nem fica em cima de outro", async () => {
    const feita =
      "Feita por João Motorista de Nome Bem Comprido da Silva Exemplo, no celular de Pedro Operador de " +
      "Sobrenome Também Muito Comprido de Oliveira Exemplo, 28/12/2026 07:06";
    const detalhes = ["Caminhão de apelido bem comprido, com quarenta · AAA1A11", feita, "3 peças"];
    const empresa = `Empresa Exemplo de Construção, Montagem e Manutenção de Redes Elétricas ${"e Iluminação ".repeat(6)}Ltda`;
    await baixarLista(papel({ detalhes }), empresa);
    expect(foraDaMargem()).toEqual([]);
    expect(umEmCimaDoOutro()).toEqual([]);
    const escrito = daPagina(1).join(" ");
    expect(escrito).toContain(feita);
    expect(escrito).toContain("Empresa Exemplo de Construção");
    // a letra branca do alto só se lê em cima da faixa escura, que cresce com as linhas; a tabela começa depois dela
    const tabela = pdf.textos.findIndex((t) => t.texto === "Ferramenta");
    const doAlto = pdf.textos.slice(0, tabela);
    expect(doAlto.length).toBeGreaterThan(6);
    for (const t of doAlto) expect(t.y, t.texto).toBeLessThan(pdf.faixa - 2);
    expect(pdf.textos[tabela].y).toBeGreaterThan(pdf.faixa);
  });

  it("a vencida sai em vermelho e a que vence em 30 dias em amarelo; a em dia, não", async () => {
    await baixarLista(papel(), "Empresa");
    // só o começo: o jsPDF arredonda a cor
    expect(cor("20/12/2026")).toMatch(/^#dc2/);
    expect(cor("30/12/2026")).toMatch(/^#b45/);
    expect(cor("30/12/2027")).toBe(cor("Tacógrafo"));
  });

  it("impresso sem cor também se lê: a palavra vai embaixo da data, e a legenda fala da palavra", async () => {
    await baixarLista(papel(), "Empresa");
    const onde = (texto) => pdf.textos.find((t) => t.texto === texto);
    for (const [data, palavra] of [
      ["20/12/2026", "VENCIDO"],
      ["30/12/2026", "em 2 dias"],
    ]) {
      // na mesma coluna, na linha de baixo da mesma célula
      expect(onde(palavra).esquerda, palavra).toBeCloseTo(onde(data).esquerda, 1);
      expect(onde(palavra).y - onde(data).y, palavra).toBeGreaterThan(2);
      expect(onde(palavra).y - onde(data).y, palavra).toBeLessThan(5);
      expect(onde(palavra).cor).toBe(onde(data).cor);
    }
    const escrito = daPagina(1).join(" ");
    expect(escrito).toContain("VENCIDO (linha vermelha): o laudo venceu.");
    expect(escrito).toContain("Com os dias que faltam (linha amarela): vence em até 30 dias.");
    expect(foraDaMargem()).toEqual([]);
    expect(umEmCimaDoOutro()).toEqual([]);
  });

  it("folha solta: o pé de toda página diz de qual lista é, de onde, de quando e de quem", async () => {
    const linhas = Array.from({ length: 150 }, (_, i) =>
      linha("em_dia", `Luva ${i}`, `N-${i}`, "30/12/2027", "Boa")
    );
    await baixarLista(papel({ linhas }), "Empresa Exemplo Ltda");
    const paginas = pdf.doc.getNumberOfPages();
    expect(paginas).toBeGreaterThan(2);
    for (let n = 1; n <= paginas; n++) {
      const pe = pdf.textos.filter((t) => t.pagina === n && t.y > 285).map((t) => t.texto);
      expect(pe, `página ${n}`).toHaveLength(2);
      expect(pe.join(" | ")).toMatch(
        /^Página \d+ de \d+ \| Vistoria dos laudos · Caminhão 1 · AAA1A11 · Emitido em: \d\d\/\d\d\/\d{4} \d\d:\d\d · Empresa Exemplo Ltda$/
      );
    }
    expect(foraDaMargem()).toEqual([]);
    expect(umEmCimaDoOutro()).toEqual([]);
  });

  it("o pé cabe numa linha só: o nome comprido da empresa é cortado, e não passa por cima do número da página", async () => {
    const empresa = `Empresa Exemplo de Construção e Montagem ${"de Redes Elétricas ".repeat(12)}Ltda`;
    await baixarLista(papel(), empresa);
    const pe = pdf.textos.filter((t) => t.y > 285);
    expect(pe.map((t) => t.texto.slice(0, 12))).toEqual(["Página 1 de ", "Vistoria dos"]);
    expect(pe[1].texto).toContain("Emitido em: ");
    expect(pe[1].direita).toBeLessThan(pe[0].esquerda - 2);
    expect(foraDaMargem()).toEqual([]);
    expect(umEmCimaDoOutro()).toEqual([]);
  });

  it("lista comprida e nome comprido: o cabeçalho volta em cada página, e nada passa da folha", async () => {
    const nome = "Dispositivo para içamento de poste com laudo de capacidade de carga ".repeat(2);
    const linhas = Array.from({ length: 90 }, (_, i) =>
      linha("em_dia", `${nome}${i}`, `N-${i}`, "30/12/2027", "Boa")
    );
    await baixarLista(papel({ linhas }), "Empresa");
    const paginas = pdf.doc.getNumberOfPages();
    expect(paginas).toBeGreaterThan(2);
    for (let n = 1; n < paginas; n++) expect(daPagina(n)).toContain("Nº do laudo");
    for (let i = 0; i < 90; i++) expect(pdf.textos.some((t) => t.texto === `N-${i}`)).toBe(true);
    expect(daPagina(paginas)).toContain(`Página ${paginas} de ${paginas}`);
    expect(foraDaMargem()).toEqual([]);
    expect(umEmCimaDoOutro()).toEqual([]);
  });

  it("letra que a fonte do PDF não tem não estraga a linha, e < e & saem como foram escritos", async () => {
    const linhas = [
      linha("em_dia", "Chave <b>12</b> & 13", "A&B <1>", "30/12/2027", "Ruim: <script>"),
      // a quebra de linha que alguém escreveu no nome ou no número vira espaço: só a tela quebra a célula
      linha("em_dia", "Vara\nde manobra", "N\n1", "30/12/2027", "Boa"),
    ];
    await baixarLista(papel({ linhas, embaixo: "Não tem lá: Luva 😀 ≤ 17 kV." }), "Empresa & Cia");
    expect(daPagina(1)).toContain("Não tem lá: Luva ? <= 17 kV.");
    for (const texto of [
      "Chave <b>12</b> & 13",
      "A&B <1>",
      "Ruim: <script>",
      "Vara de manobra",
      "N 1",
    ])
      expect(daPagina(1)).toContain(texto);
    expect(daPagina(1).join(" | ")).toContain("Empresa & Cia");
  });
});

// As listas dos laudos em PDF, no jeito da lista do Ferramental (ListaFerramentalCaminhao.jsx). O que vai escrito nelas vem
// pronto de laudos.js.
import { MSG_SEM_BIBLIOTECA_PDF } from "@/lib/certificado-ead-falhas";
import { dataHoraCurtaBrasilia } from "@/lib/data-brasilia";
import { textoParaPdf } from "@/lib/ead-projeto-pdf";

const MARGEM = 12;
const LARGURA = 210;
const PE = 290;
const DATA = 45; // no alto, à direita: onde cabe "Emitido em" com o dia e a hora
const LINHA = {
  vencido: { fillColor: [254, 226, 226], textColor: [220, 38, 38] },
  perto: { fillColor: [255, 251, 235], textColor: [180, 83, 9] },
};
// Impresso sem cor o vermelho quase some e o amarelo fica igual à linha cinza: a legenda fala da palavra escrita.
const LEGENDA =
  "VENCIDO (linha vermelha): o laudo venceu. Com os dias que faltam (linha amarela): vence em até 30 dias.";
const VENCE_EM = 2; // a coluna que muda de cor

/** `papel`: papelDosVencimentos ou papelDaVistoria. `empresa`: o nome dela. */
export async function baixarLista(papel, empresa) {
  const [{ jsPDF }, { default: pacote }] = await Promise.all([
    import("jspdf"),
    import("jspdf-autotable"),
  ]).catch(() => {
    throw new Error(MSG_SEM_BIBLIOTECA_PDF);
  });
  const tabela = pacote.default ?? pacote; // o empacotador decide em qual dos dois a função vem
  const { titulo, detalhes, cabecalho, linhas, embaixo, arquivo } = papel;
  const doc = new jsPDF();
  const fonte = (tamanho, peso = "normal") => doc.setFont("helvetica", peso).setFontSize(tamanho);
  const escrever = (texto, x, y, align) => doc.text(textoParaPdf(texto), x, y, { align });
  const emLinhas = (texto, largura) => doc.splitTextToSize(textoParaPdf(texto), largura);
  const direita = LARGURA - MARGEM;
  const cheia = direita - MARGEM;

  // O nome comprido, de quem fez ou da empresa, quebra em linhas em vez de sair da folha, e a faixa escura cresce com
  // elas. A primeira linha divide a altura com a data.
  fonte(9.5);
  const noAlto = detalhes.flatMap((texto, i) => emLinhas(texto, cheia - (i ? 0 : DATA)));
  const faixa = Math.max(34, 17.5 + noAlto.length * 5.5);
  doc.setFillColor(30, 41, 59).rect(0, 0, LARGURA, faixa, "F");
  doc.setTextColor(255);
  noAlto.forEach((texto, i) => escrever(texto, MARGEM, 18 + i * 5.5));
  fonte(14, "bold");
  escrever(titulo.toUpperCase(), MARGEM, 11);
  const aoLadoDoTitulo = cheia - doc.getTextWidth(titulo.toUpperCase()) - 6;
  fonte(8);
  doc.text(emLinhas(empresa, aoLadoDoTitulo).slice(0, 2), direita, 11, { align: "right" });
  const emitido = `Emitido em: ${dataHoraCurtaBrasilia(new Date())}`;
  escrever(emitido, direita, 18, "right");

  const comum = {
    margin: { top: MARGEM, left: MARGEM, right: MARGEM, bottom: 14 },
    styles: { font: "helvetica", fontSize: 8.5, textColor: [30, 41, 59], cellPadding: 1.8 },
  };
  tabela(doc, {
    ...comum,
    startY: faixa + 4,
    head: [cabecalho],
    // a célula que vem em lista (a data e a palavra embaixo) sai em duas linhas; a quebra que alguém escreveu, não
    body: linhas.map(({ colunas }) =>
      colunas.map((celula) => [celula].flat().map(textoParaPdf).join("\n"))
    ),
    headStyles: { fillColor: [245, 158, 11], textColor: 255 },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: { 1: { cellWidth: 40 }, [VENCE_EM]: { cellWidth: 23 }, 3: { cellWidth: 48 } },
    rowPageBreak: "avoid",
    didParseCell: ({ section, row, column, cell }) => {
      const cor = section === "body" && LINHA[linhas[row.index].situacao];
      if (!cor) return;
      cell.styles.fillColor = cor.fillColor;
      if (column.index === VENCE_EM) cell.styles.textColor = cor.textColor;
    },
  });
  tabela(doc, {
    ...comum,
    startY: doc.lastAutoTable.finalY + 4,
    body: [embaixo, LEGENDA].filter(Boolean).map((texto) => [textoParaPdf(texto)]),
    theme: "plain",
  });

  // A folha solta, da segunda em diante, não tem a faixa do alto: o pé de cada uma diz de qual lista ela é, de onde, de
  // quando e de quem. Numa linha só; se não couber, o que se corta é o fim do nome da empresa.
  const paginas = doc.getNumberOfPages();
  const deQual = [titulo, detalhes[0], emitido, empresa].filter(Boolean).join(" · ");
  doc.setTextColor(100, 116, 139);
  fonte(7.5);
  for (let pagina = 1; pagina <= paginas; pagina++) {
    doc.setPage(pagina);
    const numero = `Página ${pagina} de ${paginas}`;
    escrever(numero, direita, PE, "right");
    doc.text(emLinhas(deQual, cheia - doc.getTextWidth(numero) - 6)[0], MARGEM, PE);
  }
  doc.save(arquivo);
}

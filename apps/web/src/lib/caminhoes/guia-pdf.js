// A folha do guia do mês em PDF, com as medidas da folha da concessionária: é impressa, assinada e entregue a ela.
import { MSG_SEM_BIBLIOTECA_PDF } from "@/lib/certificado-ead-falhas";
import { textoParaPdf } from "@/lib/ead-projeto-pdf";
import { folhaDoGuia } from "./guia-folha";

const MM = 0.3528; // um ponto de letra, em mm
const VERDE = [196, 215, 155];
const FINA = 0.34;
const GROSSA = 0.68;
const LARGURA = 210;
const TOPO = 14;
const PE = 288;
const ALTO = { campo: 14.7, faixa: 2.4, cabeca: 12.8 };
const FOLGA = 0.9; // da borda ao texto

// Medido nas originais: onde ficam as linhas de pé das 7 colunas do alto, que a tabela também usa. A Helvetica é mais larga
// que a Calibri de lá: com estas letras, o texto dos itens quebra quase sempre nos mesmos lugares.
const MEDIDAS = {
  10: { colunas: [0, 35.4, 70.8, 89.4, 110.4, 123, 141.8, 178.9], letra: 9.5, peso: "bold" },
  16: { colunas: [0, 35.4, 70.8, 89.1, 107.9, 120.5, 139.3, 176.7], letra: 10.25, peso: "normal" },
};
/** [nome, de que linha, até que linha]. A linha vazia deixa Observações no alto da casa, como na original. */
const ITEM = ["ITEM", 0, 2];
const OBSERVACOES = ["Observações:\n", 5, 7];
const RESPOSTAS = {
  conforme: ["Conforme", 2, 3],
  nao_conforme: ["Não\nConforme", 3, 4],
  nao_se_aplica: ["Não\nAplica", 4, 5],
};
const TABELA = [ITEM, ...Object.values(RESPOSTAS), OBSERVACOES];

function desenhar(doc, folha, { colunas, letra, peso }) {
  const largura = colunas.at(-1);
  const x = (n) => (LARGURA - largura) / 2 + colunas[n];
  const util = ([, de, ate]) => x(ate) - x(de) - 2 * FOLGA;
  const meio = ([, de, ate]) => (x(de) + x(ate)) / 2;
  const centro = { align: "center" };
  let y = TOPO;

  const fonte = (tamanho, estilo = "normal") => {
    doc.setFont("helvetica", estilo);
    doc.setFontSize(tamanho);
  };
  const quebrar = (texto, largo) =>
    texto.split("\n").flatMap((parte) => doc.splitTextToSize(textoParaPdf(parte), largo));
  /** As linhas no meio da altura da casa que começa em `y`. */
  const noMeio = (textos, onde, alto, passo, opcoes) => {
    const tamanho = doc.getFontSize() * MM;
    const primeira = y + (alto - (textos.length - 1) * passo + tamanho * 0.72) / 2;
    doc.text(textos, onde, primeira, { lineHeightFactor: passo / tamanho, ...opcoes });
  };
  const casa = ([, de, ate], alto) => doc.rect(x(de), y, x(ate) - x(de), alto);
  const contorno = (de, ate) => {
    doc.setLineWidth(GROSSA);
    doc.rect(x(0), de, largura, ate - de);
    doc.setLineWidth(FINA);
  };
  const faixa = (alto) => {
    doc.setFillColor(...VERDE); // o texto usa a mesma tinta: sem repetir, a faixa sai preta
    doc.rect(x(0), y, largura, alto, "F");
    contorno(y, y + alto);
  };
  /** A maior letra em que o valor cabe no campo, sem partir palavra enquanto der. Na menor, o que sobra é cortado. */
  const ajustar = (valor, largo, alto) => {
    const palavras = textoParaPdf(valor).split(" ");
    for (let tamanho = 10; ; tamanho -= 0.5) {
      fonte(tamanho, "bold");
      const textos = quebrar(valor, largo);
      const passo = tamanho * MM * 1.15; // o padrão do jsPDF
      const inteiro = palavras.every((palavra) => doc.getTextWidth(palavra) <= largo);
      const cabem = Math.floor(alto / passo);
      if (tamanho <= 4 || (inteiro && textos.length <= cabem))
        return { textos: textos.slice(0, cabem), passo };
    }
  };

  fonte(7.5);
  const pe = folha.pe.flatMap((texto) => quebrar(texto, largura - 20));
  const fim = PE - pe.length * 3.3 - 2;

  faixa(ALTO.campo);
  fonte(14, "bold");
  noMeio([folha.titulo], LARGURA / 2, ALTO.campo, 0, centro);
  y += ALTO.campo;
  for (const campos of folha.cabecalho) {
    let de = 0;
    for (const { rotulo, valor, colunas: quantas } of campos) {
      const lugar = [rotulo, de, de + quantas];
      const rotulos = rotulo.split("\n");
      const esquerda = x(de) + FOLGA;
      de += quantas;
      casa(lugar, ALTO.campo);
      fonte(9);
      doc.text(rotulos, esquerda, y + 4, { lineHeightFactor: 3.8 / (9 * MM) });
      if (!valor) continue;
      const livre = ALTO.campo - rotulos.length * 3.8 - 1.7;
      const { textos, passo } = ajustar(valor, util(lugar), livre);
      doc.text(textos, esquerda, y + ALTO.campo - 1.3 - (textos.length - 1) * passo);
    }
    y += ALTO.campo;
  }
  contorno(TOPO, y);
  faixa(ALTO.faixa);
  y += ALTO.faixa;

  let topo; // da tabela, nesta página
  const abrirTabela = () => {
    topo = y;
    fonte(9.5, "bold");
    for (const coluna of TABELA) {
      casa(coluna, ALTO.cabeca);
      noMeio(coluna[0].split("\n"), meio(coluna), ALTO.cabeca, 5.1, centro);
    }
    y += ALTO.cabeca;
    contorno(topo, y);
  };
  abrirTabela();
  for (const { item, coluna, observacao } of folha.linhas) {
    fonte(letra, peso);
    const textos = quebrar(item, util(ITEM));
    fonte(8);
    const notas = quebrar(observacao, util(OBSERVACOES));
    const alto = Math.max(textos.length * 4.9, notas.length * 3.5) + 1.1;
    if (y + alto > fim) {
      contorno(topo, y);
      doc.addPage();
      y = TOPO;
      abrirTabela();
    }
    for (const lugar of TABELA) casa(lugar, alto);
    fonte(letra, peso);
    noMeio(textos, x(0) + FOLGA, alto, 4.9);
    fonte(8);
    noMeio(notas, x(5) + FOLGA, alto, 3.5);
    fonte(11, "bold");
    if (coluna) noMeio(["X"], meio(RESPOSTAS[coluna]), alto, 0, centro);
    y += alto;
  }
  contorno(topo, y);

  const paginas = doc.getNumberOfPages();
  for (let pagina = 1; pagina <= paginas; pagina++) {
    doc.setPage(pagina);
    fonte(7.5);
    pe.forEach((texto, i) => doc.text(texto, x(0), PE - (pe.length - 1 - i) * 3.3));
    doc.text(`Página ${pagina} de ${paginas}`, x(7), PE, { align: "right" });
  }
}

/** `guia`: o que a cam_guia_ver devolve; `anexo`: 10 ou 16. */
export async function baixarFolha(guia, anexo) {
  const folha = folhaDoGuia(guia, anexo);
  const { jsPDF } = await import("jspdf").catch(() => {
    throw new Error(MSG_SEM_BIBLIOTECA_PDF);
  });
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  desenhar(doc, folha, MEDIDAS[anexo]);
  doc.save(folha.arquivo);
}

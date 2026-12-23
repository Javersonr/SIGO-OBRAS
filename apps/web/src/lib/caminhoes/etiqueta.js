// A etiqueta colada no caminhão: folha A6 com o QR que abre o checklist dele no celular.
import { MSG_SEM_BIBLIOTECA_PDF } from "@/lib/certificado-ead-falhas";
import { qrPng } from "@/lib/qr-png";
import { urlPublica } from "@/lib/url-publica";

const MEIO = 52.5;
const LARGURA = 95;
const ALTURA_DO_NOME = 26;
const MM = 0.3528; // um ponto de letra, em mm
const ENTRE_LINHAS = 1.15; // o padrão do jsPDF

/** A maior letra em que o nome cabe, sem partir palavra enquanto der. */
function ajustarNome(doc, nome) {
  for (let letra = 40; ; letra -= 2) {
    doc.setFontSize(letra);
    const linhas = doc.splitTextToSize(nome, LARGURA);
    const alto = linhas.length * letra * MM * ENTRE_LINHAS;
    const inteiro = nome.split(/\s+/).every((palavra) => doc.getTextWidth(palavra) <= LARGURA);
    if (letra <= 12 || (inteiro && alto <= ALTURA_DO_NOME)) return { linhas, letra, alto };
  }
}

/** Nível H: a etiqueta vive na lataria, com barro e risco. `gerarQr` existe para o teste. */
export async function etiqueta({ id, apelido, placa }, { gerarQr = qrPng } = {}) {
  const qr = await gerarQr(urlPublica(`/campo/?c=${id}`), { size: 512, level: "H", marginSize: 4 });
  if (!qr) throw new Error("O QR não ficou pronto. Tente de novo.");
  const { jsPDF } = await import("jspdf").catch(() => {
    throw new Error(MSG_SEM_BIBLIOTECA_PDF);
  });
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a6" });
  const centro = { align: "center" };
  doc.setFont("helvetica", "bold");
  const { linhas, letra, alto } = ajustarNome(doc, apelido);
  doc.text(linhas, MEIO, 6 + (ALTURA_DO_NOME - alto) / 2 + letra * MM * 0.85, centro);
  doc.setFontSize(22);
  if (placa) doc.text(placa, MEIO, 42, centro);
  doc.addImage(qr, "PNG", 13.5, 46, 78, 78, undefined, "FAST");
  doc.setFontSize(16);
  doc.text(["Aponte a câmera para", "conferir o caminhão"], MEIO, 132, centro);
  return doc;
}

export const nomeDaEtiqueta = (placa) =>
  `etiqueta-${String(placa ?? "").replace(/[^A-Za-z0-9]/g, "") || "caminhao"}.pdf`;

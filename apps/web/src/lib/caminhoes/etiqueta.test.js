import { beforeEach, describe, expect, it, vi } from "vitest";

// Anota o que foi desenhado, em mm; quem faz a folha continua sendo o jsPDF de verdade.
const folha = vi.hoisted(() => ({ textos: [], qr: null }));
vi.mock("jspdf", async (original) => {
  const real = await original();
  function JsPdfAnotado(...args) {
    const doc = new real.jsPDF(...args);
    const { text, addImage } = doc;
    doc.text = (texto, x, y, ...resto) => {
      const linhas = [texto].flat();
      const letra = doc.getFontSize() * 0.3528;
      folha.textos.push({
        linhas,
        largura: Math.max(...linhas.map((l) => doc.getTextWidth(l))),
        de: y - letra * 0.75,
        ate: y + letra * (1.15 * (linhas.length - 1) + 0.25),
      });
      return text.call(doc, texto, x, y, ...resto);
    };
    doc.addImage = (dados, tipo, x, y, w, h, ...resto) => {
      folha.qr = { x, w, h, de: y, ate: y + h };
      return addImage.call(doc, dados, tipo, x, y, w, h, ...resto);
    };
    return doc;
  }
  return { ...real, jsPDF: JsPdfAnotado };
});
const qrPng = vi.hoisted(() => vi.fn());
vi.mock("@/lib/qr-png", () => ({ qrPng }));

const { etiqueta, nomeDaEtiqueta } = await import("./etiqueta");
const { baixarCertificadoPdf, urlValidacao } = await import("@/lib/certificado-ead");

const PNG_1X1 =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const ID = "00000000-0000-4000-8000-000000000001";
const caminhao = (extra) => ({ id: ID, apelido: "Caminhão 1", placa: "AAA1A11", ...extra });

beforeEach(() => {
  folha.textos = [];
  folha.qr = null;
  qrPng.mockReset().mockResolvedValue(PNG_1X1);
});

describe("etiqueta do caminhão", () => {
  it("o QR abre o caminhão no endereço público e aguenta sujeira", async () => {
    await etiqueta(caminhao());
    expect(qrPng).toHaveBeenCalledWith(`https://www.sigoobras.com.br/campo/?c=${ID}`, {
      size: 512,
      level: "H",
      marginSize: 4,
    });
  });

  it("é uma folha A6 com o nome, a placa e a frase, sem o endereço nem o número do caminhão", async () => {
    const doc = await etiqueta(caminhao());
    expect(doc.getNumberOfPages()).toBe(1);
    expect(doc.internal.pageSize.getWidth()).toBeCloseTo(105, 0);
    expect(doc.internal.pageSize.getHeight()).toBeCloseTo(148, 0);
    expect(folha.textos.map((t) => t.linhas.join(" "))).toEqual([
      "Caminhão 1",
      "AAA1A11",
      "Aponte a câmera para conferir o caminhão",
    ]);
    expect(doc.output()).not.toContain(ID);
  });

  it.each([
    ["curto", "Munck"],
    ["comum", "Caminhão 1"],
    ["comprido", "Munck da equipe de manutenção de Araxá 2"],
    ["sem espaço", "CAMINHAODAEQUIPEDEMANUTENCAODEARAXAMG002"],
  ])("nome %s cabe na folha, sem encostar na placa, no QR e na frase", async (_, apelido) => {
    await etiqueta(caminhao({ apelido }));
    const [nome, placa, frase] = folha.textos;
    for (const t of folha.textos) expect(t.largura).toBeLessThanOrEqual(95);
    const emOrdem = [nome, placa, folha.qr, frase];
    expect(emOrdem[0].de).toBeGreaterThanOrEqual(5);
    emOrdem.slice(1).forEach((parte, i) => expect(parte.de).toBeGreaterThan(emOrdem[i].ate));
    expect(emOrdem.at(-1).ate).toBeLessThanOrEqual(143);
    expect(folha.qr.w).toBeGreaterThanOrEqual(70);
    expect(folha.qr.w).toBe(folha.qr.h);
    expect(folha.qr.x * 2 + folha.qr.w).toBe(105);
  });

  it("não parte palavra quando a letra menor resolve", async () => {
    await etiqueta(caminhao({ apelido: "Caminhão-munck-01" }));
    expect(folha.textos[0].linhas).toEqual(["Caminhão-munck-01"]);
  });

  it("caminhão sem placa ainda ganha a etiqueta", async () => {
    await etiqueta(caminhao({ placa: null }));
    expect(folha.textos).toHaveLength(2);
  });

  it("QR que não ficou pronto não vira folha em branco", async () => {
    await expect(etiqueta(caminhao(), { gerarQr: async () => null })).rejects.toThrow(
      "O QR não ficou pronto. Tente de novo."
    );
  });

  it("o nome do arquivo leva a placa, nunca o número do caminhão", () => {
    expect(nomeDaEtiqueta("AAA-1A11")).toBe("etiqueta-AAA1A11.pdf");
    expect(nomeDaEtiqueta(null)).toBe("etiqueta-caminhao.pdf");
  });
});

it("o certificado continua pedindo o mesmo QR de antes", async () => {
  await baixarCertificadoPdf({ codigo: "EAD-TESTE-0001", dados: {} }, { salvar: () => {} });
  expect(qrPng).toHaveBeenCalledWith(urlValidacao("EAD-TESTE-0001"), {
    size: 240,
    level: "M",
    marginSize: 1,
  });
});

import { afterEach, expect, it, vi } from "vitest";
import { reduzirArquivo, reduzirFoto } from "./foto.js";

afterEach(() => vi.unstubAllGlobals());

it("iPhone que não aceita a opção de virar a foto: abre sem ela, e reduz igual", async () => {
  const fechar = vi.fn();
  const abrir = vi.fn(async (_arquivo, opcao) => {
    if (opcao) throw new TypeError("imageOrientation");
    return { width: 3200, height: 1600, close: fechar };
  });
  const tela = {
    getContext: () => ({ drawImage: () => {} }),
    toBlob: (certo) => certo(new Blob(["foto"])),
  };
  vi.stubGlobal("createImageBitmap", abrir);
  vi.stubGlobal("document", { createElement: () => tela });

  const foto = await reduzirArquivo("arquivo", 640);

  expect(abrir).toHaveBeenCalledTimes(2);
  expect([tela.width, tela.height, foto.mime]).toEqual([640, 320, "image/jpeg"]);
  expect(fechar).toHaveBeenCalled();
});

/** Uma tela de mentira em que a foto pesa conforme a qualidade pedida: `peso(qualidade)` em KB. */
function telaQuePesa(peso) {
  const pedidas = [];
  const tela = {
    getContext: () => ({ drawImage: () => {}, fillRect: () => {}, fillText: () => {} }),
    toBlob: (certo, _mime, qualidade) => {
      pedidas.push(qualidade);
      certo(new Blob([new Uint8Array(peso(qualidade) * 1024)]));
    },
  };
  vi.stubGlobal("document", { createElement: () => tela });
  return pedidas;
}

it("foto comum: aperta até caber em 500 KB", async () => {
  const pedidas = telaQuePesa((q) => q * 1000); // 800, 650, 500 KB...
  const foto = await reduzirFoto("video", 1600, 1200);
  expect(pedidas).toEqual([0.8, 0.65, 0.5]);
  expect(foto.bytes.byteLength).toBe(500 * 1024);
});

it("foto da etiqueta: aperta menos, para dar para ler, e nunca abaixo de 0,6", async () => {
  const leve = telaQuePesa((q) => q * 1000); // 850 KB já cabe em 900
  await reduzirFoto("video", 1600, 1200, 1600, null, true);
  expect(leve).toEqual([0.85]);

  const pesada = telaQuePesa((q) => q * 2000); // nem a menor cabe: fica com a de 0,6
  const foto = await reduzirFoto("video", 1600, 1200, 1600, null, true);
  expect(pesada).toEqual([0.85, 0.75, 0.6]);
  expect(foto.bytes.byteLength).toBe(1200 * 1024); // abaixo dos 2 MB que o envio aceita
});

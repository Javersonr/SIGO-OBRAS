import { afterEach, expect, it, vi } from "vitest";
import { reduzirArquivo } from "./foto.js";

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

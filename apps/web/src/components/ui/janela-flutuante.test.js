import { describe, expect, it } from "vitest";
import { lugarDaLista } from "./janela-flutuante";

const campo = (top) => ({ top, bottom: top + 30, left: 100, width: 300 });
const tela = { innerHeight: 768 };

describe("lugarDaLista", () => {
  it("abre embaixo do campo quando cabe", () => {
    expect(lugarDaLista(campo(200), 300, tela)).toEqual({
      position: "fixed",
      left: 100,
      width: 300,
      top: 234,
      maxHeight: 300,
    });
  });

  it("na última linha, no pé da tela, abre em cima do campo", () => {
    expect(lugarDaLista(campo(700), 300, tela)).toMatchObject({ bottom: 72, maxHeight: 300 });
  });

  it("sem espaço para a lista inteira em lado nenhum, fica no lado maior e encolhe", () => {
    expect(lugarDaLista(campo(150), 300, { innerHeight: 400 })).toMatchObject({
      top: 184,
      maxHeight: 212,
    });
  });

  it("com o teclado do celular aberto, o que ele cobre não é espaço", () => {
    const comTeclado = { innerHeight: 768, visualViewport: { offsetTop: 0, height: 420 } };
    expect(lugarDaLista(campo(360), 300, comTeclado)).toMatchObject({ bottom: 412 });
  });
});

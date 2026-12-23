import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cuidarDaVersao } from "./versao.js";

const PARADO = {
  rota: { nome: "inicio" },
  terminando: false,
  entrando: false,
  digitando: false,
};
let ouvintes, estado, esperando, controller, recarregou, mudouOControle;

beforeEach(async () => {
  ouvintes = [];
  estado = PARADO;
  recarregou = 0;
  esperando = { postMessage: vi.fn() };
  controller = {};
  vi.stubGlobal("navigator", {
    serviceWorker: {
      get controller() {
        return controller;
      },
      addEventListener: (nome, f) => nome === "controllerchange" && (mudouOControle = f),
      register: async () => ({ waiting: esperando }),
    },
  });
  vi.stubGlobal("document", { addEventListener() {}, hidden: false });
  vi.stubGlobal("window", { location: { reload: () => (recarregou += 1) } });
});
afterEach(() => vi.unstubAllGlobals());

const abrir = async (comeco) => {
  estado = comeco;
  cuidarDaVersao({ estado: () => estado, ouvir: (f) => ouvintes.push(f) });
  await Promise.resolve();
  await Promise.resolve();
};

it("a versão nova espera a pessoa sair da pergunta, da câmera do código e da entrada", async () => {
  await abrir({ ...PARADO, rota: { nome: "ler_codigo" } });
  for (const meio of [
    { ...PARADO, entrando: true },
    { ...PARADO, digitando: true },
    { ...PARADO, rota: { nome: "trabalho" } },
    { ...PARADO, terminando: true },
  ]) {
    estado = meio;
    ouvintes.forEach((f) => f());
  }
  expect(esperando.postMessage).not.toHaveBeenCalled();
  estado = PARADO;
  ouvintes.forEach((f) => f());
  expect(esperando.postMessage).toHaveBeenCalledWith("trocar");
  mudouOControle();
  expect(recarregou).toBe(1);
});

it("a troca pedida em outra janela recarrega esta também", async () => {
  esperando = null;
  await abrir({ ...PARADO, rota: { nome: "trabalho" } });
  mudouOControle();
  expect(recarregou).toBe(1);
});

it("a primeira instalação também muda o controle, mas não recarrega a página", async () => {
  esperando = null;
  controller = null;
  await abrir(PARADO);
  mudouOControle();
  expect(recarregou).toBe(0);
});

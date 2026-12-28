import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const reduzirFoto = vi.fn();
vi.mock("@/campo/dados/foto", () => ({ reduzirFoto }));

const ouvintes = new Set();
const pagina = {
  hidden: false,
  addEventListener: (_tipo, f) => ouvintes.add(f),
  removeEventListener: (_tipo, f) => ouvintes.delete(f),
};
const sairDaPagina = (sim) => {
  pagina.hidden = sim;
  [...ouvintes].forEach((f) => f());
};
const celular = {};
vi.stubGlobal("document", pagina);
vi.stubGlobal("navigator", {
  mediaDevices: {
    getUserMedia: () =>
      new Promise((certo, errado) =>
        setTimeout(
          () => (celular.recusa ? errado(celular.recusa) : certo(imagem())),
          celular.demora
        )
      ),
  },
});
afterAll(() => vi.unstubAllGlobals());
const { ligarNaPagina } = await import("./camera-da-pagina");

function imagem() {
  const faixa = { readyState: "live", stop: () => (faixa.readyState = "ended") };
  celular.faixas.push(faixa);
  return { getTracks: () => [faixa], getVideoTracks: () => [faixa] };
}
const ligadas = () => celular.faixas.filter((f) => f.readyState === "live").length;
const passar = (ms) => vi.advanceTimersByTimeAsync(ms);

let modos;
let camera;
const abrir = (demora = 500) => {
  celular.demora = demora;
  modos = [];
  const video = { videoWidth: 1920, videoHeight: 1080, pause: vi.fn(), play: async () => {} };
  camera = ligarNaPagina({ current: video }, (modo) => modos.push(modo));
};
const abrirJa = async () => {
  abrir();
  await passar(600);
  expect(modos).toEqual(["abrindo", "viva"]);
};

const usar = async () => {
  const foto = camera.usar();
  foto.catch(() => {});
  await passar(500);
  return foto;
};

beforeEach(async () => {
  vi.useFakeTimers();
  sairDaPagina(true); // a câmera do teste anterior desliga
  await passar(10000);
  ouvintes.forEach((f) => f !== [...ouvintes][0] && ouvintes.delete(f)); // fica só o da própria câmera
  Object.assign(celular, { faixas: [], recusa: null });
  pagina.hidden = false;
  reduzirFoto.mockReset().mockResolvedValue({ bytes: new Uint8Array([1, 2]), mime: "image/jpeg" });
});

describe("a câmera dentro da página", () => {
  it("abre, tira e entrega a foto; fechou, desliga", async () => {
    await abrirJa();
    camera.tirar();
    expect(modos.at(-1)).toBe("parada");
    const foto = await usar();
    expect([foto.name, foto.type, foto.size]).toEqual(["foto.jpg", "image/jpeg", 2]);
    camera.fechar();
    await passar(3100);
    expect(ligadas()).toBe(0);
  });

  it("não saiu a foto: diz para tirar outra", async () => {
    reduzirFoto.mockRejectedValue(new Error("canvas"));
    await abrirJa();
    camera.tirar();
    await expect(usar()).rejects.toThrow("A foto não saiu. Tire outra.");
    camera.outra();
    expect(modos.at(-1)).toBe("viva");
  });

  it("o celular nega: oferece a câmera dele", async () => {
    celular.recusa = Object.assign(new Error("não"), { name: "NotAllowedError" });
    abrir();
    await passar(600);
    expect(modos).toEqual(["abrindo", "negada"]);
  });

  it("quem demora a dar a permissão ainda abre a câmera", async () => {
    abrir(20000);
    await passar(8100);
    expect(modos).toEqual(["abrindo", "fechada"]);
    await passar(12000);
    expect(modos.at(-1)).toBe("viva");
  });

  it("chamou a câmera do celular: a da página não abre por cima, e a foto chega", async () => {
    abrir(20000);
    await passar(8100);
    camera.chamarCelular();
    await passar(12000);
    expect(modos).toEqual(["abrindo", "fechada"]);
  });

  it("parou com a tela aberta: a do celular entra no lugar e fica na volta para a página", async () => {
    await abrirJa();
    celular.faixas[0].stop();
    camera.tirar();
    expect(modos.at(-1)).toBe("fechada");
    expect(reduzirFoto).not.toHaveBeenCalled();
    sairDaPagina(true);
    sairDaPagina(false);
    await passar(1000);
    expect(modos.at(-1)).toBe("fechada");
  });

  it("a tela apagou depois de tirar: a foto continua lá, e dá para tirar outra", async () => {
    await abrirJa();
    camera.tirar();
    expect(reduzirFoto).toHaveBeenCalledTimes(1); // guardada na hora: depois a imagem se perde
    sairDaPagina(true);
    expect(ligadas()).toBe(0);
    sairDaPagina(false);
    await passar(1000);
    expect(modos.at(-1)).toBe("parada");
    expect((await usar()).size).toBe(2);
    camera.outra();
    await passar(1000);
    expect(modos.slice(-2)).toEqual(["abrindo", "viva"]);
  });

  it("saiu e voltou enquanto abria: abre uma vez, sem dizer que não abriu", async () => {
    abrir(2000);
    await passar(500);
    sairDaPagina(true);
    await passar(200);
    sairDaPagina(false);
    await passar(3000);
    expect(modos).toEqual(["abrindo", "abrindo", "viva"]);
    expect(ligadas()).toBe(1);
  });

  it.each([
    ["fechou a tela", () => camera.fechar()],
    ["foi para outro aplicativo", () => sairDaPagina(true)],
  ])("%s antes de a câmera abrir: ela não fica ligada", async (_como, sair) => {
    abrir(6000);
    await passar(500);
    sair();
    await passar(10000);
    expect(celular.faixas).toHaveLength(1);
    expect(ligadas()).toBe(0);
  });
});

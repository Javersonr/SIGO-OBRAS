import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const AGORA = Date.parse("2026-12-28T10:00:00.000Z");
const PATIO = { latitude: -15.7939, longitude: -47.8828, accuracy: 8 };

/** O GPS do celular, de mentira: guarda quem está ouvindo e entrega a posição quando o teste manda. */
function gps() {
  const vigias = new Map();
  let proxima = 1;
  const pedidos = [];
  return {
    pedidos,
    vivas: () => vigias.size,
    watchPosition(certo, erro, opcoes) {
      pedidos.push(opcoes);
      vigias.set(proxima, { certo, erro });
      proxima += 1;
      return proxima - 1;
    },
    clearWatch: (id) => vigias.delete(id),
    entregar: (coords = PATIO, timestamp = Date.now()) =>
      [...vigias.values()].forEach((v) => v.certo({ coords, timestamp })),
    falhar: (code) => [...vigias.values()].forEach((v) => v.erro({ code })),
  };
}

let aparelho;
let lugar;
beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(AGORA);
  aparelho = gps();
  vi.stubGlobal("navigator", { geolocation: aparelho });
  vi.resetModules();
  lugar = await import("./lugar.js");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const passar = (segundos) => vi.advanceTimersByTime(segundos * 1000);

describe("o lugar escrito na foto", () => {
  it("vale um minuto: mais velho que isso, a foto sai sem localização", () => {
    lugar.procurarLugar();
    expect(lugar.lugarAgora()).toBeNull();
    aparelho.entregar();
    expect(lugar.lugarAgora()).toMatchObject({ lat: -15.7939, lon: -47.8828, erro: 8 });
    passar(59);
    expect(lugar.lugarAgora()).not.toBeNull();
    passar(2);
    expect(lugar.lugarAgora()).toBeNull();
    expect(aparelho.pedidos).toEqual([{ enableHighAccuracy: true, maximumAge: 15_000 }]);
  });

  it("a idade é a da posição, não a da entrega; relógio do GPS sem sentido não vale", () => {
    lugar.procurarLugar();
    aparelho.entregar(PATIO, Date.now() - 10_000); // o aparelho entregou uma guardada, de 10 segundos atrás
    passar(49);
    expect(lugar.lugarAgora()).not.toBeNull();
    passar(2);
    expect(lugar.lugarAgora()).toBeNull();
    aparelho.entregar(PATIO, Date.now() - 180_000); // uma guardada de três minutos atrás não vale
    expect(lugar.lugarAgora()).toBeNull();
    for (const torto of [Date.now() + 3_600_000, 978_307_200_000, undefined, Number.NaN]) {
      aparelho.entregar(PATIO, torto);
      expect(lugar.lugarAgora()).toMatchObject({ visto: Date.now() });
    }
  });

  it("parou de procurar: esquece a última, mesmo nova (o caminhão pode ter andado)", () => {
    lugar.procurarLugar();
    lugar.largarLugar(); // saiu da tela de foto
    passar(50);
    aparelho.entregar();
    passar(9);
    expect(lugar.lugarAgora()).not.toBeNull();
    passar(2); // um minuto depois de sair: a procura para
    expect(aparelho.vivas()).toBe(0);
    expect(lugar.lugarAgora()).toBeNull();
    lugar.procurarLugar(); // abriu a câmera em outro lugar: sem resposta nova, sem localização
    expect(lugar.lugarAgora()).toBeNull();
    aparelho.entregar({ latitude: -15.9, longitude: -48.1, accuracy: 12 });
    expect(lugar.lugarAgora()).toMatchObject({ lat: -15.9, lon: -48.1 });
  });

  it("outra tela de foto antes de um minuto: continua a mesma procura", () => {
    lugar.procurarLugar();
    aparelho.entregar();
    lugar.largarLugar();
    passar(30);
    lugar.procurarLugar();
    passar(45);
    expect(aparelho.vivas()).toBe(1);
    expect(aparelho.pedidos).toHaveLength(1);
  });

  it("a procura ficou calada por mais de um minuto: a tela de foto seguinte pede de novo", () => {
    lugar.procurarLugar();
    aparelho.entregar();
    passar(70);
    lugar.procurarLugar();
    expect(aparelho.pedidos).toHaveLength(2);
    expect(aparelho.vivas()).toBe(1);
    // esperando a primeira resposta, não recomeça a cada tela: o GPS frio nunca responderia
    lugar.procurarLugar();
    lugar.procurarLugar();
    expect(aparelho.pedidos).toHaveLength(2);
  });

  it("a pessoa não deixou: não pergunta de novo; sem sinal: continua procurando", () => {
    lugar.procurarLugar();
    aparelho.falhar(2);
    expect(aparelho.vivas()).toBe(1);
    aparelho.falhar(1);
    expect(aparelho.vivas()).toBe(0);
    lugar.procurarLugar();
    expect(aparelho.pedidos).toHaveLength(1);
    expect(lugar.lugarAgora()).toBeNull();
  });
});

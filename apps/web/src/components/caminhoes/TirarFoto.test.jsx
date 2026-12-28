import React from "react";
import { afterAll, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/api/sigoClient", () => ({ sigo: {}, supabase: {}, resolveStorageUrl: vi.fn() }));
vi.mock("@/components/ui/sheet-modal", () => ({
  default: ({ title, children, footer }) => (
    <section>
      <h2>{title}</h2>
      {children}
      {footer}
    </section>
  ),
}));
vi.stubGlobal("window", { location: { hostname: "", origin: "" } });
afterAll(() => vi.unstubAllGlobals());
const { cameraNaPagina, EscolherArquivo, TelaDaCamera } = await import("./TirarFoto");

const ANDROID = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/159.0.0.0 Mobile";
const SAMSUNG = "Mozilla/5.0 (Linux; Android 10; K) SamsungBrowser/29.0 Chrome/136.0.0.0 Mobile";
const SITE_DE_COMPUTADOR = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/159.0.0.0";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/159.0.0.0";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) Version/26.0 Mobile Safari";
const IPAD = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/26.0 Safari/605.1.15";
const janela = (userAgent, dedo) => ({
  navigator: { userAgent },
  matchMedia: (pergunta) => ({ matches: dedo && pergunta === "(pointer: coarse)" }),
});
const texto = (html) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

describe("quem abre a câmera", () => {
  it.each([
    ["Chrome no Android", ANDROID, true, "image/*", true],
    ["navegador da Samsung", SAMSUNG, true, "image/jpeg,image/png,image/webp", true],
    ["Android com caneta, que não se diz de toque", ANDROID, false, "image/*", true],
    ["Android em site para computador", SITE_DE_COMPUTADOR, true, "image/*", true],
    ["Android num campo que aceita PDF", ANDROID, true, "application/pdf,image/*", false],
    ["iPhone", IPHONE, true, "image/*", false],
    ["iPad", IPAD, true, "image/*", false],
    ["computador", WINDOWS, false, "image/*", false],
  ])("%s", (_nome, aparelho, dedo, tipos, naPagina) => {
    expect(cameraNaPagina(tipos, janela(aparelho, dedo))).toBe(naPagina);
  });

  it("navegador que não sabe dizer se é de toque fica no campo de arquivo", () => {
    expect(cameraNaPagina("image/*", { navigator: { userAgent: SITE_DE_COMPUTADOR } })).toBe(false);
  });
});

describe("a câmera dentro da página", () => {
  const ver = (modo, mais) =>
    renderToStaticMarkup(<TelaDaCamera nome="Cavadeira" tipos="image/*" modo={modo} {...mais} />);
  const travado = (html, nome) =>
    new RegExp(`<button[^>]*disabled=""[^>]*>(?:(?!</button>).)*${nome}`).test(html);

  it("aberta: o nome no alto, a galeria e o botão de tirar", () => {
    const html = ver("viva");
    expect(texto(html)).toBe("Tirar foto Cavadeira Galeria Tirar foto");
    expect(travado(html, "Tirar foto")).toBe(false);
    expect(html).not.toContain("capture");
  });

  it("abrindo: diz que está abrindo, e o botão de tirar espera", () => {
    const html = ver("abrindo");
    expect(texto(html)).toContain("Abrindo a câmera...");
    expect(travado(html, "Tirar foto")).toBe(true);
  });

  it("depois de tirar: usa ou tira outra", () => {
    expect(texto(ver("parada"))).toBe("Ficou boa? Cavadeira Tirar outra Usar esta foto");
    expect(travado(ver("parada", { ocupado: true }), "Usar esta foto")).toBe(true);
  });

  it.each([
    ["negada", "O celular não deixou usar a câmera aqui. Para liberar, toque no desenho"],
    ["fechada", "A câmera não abriu aqui. Use um dos botões de baixo."],
  ])("%s: diz por quê e chama a câmera do celular", (modo, porQue) => {
    const html = ver(modo);
    expect(texto(html)).toContain(porQue);
    expect(texto(html)).toMatch(/Galeria Câmera$/);
    expect(html).toMatch(/<input type="file" accept="image\/\*" capture="environment"/);
    expect(html).toMatch(/<div hidden=""[^>]*>\s*<video/);
  });

  it("a galeria não sai do lugar quando a câmera não abre: a foto escolhida não se perde", () => {
    const galeria = (modo) => ver(modo).match(/<div class="grid[^>]*><label.*?<\/label>/)[0];
    expect(galeria("abrindo")).toBe(galeria("viva"));
    expect(galeria("abrindo")).toBe(galeria("fechada"));
  });
});

describe("escolher um arquivo", () => {
  const pedir = (mais) =>
    renderToStaticMarkup(
      <EscolherArquivo tipos="image/jpeg,image/png" escolher={() => {}} {...mais}>
        Foto do conserto ou da nota
      </EscolherArquivo>
    );

  it("diz o que pede, e depois o nome do que foi escolhido", () => {
    expect(texto(pedir())).toBe("Foto do conserto ou da nota");
    expect(texto(pedir({ arquivo: { name: "nota.jpg" } }))).toBe("nota.jpg");
  });

  it("no Android a foto do conserto abre a câmera; o laudo em PDF continua nos arquivos", () => {
    vi.stubGlobal("navigator", { userAgent: ANDROID });
    expect(pedir()).toMatch(/^<button type="button"/);
    expect(pedir({ tipos: "application/pdf,image/jpeg" })).toMatch(/^<label.*type="file"/);
    vi.stubGlobal("navigator", { userAgent: "" });
  });
});

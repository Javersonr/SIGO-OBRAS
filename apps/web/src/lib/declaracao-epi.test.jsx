import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

// Sem DOM: o painel é desenhado direto, e cada botão guarda o que faz para o teste poder tocar nele.
const tela = vi.hoisted(() => ({ botoes: {}, impresso: "", janelas: 0 }));
vi.stubGlobal("window", {
  open: () => {
    tela.janelas++;
    return {
      document: { write: (html) => (tela.impresso += html), close() {}, images: [] },
      focus() {},
      print() {},
      close() {},
    };
  },
});
vi.stubGlobal("localStorage", { getItem: () => null, setItem() {} });
vi.stubGlobal("React", React); // a ficha da entrega não importa o React: no site, quem põe é o Vite
vi.useFakeTimers();
afterAll(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
vi.mock("@/api/sigoClient", () => ({
  sigo: { entities: {} },
  resolveStorageUrl: async () => null,
}));
vi.mock("@/components/ui/button", () => ({
  Button: ({ children, onClick }) => {
    const nome = [children].flat().filter((parte) => typeof parte === "string");
    tela.botoes[nome.join("").trim()] = onClick;
    return null;
  },
}));
vi.mock("@/components/ui/sheet", () => {
  const Passa = ({ children }) => children ?? null;
  return { Sheet: Passa, SheetContent: Passa, SheetHeader: Passa, SheetTitle: Passa };
});
vi.mock("@/components/seguranca/ImportarTreinamentosZip", () => ({ default: () => null }));

const { declaracaoDeEPI, recebimentoDeEPI } = await import("./declaracao-epi");
const { default: ConfirmarEntregaModal } =
  await import("@/components/ferramental/ConfirmarEntregaModal");
const { default: ImprimirFichaEntregaModal } =
  await import("@/components/ferramental/ImprimirFichaEntregaModal");
const { default: VisualizarEPIModal } = await import("@/components/seguranca/VisualizarEPIModal");

const EMPRESA = { id: "e1", razao_social: "OBRAS & REDES LTDA", cnpj: "11222333000181" };
const RECEBIMENTO =
  "Recebo da Empresa OBRAS & REDES LTDA, CNPJ nº 11.222.333/0001-81, para meu uso obrigatório os EPI's " +
  "(equipamentos de proteção individual) constantes nesta ficha, os quais me obrigo a utilizar corretamente " +
  "durante o tempo em que permanecerem ao meu dispor";
const DECLARACAO =
  `${RECEBIMENTO}, observando as medidas gerais de disciplina e uso que integram a NR-06 - Equipamento de ` +
  "Proteção Individual - EPI's da portaria nº 3.214 de 08/junho/1978. Declaro saber também que terei que " +
  "devolvê-los no ato do meu desligamento da empresa.";

/** Só o que a pessoa lê. */
const texto = (html) =>
  html
    .replace(/<style>[\s\S]*?<\/style>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
const entrega = {
  id: "t1",
  funcionario_nome: "Funcionário Teste",
  itens: JSON.stringify([{ tipo: "EPI", descricao: "Capacete", quantidade: 1 }]),
};
const daEntrega = { open: true, onOpenChange() {}, entrega };

beforeEach(() => {
  tela.botoes = {};
  tela.impresso = "";
  tela.janelas = 0;
});

describe("declaração da ficha de EPI", () => {
  it("leva o nome e o CNPJ da empresa em uso", () => {
    expect(recebimentoDeEPI(EMPRESA)).toBe(RECEBIMENTO);
    expect(declaracaoDeEPI(EMPRESA)).toBe(DECLARACAO);
  });

  it("sem razão social usa o nome; sem cadastro, deixa a linha para escrever", () => {
    expect(declaracaoDeEPI({ nome: "Obras" })).toMatch(
      /^Recebo da Empresa Obras, CNPJ nº _{10,}, para/
    );
    for (const vazia of [null, undefined, {}, { razao_social: " ", cnpj: "" }])
      expect(declaracaoDeEPI(vazia)).toMatch(/^Recebo da Empresa _{10,}, CNPJ nº _{10,}, para/);
  });
});

describe("as fichas impressas", () => {
  it("ficha do funcionário, em RH & Segurança", () => {
    const html = renderToStaticMarkup(
      <VisualizarEPIModal
        open
        onOpenChange={() => {}}
        funcionario={{ id: "f1", nome_completo: "Funcionário Teste" }}
        epis={[]}
        empresaAtiva={EMPRESA}
      />
    );
    expect(texto(html)).toContain(DECLARACAO);
  });

  it("ficha da entrega confirmada", () => {
    const html = renderToStaticMarkup(
      <ConfirmarEntregaModal {...daEntrega} empresaAtiva={EMPRESA} />
    );
    expect(texto(html)).toContain(`${RECEBIMENTO}. LOCAL:`);
  });

  it("lista de entrega de EPIs", async () => {
    renderToStaticMarkup(<ImprimirFichaEntregaModal {...daEntrega} empresaAtiva={EMPRESA} />);
    await tela.botoes.EPIs();
    expect(texto(tela.impresso)).toContain(DECLARACAO);
    // o nome vem do cadastro: entra escapado na página de impressão
    expect(tela.impresso).toContain("OBRAS &amp; REDES LTDA");
  });

  it("as duas listas saem numa janela só: a segunda o navegador barra", async () => {
    renderToStaticMarkup(<ImprimirFichaEntregaModal {...daEntrega} empresaAtiva={EMPRESA} />);
    await tela.botoes.Ambos();
    expect(tela.janelas).toBe(1);
    expect(texto(tela.impresso)).toMatch(
      /LISTA DE ENTREGA DE FERRAMENTAS.*LISTA DE ENTREGA DE EPIs/
    );
  });
});

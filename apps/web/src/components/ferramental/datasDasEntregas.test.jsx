import React from "react";
import process from "node:process";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";

// `data_solicitacao`, `data_entrega` e `inspecao_caminhao.data_inspecao` são timestamptz: o banco devolve
// "2026-12-21T00:00:00+00:00" ou um instante com hora. Somar "T12:00:00" dava data inválida, e o `format` do
// date-fns lançava erro ao desenhar a tela.
vi.hoisted(() => {
  globalThis.window ??= {};
});
vi.mock("@/api/sigoClient", () => ({
  sigo: { entities: {} },
  resolveStorageUrl: async () => null,
}));
// Painel lateral e abas sem DOM: o conteúdo é desenhado direto, inclusive o da aba fechada.
const Passa = vi.hoisted(
  () =>
    ({ children }) =>
      children ?? null
);
vi.mock("@/components/ui/sheet", () => ({
  Sheet: Passa,
  SheetContent: Passa,
  SheetHeader: Passa,
  SheetTitle: Passa,
}));
vi.mock("@/components/ui/tabs", () => ({
  Tabs: Passa,
  TabsList: Passa,
  TabsTrigger: Passa,
  TabsContent: Passa,
}));
vi.mock("@/components/ferramental/InspecaoCaminhaoCampoModal", () => ({ default: () => null }));
vi.mock("@/components/seguranca/SolicitarEntregaCaminhaoModal", () => ({ default: () => null }));

import ImprimirFichaEntregaModal from "./ImprimirFichaEntregaModal";
import CaminhoesTab from "@/components/seguranca/CaminhoesTab";

const fusoOriginal = process.env.TZ;
beforeAll(() => {
  process.env.TZ = "America/Sao_Paulo";
});
afterAll(() => {
  if (fusoOriginal === undefined) delete process.env.TZ;
  else process.env.TZ = fusoOriginal;
});

describe("ficha de entrega", () => {
  const desenhar = (entrega) =>
    renderToStaticMarkup(
      <ImprimirFichaEntregaModal
        open
        onOpenChange={() => {}}
        entrega={{ funcionario_nome: "Funcionário Teste", itens: "[]", ...entrega }}
      />
    );

  it("mostra solicitação e entrega no dia certo, com o formato que o banco devolve", () => {
    const html = desenhar({
      data_solicitacao: "2026-12-20T00:00:00+00:00", // gravada só com o dia
      data_entrega: "2026-12-22T02:30:00.123+00:00", // 23h30 de 21/12 em Brasília
    });
    expect(html).toContain("20/12/2026");
    expect(html).toContain("21/12/2026");
  });

  it("entrega ainda não feita sai com traço", () => {
    const html = desenhar({ data_solicitacao: "2026-12-20T00:00:00+00:00", data_entrega: null });
    expect(html).toMatch(/Data Entrega:<\/span> <strong>-<\/strong>/);
  });
});

describe("histórico de inspeções de caminhão", () => {
  it("mostra a data da inspeção", () => {
    const html = renderToStaticMarkup(
      <CaminhoesTab
        caminhoes={[]}
        funcionarios={[]}
        inspecoesCaminhao={[
          { id: "i1", data_inspecao: "2026-12-21T00:00:00+00:00", status: "Aprovado" },
        ]}
      />
    );
    expect(html).toContain("21/12/2026");
  });
});

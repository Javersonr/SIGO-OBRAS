import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const tela = vi.hoisted(() => {
  globalThis.window ??= {};
  return { empresa: {} };
});
const aba = vi.hoisted(() => (nome) => ({ default: () => `conteúdo de ${nome}` }));
vi.mock("react-router-dom", () => ({ useSearchParams: () => [new URLSearchParams(), vi.fn()] }));
vi.mock("@/Layout", () => ({ useEmpresa: () => tela.empresa }));
vi.mock("@/api/sigoClient", () => ({ sigo: {} }));
vi.mock("@/components/financeiro/ResumoTab", () => aba("Resumo"));
vi.mock("@/components/financeiro/ReceitasTab", () => aba("Receitas"));
vi.mock("@/components/financeiro/DespesasTab", () => aba("Despesas"));
vi.mock("@/components/financeiro/DocumentosWhatsAppTab", () => aba("Documentos"));
vi.mock("@/components/financeiro/RecorrentesTab", () => aba("Recorrentes"));
vi.mock("@/components/financeiro/RelatoriosTab", () => aba("Relatórios"));
vi.mock("@/components/financeiro/TransferenciasTab", () => aba("Transferências"));
vi.mock("@/components/financeiro/ContasExtratosTab", () => aba("Contas"));

const { default: Financeiro } = await import("@/pages/Financeiro");

const abrir = (empresa) => {
  tela.empresa = {
    empresaAtiva: { id: "e1" },
    empresas: [],
    temPermissao: () => false,
    ...empresa,
  };
  return renderToStaticMarkup(<Financeiro />);
};

describe("abas do Financeiro", () => {
  it("o administrador vê todas e começa no Resumo", () => {
    const html = abrir({ perfil: "Admin" });
    const abas = [...html.matchAll(/role="tab"[^>]*>([^<]+)</g)].map((achado) => achado[1]);
    expect(abas).toEqual([
      "Resumo",
      "Receitas",
      "Despesas",
      "Documentos do WhatsApp",
      "Recorrentes",
      "Relatórios",
      "Transferências",
      "Contas e Extratos",
    ]);
    expect(html).toContain("conteúdo de Resumo");
  });

  it("quem só tinha a aba Pré-Lançamentos, que saiu, vê o aviso, não o Resumo", () => {
    const html = abrir({
      perfil: "Gestor",
      temPermissao: (modulo, aba) => modulo === "Financeiro" && aba === "Pré-Lançamentos",
    });
    expect(html).toContain("Você não tem acesso a nenhuma aba do Financeiro");
    expect(html).not.toContain("conteúdo de");
  });

  it("quem não tem caixinha nenhuma continua abrindo no Resumo", () => {
    const html = abrir({ perfil: "Gestor" });
    expect(html).toContain("conteúdo de Resumo");
    expect(html).not.toContain("Você não tem acesso");
  });
});

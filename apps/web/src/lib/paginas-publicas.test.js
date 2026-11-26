import { describe, it, expect } from "vitest";
import {
  PAGINAS_FORNECEDOR,
  PAGINAS_PUBLICAS,
  ehPaginaPublica,
  paginaDoCaminho,
} from "./paginas-publicas";

describe("páginas públicas", () => {
  it("portais (fornecedor, funcionário, cliente) e login são públicos", () => {
    for (const p of [
      "FornecedorLogin",
      "AcessoFornecedor",
      "HistoricoCotacoes",
      "ClientePortal",
      "PortalFuncionario",
      "ReciboPagamento",
      "EntrarSistema",
    ]) {
      expect(ehPaginaPublica(p)).toBe(true);
    }
    expect(PAGINAS_FORNECEDOR).toContain("HistoricoCotacoes");
    expect(PAGINAS_PUBLICAS).toContain("EntrarSistema");
  });

  it("páginas do sistema não são públicas", () => {
    expect(ehPaginaPublica("Dashboard")).toBe(false);
    expect(ehPaginaPublica("Financeiro")).toBe(false);
    expect(ehPaginaPublica("")).toBe(false);
    expect(ehPaginaPublica(null)).toBe(false);
  });

  it("compara sem caixa (o React Router casa a rota sem caixa)", () => {
    expect(ehPaginaPublica("entrarsistema")).toBe(true);
    expect(ehPaginaPublica("CLIENTEPORTAL")).toBe(true);
  });
});

describe("paginaDoCaminho", () => {
  it("primeiro trecho do caminho; a raiz é a página inicial (login)", () => {
    expect(paginaDoCaminho("/Dashboard")).toBe("Dashboard");
    expect(paginaDoCaminho("/EntrarSistema/")).toBe("EntrarSistema");
    expect(paginaDoCaminho("/")).toBe("EntrarSistema");
    expect(paginaDoCaminho("")).toBe("EntrarSistema");
    expect(paginaDoCaminho(undefined)).toBe("EntrarSistema");
    expect(paginaDoCaminho("/Minha%20Pagina")).toBe("Minha Pagina");
    expect(paginaDoCaminho("/%E0%A4%A")).toBe("%E0%A4%A");
  });

  it("raiz e login são públicos; Dashboard não", () => {
    expect(ehPaginaPublica(paginaDoCaminho("/"))).toBe(true);
    expect(ehPaginaPublica(paginaDoCaminho("/Dashboard"))).toBe(false);
  });
});

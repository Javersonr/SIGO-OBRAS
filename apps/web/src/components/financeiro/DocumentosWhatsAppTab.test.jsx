import React from "react";
import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

// Os componentes importam utilitários que leem `window` ao carregar; o ambiente de teste não tem DOM.
vi.hoisted(() => {
  const janela = {};
  janela.self = janela;
  janela.top = janela;
  globalThis.window = janela;
});

// O teste NUNCA carrega o cliente de produção: qualquer chamada ao servidor quebra o teste.
vi.mock("@/api/sigoClient", () => ({
  supabase: {
    rpc: vi.fn(() => {
      throw new Error("a tela chamou o servidor durante o teste");
    }),
  },
  resolveStorageUrl: vi.fn(),
}));

import DocumentosWhatsAppTab, { ListaDocumentosWhatsApp } from "./DocumentosWhatsAppTab";

/**
 * Só dados sintéticos ("Loja Exemplo", ids de exemplo, CNPJ inventado). `renderToStaticMarkup` não roda efeitos
 * nem cliques: confere o que a pessoa vê. As regras (formatação, busca, erros) estão em
 * lib/documentos-whatsapp.test.js.
 */
const doc = (extra = {}) => ({
  id: "123e4567-e89b-12d3-a456-426614174000",
  tipo: "boleto",
  arquivo_ref: "comprovantes/00000000-0000-0000-0000-000000000001/agente-despesas/real/x.pdf",
  arquivo_nome: "boleto.pdf",
  valor: 120,
  emitente_nome: "Loja Exemplo",
  emitente_documento: "11222333000181",
  data_emissao: "2026-12-01",
  recebido_em: "2026-12-02T14:00:00Z",
  remetente_nome: "Pessoa Exemplo",
  conta_fundo_nome: "Caixa Exemplo",
  candidatas: [],
  ...extra,
});
const lista = (documentos) =>
  renderToStaticMarkup(
    <ListaDocumentosWhatsApp
      documentos={documentos}
      onAbrir={() => {}}
      onAnexar={() => {}}
      onDescartar={() => {}}
    />
  ).replace(/ /g, " ");

describe("Financeiro → Documentos do WhatsApp", () => {
  it("sem documento: 'Nenhum documento aguardando' e nenhuma ação", () => {
    const html = lista([]);
    expect(html).toContain("Nenhum documento aguardando");
    expect(html).not.toContain("Anexar a uma despesa");
  });

  it("cada documento mostra tipo, valor, emitente, datas, quem mandou, conta do fundo e as 3 ações", () => {
    const html = lista([doc()]);
    for (const texto of [
      "Boleto",
      "boleto.pdf",
      "R$ 120,00",
      "Loja Exemplo",
      "11.222.333/0001-81",
      "01/12/2026",
      "02/12/2026 11:00",
      "Pessoa Exemplo",
      "Caixa Exemplo",
      "Abrir arquivo",
      "Anexar a uma despesa",
      "Não é despesa",
    ]) {
      expect(html, texto).toContain(texto);
    }
  });

  it("campos que o agente não leu ou que já saíram (remetente depois de 90 dias) viram travessão", () => {
    const html = lista([
      doc({
        tipo: "recibo",
        valor: null,
        emitente_nome: null,
        emitente_documento: null,
        data_emissao: null,
        remetente_nome: null,
        conta_fundo_nome: null,
      }),
    ]);
    expect(html).toContain("Recibo");
    expect(html).not.toContain("R$");
    expect((html.match(/—/g) || []).length).toBeGreaterThanOrEqual(5);
  });

  it("rótulo de cada tipo", () => {
    const html = lista([
      doc({ id: "a", tipo: "nota_fiscal" }),
      doc({ id: "b", tipo: "recibo" }),
      doc({ id: "c", tipo: "boleto" }),
      doc({ id: "d", tipo: "comprovante" }),
    ]);
    for (const rotulo of ["Nota fiscal", "Recibo", "Boleto", "Comprovante"]) {
      expect(html).toContain(rotulo);
    }
  });

  it("lista cheia (200, o limite da RPC) avisa que há mais; abaixo disso não", () => {
    const docs = (n) => Array.from({ length: n }, (_, i) => doc({ id: `doc-${i}` }));
    expect(lista(docs(200))).toContain("Mostrando os 200 mais recentes");
    expect(lista(docs(199))).not.toContain("Mostrando os");
  });

  it("a aba abre carregando, sem chamar o servidor na renderização", () => {
    const html = renderToStaticMarkup(
      <DocumentosWhatsAppTab empresaAtiva={{ id: "empresa-exemplo" }} transacoes={[]} />
    );
    expect(html).toContain("Documentos do WhatsApp");
    expect(html).toContain("Carregando documentos");
  });
});

import { describe, it, expect } from "vitest";
import {
  BUSCA_LIMITE,
  buscarDespesas,
  candidatasDoDocumento,
  codigoDoErro,
  documentosDaResposta,
  ehDespesaViva,
  erroTiraDaLista,
  formatarData,
  formatarDocumentoPessoa,
  formatarRecebidoEm,
  formatarValor,
  mensagemAoAnexar,
  mensagemAoDescartar,
  mensagemDeErro,
  problemaDoMotivo,
  rotuloDoStatus,
  rotuloDoTipo,
  tamanhoDoMotivo,
  valorDaBusca,
} from "./documentos-whatsapp";

// Só dados sintéticos: "Loja Exemplo", ids de exemplo e CNPJ/CPF inventados.
const ID = (n) => `123e4567-e89b-12d3-a456-4266141740${String(n).padStart(2, "0")}`;
const despesa = (n, extra = {}) => ({
  id: ID(n),
  tipo: "despesa",
  status: "em_aberto",
  descricao: `Despesa ${n}`,
  fornecedor_nome: "",
  projeto_nome: "Obra Exemplo",
  valor: 100,
  data: "2026-12-01",
  data_vencimento: "2026-12-10",
  deleted_at: null,
  ...extra,
});
// espaço do Intl entre "R$" e o número pode ser o não separável: compara sem ele
const semEspaco = (s) => s.replace(/\s/g, " ");

describe("rótulos e formatação da lista", () => {
  it("cada tipo tem o seu rótulo; tipo desconhecido vira 'Documento'", () => {
    expect(rotuloDoTipo("nota_fiscal")).toBe("Nota fiscal");
    expect(rotuloDoTipo("recibo")).toBe("Recibo");
    expect(rotuloDoTipo("boleto")).toBe("Boleto");
    expect(rotuloDoTipo("comprovante")).toBe("Comprovante");
    expect(rotuloDoTipo("outro")).toBe("Documento");
    expect(rotuloDoTipo(undefined)).toBe("Documento");
  });

  it("valor em reais; sem valor lido é travessão, não R$ 0,00", () => {
    expect(semEspaco(formatarValor(120))).toBe("R$ 120,00");
    expect(semEspaco(formatarValor("1234.5"))).toBe("R$ 1.234,50");
    expect(semEspaco(formatarValor(0))).toBe("R$ 0,00");
    for (const x of [null, undefined, "", "abc"]) expect(formatarValor(x), String(x)).toBe("—");
  });

  it("data do documento sem passar por fuso: 2026-12-01 continua 01/12/2026", () => {
    expect(formatarData("2026-12-01")).toBe("01/12/2026");
    expect(formatarData("2026-01-01T00:00:00Z")).toBe("01/01/2026");
    expect(formatarData(null)).toBe("—");
    expect(formatarData("01/12/2026")).toBe("—");
  });

  it("chegada em data e hora de Brasília (01h UTC ainda é o dia anterior)", () => {
    expect(formatarRecebidoEm("2026-12-02T01:15:00Z")).toBe("01/12/2026 22:15");
    expect(formatarRecebidoEm("2026-12-02T14:00:00+00:00")).toBe("02/12/2026 11:00");
    expect(formatarRecebidoEm(null)).toBe("—");
    expect(formatarRecebidoEm("não é data")).toBe("—");
  });

  it("CNPJ e CPF com máscara; outro tamanho fica vazio", () => {
    expect(formatarDocumentoPessoa("11222333000181")).toBe("11.222.333/0001-81");
    expect(formatarDocumentoPessoa("12345678909")).toBe("123.456.789-09");
    expect(formatarDocumentoPessoa("123")).toBe("");
    expect(formatarDocumentoPessoa(null)).toBe("");
  });

  it("situação da despesa como na aba Despesas", () => {
    expect(rotuloDoStatus("pago")).toBe("Pago");
    expect(rotuloDoStatus(" Realizado ")).toBe("Pago");
    expect(rotuloDoStatus("cancelado")).toBe("Cancelado");
    expect(rotuloDoStatus("em_aberto")).toBe("Em aberto");
    expect(rotuloDoStatus(null)).toBe("Em aberto");
  });
});

describe("documentosDaResposta: lista da tela, mais recentes primeiro", () => {
  it("ordena pela chegada, sem data no fim, empate na ordem do banco", () => {
    const lista = documentosDaResposta([
      { id: "a", recebido_em: "2026-12-01T10:00:00Z" },
      { id: "b", recebido_em: null },
      { id: "c", recebido_em: "2026-12-03T10:00:00Z" },
      { id: "d", recebido_em: "2026-12-01T10:00:00Z" },
      { id: "e", recebido_em: "2026-12-02T10:00:00-03:00" },
    ]);
    expect(lista.map((d) => d.id)).toEqual(["c", "e", "a", "d", "b"]);
  });

  it("resposta vazia, nula ou com item sem id não quebra a tela", () => {
    expect(documentosDaResposta(null)).toEqual([]);
    expect(documentosDaResposta({})).toEqual([]);
    expect(documentosDaResposta([null, {}, { id: "x" }]).map((d) => d.id)).toEqual(["x"]);
  });
});

describe("candidatasDoDocumento", () => {
  it("só as que têm transacao_id, sem repetir, na ordem do banco", () => {
    const doc = {
      candidatas: [
        { transacao_id: ID(2), descricao: "B" },
        null,
        { descricao: "sem id" },
        { transacao_id: ID(1), descricao: "A" },
        { transacao_id: ID(2), descricao: "B de novo" },
      ],
    };
    expect(candidatasDoDocumento(doc).map((c) => c.descricao)).toEqual(["B", "A"]);
  });

  it("sem candidatas (boleto e comprovante) ou campo estranho → lista vazia", () => {
    expect(candidatasDoDocumento({ candidatas: [] })).toEqual([]);
    expect(candidatasDoDocumento({ candidatas: "[]" })).toEqual([]);
    expect(candidatasDoDocumento(null)).toEqual([]);
  });
});

describe("valorDaBusca: o texto digitado como valor em reais", () => {
  it("formatos brasileiro e com ponto decimal", () => {
    expect(valorDaBusca("120")).toBe(120);
    expect(valorDaBusca("120,5")).toBe(120.5);
    expect(valorDaBusca("R$ 1.234,56")).toBe(1234.56);
    expect(valorDaBusca("1.234")).toBe(1234);
    expect(valorDaBusca("12.50")).toBe(12.5);
  });

  it("texto que não é só número não é valor", () => {
    for (const x of ["Loja Exemplo", "NF 120", "", null, "0", "1,2,3", "02/12"]) {
      expect(valorDaBusca(x), String(x)).toBeNull();
    }
  });
});

describe("ehDespesaViva: a mesma base das candidatas do agente", () => {
  it("despesa em aberto ou paga, sem exclusão, vale; tipo em maiúscula também", () => {
    expect(ehDespesaViva(despesa(1))).toBe(true);
    expect(ehDespesaViva(despesa(1, { tipo: " Despesa ", status: "pago" }))).toBe(true);
  });

  it("receita, excluída, cancelada ou sem id fica de fora", () => {
    expect(ehDespesaViva(despesa(1, { tipo: "receita" }))).toBe(false);
    expect(ehDespesaViva(despesa(1, { deleted_at: "2026-12-01T00:00:00Z" }))).toBe(false);
    expect(ehDespesaViva(despesa(1, { status: "Cancelado" }))).toBe(false);
    expect(ehDespesaViva(despesa(1, { id: null }))).toBe(false);
    expect(ehDespesaViva(null)).toBe(false);
  });
});

describe("buscarDespesas: valor, descrição ou fornecedor", () => {
  const transacoes = [
    despesa(1, {
      descricao: "Cimento",
      fornecedor_nome: "Loja Exemplo",
      valor: 120,
      data: "2026-11-01",
    }),
    despesa(2, { descricao: "Areia", valor: 120.1, data: "2026-12-05" }),
    despesa(3, { descricao: "Brita", valor: 120.11, data: "2026-12-06" }),
    despesa(4, { descricao: "Elétrica", fornecedor_id: "f-1", valor: 50, data: "2026-12-07" }),
    despesa(5, { descricao: "Cimento cancelado", status: "cancelado", valor: 120 }),
    despesa(6, { descricao: "Cimento excluído", deleted_at: "2026-12-01T00:00:00Z", valor: 120 }),
    { ...despesa(7, { descricao: "Cimento recebido", valor: 120 }), tipo: "receita" },
    despesa(8, { descricao: "NF 120 de cimento", valor: 999, data: "2026-12-08" }),
  ];
  const fornecedores = [{ id: "f-1", nome_razao: "Fornecedor Exemplo Ltda" }];
  const ids = (lista) => lista.map((d) => d.transacao_id);

  it("menos de 2 caracteres não busca", () => {
    expect(buscarDespesas(transacoes, "")).toEqual([]);
    expect(buscarDespesas(transacoes, " c ")).toEqual([]);
  });

  it("valor com folga de R$ 0,10; as de mesmo valor primeiro, depois as mais recentes", () => {
    const r = buscarDespesas(transacoes, "120");
    // 120,11 passa da folga; a 8 entra pelo texto "120" da descrição, depois das de mesmo valor
    expect(ids(r)).toEqual([ID(2), ID(1), ID(8)]);
    expect(r.map((d) => d.mesmo_valor)).toEqual([true, true, false]);
    // "120,00" só casa pelo valor
    expect(ids(buscarDespesas(transacoes, "120,00"))).toEqual([ID(2), ID(1)]);
  });

  it("descrição e fornecedor sem acento e em qualquer ordem; só despesa viva", () => {
    expect(ids(buscarDespesas(transacoes, "cimento"))).toEqual([ID(8), ID(1)]);
    expect(ids(buscarDespesas(transacoes, "exemplo loja"))).toEqual([ID(1)]);
    expect(ids(buscarDespesas(transacoes, "eletrica"))).toEqual([ID(4)]);
  });

  it("sem fornecedor_nome na despesa, o nome vem do cadastro pelo fornecedor_id", () => {
    const r = buscarDespesas(transacoes, "fornecedor exemplo", { fornecedores });
    expect(ids(r)).toEqual([ID(4)]);
    expect(r[0].fornecedor_nome).toBe("Fornecedor Exemplo Ltda");
  });

  it("devolve no formato das candidatas e deixa de fora as que a tela já mostra", () => {
    const r = buscarDespesas(transacoes, "cimento", { ignorar: [ID(8)] });
    expect(r).toEqual([
      {
        transacao_id: ID(1),
        descricao: "Cimento",
        fornecedor_nome: "Loja Exemplo",
        projeto_nome: "Obra Exemplo",
        valor: 120,
        status: "em_aberto",
        data: "2026-11-01",
        data_vencimento: "2026-12-10",
        mesmo_valor: false,
      },
    ]);
  });

  it("limite da lista", () => {
    const muitas = Array.from({ length: 50 }, (_, i) => despesa(i, { valor: 10 }));
    expect(buscarDespesas(muitas, "10")).toHaveLength(BUSCA_LIMITE);
    expect(buscarDespesas(muitas, "10", { limite: 3 })).toHaveLength(3);
    expect(buscarDespesas(null, "10")).toEqual([]);
  });
});

describe("motivo do 'Não é despesa': 3 a 300 caracteres, como o banco conta", () => {
  it("conta sem espaços nas pontas e emoji como 1", () => {
    expect(tamanhoDoMotivo("  abc  ")).toBe(3);
    expect(tamanhoDoMotivo("ok👍")).toBe(3);
    expect(tamanhoDoMotivo(null)).toBe(0);
  });

  it("vazio, curto e longo têm aviso; no intervalo não", () => {
    expect(problemaDoMotivo("   ")).toBe("Escreva o motivo");
    expect(problemaDoMotivo("ab")).toMatch(/pelo menos 3/);
    expect(problemaDoMotivo("a".repeat(301))).toMatch(/no máximo 300/);
    expect(problemaDoMotivo("abc")).toBeNull();
    expect(problemaDoMotivo("a".repeat(300))).toBeNull();
    expect(problemaDoMotivo("Foto repetida da mesma nota")).toBeNull();
  });
});

describe("erros das RPCs em português", () => {
  const erroSql = (codigo, code = "P0001") => ({ message: `agente_despesas:${codigo}`, code });

  it("cada código da 0191 tem a sua mensagem", () => {
    expect(mensagemDeErro(erroSql("documento_ja_resolvido"))).toBe(
      "Este documento já foi resolvido"
    );
    expect(mensagemDeErro(erroSql("documento_nao_encontrado"))).toMatch(/não encontrado/);
    expect(mensagemDeErro(erroSql("despesa_invalida"))).toMatch(/excluída ou não é uma despesa/);
    expect(mensagemDeErro(erroSql("acesso", "42501"))).toMatch(
      /permissão para Financeiro → Despesas/
    );
    expect(mensagemDeErro(erroSql("campo:p_motivo"))).toMatch(/3 a 300/);
    expect(mensagemDeErro(erroSql("referencia:arquivo_ref"))).toMatch(/pasta esperada/);
  });

  it("codigoDoErro lê o código da mensagem (com ou sem objeto)", () => {
    expect(codigoDoErro(erroSql("campo:p_motivo"))).toBe("campo:p_motivo");
    expect(codigoDoErro("agente_despesas:acesso")).toBe("acesso");
    expect(codigoDoErro({ message: "outra coisa" })).toBeNull();
    expect(codigoDoErro(null)).toBeNull();
  });

  it("infraestrutura: função ausente (0191 não aplicada), sem rede e permissão do PostgREST", () => {
    expect(
      mensagemDeErro({
        code: "PGRST202",
        message:
          "Could not find the function public.agente_despesas_documentos_tela in the schema cache",
      })
    ).toMatch(/migração 0191/);
    expect(mensagemDeErro(new TypeError("Failed to fetch"))).toMatch(/Sem conexão/);
    expect(mensagemDeErro({ code: "42501", message: "permission denied for function x" })).toMatch(
      /permissão/
    );
  });

  it("código desconhecido e erro qualquer não ficam sem texto", () => {
    expect(mensagemDeErro(erroSql("modo"))).toBe("Não foi possível concluir (modo)");
    expect(mensagemDeErro({ message: "JWT expired" })).toBe(
      "Não foi possível concluir: JWT expired"
    );
    expect(mensagemDeErro(null)).toMatch(/Tente de novo/);
    expect(mensagemDeErro({})).toMatch(/Tente de novo/);
  });

  it("documento resolvido ou sumido manda recarregar a lista; os outros não", () => {
    expect(erroTiraDaLista(erroSql("documento_ja_resolvido"))).toBe(true);
    expect(erroTiraDaLista(erroSql("documento_nao_encontrado"))).toBe(true);
    expect(erroTiraDaLista(erroSql("despesa_invalida"))).toBe(false);
    expect(erroTiraDaLista(new TypeError("Failed to fetch"))).toBe(false);
  });

  it("mensagem de sucesso diz quando já estava feito", () => {
    expect(mensagemAoAnexar({ anexo_id: ID(1), ja_estava: false })).toBe(
      "Documento anexado à despesa"
    );
    expect(mensagemAoAnexar({ anexo_id: ID(1), ja_estava: true })).toMatch(/já estava/);
    expect(mensagemAoDescartar({ ja_estava: false })).toBe("Documento marcado como não despesa");
    expect(mensagemAoDescartar({ ja_estava: true })).toMatch(/já estava/);
  });
});

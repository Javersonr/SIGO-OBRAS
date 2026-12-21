import { describe, it, expect } from "vitest";
import { filtrarTransacoes, dentroDoPeriodo, normalizarTexto } from "./filtros-transacao";

// hoje fixo (15/jun/2026, meio-dia local) p/ período determinístico.
const HOJE = new Date(2026, 5, 15, 12, 0, 0);

describe("dentroDoPeriodo", () => {
  it("'todos' e período vazio não filtram", () => {
    expect(dentroDoPeriodo("2020-01-01", "todos", HOJE)).toBe(true);
    expect(dentroDoPeriodo("2020-01-01", "", HOJE)).toBe(true);
    expect(dentroDoPeriodo("2020-01-01", null, HOJE)).toBe(true);
  });

  it("sem data → fora de período específico", () => {
    expect(dentroDoPeriodo(null, "mes", HOJE)).toBe(false);
    expect(dentroDoPeriodo("", "ano", HOJE)).toBe(false);
  });

  it("mês: só o mês/ano correntes", () => {
    expect(dentroDoPeriodo("2026-06-10", "mes", HOJE)).toBe(true);
    expect(dentroDoPeriodo("2026-05-10", "mes", HOJE)).toBe(false);
    expect(dentroDoPeriodo("2025-06-10", "mes", HOJE)).toBe(false);
  });

  it("trimestre: jun cai no 2º tri (abr–jun)", () => {
    expect(dentroDoPeriodo("2026-06-10", "trimestre", HOJE)).toBe(true);
    expect(dentroDoPeriodo("2026-04-10", "trimestre", HOJE)).toBe(true);
    expect(dentroDoPeriodo("2026-03-10", "trimestre", HOJE)).toBe(false); // 1º tri
    expect(dentroDoPeriodo("2026-07-10", "trimestre", HOJE)).toBe(false); // 3º tri
    expect(dentroDoPeriodo("2025-06-10", "trimestre", HOJE)).toBe(false); // ano diff
  });

  it("ano: só o ano corrente", () => {
    expect(dentroDoPeriodo("2026-01-10", "ano", HOJE)).toBe(true);
    expect(dentroDoPeriodo("2025-12-10", "ano", HOJE)).toBe(false);
  });

  it("hoje: mesma data (independe da hora)", () => {
    expect(dentroDoPeriodo(new Date(2026, 5, 15, 8, 0, 0), "hoje", HOJE)).toBe(true);
    expect(dentroDoPeriodo(new Date(2026, 5, 16, 8, 0, 0), "hoje", HOJE)).toBe(false);
  });

  it("semana: a própria data está na sua semana; +15 dias não", () => {
    expect(dentroDoPeriodo(new Date(2026, 5, 15, 12), "semana", new Date(2026, 5, 15, 12))).toBe(
      true
    );
    expect(dentroDoPeriodo(new Date(2026, 5, 30, 12), "semana", new Date(2026, 5, 15, 12))).toBe(
      false
    );
  });

  it("período desconhecido não filtra", () => {
    expect(dentroDoPeriodo("2026-06-10", "qualquercoisa", HOJE)).toBe(true);
  });

  it("dia 1º NÃO escorrega pro mês anterior (bug de fuso UTC-3)", () => {
    // 'YYYY-MM-DD' parseado como UTC virava 21h do dia anterior no Brasil:
    // despesa de 01/06 caía em maio e SUMIA do filtro "Este Mês".
    expect(dentroDoPeriodo("2026-06-01", "mes", HOJE)).toBe(true);
    expect(dentroDoPeriodo("2026-06-30", "mes", HOJE)).toBe(true);
    expect(dentroDoPeriodo("2026-07-01", "mes", HOJE)).toBe(false);
    expect(dentroDoPeriodo("2026-01-01", "ano", HOJE)).toBe(true); // 1º de janeiro no ano certo
    expect(dentroDoPeriodo("2026-04-01", "trimestre", HOJE)).toBe(true); // 1º dia do 2º tri
    expect(dentroDoPeriodo("2026-06-15", "hoje", HOJE)).toBe(true); // vencimento HOJE aparece em Hoje
  });
});

describe("filtrarTransacoes", () => {
  const dados = [
    {
      tipo: "Despesa",
      descricao: "Cimento",
      fornecedor_nome: "Loja X",
      status: "pago",
      categoria_id: "c1",
      projeto_id: "p1",
      data_vencimento: "2026-06-10",
    },
    {
      tipo: "despesa",
      descricao: "Areia",
      fornecedor_nome: "Areial Y",
      status: "pendente",
      categoria_id: "c2",
      projeto_id: "p1",
      data_vencimento: "2026-05-10",
    },
    {
      tipo: "Receita",
      descricao: "Medição 1",
      cliente_nome: "CEMIG",
      status: "recebido",
      categoria_id: "c3",
      projeto_id: "p2",
      data_vencimento: "2026-06-20",
    },
  ];

  it("filtra por tipo", () => {
    expect(filtrarTransacoes(dados, {}, { tipo: "despesa" })).toHaveLength(2);
    expect(filtrarTransacoes(dados, {}, { tipo: "receita" })).toHaveLength(1);
    expect(filtrarTransacoes(dados, {}, {})).toHaveLength(3); // sem tipo = todos
  });

  it("busca por descrição, fornecedor ou cliente (case-insensitive)", () => {
    expect(filtrarTransacoes(dados, { busca: "cimento" }, {})).toHaveLength(1);
    expect(filtrarTransacoes(dados, { busca: "areial" }, {})).toHaveLength(1); // fornecedor
    expect(filtrarTransacoes(dados, { busca: "cemig" }, {})).toHaveLength(1); // cliente
    expect(filtrarTransacoes(dados, { busca: "zzz" }, {})).toHaveLength(0);
  });

  it("busca ignora acentos nos dois lados", () => {
    const comAcento = [
      { descricao: "Manutenção elétrica", fornecedor_nome: "João Materiais" },
      { descricao: "Medição de obra", cliente_nome: "Constrói SA" },
    ];
    expect(filtrarTransacoes(comAcento, { busca: "eletrica" }, {})).toHaveLength(1);
    expect(filtrarTransacoes(comAcento, { busca: "manutencao" }, {})).toHaveLength(1);
    expect(filtrarTransacoes(comAcento, { busca: "joao" }, {})).toHaveLength(1);
    expect(filtrarTransacoes(comAcento, { busca: "constroi" }, {})).toHaveLength(1);
    // digitou COM acento, dado sem acento também casa
    expect(
      filtrarTransacoes([{ descricao: "Reparo eletrico" }], { busca: "elétrico" }, {})
    ).toHaveLength(1);
  });

  it("busca multi-termo: todos os termos, em qualquer ordem e entre campos", () => {
    const lote = [
      { descricao: "Compra de cimento", fornecedor_nome: "João Materiais" },
      { descricao: "Compra de areia", fornecedor_nome: "Areial Y" },
    ];
    expect(filtrarTransacoes(lote, { busca: "cimento joao" }, {})).toHaveLength(1); // termos em campos diferentes
    expect(filtrarTransacoes(lote, { busca: "joao cimento" }, {})).toHaveLength(1); // ordem livre
    expect(filtrarTransacoes(lote, { busca: "compra" }, {})).toHaveLength(2);
    expect(filtrarTransacoes(lote, { busca: "cimento areial" }, {})).toHaveLength(0); // termos de itens diferentes não misturam
    expect(filtrarTransacoes(lote, { busca: "   " }, {})).toHaveLength(2); // só espaços = sem filtro
  });

  it("normalizarTexto: minúsculas + sem acentos, null-safe", () => {
    expect(normalizarTexto("Manutenção ELÉTRICA")).toBe("manutencao eletrica");
    expect(normalizarTexto(null)).toBe("");
    expect(normalizarTexto(undefined)).toBe("");
  });

  it("status/categoria/projeto, com 'all' = sem filtro", () => {
    expect(filtrarTransacoes(dados, { status: "pago" }, {})).toHaveLength(2); // pago + recebido
    expect(filtrarTransacoes(dados, { categoriaId: "c2" }, {})).toHaveLength(1);
    expect(filtrarTransacoes(dados, { projetoId: "p1" }, {})).toHaveLength(2);
    expect(filtrarTransacoes(dados, { status: "all", projetoId: "all" }, {})).toHaveLength(3);
  });

  it("'Em aberto' pega tudo que não foi pago (em_aberto, atrasado, pendente legado)", () => {
    const lote = [
      { descricao: "A", status: "em_aberto", data_vencimento: "2026-06-20" },
      { descricao: "B", status: "atrasado", data_vencimento: "2026-05-01" },
      { descricao: "C", status: "Pendente", data_vencimento: "2026-06-30" },
      { descricao: "D", status: "pago", data_vencimento: "2026-05-01" },
      { descricao: "E", status: "Pago", data_vencimento: "2026-05-01" },
      { descricao: "F", status: "cancelado", data_vencimento: "2026-05-01" },
      { descricao: "G", status: "pre_lancamento", data_vencimento: "2026-05-01" },
    ];
    const descr = (status) =>
      filtrarTransacoes(lote, { status }, { hoje: HOJE }).map((t) => t.descricao);
    expect(descr("em_aberto")).toEqual(["A", "B", "C"]);
    expect(descr("pago")).toEqual(["D", "E"]);
  });

  it("'Atrasado' não inclui lançamento sem vencimento (igual ao cartão Atrasados)", () => {
    const retencao = { descricao: "Retencao 5%", status: "pendente", data: "2026-01-01" };
    expect(filtrarTransacoes([retencao], { status: "atrasado" }, { hoje: HOJE })).toEqual([]);
  });

  it("'Atrasado' = não pago e vencido antes de hoje, mesmo gravado como em_aberto", () => {
    const lote = [
      { descricao: "vencida em aberto", status: "em_aberto", data_vencimento: "2026-06-14" },
      { descricao: "vence hoje", status: "em_aberto", data_vencimento: "2026-06-15" },
      { descricao: "gravada atrasado", status: "atrasado", data_vencimento: "2026-06-20" },
      { descricao: "paga vencida", status: "pago", data_vencimento: "2026-01-01" },
      { descricao: "sem data", status: "em_aberto" },
    ];
    const r = filtrarTransacoes(lote, { status: "atrasado" }, { hoje: HOJE });
    expect(r.map((t) => t.descricao)).toEqual(["vencida em aberto", "gravada atrasado"]);
  });

  it("período combina com tipo", () => {
    // despesas de junho/2026: só "Cimento"
    const r = filtrarTransacoes(dados, { periodo: "mes" }, { tipo: "despesa", hoje: HOJE });
    expect(r).toHaveLength(1);
    expect(r[0].descricao).toBe("Cimento");
  });

  it("lista vazia/nula não quebra", () => {
    expect(filtrarTransacoes(null, { busca: "x" }, {})).toEqual([]);
    expect(filtrarTransacoes([], {}, { tipo: "despesa" })).toEqual([]);
  });
});

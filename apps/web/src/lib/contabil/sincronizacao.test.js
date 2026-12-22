import { describe, it, expect } from "vitest";
import { planejarSincronizacao, liquido, mesmoLiquido } from "./sincronizacao";

const ev = (id, extra = {}) => ({
  origem: "sigo_financeiro",
  origem_id: id,
  tipo: "despesa",
  valor: 100,
  data: "2026-03-10",
  descricao: "Cimento",
  contraparte_nome: "Loja",
  ...extra,
});
const par = (debito, credito, valor = 100, data = "2026-03-10") => [
  { conta_id: debito, natureza: "D", valor, data },
  { conta_id: credito, natureza: "C", valor, data },
];
const base = { mesesFechados: new Set(), dataAjuste: "2026-04-05" };

describe("líquido das partidas", () => {
  it("estorno zera o lançamento original", () => {
    const partidas = [...par("mat", "banco"), ...par("banco", "mat")];
    expect(liquido(partidas).size).toBe(0);
  });
  it("compara por conta, centro de custo e obra", () => {
    const a = liquido([{ conta_id: "x", natureza: "D", valor: 10, centro_custo_id: "c1" }]);
    const b = liquido([{ conta_id: "x", natureza: "D", valor: 10, centro_custo_id: "c2" }]);
    expect(mesmoLiquido(a, b)).toBe(false);
    expect(mesmoLiquido(a, a)).toBe(true);
  });
});

describe("planejar sincronização", () => {
  it("evento novo vira lançamento com histórico legível", () => {
    const r = planejarSincronizacao({
      ...base,
      desejados: [{ evento: ev("t1"), situacao: "com_nota", partidas: par("mat", "banco") }],
      gravados: [],
    });
    expect(r.resumo.novos).toBe(1);
    expect(r.itens[0].evento.situacao_documento).toBe("com_nota");
    expect(r.itens[0].lancamento).toMatchObject({
      data: "2026-03-10",
      tipo: "normal",
      historico: "Pagamento - Loja: Cimento",
    });
    expect(r.itens[0].estornar_anteriores).toBeUndefined();
  });

  it("rodar de novo sem mudança não gera nada", () => {
    const r = planejarSincronizacao({
      ...base,
      desejados: [{ evento: ev("t1"), situacao: "com_nota", partidas: par("mat", "banco") }],
      gravados: [
        { evento: { ...ev("t1"), situacao_documento: "com_nota" }, partidas: par("mat", "banco") },
      ],
    });
    expect(r.itens).toHaveLength(0);
    expect(r.resumo.iguais).toBe(1);
  });

  it("valor ou conta mudou: estorna e relança", () => {
    const r = planejarSincronizacao({
      ...base,
      desejados: [
        {
          evento: ev("t1", { valor: 150 }),
          situacao: "com_nota",
          partidas: par("mat", "banco", 150),
        },
      ],
      gravados: [
        { evento: { ...ev("t1"), situacao_documento: "com_nota" }, partidas: par("mat", "banco") },
      ],
    });
    expect(r.resumo.alterados).toBe(1);
    expect(r.itens[0].estornar_anteriores).toBe(true);
    expect(r.itens[0].data_ajuste).toBeUndefined();
    expect(r.itens[0].lancamento.partidas[0].valor).toBe(150);
  });

  it("documento chegou (sai da transitória) com o mês aberto", () => {
    const r = planejarSincronizacao({
      ...base,
      desejados: [{ evento: ev("t1"), situacao: "com_nota", partidas: par("mat", "banco") }],
      gravados: [
        {
          evento: { ...ev("t1"), situacao_documento: "sem_documento" },
          partidas: par("pend", "banco"),
        },
      ],
    });
    expect(r.itens[0]).toMatchObject({ estornar_anteriores: true });
    expect(r.itens[0].lancamento.tipo).toBe("normal");
  });

  it("documento chegou depois de o mês fechar: ajuste no mês aberto", () => {
    const r = planejarSincronizacao({
      mesesFechados: new Set(["2026-03"]),
      dataAjuste: "2026-04-05",
      desejados: [{ evento: ev("t1"), situacao: "com_nota", partidas: par("mat", "banco") }],
      gravados: [
        {
          evento: { ...ev("t1"), situacao_documento: "sem_documento" },
          partidas: par("pend", "banco"),
        },
      ],
    });
    expect(r.itens[0].data_ajuste).toBe("2026-04-05");
    expect(r.itens[0].lancamento).toMatchObject({ data: "2026-04-05", tipo: "ajuste" });
    expect(r.resumo.ajustes_em_mes_fechado).toBe(1);
  });

  it("só a situação mudou (ex.: justificado sem mexer nas contas): atualiza o evento", () => {
    const r = planejarSincronizacao({
      ...base,
      desejados: [
        { evento: ev("t1"), situacao: "com_outro_documento", partidas: par("mat", "banco") },
      ],
      gravados: [
        { evento: { ...ev("t1"), situacao_documento: "com_nota" }, partidas: par("mat", "banco") },
      ],
    });
    expect(r.itens).toHaveLength(1);
    expect(r.itens[0].lancamento).toBeUndefined();
    expect(r.resumo.so_situacao).toBe(1);
  });

  it("transação apagada no Financeiro: estorna e marca removido", () => {
    const r = planejarSincronizacao({
      ...base,
      desejados: [],
      gravados: [
        { evento: { ...ev("t1"), situacao_documento: "com_nota" }, partidas: par("mat", "banco") },
      ],
    });
    expect(r.resumo.removidos).toBe(1);
    expect(r.itens[0]).toMatchObject({ estornar_anteriores: true, evento: { removido: true } });
    expect(r.itens[0].lancamento).toBeUndefined();
  });

  it("removido e já estornado não é estornado de novo", () => {
    const r = planejarSincronizacao({
      ...base,
      desejados: [],
      gravados: [
        {
          evento: { ...ev("t1"), situacao_documento: "com_nota", removido: true },
          partidas: [...par("mat", "banco"), ...par("banco", "mat")],
        },
      ],
    });
    expect(r.itens).toHaveLength(0);
  });
});

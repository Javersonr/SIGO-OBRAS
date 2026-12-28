import { describe, expect, it } from "vitest";
import { bancoDeTeste } from "./banco-de-teste";
import { carregarPainelProjetos } from "./painel-projetos";

const HOJE = new Date(2026, 11, 28, 10); // 28/12/2026
const SITUACOES = [
  { id: "andamento", nome: "Em Andamento", tipo: "aberto" },
  { id: "mobilizacao", nome: "Mobilização", tipo: "ganho" },
  { id: "pausada", nome: "Pausada", tipo: "aberto" },
  { id: "suspensa", nome: "Obra suspensa", tipo: "aberto" },
  { id: "paralisada", nome: "PARALISADA pelo cliente", tipo: "aberto" },
  { id: "concluida", nome: "Concluída", tipo: "ganho" },
  { id: "entregue", nome: "Entregue", tipo: "ganho" },
  { id: "finalizado", nome: "Finalizado", tipo: "ganho" },
  { id: "encerrada", nome: "Encerrada", tipo: "ganho" },
  { id: "perdida", nome: "Não assinou", tipo: "perdido" },
  { id: "cancelada", nome: "Cancelada", tipo: "aberto" },
].map((s) => ({ empresa_id: "e1", ...s }));
const carregar = (projetos) =>
  carregarPainelProjetos(
    bancoDeTeste({
      status_projeto: SITUACOES,
      projeto: projetos.map((p, i) => ({
        id: `p${i}`,
        empresa_id: "e1",
        nome: `Obra ${i}`,
        ...p,
      })),
    }).sigo,
    "e1",
    HOJE
  );

describe("carregarPainelProjetos", () => {
  it("lê no nome da situação se a obra está ativa, pausada ou concluída", async () => {
    const painel = await carregar(SITUACOES.map((s) => ({ status_id: s.id })));
    expect(painel).toMatchObject({ total: 11, ativos: 2, pausados: 3, concluidos: 4 });
  });

  it("obra sem situação é ativa; a arquivada não, mas a concluída arquivada continua concluída", async () => {
    const painel = await carregar([
      {},
      { status_id: "andamento", arquivado: true },
      { status_id: "concluida", arquivado: true },
    ]);
    expect(painel).toMatchObject({ total: 3, ativos: 1, concluidos: 1 });
  });

  it("atrasada é a ativa com o contrato vencido; a previsão de fechar a venda não conta", async () => {
    const vencido = { data_vencimento_contrato: "2026-12-27" };
    expect(await carregar([{ status_id: "andamento", ...vencido }])).toMatchObject({
      ativos: 1,
      atrasados: 1,
    });
    expect(
      await carregar([
        { status_id: "andamento", data_vencimento_contrato: "2026-12-28" },
        { status_id: "andamento", data_fechamento_prevista: "2026-01-10" },
        { status_id: "andamento", ...vencido, arquivado: true },
        { status_id: "concluida", ...vencido },
        { status_id: "pausada", ...vencido },
      ])
    ).toMatchObject({ atrasados: 0 });
  });

  it("soma o valor do contrato e, enquanto ele não existe, o estimado", async () => {
    expect(
      await carregar([
        { status_id: "andamento", valor_contrato: 900, valor_estimado: 1000 },
        { status_id: "andamento", valor_contrato: null, valor_estimado: 50.5 },
        { status_id: "concluida", valor_contrato: null, valor_estimado: 200 },
      ])
    ).toMatchObject({ valorAtivos: 950.5, valorTotal: 1150.5 });
  });

  it("o gráfico usa o nome de hoje da situação, não o que ficou copiado na obra", async () => {
    const { porStatus } = await carregar([
      { status_id: "mobilizacao", status_nome: "Nome antigo" },
      { status_id: "andamento", status_nome: "Em Andamento" },
      { status_id: "andamento", status_nome: "Execução" },
      { status_id: "apagada", status_nome: "Situação apagada" },
      {},
    ]);
    expect(porStatus).toEqual([
      { name: "Mobilização", value: 1 },
      { name: "Em Andamento", value: 2 },
      { name: "Situação apagada", value: 1 },
      { name: "Sem situação", value: 1 },
    ]);
  });
});

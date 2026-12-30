import { describe, expect, it } from "vitest";
import { bancoDeTeste } from "./banco-de-teste";
import { carregarPainelEstoque } from "./painel-estoque";

const HOJE = new Date(2026, 11, 24, 10); // 24/12/2026
const em = (dia, mes = 12) => new Date(2026, mes - 1, dia, 15).toISOString();
const daEmpresa = (linha) => ({ empresa_id: "e1", ...linha });

const carregar = (dados = {}) =>
  carregarPainelEstoque(
    bancoDeTeste(
      Object.fromEntries(Object.entries(dados).map(([t, linhas]) => [t, linhas.map(daEmpresa)]))
    ).sigo,
    "e1",
    HOJE
  );

describe("carregarPainelEstoque", () => {
  it("empresa sem nada no estoque abre o quadro zerado", async () => {
    expect(await carregar()).toMatchObject({
      totalAtivos: 0,
      valorTotal: 0,
      projetos: [],
      inventarioMensalFeito: false,
    });
  });

  it("quantidade e valor vêm do saldo, como na página Estoque, e não do número do cadastro", async () => {
    const painel = await carregar({
      material: [
        { id: "m1", nome: "Cabo", ativo: true, estoque: 999, estoque_minimo: 20, preco: 1 },
        { id: "m2", nome: "Poste", ativo: true, estoque: 50, estoque_minimo: 0, preco_medio: 900 },
        { id: "m3", nome: "Relé", ativo: true, estoque_minimo: 5, preco: 7 },
        { id: "m4", nome: "Antigo", ativo: false },
      ],
      estoque_saldo: [
        { id: "s1", material_id: "m1", almoxarifado_id: "a1", quantidade: 10, valor_medio: 12.5 },
        { id: "s2", material_id: "m1", almoxarifado_id: "a2", quantidade: 6, valor_medio: 10 },
        { id: "s3", material_id: "m2", almoxarifado_id: "a1", quantidade: 2 },
        { id: "s4", material_id: "m4", almoxarifado_id: "a1", quantidade: 100, valor_medio: 100 },
      ],
    });
    expect(painel).toMatchObject({
      totalAtivos: 3,
      emBaixa: 2, // cabo (16 de 20) e relé (0 de 5)
      semEstoque: 1, // relé
      valorTotal: 125 + 60 + 1800,
    });
  });

  const mov = (id, tipo, quantidade, resto) => ({
    id,
    material_id: "m1",
    almoxarifado_id: "a1",
    projeto_id: "p1",
    projeto_nome: "Praça",
    tipo,
    quantidade,
    ...resto,
  });

  it("cada obra tem a sua linha: o filtro por obra não soma o que foi para outra", async () => {
    const outra = { projeto_id: "p2", projeto_nome: "Avenida" };
    const { itensMovimentados } = await carregar({
      material: [{ id: "m1", nome: "Cabo" }],
      estoque_movimento: [
        mov("1", "Saída", 4, { created_at: em(2) }),
        mov("2", "Saída", 90, { created_at: em(3), ...outra }),
        mov("3", "Entrada", 100, { created_at: em(1), projeto_id: null, projeto_nome: null }),
        mov("4", "Saída", 1, { created_at: em(4) }),
      ],
    });
    expect(
      itensMovimentados.map((i) => [i.nome, i.projeto_id, i.projeto_nome, i.entradas, i.saidas])
    ).toEqual([
      ["Cabo", "p1", "Praça", 0, 5],
      ["Cabo", "p2", "Avenida", 0, 90],
      ["Cabo", "", "", 100, 0],
    ]);
  });

  it("soma os movimentos do mês, com o último dia inteiro, e cada um conta numa coluna só", async () => {
    const painel = await carregar({
      material: [{ id: "m1", nome: "Cabo", codigo: "C1" }],
      estoque_movimento: [
        mov("1", "Entrada", 10, { created_at: em(1) }),
        mov("2", "Saída", 4, { created_at: em(31), observacoes: "Devolução ao fornecedor" }),
        mov("3", "Entrada", 3, { created_at: em(20), observacoes: "Devolvido pela obra" }),
        mov("4", "Entrada", 2, { created_at: em(20), referencia_tipo: "Devolução" }),
        mov("5", "Entrada", 50, { created_at: em(30, 11) }),
      ],
    });
    expect(painel.itensMovimentados).toEqual([
      {
        id: "m1",
        nome: "Cabo",
        codigo: "C1",
        projeto_id: "p1",
        projeto_nome: "Praça",
        entradas: 10,
        saidas: 4,
        devolucoes: 5,
        totalMov: 19,
      },
    ]);
    expect(painel).toMatchObject({
      devolucoesMes: 2,
      itensDevolvidos: [{ nome: "Cabo", qty: 5 }],
    });
  });

  it("marca a semana do inventário, inclusive no último dia dela", async () => {
    const { inventariosPorSemana, inventarioMensalFeito } = await carregar({
      estoque_movimento: [
        mov("1", "Ajuste", 1, { created_at: em(7), referencia_tipo: "Inventário" }),
        mov("2", "Ajuste", 1, { created_at: em(29), observacoes: "inventario do mês" }),
        mov("3", "Ajuste", 1, { created_at: em(12) }),
      ],
    });
    expect(inventarioMensalFeito).toBe(true);
    expect(inventariosPorSemana).toEqual([
      { semana: "Sem 1", feito: true },
      { semana: "Sem 2", feito: false },
      { semana: "Sem 3", feito: false },
      { semana: "Sem 4", feito: false },
      { semana: "Sem 5", feito: true },
    ]);
  });

  it("pedido atendido conta como concluído; cancelado não fica pendente", async () => {
    const retirada = (id, status, dia) => ({
      id,
      almoxarifado_id: "a1",
      status,
      created_at: em(dia),
    });
    expect(
      await carregar({
        retirada_estoque: [
          retirada("1", "Atendida", 31),
          retirada("2", "Aberta", 2),
          retirada("3", "Cancelada", 3),
        ],
      })
    ).toMatchObject({ retiradaMes: 3, retiradaConcluida: 1, retiradaPendente: 1 });
  });

  it("conta as reservas ativas por obra e leva da obra só o nome", async () => {
    const reserva = { quantidade_reservada: 1, status: "Ativa" };
    const painel = await carregar({
      reserva_material: [
        { id: "1", ...reserva, projeto_nome: "Praça" },
        { id: "2", ...reserva, projeto_nome: "Praça" },
        { id: "3", ...reserva },
        { id: "4", ...reserva, status: "Cancelada", projeto_nome: "Praça" },
        // uma reserva só: dois materiais em uma obra e um em outra
        { id: "5", ...reserva, grupo_id: "g1", projeto_nome: "Praça" },
        { id: "6", ...reserva, grupo_id: "g1", projeto_nome: "Praça" },
        { id: "7", ...reserva, grupo_id: "g1", projeto_nome: "Escola" },
      ],
      projeto: [{ id: "p1", nome: "Praça", cliente_nome: "Cliente", arquivado: false }],
    });
    expect(painel).toMatchObject({
      reservasAtivas: 4,
      reservasPorProjeto: { Praça: 3, Escola: 1, "Sem vínculo": 1 },
    });
    // o quadro inteiro vai no pedido da análise por IA
    expect(painel.projetos).toEqual([{ id: "p1", nome: "Praça" }]);
  });
});

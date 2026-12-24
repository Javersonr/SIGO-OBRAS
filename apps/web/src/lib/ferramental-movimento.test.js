import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  cancelarPedido,
  darEntrada,
  gravar,
  movimentar,
  mudarManutencao,
  pecasDos,
  planejar,
  porQueNaoGravou,
  proximoCodigo,
} from "./ferramental-movimento";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/api/sigoClient", () => ({ supabase: { rpc } }));

beforeEach(() => rpc.mockReset().mockResolvedValue({ error: null }));
/** O que foi mandado ao banco, já sem dizer que é tudo de uma vez. */
const gravado = () => rpc.mock.calls[0][1].p_lista;

const alicate = {
  id: "p1",
  empresa_id: "e1",
  codigo: "FER-001-1",
  descricao: "Alicate",
  tipo: "Ferramenta",
  status: "Disponível",
  localizacao: "Almoxarifado - 01",
  quantidade_estoque: 1,
  funcionario_id: null,
  funcionario_nome: null,
};
const talha = { ...alicate, id: "p2", codigo: "FER-002-1", descricao: "Talha" };
const comMaria = {
  ...alicate,
  status: "Em Uso",
  localizacao: "Maria",
  funcionario_id: "f1",
  funcionario_nome: "Maria",
};
const luvas = {
  ...alicate,
  id: "p7",
  codigo: "EPI-004-1",
  descricao: "Luva",
  tipo: "EPI",
  quantidade_estoque: 30,
  created_at: "2026-01-01T00:00:00Z",
  created_date: "2026-01-01T00:00:00Z",
};

const tabela = (linhas) => ({ filter: async () => linhas });
const banco = ({ pecas = [alicate], abertas = [], manutencoes = [] } = {}) => ({
  Ferramenta: tabela([...pecas]),
  MovimentacaoFerramenta: tabela(abertas),
  ManutencaoFerramenta: tabela(manutencoes),
  Almoxarifado: tabela([{ nome: "Almoxarifado - 01" }]),
});

const HOJE = "2026-12-24";
const move = (tipo_movimentacao, mais = {}) => ({
  ferramenta_id: "p1",
  tipo_movimentacao,
  data_movimentacao: HOJE,
  ...mais,
});
const entrega = (mais) =>
  move("Entrega para Funcionário", {
    funcionario_id: "f1",
    funcionario_nome: "Maria",
    projeto_id: "",
    ...mais,
  });
const plano = async (dados, ...movimentos) =>
  (await planejar(banco(dados), "e1", movimentos)).lista;
/** Pela tela, que mostrava a peça como `vista`, com o cadastro agora em `pecas`. */
const pelaTela = (tipo_movimentacao, { vista = alicate, pecas = [vista], ...mais } = {}) =>
  movimentar(banco({ pecas }), "e1", [
    { peca: vista, tipo_movimentacao, data_movimentacao: HOJE, ...mais },
  ]);

describe("planejar", () => {
  it("entrega: a peça vai para o nome da pessoa e o registro fica realizado", async () => {
    expect(await plano({}, entrega())).toEqual([
      {
        tabela: "ferramenta",
        id: "p1",
        antes: {
          status: "Disponível",
          funcionario_id: null,
          quantidade_estoque: 1,
          localizacao: "Almoxarifado - 01",
        },
        dados: {
          status: "Em Uso",
          funcionario_id: "f1",
          funcionario_nome: "Maria",
          localizacao: "Maria",
        },
      },
      {
        tabela: "movimentacao_ferramenta",
        dados: {
          empresa_id: "e1",
          ferramenta_id: "p1",
          ferramenta_codigo: "FER-001-1",
          ferramenta_descricao: "Alicate",
          tipo_movimentacao: "Entrega para Funcionário",
          status: "Realizada",
          data_movimentacao: HOJE,
          funcionario_id: "f1",
          funcionario_nome: "Maria",
          origem: "Almoxarifado - 01",
          destino: "Maria",
          quantidade: 1,
          projeto_id: null,
        },
      },
    ]);
  });

  it("devolução: sai do nome, fecha só a entrega dela e o registro diz quem devolveu", async () => {
    const abertas = [
      { id: "m9", ferramenta_id: "p1" },
      { id: "m8", ferramenta_id: "p2" },
    ];
    const [peca, fechada, registro, ...resto] = await plano(
      { pecas: [comMaria, talha], abertas },
      move("Devolução", { funcionario_id: "", funcionario_nome: "" })
    );
    expect(peca.dados).toEqual({
      status: "Disponível",
      funcionario_id: null,
      funcionario_nome: null,
      localizacao: "Almoxarifado - 01",
    });
    expect(fechada).toEqual({
      tabela: "movimentacao_ferramenta",
      id: "m9",
      dados: { data_devolucao: HOJE },
    });
    expect(registro.dados).toMatchObject({
      funcionario_id: "f1",
      funcionario_nome: "Maria",
      origem: "Maria",
      destino: "Almoxarifado - 01",
    });
    expect(resto).toEqual([]);
  });

  it("volta para o almoxarifado que a pessoa escolheu", async () => {
    const lista = await plano({ pecas: [comMaria] }, move("Devolução", { destino: "Galpão 2" }));
    expect(lista[0].dados.localizacao).toBe("Galpão 2");
    expect(lista.at(-1).dados.destino).toBe("Galpão 2");
  });

  it("vai direto da pessoa para o caminhão: a entrega da pessoa também fecha", async () => {
    const [peca, fechada, registro] = await plano(
      { pecas: [comMaria], abertas: [{ id: "m9", ferramenta_id: "p1" }] },
      move("Movimentação para Caminhão", { caminhao_id: "c1", caminhao_placa: "ABC1D23" })
    );
    expect(peca.dados).toMatchObject({ localizacao: "ABC1D23", funcionario_id: null });
    expect(fechada.id).toBe("m9");
    expect(registro.dados).toMatchObject({ caminhao_id: "c1", destino: "ABC1D23" });
  });

  it("para o conserto vão juntas, num pedido só, e continuam no nome de quem estava com elas", async () => {
    const lista = await plano(
      { pecas: [comMaria, talha], abertas: [{ id: "m9", ferramenta_id: "p1" }] },
      move("Manutenção", { motivo_manutencao: "", observacoes: "" }),
      move("Manutenção", { ferramenta_id: "p2" })
    );
    expect(lista.map((g) => g.tabela)).toEqual([
      "ferramenta",
      "movimentacao_ferramenta",
      "ferramenta",
      "movimentacao_ferramenta",
      "manutencao_ferramenta",
    ]);
    expect(lista[0].dados).toEqual({ status: "Em Manutenção" });
    expect(lista.at(-1).dados).toMatchObject({
      empresa_id: "e1",
      ferramenta_id: "p1",
      ferramenta_descricao: "2 ferramentas",
      ferramentas: [
        expect.objectContaining({ ferramenta_id: "p1", codigo: "FER-001-1" }),
        expect.objectContaining({ ferramenta_id: "p2", codigo: "FER-002-1" }),
      ],
      status: "Agendada",
      data_prevista: HOJE,
      observacoes: null,
    });
  });

  it("de um lote sai só o pedido, como outra peça, e o resto fica onde estava", async () => {
    const { lista, pecas } = await planejar(banco({ pecas: [luvas] }), "e1", [
      entrega({ ferramenta_id: "p7", quantidade: 2 }),
    ]);
    const [lote, parte, registro] = lista;
    expect(lote).toEqual({
      tabela: "ferramenta",
      id: "p7",
      antes: {
        status: "Disponível",
        funcionario_id: null,
        quantidade_estoque: 30,
        localizacao: "Almoxarifado - 01",
      },
      dados: { quantidade_estoque: 28 },
    });
    expect(parte).toEqual({
      tabela: "ferramenta",
      dados: {
        id: pecas[0].id,
        empresa_id: "e1",
        codigo: "EPI-004-2",
        qrcode_data: "EPI-004-2",
        descricao: "Luva",
        tipo: "EPI",
        quantidade_estoque: 2,
        status: "Em Uso",
        funcionario_id: "f1",
        funcionario_nome: "Maria",
        localizacao: "Maria",
      },
    });
    expect(pecas[0].id).not.toBe("p7");
    expect(registro.dados).toMatchObject({
      ferramenta_id: pecas[0].id,
      ferramenta_codigo: "EPI-004-2",
      quantidade: 2,
      origem: "Almoxarifado - 01",
    });
  });

  it("o mesmo lote duas vezes: a segunda conta com a primeira, e o código não repete", async () => {
    const sai = entrega({ ferramenta_id: "p7", quantidade: 2 });
    const lista = await plano({ pecas: [luvas] }, sai, sai);
    const lotes = lista.filter((g) => g.id === "p7");
    expect(lotes.map((g) => [g.antes.quantidade_estoque, g.dados.quantidade_estoque])).toEqual([
      [30, 28],
      [28, 26],
    ]);
    const novas = lista.filter((g) => g.tabela === "ferramenta" && !g.id);
    expect(novas.map((g) => g.dados.codigo)).toEqual(["EPI-004-2", "EPI-004-3"]);
  });

  it("sem quantidade, vai tudo o que está na linha", async () => {
    const lista = await plano({ pecas: [luvas] }, entrega({ ferramenta_id: "p7" }));
    expect(lista).toHaveLength(2);
    expect(lista[1].dados.quantidade).toBe(30);
  });

  it("mais do que tem, ou peça que saiu do cadastro: diz por quê", async () => {
    await expect(plano({}, entrega({ quantidade: 2 }))).rejects.toThrow("Alicate: só tem 1.");
    await expect(plano({ pecas: [] }, entrega())).rejects.toThrow("cadastro");
  });

  it("usa a lista que a tela acabou de ler", async () => {
    const { lista } = await planejar(banco({ pecas: [] }), "e1", [entrega()], [alicate]);
    expect(lista[0].id).toBe("p1");
  });
});

describe("movimentar", () => {
  it("manda a lista inteira de uma vez", async () => {
    await pelaTela("Baixa para Sucata");
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc.mock.calls[0][0]).toBe("ferramental_gravar");
    expect(gravado()).toHaveLength(2);
    expect(gravado()[1].dados).toMatchObject({ ferramenta_id: "p1", quantidade: 1 });
    expect(gravado()[1].dados).not.toHaveProperty("peca");
  });

  it("a peça mudou depois que a tela abriu: não grava", async () => {
    const mudancas = [comMaria, { ...alicate, localizacao: "ABC1D23" }];
    for (const agora of mudancas)
      await expect(pelaTela("Baixa para Sucata", { pecas: [agora] })).rejects.toThrow(
        "Alicate (FER-001-1) mudou depois que esta tela abriu."
      );
    await expect(pelaTela("Devolução", { pecas: [] })).rejects.toThrow("saiu do cadastro");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("a que já está no almoxarifado não volta para ele, mas pode ir para outro", async () => {
    await expect(pelaTela("Devolução")).rejects.toThrow(
      "Alicate (FER-001-1) já está em Almoxarifado - 01."
    );
    expect(rpc).not.toHaveBeenCalled();
    await pelaTela("Devolução", { destino: "Galpão 2" });
    expect(gravado()[0].dados).toMatchObject({ localizacao: "Galpão 2" });
  });

  it("a do caminhão, mesmo marcada como disponível, pode voltar", async () => {
    await pelaTela("Devolução", { vista: { ...alicate, localizacao: "ABC1D23" } });
    expect(gravado()[0].dados).toMatchObject({ localizacao: "Almoxarifado - 01" });
  });

  it("vazio na tela e nulo no banco são a mesma coisa", async () => {
    await pelaTela("Baixa para Sucata", {
      vista: { ...alicate, funcionario_id: "" },
      pecas: [alicate],
    });
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("a que está no conserto só volta pela aba Manutenção, mas pode ir para a sucata", async () => {
    const vista = { ...comMaria, status: "Em Manutenção" };
    for (const tipo of ["Devolução", "Manutenção", "Movimentação para Caminhão"])
      await expect(pelaTela(tipo, { vista })).rejects.toThrow("aba Manutenção");
    await pelaTela("Baixa para Sucata", { vista });
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("a danificada não vai para o caminhão nem para outra pessoa, e devolver não a deixa livre", async () => {
    const vista = { ...comMaria, status: "Danificado" };
    for (const tipo of ["Movimentação para Caminhão", "Entrega para Funcionário"])
      await expect(pelaTela(tipo, { vista })).rejects.toThrow("está como Danificado no cadastro");
    await pelaTela("Devolução", { vista });
    const naPeca = gravado().filter((g) => g.tabela === "ferramenta");
    expect(Object.assign({}, ...naPeca.map((g) => g.dados))).toEqual({
      status: "Danificado",
      funcionario_id: null,
      funcionario_nome: null,
      localizacao: "Almoxarifado - 01",
    });
  });
});

describe("pecasDos", () => {
  it("todas as que foram juntas no mesmo pedido de manutenção, e a do pedido antigo", () => {
    const juntas = {
      ferramenta_id: "p1",
      ferramentas: [{ ferramenta_id: "p1" }, { ferramenta_id: "p2" }],
    };
    expect(new Set(pecasDos([juntas]))).toEqual(new Set(["p1", "p2"]));
    expect(pecasDos([{ ferramenta_id: "p7", ferramentas: null }])).toEqual(["p7"]);
  });
});

describe("cancelarPedido", () => {
  it("só cancela se ninguém mexeu no pedido depois que a lista abriu", async () => {
    await cancelarPedido({ id: "e9", updated_at: "2026-12-24T10:00:00Z", status: "Pendente" });
    expect(gravado()).toEqual([
      {
        tabela: "entrega_ferramental",
        id: "e9",
        antes: { updated_at: "2026-12-24T10:00:00Z" },
        dados: { status: "Cancelada" },
      },
    ]);
  });
});

describe("gravar", () => {
  it("o erro chega à tela: o que a pessoa resolve vem escrito, o resto é conferir a internet", async () => {
    rpc.mockResolvedValueOnce({ error: { code: "PT409", message: "a linha mudou" } });
    const mexeram = await gravar([]).catch((erro) => erro);
    expect(porQueNaoGravou(mexeram)).toContain("Outra pessoa");
    rpc.mockResolvedValueOnce({ error: { code: "23514", message: "check constraint" } });
    const outro = await gravar([]).catch((erro) => erro);
    expect(outro).toMatchObject({ code: "23514" });
    expect(porQueNaoGravou(outro)).toBe("Não deu para gravar. Confira a internet e tente de novo.");
  });

  it("caiu a internet no meio: pode ter gravado, então não manda tentar de novo sem conferir", async () => {
    rpc.mockResolvedValueOnce({ error: { code: "", message: "TypeError: Failed to fetch" } });
    const caiu = await gravar([]).catch((erro) => erro);
    expect(porQueNaoGravou(caiu)).toContain("confira antes de tentar de novo");
  });
});

describe("mudarManutencao", () => {
  const parada = (id, dono) => ({ id, status: "Em Manutenção", funcionario_id: dono });
  const pedido = {
    id: "m1",
    empresa_id: "e1",
    status: "Em Andamento",
    ferramenta_id: "p1",
    ferramentas: [{ ferramenta_id: "p1" }, { ferramenta_id: "p2" }],
  };
  const pecas = [parada("p1", "f1"), parada("p2", null)];
  const nasPecas = () =>
    gravado()
      .filter((g) => g.tabela === "ferramenta")
      .map((g) => [g.id, g.dados]);

  it("terminou: a peça volta para quem estava com ela, ou fica livre, com a data que a tela mostrou", async () => {
    const junto = { id: "m2", status: "Agendada" };
    await mudarManutencao(banco({ pecas, manutencoes: [pedido] }), [pedido, junto], {
      status: "Concluída",
      data_manutencao: "2026-12-23",
      proxima_manutencao_prevista: "2027-06-23",
      custo: "",
    });
    expect(gravado().slice(0, 2)).toEqual([
      {
        tabela: "manutencao_ferramenta",
        id: "m1",
        antes: { status: "Em Andamento" },
        dados: {
          status: "Concluída",
          data_manutencao: "2026-12-23",
          proxima_manutencao_prevista: "2027-06-23",
          custo: null,
        },
      },
      {
        tabela: "manutencao_ferramenta",
        id: "m2",
        antes: { status: "Agendada" },
        dados: { status: "Concluída" },
      },
    ]);
    expect(nasPecas()).toEqual([
      ["p1", { status: "Em Uso" }],
      ["p1", { ultima_manutencao: "2026-12-23" }],
      ["p1", { proxima_manutencao: "2027-06-23" }],
      ["p2", { status: "Disponível" }],
      ["p2", { ultima_manutencao: "2026-12-23" }],
      ["p2", { proxima_manutencao: "2027-06-23" }],
    ]);
  });

  it("terminou sem dizer quando: foi hoje, no pedido e na peça", async () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 24, 22), toFake: ["Date"] });
    await mudarManutencao(banco({ pecas, manutencoes: [pedido] }), [pedido], {
      status: "Concluída",
      data_manutencao: "",
    });
    vi.useRealTimers();
    expect(gravado()[0].dados.data_manutencao).toBe(HOJE);
    expect(nasPecas()).toContainEqual(["p1", { ultima_manutencao: HOJE }]);
  });

  it("não aprovou: a peça volta, a não ser que outro pedido aberto ainda a prenda", async () => {
    const outro = {
      id: "m5",
      status: "Agendada",
      tipo_manutencao: "Corretiva",
      ferramenta_id: "p2",
    };
    const marcada = { ...outro, id: "m6", tipo_manutencao: "Preventiva", ferramenta_id: "p1" };
    await mudarManutencao(banco({ pecas, manutencoes: [pedido, outro, marcada] }), [pedido], {
      status: "Cancelada",
    });
    expect(nasPecas()).toEqual([["p1", { status: "Em Uso" }]]);
  });

  it("mexer num pedido que já tinha terminado, ou só aprovar, não mexe na peça", async () => {
    const pronto = { ...pedido, status: "Concluída" };
    await mudarManutencao(banco({ pecas }), [pronto], { status: "Concluída", custo: 50 });
    expect(nasPecas()).toEqual([]);
    rpc.mockClear();
    await mudarManutencao(banco({ pecas }), [{ ...pedido, status: "Agendada" }], {
      status: "Em Andamento",
    });
    expect(nasPecas()).toEqual([]);
  });

  it("pedido que terminou não reabre: a peça já voltou, e ficaria livre no meio do conserto", async () => {
    const pronto = { ...pedido, status: "Cancelada" };
    const reabrir = mudarManutencao(banco({ pecas }), [pronto], { status: "Agendada" });
    await expect(reabrir).rejects.toThrow("Este pedido já terminou.");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("a preventiva reprovada para de cobrar, só na data que ela marcou na peça", async () => {
    const marcada = {
      ...pedido,
      status: "Agendada",
      tipo_manutencao: "Preventiva",
      data_prevista: "2026-12-30",
    };
    const cobrada = { id: "p1", status: "Disponível", proxima_manutencao: "2026-12-30" };
    const outraData = { id: "p2", status: "Disponível", proxima_manutencao: "2027-01-15" };
    await mudarManutencao(banco({ pecas: [cobrada, outraData] }), [marcada], {
      status: "Cancelada",
    });
    expect(nasPecas()).toEqual([["p1", { proxima_manutencao: null }]]);
  });

  it("a que foi para a sucata não volta a ficar disponível", async () => {
    await mudarManutencao(banco({ pecas: [{ id: "p1", status: "Sucata" }] }), [pedido], {
      status: "Cancelada",
    });
    expect(nasPecas()).toEqual([]);
  });
});

describe("darEntrada", () => {
  it("vai para o almoxarifado escolhido; sem escolher, para o cadastrado", async () => {
    const compra = { ferramenta_id: "p1", quantidade: 1, data_movimentacao: HOJE };
    await darEntrada(banco(), "e1", [{ ...compra, destino: "Almoxarifado - 02" }, compra]);
    const lugares = gravado().map(({ dados }) => dados.localizacao ?? dados.destino);
    expect(lugares).toEqual([
      ...["Almoxarifado - 02", "Almoxarifado - 02"],
      ...["Almoxarifado - 01", "Almoxarifado - 01"],
    ]);
  });

  it("uma peça e um registro para cada unidade, cada uma com o seu código", async () => {
    const pecas = [comMaria, { ...alicate, id: "p2", codigo: "FER-001-2" }];
    const compra = { quantidade: 2, data_movimentacao: HOJE, usuario_nome: "Ana" };
    await darEntrada(banco({ pecas }), "e1", [
      { ...compra, ferramenta_id: "p1", marca: "Nova", valor_unitario: 12 },
    ]);
    const [primeira, registro, segunda] = gravado().map((g) => g.dados);
    expect([primeira.codigo, segunda.codigo]).toEqual(["FER-001-3", "FER-001-4"]);
    expect(primeira).toMatchObject({
      empresa_id: "e1",
      descricao: "Alicate",
      marca: "Nova",
      valor_unitario: 12,
      status: "Disponível",
      localizacao: "Almoxarifado - 01",
      quantidade_estoque: 1,
      ativo: true,
    });
    // a peça nova não nasce no nome de quem está com a outra
    expect(primeira).not.toHaveProperty("funcionario_id");
    expect(registro).toMatchObject({
      ferramenta_id: primeira.id,
      ferramenta_codigo: "FER-001-3",
      tipo_movimentacao: "Entrada Estoque",
      status: "Realizada",
      quantidade: 1,
      destino: "Almoxarifado - 01",
      usuario_nome: "Ana",
    });
    expect(registro).not.toHaveProperty("marca");
  });

  it("o modelo e o C.A. só passam para a peça nova da mesma marca", async () => {
    const bota = { ...alicate, marca: "Bravo", modelo: "B40", ca: "31469" };
    const entrada = { ferramenta_id: "p1", quantidade: 1, data_movimentacao: HOJE };
    await darEntrada(banco({ pecas: [bota] }), "e1", [
      { ...entrada, marca: "" },
      { ...entrada, marca: "BRAVO" },
      { ...entrada, marca: "Outra" },
    ]);
    const novas = gravado().filter((g) => g.tabela === "ferramenta");
    expect(novas.map(({ dados }) => [dados.marca, dados.modelo, dados.ca])).toEqual([
      ["Bravo", "B40", "31469"],
      ["BRAVO", "B40", "31469"],
      ["Outra", null, null],
    ]);
  });
});

describe("proximoCodigo", () => {
  it("segue a numeração da mesma ferramenta", () => {
    const lista = [
      { codigo: "FER-007-2", descricao: "Talha" },
      { codigo: "FER-007-10", descricao: "Talha" },
    ];
    expect(proximoCodigo(lista, "Ferramenta", "talha")).toBe("FER-007-11");
  });

  it("código que veio de fora também não repete", () => {
    const lista = [
      { codigo: "12345", descricao: "Escada" },
      { codigo: "12345-1", descricao: "Escada" },
    ];
    expect(proximoCodigo(lista, "Ferramenta", "Escada")).toBe("12345-2");
  });

  it("ferramenta nova ganha o próximo número, e EPI conta à parte", () => {
    const lista = [
      { codigo: "FER-007-2", descricao: "Talha" },
      { codigo: "EPI-002-1", descricao: "Luva" },
      { codigo: null, descricao: "Sem código" },
    ];
    expect(proximoCodigo(lista, "Ferramenta", "Serrote")).toBe("FER-008-1");
    expect(proximoCodigo(lista, "EPI", "Bota")).toBe("EPI-003-1");
  });
});

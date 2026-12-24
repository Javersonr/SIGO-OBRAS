import { describe, expect, it, vi } from "vitest";
import { bancoDeTeste } from "./banco-de-teste";
import {
  aprovarPorItem,
  escolhasGravadas,
  filaDePrecos,
  lerPlanilhaDePrecos,
  lerPreco,
  marcarRespostasRecebidas,
  modeloDePrecos,
  mostrarPreco,
  precosDasRespostas,
  resumoDaAprovacao,
  vencedoresPorItem,
} from "./cotacao-precos";

const ITENS = [
  { id: "i1", descricao: "Cabo 10 mm", quantidade: 100 },
  { id: "i2", descricao: "Poste 11 m", quantidade: 2 },
];
const FORNECEDORES = [
  { id: "cf1", fornecedor_id: "f1", fornecedor_nome: "Fornecedor A" },
  { id: "cf2", fornecedor_id: "f2", fornecedor_nome: "Fornecedor B" },
];
const COTACAO = { id: "c1", empresa_id: "e1", numero: "COT-1", solicitacao_id: "s1" };

/** Linha de cotacao_resposta como o portal do fornecedor grava. */
const resposta = (id, item_id, cotacao_fornecedor_id, valor_unitario, resto = {}) => ({
  id,
  empresa_id: "e1",
  cotacao_id: "c1",
  item_id,
  cotacao_fornecedor_id,
  fornecedor_id: cotacao_fornecedor_id.replace("cf", "f"),
  valor_unitario,
  ...resto,
});

const banco = (
  respostas = [],
  { status = "Respostas Recebidas", daSolicitacao = "Em Cotação", pedidos = [] } = {}
) =>
  bancoDeTeste({
    cotacao: [{ ...COTACAO, status }],
    solicitacao_compra: [{ id: "s1", empresa_id: "e1", status: daSolicitacao }],
    cotacao_resposta: respostas,
    pedido_compra: pedidos,
  });

describe("preço digitado pelo escritório", () => {
  const celula = (valor) => [
    "i1_cf1",
    { empresaId: "e1", cotacaoId: "c1", item: ITENS[0], fornecedor: FORNECEDORES[0], valor },
  ];

  it("grava a resposta com o item na coluna item_id, a mesma do portal do fornecedor", async () => {
    const { sigo, linhas } = banco();
    expect(await filaDePrecos(sigo).gravarJa(...celula(12.5))).toBe(true);
    expect(linhas("cotacao_resposta")).toMatchObject([
      {
        cotacao_id: "c1",
        item_id: "i1",
        cotacao_fornecedor_id: "cf1",
        fornecedor_id: "f1",
        valor_unitario: 12.5,
        valor_total: 1250,
      },
    ]);
  });

  it("muda a resposta que o fornecedor já deu, sem criar outra", async () => {
    const { sigo, linhas } = banco([
      resposta("r1", "i1", "cf1", 15, { prazo_entrega_dias: 7 }),
      resposta("r2", "i2", "cf1", 900),
    ]);
    await filaDePrecos(sigo).gravarJa(...celula(14));
    expect(linhas("cotacao_resposta")).toMatchObject([
      { id: "r1", valor_unitario: 14, valor_total: 1400, prazo_entrega_dias: 7 },
      { id: "r2", valor_unitario: 900 },
    ]);
  });

  it("sair do campo e clicar em Salvar Tudo ao mesmo tempo deixa uma linha só", async () => {
    const { sigo, linhas } = banco();
    const fila = filaDePrecos(sigo);
    await Promise.all([fila.gravarJa(...celula(12)), fila.gravarJa(...celula(13))]);
    expect(linhas("cotacao_resposta")).toMatchObject([{ valor_unitario: 13 }]);
  });

  it("o primeiro preço passa a cotação para Respostas Recebidas antes de a fila acabar", async () => {
    for (const status of ["Enviada aos Fornecedores", "Aguardando Respostas"]) {
      const { sigo, linhas } = banco([], { status });
      const fila = filaDePrecos(sigo);
      fila.gravarJa(...celula(12));
      await fila.descarregar(); // é o que a aprovação espera
      expect(linhas("cotacao")).toMatchObject([{ status: "Respostas Recebidas" }]);
    }
  });

  it("não desfaz a aprovação que outra pessoa fez com a tela aberta", async () => {
    const { sigo, linhas } = banco([], { status: "Aprovada" });
    expect(await filaDePrecos(sigo).gravarJa(...celula(12))).toBe(true);
    await marcarRespostasRecebidas(sigo, "c1"); // o Salvar Tudo
    expect(linhas("cotacao")).toMatchObject([{ status: "Aprovada" }]);
  });

  it("avisa quando não gravou, com o motivo no console", async () => {
    const console_ = vi.spyOn(console, "error").mockImplementation(() => {});
    const { sigo } = banco();
    const [chave, dados] = celula(12);
    expect(await filaDePrecos(sigo).gravarJa(chave, { ...dados, empresaId: null })).toBe(false);
    expect(String(console_.mock.calls)).toContain("cotacao_resposta.empresa_id");
    console_.mockRestore();
  });
});

describe("preços que a tela mostra", () => {
  it("lê a resposta pelo item e pelo fornecedor da cotação", () => {
    expect(
      precosDasRespostas([resposta("r1", "i1", "cf1", 12.5), resposta("r2", "i1", "cf2", 11)])
    ).toEqual({ i1_cf1: 12.5, i1_cf2: 11 });
  });

  it.each([
    ["12,5", 12.5],
    ["R$ 1.234,56", 1234.56],
    ["12.50", 12.5],
    ["1.234", 1234],
    ["1.234.567", 1234567],
    ["0.125", 0.125],
    ["0,12345", 0.1235],
    [",50", 0.5],
    ["12,", 12],
    ["0", 0],
  ])("lê %s como %d", (texto, valor) => {
    expect(lerPreco(texto)).toBe(valor);
  });

  it.each(["", undefined, "abc", "1,234.56", "-5", ",", "12.5.3", "10 a 12"])(
    "não inventa preço para %s",
    (texto) => {
      expect(lerPreco(texto)).toBeNull();
    }
  );

  it("mostra as casas que o preço tem: passar pelo campo não corta 0,1234 para 0,12", () => {
    expect([12.5, 1234, 0.1234, 0, undefined].map(mostrarPreco)).toEqual([
      "12,50",
      "1234,00",
      "0,1234",
      "",
      "",
    ]);
    for (const preco of [12.5, 1234, 0.1234, 999999.9999])
      expect(lerPreco(mostrarPreco(preco))).toBe(preco);
  });
});

describe("vencedor de cada item", () => {
  const vencedores = (precos, escolhas = {}) =>
    vencedoresPorItem({ itens: ITENS, fornecedores: FORNECEDORES, precos, escolhas });

  it("é o menor preço, e no empate o primeiro; item sem preço fica sem vencedor", () => {
    expect(vencedores({ i1_cf1: 12.5, i1_cf2: 11 })).toEqual({ i1: "cf2" });
    expect(vencedores({ i1_cf1: 11, i1_cf2: 11, i2_cf1: 0, i2_cf2: 950 })).toEqual({
      i1: "cf1",
      i2: "cf2",
    });
  });

  it("o escolhido à mão continua quando outro preço muda, e só cai se ficar sem preço", () => {
    const precos = { i1_cf1: 12.5, i1_cf2: 11, i2_cf1: 900, i2_cf2: 950 };
    const escolhas = { i2: "cf2" };
    expect(vencedores(precos, escolhas)).toEqual({ i1: "cf2", i2: "cf2" });
    expect(vencedores({ ...precos, i1_cf1: 10 }, escolhas)).toEqual({ i1: "cf1", i2: "cf2" });
    expect(vencedores({ ...precos, i2_cf2: 0 }, escolhas)).toEqual({ i1: "cf2", i2: "cf1" });
  });

  it("cotação já aprovada abre com quem foi aprovado, não com o mais barato", () => {
    const respostas = [
      resposta("r1", "i1", "cf1", 12.5, { aprovado: true }),
      resposta("r2", "i1", "cf2", 11, { aprovado: false }),
      resposta("r3", "i2", "cf2", 950),
    ];
    expect(vencedores(precosDasRespostas(respostas), escolhasGravadas(respostas))).toEqual({
      i1: "cf1",
      i2: "cf2",
    });
  });

  it("o resumo diz o que fica de fora por não ter preço", () => {
    const precos = { i1_cf1: 12.5 };
    const selecionados = vencedores(precos);
    expect(
      resumoDaAprovacao({ itens: ITENS, fornecedores: FORNECEDORES, precos, selecionados })
    ).toMatchObject({ total: 1250, nomes: "Fornecedor A", semPreco: ["Poste 11 m"] });
  });
});

describe("planilha preenchida", () => {
  /** O modelo que a tela baixa, com os preços digitados: [linha][coluna] a partir do primeiro fornecedor. */
  const preencher = (itens, fornecedores, precos) =>
    modeloDePrecos(itens, fornecedores)
      .split("\n")
      .map((linha, i) =>
        i === 0
          ? linha
          : linha.replace(/(;"")+$/, "") + precos[i - 1].map((preco) => `;"${preco}"`).join("")
      )
      .join("\n");

  it("o modelo volta com cada preço no item certo, mesmo com aspas, ponto e vírgula e item repetido", () => {
    const itens = [
      { id: "a", descricao: 'Eletroduto 3/4" ; galvanizado', quantidade: 5, unidade: "UN" },
      { id: "b", descricao: "Cabo 10 mm ", quantidade: 100, unidade: "M" },
      { id: "c", descricao: "Cabo 10 mm ", quantidade: 30, unidade: "M" },
    ];
    const texto = preencher(itens, FORNECEDORES, [
      ["12,50", ""],
      ["9", "8"],
      ["7", ""],
    ]);
    const { precos, erros } = lerPlanilhaDePrecos(texto, itens, FORNECEDORES);
    expect(precos.map((p) => [p.item.id, p.fornecedor.id, p.valor])).toEqual([
      ["a", "cf1", 12.5],
      ["b", "cf1", 9],
      ["b", "cf2", 8],
      ["c", "cf1", 7],
    ]);
    expect(erros).toBe(0);
  });

  it("acha o fornecedor pelo nome da coluna, não pela posição", () => {
    const texto =
      "Código;Descrição;Quantidade;Unidade;Fornecedor B;Fornecedor A\n;Cabo 10 mm;100;M;11;12,5";
    const { precos } = lerPlanilhaDePrecos(texto, ITENS, FORNECEDORES);
    expect(precos.map((p) => [p.fornecedor.id, p.valor])).toEqual([
      ["cf2", 11],
      ["cf1", 12.5],
    ]);
  });

  it("preço em coluna de quem não está na cotação conta como erro, e não vai para outro", () => {
    const texto =
      "Código;Descrição;Quantidade;Unidade;Outra Loja;Fornecedor B\n;Cabo 10 mm;100;M;10;11\n;Poste 11 m;2;UN;;";
    expect(lerPlanilhaDePrecos(texto, ITENS, FORNECEDORES)).toEqual({
      precos: [{ item: ITENS[0], fornecedor: FORNECEDORES[1], valor: 11 }],
      erros: 1,
    });
  });

  it("lê os preços por item e fornecedor, com vírgula, aspas e fim de linha do Excel", () => {
    const texto = [
      '"Código";"Descrição";"Quantidade";"Unidade";"Fornecedor A";"Fornecedor B"',
      '"";"Poste 11 m";"2";"UN";"1.250,90";"1300"',
      ";Cabo 10 mm;100;M;;12,75",
    ].join("\r\n");
    expect(lerPlanilhaDePrecos(texto, ITENS, FORNECEDORES)).toEqual({
      precos: [
        { item: ITENS[1], fornecedor: FORNECEDORES[0], valor: 1250.9 },
        { item: ITENS[1], fornecedor: FORNECEDORES[1], valor: 1300 },
        { item: ITENS[0], fornecedor: FORNECEDORES[1], valor: 12.75 },
      ],
      erros: 0,
    });
  });

  it("conta o item que não está na cotação e o preço que não dá para ler", () => {
    const texto = [
      "Código;Descrição;Quantidade;Unidade;Fornecedor A;Fornecedor B",
      ";Outro item;1;UN;10;11",
      ";Cabo 10 mm;100;M;a combinar;12",
    ].join("\n");
    expect(lerPlanilhaDePrecos(texto, ITENS, FORNECEDORES)).toEqual({
      precos: [{ item: ITENS[0], fornecedor: FORNECEDORES[1], valor: 12 }],
      erros: 2,
    });
  });
});

describe("aprovação por item", () => {
  const respostas = () => [
    resposta("r1", "i1", "cf1", 12.5),
    resposta("r2", "i1", "cf2", 11),
    resposta("r3", "i2", "cf1", 900),
    resposta("r4", "i2", "cf2", 950),
  ];
  const aprovar = (sigo, mudancas = {}) =>
    aprovarPorItem(sigo, {
      cotacao: COTACAO,
      itens: ITENS,
      fornecedores: FORNECEDORES,
      precos: precosDasRespostas(respostas()),
      selecionados: { i1: "cf2", i2: "cf1" },
      ...mudancas,
    });
  const aprovadas = (linhas) =>
    linhas("cotacao_resposta")
      .filter((r) => r.aprovado)
      .map((r) => r.id);

  it("marca a resposta de cada item escolhido, a cotação e a solicitação", async () => {
    const { sigo, linhas } = banco(respostas());
    expect(await aprovar(sigo)).toEqual({ ok: true });
    expect(aprovadas(linhas)).toEqual(["r2", "r3"]);
    expect(linhas("cotacao")).toMatchObject([
      {
        status: "Aprovada",
        // o portal mostra o nome e o valor a quem estiver aqui: na compra dividida, um veria o outro
        fornecedor_vencedor_id: null,
        fornecedor_vencedor_nome: "Fornecedor A, Fornecedor B",
        valor_aprovado: 2900,
      },
    ]);
    expect(linhas("solicitacao_compra")).toMatchObject([{ status: "Cotação Aprovada" }]);
  });

  it("aprovar de novo com outro vencedor desmarca o anterior", async () => {
    const { sigo, linhas } = banco(respostas());
    await aprovar(sigo);
    await aprovar(sigo, { selecionados: { i1: "cf1", i2: "cf1" } });
    expect(aprovadas(linhas)).toEqual(["r1", "r3"]);
    expect(linhas("cotacao")).toMatchObject([
      { fornecedor_vencedor_id: "f1", fornecedor_vencedor_nome: "Fornecedor A" },
    ]);
  });

  it("fornecedor da cotação sem cadastro ligado grava nulo, não texto vazio", async () => {
    const { sigo, linhas } = banco(respostas());
    const fornecedores = FORNECEDORES.map((f) => ({ ...f, fornecedor_id: undefined }));
    const selecionados = { i1: "cf1", i2: "cf1" };
    expect(await aprovar(sigo, { fornecedores, selecionados })).toEqual({ ok: true });
    expect(linhas("cotacao")).toMatchObject([{ status: "Aprovada", fornecedor_vencedor_id: null }]);
  });

  it("cotação que já virou pedido não muda mais; o pedido cancelado não conta", async () => {
    const pedido = { id: "p1", empresa_id: "e1", cotacao_id: "c1", numero: "PC2026-0001" };
    const emitido = banco(respostas(), { pedidos: [{ ...pedido, status: "Emitido" }] });
    const { ok, mensagem } = await aprovar(emitido.sigo);
    expect(ok).toBe(false);
    expect(mensagem).toContain("PC2026-0001");
    expect(aprovadas(emitido.linhas)).toEqual([]);

    const cancelado = banco(respostas(), { pedidos: [{ ...pedido, status: "Cancelado" }] });
    expect(await aprovar(cancelado.sigo)).toEqual({ ok: true });
  });

  it("não aprova nada quando o preço da tela não é o que está gravado", async () => {
    for (const gravadas of [
      respostas().slice(0, 2), // o preço do poste não gravou
      respostas().map((r) => (r.id === "r3" ? { ...r, valor_unitario: 990 } : r)), // o fornecedor mudou
    ]) {
      const { sigo, linhas } = banco(gravadas);
      const { ok, mensagem } = await aprovar(sigo);
      expect(ok).toBe(false);
      expect(mensagem).toContain("Poste 11 m");
      expect(mensagem).not.toContain("Cabo 10 mm");
      expect(aprovadas(linhas)).toEqual([]);
      expect(linhas("cotacao")).toMatchObject([{ status: "Respostas Recebidas" }]);
    }
  });

  it("solicitação que voltou para aprovação para tudo antes de gravar", async () => {
    const { sigo, linhas } = banco(respostas(), { daSolicitacao: "Pendente Aprovação" });
    const { ok, mensagem } = await aprovar(sigo);
    expect(ok).toBe(false);
    expect(mensagem).toContain("voltou para aprovação");
    expect(aprovadas(linhas)).toEqual([]);
  });
});

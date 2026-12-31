import { describe, expect, it } from "vitest";
import {
  comEnvios,
  conferirLaudos,
  dataDeVarias,
  ganhamLaudo,
  laudosEscritos,
  laudosParaGravar,
  partesDaLista,
  resumoDosLaudos,
  semLaudoNovo,
} from "./laboratorio";
import { lugaresDe, pecasComLaudo } from "./laudos";

const HOJE = "2026-12-28";
const CAMINHOES = [
  { id: "c1", apelido: "Caminhão 1", placa: "AAA1A11" },
  { id: "c2", apelido: "Caminhão 2", placa: "BBB2B22" },
];
/** Uma linha da tabela `ferramenta`: uma luva do Caminhão 1 com o laudo vencido. */
const peca = (id, extra) => ({
  id,
  descricao: "Luva isolante 17 kV",
  localizacao: "AAA1A11",
  numero_serie: `S-${id}`,
  numero_laudo: "90180",
  data_vencimento_laudo: "2026-12-01",
  quantidade_estoque: 1,
  ...extra,
});
const NO_ESTOQUE = { localizacao: "Almoxarifado" };
const COM_ANA = { localizacao: "Ana", funcionario_id: "f1", funcionario_nome: "Ana da Turma" };

/** A linha de um envio que foi pela lista de vencimentos. */
const linha = (cadastro_id, extra) => ({
  id: `i-${cadastro_id}`,
  cadastro_id,
  pendencia_id: null,
  nome: "Luva isolante 17 kV",
  caminhao: "Caminhão 1",
  com: null,
  quem: null,
  quantidade: 1,
  serie: `S-${cadastro_id}`,
  vence: "01/12/2026",
  boas: 0,
  sem_conserto: 0,
  fora: 1,
  situacao: "fora",
  volta_texto: null,
  laudo_numero: null,
  laudo_vence: null,
  ...extra,
});
/** A mesma ferramenta, mandada pela tela Irregular: o nome curto, a quantidade e os números escritos juntos. */
const daVistoria = (extra) =>
  linha(null, {
    pendencia_id: "p1",
    nome: "Luva isolante de alta tensão",
    serie: "",
    quantidade: 2,
    ...extra,
  });
const APROVADA = { boas: 1, fora: 0, situacao: "voltou" };
const REPROVADA = { sem_conserto: 1, fora: 0, situacao: "sem_conserto" };
const envio = (numero, itens, extra) => ({
  id: `e${numero}`,
  numero,
  tipo: "laboratorio",
  fornecedor: "Laboratório Exemplo",
  saiu_em: "2026-12-20",
  aberto: true,
  cancelado_em: null,
  itens,
  ...extra,
});

const ler = (pecas, ...envios) => comEnvios(pecasComLaudo(pecas, CAMINHOES, HOJE), envios);
const como = (pecas, ...envios) => ler(pecas, ...envios).map((p) => [p.id, p.situacao, p.aviso]);

describe("onde a peça da lista anda", () => {
  it("a que está no laboratório sai dos vencidos e vai para o fim da lista, com o número do envio", () => {
    const pecas = [peca("1"), peca("2"), peca("3", { data_vencimento_laudo: "2027-06-30" })];
    expect(como(pecas, envio(4, [linha("1")]))).toEqual([
      ["2", "vencido", undefined],
      ["3", "em_dia", undefined],
      ["1", "laboratorio", "No laboratório, envio 4"],
    ]);
  });

  it("sem envio nenhum, ou com o banco antigo, a lista é a de sempre", () => {
    const pecas = pecasComLaudo([peca("1"), peca("2")], CAMINHOES, HOJE);
    expect(comEnvios(pecas, [])).toEqual(pecas);
    expect(comEnvios(pecas, undefined)).toEqual(pecas);
  });

  it("vale a última ida, venham os envios na ordem que vierem, e a cancelada não conta", () => {
    const [velho, novo] = [envio(4, [linha("1", REPROVADA)]), envio(7, [linha("1")])];
    expect(como([peca("1")], novo, velho)[0][2]).toBe("No laboratório, envio 7");
    expect(como([peca("1")], velho, novo)[0][2]).toBe("No laboratório, envio 7");
    const cancelada = envio(9, [linha("1", { fora: 0, situacao: "cancelado" })]);
    expect(como([peca("1")], cancelada)).toEqual([["1", "vencido", undefined]]);
    expect(como([peca("1")], cancelada, velho)[0][2]).toBe("Envio 4: Reprovada");
  });

  it("voltou aprovada: continua vencida até alguém escrever o laudo novo", () => {
    const voltou = envio(4, [linha("1", APROVADA)]);
    expect(como([peca("1")], voltou)).toEqual([
      ["1", "vencido", "Envio 4: Aprovada. Falta escrever o laudo novo"],
    ]);
    const escrito = envio(4, [linha("1", { ...APROVADA, laudo_vence: "2027-06-30" })]);
    expect(como([peca("1", { data_vencimento_laudo: "2027-06-30" })], escrito)).toEqual([
      ["1", "em_dia", undefined],
    ]);
    // meses depois ela vence outra vez: o envio velho não tem mais o que dizer
    expect(como([peca("1", { data_vencimento_laudo: "2026-12-10" })], escrito)[0][2]).toBe(
      undefined
    );
  });

  it("reprovada: diz por quê, e continua na lista para mandar de novo ou dar baixa", () => {
    const voltou = envio(4, [linha("1", { ...REPROVADA, volta_texto: "Furada" })]);
    expect(como([peca("1")], voltou)).toEqual([["1", "vencido", "Envio 4: Reprovada: Furada"]]);
  });

  it("quem já mudou o vencimento pelo Ferramental não precisa do aviso", () => {
    const outra = peca("1", { data_vencimento_laudo: "2027-05-10" });
    for (const volta of [APROVADA, REPROVADA])
      expect(como([outra], envio(4, [linha("1", volta)]))[0][2]).toBe(undefined);
    // a que foi sem data e continua sem data é a mesma
    const semData = peca("1", { data_vencimento_laudo: null });
    const foi = envio(4, [linha("1", { ...APROVADA, vence: null })]);
    expect(como([semData], foi)[0][2]).toBe("Envio 4: Aprovada. Falta escrever o laudo novo");
  });

  describe("a que a equipe marcou na vistoria e foi pela tela Irregular", () => {
    it("com o número dela escrito no envio, está no laboratório", () => {
      const foi = envio(2, [daVistoria({ serie: "S-1, S-3" })]);
      expect(como([peca("1"), peca("2")], foi)).toEqual([
        ["2", "vencido", "Pode já estar no laboratório, envio 2"],
        ["1", "laboratorio", "No laboratório, envio 2"],
      ]);
      // sem número de série, o que foi escrito é o do laudo
      const semSerie = peca("9", { numero_serie: " " });
      expect(como([semSerie], envio(2, [daVistoria({ serie: "Laudo 90180" })]))[0][1]).toBe(
        "laboratorio"
      );
    });

    it("só com o nome e o caminhão iguais, avisa que pode estar, e não vem marcada", () => {
      const [p] = ler([peca("1")], envio(2, [daVistoria()]));
      expect([p.situacao, p.duvida]).toEqual(["vencido", true]);
      const conserto = envio(3, [daVistoria({ serie: "S-1" })], { tipo: "conserto" });
      expect(ler([peca("1")], conserto)[0]).toMatchObject({
        situacao: "vencido",
        duvida: true,
        aviso: "Pode já estar no conserto, envio 3",
      });
    });

    it("de outro caminhão, de outro nome, ou que já voltou, não é ela", () => {
      const outras = [
        daVistoria({ caminhao: "Caminhão 2" }),
        daVistoria({ nome: "Luva de cobertura" }),
        daVistoria({ ...APROVADA }),
        daVistoria({ quem: "Ana da Turma" }),
      ];
      for (const outra of outras)
        expect(como([peca("1")], envio(2, [outra]))[0][2]).toBe(undefined);
      expect(como([peca("1", NO_ESTOQUE)], envio(2, [daVistoria()]))[0][2]).toBe(undefined);
    });

    it("a do eletricista casa pelo nome dele", () => {
      const dela = envio(2, [daVistoria({ quem: "Ana da Turma" })]);
      expect(como([peca("1", COM_ANA)], dela)[0][2]).toBe("Pode já estar no laboratório, envio 2");
      const doJoao = envio(2, [daVistoria({ quem: "João Motorista" })]);
      expect(como([peca("1", COM_ANA)], doJoao)[0][2]).toBe(undefined);
    });
  });
});

describe("o que vai na folha Enviar", () => {
  const CADASTRO = [
    peca("1"),
    peca("2", { ...NO_ESTOQUE, data_vencimento_laudo: "2027-01-10", numero_serie: null }),
    peca("3", { ...COM_ANA, data_vencimento_laudo: "2027-06-30", quantidade_estoque: 3 }),
    peca("4", { data_vencimento_laudo: null, numero_laudo: null, laudo_obrigatorio: true }),
    peca("5", { localizacao: "BBB2B22" }),
  ];
  const partes = (situacao, ...envios) => {
    const pecas = ler(CADASTRO, ...envios);
    const lista = pecas.filter((p) => !situacao || p.situacao === situacao);
    return partesDaLista(lista, lugaresDe(pecas, CAMINHOES), situacao, HOJE);
  };
  const marcadas = (lista) =>
    lista.map(({ nome, itens }) => [nome, itens.map((i) => `${i.marcada ? "x" : "-"} ${i.id}`)]);

  it("uma parte por lugar, com as vencidas e as que vencem em 30 dias já marcadas", () => {
    expect(marcadas(partes(null))).toEqual([
      ["Caminhão 1", ["x 1", "- 4"]],
      ["Caminhão 2", ["x 5"]],
      ["Estoque", ["x 2"]],
      ["Com funcionários", ["- 3"]],
    ]);
  });

  it("com um quadro escolhido, vêm todas as dele marcadas; de um lugar só, sem o nome dele", () => {
    expect(marcadas(partes("em_dia"))).toEqual([[null, ["x 3"]]]);
    expect(marcadas(partes("sem_data"))).toEqual([[null, ["x 4"]]]);
    expect(marcadas(partes("vencido"))).toEqual([
      ["Caminhão 1", ["x 1"]],
      ["Caminhão 2", ["x 5"]],
    ]);
  });

  it("a que está no laboratório não entra, e a que pode estar não vem marcada", () => {
    expect(marcadas(partes("laboratorio", envio(4, [linha("1")])))).toEqual([]);
    expect(marcadas(partes(null, envio(4, [linha("1")])))[0]).toEqual(["Caminhão 1", ["- 4"]]);
    expect(marcadas(partes("vencido", envio(2, [daVistoria()])))[0]).toEqual([
      "Caminhão 1",
      ["- 1"],
    ]);
  });

  it("cada linha diz qual é ela, entre as de mesmo nome", () => {
    const linhas = partes(null, envio(2, [daVistoria()])).flatMap(({ itens }) => itens);
    const [um, , , estoque, dela] = linhas;
    expect(um).toEqual({
      id: "1",
      cadastro_id: "1",
      marcada: false,
      nome: "Luva isolante 17 kV",
      quantidade: 1,
      todas: 1,
      varias: false,
      disse: [
        "Nº de série S-1. Laudo 90180",
        "Venceu em 01/12/2026",
        "Pode já estar no laboratório, envio 2",
      ],
    });
    expect(estoque.disse).toEqual(["Laudo 90180", "Vence em 10/01/2027"]);
    expect([dela.quantidade, dela.todas, dela.varias]).toEqual([3, 3, true]);
    expect(dela.disse).toEqual([
      "Nº de série S-3. Laudo 90180",
      "Vence em 30/06/2027",
      "Com Ana da Turma",
    ]);
  });
});

describe("o laudo novo das que voltaram aprovadas", () => {
  const VOLTOU = envio(4, [
    linha("1", APROVADA),
    linha("2", { ...APROVADA, laudo_numero: "77001", laudo_vence: "2027-06-20" }),
    linha("3", REPROVADA),
    linha("4"),
    linha(null, { id: "a mao", ...APROVADA }), // escrita à mão, ou apagada do cadastro
    daVistoria(APROVADA),
  ]);
  const ids = (itens) => itens.map((i) => i.id);

  it("só as aprovadas do cadastro; e a que foi de novo em outro envio não é mais daqui", () => {
    expect(ids(ganhamLaudo(VOLTOU, [VOLTOU]))).toEqual(["i-1", "i-2"]);
    expect(ids(semLaudoNovo(VOLTOU, [VOLTOU]))).toEqual(["i-1"]);
    const depois = envio(7, [linha("1")]);
    expect(ids(ganhamLaudo(VOLTOU, [depois, VOLTOU]))).toEqual(["i-2"]);
    const cancelado = envio(7, [linha("1", { fora: 0, situacao: "cancelado" })]);
    expect(ids(ganhamLaudo(VOLTOU, [cancelado, VOLTOU]))).toEqual(["i-1", "i-2"]);
    expect(ids(ganhamLaudo(depois, [depois, VOLTOU]))).toEqual([]);
  });

  const itens = ganhamLaudo(VOLTOU, [VOLTOU]);
  const campos = (escritos = {}, todas = "") => laudosEscritos(itens, escritos, todas);

  it("a data de todas vale para quem não tem a sua; o que já está gravado continua", () => {
    expect(campos()).toEqual([
      { id: "i-1", numero: "", vence: "" },
      { id: "i-2", numero: "77001", vence: "2027-06-20" },
    ]);
    expect(campos({}, "2027-07-01").map((c) => c.vence)).toEqual(["2027-07-01", "2027-06-20"]);
    // quem apagou a data de uma linha quer ela em branco, mesmo com a de todas escrita
    expect(campos({ "i-1": { vence: "" } }, "2027-07-01")[0].vence).toBe("");
    expect(campos({ "i-1": { numero: "77002" } }, "2027-07-01")[0]).toEqual({
      id: "i-1",
      numero: "77002",
      vence: "2027-07-01",
    });
  });

  it("a data que vale para várias diz a quais: a todas, ou só às que faltam", () => {
    const sem = (id) => ({ id, laudo_numero: null, laudo_vence: null });
    const com = (id) => ({ ...sem(id), laudo_vence: "2027-06-20" });
    expect(dataDeVarias([sem("a"), sem("b")])).toBe("Vencimento igual para todas");
    // o laboratório devolveu em duas vezes: as primeiras já têm o laudo delas
    expect(dataDeVarias([com("a"), sem("b"), sem("c")])).toBe(
      "Vencimento igual para as que faltam"
    );
    // de uma só, a data se escreve nela
    for (const uma of [[sem("a")], [com("a")], [com("a"), sem("b")]])
      expect(dataDeVarias(uma)).toBeNull();
    // todas já têm: é para corrigir todas de uma vez
    const prontas = [com("a"), com("b")];
    const datas = (todas) => laudosEscritos(prontas, {}, todas).map((c) => c.vence);
    expect(dataDeVarias(prontas)).toBe("Vencimento igual para todas");
    expect(datas("2027-07-01")).toEqual(["2027-07-01", "2027-07-01"]);
    expect(datas("")).toEqual(["2027-06-20", "2027-06-20"]);
    expect(conferirLaudos(VOLTOU, prontas, laudosEscritos(prontas, {}, ""))).toBe(
      "Nada mudou ainda."
    );
  });

  it("grava só as que mudaram, e a sem data fica para depois", () => {
    expect(laudosParaGravar(itens, campos())).toEqual([]);
    expect(laudosParaGravar(itens, campos({ "i-1": { numero: " 77002 " } }, "2027-07-01"))).toEqual(
      [{ id: "i-1", numero: "77002", vence: "2027-07-01" }]
    );
    const corrigida = campos({ "i-2": { numero: " " } });
    expect(laudosParaGravar(itens, corrigida)).toEqual([
      { id: "i-2", numero: null, vence: "2027-06-20" },
    ]);
  });

  it.each([
    ["nada escrito", {}, "", "Escreva o vencimento do laudo novo."],
    ["número sem data", { "i-1": { numero: "77002" } }, "", "Escreva o vencimento: Luva isolante 17 kV, S-1."], // prettier-ignore
    ["apagou a que estava gravada", { "i-2": { vence: "" } }, "2027-07-01", "Escreva o vencimento: Luva isolante 17 kV, S-2."], // prettier-ignore
    ["o dia em que saiu", {}, "2026-12-20", "Confira o vencimento: Luva isolante 17 kV, S-1."],
    ["daqui a onze anos", {}, "2037-12-28", "Confira o vencimento: Luva isolante 17 kV, S-1."],
    ["o dia seguinte", {}, "2026-12-21", null],
    ["certo", { "i-1": { numero: "77002" } }, "2027-07-01", null],
  ])("%s: %j, %s", (_, escritos, todas, frase) => {
    expect(conferirLaudos(VOLTOU, itens, campos(escritos, todas))).toBe(frase);
  });

  it("diz o que muda no cadastro antes de gravar", () => {
    const novo = (numero) => ({ numero, vence: "2027-07-01" });
    expect(resumoDosLaudos([novo("1")])).toBe("Laudo novo no cadastro de 1 ferramenta.");
    expect(resumoDosLaudos([novo("1"), novo("2")])).toBe(
      "Laudo novo no cadastro de 2 ferramentas."
    );
    expect(resumoDosLaudos([novo("1"), novo(null)])).toBe(
      "Laudo novo no cadastro de 2 ferramentas. 1 fica sem o número do laudo."
    );
    expect(resumoDosLaudos([novo(null), novo(null)])).toBe(
      "Laudo novo no cadastro de 2 ferramentas. 2 ficam sem o número do laudo."
    );
  });
});

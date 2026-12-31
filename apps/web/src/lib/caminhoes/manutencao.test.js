import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  arrumarCnpj,
  conferirEnvio,
  destinoDe,
  fazNaOficina,
  foramPelaLista,
  itemDaFerramenta,
  itemDoDefeito,
  linhasDoEnvio,
  linkDoWhatsApp,
  motivoDe,
  prazoDoEnvio,
  quantasVao,
  resumoDoEnvio,
  separarFerramentas,
  sugerirNumeros,
  textoDoWhatsApp,
} from "./manutencao";

const banco = vi.hoisted(() => ({ rpc: vi.fn(), Fornecedor: vi.fn(), Ferramenta: vi.fn() }));
vi.mock("@/api/sigoClient", () => ({
  supabase: { rpc: banco.rpc },
  sigo: {
    entities: {
      Fornecedor: { filter: banco.Fornecedor },
      Ferramenta: { filter: banco.Ferramenta },
    },
  },
}));

const HOJE = "2026-12-28";
const caminhao = { id: "c1", apelido: "Caminhão 1", placa: "AAA-1A11" };
/** Uma ferramenta que veio ruim, como a cam_irregular manda. */
const ferramenta = (extra) => ({
  id: "f1",
  caminhao_id: "c1",
  caminhao: "Caminhão 1",
  de: "caminhao",
  ferramenta: "Aterramento com sela",
  quem: null,
  tipo: "quebrada",
  faltam: null,
  texto: "Venceu",
  quantidade: 1,
  ...extra,
});
/** Uma peça do cadastro antigo, que está no caminhão pela placa. */
const peca = (extra) => ({
  descricao: "Conjunto de aterramento temporário SELA com grampo e haste",
  localizacao: "AAA-1A11",
  numero_serie: null,
  numero_laudo: null,
  data_vencimento_laudo: null,
  quantidade_estoque: 1,
  ...extra,
});
const problema = (extra) => ({
  id: "p1",
  caminhao_id: "c1",
  titulo: "Cintos de segurança",
  texto: "Está faltando",
  origem: "checklist",
  item: "cintos",
  ...extra,
});
const item = (extra) => ({
  id: "i1",
  pendencia_id: "f1",
  problema_id: null,
  nome: "Aterramento com sela",
  caminhao: "Caminhão 1",
  quantidade: 1,
  motivo: "Laudo vencido",
  serie: null,
  vence: null,
  fora: 1,
  situacao: "fora",
  ...extra,
});
const envio = (extra) => ({
  id: "e1",
  numero: 3,
  tipo: "laboratorio",
  caminhao_id: null,
  caminhao: null,
  fornecedor: "Laboratório Exemplo",
  fornecedor_telefone: "(11) 98888-0000",
  fornecedor_cnpj: null,
  saiu_em: HOJE,
  volta_prevista: "2027-01-10",
  observacao: null,
  por: "Fulana do Escritório",
  aberto: true,
  cancelado_em: null,
  itens: [item()],
  ...extra,
});

describe("para onde vai cada uma", () => {
  it.each(["Venceu", "Ta vencido", "VENCIDO em maio", "Vai vencer amanhã"])(
    "%s: laboratório",
    (texto) => {
      expect(destinoDe({ tipo: "quebrada", texto })).toBe("laudo");
      expect(destinoDe({ tipo: "manutencao", texto })).toBe("laudo");
    }
  );

  it.each([
    "Nao está aqui",
    "não tá no caminhão",
    "Não está",
    "Não tem",
    "nao tem mais",
    "Falta",
    "Está faltando",
    "Sumiu",
    "sumiu na obra",
    "Perdeu.",
    "Perdeu no mato",
    "Ela sumiu",
    "Não está mais aqui, ficou na base",
    "Ele não está aqui",
    "não está aqui no caminhão",
    "Aqui não tem",
    "O caminhão não tem essa ferramenta",
    "não tem nenhuma no caminhão",
    "Ferramenta em falta",
    "Acho que sumiu",
    "Foi perdida",
    "Ficou na obra",
    "Não veio",
    // depois da pontuação vem a explicação
    "Não está aqui, está com o Davi",
    "Não tem, precisa comprar",
    "Sumiu! Já avisei o encarregado",
    "não está aqui, está na manutenção",
  ])("%s: a ferramenta não está ali, e o que falta não vai para lugar nenhum", (texto) => {
    expect(destinoDe({ tipo: "quebrada", texto })).toBe("falta");
  });

  it.each([
    "Quebrou",
    null,
    "Não está funcionando",
    "Não está mais travando",
    "Não tem trava",
    "Falta a trava",
    "Está faltando o pino",
    "Sumiu a borracha",
    "Perdeu o corte",
    "A trava convencional quebrou",
    // o que falta é um pedaço dela, ou uma das iguais: na dúvida, tem o botão de enviar
    "O pino caiu e sumiu",
    "A trava não tem mais",
    "Sapata faltando",
    "O parafuso tá faltando",
    "Um sumiu",
    "Falta no cabo o isolamento",
    "Não está no lugar a trava",
    "Não está na validade",
    "Perdeu na ponta",
    "Falta a outra",
    "A caixa sumiu",
    "Está perdida",
    "Já está aqui",
    "Não está aqui, quebrou",
    "Ficou na base, quebrada",
  ])("%s: conserto", (texto) => {
    expect(destinoDe({ tipo: "quebrada", texto })).toBe("conserto");
  });

  it("quem tocou em QUEBROU ou em PRECISA DE MANUTENÇÃO está com ela na mão: nunca é falta", () => {
    expect(destinoDe({ tipo: "quebrada", texto: "Quebrou: sumiu" })).toBe("conserto");
    expect(destinoDe({ tipo: "manutencao", texto: "Não tem mais" })).toBe("conserto");
  });

  it("a frase comprida e repetida não trava a tela", () => {
    const texto = "em caminhao ".repeat(25).trim(); // o celular aceita 300 letras
    const comeco = performance.now();
    expect(destinoDe({ tipo: "quebrada", texto })).toBe("conserto");
    expect(performance.now() - comeco).toBeLessThan(500);
  });

  it("a que o celular disse que falta é falta, diga o que disser", () => {
    expect(destinoDe({ tipo: "falta", texto: null })).toBe("falta");
    expect(destinoDe({ tipo: "falta", texto: "Venceu" })).toBe("falta");
  });

  it("o motivo é o laudo, o que a equipe disse ou que precisa de manutenção", () => {
    expect(motivoDe(ferramenta({ texto: "Ta vencido" }))).toBe("Laudo vencido");
    expect(motivoDe(ferramenta({ texto: " Quebrou o cabo " }))).toBe("Quebrou o cabo");
    // o celular escreve "Não disse o que é" quando a pessoa não diz nada: no papel não serve
    for (const texto of [null, "", "Não disse o que é", "Não disse o que precisa"])
      expect(motivoDe(ferramenta({ tipo: "manutencao", texto }))).toBe("Precisa de manutenção");
    // quem conserta não entende só isso: a frase vai, dizendo de quem é
    for (const tipo of ["quebrada", "manutencao"])
      expect(motivoDe(ferramenta({ tipo, texto: "Não está aqui, está com o João" }))).toBe(
        "Precisa de manutenção. A equipe escreveu: Não está aqui, está com o João"
      );
    // com várias iguais, o que falta é das outras: no papel do fornecedor vai o que a que precisa de manutenção tem
    const cones = ferramenta({ tipo: "manutencao", texto: "Cabo frouxo", faltam: 3 });
    expect(motivoDe(cones)).toBe("Cabo frouxo");
  });

  it("separa pelo destino, e a que já está num envio não aparece para mandar de novo", () => {
    const [venceu, quebrou, sumiu, foi, voltou] = [
      ferramenta({ id: "f1" }),
      ferramenta({ id: "f2", texto: "Quebrou" }),
      ferramenta({ id: "f3", tipo: "falta", texto: null }),
      ferramenta({ id: "f4", tipo: "manutencao" }),
      ferramenta({ id: "f5", tipo: "manutencao", texto: "Quebrou" }),
    ];
    const itens = [
      item({ pendencia_id: "f4" }),
      item({ pendencia_id: "f5", situacao: "sem_conserto", fora: 0 }),
      item({ pendencia_id: null }), // a que foi escrita à mão
    ];
    expect(separarFerramentas([venceu, quebrou, sumiu, foi, voltou], [envio({ itens })])).toEqual({
      laudo: [venceu],
      conserto: [quebrou, voltou],
      falta: [sumiu],
      fora: [foi],
      aprovada: [],
    });
    expect(separarFerramentas([foi]).laudo).toEqual([foi]);
  });
});

describe("as que foram pela lista de vencimentos", () => {
  const ANTES = `${HOJE}T07:20:00-03:00`;
  const SAIU = `${HOJE}T10:40:00+00:00`; // 7h40 daqui
  const TODAS = { ferramenta: "Luva isolante de alta tensão", quantidade: 2, visto_em: ANTES };
  const daLista = (extra) =>
    item({ pendencia_id: null, cadastro_id: "k1", nome: "Luva isolante 17 kV", ...extra });
  const APROVADA = { situacao: "voltou", fora: 0, boas: 1 };
  const REPROVADA = { situacao: "voltou", fora: 0, sem_conserto: 1 };
  const separar = (f, ...itens) => {
    const partes = separarFerramentas([f], [envio({ em: SAIU, itens })]);
    return Object.keys(partes).find((parte) => partes[parte].length > 0);
  };

  it("diz quantas das iguais estão no laboratório, e em qual envio", () => {
    const envios = [
      envio({ numero: 3, em: SAIU, itens: [daLista(), daLista({ cadastro_id: "k2" })] }),
      envio({ numero: 4, em: SAIU, itens: [daLista({ cadastro_id: "k3", fora: 3 }), item()] }),
    ];
    const la = foramPelaLista(envios);
    expect(la(ferramenta(TODAS))).toEqual([
      { numero: 3, em: SAIU, fora: 2, boas: 0, sem_conserto: 0 },
      { numero: 4, em: SAIU, fora: 3, boas: 0, sem_conserto: 0 },
    ]);
    expect(la(ferramenta({ ...TODAS, caminhao: "Caminhão 2" }))).toEqual([]);
    expect(la(ferramenta({ ...TODAS, quem: "Ana" }))).toEqual([]);
    expect(la(ferramenta())).toEqual([]);
    expect(foramPelaLista()(ferramenta(TODAS))).toEqual([]);
    // a cancelada não foi
    const cancelada = envio({ itens: [daLista({ situacao: "cancelado" })] });
    expect(foramPelaLista([cancelada])(ferramenta(TODAS))).toEqual([]);
  });

  it("diz também como voltaram, e de cada peça só vale a última ida", () => {
    const voltaram = [daLista(APROVADA), daLista({ ...REPROVADA, cadastro_id: "k2" })];
    const tres = envio({ numero: 3, em: SAIU, itens: voltaram });
    expect(foramPelaLista([tres])(ferramenta(TODAS))).toEqual([
      { numero: 3, em: SAIU, fora: 0, boas: 1, sem_conserto: 1 },
    ]);
    // a reprovada foi de novo, no envio 5: a lista vem na ordem do banco, a mais nova na frente
    const cinco = envio({ numero: 5, em: SAIU, itens: [daLista({ cadastro_id: "k2" })] });
    expect(foramPelaLista([cinco, tres])(ferramenta(TODAS))).toEqual([
      { numero: 3, em: SAIU, fora: 0, boas: 1, sem_conserto: 0 },
      { numero: 5, em: SAIU, fora: 1, boas: 0, sem_conserto: 0 },
    ]);
  });

  it("a de laudo vencido só sai da lista quando todas as iguais foram", () => {
    const [uma, outra] = [daLista(), daLista({ cadastro_id: "k2" })];
    expect(separar(ferramenta(TODAS), uma)).toBe("laudo");
    expect(separar(ferramenta(TODAS), uma, outra)).toBe("fora");
    expect(separar(ferramenta({ ...TODAS, quantidade: null }), uma)).toBe("fora");
    // a quebrada e a que falta continuam: não foi por isso que elas foram ao laboratório
    expect(separar(ferramenta({ ...TODAS, texto: "Quebrou" }), uma, outra)).toBe("conserto");
    expect(separar(ferramenta({ ...TODAS, tipo: "falta" }), uma, outra)).toBe("falta");
    // a equipe avisou de novo depois que elas saíram: é outra, que o cadastro não conhece
    const denovo = { ...TODAS, visto_em: `${HOJE}T07:50:00-03:00` };
    expect(separar(ferramenta(denovo), uma, outra)).toBe("laudo");
  });

  it("quando todas voltam aprovadas, não há mais o que fazer com ela", () => {
    const [boa, ruim] = [daLista(APROVADA), daLista({ ...REPROVADA, cadastro_id: "k2" })];
    const outra = (extra) => daLista({ cadastro_id: "k2", ...extra });
    expect(separar(ferramenta(TODAS), boa, outra(APROVADA))).toBe("aprovada");
    // uma ainda está lá
    expect(separar(ferramenta(TODAS), boa, outra())).toBe("fora");
    // uma foi reprovada, ou só uma das duas foi: continua na lista
    expect(separar(ferramenta(TODAS), boa, ruim)).toBe("laudo");
    expect(separar(ferramenta(TODAS), boa)).toBe("laudo");
    // a equipe avisou de novo depois
    const denovo = { ...TODAS, visto_em: `${HOJE}T07:50:00-03:00` };
    expect(separar(ferramenta(denovo), boa, outra(APROVADA))).toBe("laudo");
    // a que saiu da lista do caminhão (0) não some sozinha
    expect(separar(ferramenta({ ...TODAS, quantidade: 0 }))).toBe("laudo");
  });

  it("a do eletricista casa com a peça que está com ele", () => {
    const dela = daLista({ caminhao: null, com: "Ana" });
    expect(separar(ferramenta({ ...TODAS, quantidade: 1, quem: "Ana" }), dela)).toBe("fora");
    expect(separar(ferramenta({ ...TODAS, quantidade: 1, quem: "Davi" }), dela)).toBe("laudo");
    expect(separar(ferramenta({ ...TODAS, quantidade: 1 }), dela)).toBe("laudo");
  });
});

describe("os números que o cadastro já tem", () => {
  const nada = { serie: "", vence: "", aviso: null };

  it("traz as séries em ordem e a validade mais próxima das que estão no caminhão", () => {
    const pecas = [
      peca({ numero_serie: "0000529", data_vencimento_laudo: "2027-03-10" }),
      peca({ numero_serie: "00000517" }),
      peca({ numero_serie: "0000512", numero_laudo: "77", data_vencimento_laudo: "2027-01-02" }),
      peca({ numero_serie: "0000099", localizacao: "BBB-2B22" }),
      peca({ numero_serie: "0000088", localizacao: null }),
      peca({ numero_serie: "0000077", descricao: "Catraca para 750 daN" }),
      peca({ numero_serie: "0000066", descricao: "Capacete" }),
    ];
    expect(sugerirNumeros(ferramenta({ quantidade: 3 }), pecas, caminhao)).toEqual({
      serie: "0000512, 00000517, 0000529",
      vence: "02/01/2027",
      aviso: null,
    });
  });

  it("sem número de série, vale o do laudo; repetido, sai uma vez só", () => {
    const pecas = [
      peca({ numero_laudo: "90417" }),
      peca({ numero_serie: " ", numero_laudo: "90417" }),
    ];
    expect(sugerirNumeros(ferramenta({ quantidade: 2 }), pecas, caminhao).serie).toBe(
      "Laudo 90417"
    );
  });

  it("avisa quando a conta não bate, contando as unidades da linha", () => {
    const aviso = (quantidade, ...pecas) =>
      sugerirNumeros(ferramenta({ quantidade }), pecas, caminhao).aviso;
    expect(aviso(10, peca())).toBe("No cadastro é 1.");
    expect(aviso(3, peca(), peca(), peca({ quantidade_estoque: 2 }))).toBe("No cadastro são 4.");
    expect(aviso(10, peca({ quantidade_estoque: 10 }))).toBeNull();
  });

  it("sem nada no cadastro, sem placa ou do eletricista, fica em branco", () => {
    expect(sugerirNumeros(ferramenta(), [], caminhao)).toEqual(nada);
    expect(sugerirNumeros(ferramenta(), [peca({ numero_serie: "1" })], undefined)).toEqual(nada);
    // a dele está no nome dele: o número da que é do caminhão seria o de outra
    const dele = ferramenta({ de: "eletricista", quem: "Beltrano" });
    expect(sugerirNumeros(dele, [peca({ numero_serie: "1" })], caminhao)).toEqual(nada);
  });
});

describe("o que vai no envio", () => {
  it("a ferramenta vai com a quantidade, o motivo e os números do cadastro", () => {
    const pecas = [peca({ numero_serie: "0000512", data_vencimento_laudo: "2027-01-02" })];
    expect(itemDaFerramenta(ferramenta({ quantidade: 2 }), pecas, caminhao)).toEqual({
      pendencia_id: "f1",
      nome: "Aterramento com sela",
      quantidade: 2,
      motivo: "Laudo vencido",
      serie: "0000512",
      vence: "02/01/2027",
      aviso: "No cadastro é 1.",
    });
    expect(itemDaFerramenta(ferramenta({ quantidade: null }), [], caminhao).quantidade).toBe(1);
  });

  it('o defeito vai com o nome dele; em "Outra coisa", o nome é o que a pessoa disse', () => {
    expect(itemDoDefeito(problema())).toEqual({
      problema_id: "p1",
      nome: "Cintos de segurança",
      quantidade: 1,
      motivo: "Está faltando",
    });
    const outra = problema({ titulo: "Outra coisa", texto: "Freio demorando para soltar" });
    expect(itemDoDefeito(outra).nome).toBe("Freio demorando para soltar");
  });

  it("a oficina faz revisão, óleo e laudo; licenciamento, cabine e idade não são com ela", () => {
    const quais = (...itens) =>
      itens.filter((i) => fazNaOficina(problema({ origem: "documento", item: `doc:${i}` })));
    expect(
      quais(
        "laudo_munck",
        "laudo_cesto",
        "revisao_munck",
        "revisao_veiculo",
        "oleo_filtros",
        "licenciamento",
        "cabine_documento",
        "idade_munck"
      )
    ).toEqual(["laudo_munck", "laudo_cesto", "revisao_munck", "revisao_veiculo", "oleo_filtros"]);
    expect(fazNaOficina(problema())).toBe(false);
  });
});

describe("o que falta para gravar", () => {
  const dados = (extra) => ({
    id: "e1",
    tipo: "laboratorio",
    caminhao_id: null,
    fornecedor_id: "x1",
    saiu_em: HOJE,
    volta_prevista: null,
    itens: [{ pendencia_id: "f1", nome: "Lençol isolante", quantidade: 10 }],
    ...extra,
  });

  it.each([
    ["tudo certo", {}],
    ["sem os dias", { saiu_em: "", volta_prevista: "" }],
    ["fornecedor novo", { fornecedor_id: null, fornecedor_novo: { nome: "Oficina Exemplo" } }],
    ["os dias mais longe", { saiu_em: "2026-11-28", volta_prevista: "2027-11-28" }],
    ["volta no mesmo dia", { volta_prevista: HOJE }],
    ["sem a quantidade, vale uma", { itens: [{ problema_id: "p1", nome: "Freio" }] }],
  ])("%s: não falta nada", (_, extra) => {
    expect(conferirEnvio(dados(extra), HOJE)).toBeNull();
  });

  const umItem = (extra) => ({ itens: [{ nome: "Lençol isolante", quantidade: 1, ...extra }] });
  it.each([
    [{ fornecedor_id: null }, "Escolha para quem vai."],
    [{ fornecedor_id: null, fornecedor_novo: { nome: " " } }, "Escreva o nome do fornecedor."],
    [{ itens: [] }, "Marque pelo menos uma ferramenta."],
    [{ itens: [], tipo: "oficina" }, "Marque pelo menos um defeito."],
    [{ itens: Array(301).fill({ nome: "Cones" }) }, "Vão no máximo 300 de cada vez."],
    [umItem({ nome: "  " }), "Escreva o nome da que você colocou."],
    [{ ...umItem({ nome: "" }), tipo: "oficina" }, "Escreva o que é para fazer."],
    [umItem({ quantidade: 0 }), "Escreva quantas vão: Lençol isolante."],
    [umItem({ quantidade: "" }), "Escreva quantas vão: Lençol isolante."],
    [umItem({ quantidade: 1000 }), "Escreva quantas vão: Lençol isolante."],
    [{ saiu_em: "2026-11-27" }, "Confira o dia em que saiu: de 28/11/2026 até hoje."],
    [{ saiu_em: "2026-12-29" }, "Confira o dia em que saiu: de 28/11/2026 até hoje."],
    [
      { saiu_em: "2026-12-20", volta_prevista: "2026-12-19" },
      "Confira o dia de voltar: de 20/12/2026 até 20/12/2027.",
    ],
    [
      { saiu_em: "", volta_prevista: "2028-01-01" },
      "Confira o dia de voltar: de 28/12/2026 até 28/12/2027.",
    ],
  ])("%j: %s", (extra, frase) => {
    expect(conferirEnvio(dados(extra), HOJE)).toBe(frase);
  });

  it("a ferramenta da lista não vai em maior número do que o caminhão tem; a escrita à mão vai até 999", () => {
    const itens = (quantas) => [
      { pendencia_id: "f1", nome: " Cones ", quantidade: quantas },
      { nome: "Lona", quantidade: 999 },
    ];
    const tem = { f1: 20 };
    expect(conferirEnvio(dados({ itens: itens(21) }), HOJE, tem)).toBe(
      "Cones: aqui são 20. Confira quantas vão."
    );
    expect(conferirEnvio(dados({ itens: itens(20) }), HOJE, tem)).toBeNull();
    // com uma só, a frase é a mesma do banco
    expect(conferirEnvio(dados({ itens: itens(2) }), HOJE, { f1: 1 })).toBe(
      "Cones: aqui é 1. Confira quantas vão."
    );
    // em branco, a frase é a de escrever quantas
    expect(conferirEnvio(dados({ itens: itens("") }), HOJE, tem)).toBe(
      "Escreva quantas vão: Cones."
    );
    // a peça do cadastro, que não veio da vistoria, é conferida do mesmo jeito
    const peca = { cadastro_id: "k1", nome: "Luva", quantidade: 4 };
    expect(conferirEnvio(dados({ itens: [peca] }), HOJE, { k1: 3 })).toBe(
      "Luva: aqui são 3. Confira quantas vão."
    );
    expect(conferirEnvio(dados({ itens: [peca] }), HOJE, { k1: 4 })).toBeNull();
    // sem saber quantas o caminhão tem, quem confere é o banco
    expect(conferirEnvio(dados({ itens: itens(21) }), HOJE)).toBeNull();
  });
});

describe("o CNPJ do fornecedor", () => {
  it("com letra, fica como foi escrito, em maiúscula: o CNPJ novo não vira um número com cara de CPF", () => {
    // com 3 letras sobram 11 algarismos, e a arrumação de números fazia dele um CPF
    expect(arrumarCnpj("44.abc.666/0001-99")).toBe("44.ABC.666/0001-99");
    expect(arrumarCnpj(" 44ABC66601DE99 ")).toBe("44ABC66601DE99");
    expect(arrumarCnpj("CNPJ nº 44.abc.666/01de-99")).toBe("44.ABC.666/01DE-99");
    expect(arrumarCnpj("isento")).toBe("ISENTO");
    expect(arrumarCnpj("Isento de CNPJ")).toBe("ISENTO DE CNPJ");
  });

  it("só de números, ganha os pontos, como antes; em branco, fica em branco", () => {
    expect(arrumarCnpj("44555666000199")).toBe("44.555.666/0001-99");
    expect(arrumarCnpj(" 44.555.666/0001-99 ")).toBe("44.555.666/0001-99");
    expect(arrumarCnpj("11122233344")).toBe("111.222.333-44");
    expect(arrumarCnpj("4455")).toBe("4455");
    expect(arrumarCnpj("445556660001991234")).toBe("445556660001991234");
    expect(arrumarCnpj("123444555666000199")).toBe("123444555666000199");
    expect(["", "cnpj:", null, undefined].map(arrumarCnpj)).toEqual(["", "", "", ""]);
  });

  it.each([
    "CNPJ: 44.555.666/0001-99",
    "CNPJ44555666000199",
    "CNPJ 44 555 666 0001 99",
    "CNPJ nº 44.555.666/0001-99 - Matriz",
    "44.555.666/0001-99 IE 0011223344",
    "Laboratório Vale Ltda, CNPJ/MF 44555666000199",
    "Laboratório Vale CNPJ44555666000199",
  ])("%s: colado com mais coisa junto, fica só o CNPJ", (colado) => {
    expect(arrumarCnpj(colado)).toBe("44.555.666/0001-99");
  });
});

describe("o envio em palavras", () => {
  const tres = [item({ quantidade: 3 }), item({ quantidade: "2" }), item({ quantidade: null })];

  it("conta as ferramentas e as peças; na oficina, o que há para fazer", () => {
    expect(quantasVao(envio({ itens: tres }))).toBe("3 ferramentas, 6 peças");
    expect(quantasVao(envio())).toBe("1 ferramenta, 1 peça");
    expect(quantasVao(envio({ tipo: "oficina", itens: tres }))).toBe("3 serviços");
    expect(quantasVao(envio({ tipo: "oficina" }))).toBe("1 serviço");
  });

  it("diz antes de gravar o que vai acontecer", () => {
    expect(resumoDoEnvio(envio({ itens: tres }), "Laboratório Exemplo")).toBe(
      "Para Laboratório Exemplo: 3 ferramentas, 6 peças. Na volta, toque em Chegou."
    );
    expect(resumoDoEnvio(envio({ tipo: "oficina", itens: tres }), "Oficina Exemplo")).toBe(
      "Para Oficina Exemplo: 3 serviços. A lista não para o caminhão. Para parar, decida no defeito."
    );
  });

  it.each([
    ["2026-12-27", "vermelho", "Era para voltar em 27/12/2026"],
    ["2026-12-28", "amarelo", "Volta hoje"],
    ["2026-12-29", "amarelo", "Volta amanhã"],
    ["2026-12-30", "cinza", "Volta em 30/12/2026"],
    [null, "cinza", "Sem dia para voltar"],
  ])("prazo de %s: %s, %s", (volta_prevista, cor, palavra) => {
    expect(prazoDoEnvio(envio({ volta_prevista }), HOJE)).toEqual({ cor, palavra });
  });

  it("o que já acabou não tem prazo", () => {
    const acabou = envio({ aberto: false, volta_prevista: "2026-01-01" });
    expect(prazoDoEnvio(acabou, HOJE)).toEqual({ cor: "cinza", palavra: "Encerrado" });
    const cancelado = { ...acabou, cancelado_em: "2026-12-28T10:00:00-03:00" };
    expect(prazoDoEnvio(cancelado, HOJE)).toEqual({ cor: "cinza", palavra: "Cancelado" });
  });
});

describe("as linhas do papel", () => {
  const resumo = (itens) =>
    linhasDoEnvio(envio({ itens })).map(({ n, faixa, nome }) => [n, faixa, nome]);

  it("de um caminhão só, na ordem que vieram e sem o nome dele", () => {
    const itens = [item({ nome: "A" }), item({ nome: "B", caminhao: null }), item({ nome: "C" })];
    expect(resumo(itens)).toEqual([
      [1, null, "A"],
      [2, null, "B"],
      [3, null, "C"],
    ]);
  });

  it("de mais de um, juntas por caminhão, com o nome dele na primeira e as escritas à mão no fim", () => {
    const itens = [
      item({ nome: "A" }),
      item({ nome: "B", caminhao: null }),
      item({ nome: "C", caminhao: "AAA-1A11 · 15.180" }),
      item({ nome: "D" }),
      item({ nome: "E", caminhao: null }),
    ];
    expect(resumo(itens)).toEqual([
      [1, "Caminhão 1", "A"],
      [2, null, "D"],
      [3, "Caminhão AAA-1A11 · 15.180", "C"],
      [4, "Outras", "B"],
      [5, null, "E"],
    ]);
  });

  it("o porquê não repete o que o nome já diz", () => {
    const porque = (nome, motivo) =>
      linhasDoEnvio(envio({ itens: [item({ nome, motivo })] }))[0].porque;
    expect(porque("Serrote de poda", "Quebrou o cabo")).toBe("Quebrou o cabo");
    expect(porque("Freio demorando para soltar", "Freio demorando para soltar")).toBe("");
    expect(porque("Pneus de trás, estepe", "Estepe: careca")).toBe("careca");
    expect(porque("Serrote de poda", null)).toBe("");
  });
});

describe("a mensagem do WhatsApp", () => {
  const empresa = { nome_fantasia: "Empresa Exemplo", razao_social: "Empresa Exemplo Ltda" };

  it("laboratório: uma por linha, com o número do papel, a quantidade e a série, sem nome de pessoa", () => {
    const itens = [
      item({ quantidade: 3, serie: "0000512, 0000529" }),
      item({ nome: "Lençol isolante", quantidade: 1, serie: "Laudo 90417" }),
      item({ nome: "Catraca grande (1500)", quantidade: 1 }),
    ];
    expect(textoDoWhatsApp(envio({ itens }), empresa)).toBe(
      [
        "Ferramentas enviadas para o laboratório",
        "Empresa Exemplo, envio 3",
        "Saiu em 28/12/2026. Volta prevista: 10/01/2027.",
        "",
        "1. Aterramento com sela, 3 peças: 0000512, 0000529",
        "2. Lençol isolante, 1 peça: Laudo 90417",
        "3. Catraca grande (1500), 1 peça",
        "",
        "Total: 3 ferramentas, 5 peças.",
      ].join("\n")
    );
  });

  it("conserto: diz também o que a equipe disse", () => {
    const itens = [item({ nome: "Serrote de poda", serie: "77", motivo: "Quebrou o cabo" })];
    const texto = textoDoWhatsApp(
      envio({ tipo: "conserto", volta_prevista: null, itens }),
      empresa
    );
    expect(texto).toContain("Ferramentas enviadas para conserto\n");
    expect(texto).toContain("\n1. Serrote de poda, 1 peça: 77 (Quebrou o cabo)\n");
    expect(texto).toContain("Saiu em 28/12/2026.\n");
  });

  it("a observação vai no fim, como no papel", () => {
    const observacao = "Entregar no portão 2, até as 17h";
    const texto = textoDoWhatsApp(envio({ itens: [item({})], observacao }), empresa);
    expect(texto).toMatch(/\nTotal: .*\.\nObservação: Entregar no portão 2, até as 17h$/);
    expect(textoDoWhatsApp(envio({ itens: [item({})] }), empresa)).toMatch(/\nTotal: .*\.$/);
  });

  it("oficina: de qual caminhão, e o que é para fazer", () => {
    const itens = [
      item({ problema_id: "p1", nome: "Cintos de segurança", motivo: "Está faltando" }),
      item({ problema_id: "p2", nome: "Freio duro", motivo: "Freio duro" }),
    ];
    const texto = textoDoWhatsApp(
      envio({ tipo: "oficina", caminhao: "AAA-1A11 · 15.180", itens }),
      empresa
    );
    expect(texto).toContain("Manutenção do caminhão\n");
    expect(texto).toContain("\nCaminhão AAA-1A11 · 15.180\n");
    // sem número: no papel da oficina entram as linhas em branco, e a conta seria outra
    expect(texto).toContain("\n• Cintos de segurança: Está faltando\n• Freio duro\n");
    expect(texto).toContain("Total: 2 serviços.");
  });

  it("a linha leva o mesmo aviso do papel quando a conta do cadastro é outra", () => {
    // 4 peças e 6 números de série: sem o aviso, quem recebe não sabe que as outras 2 ficaram
    const serie = "0000512, 0000517, 0000529, 0000581, 0000590, 0000593";
    const itens = [
      item({ nome: "Lençol isolante", quantidade: 4, serie, aviso: "No cadastro são 6." }),
      item({ nome: "Cones", quantidade: 2, aviso: "No cadastro é 1." }),
      item({ nome: "Catraca", aviso: null }),
    ];
    const laboratorio = textoDoWhatsApp(envio({ itens }), empresa);
    expect(laboratorio).toContain(`\n1. Lençol isolante, 4 peças: ${serie}. No cadastro são 6.\n`);
    expect(laboratorio).toContain("\n2. Cones, 2 peças. No cadastro é 1.\n");
    expect(laboratorio).toContain("\n3. Catraca, 1 peça\n");
    const tesoura = item({ nome: "Tesoura", quantidade: 2, motivo: "Cabo frouxo" });
    const conserto = envio({
      tipo: "conserto",
      itens: [{ ...tesoura, aviso: "No cadastro são 6." }],
    });
    expect(textoDoWhatsApp(conserto, empresa)).toContain(
      "\n1. Tesoura, 2 peças (Cabo frouxo). No cadastro são 6.\n"
    );
  });

  it("de mais de um caminhão, diz de qual é cada parte", () => {
    const itens = [item({ nome: "A" }), item({ nome: "B", caminhao: "Caminhão 2" })];
    expect(textoDoWhatsApp(envio({ itens }), empresa)).toContain(
      "\nCaminhão 1:\n1. A, 1 peça\nCaminhão 2:\n2. B, 1 peça\n"
    );
  });

  it("lista comprida demais para o endereço do WhatsApp diz quantas ficaram só no papel", () => {
    const itens = Array.from({ length: 300 }, () => item({ serie: "0000512, 0000529" }));
    const texto = textoDoWhatsApp(envio({ itens }), empresa);
    const vao = texto.match(/^\d+\. /gm).length;
    expect(vao).toBeGreaterThan(60);
    expect(texto).toContain(`\nE mais ${300 - vao}, que estão na lista em papel.\n`);
    expect(texto).toContain("Total: 300 ferramentas, 300 peças.");
    // a observação também ocupa o endereço, e cada letra com acento vira seis
    const observacao = "ção ".repeat(125);
    for (const e of [envio({ itens }), envio({ itens, observacao })])
      expect(linkDoWhatsApp(e, empresa).length).toBeLessThan(8000);
  });

  it.each([
    ["(11) 98888-0000", "5511988880000"],
    ["+55 11 98888-0000", "5511988880000"],
    ["011 4000-1234", "551140001234"],
    [null, ""],
    ["98888-0000", ""],
    ["(11) 4000-1234 / (11) 4000-5678", ""],
  ])("telefone %s: abre em %s", (fornecedor_telefone, numero) => {
    const link = linkDoWhatsApp(envio({ fornecedor_telefone }), empresa);
    const [antes, texto] = link.split("?text=");
    expect(antes).toBe(`https://wa.me/${numero}`);
    expect(decodeURIComponent(texto)).toBe(textoDoWhatsApp(envio(), empresa));
  });
});

describe("a porta do banco", async () => {
  const dados = await import("./dados");
  beforeEach(() => {
    banco.rpc.mockReset().mockResolvedValue({ data: { id: "e1" }, error: null });
    banco.Fornecedor.mockReset();
    banco.Ferramenta.mockReset();
  });

  it.each([
    ["lerManutencoes", ["m1"], "cam_manutencoes", { p_empresa_id: "m1" }],
    [
      "enviarParaManutencao",
      ["m1", { id: "e1" }],
      "cam_manutencao_enviar",
      { p_empresa_id: "m1", p_dados: { id: "e1" } },
    ],
    [
      "voltouDaManutencao",
      ["e1", { itens: [] }],
      "cam_manutencao_voltou",
      { p_manutencao_id: "e1", p_dados: { itens: [] } },
    ],
    [
      "cancelarManutencao",
      ["e1", "Foi engano"],
      "cam_manutencao_cancelar",
      { p_manutencao_id: "e1", p_motivo: "Foi engano" },
    ],
    [
      "anexarNaManutencao",
      ["e1", "laudos/m1/laudo.pdf", "laudo.pdf"],
      "cam_manutencao_anexar",
      { p_manutencao_id: "e1", p_ref: "laudos/m1/laudo.pdf", p_nome: "laudo.pdf" },
    ],
  ])("%s chama a função certa", async (nome, args, rpc, enviado) => {
    await expect(dados[nome](...args)).resolves.toEqual({ id: "e1" });
    expect(banco.rpc).toHaveBeenCalledExactlyOnceWith(rpc, enviado);
  });

  it("os fornecedores ativos, pelo nome que se conhece e em ordem", async () => {
    banco.Fornecedor.mockResolvedValue([
      { id: "1", nome_razao: "Zeta Ensaios Ltda", nome_fantasia: null, ativo: true },
      { id: "2", nome_razao: "Alfa Ltda", nome_fantasia: "Óleos Exemplo", ativo: null },
      { id: "3", nome_razao: "Beta Ltda", nome_fantasia: "Desligado", ativo: false },
      { id: "4", nome_razao: "calibrações Exemplo", nome_fantasia: " ", ativo: true },
    ]);
    const lidos = await dados.lerFornecedores("m1");
    expect(lidos.map(({ id, nome }) => [id, nome])).toEqual([
      ["4", "calibrações Exemplo"],
      ["2", "Óleos Exemplo"],
      ["1", "Zeta Ensaios Ltda"],
    ]);
    // sem limite, o SDK busca todas as páginas
    expect(banco.Fornecedor).toHaveBeenCalledExactlyOnceWith({ empresa_id: "m1" });
  });

  it("do cadastro antigo, só as peças que estão em caminhão", async () => {
    const pecas = ["AAA-1A11", "Almoxarifado", null, "Baú do BBB2222"].map((localizacao) =>
      peca({ localizacao })
    );
    banco.Ferramenta.mockResolvedValue(pecas);
    await expect(dados.lerPecasDoCadastro("m1")).resolves.toEqual([pecas[0], pecas[3]]);
    expect(banco.Ferramenta).toHaveBeenCalledExactlyOnceWith({ empresa_id: "m1" });
  });

  it("sem internet, diz isso em vez do erro do navegador", async () => {
    const caiu = new TypeError("Failed to fetch");
    banco.rpc.mockResolvedValue({ data: null, error: caiu });
    banco.Fornecedor.mockRejectedValue(caiu);
    banco.Ferramenta.mockRejectedValue(new Error("permission denied"));
    const semInternet = "Sem internet. Confira e tente de novo.";
    await expect(dados.lerManutencoes("m1")).rejects.toThrow(semInternet);
    await expect(dados.lerFornecedores("m1")).rejects.toThrow(semInternet);
    await expect(dados.lerPecasDoCadastro("m1")).rejects.toThrow("permission denied");
  });
});

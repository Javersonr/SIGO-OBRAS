import { describe, expect, it } from "vitest";
import {
  andamento,
  avisosDoQueSeLeu,
  contaDoQueSeLeu,
  doCadastro,
  etiquetasLidas,
  faltaGravar,
  faltouVer,
  lugaresDe,
  naoTemLa,
  numeroEData,
  outraDataNoCadastro,
  papelDaVistoria,
  papelDosVencimentos,
  pecasComLaudo,
  lidaPorOutra,
  proximaQueFalta,
  resumoDaVistoria,
  situacaoDe,
  unidadesDe,
  vencimento,
} from "./laudos";

const HOJE = "2026-12-28";
const CAMINHOES = [
  { id: "c1", apelido: "Caminhão 1", placa: "AAA1A11" },
  { id: "c2", apelido: "Caminhão 2", placa: "BBB-2B22" },
];
/** Uma linha da tabela `ferramenta`, como o cadastro do Ferramental grava. */
const peca = (id, descricao, resto) => ({
  id,
  descricao,
  ativo: true,
  deleted_at: null,
  laudo_obrigatorio: false,
  numero_laudo: null,
  data_vencimento_laudo: null,
  localizacao: "Almoxarifado",
  funcionario_id: null,
  funcionario_nome: null,
  ...resto,
});
const ler = (...pecas) => pecasComLaudo(pecas, CAMINHOES, HOJE);

describe("o vencimento", () => {
  it.each([
    ["2026-12-27", "vencido", "vermelho", "Venceu em 27/12/2026"],
    ["2026-12-28", "perto", "amarelo", "Vence hoje"], // vence hoje ainda não venceu
    ["2027-01-27", "perto", "amarelo", "Vence em 27/01/2027"], // 30 dias
    ["2027-01-28", "em_dia", "verde", "Vence em 28/01/2027"],
    [null, "sem_data", "cinza", "Sem data"],
    ["", "sem_data", "cinza", "Sem data"],
  ])("%s: %s", (data, situacao, cor, texto) => {
    expect(situacaoDe(data, HOJE)).toBe(situacao);
    expect(vencimento(data, HOJE)).toEqual({ cor, texto });
  });
});

describe("as peças do cadastro", () => {
  it("entra a ativa que tem laudo, número ou vencimento; a apagada e a sem nada disso, não", () => {
    const nomes = ler(
      peca("1", "Marcada", { laudo_obrigatorio: true }),
      peca("2", "Só o número", { numero_laudo: "90180" }),
      peca("3", "Só a data", { data_vencimento_laudo: "2027-06-30" }),
      peca("4", "Sem laudo"),
      peca("5", "Número em branco", { numero_laudo: "  " }),
      peca("6", "Apagada", { numero_laudo: "1", deleted_at: "2026-12-01T10:00:00Z" }),
      peca("7", "Desativada", { numero_laudo: "1", ativo: false })
    ).map((p) => p.nome);
    expect(nomes.sort()).toEqual(["Marcada", "Só a data", "Só o número"]);
  });

  it("a peça baixada para a sucata não cobra laudo; a que está sem a marca de ativa entra", () => {
    const vencida = { numero_laudo: "1", data_vencimento_laudo: "2026-12-01" };
    const nomes = ler(
      peca("1", "Na sucata", { ...vencida, status: "Sucata" }),
      peca("2", "Sem a marca", { ...vencida, ativo: null }),
      peca("3", "Em uso", { ...vencida, status: "Em Uso" }),
      peca("4", "Parada", { ...vencida, status: "Inativo" }) // essa o dono decide: por enquanto entra
    ).map((p) => p.nome);
    expect(nomes.sort()).toEqual(["Em uso", "Parada", "Sem a marca"]);
  });

  it("vem na ordem do vencimento, e a sem data no fim", () => {
    const lista = ler(
      peca("1", "Vara B", { laudo_obrigatorio: true }),
      peca("2", "Luva", { data_vencimento_laudo: "2027-06-30" }),
      peca("3", "Vara A", { laudo_obrigatorio: true }),
      peca("4", "Cinto", { data_vencimento_laudo: "2026-12-01", numero_laudo: " 90180 " })
    );
    expect(lista.map((p) => [p.nome, p.situacao])).toEqual([
      ["Cinto", "vencido"],
      ["Luva", "em_dia"],
      ["Vara A", "sem_data"],
      ["Vara B", "sem_data"],
    ]);
    expect(lista[0]).toEqual({
      id: "4",
      nome: "Cinto",
      serie: null,
      tem: 1,
      numero: "90180",
      vence_em: "2026-12-01",
      situacao: "vencido",
      lugar: "estoque",
      onde: "Estoque",
    });
  });

  it("leva o número de série, quantas o cadastro tem e com quem está", () => {
    const vence = { data_vencimento_laudo: "2027-06-30" };
    const [a, b, c] = ler(
      peca("1", "A", { ...vence, numero_serie: " S-1 ", quantidade_estoque: 3 }),
      // zero no cadastro, mas a peça está ali: é uma
      peca("2", "B", { ...vence, numero_serie: " ", quantidade_estoque: 0 }),
      peca("3", "C", { ...vence, funcionario_id: "f1", funcionario_nome: "João Um" })
    );
    expect([a.serie, a.tem, a.com]).toEqual(["S-1", 3, undefined]);
    expect([b.serie, b.tem]).toEqual([null, 1]);
    expect([c.onde, c.com]).toEqual(["Com João Um", "João Um"]);
  });

  it.each([
    [{ localizacao: "Caminhão AAA-1A11" }, "c1", "Caminhão 1"], // com hífen ou sem, é a mesma placa
    [{ localizacao: "bbb 2b22", funcionario_id: "f1" }, "c2", "Caminhão 2"], // a placa vale mais que a pessoa
    [{ localizacao: "CCC3C33" }, "CCC3C33", "CCC3C33"], // caminhão fora do checklist
    [
      { localizacao: "João Um", funcionario_id: "f1", funcionario_nome: "João Um" },
      "funcionarios",
      "Com João Um",
    ],
    [{ localizacao: null, funcionario_id: "f1" }, "funcionarios", "Com funcionário"],
    [{ localizacao: null }, "estoque", "Estoque"],
  ])("onde está: %j", (onde, lugar, nome) => {
    const [p] = ler(peca("1", "Luva", { laudo_obrigatorio: true, ...onde }));
    expect(p).toMatchObject({ lugar, onde: nome });
  });

  it("os lugares do filtro: os caminhões do checklist, o que só está nas peças, estoque e pessoas", () => {
    const lista = ler(
      peca("1", "Luva", { numero_laudo: "1", localizacao: "CCC3C33" }),
      peca("2", "Luva", { numero_laudo: "2", localizacao: "AAA1A11" }),
      peca("3", "Luva", { numero_laudo: "3", funcionario_id: "f1" })
    );
    expect(lugaresDe(lista, CAMINHOES)).toEqual([
      ["todos", "Todos"],
      ["c1", "Caminhão 1"],
      ["c2", "Caminhão 2"],
      ["CCC3C33", "CCC3C33"],
      ["estoque", "Estoque"],
      ["funcionarios", "Com funcionários"],
    ]);
  });
});

const foto = (ponto, n, resto) => ({
  id: `${ponto}/${n}`,
  ponto,
  n,
  motivo: null,
  ref: `inspecoes/e1/${ponto}-${n}.jpg`,
  mime: "image/jpeg",
  ...resto,
});
const unidade = (n, resto) => ({
  n,
  resposta: "boa",
  texto: null,
  tem_etiqueta: true,
  lida: false,
  numero: null,
  vence_em: null,
  lida_por: null,
  lida_em: null,
  ...resto,
});
const item = (chave, nome, unidades, arquivos, resto) => ({
  laudo_id: `l-${chave}`,
  chave,
  nome,
  nome_lista: null,
  foto_ref: null,
  quantas: unidades.length,
  em: "2026-12-28T10:06:00+00:00",
  unidades,
  arquivos,
  ...resto,
});
const NAO_TEM = { motivo: "Não tem etiqueta", ref: null, mime: null };
const vistoria = (resto) => ({
  id: "v1",
  lugar: "c1",
  nome: "Caminhão 1",
  placa: "AAA1A11",
  por: "João Motorista",
  celular_de: null,
  inicio: "2026-12-28T09:40:00+00:00",
  fim: "2026-12-28T10:06:00+00:00",
  terminou: true,
  pecas: 5,
  ruins: 1,
  sem_etiqueta: 1,
  lidas: 1,
  posso_editar: true,
  itens: [
    item(
      "t1",
      "Vara de manobra",
      [
        unidade(1, { lida: true, numero: "90180", vence_em: "2026-12-20" }),
        unidade(2, { resposta: "ruim", texto: "Quebrou" }),
        unidade(3, { tem_etiqueta: false }),
      ],
      [
        foto("t1", 1),
        foto("t1", 2),
        foto("t1", 3),
        foto("laudo:t1", 1),
        foto("laudo:t1", 2),
        foto("laudo:t1", 3, NAO_TEM),
        foto("audio:t1", 2, { mime: "audio/mp4" }),
      ]
    ),
    item("t2", "Detector de tensão", [], [], { quantas: 0 }),
    // disse que eram duas e parou na primeira; a foto da etiqueta ainda está no celular
    item("t3", "Luva isolante", [unidade(1)], [foto("t3", 1), foto("laudo:t3", 1, { ref: null })], {
      quantas: 2,
    }),
    item("tacografo", "Tacógrafo", [unidade(1)], [foto("laudo:tacografo", 1)]),
  ],
  ...resto,
});

describe("a vistoria", () => {
  it("em uma frase: zero não aparece", () => {
    // a etiqueta pode existir e só a foto não ter vindo (celular cheio, parou antes): a conta diz o que falta
    expect(resumoDaVistoria({ pecas: 30, ruins: 2, sem_etiqueta: 4 })).toBe(
      "30 peças, 2 ruins, 4 sem foto da etiqueta"
    );
    expect(resumoDaVistoria({ pecas: 1, ruins: 1, sem_etiqueta: 0 })).toBe("1 peça, 1 ruim");
    expect(resumoDaVistoria({ pecas: 0, ruins: 0, sem_etiqueta: 0 })).toBe("0 peças");
    // a vistoria em que nada foi achado não parece vazia
    expect(resumoDaVistoria({ pecas: 0, ruins: 0, sem_etiqueta: 0, nao_tem: 6 })).toBe(
      "0 peças, 6 não tem lá"
    );
    expect(resumoDaVistoria({ pecas: 3, ruins: 0, sem_etiqueta: 0, nao_tem: 1 })).toBe(
      "3 peças, 1 não tem lá"
    );
  });

  it("a conta do que se leu: vencidas, vencem em 30 dias e sem data; zero não aparece", () => {
    const lidas = [
      unidade(1, { lida: true, numero: "1", vence_em: "2026-12-27" }), // venceu ontem
      unidade(2, { lida: true, numero: "2", vence_em: "2026-12-28" }), // vence hoje ainda não venceu
      unidade(3, { lida: true, numero: "3", vence_em: "2027-01-27" }), // 30 dias
      unidade(4, { lida: true, numero: "4", vence_em: "2027-01-28" }), // em dia
      unidade(5, { lida: true, numero: "5" }), // só o número
      unidade(6, { lida: true }), // não dá para ler: não é "sem data"
      unidade(7), // ninguém leu
      unidade(8, { lida: true, tem_etiqueta: false, vence_em: "2026-01-01" }), // sem foto, com a data escrita
    ];
    const conta = contaDoQueSeLeu(lidas, HOJE);
    expect(conta).toEqual({ vencidas: 2, perto: 2, sem_data: 1 });
    expect(avisosDoQueSeLeu(conta)).toEqual([
      { cor: "vermelho", texto: "2 vencidas" },
      { cor: "amarelo", texto: "2 vencem em 30 dias" },
      { cor: "cinza", texto: "1 sem data" },
    ]);
    expect(avisosDoQueSeLeu({ vencidas: 1, perto: 1, sem_data: 0 }).map((a) => a.texto)).toEqual([
      "1 vencida",
      "1 vence em 30 dias",
    ]);
    // o banco de antes da 0208 não manda a conta, e a vistoria sem nada lido não tem o que dizer
    expect(avisosDoQueSeLeu({})).toEqual([]);
    expect(avisosDoQueSeLeu(contaDoQueSeLeu([unidade(1)], HOJE))).toEqual([]);
  });

  it("parou no meio: diz quantas a pessoa disse que tinha e não viu", () => {
    expect(faltouVer(vistoria())).toEqual(["1 Luva isolante"]);
    const itens = [
      item("t1", "Vara de manobra", [], [], { quantas: 3 }), // disse três e não viu nenhuma
      item("t2", "Detector de tensão", [], [], { quantas: 0 }), // não tem lá: é outra coisa
      item("t3", "Luva isolante", [unidade(1)], []),
    ];
    expect(faltouVer({ itens })).toEqual(["3 Vara de manobra"]);
  });

  it("o que se escreveu e ainda não se gravou", () => {
    const lida = unidade(1, { lida: true, numero: "90180", vence_em: "2026-12-20" });
    expect(faltaGravar(lida, undefined)).toBe(false); // nada escrito
    expect(faltaGravar(lida, { numero: "90180", vence_em: "2026-12-20" })).toBe(false); // igual ao gravado
    expect(faltaGravar(lida, { numero: " 90180 ", vence_em: "2026-12-20" })).toBe(false);
    expect(faltaGravar(lida, { numero: "90181", vence_em: "2026-12-20" })).toBe(true);
    expect(faltaGravar(lida, { numero: "90180", vence_em: "" })).toBe(true);
    expect(faltaGravar(unidade(2), { numero: "", vence_em: "" })).toBe(false); // escreveu e apagou
    expect(faltaGravar(unidade(2), { numero: "1", vence_em: "" })).toBe(true);
  });

  it("as lidas são contra as que têm foto da etiqueta, e não passam do total", () => {
    const ler = (lidas, sem_etiqueta) => etiquetasLidas({ pecas: 30, sem_etiqueta, lidas });
    expect(ler(12, 4)).toBe("Etiquetas lidas: 12 de 26");
    expect(ler(28, 4)).toBe("Etiquetas lidas: 26 de 26");
    expect(ler(0, 30)).toBe("");
  });

  it("vira uma lista de unidades na ordem dos itens, cada uma com as fotos e o áudio dela", () => {
    const todas = unidadesDe(vistoria());
    expect(todas.map((u) => [u.id, u.nome, u.qual, u.tacografo])).toEqual([
      ["l-t1/1", "Vara de manobra", "1 de 3", false],
      ["l-t1/2", "Vara de manobra", "2 de 3", false],
      ["l-t1/3", "Vara de manobra", "3 de 3", false],
      ["l-t3/1", "Luva isolante", "1 de 2", false],
      ["l-tacografo/1", "Tacógrafo", "", true],
    ]);
    const [, ruim, semEtiqueta, , tacografo] = todas;
    expect([ruim.foto.id, ruim.etiqueta.id, ruim.audios.map((a) => a.id)]).toEqual([
      "t1/2",
      "laudo:t1/2",
      ["audio:t1/2"],
    ]);
    expect(semEtiqueta.etiqueta.motivo).toBe("Não tem etiqueta");
    expect([tacografo.foto, tacografo.etiqueta.id]).toEqual([undefined, "laudo:tacografo/1"]);
    expect(naoTemLa(vistoria())).toEqual(["Detector de tensão"]);
  });

  it("a próxima que falta: passa por cima da lida, da sem etiqueta e da que não chegou, e dá a volta", () => {
    const todas = unidadesDe(vistoria());
    expect(proximaQueFalta(todas)).toBe(1);
    expect(proximaQueFalta(todas, 1)).toBe(4);
    expect(proximaQueFalta(todas, 4)).toBe(1);
    const lidas = todas.map((u) => ({ ...u, lida: true }));
    expect(proximaQueFalta(lidas, 2)).toBe(-1);
  });

  it("o andamento diz quando acabou, e quando só falta a foto chegar", () => {
    const todas = unidadesDe(vistoria());
    expect(andamento(todas)).toEqual({ texto: "Etiquetas lidas: 1 de 4" });
    const menosALuva = todas.map((u) => ({ ...u, lida: u.nome !== "Luva isolante" }));
    expect(andamento(menosALuva)).toEqual({
      texto: "Etiquetas lidas: 3 de 4",
      fim: { tom: "aviso", texto: "1 foto ainda não chegou do celular." },
    });
    expect(andamento(todas.map((u) => ({ ...u, lida: true })))).toEqual({
      texto: "Etiquetas lidas: 4 de 4",
      fim: { tom: "certo", texto: "Todas as etiquetas foram lidas." },
    });
    expect(andamento(todas.filter((u) => !u.tem_etiqueta))).toEqual({ texto: "" });
  });
});

it("a frase de quem não conseguiu gravar, porque outra pessoa leu a mesma peça: quem leu, e o quê", () => {
  const dela = { lida_por: "Ada", tem_etiqueta: true, numero: "90181", vence_em: "2027-01-11" };
  expect(lidaPorOutra(dela)).toBe(
    "Enquanto esta tela estava aberta, Ada leu esta peça: 90181 · 11/01/2027. Nada foi gravado. Se for para trocar, grave de novo."
  );
  expect(lidaPorOutra({ ...dela, numero: null })).toContain(
    "Ada leu esta peça: Sem número · 11/01/2027."
  );
  const vazia = { ...dela, numero: null, vence_em: null };
  expect(lidaPorOutra(vazia)).toContain("Ada anotou que esta não dá para ler.");
  // sem a foto da etiqueta não há o que ler: ela só apagou
  expect(lidaPorOutra({ ...vazia, tem_etiqueta: false })).toContain(
    "Ada apagou o que estava anotado nesta peça."
  );
});

describe("as peças do cadastro da mesma ferramenta", () => {
  const vara = "Bastão de manobra com 6 elementos";
  const pecas = ler(
    peca("1", vara, { numero_laudo: "100", data_vencimento_laudo: "2026-12-01" }),
    peca("2", vara, { numero_laudo: "200", localizacao: "AAA1A11" }),
    peca("3", vara, {
      numero_laudo: "300",
      data_vencimento_laudo: "2027-03-01",
      localizacao: "AAA1A11",
    }),
    peca("4", vara, { numero_laudo: "300", data_vencimento_laudo: "2027-03-01" }), // a mesma etiqueta
    peca("5", vara, { laudo_obrigatorio: true }), // sem número e sem data não há o que preencher
    peca("6", "Içador de poste DT/CC", { numero_laudo: "400" }),
    peca("7", "Luva isolante", { numero_laudo: "500" })
  );
  const numeros = (u, lugar) => doCadastro(pecas, u, lugar).map((p) => p.numero);

  it("casa pelo nome curto, com as do lugar primeiro e sem repetir número e data", () => {
    const u = { nome: "Vara de manobra", nome_lista: null };
    expect(numeros(u, "c1")).toEqual(["300", "200", "100"]);
    expect(numeros(u, "estoque")).toEqual(["100", "300", "200"]);
  });

  it("ou pelo nome que veio da lista", () => {
    const u = { nome: "Içador", nome_lista: "IÇADOR DE POSTE DT/CC" };
    expect(numeros(u, "c1")).toEqual(["400"]);
    expect(numeros({ nome: "Tacógrafo", nome_lista: null }, "c1")).toEqual([]);
  });

  it("o número lido que está no cadastro com outra data: diz qual é a do cadastro", () => {
    const iguais = doCadastro(pecas, { nome: "Vara de manobra", nome_lista: null }, "c1");
    const aviso = (numero, vence_em) => outraDataNoCadastro(iguais, { numero, vence_em }, HOJE);
    expect(aviso("100", "2026-11-19")).toBe("No cadastro esta peça venceu em 01/12/2026.");
    expect(aviso(" 300 ", "2027-06-01")).toBe("No cadastro esta peça vence em 01/03/2027.");
    // a mesma data; número que não está no cadastro; peça do cadastro sem data; leitura ainda sem data ou sem número
    expect(aviso("300", "2027-03-01")).toBe("");
    expect(aviso("999", "2027-03-01")).toBe("");
    expect(aviso("200", "2027-03-01")).toBe("");
    expect(aviso("100", "")).toBe("");
    expect(aviso("", "2027-03-01")).toBe("");
    expect(aviso(null, null)).toBe("");
  });

  it("o botão diz o número e a data, ou o que falta", () => {
    expect(numeroEData({ numero: "90180", vence_em: "2026-12-30" })).toBe("90180 · 30/12/2026");
    expect(numeroEData({ numero: "90180", vence_em: null })).toBe("90180 · sem data");
    expect(numeroEData({ numero: null, vence_em: "2026-12-30" })).toBe("Sem número · 30/12/2026");
  });
});

describe("as listas para baixar", () => {
  it("a dos vencimentos diz o lugar, o filtro e quantas peças, e no fim o total", () => {
    const pecas = ler(
      peca("1", "Luva", { numero_laudo: "1", data_vencimento_laudo: "2026-12-01" }),
      peca("2", "Vara", { laudo_obrigatorio: true, localizacao: "AAA1A11" })
    );
    const papel = papelDosVencimentos(pecas, { lugar: "Todos" }, HOJE);
    expect(papel).toEqual({
      titulo: "Vencimentos dos laudos",
      detalhes: ["Lugar: Todos", "2 peças"],
      cabecalho: ["Ferramenta", "Nº do laudo", "Vence em", "Onde está"],
      linhas: [
        { situacao: "vencido", colunas: ["Luva", "1", ["01/12/2026", "VENCIDO"], "Estoque"] },
        { situacao: "sem_data", colunas: ["Vara", "-", "-", "Caminhão 1"] },
      ],
      embaixo: "Total: 2 peças. 1 vencida, 1 sem data.",
      arquivo: "vencimentos-dos-laudos-todos-2026-12-28.pdf",
    });
    const filtros = { lugar: "Estoque", situacao: "Vencidos" };
    const doEstoque = papelDosVencimentos(pecas.slice(0, 1), filtros, HOJE);
    expect(doEstoque.detalhes).toEqual(["Lugar: Estoque", "Vencidos: 1 peça"]);
    expect(doEstoque.embaixo).toBe("Total: 1 peça. 1 vencida.");
  });

  it("a que está no laboratório sai sem VENCIDO, com o envio embaixo do lugar, e tem a conta dela", () => {
    const [vencida, foi, semData] = ler(
      peca("1", "Luva", { numero_laudo: "1", data_vencimento_laudo: "2026-12-01" }),
      peca("2", "Vara", { numero_laudo: "2", data_vencimento_laudo: "2026-12-02" }),
      peca("3", "Cinto", { laudo_obrigatorio: true })
    );
    const noLaboratorio = { situacao: "laboratorio", aviso: "No laboratório, envio 4" };
    const pecas = [
      { ...vencida, aviso: "Envio 3: Reprovada" },
      { ...foi, ...noLaboratorio },
      { ...semData, ...noLaboratorio },
    ];
    const papel = papelDosVencimentos(pecas, { lugar: "Todos" }, HOJE);
    expect(papel.linhas).toEqual([
      {
        situacao: "vencido",
        colunas: ["Luva", "1", ["01/12/2026", "VENCIDO"], ["Estoque", "Envio 3: Reprovada"]],
      },
      {
        situacao: "laboratorio",
        colunas: ["Vara", "2", "02/12/2026", ["Estoque", "No laboratório, envio 4"]],
      },
      {
        situacao: "laboratorio",
        colunas: ["Cinto", "-", "-", ["Estoque", "No laboratório, envio 4"]],
      },
    ]);
    expect(papel.embaixo).toBe("Total: 3 peças. 1 vencida, 2 no laboratório.");
  });

  it("cada lista de vencimentos sai com o lugar e o filtro no nome do arquivo", () => {
    const nome = (lugar, situacao) => papelDosVencimentos([], { lugar, situacao }, HOJE).arquivo;
    expect(nome("Caminhão 1", "Vencidos")).toBe(
      "vencimentos-dos-laudos-caminhao-1-vencidos-2026-12-28.pdf"
    );
    expect(nome("Caminhão 2", "Vencem em 30 dias")).toBe(
      "vencimentos-dos-laudos-caminhao-2-vencem-em-30-dias-2026-12-28.pdf"
    );
    expect(nome("Com funcionários")).toBe("vencimentos-dos-laudos-com-funcionarios-2026-12-28.pdf");
    // apelido torto não vira caminho nem nome vazio
    expect(nome("../ C:\\ ")).toBe("vencimentos-dos-laudos-c-2026-12-28.pdf");
    expect(nome("///")).toBe("vencimentos-dos-laudos-2026-12-28.pdf");
  });

  it("no papel, vencido e perto de vencer vão escritos, e não só pintados", () => {
    const linhas = (...datas) =>
      papelDosVencimentos(
        ler(...datas.map((data, i) => peca(`${i}`, "Luva", { data_vencimento_laudo: data }))),
        { lugar: "Todos" },
        HOJE
      ).linhas.map((l) => [l.situacao, l.colunas[2]]);
    expect(linhas("2026-12-27", "2026-12-28", "2026-12-29", "2027-01-27", "2027-01-28")).toEqual([
      ["vencido", ["27/12/2026", "VENCIDO"]],
      ["perto", ["28/12/2026", "vence hoje"]],
      ["perto", ["29/12/2026", "em 1 dia"]],
      ["perto", ["27/01/2027", "em 30 dias"]],
      ["em_dia", "28/01/2027"],
    ]);
  });

  it("a da vistoria tem uma linha por unidade, diz por que falta o número e o que não tem lá", () => {
    const papel = papelDaVistoria(vistoria(), HOJE);
    expect(papel.detalhes).toEqual([
      "Caminhão 1 · AAA1A11",
      "Feita por João Motorista, 28/12/2026 07:06",
      "5 peças, 1 ruim, 1 sem foto da etiqueta",
      "Do que se leu: 1 vencida",
    ]);
    expect(papel.linhas).toEqual([
      {
        situacao: "vencido",
        colunas: ["Vara de manobra (1 de 3)", "90180", ["20/12/2026", "VENCIDO"], "Boa"],
      },
      {
        situacao: "sem_data",
        colunas: ["Vara de manobra (2 de 3)", "Falta ler", "-", "Ruim: Quebrou"],
      },
      { situacao: "sem_data", colunas: ["Vara de manobra (3 de 3)", "Sem etiqueta", "-", "Boa"] },
      { situacao: "sem_data", colunas: ["Luva isolante (1 de 2)", "Falta ler", "-", "Boa"] },
      { situacao: "sem_data", colunas: ["Tacógrafo", "Falta ler", "-", "Bom"] },
    ]);
    expect(papel.embaixo).toBe("Não tem lá: Detector de tensão. Faltou ver: 1 Luva isolante.");
    expect(papel.arquivo).toBe("vistoria-dos-laudos-caminhao-1-2026-12-28.pdf");
  });

  it("a etiqueta que existe e só a foto não veio não sai como sem etiqueta", () => {
    const semFoto = (motivo) => foto("laudo:t1", 1, { ref: null, mime: null, motivo });
    const numero = (motivo, chave = "t1") => {
      const arquivos = motivo
        ? [semFoto(motivo)].map((a) => ({ ...a, ponto: `laudo:${chave}` }))
        : [];
      const itens = [item(chave, "Vara", [unidade(1, { tem_etiqueta: false })], arquivos)];
      return papelDaVistoria(vistoria({ itens }), HOJE).linhas[0].colunas[1];
    };
    expect(numero("Sem espaço no celular")).toBe("Sem foto: Sem espaço no celular");
    expect(numero("Parou antes")).toBe("Sem foto: Parou antes");
    expect(numero("Não tem etiqueta")).toBe("Sem etiqueta");
    expect(numero(null)).toBe("Sem etiqueta");
    expect(numero("Não tem certificado", "tacografo")).toBe("Sem certificado");
    expect(numero("Sem espaço no celular", "tacografo")).toBe("Sem foto: Sem espaço no celular");
  });

  it("o estoque não tem placa; a que não terminou, a ilegível e a explicada por áudio dizem isso", () => {
    const arquivos = [foto("audio:t1", 1, { mime: "audio/mp4" }), foto("laudo:t1", 1)];
    const itens = [
      item("t1", "Vara", [unidade(1, { resposta: "ruim", lida: true })], arquivos),
      item("tacografo", "Tacógrafo", [unidade(1, { tem_etiqueta: false })], []),
      item("t2", "Luva", [unidade(1, { lida: true, vence_em: "2027-12-30" })], []),
    ];
    const v = vistoria({ lugar: "estoque", nome: "Estoque", placa: null, terminou: false, itens });
    const papel = papelDaVistoria(v, HOJE);
    expect(papel.detalhes[0]).toBe("Estoque");
    expect(papel.detalhes[2]).toMatch(/\. Não terminou$/);
    expect(papel.linhas.map((l) => l.colunas)).toEqual([
      ["Vara", "Não dá para ler", "-", "Ruim: explicou por áudio"],
      ["Tacógrafo", "Sem certificado", "-", "Bom"],
      ["Luva", "-", "30/12/2027", "Boa"],
    ]);
    expect(papel.embaixo).toBe(false);
  });
});

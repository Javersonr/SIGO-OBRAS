import { describe, expect, it } from "vitest";
import {
  comoEstaOProblema,
  comoResolver,
  comoSeEscreve,
  conferirArquivo,
  conferirDocumento,
  conferirEquipamento,
  conferirMarca,
  documentoParaLancar,
  equipamentoParaSalvar,
  lerNumero,
  linhasDoDocumento,
  maisNovoQue,
  nomeDoDocumento,
  marcasQueFaltam,
  oQueSegura,
  quemFezOGuia,
  resumoDoDocumento,
  ruinsDoGuia,
  seloDoControle,
  seloDoGuia,
  separarControles,
  tempoDoGuia,
  tiposDeArquivo,
  umAnoDepois,
  vaiParar,
  validadeDe,
} from "./guias";

const HOJE = "2026-12-23"; // quarta
const pdf = { name: "laudo.pdf", type: "application/pdf", size: 900_000 };
const foto = { name: "etiqueta.jpg", type: "image/jpeg", size: 900_000 };
const NOVE = ["10.24", "10.27", "10.28", "10.56", "10.57", "10.58", "10.61", "10.64", "10.65"];

/** Um laudo em dia, com a entrega e a cópia marcadas: não pede nada. */
const controle = (extra) => ({
  chave: "laudo_munck",
  nome: "Laudo do munck",
  area: "munck",
  situacao: "em_dia",
  para: true,
  vence: "2027-06-10",
  texto: "Laudo de 10/06/2026, vale até 10/06/2027",
  documento_id: "d1",
  entrega: { dia: "2026-06-12", quem: "Ana da concessionária" },
  copia: { dia: "2026-06-12" },
  ...extra,
});
const laudo = (extra) => ({
  dia: "2026-12-10",
  responsavel: "Enzo Engenheiro",
  registro: "CREA 12345",
  aprovado: true,
  testes: NOVE,
  ...extra,
});
const documento = (extra) => ({
  id: "d1",
  tipo: "laudo_munck",
  nome: "Laudo do munck",
  dia: "2026-06-10",
  validade: "2027-06-10",
  km: null,
  proximo_km: null,
  horimetro: null,
  proximo_horimetro: null,
  responsavel: "Enzo Engenheiro",
  registro: "CREA 12345",
  aprovado: true,
  testes: NOVE,
  arquivo_ref: "laudos/e1/laudo.pdf",
  observacao: null,
  por: "Téo Técnico",
  em: "2026-12-23T09:05:00-03:00",
  entrega: null,
  copia: null,
  anulado: null,
  ...extra,
});

describe("o semáforo dos laudos e das datas", () => {
  const selo = (extra) => Object.values(seloDoControle(controle(extra), HOJE)).join(": ");

  it("verde em dia, amarelo até 30 dias, vermelho vencido ou faltando, sempre com a palavra", () => {
    expect(selo()).toBe("verde: Em dia");
    expect(selo({ situacao: "vence", vence: "2027-01-22" })).toBe("amarelo: Vence em 30 dias");
    expect(selo({ situacao: "vence", vence: "2026-12-24" })).toBe("amarelo: Vence amanhã");
    expect(selo({ situacao: "vence", vence: HOJE })).toBe("amarelo: Vence hoje");
    expect(selo({ situacao: "vencido" })).toBe("vermelho: Venceu");
    expect(selo({ situacao: "falta" })).toBe("vermelho: Falta");
    expect(selo({ situacao: "reprovado" })).toBe("vermelho: Reprovado");
    expect(selo({ situacao: "incompleto" })).toBe("vermelho: Faltam testes");
  });

  it("perto de vencer pela KM ou pelas horas não inventa um dia", () => {
    const revisao = { chave: "revisao_veiculo", situacao: "vence" };
    expect(selo({ ...revisao, vence: null })).toBe("amarelo: Perto de vencer");
    expect(selo({ ...revisao, vence: "2027-08-01" })).toBe("amarelo: Perto de vencer");
  });

  it("a idade e a cabine têm as palavras delas", () => {
    const idade = { chave: "idade_munck", vence: "2026-12-31" };
    expect(selo({ ...idade, situacao: "vence" })).toBe("amarelo: Último ano");
    expect(selo({ ...idade, situacao: "vencido" })).toBe("vermelho: Passou da idade");
    expect(selo({ ...idade, situacao: "falta" })).toBe("vermelho: Falta o ano");
    expect(selo({ ...idade, situacao: "em_dia" })).toBe("verde: Em dia");
    expect(selo({ chave: "cabine_documento", situacao: "fora" })).toBe(
      "vermelho: Não está no documento"
    );
  });

  it("o que pede atenção vem na frente, o vermelho primeiro; o resto fica à parte", () => {
    const { atencao, emDia } = separarControles(
      [
        controle({ chave: "licenciamento" }),
        controle({ chave: "revisao_munck", situacao: "vence" }),
        controle({ chave: "laudo_cesto", copia: null }),
        controle({ chave: "laudo_munck", situacao: "vencido" }),
      ],
      HOJE
    );
    expect(atencao.map((c) => c.chave)).toEqual(["laudo_munck", "revisao_munck", "laudo_cesto"]);
    expect(emDia.map((c) => c.chave)).toEqual(["licenciamento"]);
  });

  it("só o laudo que vale pede a entrega e a cópia", () => {
    const semMarca = { entrega: null, copia: null };
    expect(marcasQueFaltam(controle())).toEqual([]);
    expect(marcasQueFaltam(controle(semMarca))).toEqual(["entrega", "copia"]);
    expect(marcasQueFaltam(controle({ copia: null, situacao: "vence" }))).toEqual(["copia"]);
    expect(marcasQueFaltam(controle({ ...semMarca, situacao: "vencido" }))).toEqual([]);
    expect(marcasQueFaltam(controle({ ...semMarca, chave: "oleo_filtros" }))).toEqual([]);
  });

  it("diz o que o controle ruim segura, e só quando segura", () => {
    const ruim = { situacao: "falta" };
    expect(oQueSegura(controle(ruim))).toBe("Sem isso, o munck não pode ser usado.");
    expect(oQueSegura(controle({ ...ruim, area: "escada" }))).toBe(
      "Sem isso, a escada não pode ser usada."
    );
    expect(oQueSegura(controle({ ...ruim, para: false }))).toBeNull();
    expect(oQueSegura(controle({ situacao: "vence" }))).toBeNull();
  });

  it("cada controle sabe onde se resolve", () => {
    const onde = (chave, situacao) => comoResolver({ chave, situacao });
    expect(onde("laudo_escada", "falta")).toBe("documento");
    expect(onde("licenciamento", "vencido")).toBe("documento");
    expect(onde("cabine_documento", "fora")).toBe("equipamento");
    expect(onde("idade_munck", "falta")).toBe("equipamento");
    expect(onde("idade_munck", "vencido")).toBe("troca");
    expect(onde("idade_munck", "vence")).toBeUndefined();
  });
});

describe("o guia do mês", () => {
  const guias = { ligado: true, ligado_em: "2026-11-10", hoje: HOJE };
  const c = { guia: null, sem_uso: false, ficha: { sem_uso_desde: null } };
  const selo = (extra, mes = "2026-12-01", de = guias) =>
    Object.values(seloDoGuia({ ...c, ...extra }, de, mes)).join(": ");

  it("Feito, Não terminado ou Falta", () => {
    expect(selo({ guia: { terminado: true } })).toBe("verde: Feito");
    expect(selo({ guia: { terminado: false } })).toBe("amarelo: Não terminado");
    expect(selo()).toBe("amarelo: Falta");
    expect(selo({}, "2026-11-01")).toBe("vermelho: Falta");
  });

  it("não cobra antes do mês em que ligou, com os guias desligados, nem o caminhão sem uso", () => {
    expect(selo({}, "2026-10-01")).toBe("cinza: Sem registro");
    expect(selo({}, "2026-12-01", { ligado: false, ligado_em: null, hoje: HOJE })).toBe(
      "cinza: Sem registro"
    );
    const parado = { sem_uso: true, ficha: { sem_uso_desde: "2026-12-05" } };
    expect(selo(parado)).toBe("cinza: Sem uso");
    expect(selo(parado, "2026-11-01")).toBe("vermelho: Falta"); // em novembro ainda rodava
    expect(selo({ ...parado, guia: { terminado: true } })).toBe("verde: Feito");
  });

  it("diz quem fez, com que técnico e quando", () => {
    const g = { por: "Pedro Operador", inicio: "2026-12-23T09:02:00-03:00" };
    const feito = { ...g, fim: "2026-12-23T09:40:00-03:00" };
    const tecnicos = [{ id: "f9", nome: "Téo Técnico" }];
    expect(quemFezOGuia({ ...feito, tecnico: "Téo Técnico" }, tecnicos, HOJE)).toBe(
      "Pedro Operador, com o técnico Téo Técnico, hoje às 9:40"
    );
    expect(quemFezOGuia({ ...g, fim: null, celular_de: "João Motorista" }, tecnicos, HOJE)).toBe(
      "Pedro Operador, no celular de João Motorista, sem técnico, hoje às 9:02"
    );
  });

  it("o técnico que respondeu sozinho não aparece como sem técnico", () => {
    const g = { por: "Téo Técnico", inicio: "2026-12-22T09:02:00-03:00" };
    const tecnicos = [{ id: "f9", nome: "Téo Técnico" }];
    expect(quemFezOGuia(g, tecnicos, HOJE)).toBe("Téo Técnico, ontem às 9:02");
    expect(quemFezOGuia({ ...g, tecnico: "Téo Técnico" }, [], HOJE)).toBe(
      "Téo Técnico, ontem às 9:02"
    );
  });

  it("conta o tempo e o que saiu ruim ou sem resposta", () => {
    expect(tempoDoGuia({ segundos: 2280 })).toBe("Respondeu em 38 min");
    expect(ruinsDoGuia({ nao_conformes: 0, sem_resposta: 0 })).toBe("Nenhum Não Conforme");
    expect(ruinsDoGuia({ nao_conformes: 1, sem_resposta: 0 })).toBe("1 Não Conforme");
    expect(ruinsDoGuia({ nao_conformes: 2, sem_resposta: 3 })).toBe(
      "2 Não Conformes, 3 sem resposta"
    );
  });

  it("o item Não Conforme mostra como está o problema dele hoje", () => {
    const estado = (p) => Object.values(comoEstaOProblema({ conserto: null, ...p })).join(": ");
    expect(estado({ situacao: "decidir" })).toBe("vermelho: Falta resolver");
    expect(estado({ situacao: "conserto" })).toBe("amarelo: Em conserto");
    expect(estado({ situacao: "programada", data_limite: "2027-01-05" })).toBe(
      "amarelo: Marcado para 05/01/2027"
    );
    expect(estado({ situacao: "fechado", conserto: { dia: "2026-12-15" } })).toBe(
      "verde: Resolvido em 15/12/2026"
    );
    expect(estado({ situacao: "fechado" })).toBe("cinza: Já resolvido");
  });
});

describe("ligar", () => {
  it.each([
    ["munck", "Falta o laudo", "O munck do Caminhão 1 vai parar: falta o laudo"],
    ["munck e cesto", "Falta o laudo", "O munck com cesto do Caminhão 1 vai parar: falta o laudo"],
    ["caminhão", "licenciamento vencido", "O Caminhão 1 vai parar: licenciamento vencido"],
    ["escada do caminhão", "Laudo vencido", "A escada do Caminhão 1 vai parar: laudo vencido"],
  ])("diz o que vai parar: %s", (area_nome, texto, frase) => {
    expect(vaiParar({ caminhao: "Caminhão 1", area_nome, texto })).toBe(frase);
  });
});

describe("lançar um laudo", () => {
  const falta = (extra, arquivo = pdf, tipo = "laudo_munck") =>
    conferirDocumento(tipo, laudo(extra), arquivo, HOJE);

  it("sugere um ano de validade, e respeita a data que a pessoa escrever", () => {
    expect(umAnoDepois("2026-12-10")).toBe("2027-12-10");
    expect(umAnoDepois("2028-02-29")).toBe("2029-02-28");
    expect(validadeDe("laudo_munck", { dia: "2026-12-10" })).toBe("2027-12-10");
    expect(validadeDe("laudo_munck", { dia: "2026-12-10", validade: "2027-06-10" })).toBe(
      "2027-06-10"
    );
    expect(validadeDe("laudo_munck", {})).toBe("");
    expect(validadeDe("revisao_veiculo", { dia: "2026-12-10" })).toBe("");
  });

  it("diz uma coisa que falta por vez, na ordem da tela", () => {
    const semNada = { dia: undefined, responsavel: " ", registro: "", aprovado: undefined };
    expect(falta(semNada, null)).toBe("Escolha o arquivo do laudo.");
    expect(falta(semNada)).toBe("Escreva o dia do laudo, até hoje.");
    expect(falta({ ...semNada, dia: "2026-12-24" })).toBe("Escreva o dia do laudo, até hoje.");
    expect(falta({ ...semNada, dia: "0026-12-10" })).toBe("Escreva o dia do laudo, até hoje.");
    expect(falta({ ...semNada, dia: "2026-12-10" })).toBe("Escreva o nome do engenheiro.");
    expect(falta({ registro: "" })).toBe("Escreva o registro do engenheiro.");
    expect(falta({ aprovado: undefined })).toBe("Diga se foi aprovado ou reprovado.");
    expect(falta()).toBeNull();
  });

  it("não aceita validade de mais de um ano, nem antes do dia do laudo", () => {
    const frase = "O laudo vale no máximo um ano: até 10/12/2027.";
    for (const validade of ["2027-12-11", "2026-12-09", ""])
      expect(falta({ validade })).toBe(frase);
    expect(falta({ validade: "2027-12-10" })).toBeNull();
  });

  it("o arquivo é PDF, JPG ou PNG, até 25 MB", () => {
    expect(conferirArquivo(pdf)).toBeNull();
    expect(conferirArquivo({ ...pdf, size: 25 * 1024 * 1024 })).toBeNull();
    expect(falta({}, { ...pdf, size: 25 * 1024 * 1024 + 1 })).toBe(
      "O arquivo passou de 25 MB. Escolha um menor."
    );
    expect(falta({}, { ...pdf, type: "application/msword" })).toBe(
      "O arquivo tem de ser PDF, JPG ou PNG."
    );
    expect(tiposDeArquivo("laudo_munck")).toBe("application/pdf,image/jpeg,image/png");
    expect(tiposDeArquivo("oleo_filtros")).toBe("image/jpeg,image/png");
  });

  it("manda para o banco o que foi preenchido, com os testes só no laudo aprovado do munck", () => {
    const pronto = (tipo, extra) =>
      documentoParaLancar(tipo, laudo(extra), "laudos/e1/laudo.pdf", HOJE);
    const base = {
      dia: "2026-12-10",
      validade: "2027-12-10",
      arquivo_ref: "laudos/e1/laudo.pdf",
      responsavel: "Enzo Engenheiro",
      registro: "CREA 12345",
      aprovado: true,
    };
    expect(pronto("laudo_munck", { responsavel: " Enzo Engenheiro " })).toEqual({
      ...base,
      testes: NOVE,
    });
    expect(pronto("laudo_munck", { testes: undefined })).toEqual({ ...base, testes: [] });
    expect(pronto("laudo_munck", { aprovado: false })).toEqual({ ...base, aprovado: false });
    expect(pronto("laudo_cesto")).toEqual(base);
  });

  it("diz antes de gravar se o laudo libera", () => {
    const resumo = (extra, resto, tipo = "laudo_munck") =>
      resumoDoDocumento(tipo, laudo(extra), { hoje: HOJE, testes: 9, ...resto });
    expect(resumo()).toBe("Fica em dia até 10/12/2027.");
    expect(resumo({ testes: undefined })).toBe("Este laudo não libera o munck: faltam 9 testes.");
    expect(resumo({ testes: NOVE.slice(1) })).toBe("Este laudo não libera o munck: falta 1 teste.");
    expect(resumo({ aprovado: false }, {}, "laudo_escada")).toBe(
      "Este laudo não libera a escada: foi reprovado."
    );
    expect(resumo({ dia: "2025-12-10" })).toBe("Este laudo não libera o munck: já venceu.");
    expect(resumo({ testes: undefined }, {}, "laudo_cesto")).toBe("Fica em dia até 10/12/2027.");
    expect(resumo({}, { maisNovo: { dia: "2026-12-20" } })).toBe(
      "Fica guardado, mas continua valendo o de 20/12/2026, que é mais novo."
    );
  });

  it("o mais novo que continua valendo é do mesmo tipo e não foi anulado", () => {
    const lista = [
      documento({ id: "a", dia: "2026-12-20", anulado: { motivo: "Engano" } }),
      documento({ id: "b", dia: "2026-12-20", tipo: "laudo_cesto" }),
      documento({ id: "c", dia: "2026-06-10" }),
    ];
    expect(maisNovoQue("2026-05-01", "laudo_munck", lista)?.id).toBe("c");
    expect(maisNovoQue("2026-06-10", "laudo_munck", lista)).toBeUndefined();
  });
});

describe("lançar revisão, óleo e licenciamento", () => {
  const falta = (tipo, dados, arquivo) =>
    conferirDocumento(tipo, { dia: HOJE, ...dados }, arquivo ?? null, HOJE);

  it("a revisão pede o dia e a próxima, por data, por KM ou por horas", () => {
    expect(falta("revisao_veiculo", {})).toBe(
      "Escreva quando é a próxima: o dia, a KM ou os dois."
    );
    expect(falta("revisao_munck", {})).toBe(
      "Escreva quando é a próxima: o dia, as horas ou os dois."
    );
    expect(falta("revisao_veiculo", { validade: "2027-06-01" })).toBeNull();
    expect(falta("revisao_veiculo", { proximo_km: "95.000" })).toBeNull();
    expect(falta("revisao_munck", { proximo_horimetro: "1.250,5" })).toBeNull();
    expect(falta("revisao_veiculo", { dia: "" })).toBe("Escreva o dia em que foi feito, até hoje.");
    expect(falta("revisao_veiculo", { validade: HOJE })).toBe(
      "A próxima tem de ser depois do dia em que foi feito."
    );
    expect(falta("revisao_veiculo", { proximo_km: "muita" })).toBe("Confira a KM da próxima.");
    expect(falta("revisao_munck", { proximo_horimetro: "0" })).toBe("Confira as horas da próxima.");
  });

  it("o óleo pede também a foto da etiqueta; o licenciamento, só até quando vale", () => {
    expect(falta("oleo_filtros", { proximo_km: "95000" })).toBe(
      "Ponha a foto da etiqueta da troca."
    );
    expect(falta("oleo_filtros", { proximo_km: "95000" }, foto)).toBeNull();
    expect(conferirDocumento("licenciamento", {}, null, HOJE)).toBe("Escreva até quando ele vale.");
    expect(conferirDocumento("licenciamento", { validade: "2027-09-30" }, null, HOJE)).toBeNull();
  });

  it("manda só o que cada um pede", () => {
    expect(documentoParaLancar("licenciamento", { validade: "2027-09-30" }, null, HOJE)).toEqual({
      dia: HOJE,
      validade: "2027-09-30",
    });
    expect(
      documentoParaLancar("oleo_filtros", { dia: HOJE, proximo_km: "95.000" }, "laudos/e1/x", HOJE)
    ).toEqual({ dia: HOJE, validade: null, proximo_km: 95000, arquivo_ref: "laudos/e1/x" });
    expect(
      documentoParaLancar("revisao_munck", { dia: HOJE, validade: "2027-06-01" }, null, HOJE)
    ).toEqual({ dia: HOJE, validade: "2027-06-01", proximo_horimetro: null });
  });

  it("diz até quando fica em dia, e avisa se a data, a KM ou as horas já passaram", () => {
    const resumo = (tipo, dados, atual) =>
      resumoDoDocumento(tipo, { dia: HOJE, ...dados }, { hoje: HOJE, testes: 9, atual });
    expect(resumo("revisao_veiculo", { validade: "2027-06-01", proximo_km: "95.000" }, 84000)).toBe(
      "Fica em dia até 01/06/2027 ou 95.000 km, o que vier primeiro."
    );
    expect(resumo("revisao_munck", { proximo_horimetro: "1250,5" }, null)).toBe(
      "Fica em dia até 1.250,5 horas."
    );
    expect(resumo("oleo_filtros", { proximo_km: "83.999" }, 84000)).toBe(
      "O caminhão já passou desta KM: vai continuar vencido."
    );
    expect(resumo("revisao_munck", { proximo_horimetro: "900" }, 1200)).toBe(
      "O munck já passou destas horas: vai continuar vencido."
    );
    expect(resumo("licenciamento", { validade: "2026-09-30" })).toBe(
      "Esta data já passou: vai continuar vencido."
    );
  });

  it("lê o número como a pessoa escreve", () => {
    for (const [texto, n] of [
      ["45.000", 45000],
      ["45000", 45000],
      ["1.250,5", 1250.5],
      ["1250.5", 1250.5],
      [" 12,5 ", 12.5],
      ["", null],
      ["muita", null],
      [undefined, null],
    ])
      expect(lerNumero(texto)).toBe(n);
  });
});

describe("o documento já lançado", () => {
  it("tem o dia dele; o licenciamento, até quando vale", () => {
    expect(nomeDoDocumento(documento())).toBe("laudo de 10/06/2026");
    expect(nomeDoDocumento(documento({ tipo: "oleo_filtros" }))).toBe("troca de 10/06/2026");
    expect(nomeDoDocumento(documento({ tipo: "licenciamento", dia: HOJE }))).toBe(
      "licenciamento até 10/06/2027"
    );
  });

  it("diz até quando vale, quem assinou, quem lançou e as marcas", () => {
    expect(linhasDoDocumento(documento(), HOJE)).toEqual([
      "Vale até 10/06/2027",
      "Engenheiro: Enzo Engenheiro, registro CREA 12345",
      "Lançado por Téo Técnico, hoje às 9:05",
    ]);
    const marcado = {
      entrega: { dia: "2026-06-12", quem: "Ana da concessionária" },
      copia: { dia: "2026-06-13" },
    };
    expect(linhasDoDocumento(documento(marcado), HOJE).slice(3)).toEqual([
      "Entregue à concessionária em 12/06/2026, a Ana da concessionária",
      "Cópia no caminhão desde 13/06/2026",
    ]);
  });

  it("a revisão diz quando é a próxima", () => {
    const revisao = { tipo: "revisao_munck", responsavel: null, validade: null };
    const [linha] = linhasDoDocumento(documento({ ...revisao, proximo_horimetro: 1250.5 }), HOJE);
    expect(linha).toBe("A próxima é em 1.250,5 horas");
    const [doCaminhao] = linhasDoDocumento(
      documento({ ...revisao, tipo: "oleo_filtros", validade: "2027-06-01", proximo_km: 95000 }),
      HOJE
    );
    expect(doCaminhao).toBe("A próxima é em 01/06/2027 ou 95.000 km");
  });

  it("a entrega pede quem recebeu; as duas marcas, um dia entre o do laudo e hoje", () => {
    const falta = (marca, dados) => conferirMarca(marca, dados, documento(), HOJE);
    expect(falta("entrega", { dia: HOJE })).toBe("Escreva quem recebeu.");
    expect(falta("entrega", { dia: HOJE, quem: "Ana" })).toBeNull();
    expect(falta("copia", { dia: HOJE })).toBeNull();
    for (const dia of ["", "2026-06-09", "2026-12-24"])
      expect(falta("copia", { dia })).toBe("Confira o dia: de 10/06/2026 até hoje.");
  });
});

describe("os dados do equipamento", () => {
  const ficha = {
    ano_fabricacao: 2018,
    munck_fabricante: "Guindastes Z",
    munck_capacidade: 12.5,
    horimetro: null,
    controle_remoto: null,
  };

  it("mostra o que está gravado como se escreve no campo", () => {
    expect(comoSeEscreve("ano_fabricacao", 2018)).toBe("2018");
    expect(comoSeEscreve("munck_capacidade", 12.5)).toBe("12,5");
    expect(comoSeEscreve("horimetro", 1250)).toBe("1.250");
    expect(comoSeEscreve("horimetro", null)).toBe("");
    expect(comoSeEscreve("munck_serie", undefined)).toBe("");
  });

  it("manda só o que mudou, com número onde é número e nulo no que foi apagado", () => {
    expect(
      equipamentoParaSalvar(
        {
          ano_fabricacao: "2018",
          munck_fabricante: " ",
          munck_capacidade: "12,5",
          horimetro: "1.250",
          controle_remoto: false,
        },
        ficha
      )
    ).toEqual({ munck_fabricante: null, horimetro: 1250, controle_remoto: false });
    expect(equipamentoParaSalvar({}, ficha)).toEqual({});
  });

  it("diz qual campo não dá para gravar", () => {
    const falta = (dados) => conferirEquipamento(dados, HOJE);
    expect(falta({ munck_ano: "18" })).toBe("Confira o ano do munck: de 1950 até 2026.");
    expect(falta({ ano_fabricacao: "2027" })).toBe("Confira o ano do caminhão: de 1950 até 2026.");
    expect(falta({ munck_capacidade: "12.500" })).toBe(
      "Confira a capacidade do munck, em toneladas."
    );
    expect(falta({ horimetro: "muitas" })).toBe("Confira as horas do relógio do munck.");
    expect(falta({ cabine_lugares: "2,5" })).toBe(
      "Confira quantas pessoas cabem na cabine da turma."
    );
    expect(
      falta({ munck_ano: "2018", munck_capacidade: "12,5", cabine_lugares: "", leve: true })
    ).toBeNull();
  });
});

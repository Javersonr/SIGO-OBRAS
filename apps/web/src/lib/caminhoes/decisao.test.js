import { describe, expect, it } from "vitest";
import {
  botoesDe,
  COMO_RESOLVEU,
  comoEsta,
  comoResolveu,
  conferirAcerto,
  conferirConserto,
  conferirDecisao,
  datasDe,
  descreverSeparado,
  gruposDe,
  lerAcerto,
  linhaDoHistorico,
  linhasDaFerramenta,
  marcasDe,
  outrosParados,
  perguntaDoMotivo,
  porCaminhao,
  porQueNao,
  porQueParado,
  porQueSeparado,
  quemDecide,
  quemViu,
  resumoDaFerramenta,
  resumoDe,
  resumoDoAcerto,
  seloDe,
} from "./decisao";
import { resolveEmGuias, soComDocumento } from "./semaforo";

const HOJE = "2026-12-23";
const GESTOR = "gestor@um.test";
const problema = (extra) => ({
  id: "p1",
  caminhao_id: "c2",
  caminhao: "Caminhão 2",
  titulo: "Óleo e mangueiras",
  texto: "Vazando",
  area: "munck",
  area_nome: "munck",
  so_corretiva: true,
  situacao: "decidir",
  parado: true,
  dia: "2026-12-22",
  data_limite: null,
  adiado: false,
  exige_motivo: false,
  avisos: 1,
  iguais: [],
  ...extra,
});
/** Defeito que não para o caminhão: aceita programada. */
const leve = (extra) =>
  problema({
    titulo: "Faróis, lanternas e luz de ré",
    texto: "Farol queimado",
    area: "caminhao",
    area_nome: "caminhão",
    so_corretiva: false,
    parado: false,
    ...extra,
  });
const programado = (extra) => leve({ situacao: "programada", data_limite: "2026-12-29", ...extra });
/** Laudo que o Sistema achou ruim: para o munck. */
const laudo = (extra) =>
  problema({
    titulo: "Laudo do munck",
    texto: "Venceu em 10/06/2026",
    so_corretiva: false,
    origem: "documento",
    item: "doc:laudo_munck",
    para: true,
    ...extra,
  });
/** Revisão ou óleo vencido: não para nada. */
const revisao = (extra) =>
  leve({
    titulo: "Revisão do caminhão",
    texto: "Venceu em 10/12/2026",
    origem: "documento",
    item: "doc:revisao_veiculo",
    para: false,
    ...extra,
  });
/** Passou da idade: só trocando. */
const idade = (extra) =>
  revisao({
    titulo: "Idade do munck",
    texto: "Fez 15 anos",
    item: "doc:idade_munck",
    so_troca: true,
    ...extra,
  });
const porTelefone = (telefone) =>
  problema({
    situacao: "confirmar_telefone",
    parado: false,
    telefone: { disse: "consertado", quem: "Gil Gestor", quem_email: GESTOR, ...telefone },
  });

describe("os botões seguem o que o banco aceita", () => {
  const botoes = (p, extra) =>
    botoesDe(p, { euDecido: true, meuEmail: GESTOR, hoje: HOJE, ...extra });

  it("quem não é gestor nem substituto não tem botão, e o resolvido também não", () => {
    expect(botoes(problema(), { euDecido: false })).toEqual([]);
    expect(botoes(problema({ situacao: "fechado" }))).toEqual([]);
  });

  it("para decidir: programada só no defeito que não compromete a segurança", () => {
    expect(botoes(problema())).toEqual(["corretiva", "conserto", "nao_defeito"]);
    expect(botoes(leve())).toEqual(["programada", "corretiva", "conserto", "nao_defeito"]);
  });

  it("em conserto: registrar vem primeiro; dá para trocar quem conserta", () => {
    expect(botoes(problema({ situacao: "conserto" }))).toEqual([
      "conserto",
      "corretiva",
      "nao_defeito",
    ]);
    expect(botoes(leve({ situacao: "conserto" }))).toContain("programada");
  });

  it("programada: adia uma vez só, e não muda a data de outro jeito", () => {
    expect(botoes(programado())).toEqual(["conserto", "adiamento", "corretiva", "nao_defeito"]);
    expect(botoes(programado({ adiado: true }))).not.toContain("adiamento");
    expect(botoes(programado({ data_limite: "2026-12-08" }))).toContain("adiamento");
    expect(botoes(programado({ data_limite: "2026-12-07" }))).not.toContain("adiamento");
  });

  it("a data antiga já passou: programada não vale mais", () => {
    expect(botoes(leve({ data_limite: "2026-12-23" }))).toContain("programada");
    expect(botoes(leve({ data_limite: "2026-12-22" }))).not.toContain("programada");
  });

  it("liberado por telefone: primeiro o que foi dito; não liberei, só a pessoa citada", () => {
    expect(botoes(porTelefone())).toEqual(["conserto", "nao_defeito", "negou_telefone"]);
    expect(botoes(porTelefone({ disse: "nao_defeito" }))).toEqual([
      "nao_defeito",
      "conserto",
      "negou_telefone",
    ]);
    expect(botoes(porTelefone(), { meuEmail: "substituto@um.test" })).not.toContain(
      "negou_telefone"
    );
    // o cargo estava vago quando anotaram: qualquer um dos dois pode dizer
    expect(botoes(porTelefone({ quem_email: null }))).toContain("negou_telefone");
  });

  it("a pessoa citada saiu: quem decide hoje pode dizer que não foi liberado", () => {
    const sara = { meuEmail: "substituto@um.test" };
    expect(botoes(porTelefone({ quem_ativo: false }), sara)).toContain("negou_telefone");
    expect(botoes(porTelefone({ quem_ativo: true }), sara)).not.toContain("negou_telefone");
  });

  it("é o mesmo que outro: só com outro igual na lista", () => {
    const iguais = [{ id: "p2" }];
    for (const p of [problema(), problema({ situacao: "conserto" }), programado()])
      expect(botoes({ ...p, iguais }).pop()).toBe("mesmo");
    expect(botoes({ ...porTelefone(), iguais })).not.toContain("mesmo");
  });

  it("sem o dia de hoje, não confere datas", () => {
    const p = leve({ data_limite: "2026-12-01" });
    expect(botoesDe(p, { euDecido: true, meuEmail: GESTOR })).toContain("programada");
  });

  it("diz por que falta um botão", () => {
    expect(porQueNao(problema(), HOJE)).toBe(
      "Programada não vale aqui: este defeito compromete a segurança."
    );
    expect(porQueNao(leve({ data_limite: "2026-12-20" }), HOJE)).toBe(
      "Programada não vale mais: a data marcada, 20/12/2026, já passou."
    );
    expect(porQueNao(programado({ adiado: true }), HOJE)).toBe(
      "Já foi adiada uma vez. Agora só vale a corretiva."
    );
    expect(porQueNao(programado({ data_limite: "2026-12-01" }), HOJE)).toBe(
      "Venceu há mais de 15 dias: não dá mais para adiar."
    );
    for (const p of [leve(), programado(), porTelefone(), problema({ situacao: "fechado" })])
      expect(porQueNao(p, HOJE)).toBeNull();
  });

  it("laudo ou data que para: nada a decidir, só o documento novo resolve", () => {
    const sozinho = "Este aviso fecha sozinho quando o documento ou a data nova entra em Guias.";
    for (const p of [laudo(), laudo({ para: undefined }), laudo({ parado: false })]) {
      expect(botoes(p)).toEqual([]);
      expect(soComDocumento(p)).toBe(true);
      expect(porQueNao(p, HOJE)).toBe(sozinho);
    }
    // a liberação por telefone continua sendo desmentida só por quem foi citado
    const { telefone } = porTelefone();
    const liberado = laudo({ situacao: "confirmar_telefone", parado: false, telefone });
    expect(botoes(liberado)).toEqual(["negou_telefone"]);
    expect(botoes(liberado, { meuEmail: "substituto@um.test" })).toEqual([]);
  });

  it("documento que não para: dá para programar e adiar, e nunca vai para o conserto", () => {
    expect(botoes(revisao())).toEqual(["programada"]);
    expect(botoes(revisao({ situacao: "programada", data_limite: "2026-12-29" }))).toEqual([
      "adiamento",
    ]);
    const adiada = { situacao: "programada", data_limite: "2026-12-29", adiado: true };
    expect(botoes(revisao(adiada))).toEqual([]);
    expect(botoes(revisao({ iguais: [{ id: "p2" }] }))).toEqual(["programada"]);
    expect(resolveEmGuias(revisao())).toBe(true);
    expect(soComDocumento(revisao())).toBe(false);
  });

  it("idade do equipamento: só marcar a troca, e remarcar", () => {
    expect(botoes(idade())).toEqual(["troca"]);
    expect(botoes(idade({ situacao: "programada", data_limite: "2026-11-01" }))).toEqual(["troca"]);
    expect(botoes(idade(), { euDecido: false })).toEqual([]);
    expect(botoes(idade({ situacao: "fechado" }))).toEqual([]);
    expect(resolveEmGuias(idade())).toBe(false);
    expect(porQueNao(idade(), HOJE)).toBeNull();
    // a liberação por telefone vem antes da troca
    const { telefone } = porTelefone();
    expect(botoes(idade({ situacao: "confirmar_telefone", telefone }))).toEqual(["negou_telefone"]);
  });

  it("sem o ano ninguém sabe a idade: falta escrever o ano em Guias, e não marcar a troca", () => {
    for (const extra of [{}, { situacao: "programada", data_limite: "2026-12-29" }]) {
      const semAno = idade({ texto: "Falta o ano", ...extra });
      expect(botoes(semAno)).toEqual([]);
      expect(resolveEmGuias(semAno)).toBe(true);
      expect(soComDocumento(semAno)).toBe(true);
    }
  });
});

describe("as datas", () => {
  it("programada: 7, 15 e 30 dias a partir de hoje", () => {
    expect(datasDe("programada", leve(), HOJE)).toEqual({
      de: "2026-12-23",
      ate: "2027-01-22",
      atalhos: [
        { dias: 7, data: "2026-12-30" },
        { dias: 15, data: "2027-01-07" },
        { dias: 30, data: "2027-01-22" },
      ],
    });
  });

  it("piorou: não passa da data que já estava marcada", () => {
    const { ate, atalhos } = datasDe("programada", leve({ data_limite: "2027-01-02" }), HOJE);
    expect(ate).toBe("2027-01-02");
    expect(atalhos.map((a) => a.dias)).toEqual([7]);
  });

  it("adiamento: até 15 dias depois da data marcada, e nunca para trás", () => {
    expect(datasDe("adiamento", programado(), HOJE)).toEqual({
      de: "2026-12-30",
      ate: "2027-01-13",
      atalhos: [
        { dias: 7, data: "2027-01-05" },
        { dias: 15, data: "2027-01-13" },
      ],
    });
    const vencida = datasDe("adiamento", programado({ data_limite: "2026-12-12" }), HOJE);
    expect(vencida.de).toBe(HOJE);
    expect(vencida.atalhos).toEqual([{ dias: 15, data: "2026-12-27" }]);
  });
});

describe("o que falta na decisão", () => {
  const falta = (tipo, dados, p) => conferirDecisao(tipo, dados, p, HOJE);

  it("corretiva pede quem conserta", () => {
    expect(falta("corretiva", {}, problema())).toBe("Escolha quem vai consertar.");
    expect(falta("corretiva", { quem_conserta: "vizinho" }, problema())).toBeTruthy();
    expect(falta("corretiva", { quem_conserta: "oficina" }, problema())).toBeNull();
    expect(falta("corretiva", { quem_conserta: "equipe" }, problema())).toBeNull();
  });

  it("programada pede data de hoje a 30 dias", () => {
    const pede = "Escolha uma data de 23/12/2026 até 22/01/2027.";
    for (const data_limite of [undefined, "", "2026-12-22", "2027-01-23"])
      expect(falta("programada", { data_limite }, leve())).toBe(pede);
    for (const data_limite of ["2026-12-23", "2027-01-22"])
      expect(falta("programada", { data_limite }, leve())).toBeNull();
  });

  it("programada pede o motivo se quem viu disse que não dá, ou se já estava em conserto", () => {
    const pede = "Escreva por que dá para usar até o conserto.";
    const data_limite = "2026-12-30";
    for (const p of [leve({ exige_motivo: true }), leve({ situacao: "conserto" })]) {
      expect(falta("programada", { data_limite }, p)).toBe(pede);
      expect(falta("programada", { data_limite, motivo: "  " }, p)).toBe(pede);
      expect(falta("programada", { data_limite, motivo: "roda só de dia" }, p)).toBeNull();
    }
    expect(perguntaDoMotivo("programada", leve())).toBeNull();
    expect(perguntaDoMotivo("programada", leve({ exige_motivo: true }))).toBe(
      "Por que dá para usar até o conserto?"
    );
  });

  it("adiamento pede data depois da marcada e o motivo", () => {
    const motivo = "peça não chegou";
    expect(falta("adiamento", { data_limite: "2026-12-29", motivo }, programado())).toBe(
      "Escolha uma data de 30/12/2026 até 13/01/2027."
    );
    expect(falta("adiamento", { data_limite: "2027-01-05" }, programado())).toBe(
      "Escreva por que precisa adiar."
    );
    expect(falta("adiamento", { data_limite: "2027-01-05", motivo }, programado())).toBeNull();
  });

  it("a troca pede só o dia, de amanhã em diante, em até 10 anos", () => {
    const pede = "Escolha o dia da troca, de amanhã em diante.";
    for (const data_limite of [undefined, "", "2026-12-22", HOJE])
      expect(falta("troca", { data_limite }, idade())).toBe(pede);
    for (const data_limite of ["2026-12-24", "2029-06-30", "2036-12-20"])
      expect(falta("troca", { data_limite }, idade())).toBeNull();
    // o banco vai até 3650 dias: depois disso, só pode ser o ano errado
    for (const data_limite of ["2036-12-21", "2099-01-01"])
      expect(falta("troca", { data_limite }, idade())).toBe("Confira o ano da troca.");
    expect(perguntaDoMotivo("troca", idade({ exige_motivo: true }))).toBeNull();
  });

  it("não é defeito pede o motivo; é o mesmo pede qual; não liberei não pede nada", () => {
    expect(falta("nao_defeito", {}, problema())).toBe("Escreva por que não é defeito.");
    expect(falta("nao_defeito", { motivo: "é assim mesmo" }, problema())).toBeNull();
    expect(falta("mesmo", {}, problema())).toBe("Escolha qual é o outro aviso.");
    expect(falta("mesmo", { mesmo_que: "p2" }, problema())).toBeNull();
    expect(falta("negou_telefone", {}, porTelefone())).toBeNull();
  });
});

describe("o que falta no conserto", () => {
  const pronto = {
    feito: "Trocou a mangueira",
    quem_fez: "Oficina Teste",
    dia: "2026-12-23",
    capacitado: true,
    pode_voltar: true,
  };
  const falta = (dados, p = problema()) => conferirConserto({ ...pronto, ...dados }, p, HOJE);

  it("tudo preenchido: não falta nada, com ou sem peças e foto", () => {
    expect(falta({})).toBeNull();
  });

  it("uma frase por vez, na ordem da tela", () => {
    expect(falta({ feito: " ", quem_fez: "" })).toBe("Escreva o que foi feito.");
    expect(falta({ quem_fez: "" })).toBe("Escreva quem fez.");
    for (const dia of ["", "2026-12-21", "2026-12-24"])
      expect(falta({ dia })).toBe("Confira o dia do conserto: de 22/12/2026 até hoje.");
    expect(falta({ dia: "2026-12-22" })).toBeNull();
    expect(falta({ pode_voltar: null })).toBe("Diga se pode voltar a usar.");
  });

  it("munck e escada só voltam com a confirmação de pessoa capacitada", () => {
    const escada = problema({ area: "escada", area_nome: "escada do caminhão" });
    for (const p of [problema(), escada]) {
      expect(falta({ capacitado: false }, p)).toBe(
        "Confirme: feito por pessoa capacitada e autorizada, com peça original ou equivalente."
      );
      expect(falta({ capacitado: false, pode_voltar: false }, p)).toBeNull();
    }
    expect(falta({ capacitado: false }, leve())).toBeNull();
  });
});

describe("o acerto do abastecimento", () => {
  const ler = (km, litros) => lerAcerto({ km, litros, encheu: true });

  it("lê a KM com ou sem o ponto dos milhares, e os litros com vírgula", () => {
    expect(ler("84.562", "108,4")).toEqual({ km: 84562, litros: 108.4, encheu: true });
    expect(ler("84562", "108.4")).toEqual({ km: 84562, litros: 108.4, encheu: true });
    expect(ler("84.562,5", " 90 ")).toEqual({ km: 84562.5, litros: 90, encheu: true });
    // litro com três casas é da bomba; só "1.084" é mil e oitenta e quatro
    expect(ler("84562", " 1.084 ").litros).toBe(1084);
    expect(ler("84562", "108.456").litros).toBe(108.456);
    expect(ler("84562", "1.084,5").litros).toBe(1084.5);
    expect(ler("", "cheio")).toEqual({ km: null, litros: null, encheu: true });
  });

  it("diz o que falta, com os limites do banco", () => {
    const falta = (km, litros) => conferirAcerto(ler(km, litros));
    expect(falta("84.562", "108,4")).toBeNull();
    for (const km of ["", "0", "abc", "84.562.000"])
      expect(falta(km, "108,4")).toBe("Escreva a KM do painel.");
    for (const litros of ["", "0", "-3", "2001"])
      expect(falta("84.562", litros)).toBe("Escreva os litros do comprovante, até 2.000.");
    expect(falta("84.562", "2000")).toBeNull();
  });

  it("repete os números lidos antes de gravar", () => {
    expect(resumoDoAcerto(ler("84562", "108.4"))).toBe(
      "Fica com 108,4 litros na KM 84.562, com o tanque cheio. A média se refaz sozinha."
    );
    expect(resumoDoAcerto({ km: 84562, litros: 40, encheu: false })).toContain(
      "sem encher o tanque"
    );
  });
});

describe("o resumo do que vai acontecer", () => {
  const pneu = problema({ id: "p9", titulo: "Pneus e porcas", area: "caminhao" });
  const munck = problema({ id: "p8" });

  it("corretiva: a parte fica parada até o conserto", () => {
    const resumo = (p) => resumoDe("corretiva", { quem_conserta: "oficina" }, p);
    expect(resumo(problema())).toBe(
      "O munck do Caminhão 2 fica parado até você registrar o conserto."
    );
    expect(resumo(leve())).toBe("O Caminhão 2 fica parado até você registrar o conserto.");
    expect(resumo(problema({ area: "escada", area_nome: "escada do caminhão" }))).toBe(
      "A escada do Caminhão 2 fica parada até você registrar o conserto."
    );
    expect(resumo(problema({ area_nome: "munck e cesto" }))).toBe(
      "O munck com cesto do Caminhão 2 fica parado até você registrar o conserto."
    );
  });

  it("programada: continua em uso, ou volta a poder ser usado", () => {
    const resumo = (p, outros) => resumoDe("programada", { data_limite: "2027-01-07" }, p, outros);
    expect(resumo(leve())).toBe("O Caminhão 2 continua em uso. Consertar até 07/01/2027.");
    expect(resumo(leve({ parado: true }))).toBe(
      "O Caminhão 2 pode voltar a ser usado. Consertar até 07/01/2027."
    );
    expect(resumo(leve(), [pneu])).toBe(
      "O Caminhão 2 continua parado por outro defeito: Pneus e porcas. Consertar até 07/01/2027."
    );
  });

  it("adiar, não é defeito, é o mesmo e não liberei", () => {
    expect(resumoDe("adiamento", { data_limite: "2027-01-05" }, programado())).toBe(
      "A data passa de 29/12/2026 para 05/01/2027. Só dá para adiar esta vez."
    );
    expect(resumoDe("nao_defeito", {}, problema())).toBe(
      "Sai da lista. O munck do Caminhão 2 pode voltar a ser usado."
    );
    expect(resumoDe("mesmo", {}, problema())).toBe(
      "Este aviso se junta ao outro e sai da lista. Vale o que estiver decidido no outro."
    );
    expect(resumoDe("negou_telefone", {}, porTelefone())).toBe(
      "O munck do Caminhão 2 volta a ficar parado."
    );
  });

  it("conserto: só diz que pode voltar se nenhum outro defeito segura", () => {
    const resumo = (pode_voltar, p, outros) => resumoDe("conserto", { pode_voltar }, p, outros);
    expect(resumo(true, pneu)).toBe("Sai da lista. O Caminhão 2 pode voltar a ser usado.");
    expect(resumo(true, pneu, [munck])).toBe(
      "Sai da lista. O Caminhão 2 pode voltar a ser usado, sem usar o munck."
    );
    // o munck também para com o caminhão
    expect(resumo(true, munck, [pneu])).toBe(
      "Sai da lista. O munck do Caminhão 2 continua parado por outro defeito: Pneus e porcas."
    );
    expect(resumo(true, munck, [pneu, problema({ id: "p6" })])).toBe(
      "Sai da lista. O munck do Caminhão 2 continua parado por outros defeitos: Pneus e porcas; Óleo e mangueiras."
    );
    expect(resumo(false, pneu)).toBe("O Caminhão 2 continua parado.");
    expect(resumo(false, leve())).toBe("O Caminhão 2 fica parado.");
  });

  it("documento se resolve, não se conserta; a troca não muda o que está em uso", () => {
    expect(resumoDe("programada", { data_limite: "2027-01-07" }, revisao())).toBe(
      "O Caminhão 2 continua em uso. Resolver até 07/01/2027."
    );
    expect(resumoDe("troca", { data_limite: "2027-06-30" }, idade())).toBe(
      "Fica em Programadas até 30/06/2027. Dá para mudar a data depois."
    );
  });

  it("cesto e escada de mão: o nome certo, e o cesto não volta com o munck parado", () => {
    const cesto = problema({ id: "p5", titulo: "Trava", area: "cesto", area_nome: "cesto" });
    const escada = problema({ area: "escada_mao", area_nome: "escada de mão" });
    const volta = (p, outros) => resumoDe("conserto", { pode_voltar: true }, p, outros);
    expect(volta(cesto)).toBe("Sai da lista. O cesto do Caminhão 2 pode voltar a ser usado.");
    expect(volta(cesto, [munck])).toBe(
      "Sai da lista. O cesto do Caminhão 2 continua parado por outro defeito: Óleo e mangueiras."
    );
    expect(volta(munck, [cesto])).toBe(
      "Sai da lista. O munck do Caminhão 2 pode voltar a ser usado."
    );
    expect(volta(escada)).toBe(
      "Sai da lista. A escada de mão do Caminhão 2 pode voltar a ser usada."
    );
    expect(volta(pneu, [cesto, escada])).toBe(
      "Sai da lista. O Caminhão 2 pode voltar a ser usado, sem usar o cesto e a escada de mão."
    );
  });

  it("os outros que param: do mesmo caminhão, parados, menos ele mesmo", () => {
    const deOutro = problema({ id: "p7", caminhao_id: "c1" });
    const solto = leve({ id: "p6" });
    expect(outrosParados(munck, [munck, pneu, deOutro, solto])).toEqual([pneu]);
  });
});

describe("o problema em palavras", () => {
  const cedo = "2026-12-23T07:06:00-03:00";
  const ontem = "2026-12-22T10:00:00-03:00";

  it("quem viu, onde, e se marcou que dá para usar", () => {
    const visto = (extra) => quemViu(problema({ visto_por: "João Motorista", ...extra }));
    expect(visto({ origem: "checklist" })).toBe("Visto por João Motorista, no checklist.");
    expect(visto({ origem: "avulso", celular_de: "Pedro Operador", da_para_usar: true })).toBe(
      "Visto por João Motorista, no celular de Pedro Operador. Marcou: dá para usar até o conserto."
    );
    expect(visto({ origem: "avulso", da_para_usar: false })).toBe(
      "Visto por João Motorista. Marcou: não dá para usar."
    );
    expect(visto({ origem: "guia" })).toBe("Visto por João Motorista, no guia do mês.");
    expect(quemViu(laudo({ visto_por: "Sistema" }))).toBe(
      "Visto pelo Sistema, nos laudos e datas."
    );
  });

  it("desde quando está parado, e o que mais segura o caminhão", () => {
    const pneu = problema({ id: "p9", titulo: "Pneus e porcas", area: "caminhao" });
    const munck = problema({ parou_em: cedo });
    expect(porQueParado(munck, [], HOJE)).toBe(
      "O munck do Caminhão 2 está parado desde hoje às 7:06."
    );
    expect(porQueParado(munck, [pneu], HOJE)).toBe(
      "O munck do Caminhão 2 está parado desde hoje às 7:06. Outro defeito também segura este caminhão: Pneus e porcas."
    );
    expect(porQueParado(leve(), [pneu, pneu], HOJE)).toBe(
      "Outros defeitos seguram este caminhão: Pneus e porcas; Pneus e porcas."
    );
    expect(porQueParado(leve(), [], HOJE)).toBe("");
    expect(porQueParado(leve({ situacao: "fechado" }), [pneu], HOJE)).toBe("");
  });

  it("como está agora: quem decidiu o quê", () => {
    const decidido = { decidido_por: "Gil Gestor", decidido_em: ontem };
    const conserto = problema({ situacao: "conserto", quem_conserta: "oficina", ...decidido });
    expect(comoEsta(problema(), HOJE)).toBe("");
    expect(comoEsta(conserto, HOJE)).toBe(
      "Corretiva: Oficina de fora. Decidido por Gil Gestor, ontem às 10:00."
    );
    expect(comoEsta({ ...conserto, quem_conserta: null, decidido_por: null }, HOJE)).toBe(
      "O conserto ainda não resolveu."
    );
    expect(
      comoEsta(programado({ ...decidido, adiado: true, motivo: "roda só de dia" }), HOJE)
    ).toBe(
      "Programada até 29/12/2026, já adiada: roda só de dia. Decidido por Gil Gestor, ontem às 10:00."
    );
    expect(comoEsta(porTelefone({ anotado_por: "João Motorista", em: cedo }), HOJE)).toBe(
      "Gil Gestor disse por telefone que já consertou. Quem anotou: João Motorista, hoje às 7:06."
    );
    expect(comoEsta(porTelefone({ disse: "nao_defeito", em: cedo }), HOJE)).toMatch(
      /^Gil Gestor disse por telefone que não é defeito\./
    );
    // laudo não se conserta: ou está em dia, ou não está
    const doLaudo = { ...porTelefone({ em: cedo }), origem: "documento" };
    expect(comoEsta(doLaudo, HOJE)).toMatch(/^Gil Gestor disse por telefone que já está em dia\./);
    const fechado = { situacao: "fechado", fechado_como: "conserto", motivo: "Trocou a mangueira" };
    expect(comoEsta(problema({ ...fechado, ...decidido }), HOJE)).toBe(
      "Consertado: Trocou a mangueira. Decidido por Gil Gestor, ontem às 10:00."
    );
    const emDia = { ...fechado, ...decidido, motivo: "Laudo de 20/12/2026, vale até 20/12/2027" };
    expect(comoEsta(laudo(emDia), HOJE)).toBe(
      "Laudo de 20/12/2026, vale até 20/12/2027. Fechado por Gil Gestor, ontem às 10:00."
    );
    expect(comoEsta(laudo({ ...emDia, decidido_por: "Sistema" }), HOJE)).toContain(
      "Fechado pelo Sistema"
    );
    const marcada = idade({ situacao: "programada", data_limite: "2027-06-30", ...decidido });
    expect(comoEsta(marcada, HOJE)).toBe(
      "Troca marcada para 30/06/2027. Decidido por Gil Gestor, ontem às 10:00."
    );
  });
});

describe("a lista do gestor", () => {
  it("separa por situação: os parados na frente, as programadas pela data", () => {
    const g = gruposDe([
      leve({ id: "solto" }),
      problema({ id: "parado" }),
      programado({ id: "depois", data_limite: "2027-01-07" }),
      programado({ id: "antes" }),
      problema({ id: "oficina", situacao: "conserto" }),
      { ...porTelefone(), id: "telefone" },
      idade({ id: "sem ano", texto: "Falta o ano" }),
      laudo({ id: "laudo" }),
      revisao({ id: "revisão" }),
      idade({ id: "idade" }),
    ]);
    const ids = Object.fromEntries(Object.entries(g).map(([k, v]) => [k, v.map((p) => p.id)]));
    expect(ids).toEqual({
      decidir: ["parado", "solto", "revisão", "idade"],
      documentos: ["laudo", "sem ano"], // só fecham em Guias: não há o que decidir
      telefone: ["telefone"],
      conserto: ["oficina"],
      programadas: ["antes", "depois"],
    });
  });

  it("o selo diz o que está parado, e a programada chama quando vence", () => {
    const selo = (p) => Object.values(seloDe(p, HOJE)).join(": ");
    expect(selo(problema())).toBe("vermelho: Munck parado");
    expect(selo(problema({ area: "escada", area_nome: "escada do caminhão" }))).toBe(
      "vermelho: Escada parada"
    );
    expect(selo(leve({ parado: true }))).toBe("vermelho: Caminhão parado");
    expect(selo(leve())).toBe("amarelo: Pode esperar");
    expect(selo(porTelefone())).toBe("amarelo: Liberado por telefone");
    expect(selo(programado())).toBe("cinza: Até 29/12/2026");
    expect(selo(programado({ data_limite: "2026-12-24", vence_amanha: true }))).toBe(
      "amarelo: Vence amanhã"
    );
    expect(selo(programado({ data_limite: HOJE }))).toBe("amarelo: Vence hoje");
    expect(selo(programado({ data_limite: "2026-12-20", vencida: true }))).toBe(
      "vermelho: Venceu em 20/12/2026"
    );
    const fechado = (fechado_como) => selo(problema({ situacao: "fechado", fechado_como }));
    expect(fechado("conserto")).toBe("verde: Consertado");
    expect(fechado("nao_defeito")).toBe("cinza: Não é defeito");
    expect(fechado("mesmo")).toBe("cinza: Junto com outro");
    // documento novo não é conserto
    const documento = (motivo) =>
      selo(laudo({ situacao: "fechado", fechado_como: "conserto", motivo }));
    expect(documento("Laudo de 20/12/2026, vale até 20/12/2027")).toBe("verde: Em dia");
    expect(documento("Não se aplica mais: os guias foram desligados")).toBe(
      "cinza: Não se aplica mais"
    );
    expect(selo(problema({ area: "cesto", area_nome: "cesto" }))).toBe("vermelho: Cesto parado");
    expect(selo(problema({ area: "escada_mao", area_nome: "escada de mão" }))).toBe(
      "vermelho: Escada de mão parada"
    );
  });

  it("marca o que pesa na decisão", () => {
    expect(marcasDe(problema())).toEqual([]);
    expect(marcasDe(problema({ avisos: 2 }))).toEqual(["Avisaram de novo 1 vez"]);
    expect(
      marcasDe(
        problema({
          avisos: 4,
          piorou: true,
          rodou: { texto: "Rodou 12 km sem liberação" },
          tel_negada: true,
          repetido_de: "p0",
          noite_ou_chuva: true,
          atrasado: true,
        })
      )
    ).toEqual([
      "Piorou",
      "Avisaram de novo 3 vezes",
      "Rodou 12 km sem liberação",
      "Anotaram uma liberação por telefone que não houve",
      "Já tinha sido resolvido e apareceu de novo",
      "Ia rodar de noite ou na chuva",
      "Chegou atrasado: depois dele, o item já foi dado como bom",
    ]);
  });

  it("diz quem decide, ou manda cadastrar o gestor", () => {
    const gestor = "Gil Gestor";
    const substituto = "Sara Substituta";
    expect(quemDecide({ eu_decido: true, gestor, substituto })).toBeNull();
    expect(quemDecide({ eu_decido: false, gestor, substituto })).toBe(
      "Quem decide é Gil Gestor ou Sara Substituta. Você pode ver tudo."
    );
    expect(quemDecide({ eu_decido: false, gestor, substituto: null })).toBe(
      "Quem decide é Gil Gestor. Você pode ver tudo."
    );
    expect(quemDecide({ eu_decido: false, gestor: null, substituto: null })).toBe(
      "Falta cadastrar o gestor, que é quem decide. Complete o Cadastro."
    );
  });
});

describe("histórico e registros separados em palavras", () => {
  it("cada linha do histórico", () => {
    const linha = (h, p = problema()) =>
      Object.values(linhaDoHistorico(h, p)).filter(Boolean).join(" | ");
    expect(linha({ tipo: "piorou", texto: "Abriu mais" })).toBe("Piorou | Abriu mais");
    expect(linha({ tipo: "km", km: 84562 })).toBe("KM 84.562");
    expect(linha({ tipo: "rodou", texto: "Rodou 12 km sem liberação" })).toBe(
      "Rodou 12 km sem liberação"
    );
    expect(linha({ tipo: "corretiva", quem_conserta: "equipe" })).toBe("Corretiva: Nossa equipe");
    expect(linha({ tipo: "programada", data_limite: "2026-12-30", texto: "roda de dia" })).toBe(
      "Programada até 30/12/2026 | roda de dia"
    );
    expect(linha({ tipo: "troca", data_limite: "2027-06-30" })).toBe(
      "Troca marcada para 30/06/2027"
    );
    // o que o Sistema viu, ninguém avisou de novo nem consertou
    expect(linha({ tipo: "de_novo", texto: "Falta o laudo" }, laudo())).toBe("Falta o laudo");
    expect(linha({ tipo: "piorou", texto: "Vencido em 22/12/2026" }, laudo())).toBe(
      "Piorou | Vencido em 22/12/2026"
    );
    const prova = "Laudo de 20/12/2026, vale até 20/12/2027";
    expect(linha({ tipo: "conserto", texto: prova, pecas: "Nenhuma" }, laudo())).toBe(
      `Fechado | ${prova}`
    );
    expect(linha({ tipo: "tel_consertado", anotado_por: "João Motorista" })).toBe(
      "Disse por telefone que já consertou | Quem anotou: João Motorista"
    );
    expect(linha({ tipo: "tel_consertado", anotado_por: "João Motorista" }, laudo())).toBe(
      "Disse por telefone que já está em dia | Quem anotou: João Motorista"
    );
    expect(linha({ tipo: "negou_telefone" })).toBe("Disse que não houve liberação por telefone");
    expect(
      linha({
        tipo: "conserto",
        texto: "Trocou a mangueira",
        pecas: "Mangueira",
        quem_fez: "Oficina Teste",
        dia: "2026-12-23",
        pode_voltar: true,
      })
    ).toBe(
      "Consertado, pode voltar a usar | Trocou a mangueira. Peças: Mangueira. Feito por Oficina Teste em 23/12/2026"
    );
    expect(linha({ tipo: "conserto", texto: "Olhou", pode_voltar: false })).toMatch(
      /^Conserto, ainda não pode voltar/
    );
  });

  it("o registro separado, mesmo torto, vira uma frase", () => {
    const frase = (tipo, dados, ...ruins) => {
      const itens_ruins = ruins.map((nome) => ({ chave: "x", nome }));
      return Object.values(descreverSeparado({ tipo, dados, itens_ruins })).join(" | ");
    };
    const sapatas = "Sapatas do munck";
    expect(frase("problema", { item: "munck_sapatas", texto: "Não trava" }, sapatas)).toBe(
      "Defeito | Sapatas do munck: Não trava"
    );
    // item que saiu do modelo: o banco devolve a chave
    expect(frase("problema", { texto: "Não trava" }, "munck_antigo")).toBe(
      "Defeito | Munck antigo: Não trava"
    );
    const naoSair = { terminado: true, resposta: "nao_saia" };
    expect(frase("checklist", naoSair)).toBe("Checklist | Não sair");
    expect(frase("checklist", naoSair, "Freio", "Pneus e porcas")).toBe(
      "Checklist | Não sair: Freio, Pneus e porcas"
    );
    const itens = [
      { nome: "Cones", resposta: "falta", faltam: 3 },
      { nome: "Alicate", resposta: "quebrada" },
      { nome: "Escada", resposta: "boa" },
    ];
    expect(frase("vistoria", { terminado: true, itens })).toBe(
      "Vistoria das ferramentas | Falta 1, 1 com defeito: Cones, Alicate"
    );
    expect(frase("vistoria", { terminado: true, itens: [itens[2]] })).toBe(
      "Vistoria das ferramentas | Tudo certo"
    );
    for (const torto of [null, { itens: "nada" }, { itens: [null, 7] }])
      expect(frase("vistoria", torto)).toBe("Vistoria das ferramentas | Não terminou");
    expect(frase("liberacao", { quem: "gestor", disse: "consertado" })).toBe(
      "Liberação por telefone | Gestor: consertado"
    );
    expect(frase("guia", { terminado: true }, "Rolamento do giro", "Freio")).toBe(
      "Guia do mês | Terminado: Rolamento do giro, Freio"
    );
    expect(frase("guia", { terminado: false })).toBe("Guia do mês | Não terminou");
    expect(frase("guia", null)).toBe("Guia do mês | Não terminou");
    expect(frase("invencao", null)).toBe("Registro | ");
    expect(frase("problema", { item: 7, texto: { a: 1 } })).toBe("Defeito | ");
    expect(descreverSeparado({ tipo: "problema", dados: null }).titulo).toBe("Defeito");
  });

  it("o registro separado diz quem fez, quando e por que ficou de fora", () => {
    const s = {
      motivo: "celular_cancelado",
      celular_de: "João Motorista",
      cancelado_em: "2026-12-23T07:30:00-03:00",
      cancelado_motivo: "perdeu o celular",
      dados: { feito_em: "2026-12-23T08:00:00-03:00" },
    };
    const motivo = "Feito depois que o celular foi cancelado, hoje às 7:30: perdeu o celular";
    expect(porQueSeparado(s, HOJE)).toEqual(["João Motorista, hoje às 8:00", motivo]);
    const dados = { fim: "2026-12-22T17:00:00-03:00", feito_por: { nome: "Pedro Operador" } };
    expect(porQueSeparado({ ...s, dados }, HOJE)).toEqual([
      "Pedro Operador, no celular de João Motorista, ontem às 17:00",
      motivo,
    ]);
    const torto = { motivo: "nao_entendido", erro: "item desconhecido: x", dados: null };
    expect(porQueSeparado({ ...s, ...torto }, HOJE)).toEqual([
      "João Motorista",
      "O sistema não entendeu: item desconhecido: x",
    ]);
  });
});

describe("as ferramentas que faltam ou estão com defeito", () => {
  it("juntas por caminhão, o 2 antes do 10", () => {
    const f = (id, n) => ({ id, caminhao_id: `c${n}`, caminhao: `Caminhão ${n}` });
    const grupos = porCaminhao([f("a", 10), f("b", 2), f("c", 10)]);
    expect(grupos.map((g) => [g.nome, g.itens.map((i) => i.id)])).toEqual([
      ["Caminhão 2", ["b"]],
      ["Caminhão 10", ["a", "c"]],
    ]);
  });

  it("há quantos dias, de quem é e quem avisou", () => {
    const f = { quem: null, por: "Ana da Turma", visto_em: "2026-12-23T07:20:00-03:00" };
    const linhas = (extra) => linhasDaFerramenta({ ...f, ...extra }, HOJE).filter(Boolean);
    expect(linhas({ dias: 3 })).toEqual(["Há 3 dias", "Quem avisou: Ana da Turma, hoje às 7:20"]);
    expect(linhas({ dias: 0 })[0]).toBe("Desde hoje");
    expect(linhas({ dias: 1, quem: "Davi" }).slice(0, 2)).toEqual([
      "Desde ontem",
      "É do eletricista Davi",
    ]);
  });

  it("como foi resolvida, por quem e quando", () => {
    const r = { por: "Rita", resolvido_em: "2026-12-23T09:00:00-03:00" };
    const resolveu = (extra) => comoResolveu({ ...r, ...extra }, HOJE);
    expect(resolveu({ como: "chegou_outra", texto: "Veio da matriz" })).toBe(
      "Chegou outra: Veio da matriz. Rita, hoje às 9:00"
    );
    expect(resolveu({ como: "conferida" })).toBe(
      "Estava boa na vistoria seguinte. Rita, hoje às 9:00"
    );
    // as chaves que o banco aceita
    expect(Object.keys(COMO_RESOLVEU)).toEqual([
      "chegou_outra",
      "consertou",
      "apareceu",
      "nao_precisa",
    ]);
  });

  it("antes de gravar, diz que a vistoria continua perguntando por ela", () => {
    expect(resumoDaFerramenta("chegou_outra")).toContain("Se faltar ou der defeito de novo");
    expect(resumoDaFerramenta("nao_precisa")).toContain("mude a lista em Cadastro, Ferramentas");
  });
});

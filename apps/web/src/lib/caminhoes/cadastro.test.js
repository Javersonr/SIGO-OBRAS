import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { describe, expect, it } from "vitest";
import {
  duracao,
  faltasEmOrdem,
  fichaParaSalvar,
  lugarDaFalta,
  mapaDePessoas,
  numerosDaPessoa,
  numerosDoAbastecimento,
  numerosDoCaminhao,
  oQueTem,
  outroMes,
  papeisPossiveis,
  pessoasParaSalvar,
  primeiroDia,
  quemFazOQue,
  recadoDoTeste,
  relogioErrado,
  semNada,
  semPapel,
  situacaoDoCaminhao,
  situacaoDoDia,
  trocarPapel,
} from "./cadastro";

const SQL = readFileSync(
  new URL("../../../../../supabase/migrations/0196_campo_checklist_caminhao.sql", import.meta.url),
  "utf8"
);
const funcao = (nome) =>
  SQL.match(new RegExp(`create or replace function public\\.${nome}\\(.*?\\n\\$\\$;`, "s"))[0];

// como a cam_cadastro devolve
const lida = {
  caminhao_id: "c1",
  apelido: "Caminhão 1",
  no_checklist: true,
  tem_munck: true,
  tem_cesto: true,
  tem_escada: true,
  tem_cabine: false,
  tem_banheiro: false,
  tem_tacografo: false,
  locado: false,
  sem_uso_desde: null,
  sem_uso_motivo: null,
  alterado_por: "sst@um.test",
};
const parada = { ...lida, sem_uso_desde: "2026-12-20", sem_uso_motivo: "na oficina" };

describe("ficha", () => {
  it("manda todos os campos que a cam_salvar_ficha lê: o que falta o banco grava como falso", () => {
    const campos = [...funcao("cam_salvar_ficha").matchAll(/p_dados ->> '(\w+)'/g)];
    expect(Object.keys(fichaParaSalvar(lida)).sort()).toEqual(
      [...new Set(campos.map((m) => m[1]))].sort()
    );
  });

  it("salvar o que foi lido não põe em uso o caminhão que está sem uso", () => {
    expect(fichaParaSalvar(parada)).toMatchObject({
      apelido: "Caminhão 1",
      tem_munck: true,
      sem_uso: true,
      sem_uso_motivo: "na oficina",
    });
    expect(fichaParaSalvar(lida)).toMatchObject({ sem_uso: false, sem_uso_motivo: null });
  });

  it("o que a pessoa marcou na tela vale mais que o que foi lido", () => {
    expect(fichaParaSalvar({ ...parada, sem_uso: false })).toMatchObject({
      sem_uso: false,
      sem_uso_motivo: null,
    });
    expect(fichaParaSalvar({ ...lida, sem_uso: true, sem_uso_motivo: "vendido" })).toMatchObject({
      sem_uso: true,
      sem_uso_motivo: "vendido",
    });
  });

  it("caminhão sem ficha começa no checklist, sem nome e sem nada marcado", () => {
    const { apelido, no_checklist, ...resto } = fichaParaSalvar(null);
    expect([apelido, no_checklist]).toEqual(["", true]);
    expect(Object.values(resto).filter(Boolean)).toEqual([]);
  });

  it("passar duas vezes dá no mesmo", () => {
    for (const f of [lida, parada, null])
      expect(fichaParaSalvar(fichaParaSalvar(f))).toEqual(fichaParaSalvar(f));
  });

  it("diz o que o caminhão tem", () => {
    expect(oQueTem(lida)).toBe("Tem munck, cesto e escada");
    expect(oQueTem({ ...lida, tem_munck: false, tem_cesto: false, locado: true })).toBe(
      "Tem escada. Alugado"
    );
    expect(oQueTem(fichaParaSalvar(null))).toBe("Sem munck, cesto e escada");
  });

  it("a situação tem cor e palavra", () => {
    expect(situacaoDoCaminhao(null)).toEqual(["amarelo", "Falta a ficha"]);
    expect(situacaoDoCaminhao({ ...parada, no_checklist: false })).toEqual([
      "cinza",
      "Fora do checklist",
    ]);
    expect(situacaoDoCaminhao(parada)).toEqual(["cinza", "Sem uso"]);
    expect(situacaoDoCaminhao(lida)).toEqual(["verde", "No checklist"]);
  });
});

describe("quem usa", () => {
  const caminhao = {
    ficha: lida,
    pessoas: [
      { funcionario_id: "f1", nome: "João Motorista", papeis: ["dirige"] },
      { funcionario_id: "f2", nome: "Pedro Operador", papeis: ["opera", "turma"] },
      { funcionario_id: "f3", nome: "Zé Encarregado", papeis: ["encarregado"] },
      { funcionario_id: "f4", nome: "Ana Eletricista", papeis: ["turma", "eletricista"] },
    ],
  };
  const semMunck = { ...lida, tem_munck: false, tem_cesto: false };
  const operar = (ficha) => papeisPossiveis(ficha).find(([papel]) => papel === "opera")?.[1];

  it("só pergunta quem opera se o caminhão tem munck ou cesto", () => {
    expect(operar(lida)).toBe("Opera o munck e o cesto");
    expect(operar({ ...lida, tem_cesto: false })).toBe("Opera o munck");
    expect(operar({ ...lida, tem_munck: false })).toBe("Opera o cesto");
    expect(operar(semMunck)).toBeUndefined();
    expect(operar(null)).toBeUndefined();
  });

  it("lê, troca e manda a lista inteira", () => {
    const antes = mapaDePessoas(caminhao);
    const depois = trocarPapel(trocarPapel(antes, "f1", "turma"), "f2", "opera");
    expect(antes.f1).toEqual(["dirige"]);
    expect(pessoasParaSalvar(depois)).toEqual([
      { funcionario_id: "f1", papeis: ["dirige", "turma"] },
      { funcionario_id: "f2", papeis: ["turma"] },
      { funcionario_id: "f3", papeis: ["encarregado"] },
      { funcionario_id: "f4", papeis: ["turma", "eletricista"] },
    ]);
  });

  it("o encarregado é um só: passa de uma pessoa para a outra", () => {
    const mapa = trocarPapel(mapaDePessoas(caminhao), "f1", "encarregado");
    expect(mapa).toEqual({
      f1: ["dirige", "encarregado"],
      f2: ["opera", "turma"],
      f3: [],
      f4: ["turma", "eletricista"],
    });
    expect(trocarPapel(mapa, "f1", "encarregado").f1).toEqual(["dirige"]);
  });

  it("quem ficou sem papel aparece, para escolher ou tirar, e não vai para o banco", () => {
    const mapa = { ...mapaDePessoas(caminhao), f4: [] };
    expect(semPapel(mapa)).toEqual(["f4"]);
    expect(pessoasParaSalvar(mapa).map((p) => p.funcionario_id)).toEqual(["f1", "f2", "f3"]);
  });

  it("todo caminhão pode ter eletricista, e a tela diz o que isso muda para ele", () => {
    for (const ficha of [lida, semMunck, null])
      expect(papeisPossiveis(ficha)).toContainEqual([
        "eletricista",
        "É eletricista",
        "Confere as ferramentas dele todo dia",
      ]);
    // a cam_salvar_pessoas recusa papel que não conhece
    const papeis = papeisPossiveis(lida).map(([papel]) => `'${papel}'`);
    for (const papel of papeis) expect(funcao("cam_salvar_pessoas")).toContain(papel);
  });

  it("diz o que cada papel confere, que muda quando há quem inspecione", () => {
    const confere = (equipe, ficha = lida) =>
      Object.fromEntries(papeisPossiveis(ficha, equipe).map(([papel, , texto]) => [papel, texto]));
    const alguem = [{ id: "f9", nome: "Téo Técnico", papel: "tecnico" }];
    expect(confere(alguem)).toEqual({
      dirige: "Confere caminhão, munck e cesto",
      opera: "Confere munck e cesto",
      turma: "Só avisa defeito",
      encarregado: "Confere caminhão, munck e cesto",
      eletricista: "Confere as ferramentas dele todo dia",
    });
    expect(confere([], semMunck)).toEqual({
      dirige: "Confere caminhão",
      turma: "Confere ferramentas",
      encarregado: "Confere caminhão e ferramentas",
      eletricista: "Confere as ferramentas dele todo dia",
    });
    // banco sem a 0199: igual a antes, sem dizer nada
    expect(Object.values(confere(undefined)).filter(Boolean)).toEqual([
      "Confere as ferramentas dele todo dia",
    ]);
  });

  it("caminhão que perdeu o munck larga o papel de operador", () => {
    expect(mapaDePessoas({ ...caminhao, ficha: semMunck }).f2).toEqual(["turma"]);
  });

  it("o cartão diz quem faz o quê e o que falta; sem turma e sem eletricista não é falta", () => {
    expect(quemFazOQue(caminhao)).toEqual([
      ["Dirige", "João Motorista"],
      ["Opera o munck e o cesto", "Pedro Operador"],
      ["Turma", "Pedro Operador, Ana Eletricista"],
      ["Encarregado", "Zé Encarregado"],
      ["Eletricista", "Ana Eletricista"],
    ]);
    expect(quemFazOQue({ ficha: semMunck, pessoas: [] })).toEqual([
      ["Dirige", null],
      ["Encarregado", null],
    ]);
  });
});

describe("onde se resolve cada falta", () => {
  const dirige = (id, nome) => ({ funcionario_id: id, nome, papeis: ["dirige"] });
  const cadastro = {
    config: { ativo: true },
    caminhoes: [
      { id: "c0", ficha: null, pessoas: [] },
      {
        id: "c1",
        ficha: lida,
        pessoas: [
          dirige("f1", "João Motorista"),
          dirige("f2", "Zeca Motorista"),
          { funcionario_id: "f3", nome: "Ana da Turma", papeis: ["turma"] },
        ],
      },
      { id: "c2", ficha: { ...lida, no_checklist: false }, pessoas: [] },
    ],
  };
  const lugar = (tipo, resto) =>
    lugarDaFalta({ tipo, caminhao_id: "c1", texto: "" }, { ...cadastro, ...resto });

  it.each([
    ["sem_caminhao", { ir: "caminhoes" }],
    ["sem_gestor", { ir: "gestor" }],
    ["sem_substituto", { ir: "gestor" }],
    ["encarregado_sem_telefone", { dica: "Escreva o telefone dele na aba Funcionários." }],
    ["sem_placa", { ir: "editar", id: "c1" }],
    ["sem_cpf", { dica: "Escreva o CPF na aba Funcionários." }],
    ["sem_celular", { ir: "celulares" }],
    ["sem_ferramentas", { ir: "ferramentas", id: "todas" }],
    ["ferramenta_sem_foto", { ir: "ferramentas", id: "sem_foto" }],
    ["sem_eletricista", { ir: "pessoas", id: "c1" }],
  ])("%s", (tipo, esperado) => {
    expect(lugar(tipo)).toEqual(esperado);
  });

  it("toda falta que o banco manda tem lugar; a que a tela ainda não conhece fica só com a frase", () => {
    const tipos = [...funcao("_cam_faltas").matchAll(/select \d+, (?:true|false), '(\w+)'/g)];
    expect(tipos.length).toBeGreaterThan(10);
    for (const [, tipo] of tipos) {
      const [junta] = faltasEmOrdem({ ...cadastro, faltas: [{ tipo, caminhao_id: "c1" }] });
      expect([tipo, lugarDaFalta(junta, cadastro)]).not.toEqual([tipo, {}]);
    }
    expect(lugar("uma_nova")).toEqual({});
  });

  const FUNCIONA = "As vistorias funcionam sem isto.";
  const tres = ["c1", "c2", "c3"].map((id, i) => ({ id, ficha: { apelido: `Caminhão ${i + 1}` } }));
  const sem = (tipo, caminhao_id = null, grave = false) => ({
    tipo,
    caminhao_id,
    grave,
    texto: `${tipo} ${caminhao_id ?? ""}`.trim(),
  });

  it("motorista, operador e encarregado não ficam na frente das ferramentas: um aviso só, no fim", () => {
    const faltas = [
      sem("sem_gestor", null, true),
      sem("sem_substituto"),
      ...["c1", "c2", "c3"].flatMap((id) => [sem("sem_dirige", id), sem("sem_opera", id)]),
      sem("sem_encarregado", "c1"),
      sem("sem_placa", "c2"),
      sem("sem_celular", "c1"),
      sem("sem_eletricista"),
      sem("ferramenta_sem_foto"),
    ];
    const juntas = faltasEmOrdem({ faltas, caminhoes: tres });
    expect(juntas.map((f) => f.texto)).toEqual([
      "sem_gestor", // o que impede ligar
      "sem_placa c2", // sem isto o caminhão, ou a pessoa, não abre no celular
      "sem_eletricista",
      "ferramenta_sem_foto",
      "sem_substituto",
      "sem_celular c1",
      "Falta escolher o motorista, o operador e o encarregado: Caminhão 1, Caminhão 2 e Caminhão 3.",
    ]);
    const ultima = juntas.at(-1);
    expect(ultima.grave).toBe(false);
    expect(lugarDaFalta(ultima, { caminhoes: tres })).toEqual({
      ir: "caminhoes",
      dica: `Toque em Quem usa, no caminhão. ${FUNCIONA}`,
    });
  });

  it("o aviso muda quando a pessoa resolve uma parte: diz só o que ainda falta", () => {
    const faltas = ["c1", "c3"].map((id) => sem("sem_encarregado", id));
    expect(faltasEmOrdem({ faltas, caminhoes: tres })[0].texto).toBe(
      "Falta escolher o encarregado: Caminhão 1 e Caminhão 3."
    );
  });

  it("de um caminhão só, diz o que falta nele e abre Quem usa", () => {
    const uma = (...tipos) => {
      const faltas = tipos.map((tipo) => sem(tipo, "c2"));
      const [junta, ...resto] = faltasEmOrdem({ faltas, caminhoes: tres });
      expect(resto).toEqual([]);
      expect(lugarDaFalta(junta, { caminhoes: tres })).toEqual({
        ir: "pessoas",
        id: "c2",
        dica: FUNCIONA,
      });
      return junta.texto;
    };
    expect(uma("sem_encarregado")).toBe("Caminhão 2: falta escolher o encarregado.");
    expect(uma("sem_dirige", "sem_opera")).toBe(
      "Caminhão 2: falta escolher o motorista e o operador."
    );
    expect(uma("sem_dirige", "sem_opera", "sem_encarregado")).toBe(
      "Caminhão 2: falta escolher o motorista, o operador e o encarregado."
    );
  });

  it("sem falta de quem usa, não inventa aviso", () => {
    expect(faltasEmOrdem({ faltas: [], caminhoes: tres })).toEqual([]);
    expect(faltasEmOrdem({ faltas: [sem("sem_gestor")], caminhoes: [] })).toHaveLength(1);
  });

  it("com mais de um caminhão no checklist, diz onde marcar o eletricista", () => {
    const caminhoes = [cadastro.caminhoes[1], { ...cadastro.caminhoes[1], id: "c9" }];
    expect(lugar("sem_eletricista", { caminhoes })).toEqual({
      ir: "caminhoes",
      dica: "No caminhão dele, toque em Quem usa e marque a pessoa.",
    });
  });
});

describe("celulares", () => {
  it("o relógio só é problema acima de 2 minutos, que é quando o banco corrige", () => {
    for (const s of [null, 0, 120, -120]) expect(relogioErrado(s)).toBeNull();
    expect(relogioErrado(300)).toBe("Relógio atrasado 5 min");
    expect(relogioErrado(-3 * 86400)).toBe("Relógio adiantado 3 dias");
  });

  it("o recado do teste diz para quantos foi, e por que não foi", () => {
    const recado = (enviados, espera = false) => recadoDoTeste({ enviados, espera });
    expect(recado(1)).toBe("Mandado para 1 pessoa. Confira o WhatsApp dela.");
    expect(recado(2)).toBe("Mandado para 2 pessoas. Confira o WhatsApp delas.");
    expect(recado(0, true)).toBe("Já foi mandado um teste há pouco. Espere 5 minutos.");
    expect(recado(0)).toBe("Não foi para ninguém. Confira o WhatsApp do gestor, com o DDD.");
  });
});

describe("dias sem trabalho", () => {
  const dias = [
    { dia: "2026-12-25", trabalha: false, motivo: "feriado" },
    { dia: "2026-12-27", trabalha: true, motivo: null },
  ];
  // 24/12 é quinta, 25/12 é sexta, 26/12 é sábado e 27/12 é domingo
  it.each([
    ["2026-12-24", true, false, "Marcar como dia sem trabalho"],
    ["2026-12-25", false, null, "Voltar a dia de trabalho"],
    ["2026-12-26", false, true, "Marcar como dia de trabalho"],
    ["2026-12-27", true, null, "Voltar a dia sem trabalho"],
  ])("%s", (dia, trabalha, mandar, botao) => {
    expect(situacaoDoDia(dia, dias, [])).toEqual({ trabalha, mandar, botao });
  });

  it("feriado nacional já vem sem trabalho, e quem trabalha nele marca", () => {
    const doDia = (marcados) => situacaoDoDia("2027-01-01", marcados, ["2027-01-01"]);
    expect(doDia([])).toEqual({
      trabalha: false,
      mandar: true,
      botao: "Marcar como dia de trabalho",
    });
    expect(doDia([{ dia: "2027-01-01", trabalha: true }])).toEqual({
      trabalha: true,
      mandar: null,
      botao: "Voltar a dia sem trabalho",
    });
  });
});

describe("mês", () => {
  const c = {
    fora: null,
    feitos: 16,
    nao_terminados: 0,
    vistorias: 10,
    vistorias_eletricistas: 0,
    ferramentas_ruins: 0,
    problemas: 2,
    nao_defeito: 0,
    passou_da_data: 0,
    rodou: 0,
    telefone_negado: 0,
    horas_parado: {},
    abastecimentos: [],
    litros: null,
    media: null,
  };
  const mes = { dias_de_trabalho: 17, ate: "2026-12-23" };
  /** [valor, cor, detalhes] de um número. */
  const numero = (nome, caminhao, hoje = "2026-12-23", doMes = mes) => {
    const achado = numerosDoCaminhao({ ...c, ...caminhao }, doMes, hoje).find(([n]) => n === nome);
    return [...achado.slice(1, 3), achado[3].filter(Boolean)];
  };
  const destaques = (caminhao, hoje = "2026-12-23") =>
    numerosDoCaminhao({ ...c, ...caminhao }, mes, hoje)
      .filter(([, , cor]) => cor)
      .map(([nome, valor, cor]) => [nome, valor, cor]);

  it("anda de mês em mês, também na virada do ano", () => {
    expect(primeiroDia("2026-12-23")).toBe("2026-12-01");
    expect(outroMes("2026-12-01", 1)).toBe("2027-01-01");
    expect(outroMes("2027-01-01", -1)).toBe("2026-12-01");
    expect(outroMes("2026-01-01", 1)).toBe("2026-02-01");
    expect(outroMes("2026-03-01", -1)).toBe("2026-02-01");
  });

  it("o checklist de hoje ainda pode chegar: só avisa a partir do segundo que falta", () => {
    expect(destaques({})).toEqual([]);
    expect(destaques({ feitos: 15 })).toEqual([["Checklists", "15 de 17", "amarelo"]]);
    // mês que já acabou não espera mais nada
    expect(destaques({}, "2027-01-05")).toEqual([["Checklists", "16 de 17", "amarelo"]]);
  });

  it("checklist também no fim de semana não vira 18 de 17", () => {
    expect(numero("Checklists", { feitos: 18 })).toEqual([18, null, []]);
  });

  it("de quem saiu do checklist, foi desativado ou está sem uso, conta o que fez e não cobra os dias", () => {
    for (const fora of ["desativado", "fora", "sem_uso"]) {
      expect(numero("Checklists", { fora, feitos: 4 })).toEqual([4, null, []]);
      expect(numero("Ferramentas", { fora, vistorias: 1 })).toEqual(["1 dia", null, []]);
    }
  });

  it("mês sem nenhum dia de trabalho ainda não vira 0 de 0", () => {
    const vazio = { dias_de_trabalho: 0, ate: "2026-12-26" };
    expect(numero("Checklists", { feitos: 0 }, "2026-12-26", vazio)).toEqual([0, null, []]);
  });

  it("as ferramentas: em quantos dias conferiram, os eletricistas e as que ficaram ruins", () => {
    expect(numero("Ferramentas", { vistorias_eletricistas: 8, ferramentas_ruins: 1 })).toEqual([
      "10 de 17 dias",
      null,
      ["8 vistorias de eletricista", "1 ficou ruim"],
    ]);
  });

  it("o combustível: a média do mês, os litros, e a média que nenhum caminhão faz", () => {
    const abastecimentos = [{}];
    expect(numero("Combustível")).toEqual([0, null, []]);
    expect(numero("Combustível", { abastecimentos, litros: 1210.5, media: 3.42 })).toEqual([
      "3,4 km por litro",
      null,
      ["1.210,5 litros"],
    ]);
    expect(numero("Combustível", { abastecimentos, litros: 90 })).toEqual([
      "Sem média",
      null,
      ["90 litros"],
    ]);
    const [valor, cor, detalhes] = numero("Combustível", { abastecimentos, litros: 9, media: 40 });
    expect([valor, cor]).toEqual(["40 km por litro", "amarelo"]);
    expect(detalhes[1]).toMatch(/confira/i);
  });

  it("cada abastecimento em uma linha, e por que não tem média", () => {
    const a = { km: 45320, litros: 210.5, encheu: true, rodou: 720, media: 3.42 };
    expect(numerosDoAbastecimento(a)).toBe("KM 45.320 · 210,5 litros · 3,4 km por litro");
    expect(numerosDoAbastecimento({ ...a, encheu: false, media: null })).toBe(
      "KM 45.320 · 210,5 litros · sem média, o tanque não foi cheio"
    );
    expect(numerosDoAbastecimento({ ...a, km: null, litros: null, media: null })).toContain(
      "KM não informada · litros não informados · sem média"
    );
  });

  it("destaca o que é ruim; achar problema não é ruim", () => {
    expect(destaques({ nao_defeito: 1, ferramentas_ruins: 5 })).toEqual([]);
    expect(numero("Problemas", { nao_defeito: 2 })).toEqual([2, null, ["2 não eram defeito"]]);
    expect(numero("Checklists", { nao_terminados: 1 })).toEqual([
      "16 de 17",
      "amarelo",
      ["1 sem terminar"],
    ]);
    expect(destaques({ passou_da_data: 2, rodou: 3, telefone_negado: 1 })).toEqual([
      [
        "Alertas",
        "Rodou 3 vezes sem poder, 2 defeitos passaram da data, 1 liberação negada",
        "vermelho",
      ],
    ]);
    expect(numero("Alertas")).toEqual([0, null, []]);
  });

  it("tempo parado por parte do caminhão, só o que parou", () => {
    expect(destaques({ horas_parado: { munck: 1, caminhao: 1.5, escada: 0 } })).toEqual([
      ["Tempo parado", "Caminhão 1 h 30 min, munck ou cesto 1 h", "amarelo"],
    ]);
  });

  it("sabe qual caminhão não tem nenhum registro no mês", () => {
    const vazio = { ...c, feitos: 0, vistorias: 0, problemas: 0 };
    expect(semNada(vazio)).toBe(true);
    expect(semNada(c)).toBe(false);
    for (const algo of [
      { horas_parado: { escada: 3 } },
      { vistorias: 1 },
      { ferramentas_ruins: 1 },
      { abastecimentos: [{}] },
    ])
      expect(semNada({ ...vazio, ...algo })).toBe(false);
  });

  it("checklist feito em menos de 1 minuto pede atenção", () => {
    expect(numerosDaPessoa({ feitos: 3, minutos: 0.4, problemas: 0 })).toEqual([
      ["Checklists", 3, null],
      ["Costuma levar", "menos de 1 min", "amarelo"],
      ["Problemas vistos", 0, null],
    ]);
    expect(numerosDaPessoa({ feitos: 1, minutos: 5, problemas: 2 })[1]).toEqual([
      "Costuma levar",
      "5 min",
      null,
    ]);
  });

  it.each([
    [0.4, "menos de 1 min"],
    [59.4, "59 min"],
    [59.6, "1 h"],
    [90, "1 h 30 min"],
    [15.2 * 60, "15 h"],
    [48 * 60, "2 dias"],
    [61 * 60, "3 dias"],
  ])("%s minutos: %s", (minutos, texto) => {
    expect(duracao(minutos)).toBe(texto);
  });
});

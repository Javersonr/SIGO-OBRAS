import React from "react";
import { afterAll, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

// Sem DOM, efeito não roda e janela do Radix não desenha: a leitura vira direta, e a folha vira uma seção.
const banco = vi.hoisted(() => ({ checklist: null, problema: null, vistoria: null }));
vi.stubGlobal("window", { self: 1, top: 1 }); // lib/utils olha se está num iframe
afterAll(() => vi.unstubAllGlobals());
vi.mock("@/api/sigoClient", () => ({ sigo: {}, supabase: null, resolveStorageUrl: vi.fn() }));
vi.mock("@/lib/caminhoes/dados", () => ({
  verChecklist: () => banco.checklist,
  verProblema: () => banco.problema,
  verVistoria: () => banco.vistoria,
}));
vi.mock("./comum", async (original) => ({
  ...(await original()),
  useDados: (ler) => ({ dados: ler(), erro: null, carregando: false, recarregar: vi.fn() }),
}));
vi.mock("@/components/ui/sheet-modal", () => ({
  default: ({ title, children }) => (
    <section>
      <h2>{title}</h2>
      {children}
    </section>
  ),
}));

const { default: Hoje, Dia } = await import("./Hoje");
const { default: ChecklistDetalhe } = await import("./ChecklistDetalhe");
const { default: VistoriaDetalhe } = await import("./VistoriaDetalhe");
const { default: Abastecimento, Acerto } = await import("./Abastecimento");
const { default: Irregular, Pergunta } = await import("./Irregular");
const { default: Problema, Decisao } = await import("./Problema");
const { default: Conserto } = await import("./Conserto");

const HOJE = "2026-12-23";
const as = (hora) => `${HOJE}T${hora}:00-03:00`;
const nada = () => {};
const html = (tela) => renderToStaticMarkup(tela);
/** Só o que a pessoa lê. */
const texto = (tela) =>
  html(tela)
    .replace(/<[^>]+>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .replace(/ ([.,:])/g, "$1");
const TRAVADO = 'disabled=""';
const botao = (tela, rotulo) =>
  html(tela)
    .split("<button")
    .slice(1)
    .find((b) => b.includes(rotulo));

const checklist = (extra) => ({
  id: "k1",
  parte: "motorista",
  terminado: true,
  resposta: "pode_sair",
  por: "João Motorista",
  inicio: as("07:00"),
  fim: as("07:08"),
  chegou_em: as("07:09"),
  km: 84562,
  km_ia: 84562,
  relogio_s: 2,
  fotos: 13,
  fotos_chegaram: 13,
  fotos_sem: 0,
  ...extra,
});
const vistoria = (extra) => ({
  id: "v1",
  de: "caminhao",
  funcionario_id: "f1",
  por: "Ana da Turma",
  inicio: as("07:10"),
  fim: as("07:20"),
  terminado: true,
  total: 80,
  boas: 80,
  faltando: 0,
  quebradas: 0,
  sem_resposta: 0,
  fotos: 80,
  fotos_chegaram: 80,
  ...extra,
});
const ferramentas = (extra) => ({
  total: 80,
  abertas: 0,
  eletricistas: [],
  vistorias: [vistoria()],
  ...extra,
});
const SEM_VISTORIA = ferramentas({ vistorias: [] });
const abastecimento = (extra) => ({
  id: "a1",
  em: as("07:05"),
  por: "João Motorista",
  km: 84562,
  litros: 108.4,
  litros_ia: 108.4,
  encheu: true,
  rodou: 368.6,
  gastou: 108.4,
  media: 3.4,
  media_dita: 3.4,
  arquivos: [{ id: "c", ponto: "comprovante", n: 1, ref: null }],
  ...extra,
});
const caminhao = (extra) => ({
  id: "c1",
  apelido: "Caminhão 1",
  placa: "AAA1A11",
  tem_munck: true,
  munck_nome: "munck",
  sem_uso: false,
  checklists: [
    checklist(),
    checklist({ id: "k2", parte: "operador", por: "Pedro Operador", fim: as("07:04") }),
  ],
  abastecimentos: [],
  ferramentas: ferramentas(),
  parado: [],
  ...extra,
});
const painel = (caminhoes, extra) => ({
  dia: HOJE,
  hoje: HOJE,
  trabalha: true,
  posso_editar: true,
  caminhoes,
  ...extra,
});
const problema = (extra) => ({
  id: "p1",
  caminhao_id: "c1",
  caminhao: "Caminhão 1",
  titulo: "Óleo e mangueiras",
  texto: "Vazando",
  area: "munck",
  area_nome: "munck",
  origem: "checklist",
  so_corretiva: true,
  situacao: "decidir",
  parado: true,
  parou_em: as("07:06"),
  visto_por: "João Motorista",
  visto_em: as("07:06"),
  dia: HOJE,
  avisos: 1,
  arquivos: [],
  ...extra,
});
const leve = (extra) =>
  problema({
    id: "p2",
    titulo: "Faróis, lanternas e luz de ré",
    texto: "Farol queimado",
    area: "caminhao",
    area_nome: "caminhão",
    so_corretiva: false,
    parado: false,
    ...extra,
  });

describe("Hoje", () => {
  const dia = (p, problemas = []) =>
    texto(<Dia painel={p} problemas={problemas} abrir={nada} irPara={nada} />);

  it("um caminhão em dia: a resposta, quem, a hora, as fotos, o munck, as ferramentas e a KM", () => {
    const t = dia(painel([caminhao()]));
    for (const dito of [
      "Caminhão 1 AAA1A11 Pode sair",
      "Checklist do motorista Pode sair João Motorista, às 7:08 13 fotos",
      "Munck Conferido Pedro Operador, às 7:04",
      "Ferramentas do caminhão Tudo certo Ana da Turma, às 7:20 80 fotos",
      "KM 84.562",
    ])
      expect(t).toContain(dito);
    expect(t).not.toMatch(/Ver em Irregular|eletricista|Abastecimento/);
  });

  it("o que não chegou não vira certo: checklist, munck, ferramentas e fotos que ficaram no celular", () => {
    const t = dia(painel([caminhao({ checklists: [], ferramentas: SEM_VISTORIA })]));
    expect(t).toContain("Falta o checklist");
    expect(t).toContain("Checklist do motorista Não chegou, pode estar sem internet");
    expect(t).toContain("Munck Não chegou KM Não chegou Ferramentas do caminhão Não chegou");
    const cesto = caminhao({ checklists: [checklist()], munck_nome: "munck e cesto" });
    expect(dia(painel([cesto]))).toContain("Falta conferir o munck com cesto");
    const parte = checklist({ fotos_chegaram: 9, opera_tambem: true });
    expect(dia(painel([caminhao({ checklists: [parte] })]))).toContain(
      "9 de 13 fotos chegaram, o resto está no celular"
    );
  });

  it("caminhão sem munck não fala de munck, e sem lista de ferramentas não fala delas", () => {
    expect(dia(painel([caminhao({ tem_munck: false })]))).not.toMatch(/munck/i);
    const semLista = ferramentas({ total: 0, vistorias: [] });
    expect(dia(painel([caminhao({ ferramentas: semLista })]))).not.toMatch(/ferramenta/i);
  });

  it("ferramenta que falta não segura o caminhão, mas leva a Irregular", () => {
    const ruins = vistoria({ boas: 77, faltando: 2, quebradas: 1, fotos_chegaram: 71 });
    const f = ferramentas({ abertas: 3, vistorias: [ruins] });
    const t = dia(painel([caminhao({ ferramentas: f })]));
    expect(t).toContain("Caminhão 1 AAA1A11 Pode sair");
    expect(t).toContain(
      "Faltam 2, 1 com defeito Ana da Turma, às 7:20 71 de 80 fotos chegaram, o resto está no celular"
    );
    expect(t).toContain(
      "Falta resolver 3 ferramentas que faltam ou estão com defeito Ver em Irregular"
    );
    const uma = dia(painel([caminhao({ ferramentas: ferramentas({ abertas: 1 }) })]));
    expect(uma).toContain("Falta resolver 1 ferramenta que falta ou está com defeito");
  });

  it("vistoria começada e não terminada: diz até onde foi, e o caminhão fica devendo", () => {
    const metade = vistoria({ terminado: false, fim: null, sem_resposta: 68, faltando: 1 });
    const t = dia(painel([caminhao({ ferramentas: ferramentas({ vistorias: [metade] }) })]));
    expect(t).toContain("Caminhão 1 AAA1A11 Falta a vistoria das ferramentas");
    expect(t).toContain("Não terminou Conferiu 12 de 80, falta 1 Ana da Turma, às 7:10");
  });

  it("os eletricistas pelo nome: quem já fez e quem falta; a vistoria refeita não se perde", () => {
    const dele = (extra) => vistoria({ de: "eletricista", funcionario_id: "e1", ...extra });
    const cedo = dele({ id: "v2", por: "Davi", fim: as("06:50"), faltando: 1, fotos: 0 });
    const f = ferramentas({
      eletricistas: [
        { id: "e1", nome: "Davi" },
        { id: "e2", nome: "Léo" },
      ],
      vistorias: [cedo, vistoria(), dele({ id: "v3", por: "Davi", fotos: 0 })],
    });
    const t = dia(painel([caminhao({ ferramentas: f })]));
    expect(t).toContain("Falta a vistoria de 1 eletricista");
    expect(t).toContain(
      "Ferramentas dos eletricistas Davi Tudo certo Às 7:20 Léo Não chegou Outra vistoria de Davi, às 6:50: Falta 1"
    );
  });

  it("o abastecimento do dia aparece no caminhão", () => {
    const t = dia(painel([caminhao({ abastecimentos: [abastecimento()] })]));
    expect(t).toContain("Abastecimento 108,4 litros, KM 84.562 3,4 km por litro");
  });

  it("parado: diz o quê e leva a Irregular", () => {
    const pneu = problema({ titulo: "Pneus e porcas", texto: "Careca", area: "caminhao" });
    const parado = { ...pneu, area_nome: "caminhão" };
    const c = caminhao({ parado: [parado], checklists: [checklist({ resposta: "nao_saia" })] });
    const t = dia(painel([c]), [parado, leve({ caminhao_id: "c9", texto: "de outro" })]);
    expect(t).toContain("Caminhão 1 AAA1A11 Não sair");
    expect(t).toContain("Caminhão parado Pneus e porcas: Careca Ver em Irregular");
    expect(t).not.toContain("de outro");
  });

  it("dia passado: vale a resposta daquele dia, e nada do que está parado agora", () => {
    const agora = problema();
    const f = { ...SEM_VISTORIA, abertas: 2 };
    const c = caminhao({ parado: [agora], checklists: [], ferramentas: f });
    const t = dia(painel([c], { dia: "2026-12-22" }), [agora]);
    expect(t).toContain("Checklist do motorista Não chegou Munck Não chegou");
    expect(t).not.toMatch(/parado|Vazando|Irregular|sem internet|Falta/);
  });

  it("antes de ligar: uma frase no alto, e em cinza o que não tem registro", () => {
    const antes = { dia: "2026-12-21", ligado_em: "2026-12-22" };
    const vazio = caminhao({ checklists: [], ferramentas: SEM_VISTORIA });
    const outro = { ...vazio, id: "c2", apelido: "Caminhão 2", placa: "BBB2B22" };
    // domingo e na oficina também: o motivo é um só, o do alto
    const oficina = { sem_uso: true, sem_uso_motivo: "Na oficina", sem_uso_desde: "2026-12-20" };
    const domingo = { ...antes, trabalha: false };
    for (const p of [
      painel([vazio, outro], antes),
      painel([{ ...vazio, ...oficina }, outro], domingo),
    ])
      expect(dia(p)).toBe(
        " O checklist ainda não estava ligado neste dia. " +
          "Caminhão 1 AAA1A11 Sem registro Caminhão 2 BBB2B22 Sem registro "
      );
    // o que veio naquele dia aparece normal, e a caixa vazia não cobra ninguém
    const f = { ...SEM_VISTORIA, eletricistas: [{ id: "e1", nome: "Davi" }] };
    const c = caminhao({ checklists: [checklist({ km: null })], ferramentas: f });
    const veio = <Dia painel={painel([c], antes)} problemas={[]} abrir={nada} irPara={nada} />;
    expect(texto(veio)).toContain(
      "Checklist do motorista Pode sair João Motorista, às 7:08 13 fotos Munck Sem registro KM Sem registro Ferramentas do caminhão Sem registro Ferramentas dos eletricistas Davi Sem registro"
    );
    expect(html(veio).match(/bg-slate-100 [^>]*>(?:<svg.*?<\/svg>)?Sem registro/g)).toHaveLength(4);
    // no dia em que ligou, depois dele e sem a data, é como sempre foi
    for (const ligado_em of [antes.dia, "2026-12-01", null, undefined]) {
      const t = dia(painel([vazio], { ...antes, ligado_em }));
      expect(t).toContain("Checklist do motorista Não chegou Munck Não chegou KM Não chegou");
      expect(t).not.toMatch(/ligado|Sem registro/);
    }
  });

  it("dia sem trabalho e caminhão sem uso ficam em cinza, com o motivo e sem cobrar nada", () => {
    const vazio = { checklists: [], ferramentas: SEM_VISTORIA };
    const domingo = { dia: "2026-12-20", trabalha: false };
    expect(dia(painel([caminhao(vazio)], domingo))).toMatch(/Sem trabalho Domingo $/);
    const feriado = { trabalha: false, motivo_dia: "Feriado da cidade" };
    expect(dia(painel([caminhao(vazio)], feriado))).toMatch(/Sem trabalho Feriado da cidade $/);
    const oficina = { sem_uso: true, sem_uso_motivo: "Na oficina", sem_uso_desde: "2026-12-21" };
    expect(dia(painel([caminhao({ ...vazio, ...oficina })]))).toMatch(
      /Sem uso Na oficina, desde 21\/12\/2026 $/
    );
    // fez o checklist, ou só a vistoria, mesmo assim: aparece
    expect(dia(painel([caminhao()], domingo))).toContain("João Motorista");
    expect(dia(painel([caminhao({ checklists: [] })], domingo))).toContain("Ana da Turma");
  });

  it("avisa o que o gestor precisa saber, e não esconde o checklist refeito", () => {
    const refeito = [
      checklist({ id: "a", resposta: "nao_saia", fim: as("06:50") }),
      checklist({ id: "b", fora_da_lista: true, km_ia: 84526, celular_de: "Pedro Operador" }),
    ];
    const t = dia(painel([caminhao({ checklists: refeito })]));
    expect(t).toContain("João Motorista, no celular de Pedro Operador, às 7:08");
    expect(t).toContain("Quem fez não está na lista");
    expect(t).toContain("KM digitada 84.562, mas na foto a IA leu 84.526");
    expect(t).toContain("Outro, às 6:50: Não sair");
  });

  it("os refeitos do dia ficam juntos, com espaço entre um e outro", () => {
    const refeitos = ["06:50", "06:55", "07:08"].map((h) => checklist({ id: h, fim: as(h) }));
    const c = caminhao({ checklists: refeitos });
    const tela = <Dia painel={painel([c])} problemas={[]} abrir={nada} irPara={nada} />;
    const [grupo] = html(tela).split('<div class="flex flex-wrap gap-2">').at(-1).split("</div>");
    expect(grupo.match(/Outro, às 6:5[05]/g)).toHaveLength(2);
    // sem refeito, sem caixa vazia
    const soUm = <Dia painel={painel([caminhao()])} problemas={[]} abrir={nada} irPara={nada} />;
    expect(html(soUm)).not.toContain('<div class="flex flex-wrap gap-2">');
  });

  it("CPF que não é o do cadastro aparece ao lado de quem fez; sem CPF para comparar, nada", () => {
    const com = (cpf_confere) =>
      dia(
        painel([
          caminhao({
            checklists: [checklist({ cpf_confere, opera_tambem: true })],
            ferramentas: ferramentas({ vistorias: [vistoria({ cpf_confere })] }),
          }),
        ])
      );
    expect(com(false)).toContain("João Motorista, às 7:08 CPF não confere");
    expect(com(false)).toContain("Ana da Turma, às 7:20 CPF não confere");
    expect(com(false)).not.toContain("CPF digitado"); // de quem ele é, só com o registro aberto
    for (const cpf of [true, null, undefined]) expect(com(cpf)).not.toContain("CPF");
    const doEletricista = vistoria({ de: "eletricista", funcionario_id: "e1", cpf_confere: false });
    const f = ferramentas({
      eletricistas: [{ id: "e1", nome: "Davi" }],
      vistorias: [vistoria(), doEletricista],
    });
    expect(dia(painel([caminhao({ ferramentas: f })]))).toContain(
      "Davi Tudo certo Às 7:20 CPF não confere"
    );
  });

  it("abre em hoje e não passa de hoje; sem caminhão, manda ao Cadastro", () => {
    const tela = (
      <Hoje empresaId="e1" painel={painel([])} irregular={{ problemas: [] }} irPara={nada} />
    );
    expect(texto(tela)).toContain("Hoje 23/12/2026");
    expect(texto(tela)).toContain("Nenhum caminhão no checklist");
    expect(botao(tela, "Próximo dia")).toContain(TRAVADO);
    expect(botao(tela, "Dia anterior")).not.toContain(TRAVADO);
  });
});

describe("o abastecimento", () => {
  const tela = (extra, edita = true) => (
    <Abastecimento a={abastecimento(extra)} hoje={HOJE} edita={edita} aoAcertar={nada} />
  );
  const t = (...args) => texto(tela(...args));

  it("litros, KM, média, quem, e a foto do comprovante", () => {
    expect(t()).toContain(
      "108,4 litros, KM 84.562 3,4 km por litro, em 368,6 km desde a última vez que encheu João Motorista, hoje às 7:05"
    );
    expect(t()).toContain("Ainda não chegou do celular Comprovante");
  });

  it("sem média, diz por quê; sem os litros, diz o que o motorista respondeu", () => {
    const sem = { media: null, media_dita: null };
    expect(t({ ...sem, encheu: false })).toContain("Sem média: o tanque não foi cheio.");
    expect(t({ ...sem, rodou: null })).toContain(
      "Sem média: é o primeiro abastecimento com o tanque cheio."
    );
    const semLitros = t({ ...sem, litros: null, litros_motivo: "Não saiu na nota" });
    expect(semLitros).toContain("KM 84.562, sem os litros: Não saiu na nota");
    expect(semLitros).toContain("Sem média: faltam os litros.");
  });

  it("mostra quem acertou e a média que o motorista tinha visto", () => {
    expect(t({ acertado_por: "Rita da Segurança", media_dita: 4.1 })).toContain(
      "Acertado por Rita da Segurança. No celular, o motorista viu 4,1 km por litro."
    );
    expect(t({ litros: 180.4 })).toContain("Litros digitados 180,4, mas na foto a IA leu 108,4");
  });

  it("só quem edita tem o botão Acertar", () => {
    expect(t()).toContain("Acertar");
    expect(t({}, false)).not.toContain("Acertar");
  });

  it("acertar já vem com os números do motorista, e pede os que faltam", () => {
    const acerto = (extra) => (
      <Acerto a={abastecimento(extra)} hoje={HOJE} aoAcertar={nada} aoFechar={nada} />
    );
    expect(html(acerto())).toContain('value="84.562"');
    expect(html(acerto())).toContain('value="108,4"');
    expect(texto(acerto())).toContain("Encheu o tanque? Encheu Não encheu");
    expect(texto(acerto())).toContain(
      "Fica com 108,4 litros na KM 84.562, com o tanque cheio. A média se refaz sozinha."
    );
    expect(botao(acerto(), "Salvar")).not.toContain(TRAVADO);
    expect(texto(acerto({ litros: null }))).toContain("Escreva os litros do comprovante");
    expect(botao(acerto({ litros: null }), "Salvar")).toContain(TRAVADO);
  });
});

describe("a vistoria das ferramentas inteira", () => {
  const item = (ferramenta_id, nome, resposta, extra) => ({
    ferramenta_id,
    nome,
    resposta,
    quantidade: 1,
    faltam: null,
    texto: null,
    foto_ref: null,
    ...extra,
  });
  const foto = (ponto, extra) => ({ id: `foto ${ponto}`, ponto, n: 1, ref: null, ...extra });
  const abrir = (extra) => {
    banco.vistoria = {
      id: "v1",
      caminhao: "Caminhão 1",
      de: "caminhao",
      feito_por_nome: "Ana da Turma",
      celular_de_nome: "João Motorista",
      inicio: as("07:10"),
      fim: as("07:20"),
      terminado: true,
      itens: [
        item("f1", "Alicate", "boa", { foto_ref: "inspecoes/alicate.jpg" }),
        item("f2", "Cones", "falta", {
          quantidade: 20,
          faltam: 3,
          texto: "Ficou na obra",
          foto_ref: "inspecoes/cones.jpg",
        }),
        item("f3", "Escada", "boa", { foto_ref: "inspecoes/escada.jpg" }),
        item("f4", "Trena", "quebrada"),
      ],
      arquivos: [foto("f1"), foto("f2", { motivo: "Está escuro" }), foto("audio:f2")],
      ...extra,
    };
    return texto(<VistoriaDetalhe id="v1" hoje={HOJE} aoFechar={nada} />);
  };

  it("no alto o que faltou ou está com defeito; depois as outras, cada uma com a foto do dia e a cadastrada", () => {
    const t = abrir();
    expect(t).toContain(
      "Ferramentas do caminhão Caminhão 1 · Ana da Turma, no celular de João Motorista, hoje às 7:20"
    );
    expect(t).toContain("Falta 1, 1 com defeito O que faltou ou está com defeito (2)");
    expect(t).toContain(
      "Cones (20) Ficou na obra Faltam 3 de 20 Está escuro Foto do dia Foto cadastrada Ainda não chegou do celular Áudio Trena Com defeito As outras ferramentas (2) Alicate Boa Ainda não chegou do celular Foto do dia Foto cadastrada Escada Boa"
    );
    // boa e sem foto do dia: não há o que comparar
    expect(t).toMatch(/Escada Boa $/);
  });

  it("o CPF que não confere aparece ao lado de quem fez, e diz de quem ele é", () => {
    const cpf_de = "Pedro Operador";
    expect(abrir({ cpf_confere: false, cpf_de })).toContain(
      "hoje às 7:20 CPF não confere O CPF digitado é de Pedro Operador. Falta 1"
    );
    expect(abrir({ cpf_confere: false, cpf_de: null })).toContain(
      "hoje às 7:20 CPF não confere O CPF digitado não está no cadastro. Falta 1"
    );
    for (const cpf_confere of [true, null]) expect(abrir({ cpf_confere })).not.toContain("CPF");
  });

  it("tudo certo, e a que não terminou", () => {
    const boas = [item("f1", "Alicate", "boa"), item("f3", "Escada", "boa")];
    expect(abrir({ itens: boas, arquivos: [], de: "eletricista" })).toMatch(
      /Ferramentas do eletricista .*Tudo certo Todas as ferramentas \(2\)/
    );
    const metade = abrir({
      itens: [boas[0], item("f3", "Escada", "sem_resposta")],
      arquivos: [],
      terminado: false,
      fim: null,
    });
    expect(metade).toContain("Não terminou Conferiu 1 de 2");
    expect(metade).toContain("Escada Sem resposta");
  });
});

describe("o checklist inteiro", () => {
  it("o ruim no alto, as fotos pelo nome, o que não deu para tirar e o áudio", () => {
    banco.checklist = {
      id: "k1",
      parte: "motorista",
      caminhao_id: "c1",
      caminhao: "Caminhão 1",
      terminado: true,
      resposta: "nao_saia",
      feito_por_nome: "João Motorista",
      celular_de_nome: null,
      inicio: as("07:00"),
      fim: as("07:08"),
      km: 84562,
      km_ia: 84526,
      diferenca_relogio_s: 4000,
      itens: [
        { chave: "freio", pergunta: "Freio: pedal firme", resposta: "ok" },
        { chave: "pneus", pergunta: "Pneus: cheios", resposta: "problema", texto: "Careca" },
        {
          chave: "cintos",
          pergunta: "Cintos: travando",
          resposta: "ok",
          trocou: true,
          texto: "Rasgado",
        },
        { chave: "tacografo", pergunta: "Tacógrafo: marcando", resposta: "sem_resposta" },
      ],
      arquivos: [
        { id: "1", ponto: "audio", n: 1, ref: null },
        { id: "2", ponto: "item:cintos", n: 1, ref: null },
        { id: "3", ponto: "km", n: 1, ref: null },
        { id: "4", ponto: "pneus", n: 1, ref: null, motivo: "Está escuro" },
        { id: "6", ponto: "dano:pneus", n: 2, ref: null },
      ],
    };
    const abrir = () =>
      texto(
        <ChecklistDetalhe
          id="k1"
          painel={painel([caminhao({ munck_nome: "munck e cesto" })])}
          aoAcertar={nada}
          aoFechar={nada}
        />
      );
    const t = abrir();
    expect(t).toContain("Caminhão 1: checklist do motorista");
    expect(t).toContain("João Motorista, hoje às 7:08");
    expect(t).not.toContain("CPF");
    expect(t).toContain("Não sair");
    expect(t).toContain("KM 84.562");
    expect(t).toContain("KM digitada 84.562, mas na foto a IA leu 84.526");
    expect(t).toContain("Relógio do celular errado");
    expect(t).toContain("Estava ruim Pneus: Careca");
    expect(t).toContain("Trocado na hora Cintos: Rasgado");
    expect(t).toContain("Está escuro Pneus");
    expect(t).toContain("Ainda não chegou do celular KM no painel");
    expect(t).toContain("Áudio");
    expect(t).toMatch(/Freio: pedal firme Bom Pneus: cheios Ruim .*marcando Sem resposta/);
    const ordem = [
      "Estava ruim",
      "KM no painel",
      "Está escuro Pneus",
      "Pneus, de perto",
      "Cintos, consertado na hora",
      "Todas as perguntas",
    ].map((x) => t.indexOf(x));
    expect([...ordem].sort((a, b) => a - b)).toEqual(ordem);
    expect(t).not.toContain("Abastecimento");

    // o abastecimento daquele checklist, com o comprovante uma vez só
    const nota = { id: "5", ponto: "comprovante", n: 1, ref: null };
    banco.checklist.arquivos.push(nota);
    banco.checklist.abastecimento = abastecimento({ arquivos: [nota] });
    expect(abrir()).toContain("Abastecimento 108,4 litros, KM 84.562");
    expect(abrir().split("Comprovante")).toHaveLength(2);

    // o nome do equipamento vem do painel
    banco.checklist.resposta = "sem_munck";
    expect(abrir()).toContain("Pode sair, sem o munck com cesto");

    banco.checklist.cpf_confere = false;
    expect(abrir()).toContain(
      "João Motorista, hoje às 7:08 CPF não confere O CPF digitado não está no cadastro. Pode sair"
    );
    banco.checklist.cpf_de = "Pedro Operador";
    expect(abrir()).toContain(
      "João Motorista, hoje às 7:08 CPF não confere O CPF digitado é de Pedro Operador. Pode sair"
    );
  });
});

const irregular = (extra) => ({
  hoje: HOJE,
  eu_decido: true,
  gestor: "Gil Gestor",
  substituto: "Sara Substituta",
  meu_email: "gestor@um.test",
  posso_editar: true,
  problemas: [],
  ferramentas: [],
  ferramentas_resolvidas: [],
  trocados: [],
  separados: [],
  resolvidos: [],
  ...extra,
});

describe("Irregular", () => {
  const tela = (extra) => (
    <Irregular painel={painel([caminhao()])} irregular={irregular(extra)} recarregar={nada} />
  );
  const GRUPOS = [
    "Para decidir",
    "Liberado por telefone",
    "Em conserto",
    "Programadas",
    "Ferramentas que faltam ou estão com defeito",
    "Trocado na hora",
    "Registros separados",
    "Resolvidos nos últimos 7 dias",
    "Ferramentas resolvidas nos últimos 7 dias",
  ];
  const ferramenta = (extra) => ({
    id: "q1",
    caminhao_id: "c1",
    caminhao: "Caminhão 1",
    de: "caminhao",
    ferramenta_id: "f2",
    ferramenta: "Cones",
    foto_ref: "inspecoes/cones.jpg",
    quem: null,
    tipo: "falta",
    faltam: 3,
    texto: "Ficou na obra",
    por: "Ana da Turma",
    em: "2026-12-20T07:20:00-03:00",
    visto_em: as("07:20"),
    dias: 3,
    arquivos: [{ id: "f", ponto: "f2", n: 1, ref: null, motivo: "Está escuro" }],
    ...extra,
  });
  const separado = {
    id: "s1",
    tipo: "problema",
    motivo: "celular_cancelado",
    chegou_em: as("08:00"),
    celular_de: "João Motorista",
    cancelado_em: as("07:30"),
    cancelado_motivo: "perdeu o celular",
    caminhao: "Caminhão 1",
    dados: { caminhao_id: "c1", item: "freio", texto: "Não segura", feito_em: as("07:50") },
    itens_ruins: [{ chave: "freio", nome: "Freio" }],
    arquivos: [],
  };
  const telefone = {
    disse: "consertado",
    quem: "Gil Gestor",
    quem_email: "gestor@um.test",
    anotado_por: "João Motorista",
    em: as("08:10"),
  };

  it("sem nada, diz que está tudo em dia, sem grupo vazio", () => {
    const t = texto(tela());
    expect(t).toContain("Está tudo em dia");
    for (const grupo of GRUPOS) expect(t).not.toContain(grupo);
  });

  it("os grupos na ordem combinada, com o que cada um precisa dizer", () => {
    const decidido = { decidido_por: "Gil Gestor", decidido_em: as("09:00") };
    const t = texto(
      tela({
        problemas: [
          leve({
            id: "4",
            situacao: "programada",
            data_limite: "2026-12-24",
            vence_amanha: true,
            ...decidido,
          }),
          leve({ id: "5", situacao: "programada", data_limite: "2026-12-20", vencida: true }),
          problema({ id: "3", situacao: "conserto", quem_conserta: "oficina", ...decidido }),
          problema({ id: "2", situacao: "confirmar_telefone", parado: false, telefone }),
          problema({ id: "1", avisos: 3 }),
        ],
        ferramentas: [ferramenta()],
        ferramentas_resolvidas: [
          {
            id: "q0",
            caminhao: "Caminhão 2",
            ferramenta: "Trena",
            tipo: "quebrada",
            como: "chegou_outra",
            texto: null,
            por: "Rita da Segurança",
            resolvido_em: as("09:30"),
          },
        ],
        trocados: [
          {
            caminhao: "Caminhão 1",
            pergunta: "Pneus e porcas",
            texto: "Careca",
            por: "João Motorista",
            em: as("07:08"),
            checklist_id: "k1",
            ainda_aberto: true,
            arquivos: [],
          },
        ],
        separados: [separado],
        resolvidos: [
          leve({ id: "6", situacao: "fechado", fechado_como: "nao_defeito", ...decidido }),
        ],
      })
    );
    const lugar = GRUPOS.map((g) => t.indexOf(g));
    expect(lugar.every((i) => i >= 0)).toBe(true);
    expect([...lugar].sort((a, b) => a - b)).toEqual(lugar);
    for (const dito of [
      "Óleo e mangueiras: Vazando",
      "Munck parado",
      "Avisaram de novo 2 vezes",
      "Gil Gestor disse por telefone que já consertou. Quem anotou: João Motorista, hoje às 8:10.",
      "Corretiva: Oficina de fora. Decidido por Gil Gestor, hoje às 9:00.",
      "Caminhão 1 Cones Faltam 3 Ficou na obra Há 3 dias Quem avisou: Ana da Turma, hoje às 7:20 Está escuro Foto do dia Foto cadastrada Resolver",
      "Pneus e porcas: Careca O defeito continua aberto Caminhão 1",
      "Ver o checklist",
      "Defeito Freio: Não segura Caminhão 1 João Motorista, hoje às 7:50",
      "perdeu o celular",
      "Caminhão 2, Trena: Chegou outra. Rita da Segurança, hoje às 9:30",
      "Vale",
      "Arquivar",
    ])
      expect(t).toContain(dito);
    expect(t.indexOf("Venceu em 20/12/2026")).toBeLessThan(t.indexOf("Vence amanhã"));
  });

  it("as ferramentas ruins juntas por caminhão, a do eletricista com o nome dele", () => {
    const t = texto(
      tela({
        ferramentas: [
          ferramenta({ caminhao_id: "c2", caminhao: "Caminhão 2" }),
          ferramenta({ id: "q2", tipo: "quebrada", ferramenta: "Alicate", quem: "Davi", dias: 0 }),
          ferramenta({ id: "q3", ferramenta: "Escada" }),
        ],
      })
    );
    expect(t).toContain(
      "Ferramentas que faltam ou estão com defeito (3) Caminhão 1 Alicate Com defeito"
    );
    expect(t).toContain("Desde hoje É do eletricista Davi");
    expect(t.match(/Caminhão 1/g)).toHaveLength(1);
    expect(t.indexOf("Escada")).toBeLessThan(t.indexOf("Caminhão 2 Cones"));
    expect(t).not.toContain("Está tudo em dia");
  });

  it("quem só olha vê as ferramentas ruins, sem o botão Resolver", () => {
    const t = texto(tela({ posso_editar: false, ferramentas: [ferramenta()] }));
    expect(t).toContain("Cones");
    expect(t).not.toContain("Resolver");
  });

  it("defeito trocado na hora e já fechado não diz que continua aberto", () => {
    const trocado = { caminhao: "Caminhão 1", pergunta: "Freio", por: "João", em: as("07:08") };
    const t = texto(tela({ trocados: [{ ...trocado, checklist_id: "k1", arquivos: [] }] }));
    expect(t).toContain("Freio");
    expect(t).not.toContain("continua aberto");
  });

  it("o registro que não foi entendido só tem tentar de novo e arquivar, mesmo torto", () => {
    const torto = { ...separado, tipo: "invencao", motivo: "nao_entendido", dados: null };
    const t = texto(tela({ separados: [{ ...torto, erro: "tipo de registro desconhecido" }] }));
    expect(t).toContain("tipo de registro desconhecido");
    expect(t).toContain("Tentar de novo");
    expect(t).toContain("Arquivar");
    expect(t).not.toMatch(/\bVale\b/);
  });

  it("quem não decide vê tudo, lê quem decide e não tem botão de registro separado", () => {
    const t = texto(tela({ eu_decido: false, problemas: [problema()], separados: [separado] }));
    expect(t).toContain("Quem decide é Gil Gestor ou Sara Substituta");
    expect(t).toContain("Vazando");
    expect(t).toContain("Não segura");
    expect(t).not.toContain("Arquivar");
  });

  it("sem gestor cadastrado, manda completar o Cadastro", () => {
    const t = texto(tela({ eu_decido: false, gestor: null, substituto: null }));
    expect(t).toContain("Complete o Cadastro");
  });

  it("resolver pergunta como, com texto livre; o motivo escrito é obrigatório nos outros", () => {
    const pergunta = (extra) => (
      <Pergunta
        titulo="Título"
        pergunta="Por quê?"
        resumo={() => "O que acontece."}
        rotulo="Gravar"
        aoFechar={nada}
        {...extra}
      />
    );
    const opcoes = { a: "Chegou outra", b: "Consertou" };
    expect(texto(pergunta({ opcoes }))).toContain(
      "Chegou outra Consertou Por quê? Escolha como foi resolvido. Gravar"
    );
    expect(botao(pergunta({ opcoes }), "Gravar")).toContain(TRAVADO);
    expect(texto(pergunta())).toContain("Por quê? Escreva o motivo. Gravar");
    expect(botao(pergunta(), "Gravar")).toContain(TRAVADO);
  });
});

describe("Problema", () => {
  const abrir = (p, extra) => {
    banco.problema = { eu_decido: true, iguais: [], historico: [], ...p };
    return (
      <Problema
        aberto={p}
        irregular={irregular({ problemas: [p], ...extra })}
        recarregar={nada}
        aoFechar={nada}
      />
    );
  };

  it("diz o que é, quem viu, desde quando está parado e o que pesa", () => {
    const pneu = leve({ id: "p9", titulo: "Pneus e porcas", parado: true });
    const p = problema({
      avisos: 2,
      piorou: true,
      rodou: { texto: "Rodou 12 km sem liberação" },
      km: 84562,
      arquivos: [{ id: "f", ponto: "dano", n: 1, ref: null, motivo: "Está escuro" }],
    });
    const t = texto(abrir(p, { problemas: [p, pneu] }));
    for (const dito of [
      "Óleo e mangueiras",
      "Vazando",
      "Caminhão 1 · hoje às 7:06",
      "“Vazando” Visto por João Motorista, no checklist. KM 84.562.",
      "O munck do Caminhão 1 está parado desde hoje às 7:06.",
      "Outro defeito também segura este caminhão: Pneus e porcas.",
      "Piorou",
      "Avisaram de novo 1 vez",
      "Rodou 12 km sem liberação",
      "Está escuro Foto do defeito",
    ])
      expect(t).toContain(dito);
  });

  it("defeito de segurança: corretiva sim, programada não, e diz por quê", () => {
    const t = texto(abrir(problema()));
    expect(t).toContain("Corretiva: consertar agora");
    expect(t).toContain("Conferi, e não é defeito");
    expect(t).toContain("Já consertou");
    expect(t).not.toContain("Programada: marcar a data");
    expect(t).toContain("Programada não vale aqui: este defeito compromete a segurança.");
  });

  it("defeito que pode esperar: oferece programada", () => {
    expect(texto(abrir(leve()))).toContain("Programada: marcar a data");
  });

  it("liberado por telefone: confirma, ou diz que não liberou", () => {
    const telefone = {
      disse: "consertado",
      quem: "Gil Gestor",
      quem_email: "gestor@um.test",
      anotado_por: "João Motorista",
      em: as("08:10"),
    };
    const p = problema({ situacao: "confirmar_telefone", parado: false, telefone });
    expect(texto(abrir(p))).toMatch(
      /Confirmo: já consertou .*Confirmo: não é defeito .*Não liberei/
    );
    const daSara = (quem_ativo) => {
      const citada = { ...telefone, quem: "Sara", quem_email: "substituto@um.test", quem_ativo };
      return texto(abrir({ ...p, telefone: citada }));
    };
    expect(daSara(true)).not.toMatch(/Não liberei|Não foi liberado/);
    // ela não decide mais: quem decide hoje diz por ela
    expect(daSara(false)).toContain("Confirmo: não é defeito Não foi liberado");
  });

  it("quem não decide lê tudo e não tem botão de decidir", () => {
    const p = problema();
    banco.problema = null;
    const t = texto(abrir({ ...p, eu_decido: false }, { eu_decido: false }));
    expect(t).toContain("Vazando");
    expect(t).toContain("Quem decide é Gil Gestor ou Sara Substituta");
    expect(t).not.toMatch(/Corretiva: consertar|não é defeito|Programada não vale/);
  });

  it("histórico curto, com quem e quando", () => {
    const historico = [
      { tipo: "piorou", em: as("08:00"), por: "João Motorista", texto: "Abriu mais", arquivos: [] },
      { tipo: "corretiva", em: as("09:00"), por: "Gil Gestor", quem_conserta: "equipe" },
    ];
    const p = problema({ situacao: "conserto", quem_conserta: "equipe" });
    const t = texto(abrir({ ...p, historico }));
    expect(t).toMatch(/Histórico Piorou Abriu mais João Motorista, hoje às 8:00/);
    expect(t).toMatch(/Corretiva: Nossa equipe Gil Gestor, hoje às 9:00/);
    expect(t).toContain("Registrar o conserto");
    expect(t).toContain("Trocar quem conserta");
  });
});

describe("cada decisão é uma pergunta", () => {
  const tela = (tipo, p) => <Decisao tipo={tipo} p={p} hoje={HOJE} outros={[]} gravou={nada} />;
  const pergunta = (tipo, p) => texto(tela(tipo, p));

  it("corretiva: quem vai consertar", () => {
    const t = pergunta("corretiva", problema());
    expect(t).toContain("Quem vai consertar? Oficina de fora Nossa equipe");
    expect(t).toContain("Escolha quem vai consertar.");
    expect(botao(tela("corretiva", problema()), "Salvar decisão")).toContain(TRAVADO);
  });

  it("programada: 7, 15 e 30 dias com a data escrita, e outra data", () => {
    const t = pergunta("programada", leve({ exige_motivo: true }));
    expect(t).toContain(
      "Consertar até quando? 7 dias até 30/12/2026 15 dias até 07/01/2027 30 dias até 22/01/2027 Outra data"
    );
    expect(t).not.toContain("Por que dá para usar"); // só depois de escolher a data
  });

  it("adiar: conta da data que estava marcada", () => {
    const p = leve({ situacao: "programada", data_limite: "2026-12-29" });
    expect(pergunta("adiamento", p)).toContain(
      "Adiar até quando? Mais 7 dias até 05/01/2027 Mais 15 dias até 13/01/2027 Outra data"
    );
  });

  it("não é defeito pede o motivo; é o mesmo mostra os outros; não liberei só confirma", () => {
    expect(pergunta("nao_defeito", problema())).toContain("Por que não é defeito?");
    const outro = problema({ id: "p7", texto: "Pingando", visto_por: "Pedro Operador" });
    expect(pergunta("mesmo", problema({ iguais: [outro] }))).toContain(
      "É o mesmo que qual? Pingando Pedro Operador, hoje às 7:06"
    );
    const p = problema({ situacao: "confirmar_telefone", parado: false });
    expect(pergunta("negou_telefone", p)).toContain("O munck do Caminhão 1 volta a ficar parado.");
    expect(botao(tela("negou_telefone", p), "Salvar decisão")).not.toContain(TRAVADO);
  });
});

describe("Conserto", () => {
  const conserto = (p) => <Conserto p={p} hoje={HOJE} outros={[]} gravou={nada} />;

  it("pede tudo, com o dia de hoje, e só libera depois de responder se ficou seguro", () => {
    const t = texto(conserto(problema()));
    expect(t).toMatch(
      /O que foi feito .*Peças trocadas .*Quem fez .*Dia .*Foto do conserto ou da nota .*pessoa capacitada.*Ficou seguro\? Pode voltar a usar\? Pode Ainda não/
    );
    expect(t).toContain("Escreva o que foi feito.");
    expect(html(conserto(problema()))).toContain(`max="${HOJE}" value="${HOJE}"`);
    expect(botao(conserto(problema()), "Registrar")).toContain(TRAVADO);
  });

  it("a confirmação de pessoa capacitada é só de munck e escada", () => {
    expect(texto(conserto(leve()))).not.toContain("capacitada");
    const escada = problema({ area: "escada", area_nome: "escada do caminhão" });
    expect(texto(conserto(escada))).toContain("capacitada");
  });
});

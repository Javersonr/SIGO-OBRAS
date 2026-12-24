import React from "react";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

// Sem DOM os efeitos não rodam: a leitura do banco chega pronta, e a folha lateral desenha o que tem dentro.
const banco = vi.hoisted(() => ({}));
const baixarFolha = vi.hoisted(() => vi.fn());
const gravado = vi.hoisted(() => vi.fn());
vi.stubGlobal("window", { self: 1, top: 1 });
afterAll(() => vi.unstubAllGlobals());
vi.mock("@/api/sigoClient", () => ({ sigo: {}, supabase: {}, resolveStorageUrl: vi.fn() }));
vi.mock("@/lib/caminhoes/guia-pdf", () => ({ baixarFolha }));
vi.mock("@/lib/caminhoes/dados", async (original) => ({
  ...(await original()),
  lerGuias: () => banco.guias,
  verGuia: () => banco.guia,
  lerDocumentos: () => banco.documentos,
  verProblema: () => banco.problema,
  salvarEquipe: (...args) => gravado("equipe", ...args),
  salvarEquipamento: (...args) => gravado("equipamento", ...args),
  registrarNoDocumento: (...args) => gravado("registro", ...args),
  ligarGuias: (...args) => gravado("ligar", ...args),
}));
vi.mock("./comum", async (original) => ({
  ...(await original()),
  useDados: (ler) => ({
    dados: banco.erro ? null : ler(),
    erro: banco.erro ?? null,
    carregando: Boolean(banco.carregando),
    recarregar: vi.fn(),
  }),
  useAcao: () => ({ fazer: (acao) => acao(), ocupado: false, erro: null }),
}));
vi.mock("@/components/ui/sheet-modal", () => ({
  default: ({ title, children, footer }) => (
    <section>
      <h2>{title}</h2>
      {children}
      {footer}
    </section>
  ),
}));
// a janela do Radix também não desenha sem DOM
vi.mock("@/components/ui/dialog", () => {
  const Parte = ({ children }) => <div>{children}</div>;
  return {
    Dialog: ({ open, children }) => open && <div>{children}</div>,
    DialogContent: Parte,
    DialogDescription: Parte,
    DialogFooter: Parte,
    DialogHeader: Parte,
    DialogTitle: Parte,
  };
});
// `banco.dados`: o formulário já preenchido. O primeiro estado do Lancar é o que a pessoa escreveu
vi.mock("react", async (original) => {
  const react = await original();
  return {
    ...react,
    useState: (inicio) => {
      const { dados } = banco;
      delete banco.dados;
      return react.useState(dados ?? inicio);
    },
  };
});
// guarda o que cada botão faz, para o teste poder tocar
const toques = vi.hoisted(() => ({ botoes: [] }));
vi.mock("@/components/ui/button", async (original) => {
  const { Button, ...resto } = await original();
  return {
    ...resto,
    Button: (props) => {
      toques.botoes.push(props);
      return <Button {...props} />;
    },
  };
});
vi.spyOn(console, "error").mockImplementation((...aviso) => {
  if (!String(aviso[0]).includes("useLayoutEffect")) throw new Error(aviso.join(" "));
});

const { default: Guias, LigarGuias } = await import("./Guias");
const { default: Laudos, Anular, Lancar, Marcar } = await import("./Laudos");
const { default: GuiaVer, Imprimir } = await import("./GuiaVer");
const { default: Equipamento } = await import("./Equipamento");
const { default: Equipe } = await import("./Equipe");
const { default: Pessoas } = await import("./Pessoas");
const { default: Irregular } = await import("./Irregular");
const { default: Problema, Decisao } = await import("./Problema");

const HOJE = "2026-12-23";
const as = (hora) => `${HOJE}T${hora}:00-03:00`;
const nada = () => {};
const html = (tela) => renderToStaticMarkup(tela);
const texto = (tela) =>
  (typeof tela === "string" ? tela : html(tela))
    .replace(/<[^>]+>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .replace(/ ([.,:])/g, "$1")
    .trim();
const botoes = (tela) =>
  [...html(tela).matchAll(/<button([^>]*)>(.*?)<\/button>/gs)].map(([, attrs, dentro]) => ({
    nome: attrs.match(/aria-label="([^"]*)"/)?.[1] ?? texto(dentro),
    travado: /\sdisabled=""/.test(attrs),
  }));
const nomes = (tela) => botoes(tela).map((b) => b.nome);
const botao = (tela, nome) => botoes(tela).find((b) => b.nome === nome);
const marcados = (tela) =>
  [...html(tela).matchAll(/aria-pressed="true"[^>]*>(.*?)<\/button>/gs)].map((m) => texto(m[1]));
/** Toca no botão que tem este texto ou este nome. */
const tocar = (tela, nome) => {
  toques.botoes = [];
  html(tela);
  const alvo = toques.botoes.find(
    (b) => (b["aria-label"] ?? texto(<i>{b.children}</i>)) === nome && !b.disabled
  );
  return alvo.onClick();
};

const TESTES = [
  "Teste das soldas",
  "Teste da torre",
  "Teste do gancho",
  "Teste das sapatas",
  "Teste do óleo",
  "Teste da bomba",
  "Teste das válvulas",
  "Teste de carga",
  "Teste do cesto",
].map((nome, i) => ({ chave: `10.${20 + i}`, nome }));
const TODOS = TESTES.map((t) => t.chave);
const FICHA = {
  apelido: "Caminhão 1",
  tem_munck: true,
  tem_cesto: false,
  tem_escada: true,
  tem_cabine: false,
  no_checklist: true,
  sem_uso_desde: null,
  ano_fabricacao: 2018,
  leve: false,
  horimetro: 1200,
  controle_remoto: null,
  munck_fabricante: "Guindastes Z",
  munck_ano: 2018,
  munck_serie: "S-1",
  munck_capacidade: 12.5,
};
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
const FALTA_LAUDO = controle({
  situacao: "falta",
  vence: null,
  texto: "Falta o laudo",
  documento_id: null,
  entrega: null,
  copia: null,
});
const LICENCIAMENTO = controle({
  chave: "licenciamento",
  nome: "Licenciamento",
  area: "caminhao",
  texto: "Vale até 30/09/2027",
  documento_id: "d2",
  entrega: null,
  copia: null,
});
const IDADE = controle({
  chave: "idade_munck",
  nome: "Idade do munck",
  situacao: "vencido",
  para: false,
  texto: "Fez 15 anos em 2025",
  documento_id: null,
});
const GUIA = {
  id: "g1",
  terminado: true,
  por: "Pedro Operador",
  tecnico: "Téo Técnico",
  inicio: as("09:02"),
  fim: as("09:40"),
  segundos: 2280,
  rapido: false,
  conformes: 99,
  nao_conformes: 2,
  nao_se_aplica: 2,
  sem_resposta: 0,
  sem_internet: false,
  cpf_confere: true,
  celular_de: null,
  fora_da_lista: false,
  outros: 0,
  anexos: [10, 16],
};
const CAMINHAO = {
  id: "c1",
  apelido: "Caminhão 1",
  placa: "AAA1A11",
  marca: null,
  modelo: "Modelo A",
  ano: 2018,
  km_atual: 84000,
  sem_uso: false,
  ficha: FICHA,
  guia: null,
  controles: [controle()],
};
const TEO = { id: "f9", nome: "Téo Técnico", papel: "tecnico" };
const guias = (extra) => ({
  ligado: true,
  ligado_em: "2026-11-10",
  checklist_ligado: true,
  posso_editar: true,
  mes: "2026-12-01",
  hoje: HOJE,
  tecnicos: [{ id: TEO.id, nome: TEO.nome }],
  equipe: [TEO, { id: "f8", nome: "Alma Almoxarife", papel: "almoxarife" }],
  funcionarios: [
    { id: "f8", nome: "Alma Almoxarife", funcao: "Almoxarife" },
    { id: "f9", nome: "Téo Técnico", funcao: "Técnico de segurança" },
    { id: "f1", nome: "João Motorista", funcao: "Motorista" },
  ],
  testes: TESTES,
  faltas: [],
  vai_parar: [],
  caminhoes: [CAMINHAO],
  ...extra,
});
const parte = (dados, props) => {
  banco.guias = dados;
  return (
    <Guias
      empresaId="e1"
      hoje={HOJE}
      versao={0}
      irregular={{ eu_decido: true, problemas: [] }}
      aoMudar={nada}
      irPara={nada}
      {...props}
    />
  );
};
const comControles = (...controles) => guias({ caminhoes: [{ ...CAMINHAO, controles }] });
const comGuia = (guia, extra) =>
  guias({ caminhoes: [{ ...CAMINHAO, guia: { ...GUIA, ...guia }, ...extra }] });

beforeEach(() => {
  for (const x of Object.keys(banco)) delete banco[x];
  baixarFolha.mockReset();
  gravado.mockReset();
});

describe("a parte Guias", () => {
  it("banco sem a 0199: diz isso, sem erro técnico", () => {
    banco.erro = { code: "PGRST202", message: "Could not find the function public.cam_guias" };
    expect(texto(parte())).toBe("O guia do mês ainda não foi ligado no banco de dados.");
  });

  it("espera a leitura, e mostra o erro como veio; o mês de um não aparece com o nome de outro", () => {
    expect(texto(parte(null))).toBe("dezembro de 2026 Carregando...");
    expect(texto(parte(guias({ mes: "2026-11-01" })))).toBe("dezembro de 2026 Carregando...");
    banco.erro = new Error("Sem internet. Confira e tente de novo.");
    expect(texto(parte())).toContain("Sem internet. Confira e tente de novo.");
  });

  it("não passa do mês atual; sem caminhão, manda ao Cadastro", () => {
    expect(botao(parte(guias()), "Próximo mês").travado).toBe(true);
    expect(botao(parte(guias()), "Mês anterior").travado).toBe(false);
    expect(texto(parte(guias({ caminhoes: [] })))).toContain(
      "Nenhum caminhão no checklist. Faça a ficha dele no Cadastro."
    );
  });

  it("desligado: explica em uma frase; sem o checklist, diz o que ligar antes", () => {
    const desligado = parte(guias({ ligado: false, ligado_em: null }));
    expect(texto(desligado)).toContain(
      "Guias da concessionária Desligados Uma vez por mês, quem confere o caminhão responde os guias no celular"
    );
    expect(texto(desligado)).toContain("Guia do mês Sem registro");
    expect(botao(desligado, "Ligar os guias").travado).toBe(false);
    const sem = parte(guias({ ligado: false, ligado_em: null, checklist_ligado: false }));
    expect(texto(sem)).toContain("Primeiro ligue o checklist, no Cadastro.");
    expect(botao(sem, "Ligar os guias").travado).toBe(true);
  });

  it("falta o guia: diz isso, e não há o que ver nem imprimir", () => {
    const tela = parte(guias());
    expect(texto(tela)).toContain("Caminhão 1 AAA1A11 · Modelo A Guia do mês Falta");
    expect(nomes(tela).join()).not.toMatch(/Ver o guia|Imprimir/);
    expect(botao(tela, "Desligar os guias").travado).toBe(false);
  });

  it("feito: quem, com que técnico, o que saiu ruim, ver e os dois anexos", () => {
    const tela = parte(comGuia());
    expect(texto(tela)).toContain(
      "Guia do mês Feito Pedro Operador, com o técnico Téo Técnico, hoje às 9:40 2 Não Conformes"
    );
    expect(texto(tela)).not.toMatch(/rápido demais|CPF/);
    expect(nomes(tela)).toEqual(
      expect.arrayContaining(["Ver o guia", "Imprimir Anexo 10", "Imprimir Anexo 16"])
    );
    // feito sem munck, só o Anexo 16. Valem os anexos do guia: a ficha pode ter mudado depois dele
    const semMunck = parte(comGuia({ anexos: [16] }));
    expect(nomes(semMunck)).toContain("Imprimir Anexo 16");
    expect(nomes(semMunck)).not.toContain("Imprimir Anexo 10");
    const tirado = parte(comGuia({}, { ficha: { ...FICHA, tem_munck: false } }));
    expect(nomes(tirado)).toContain("Imprimir Anexo 10");
  });

  it("não terminado, rápido demais, sem técnico e CPF que não confere aparecem", () => {
    const g = { terminado: false, fim: null, rapido: true, tecnico: null, cpf_confere: false };
    const t = texto(parte(comGuia({ ...g, nao_conformes: 0, sem_resposta: 40 })));
    expect(t).toContain(
      "Não terminado Pedro Operador, sem técnico, hoje às 9:02 CPF não confere Nenhum Não Conforme, 40 sem resposta Respondeu rápido demais"
    );
  });

  it("laudos e datas: o vermelho na frente, com a palavra, o que segura e o botão; o verde recolhido", () => {
    const vence = controle({
      chave: "revisao_munck",
      nome: "Revisão do munck",
      situacao: "vence",
      vence: "2027-01-05",
      para: false,
      texto: "Vence em 05/01/2027",
    });
    const tela = parte(comControles(LICENCIAMENTO, vence, FALTA_LAUDO));
    expect(texto(tela)).toMatch(
      /Laudos e datas Laudo do munck Falta Falta o laudo Sem isso, o munck não pode ser usado\. Lançar Revisão do munck Vence em 13 dias Vence em 05\/01\/2027 Lançar Ver 1 em dia Licenciamento Em dia/
    );
    expect(nomes(tela)).toEqual(
      expect.arrayContaining(["Lançar: Laudo do munck", "Ver: Licenciamento"])
    );
  });

  it("desligado, o laudo que falta aparece, mas não segura nada", () => {
    const { caminhoes } = comControles(FALTA_LAUDO);
    const t = texto(parte(guias({ ligado: false, ligado_em: null, caminhoes })));
    expect(t).toContain("Laudo do munck Falta Falta o laudo Lançar");
    expect(t).not.toContain("não pode ser usado");
  });

  it("laudo em dia sem a entrega e sem a cópia pede as duas", () => {
    const tela = parte(comControles(controle({ entrega: null, copia: null })));
    expect(texto(tela)).toContain("Falta entregar à concessionária Falta a cópia no caminhão");
    expect(nomes(tela)).toContain("Marcar: Laudo do munck");
  });

  it("a idade se resolve com a troca, em Irregular; sem o ano, nos dados do equipamento", () => {
    const irPara = vi.fn();
    tocar(parte(comControles(IDADE), { irPara }), "Marcar a troca: Idade do munck");
    expect(irPara).toHaveBeenCalledWith("irregular");
    const semAno = { ...IDADE, situacao: "falta", texto: "Falta o ano" };
    expect(nomes(parte(comControles(semAno)))).toContain("Preencher: Idade do munck");
    // caminhão sem uso ou fora do checklist não tem aviso em Irregular para marcar
    for (const extra of [{ sem_uso: true }, { ficha: { ...FICHA, no_checklist: false } }]) {
      const caminhoes = [{ ...CAMINHAO, controles: [IDADE], ...extra }];
      const tela = parte(guias({ caminhoes }));
      expect(texto(tela)).toContain("Passou da idade");
      expect(nomes(tela)).not.toContain("Marcar a troca: Idade do munck");
    }
  });

  it("a troca já marcada diz o dia; quem não é gestor só vai ver em Irregular", () => {
    const aviso = { caminhao_id: "c1", item: "doc:idade_munck", data_limite: "2027-07-11" };
    const tela = (eu_decido, ...problemas) =>
      parte(comControles(IDADE), { irregular: { eu_decido, problemas } });
    const marcada = tela(true, aviso);
    expect(texto(marcada)).toContain("Troca marcada para 11/07/2027");
    expect(nomes(marcada)).toContain("Mudar a data da troca: Idade do munck");
    // a data de outro caminhão ou de outro item não é desta
    for (const outro of [{ caminhao_id: "c2" }, { item: "doc:idade_veiculo" }]) {
      const t = tela(true, { ...aviso, ...outro });
      expect(texto(t)).not.toContain("Troca marcada");
      expect(nomes(t)).toContain("Marcar a troca: Idade do munck");
    }
    expect(texto(tela(false, aviso))).toContain("Troca marcada para 11/07/2027");
    expect(nomes(tela(false))).toContain("Ver em Irregular: Idade do munck");
    expect(nomes(tela(false))).not.toContain("Marcar a troca: Idade do munck");
  });

  it("os dados que faltam aparecem no cartão do caminhão deles", () => {
    const falta = (caminhao_id, texto) => ({ grave: false, tipo: "sem_dados", caminhao_id, texto });
    const faltas = [
      falta("c1", "Caminhão 1: faltam dados do munck."),
      falta("c2", "Caminhão 2: faltam dados da escada."),
    ];
    const t = texto(parte(guias({ faltas })));
    expect(t).toContain("Caminhão 1: faltam dados do munck. Dados do equipamento");
    expect(t).not.toContain("Caminhão 2");
  });

  it("quem só vê lê tudo e não tem botão que grava", () => {
    const { caminhoes } = comGuia({}, { controles: [FALTA_LAUDO, IDADE, LICENCIAMENTO] });
    const tela = parte(guias({ posso_editar: false, funcionarios: null, caminhoes }), {
      irregular: { eu_decido: false, problemas: [] },
    });
    expect(nomes(tela)).toEqual([
      "Mês anterior",
      "Próximo mês",
      "Ver o guia",
      "Imprimir Anexo 10",
      "Imprimir Anexo 16",
      "Ver em Irregular: Idade do munck",
      "Ver: Licenciamento",
    ]);
    expect(texto(tela)).toContain("Téo Técnico, técnico de segurança");
  });

  it("vindo de Irregular, abre direto onde o problema se resolve", () => {
    const alvo = (item) => ({ alvo: { caminhao_id: "c1", item } });
    banco.documentos = [];
    const laudo = parte(comControles(FALTA_LAUDO), alvo("doc:laudo_munck"));
    expect(html(laudo)).toMatch(/<h2>.*Laudo do munck/s);
    const cabine = controle({ chave: "cabine_documento", nome: "Cabine", situacao: "fora" });
    expect(html(parte(comControles(cabine), alvo("doc:cabine_documento")))).toMatch(
      /<h2>.*Dados do equipamento/s
    );
    // o caminhão saiu do checklist enquanto isso: só a lista
    const outro = { alvo: { caminhao_id: "c9", item: "doc:laudo_munck" } };
    expect(html(parte(guias(), outro))).not.toContain("<section><h2>");
  });
});

describe("ligar os guias", () => {
  const ligar = (extra) => (
    <LigarGuias empresaId="e1" guias={guias(extra)} aoLigar={nada} aoFechar={nada} />
  );

  it("diz antes o que vai parar e o que falta informar, e pede para confirmar", async () => {
    const tela = ligar({
      vai_parar: [
        { caminhao_id: "c1", caminhao: "Caminhão 1", area_nome: "munck", texto: "Falta o laudo" },
      ],
      faltas: [{ grave: false, tipo: "x", caminhao_id: "c1", texto: "Caminhão 1: falta o ano." }],
    });
    expect(texto(tela)).toMatch(
      /Vai parar na hora Para não parar, volte e lance o que falta em Laudos e datas\. O munck do Caminhão 1 vai parar: falta o laudo Falta informar .*Caminhão 1: falta o ano\. Ligar assim mesmo/
    );
    await tocar(tela, "Ligar assim mesmo");
    expect(gravado).toHaveBeenCalledWith("ligar", "e1", true);
  });

  it("sem nada para parar, diz isso", () => {
    expect(texto(ligar())).toContain("Nenhum caminhão vai parar. Ligar os guias");
    expect(texto(ligar())).not.toMatch(/Vai parar na hora|Falta informar/);
  });
});

describe("lançar", () => {
  const lancar = (tipo, extra) => (
    <Lancar
      caminhao={CAMINHAO}
      tipo={tipo}
      testes={TESTES}
      documentos={[]}
      hoje={HOJE}
      gravou={nada}
      {...extra}
    />
  );
  const preenchido = (tipo, dados) => {
    banco.dados = dados;
    return html(lancar(tipo));
  };

  it("o laudo pede arquivo, dias, engenheiro, registro e resultado, e nada vem marcado", () => {
    const tela = lancar("laudo_munck");
    expect(texto(tela)).toMatch(
      /Lançar o laudo Arquivo do laudo, em PDF ou foto Dia do laudo Vale até Engenheiro que assinou Registro dele no CREA Qual é o resultado do laudo\? Aprovado Reprovado Escolha o arquivo do laudo\. Lançar/
    );
    expect(marcados(tela)).toEqual([]);
    expect(botao(tela, "Lançar").travado).toBe(true);
    expect(html(tela)).toContain('accept="application/pdf,image/jpeg,image/png"');
  });

  it("aprovado, o do munck mostra os 9 testes, nenhum marcado; o do cesto não", () => {
    const munck = preenchido("laudo_munck", { aprovado: true, dia: "2026-12-10" });
    expect(texto(munck)).toContain("Marque só o que está escrito no laudo. 0 de 9.");
    for (const { nome } of TESTES) expect(munck).toContain(nome);
    expect(munck.match(/role="checkbox"/g)).toHaveLength(9);
    expect(munck).not.toContain('aria-checked="true"');
    expect(munck).toContain('value="2027-12-10"'); // um ano, sugerido
    const dois = preenchido("laudo_munck", { aprovado: true, testes: TODOS.slice(0, 2) });
    expect(dois.match(/aria-checked="true"/g)).toHaveLength(2);
    expect(texto(dois)).toContain("2 de 9.");
    expect(preenchido("laudo_cesto", { aprovado: true })).not.toContain('role="checkbox"');
  });

  it("reprovado não pede os testes", () => {
    expect(preenchido("laudo_munck", { aprovado: false })).not.toContain('role="checkbox"');
  });

  it("licenciamento pede só até quando vale", () => {
    const tela = lancar("licenciamento");
    expect(texto(tela)).toBe("Lançar o licenciamento Vale até Escreva até quando ele vale. Lançar");
    expect(html(tela).match(/<input/g)).toHaveLength(1);
  });

  it("óleo pede a foto da etiqueta, e a próxima pelo dia ou pela KM, com a de hoje ao lado", () => {
    const t = texto(lancar("oleo_filtros"));
    expect(t).toMatch(
      /Foto da etiqueta da troca Dia em que foi feito Dia da próxima KM da próxima/
    );
    expect(t).toContain("Hoje está com 84.000 km. Pode ser só o dia, só a KM, ou os dois");
    const munck = texto(lancar("revisao_munck"));
    expect(munck).toContain("Horas da próxima Hoje está com 1.200 horas.");
    expect(munck).not.toMatch(/Foto|Arquivo/);
  });
});

describe("o laudo que está valendo", () => {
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
    testes: TODOS,
    arquivo_ref: "laudos/e1/laudo.pdf",
    observacao: null,
    por: "Téo Técnico",
    em: as("09:05"),
    entrega: null,
    copia: null,
    anulado: null,
    ...extra,
  });
  const abrir = (c, documentos, extra) => {
    banco.documentos = documentos;
    return (
      <Laudos
        caminhao={CAMINHAO}
        controle={c}
        guias={guias(extra)}
        aoMudar={nada}
        aoFechar={nada}
      />
    );
  };
  const semMarca = controle({ entrega: null, copia: null });

  it("mostra o laudo, as duas marcas, abrir, anular e lançar outro", () => {
    const tela = abrir(semMarca, [documento()]);
    expect(texto(tela)).toContain("Laudo de 10/06/2026 Aprovado Vale até 10/06/2027");
    expect(nomes(tela)).toEqual([
      "Voltar",
      "Já foi entregue à concessionária",
      "A cópia já está no caminhão",
      "Abrir o laudo",
      "Anular",
      "Lançar outro laudo",
    ]);
  });

  it("quem só vê abre o arquivo e mais nada", () => {
    const tela = abrir(semMarca, [documento()], { posso_editar: false });
    expect(nomes(tela)).toEqual(["Voltar", "Abrir o laudo"]);
  });

  it("os testes que o laudo não traz são ditos pelo nome, mesmo que o banco não mande a lista", () => {
    const incompleto = { ...semMarca, situacao: "incompleto" };
    const t = texto(abrir(incompleto, [documento({ testes: TODOS.slice(1) })]));
    expect(t).toContain("O laudo não traz estes testes: Teste das soldas");
    expect(t).not.toContain("Teste da torre");
    expect(texto(abrir(incompleto, [documento({ testes: null })]))).toContain("Teste do cesto");
  });

  it("o anulado continua guardado, com quem e por quê, sem botão de anular", () => {
    const anulado = { motivo: "Era de outro munck", por: "Téo Técnico", em: as("10:00") };
    const tela = abrir(FALTA_LAUDO, [documento({ anulado })]);
    expect(texto(tela)).toMatch(/O que já foi lançado: 1 Laudo de 10\/06\/2026 Anulado/);
    expect(texto(tela)).toContain("Anulado por Téo Técnico, hoje às 10:00: Era de outro munck");
    expect(nomes(tela)).toEqual(["Voltar", "Lançar o laudo", "Abrir o laudo"]);
    expect(texto(abrir(FALTA_LAUDO, [documento({ anulado, testes: [] })]))).not.toContain(
      "não traz estes testes"
    );
  });

  it("o licenciamento não tem dia de emissão: a tela não inventa um", () => {
    const d = documento({
      id: "d2",
      tipo: "licenciamento",
      dia: HOJE,
      validade: "2027-09-30",
      aprovado: null,
      testes: null,
      responsavel: null,
      arquivo_ref: null,
    });
    const t = texto(abrir(LICENCIAMENTO, [d]));
    expect(t).toContain("Licenciamento até 30/09/2027 Vale até");
    expect(t).not.toContain("Licenciamento de 23/12/2026");
  });

  it("a entrega pede o dia e quem recebeu; a cópia, só o dia", async () => {
    const marcar = (marca) => (
      <Marcar marca={marca} documento={documento()} hoje={HOJE} gravou={nada} />
    );
    expect(texto(marcar("entrega"))).toBe(
      "Entrega à concessionária Dia Quem recebeu Escreva quem recebeu. Salvar"
    );
    expect(botao(marcar("entrega"), "Salvar").travado).toBe(true);
    expect(html(marcar("copia"))).toContain(`min="2026-06-10" max="${HOJE}"`);
    await tocar(marcar("copia"), "Salvar");
    expect(gravado).toHaveBeenCalledWith("registro", "d1", "copia", { dia: HOJE });
  });

  it("anular pede o motivo e diz que continua guardado", () => {
    const tela = <Anular documento={documento()} aoAnular={nada} aoFechar={nada} />;
    expect(texto(tela)).toMatch(
      /Anular o laudo de 10\/06\/2026\? Deixa de valer, mas continua guardado, com o motivo\..*Por que está anulando\?/
    );
    expect(nomes(tela)).toEqual(["Voltar", "Anular"]);
  });
});

describe("os dados do equipamento", () => {
  const abrir = (ficha) => (
    <Equipamento
      caminhao={{ ...CAMINHAO, ficha: { ...FICHA, ...ficha } }}
      hoje={HOJE}
      aoFechar={nada}
      aoSalvar={nada}
    />
  );

  it("só pergunta do que o caminhão tem, com o que já está gravado", () => {
    const titulos = (tela) =>
      [...html(tela).matchAll(/<h3[^>]*>(.*?)<\/h3>/g)].map((m) => texto(m[1]));
    expect(titulos(abrir())).toEqual(["Caminhão", "Munck", "Escada do caminhão"]);
    expect(titulos(abrir({ tem_munck: false, tem_escada: false, tem_cabine: true }))).toEqual([
      "Caminhão",
      "Cabine da turma",
    ]);
    // sem o ano na ficha, vale o do cadastro do caminhão
    expect(html(abrir({ ano_fabricacao: null }))).toMatch(/Ano de fabricação<.*?value="2018"/);
    for (const valor of ["2018", "Guindastes Z", "S-1", "12,5", "1.200"])
      expect(html(abrir())).toContain(`value="${valor}"`);
  });

  it("o que ninguém disse não vem marcado, e sem mudar nada o Salvar espera", () => {
    expect(marcados(abrir())).toEqual(["Não"]); // só o "leve ou médio", que já foi dito
    expect(marcados(abrir({ controle_remoto: true }))).toEqual(["Não", "Sim"]);
    expect(texto(abrir())).toContain("Nada mudou ainda.");
    expect(botao(abrir(), "Salvar").travado).toBe(true);
  });
});

describe("ver e imprimir o guia", () => {
  const item = (extra) => ({
    chave: "10.01",
    anexo: 10,
    n: 1,
    texto: "Condições da torre",
    resposta: "conforme",
    origem: "pessoa",
    observacao: null,
    arquivos: [],
    problema: null,
    ...extra,
  });
  const guia = (extra) => ({
    id: "g1",
    caminhao_id: "c1",
    caminhao: "Caminhão 1",
    mes: "2026-12-01",
    terminado: true,
    vale: true,
    versao: 1,
    norma: "ET-VCTE-0832",
    anexos: [10, 16],
    cabecalho: {},
    por: "Pedro Operador",
    cpf_confere: true,
    celular_de: null,
    tecnico: "Téo Técnico",
    inicio: as("09:02"),
    fim: as("09:40"),
    segundos: 2280,
    sem_internet: false,
    chegou_em: as("09:41"),
    fora_da_lista: false,
    itens: [
      item(),
      item({
        chave: "10.02",
        n: 2,
        texto: "Condições das soldas",
        resposta: "nao_conforme",
        observacao: "Trinca na solda",
        problema: {
          id: "p1",
          situacao: "fechado",
          titulo: "Soldas do munck",
          texto: "Trinca na solda",
          visto_em: as("09:05"),
          data_limite: null,
          conserto: { dia: "2026-12-24", feito: "Soldou" },
        },
      }),
      item({
        chave: "10.30",
        n: 30,
        texto: "Laudo",
        origem: "laudo",
        observacao: "Laudo de 10/06/2026, vale até 10/06/2027",
      }),
      item({ chave: "16.01", anexo: 16, texto: "Pneus", resposta: "sem_resposta" }),
      item({ chave: "16.02", anexo: 16, n: 2, texto: "Cabine", resposta: "nao_se_aplica" }),
    ],
    ...extra,
  });
  const ver = (extra, props) => {
    banco.guia = guia(extra);
    return <GuiaVer id="g1" tecnicos={guias().tecnicos} hoje={HOJE} aoFechar={nada} {...props} />;
  };

  it("no alto o Não Conforme, com o defeito e como está hoje; depois o resto por anexo", () => {
    const t = texto(ver());
    expect(t).toMatch(
      /^Caminhão 1: guia de dezembro de 2026 Pedro Operador, com o técnico Téo Técnico, hoje às 9:40 Feito Respondeu em 38 min Imprimir Anexo 10 Imprimir Anexo 16 Não Conforme: 1 Anexo 10, item 2 Condições das soldas Trinca na solda Resolvido em 24\/12\/2026 O resto do guia Anexo 10, guindauto: 2 itens Condições da torre Conforme/
    );
    expect(t).toContain("Laudo Laudo de 10/06/2026, vale até 10/06/2027 Conforme");
    expect(t).toMatch(/Anexo 16, veículo: 2 itens Pneus Sem resposta Cabine Não se aplica$/);
  });

  it("tudo certo, rápido demais e o segundo guia do mês", () => {
    expect(texto(ver({ itens: [item()] }))).toContain("Nenhum item Não Conforme.");
    expect(texto(ver({}, { rapido: true }))).toContain(
      "Respondeu rápido demais: menos de 3 segundos por item"
    );
    expect(texto(ver({ vale: false }))).toContain(
      "Outro guia deste mês chegou antes, e é ele que vale"
    );
  });

  it("sem munck só há o Anexo 16", () => {
    const so16 = guia().itens.filter((i) => i.anexo === 16);
    const tela = ver({ anexos: [16], itens: so16 });
    expect(nomes(tela)).toEqual(["Voltar", "Imprimir Anexo 16"]);
    expect(texto(tela)).not.toContain("Anexo 10");
  });

  it("imprimir baixa a folha do anexo tocado, com o guia inteiro", async () => {
    const ler = vi.fn(async () => guia());
    const tela = <Imprimir anexos={[10, 16]} ler={ler} />;
    await tocar(tela, "Imprimir Anexo 16");
    expect(baixarFolha).toHaveBeenCalledExactlyOnceWith(guia(), 16);
    await tocar(tela, "Imprimir Anexo 10");
    expect(baixarFolha).toHaveBeenLastCalledWith(guia(), 10);
  });
});

describe("Quem inspeciona", () => {
  const abrir = (equipe) => (
    <Equipe
      empresaId="e1"
      equipe={equipe}
      funcionarios={guias().funcionarios}
      aoFechar={nada}
      aoSalvar={nada}
    />
  );

  it("cada pessoa tem uma função só, com o que ela confere escrito embaixo", () => {
    const tela = abrir(guias().equipe);
    expect(marcados(tela)).toEqual([
      "Técnico de segurança Caminhão, munck e ferramentas",
      "Almoxarife Ferramentas",
    ]);
    expect(nomes(tela)).toEqual(
      expect.arrayContaining([
        "Supervisor Caminhão, munck e ferramentas",
        "Engenheiro Caminhão, munck e ferramentas",
        "Tirar Téo Técnico",
        "João Motorista Motorista",
      ])
    );
    expect(nomes(tela)).not.toContain("Alma Almoxarife Almoxarife"); // já está na lista
  });

  it("salva a lista inteira, com a função de cada um", async () => {
    await tocar(abrir(guias().equipe), "Salvar");
    expect(gravado).toHaveBeenCalledWith("equipe", "e1", [
      { funcionario_id: "f9", papel: "tecnico" },
      { funcionario_id: "f8", papel: "almoxarife" },
    ]);
    await tocar(abrir([]), "Salvar");
    expect(gravado).toHaveBeenLastCalledWith("equipe", "e1", []);
  });

  it("quem entrou sem função trava o Salvar", () => {
    const novo = abrir([{ id: "f1", nome: "João Motorista", papel: null }]);
    expect(texto(novo)).toContain("Escolha a função de João Motorista, ou tire da lista.");
    expect(botao(novo, "Salvar").travado).toBe(true);
  });

  it("na parte Guias: quem já está, o botão, e o aviso de que falta o técnico", () => {
    const tela = parte(guias());
    expect(texto(tela)).toMatch(
      /Quem inspeciona Só eles conferem as ferramentas do caminhão\. .*Téo Técnico, técnico de segurança Alma Almoxarife, almoxarife Escolher quem inspeciona/
    );
    expect(texto(tela)).not.toContain("Falta o técnico de segurança");
    const sem = texto(parte(guias({ equipe: [], tecnicos: [] })));
    expect(sem).toContain(
      "Quem inspeciona Falta o técnico de segurança Ninguém escolhido ainda. Por enquanto, a turma confere as ferramentas do caminhão."
    );
  });

  it("em Quem usa, cada papel diz o que confere, e muda quando há quem inspecione", () => {
    const usam = (equipe) => (
      <Pessoas
        caminhao={{
          ...CAMINHAO,
          pessoas: [{ funcionario_id: "f1", nome: "João Motorista", papeis: ["dirige"] }],
        }}
        funcionarios={guias().funcionarios}
        equipe={equipe}
        aoFechar={nada}
        aoSalvar={nada}
      />
    );
    const AVISO = "As ferramentas do caminhão são conferidas por quem está em Quem inspeciona.";
    expect(nomes(usam([TEO]))).toEqual(
      expect.arrayContaining([
        "Dirige Confere caminhão e munck",
        "Encarregado Confere caminhão e munck",
        "Opera o munck Confere munck",
        "É da turma Só avisa defeito",
        "É eletricista Confere as ferramentas dele todo dia",
      ])
    );
    expect(texto(usam([TEO]))).toContain(AVISO);
    expect(nomes(usam([]))).toEqual(
      expect.arrayContaining([
        "Encarregado Confere caminhão, munck e ferramentas",
        "É da turma Confere ferramentas",
      ])
    );
    expect(texto(usam([]))).not.toContain(AVISO);
    // banco sem a 0199: igual a hoje
    expect(nomes(usam(undefined))).toEqual(
      expect.arrayContaining(["Dirige", "Opera o munck", "É da turma", "Encarregado"])
    );
  });
});

describe("em Irregular", () => {
  const doSistema = (extra) => ({
    id: "p1",
    caminhao_id: "c1",
    caminhao: "Caminhão 1",
    titulo: "Laudo do munck",
    texto: "Vencido em 10/06/2026",
    area: "munck",
    area_nome: "munck",
    origem: "documento",
    item: "doc:laudo_munck",
    para: true,
    so_corretiva: false,
    so_troca: false,
    situacao: "decidir",
    parado: true,
    parou_em: as("06:30"),
    visto_por: "Sistema",
    visto_em: as("06:30"),
    dia: HOJE,
    avisos: 1,
    arquivos: [],
    ...extra,
  });
  const irregular = (problemas) => ({
    hoje: HOJE,
    eu_decido: true,
    meu_email: "gestor@um.test",
    gestor: "Gil Gestor",
    substituto: null,
    problemas,
    ferramentas: [],
    trocados: [],
    separados: [],
    resolvidos: [],
    ferramentas_resolvidas: [],
  });
  const abrir = (p, abrirGuias = nada) => {
    banco.problema = { eu_decido: true, iguais: [], historico: [], ...p };
    return (
      <Problema
        aberto={p}
        irregular={irregular([p])}
        recarregar={nada}
        abrirGuias={abrirGuias}
        aoFechar={nada}
      />
    );
  };

  it("laudo que para: o único botão leva aos laudos e datas", () => {
    const abrirGuias = vi.fn();
    const tela = abrir(doSistema(), abrirGuias);
    expect(nomes(tela)).toEqual(["Voltar", "Abrir laudos e datas"]);
    expect(texto(tela)).toContain("Vencido em 10/06/2026 Visto pelo Sistema, nos laudos e datas.");
    expect(texto(tela)).toContain(
      "Este aviso fecha sozinho quando o documento ou a data nova entra em Guias."
    );
    tocar(tela, "Abrir laudos e datas");
    expect(abrirGuias).toHaveBeenCalled();
    // quem não decide também chega aos laudos
    const olha = { ...doSistema(), eu_decido: false };
    expect(nomes(abrir(olha))).toContain("Abrir laudos e datas");
  });

  it("revisão, que não para, pode ser programada", () => {
    const p = doSistema({
      titulo: "Revisão do caminhão",
      item: "doc:revisao_veiculo",
      area: "caminhao",
      area_nome: "caminhão",
      para: false,
      parado: false,
    });
    expect(nomes(abrir(p))).toEqual([
      "Voltar",
      "Programada: marcar a data",
      "Abrir laudos e datas",
    ]);
  });

  it("idade: só marcar a troca, com um dia sem limite, e depois mudar a data", () => {
    const p = doSistema({
      titulo: "Idade do munck",
      texto: "Passou de 15 anos: é de 2010",
      item: "doc:idade_munck",
      para: false,
      parado: false,
      so_troca: true,
    });
    expect(nomes(abrir(p))).toEqual(["Voltar", "Marcar a troca"]);
    const marcada = { ...p, situacao: "programada", data_limite: "2027-06-30" };
    expect(nomes(abrir(marcada))).toEqual(["Voltar", "Mudar a data da troca"]);
    const decisao = <Decisao tipo="troca" p={p} outros={[]} hoje={HOJE} gravou={nada} />;
    expect(texto(decisao)).toContain(
      "Quando vai trocar? Escolha o dia da troca, de amanhã em diante."
    );
    expect(html(decisao)).toContain('min="2026-12-24"');
    expect(html(decisao)).not.toContain('max="');
    // sem o ano, a troca não resolve: o botão leva a escrever o ano
    expect(nomes(abrir({ ...p, texto: "Falta o ano" }))).toEqual([
      "Voltar",
      "Abrir laudos e datas",
    ]);
  });

  it("a escada de mão com defeito aparece com o almoxarife, no cartão e aberta", () => {
    const escada = doSistema({
      titulo: "Escada de mão",
      texto: "Degrau quebrado",
      area: "escada_mao",
      area_nome: "escada de mão",
      origem: "guia",
      item: "guia:16.31",
      visto_por: "Pedro Operador",
    });
    expect(texto(abrir(escada))).toContain("Com o almoxarife Visto por Pedro Operador, no guia");
    const lista = (p) =>
      texto(
        <Irregular
          painel={{ hoje: HOJE, posso_editar: true, caminhoes: [] }}
          irregular={irregular([p])}
          recarregar={nada}
          irPara={nada}
        />
      );
    expect(lista(escada)).toContain("Escada de mão parada Com o almoxarife");
    expect(lista(doSistema())).not.toContain("almoxarife");
    // o laudo que falta não está para decidir
    expect(lista(doSistema())).toContain("Laudos e datas (1) Laudo do munck");
    expect(lista(doSistema())).not.toContain("Para decidir");
  });
});

it("nenhuma palavra que a pessoa não entende", () => {
  const PROIBIDAS =
    /—|–|\bmuck\b|estorno|inapt|descartad|a definir|backend|status|upload|\brpc\b|null|undefined|NaN/i;
  banco.documentos = [];
  const tudo = [
    parte(guias({ ligado: false, ligado_em: null, checklist_ligado: false, tecnicos: [] })),
    parte(comGuia({}, { controles: [FALTA_LAUDO, IDADE, LICENCIAMENTO] })),
    <Equipe key="e" empresaId="e1" equipe={[TEO]} funcionarios={[]} aoFechar={nada} />,
    <Equipamento key="q" caminhao={CAMINHAO} hoje={HOJE} aoFechar={nada} />,
    <LigarGuias key="l" empresaId="e1" guias={guias()} aoFechar={nada} />,
  ].map((tela) => {
    if (tela.type === Guias) banco.guias = guias();
    return texto(tela);
  });
  expect(tudo.join(" ")).not.toMatch(PROIBIDAS);
});

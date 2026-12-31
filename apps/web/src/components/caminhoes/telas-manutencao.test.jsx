import React from "react";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

// Sem DOM os efeitos não rodam: a leitura do banco chega pronta, e a folha lateral desenha o que tem dentro.
const banco = vi.hoisted(() => ({}));
const gravado = vi.hoisted(() => vi.fn());
const papel = vi.hoisted(() => vi.fn());
const subir = vi.hoisted(() => vi.fn());
// `botoes`: o que cada botão desenhado faz, para o teste poder tocar. `campos`: o mesmo, de cada campo de escrever.
// `estados` e `mudou`: ver o useState, mais abaixo
const toques = vi.hoisted(() => ({ botoes: [], campos: [], estados: 0, mudou: null }));
vi.stubGlobal("window", { self: 1, top: 1 });
afterAll(() => vi.unstubAllGlobals());
vi.mock("@/api/sigoClient", () => ({
  sigo: {
    integrations: { Core: { UploadFile: subir } },
    entities: { Ferramenta: { filter: () => banco.cadastro } },
  },
  supabase: {},
  resolveStorageUrl: vi.fn(),
}));
vi.mock("@/lib/caminhoes/manutencao-pdf", () => ({
  baixarEnvio: async (...args) => papel("envio", ...args),
  baixarPendencias: async (...args) => papel("tudo", ...args),
}));
vi.mock("@/lib/caminhoes/dados", async (original) => ({
  ...(await original()),
  lerPainel: async () => banco.painel,
  lerIrregular: async () => banco.irregular,
  lerManutencoes: async () => banco.manutencoes(),
  // um erro no lugar da lista: o cadastro não veio
  lerFornecedores: () => {
    if (banco.fornecedores instanceof Error) throw banco.fornecedores;
    return banco.fornecedores;
  },
  lerPecasDoCadastro: () => banco.pecas,
  verVistoria: () => banco.vistoria,
  enviarParaManutencao: async (...args) => gravado("enviar", ...args),
  voltouDaManutencao: async (...args) => gravado("voltou", ...args),
  registrarConserto: async (...args) => gravado("conserto", ...args),
  cancelarManutencao: async (...args) => gravado("cancelar", ...args),
  anexarNaManutencao: async (...args) => gravado("anexar", ...args),
  escreverLaudos: async (...args) => gravado("laudos", ...args),
  lerLaudos: () => ({ posso_editar: true, feitas: [] }),
}));
// `banco.tocouDuas`: o segundo toque de quem tocou duas vezes ("devagar": passou de meio segundo, e não de um). `banco.mudou`: a espera começa de novo
vi.mock("@/lib/caminhoes/voltar", async (original) => ({
  ...(await original()),
  criarCalma: () => ({
    mudou: () => banco.mudou?.(),
    passou: () => !banco.tocouDuas || banco.tocouDuas === "devagar",
    deuParaLer: () => !banco.tocouDuas,
  }),
}));
// a primeira leitura da casca é guardada, para o teste ver o que ela junta
vi.mock("./comum", async (original) => ({
  ...(await original()),
  useDados: (ler) => {
    const recarregar = banco.reler ?? vi.fn();
    try {
      banco.leu = ler();
    } catch (erro) {
      return { dados: null, erro, carregando: false, recarregar };
    }
    // a leitura da casca demora; com `banco.casca`, ela já chegou
    const espera = typeof banco.leu?.then === "function";
    const dados = espera ? (banco.casca ?? null) : banco.leu;
    return { dados, erro: null, carregando: false, recarregar };
  },
  // a de verdade guarda o erro; aqui ele sobe até o teste, menos com `banco.guarda`
  useAcao: () => ({
    fazer: async (acao) => {
      try {
        await acao();
        return true;
      } catch (erro) {
        if (!banco.guarda) throw erro;
        return false;
      }
    },
    ocupado: banco.ocupado ?? false,
    erro: banco.erro ?? null,
  }),
}));
vi.mock("@/components/ui/sheet-modal", () => ({
  default: ({ title, children, footer }) => (
    <section>
      <h2>{title}</h2>
      {children}
      <footer>{footer}</footer>
    </section>
  ),
}));
// `banco.dados`: o que a pessoa já escolheu na folha Enviar, na Chegou ou no registro do conserto. `banco.motivo`: a pergunta já aberta, e o que
// está escrito nela.
// Sem DOM o toque não redesenha a tela. Com `toques.mudou`, o que o toque muda fica guardado pelo número do estado (a
// ordem em que a tela pede cada um, que não muda de um desenho para o outro), e o desenho seguinte já nasce com isso.
vi.mock("react", async (original) => {
  const react = await original();
  const comeco = (inicio) => {
    const valor = typeof inicio === "function" ? inicio() : inicio;
    if (banco.motivo && valor === false) return true;
    if (banco.motivo && valor === "") return banco.motivo;
    const folha = Object(valor);
    const daFolha = "linhas" in folha || "dia" in folha;
    return daFolha ? { ...folha, ...banco.dados } : valor;
  };
  const useState = (inicio) => {
    const n = toques.estados++;
    const tocado = toques.mudou?.has(n);
    const [valor, mudar] = react.useState(tocado ? toques.mudou.get(n) : comeco(inicio));
    // o envio de quando a folha Chegou abriu, para o teste poder mudar a lista com ela aberta
    if (toques.mudou && !tocado && Object(valor).itens) toques.mudou.set(n, valor);
    const guardar = (novo) => {
      const { mudou } = toques;
      const antes = mudou?.has(n) ? mudou.get(n) : valor;
      mudou?.set(n, typeof novo === "function" ? novo(antes) : novo);
      mudar(novo);
    };
    return [valor, guardar];
  };
  return { ...react, useState };
});
// guarda também o que fazer com o arquivo escolhido
vi.mock("./TirarFoto", async (original) => ({
  ...(await original()),
  PedirFoto: ({ escolher, children }) => {
    toques.escolher = escolher;
    return <label>{children}</label>;
  },
}));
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
vi.mock("@/components/ui/input", async (original) => {
  const { Input, ...resto } = await original();
  return {
    ...resto,
    Input: (props) => {
      toques.campos.push(props);
      return <Input {...props} />;
    },
  };
});
vi.spyOn(console, "error").mockImplementation((...aviso) => {
  if (!String(aviso[0]).includes("useLayoutEffect")) throw new Error(aviso.join(" "));
});

const { default: Caminhoes } = await import("./Caminhoes");
const { default: Irregular } = await import("./Irregular");
const { default: Enviar, Gravado } = await import("./Enviar");
const { default: Chegou } = await import("./Chegou");
const { default: LaudosDasFerramentas } = await import("./LaudosDasFerramentas");
const { default: LaudosNovos } = await import("./LaudosNovos");
const { default: VistoriaDetalhe } = await import("./VistoriaDetalhe");
const { soUmToque } = await import("./comum");

const HOJE = "2026-12-28";
const as = (hora) => `${HOJE}T${hora}:00-03:00`;
const nada = () => {};
/** A tela desenhada. O que já veio desenhado passa direto. */
const html = (tela) => {
  if (typeof tela === "string") return tela;
  toques.estados = 0;
  return renderToStaticMarkup(tela);
};
const texto = (tela) =>
  html(tela)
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
/** Só o que está dentro da folha aberta (a primeira, se houver mais de uma). */
const naFolha = (tela) => html(tela).match(/<section><h2>.*?<\/footer><\/section>/s)?.[0] ?? "";
/** O erro em vermelho que fica em cima deste botão: é ali que a tela mostra o que o banco recusou. */
const avisoEmCimaDe = (tela, nome) =>
  html(tela).match(
    new RegExp(`<div role="alert"[^>]*>([^<]*)</div><button[^>]*>${nome}</button>`)
  )?.[1];
/** O nome de cada caixa, com "x" na frente da marcada. */
const caixas = (tela) =>
  [...html(tela).matchAll(/<label[^>]*><button[^>]*data-state="(\w+)".*?<\/button>(.*?)<\/label>/gs)]
    .map(([, estado, nome]) => `${estado === "checked" ? "x" : "-"} ${texto(nome)}`); // prettier-ignore
/** Toca no botão que tem este texto ou este nome. `qual`: quando há mais de um. */
const tocar = (tela, nome, qual = 0) => {
  toques.botoes = [];
  html(tela);
  const alvos = toques.botoes.filter(
    (b) => (b["aria-label"] ?? texto(<i>{b.children}</i>)) === nome && !b.disabled
  );
  return alvos[qual].onClick();
};
/**
 * A tela como fica depois dos toques, um de cada vez: o nome do botão, ou [nome, qual] quando há mais de um. Os toques
 * vão de fora para dentro (primeiro o que abre a folha, depois o que está nela), para o número de cada estado não mudar.
 */
const depois = async (tela, ...passos) => {
  toques.mudou = new Map();
  try {
    for (const passo of passos) await tocar(tela, ...[passo].flat());
    return html(tela);
  } finally {
    toques.mudou = null;
  }
};
const assentar = () => new Promise((pronto) => setTimeout(pronto));

const EMPRESA = { id: "e1", nome: "Vale Claro Energia" };
const C1 = { id: "c1", apelido: "Caminhão 1", placa: "AAA1A11", km_atual: 84562 };
const C2 = { id: "c2", apelido: "Caminhão 2", placa: "BBB2B22", km_atual: 1200 };
const painel = { hoje: HOJE, dia: HOJE, ativo: true, posso_editar: true, caminhoes: [C1, C2] };
const ferramenta = (id, nome, extra) => ({
  id,
  caminhao_id: "c1",
  caminhao: "Caminhão 1",
  de: "caminhao",
  ferramenta_id: `t-${id}`,
  ferramenta: nome,
  foto_ref: null,
  quem: null,
  tipo: "quebrada",
  faltam: null,
  texto: "Venceu",
  por: "Ana da Turma",
  em: as("07:20"),
  visto_em: as("07:20"),
  quantidade: 1,
  dias: 0,
  arquivos: [],
  ...extra,
});
const no2 = { caminhao_id: "c2", caminhao: "Caminhão 2" };
const VARA = ferramenta("f1", "Vara de manobra");
const LUVA = ferramenta("f2", "Luva isolante", { quantidade: 2, texto: "Tá vencida" });
const SERROTE = ferramenta("f3", "Serrote", { texto: "Quebrou" });
const CONES = ferramenta("f4", "Cones", { tipo: "falta", texto: null, faltam: 3, quantidade: 20 });
const BASTAO = ferramenta("f5", "Bastão", { ...no2, de: "eletricista", quem: "Davi" });
const defeito = (extra) => ({
  id: "p1",
  caminhao_id: "c1",
  caminhao: "Caminhão 1",
  titulo: "Freio",
  texto: "Não segura",
  area: "caminhao",
  area_nome: "caminhão",
  origem: "checklist",
  item: "freio",
  situacao: "decidir",
  parado: true,
  visto_em: as("07:06"),
  dia: HOJE,
  avisos: 1,
  arquivos: [],
  ...extra,
});
const REVISAO = defeito({
  id: "p2",
  titulo: "Revisão do caminhão",
  texto: "Venceu em 10/12/2026",
  origem: "documento",
  item: "doc:revisao_veiculo",
  parado: false,
});
const irregular = (extra) => ({
  hoje: HOJE,
  eu_decido: true,
  posso_editar: true,
  gestor: "Gil Gestor",
  substituto: "Sara Substituta",
  meu_email: "gestor@um.test",
  problemas: [defeito(), REVISAO],
  ferramentas: [VARA, LUVA, SERROTE, CONES, BASTAO],
  ferramentas_resolvidas: [],
  trocados: [],
  separados: [],
  resolvidos: [],
  ...extra,
});
const item = (extra) => ({
  id: "i1",
  pendencia_id: "f9",
  problema_id: null,
  nome: "Aterramento",
  caminhao: "Caminhão 1",
  quantidade: 1,
  motivo: "Venceu",
  serie: null,
  vence: null,
  boas: 0,
  sem_conserto: 0,
  fora: 1,
  situacao: "fora",
  volta_texto: null,
  ...extra,
});
const envio = (extra) => ({
  id: "e3",
  numero: 3,
  tipo: "laboratorio",
  caminhao_id: null,
  caminhao: null,
  fornecedor_id: "x1",
  fornecedor: "Laboratório Vale",
  fornecedor_telefone: "(34) 99999-0000",
  fornecedor_cnpj: null,
  saiu_em: "2026-12-20",
  volta_prevista: "2027-01-10",
  observacao: null,
  por: "Rita da Segurança",
  em: as("08:00"),
  voltou_em: null,
  cancelado_em: null,
  aberto: true,
  itens: [item()],
  arquivos: [],
  ...extra,
});
const OFICINA = envio({
  id: "e5",
  numero: 5,
  tipo: "oficina",
  caminhao_id: "c1",
  caminhao: "Caminhão 1",
  fornecedor: "Oficina do Bairro",
  itens: [
    item({ id: "i1", pendencia_id: null, problema_id: "p1", nome: "Freio", motivo: "Não segura" }),
    item({ id: "i2", pendencia_id: null, problema_id: "p2", nome: "Revisão do caminhão" }),
    item({ id: "i3", pendencia_id: null, nome: "Trocar a palheta", motivo: null }),
  ],
});

beforeEach(() => {
  for (const chave of Object.keys(banco)) delete banco[chave];
  Object.assign(banco, {
    fornecedores: [
      { id: "x1", nome: "Laboratório Vale" },
      { id: "x2", nome: "Oficina do Bairro" },
    ],
    pecas: [],
  });
  for (const chamada of [gravado, papel, subir]) chamada.mockReset();
});

const tela = (extra, envios = [], resto) => (
  <Irregular
    painel={painel}
    irregular={irregular(extra)}
    envios={envios}
    empresa={EMPRESA}
    recarregar={nada}
    irPara={nada}
    {...resto}
  />
);

describe("Enviar para manutenção, no alto de Irregular", () => {
  it("um cartão por caminhão, com a conta e o botão de cada destino, e a lista de tudo", () => {
    const t = texto(tela());
    expect(t).toMatch(
      /^Enviar para manutenção Caminhão 1 2 ferramentas com laudo vencido Enviar para o laboratório 1 ferramenta quebrada ou para manutenção Enviar para conserto 1 defeito no caminhão Enviar para a oficina 1 ferramenta faltando Baixar a lista de tudo Caminhão 2 1 ferramenta com laudo vencido Enviar para o laboratório Baixar a lista de tudo/
    );
    // o alto vem antes de tudo o que já existia
    expect(t.indexOf("Enviar para manutenção")).toBeLessThan(t.indexOf("Para decidir"));
  });

  it("cada botão do cartão abre a folha do destino dele, com tudo do caminhão já marcado", async () => {
    const laboratorio = await depois(tela(), "Enviar para o laboratório");
    expect(texto(laboratorio)).toContain("Enviar para o laboratório Caminhão 1 Para quem?");
    expect(caixas(laboratorio)).toEqual([
      "x Vara de manobra Venceu",
      "x Luva isolante Tá vencida",
      "- Bastão Venceu É do eletricista Davi",
    ]);
    // o segundo botão é o do Caminhão 2
    const doDois = await depois(tela(), ["Enviar para o laboratório", 1]);
    expect(texto(doDois)).toContain("Enviar para o laboratório Caminhão 2 Para quem?");
    expect(caixas(doDois)).toEqual([
      "x Bastão Venceu É do eletricista Davi",
      "- Vara de manobra Venceu",
      "- Luva isolante Tá vencida",
    ]);
    const conserto = await depois(tela(), "Enviar para conserto");
    expect(texto(conserto)).toContain("Enviar para conserto Caminhão 1 Para quem?");
    expect(caixas(conserto)).toEqual(["x Serrote Quebrou"]);
    const oficina = await depois(tela(), "Enviar para a oficina");
    expect(texto(oficina)).toContain("Enviar para a oficina Caminhão 1 Para quem?");
    expect(caixas(oficina)).toEqual([
      "x Freio Não segura",
      "- Revisão do caminhão Venceu em 10/12/2026",
    ]);
    // antes do toque não há folha nenhuma
    expect(caixas(tela())).toEqual([]);
  });

  it("baixar a lista de tudo leva o caminhão do painel, o que está aberto e a empresa", async () => {
    const abertos = [envio()];
    await tocar(tela({}, abertos), "Baixar a lista de tudo");
    expect(papel).toHaveBeenCalledWith("tudo", C1, {
      irregular: irregular(),
      envios: abertos,
      empresa: EMPRESA,
    });
    // caminhão que saiu do checklist e ainda tem defeito aberto não está no painel
    const semPainel = { painel: { ...painel, caminhoes: [] } };
    await tocar(tela({}, [], semPainel), "Baixar a lista de tudo");
    expect(papel.mock.lastCall[1]).toEqual({ id: "c1", apelido: "Caminhão 1" });
  });

  it("quem não pode editar só baixa as listas", () => {
    const so = tela({ posso_editar: false, eu_decido: false }, [envio(), OFICINA]);
    expect(texto(so)).toContain("2 ferramentas com laudo vencido");
    expect(
      new Set(nomes(so).filter((n) => !n.includes("Freio") && !n.includes("Revisão")))
    ).toEqual(new Set(["Baixar a lista de tudo", "Baixar a lista"]));
    expect(texto(so)).not.toMatch(/Enviar para|Chegou|Anexar|Cancelar/);
  });

  it("sem a função no banco, nada de enviar, e as ferramentas continuam na lista", () => {
    const t = texto(tela({}, [], { envios: undefined }));
    expect(t).not.toMatch(/Enviar para|Baixar a lista|Na manutenção|Envios encerrados/);
    expect(t).toContain("Ferramentas com laudo vencido (3)");
    expect(t).toContain("Ferramentas quebradas ou para manutenção (1)");
  });
});

describe("Enviar para manutenção, em cada ferramenta", () => {
  const BOTAO = "Enviar para manutenção";
  /** A tela cortada nos três grupos de ferramentas: [o que vem antes, laudo vencido, quebradas, as que faltam]. */
  const grupos = (pagina) =>
    texto(pagina).split(
      /Ferramentas (?:com laudo vencido|quebradas ou para manutenção|que faltam) \(\d+\)/
    );

  it("fica ao lado do Resolver nas de laudo vencido e nas quebradas; nas que faltam, não", () => {
    const [, laudo, conserto, falta] = grupos(tela());
    const comBotao = (grupo) => grupo.match(/Resolver Enviar para manutenção/g) ?? [];
    expect(comBotao(laudo)).toHaveLength(3);
    expect(comBotao(conserto)).toHaveLength(1);
    expect(falta).toMatch(/Cones Faltam 3 .*Resolver$/);
    expect(falta).not.toContain(BOTAO);
    expect(nomes(tela()).filter((n) => n === BOTAO)).toHaveLength(4);
    expect(nomes(tela()).filter((n) => n === "Resolver")).toHaveLength(5);
  });

  it("os dois botões têm a mesma altura, e em tela estreita um vai para baixo do outro", () => {
    const [, par] = html(tela()).match(
      /<div class="flex flex-wrap gap-2 empty:hidden">(<button[^>]*>Resolver<\/button><button[^>]*>Enviar para manutenção<\/button>)<\/div>/
    );
    const classes = [...par.matchAll(/class="([^"]*)"/g)].map(([, classe]) => classe);
    expect(classes).toHaveLength(2);
    for (const classe of classes) {
      expect(classe.match(/(?<![\w:-])h-\d+/g)).toEqual(["h-12"]); // 48 px
      expect(classe).toContain("flex-1 md:flex-none");
    }
  });

  it("onde dá para enviar, o botão escuro é o de enviar e o Resolver fica claro; nas que faltam, o Resolver continua escuro", () => {
    const ESCURO = "bg-primary";
    const CLARO = "border-input bg-background";
    /** [nome do botão, se é escuro], na ordem da tela, só os dos cartões das ferramentas. */
    const cores = (pagina) =>
      [...html(pagina).matchAll(/<button[^>]*class="([^"]*)"[^>]*>(Resolver|Enviar para manutenção)</g)] // prettier-ignore
        .map(([, classe, nome]) => {
          expect(classe.includes(ESCURO)).not.toBe(classe.includes(CLARO));
          return [nome, classe.includes(ESCURO)];
        });
    const par = [
      ["Resolver", false],
      [BOTAO, true],
    ];
    // 3 de laudo vencido, 1 quebrada e, por último, os Cones que faltam
    expect(cores(tela())).toEqual([...par, ...par, ...par, ...par, ["Resolver", true]]);
    // sem a função no banco não há o que enviar: o Resolver é o único, e continua escuro
    expect(cores(tela({}, [], { envios: undefined }))).toEqual(Array(5).fill(["Resolver", true]));
  });

  it("a que a equipe escreveu que não está ali fica nas que faltam, mas tem o botão: a frase pode ter sido mal lida", async () => {
    const ESCADA = ferramenta("f6", "Escada", { texto: "Não está aqui, está com o Davi" });
    const pagina = tela({ ferramentas: [SERROTE, CONES, ESCADA] });
    const [, , falta] = grupos(pagina);
    expect(falta).toMatch(/Cones .* Resolver Escada .* Resolver Enviar para manutenção$/);
    // nela, o botão escuro continua sendo o Resolver
    const [, resolver, enviar] = html(pagina).match(
      /Escada(?:(?!<li).)*<button[^>]*class="([^"]*)"[^>]*>Resolver<(?:(?!<li).)*<button[^>]*class="([^"]*)"[^>]*>Enviar para manutenção</s
    );
    expect([resolver, enviar].map((classe) => classe.includes("bg-primary"))).toEqual([
      true,
      false,
    ]);
    // o botão dela abre o conserto só com ela marcada; o do caminhão não a leva
    expect(caixas(await depois(pagina, [BOTAO, 1]))).toEqual([
      "x Escada Não está aqui, está com o Davi",
      "- Serrote Quebrou",
    ]);
    expect(caixas(await depois(pagina, "Enviar para conserto"))).toEqual(["x Serrote Quebrou"]);
  });

  it("abre a mesma folha, no destino da ferramenta, só com ela marcada e as outras logo abaixo", async () => {
    const daVara = await depois(tela(), BOTAO);
    expect(texto(daVara)).toContain("Enviar para o laboratório Caminhão 1 Para quem?");
    expect(caixas(daVara)).toEqual([
      "x Vara de manobra Venceu",
      "- Luva isolante Tá vencida",
      "- Bastão Venceu É do eletricista Davi",
    ]);
    // a segunda do caminhão passa para a frente da primeira
    expect(caixas(await depois(tela(), [BOTAO, 1]))).toEqual([
      "x Luva isolante Tá vencida",
      "- Vara de manobra Venceu",
      "- Bastão Venceu É do eletricista Davi",
    ]);
    // a do outro caminhão abre no caminhão dela
    const doBastao = await depois(tela(), [BOTAO, 2]);
    expect(texto(doBastao)).toContain("Enviar para o laboratório Caminhão 2 Para quem?");
    expect(caixas(doBastao)).toEqual([
      "x Bastão Venceu É do eletricista Davi",
      "- Vara de manobra Venceu",
      "- Luva isolante Tá vencida",
    ]);
    // a quebrada vai para o conserto
    const doSerrote = await depois(tela(), [BOTAO, 3]);
    expect(texto(doSerrote)).toContain("Enviar para conserto Caminhão 1 Para quem?");
    expect(caixas(doSerrote)).toEqual(["x Serrote Quebrou"]);
  });

  it("Marcar todas continua valendo: as outras do caminhão entram, as dos outros não", async () => {
    const todas = await depois(tela(), BOTAO, "Marcar todas");
    expect(caixas(todas)).toEqual([
      "x Vara de manobra Venceu",
      "x Luva isolante Tá vencida",
      "- Bastão Venceu É do eletricista Davi",
    ]);
  });

  it("grava pela mesma função, com um item só, e a folha continua aberta para baixar a lista", async () => {
    banco.dados = { fornecedor_id: "x1" };
    const devolvido = envio({ itens: [item({ pendencia_id: "f1", nome: "Vara de manobra" })] });
    gravado.mockResolvedValue(devolvido);
    const recarregar = vi.fn();
    const pagina = tela({}, [], { recarregar });
    const pronta = await depois(pagina, BOTAO, "Enviar e baixar a lista");
    expect(gravado).toHaveBeenCalledOnce();
    const [funcao, empresaId, dados] = gravado.mock.lastCall;
    expect([funcao, empresaId, dados.tipo]).toEqual(["enviar", "e1", "laboratorio"]);
    expect(dados.itens).toEqual([
      {
        pendencia_id: "f1",
        nome: "Vara de manobra",
        quantidade: 1,
        motivo: "Laudo vencido",
        serie: "",
        vence: "",
      },
    ]);
    expect(recarregar).toHaveBeenCalledOnce();
    // a tela não tem como saber se o navegador deixou baixar: não afirma que baixou
    expect(texto(pronta)).toContain(
      "Envio 3 gravado. Laboratório Vale: 1 ferramenta, 1 peça. Mandei baixar a lista. Se ela não apareceu, toque em Baixar de novo. Ela vai junto, para o fornecedor conferir e assinar. Baixar de novo"
    );
    expect(texto(pronta)).not.toContain("A lista baixou");
    expect(papel).toHaveBeenCalledOnce();
  });

  it("some para quem não pode editar e sem a função no banco; o Resolver continua igual", () => {
    const soOlha = tela({ posso_editar: false, eu_decido: false });
    expect(nomes(soOlha)).not.toContain(BOTAO);
    expect(nomes(soOlha)).not.toContain("Resolver");
    // sem a função no banco, quem edita continua resolvendo
    const semFuncao = tela({}, [], { envios: undefined });
    expect(nomes(semFuncao)).not.toContain(BOTAO);
    expect(nomes(semFuncao).filter((n) => n === "Resolver")).toHaveLength(5);
    expect(grupos(semFuncao)[1]).toMatch(/Vara de manobra .*Resolver Luva isolante .*Resolver/);
  });

  it("a que já foi num envio não tem botão: sai da lista até voltar", () => {
    const foi = envio({ itens: [item({ pendencia_id: "f1" })] });
    const pagina = tela({}, [foi]);
    expect(nomes(pagina).filter((n) => n === BOTAO)).toHaveLength(3);
    expect(grupos(pagina)[1]).not.toContain("Vara de manobra");
  });

  it("a que voltou reprovada diz de qual envio e por quê: ninguém manda de novo sem saber", () => {
    const voltou = { fora: 0, situacao: "sem_conserto" };
    const acabou = envio({
      aberto: false,
      itens: [
        item({ ...voltou, pendencia_id: "f1", sem_conserto: 1, volta_texto: "Trincada" }),
        item({ ...voltou, id: "i2", pendencia_id: "f2", quantidade: 2, boas: 1, sem_conserto: 1 }),
        item({ id: "i3", pendencia_id: "f5", boas: 1, fora: 0, situacao: "voltou" }),
      ],
    });
    const pagina = tela({}, [acabou]);
    const [, laudo] = grupos(pagina);
    expect(laudo).toContain("Envio 3, Laboratório Vale: Reprovada: Trincada Venceu Desde hoje");
    expect(laudo).toContain("Envio 3, Laboratório Vale: 1 aprovada, 1 reprovada Tá vencida");
    // só as duas: a que voltou boa não ganha a linha, e as dos outros grupos também não
    expect(texto(pagina).match(/Envio 3, Laboratório Vale:/g)).toHaveLength(2);
    expect(html(pagina)).toContain(
      '<p class="break-words font-medium text-amber-800">Envio 3, Laboratório Vale: Reprovada: Trincada</p>'
    );
    // continua dando para enviar de novo, e sem a função no banco a linha não existe
    expect(nomes(pagina).filter((n) => n === BOTAO)).toHaveLength(4);
    expect(texto(tela({}, [], { envios: undefined }))).not.toContain("Envio 3,");
  });
});

describe("Na manutenção", () => {
  it("o envio aberto: para quem, quantas, desde quando, o dia de voltar e os nomes", () => {
    const itens = [item(), item({ id: "i2", nome: "Vara", quantidade: 2, fora: 2 })];
    const aberto = tela({ problemas: [], ferramentas: [] }, [envio({ itens })]);
    expect(texto(aberto)).toBe(
      "Na manutenção (1) Envio 3: Laboratório Vale Volta em 10/01/2027 Caminhão 1 2 ferramentas, 3 peças. Saiu em 20/12/2026. Aterramento Vara (2) Chegou Baixar a lista Anexar laudo ou nota Cancelar envio"
    );
    const atrasado = tela({}, [envio({ volta_prevista: "2026-12-27" })]);
    expect(html(atrasado)).toMatch(/bg-red-100[^>]*>.*?Era para voltar em 27\/12\/2026/);
  });

  it("mais de seis nomes ficam dobrados; de dois caminhões, cada parte com o nome dele", () => {
    const n = (quantos, extra) =>
      Array.from({ length: quantos }, (_, i) => item({ id: `i${i}`, nome: `F${i}`, ...extra }));
    const nomesDobrados = (itens) => html(tela({ ferramentas: [] }, [envio({ itens })]));
    expect(nomesDobrados(n(6))).not.toContain("<details");
    expect(texto(nomesDobrados(n(7)))).toContain("Ver as 7 ferramentas F0 F1");
    // o aviso da equipe não fica escondido: com ele, a lista nasce aberta
    expect(nomesDobrados(n(7))).not.toContain("<details open");
    const avisada = [...n(6), item({ id: "i6", nome: "F6", boa_em: as("07:00") })];
    expect(nomesDobrados(avisada)).toContain("<details open");
    const dois = [item({ caminhao: "Caminhão 2", nome: "Vara" }), item({ id: "i2" })];
    expect(texto(nomesDobrados(dois))).toContain(
      "Caminhão 2, Caminhão 1 2 ferramentas, 2 peças. Saiu em 20/12/2026. Caminhão 2 Vara Caminhão 1 Aterramento"
    );
  });

  it("o que já voltou aparece na linha, e aí não dá mais para cancelar", () => {
    const itens = [
      item({ boas: 1, fora: 0, situacao: "voltou" }),
      item({ id: "i2", nome: "Vara", quantidade: 3, boas: 1, sem_conserto: 1, fora: 1 }),
    ];
    const t = texto(tela({}, [envio({ itens })]));
    expect(t).toContain("2 ferramentas, 4 peças. Saiu em 20/12/2026. Falta voltar 1 peça.");
    expect(t).toContain(
      "Aterramento: Aprovada Vara (3): 1 aprovada, 1 reprovada, falta voltar 1 Chegou"
    );
    expect(t).not.toContain("Cancelar envio");
  });

  it("a do eletricista diz de quem é: duas com o mesmo nome não se confundem", () => {
    const itens = [
      item({ nome: "Luva", quantidade: 2, boas: 2, fora: 0, situacao: "voltou", quem: "Davi" }),
      item({ id: "i2", nome: "Luva", quem: null }),
    ];
    expect(texto(tela({}, [envio({ itens })]))).toContain(
      "Luva (2), do eletricista Davi: 2 aprovadas Luva Chegou"
    );
  });

  it("o que a equipe avisou depois do envio fica debaixo da ferramenta: o ruim em vermelho, o BOM como lembrete", () => {
    const depois = { tipo: "falta", faltam: 1, texto: null, por: "Ana da Turma", em: as("07:20") };
    const boa_em = "2026-12-27T07:20:00-03:00";
    const itens = [
      item({ nome: "Luva", quantidade: 2, fora: 2, depois, boa_em }),
      item({ id: "i2", nome: "Vara", depois: null, boa_em }),
      item({ id: "i3", nome: "Bastão" }), // o banco antigo não manda as chaves
    ];
    const nadaMais = { problemas: [], ferramentas: [] };
    const pagina = tela(nadaMais, [envio({ itens })]);
    expect(texto(pagina)).toContain(
      "Luva (2) A equipe avisou depois do envio: falta 1. Ana da Turma, hoje às 7:20 Vara A equipe marcou BOM em 27/12. Se já voltou, registre em Chegou. Bastão Chegou Baixar a lista"
    );
    // vermelho é o que está pendente
    const cores = [...html(pagina).matchAll(/<span class="block ([^"]*)">A equipe (\w+)/g)];
    expect(cores.map(([, classe, verbo]) => [verbo, classe.match(/text-\w+-\d+/)?.[0]])).toEqual([
      ["avisou", "text-red-800"],
      ["marcou", "text-amber-900"],
    ]);
    // a linha que já voltou não avisa mais: a ferramenta está de novo na lista de baixo
    const voltou = { boas: 1, fora: 0, situacao: "voltou" };
    const meio = [item({ ...voltou, depois, boa_em }), item({ id: "i2", nome: "Vara" })];
    expect(texto(tela(nadaMais, [envio({ itens: meio })]))).toContain(
      "Aterramento: Aprovada Vara Chegou"
    );
  });

  it("na oficina, o caminhão, os serviços e O caminhão voltou", () => {
    expect(texto(tela({}, [OFICINA]))).toContain(
      "Envio 5: Oficina do Bairro Volta em 10/01/2027 Caminhão 1 3 serviços. Saiu em 20/12/2026. Freio Revisão do caminhão Trocar a palheta O caminhão voltou Baixar a lista Anexar laudo ou nota Cancelar envio"
    );
  });

  it("Chegou abre a folha da volta daquele envio; na oficina, a do caminhão", async () => {
    const pagina = tela({}, [envio(), OFICINA]);
    expect(texto(pagina)).not.toContain("Voltou em");
    expect(texto(await depois(pagina, "Chegou"))).toContain(
      "Chegou Envio 3: Laboratório Vale Voltou em Aterramento Aprovada Reprovada"
    );
    expect(texto(await depois(pagina, "O caminhão voltou"))).toContain(
      "O caminhão voltou Envio 5: Oficina do Bairro · Caminhão 1 Voltou em"
    );
  });

  it("o que está fora sai das contas do alto e dos grupos de baixo", () => {
    const itens = [item({ pendencia_id: "f1" }), item({ id: "i2", pendencia_id: "f3" })];
    const t = texto(tela({}, [envio({ itens }), OFICINA]));
    expect(t).toMatch(
      /^Enviar para manutenção Caminhão 1 1 ferramenta com laudo vencido Enviar para o laboratório 1 ferramenta faltando Baixar/
    );
    expect(t).toContain("Ferramentas com laudo vencido (2)");
    expect(t).not.toContain("Ferramentas quebradas ou para manutenção");
    // o defeito que está na oficina continua para decidir: a lista não decide nada
    expect(t).toContain("Para decidir (2) Freio: Não segura");
  });

  it("baixar de novo: na oficina vai o caminhão do painel, com a placa e o KM", async () => {
    await tocar(tela({}, [envio(), OFICINA]), "Baixar a lista");
    expect(papel).toHaveBeenLastCalledWith("envio", envio(), EMPRESA, undefined);
    await tocar(tela({}, [envio(), OFICINA]), "Baixar a lista", 1);
    expect(papel).toHaveBeenLastCalledWith("envio", OFICINA, EMPRESA, C1);
  });

  it("cancelar pergunta por quê; sem motivo não grava", async () => {
    const nadaMais = { ferramentas: [], problemas: [] };
    const recarregar = vi.fn();
    const cancelar = () => tela(nadaMais, [envio()], { recarregar });
    banco.motivo = " ";
    expect(texto(cancelar())).toMatch(
      /Cancelar o envio 3\? Laboratório Vale Por que está cancelando\? .*Escreva o motivo\. Cancelar envio$/
    );
    expect(botoes(cancelar()).at(-1)).toEqual({ nome: "Cancelar envio", travado: true });
    banco.motivo = "Foi engano";
    expect(texto(cancelar())).toContain("O que saiu da lista volta para ela.");
    await tocar(cancelar(), "Cancelar envio", 1); // o primeiro é o do cartão
    expect(gravado).toHaveBeenLastCalledWith("cancelar", "e3", "Foi engano");
    expect(recarregar).toHaveBeenCalledOnce();
    // outra pessoa registrou a volta nesse meio tempo: o banco recusa, e a pergunta diz por quê
    banco.erro = "Já voltou alguma coisa deste envio.";
    expect(avisoEmCimaDe(naFolha(cancelar()), "Cancelar envio")).toBe(banco.erro);
  });

  it("o toque em Cancelar envio é que abre a pergunta; antes dele não há nada para escrever", async () => {
    const pagina = tela({ ferramentas: [], problemas: [] }, [envio()]);
    expect(texto(pagina)).not.toContain("Por que está cancelando?");
    expect(texto(await depois(pagina, "Cancelar envio"))).toContain(
      "Cancelar o envio 3? Laboratório Vale Por que está cancelando? Escreva o motivo. Cancelar envio"
    );
  });

  it("anexar: vai para o lugar dos laudos e entra no envio; tentar de novo não sobe outra vez", async () => {
    const laudo = { name: "Laudo novo.pdf", type: "application/pdf", size: 1000 };
    const recarregar = vi.fn();
    html(tela({}, [envio()], { recarregar }));
    subir.mockResolvedValue({ ref: "laudos/e1/1.pdf" });
    gravado.mockRejectedValueOnce(new Error("Sem internet. Confira e tente de novo."));
    await expect(toques.escolher(laudo)).rejects.toThrow("Sem internet");
    await toques.escolher(laudo);
    expect(subir.mock.calls).toEqual([[{ file: laudo, bucket: "laudos" }]]);
    expect(gravado).toHaveBeenLastCalledWith("anexar", "e3", "laudos/e1/1.pdf", "Laudo novo.pdf");
    expect(recarregar).toHaveBeenCalledOnce();
    // o que não serve nem sobe
    const planilha = { ...laudo, type: "text/csv" };
    await expect(toques.escolher(planilha)).rejects.toThrow(
      "O arquivo tem de ser PDF, JPG ou PNG."
    );
    expect(subir).toHaveBeenCalledOnce();
    // o erro do armazenamento vem em inglês
    subir.mockRejectedValue(new Error("Failed to fetch"));
    await expect(toques.escolher({ ...laudo })).rejects.toThrow("Confira a internet");
  });

  it("só com envio aberto, a tela não diz que está tudo em dia", () => {
    const vazio = { problemas: [], ferramentas: [] };
    expect(texto(tela(vazio, [envio()]))).not.toContain("Está tudo em dia");
    expect(texto(tela(vazio, []))).toBe("Nada para decidir. Está tudo em dia.");
  });
});

describe("Envios encerrados", () => {
  it("dobrados no fim: como voltou, os arquivos e anexar; no cancelado, quem e por quê", () => {
    const acabou = envio({
      aberto: false,
      itens: [
        item({ boas: 1, fora: 0, situacao: "voltou" }),
        item({
          id: "i2",
          nome: "Vara",
          sem_conserto: 1,
          fora: 0,
          situacao: "sem_conserto",
          volta_texto: "Trincada",
        }),
      ],
      arquivos: [{ id: "a1", ref: "laudos/e1/novo.pdf", nome: "Laudo novo.pdf" }],
    });
    const cancelado = envio({
      id: "e2",
      numero: 2,
      aberto: false,
      cancelado_em: as("09:00"),
      cancelado_por: "Rita da Segurança",
      cancelado_motivo: "Foi engano",
      itens: [item({ fora: 0, situacao: "cancelado" })],
    });
    const pagina = tela({ ferramentas: [], problemas: [] }, [acabou, cancelado]);
    const t = texto(pagina);
    expect(t).toMatch(/Envios encerrados \(2\) Ver Esconder Envio 3: Laboratório Vale Encerrado/);
    expect(t).toContain(
      "Aterramento: Aprovada Vara: Reprovada: Trincada Laudo novo.pdf Baixar a lista Anexar laudo ou nota Envio 2"
    );
    expect(t).toMatch(
      /Envio 2: Laboratório Vale Cancelado .*Cancelado por Rita da Segurança, hoje às 9:00: Foi engano Aterramento Baixar a lista$/
    );
    expect(html(pagina).match(/<details[^>]*>/)[0]).not.toContain("open");
    expect(t).not.toMatch(/Chegou|Cancelar envio/);
  });
});

describe("a folha Enviar", () => {
  const folha = (tipo, extra) => (
    <Enviar
      tipo={tipo}
      caminhao={{ id: "c1", nome: "Caminhão 1" }}
      painel={painel}
      irregular={irregular()}
      envios={[]}
      empresa={EMPRESA}
      recarregar={nada}
      aoFechar={nada}
      {...extra}
    />
  );
  const PECA = { localizacao: "AAA1A11", quantidade_estoque: 1 };

  it("as deste caminhão já marcadas; as dos outros embaixo, sem marcar, e o que a equipe disse", () => {
    const t = texto(folha("laboratorio"));
    expect(t).toMatch(
      /Enviar para o laboratório Caminhão 1 Para quem\? .*O que vai\? .*Colocar outra .*Saiu em .*Volta em .*Observação/
    );
    expect(caixas(folha("laboratorio"))).toEqual([
      "x Vara de manobra Venceu",
      "x Luva isolante Tá vencida",
      "- Bastão Venceu É do eletricista Davi",
    ]);
    expect(t.indexOf("Caminhão 2")).toBeGreaterThan(t.indexOf("Luva isolante"));
    expect(nomes(folha("laboratorio")).filter((n) => n === "Marcar todas")).toHaveLength(1);
    expect(caixas(folha("conserto"))).toEqual(["x Serrote Quebrou"]);
  });

  it("o número de série vem do cadastro, e avisa quando a conta não bate", () => {
    banco.pecas = [
      { ...PECA, descricao: "BASTÃO DE MANOBRA COM CABEÇOTE", numero_serie: "0000512" },
      { ...PECA, descricao: "LUVA ISOLANTE", numero_serie: "77", quantidade_estoque: 4 },
    ];
    const h = html(folha("laboratorio"));
    expect(h).toMatch(/<textarea[^>]*>0000512<\/textarea>/);
    // "Quantas" só na que são mais de uma
    expect(texto(h).match(/Quantas/g)).toHaveLength(1);
    expect(texto(h)).toContain("No cadastro são 4.");
  });

  it("sem escolher para quem, o botão espera e diz o que falta", () => {
    const f = folha("laboratorio");
    expect(texto(f)).toMatch(/Escolha para quem vai\. Enviar e baixar a lista$/);
    expect(botao(f, "Enviar e baixar a lista").travado).toBe(true);
  });

  /** A frase do que falta, que fica em cima do botão, e se ele está esperando. */
  const espera = (f) => [
    html(f).match(
      /<p class="text-slate-600">([^<]*)<\/p><button[^>]*>Enviar e baixar a lista/
    )?.[1],
    botao(f, "Enviar e baixar a lista").travado,
  ];

  it("pelo botão de uma ferramenta, só ela vem marcada, na frente das outras do caminhão", async () => {
    banco.dados = { fornecedor_id: "x1" };
    const daLuva = folha("laboratorio", { so: "f2" });
    expect(caixas(daLuva)).toEqual([
      "x Luva isolante Tá vencida",
      "- Vara de manobra Venceu",
      "- Bastão Venceu É do eletricista Davi",
    ]);
    expect(texto(daLuva)).toContain(
      "Para Laboratório Vale: 1 ferramenta, 2 peças. Na volta, toque em Chegou."
    );
    // Marcar todas e Desmarcar todas mexem só nas do caminhão
    expect(caixas(await depois(daLuva, "Marcar todas"))).toEqual([
      "x Luva isolante Tá vencida",
      "x Vara de manobra Venceu",
      "- Bastão Venceu É do eletricista Davi",
    ]);
    expect(espera(await depois(daLuva, "Desmarcar todas"))).toEqual([
      "Marque pelo menos uma ferramenta.",
      true,
    ]);
  });

  it("sem nada marcado não grava: pede uma ferramenta; na oficina, um defeito", async () => {
    banco.dados = { fornecedor_id: "x1" };
    const vazia = await depois(folha("laboratorio"), "Desmarcar todas");
    expect(caixas(vazia)).toEqual([
      "- Vara de manobra Venceu",
      "- Luva isolante Tá vencida",
      "- Bastão Venceu É do eletricista Davi",
    ]);
    expect(espera(vazia)).toEqual(["Marque pelo menos uma ferramenta.", true]);
    expect(caixas(await depois(folha("laboratorio"), "Desmarcar todas", "Marcar todas"))).toEqual([
      "x Vara de manobra Venceu",
      "x Luva isolante Tá vencida",
      "- Bastão Venceu É do eletricista Davi",
    ]);
    banco.dados = { fornecedor_id: "x2", linhas: { p1: { marcada: false } } };
    expect(espera(folha("oficina"))).toEqual(["Marque pelo menos um defeito.", true]);
  });

  it("Colocar outra abre a linha para escrever, e sem o nome não grava; Tirar desfaz", async () => {
    banco.dados = { fornecedor_id: "x1" };
    const comOutra = await depois(folha("laboratorio"), "Colocar outra");
    expect(texto(comOutra)).toContain("Nome da ferramenta Quantas");
    expect(nomes(comOutra)).toContain("Tirar");
    expect(espera(comOutra)).toEqual(["Escreva o nome da que você colocou.", true]);
    const semOutra = await depois(folha("laboratorio"), "Colocar outra", "Tirar");
    expect(texto(semOutra)).not.toContain("Nome da ferramenta");
    expect(espera(semOutra)[1]).toBe(false);
    // na oficina o que se escreve é o serviço, e não se conta peça
    banco.dados = { fornecedor_id: "x2" };
    const servico = await depois(folha("oficina"), "Colocar outro serviço");
    expect(texto(servico)).toContain("O que é para fazer");
    expect(texto(servico)).not.toContain("Quantas");
    expect(espera(servico)).toEqual(["Escreva o que é para fazer.", true]);
  });

  it("quantas vão e os dois dias: o que estiver errado é dito antes de gravar", () => {
    const com = (dados) => {
      banco.dados = { fornecedor_id: "x1", ...dados };
      return espera(folha("laboratorio"));
    };
    expect(com({ linhas: { f2: { quantidade: "0" } } })).toEqual([
      "Escreva quantas vão: Luva isolante.",
      true,
    ]);
    expect(com({ saiu_em: "2026-11-27" })).toEqual([
      "Confira o dia em que saiu: de 28/11/2026 até hoje.",
      true,
    ]);
    expect(com({ volta_prevista: "2026-12-27" })).toEqual([
      "Confira o dia de voltar: de 28/12/2026 até 28/12/2027.",
      true,
    ]);
    expect(com({ saiu_em: "2026-12-20", volta_prevista: "2026-12-27" })[1]).toBe(false);
  });

  it("no conserto, a que tem mais de uma igual nasce com Quantas em branco; no laboratório, com todas", () => {
    const TESOURAS = ferramenta("f6", "Tesoura", { texto: "Cabo frouxo", quantidade: 20 });
    const com = (tipo, linhas = {}, envios = []) => {
      banco.dados = { fornecedor_id: "x1", linhas };
      return folha(tipo, { irregular: irregular({ ferramentas: [TESOURAS, LUVA] }), envios });
    };
    const quantas = (f) => html(f).match(/Quantas<\/span><input[^>]*value="([^"]*)"/)?.[1];
    // quase nunca vão as 20: a pessoa escreve quantas, e até lá o botão espera
    expect(quantas(com("conserto"))).toBe("");
    expect(espera(com("conserto"))).toEqual(["Escreva quantas vão: Tesoura.", true]);
    const uma = com("conserto", { f6: { quantidade: "1" } });
    expect(quantas(uma)).toBe("1");
    expect(texto(uma)).toContain("Para Laboratório Vale: 1 ferramenta, 1 peça.");
    expect(espera(uma)[1]).toBe(false);
    // ao laboratório vão todas as que venceram
    expect(quantas(com("laboratorio"))).toBe("2");
    expect(texto(com("laboratorio"))).toContain("Para Laboratório Vale: 1 ferramenta, 2 peças.");
    // uma já voltou reprovada, e pode ir só a outra: se fosse com 2, a reprovada sairia da lista
    const ruim = { pendencia_id: "f2", sem_conserto: 1, fora: 0, situacao: "sem_conserto" };
    const reprovada = envio({ aberto: false, itens: [item(ruim)] });
    expect(quantas(com("laboratorio", {}, [reprovada]))).toBe("");
    expect(espera(com("laboratorio", {}, [reprovada]))).toEqual([
      "Escreva quantas vão: Luva isolante.",
      true,
    ]);
  });

  it("não vai mais do que o caminhão tem: a frase diz quantas são, e o botão espera", () => {
    const TESOURAS = ferramenta("f6", "Tesoura", { texto: "Cabo frouxo", quantidade: 20 });
    const com = (tipo, linhas, outras = []) => {
      banco.dados = { fornecedor_id: "x1", linhas, outras };
      return espera(folha(tipo, { irregular: irregular({ ferramentas: [TESOURAS, LUVA] }) }));
    };
    expect(com("conserto", { f6: { quantidade: "21" } })).toEqual([
      "Tesoura: aqui são 20. Confira quantas vão.",
      true,
    ]);
    expect(com("conserto", { f6: { quantidade: "20" } })[1]).toBe(false);
    expect(com("laboratorio", { f2: { quantidade: "3" } })).toEqual([
      "Luva isolante: aqui são 2. Confira quantas vão.",
      true,
    ]);
    // a escrita à mão não é da lista do caminhão: vai até 999
    const outra = [{ chave: 1, nome: "Lona", quantidade: "999" }];
    expect(com("laboratorio", {}, outra)[1]).toBe(false);
  });

  it("fornecedor novo troca a lista pelos três campos, e dá para voltar ao cadastro", async () => {
    const novo = await depois(folha("conserto"), "Fornecedor novo");
    expect(texto(novo)).toMatch(/Nome do fornecedor Telefone .*CNPJ .*Escolher do cadastro/);
    expect(nomes(novo)).not.toContain("Fornecedor novo");
    const doCadastro = await depois(folha("conserto"), "Fornecedor novo", "Escolher do cadastro");
    expect(nomes(doCadastro)).toContain("Fornecedor novo");
    expect(texto(doCadastro)).not.toContain("Nome do fornecedor");
  });

  it("se o cadastro de fornecedores não vier, diz por quê e deixa tentar de novo ou escrever um novo", async () => {
    banco.fornecedores = new Error("Sem internet. Confira e tente de novo.");
    banco.reler = vi.fn();
    const f = folha("laboratorio");
    expect(texto(f)).toContain(
      "Sem internet. Confira e tente de novo. Tentar de novo Fornecedor novo"
    );
    await tocar(f, "Tentar de novo");
    expect(banco.reler).toHaveBeenCalledOnce();
  });

  it("o que o banco recusa aparece em cima do botão, com as palavras dele", () => {
    banco.dados = { fornecedor_id: "x1" };
    for (const frase of [
      "Luva isolante já está no envio 3.",
      "Cones está faltando. Não dá para mandar.",
    ]) {
      banco.erro = frase;
      expect(avisoEmCimaDe(folha("laboratorio"), "Enviar e baixar a lista")).toBe(frase);
    }
  });

  it("grava só o que está marcado, e o papel sai com o aviso da conta", async () => {
    banco.pecas = [
      { ...PECA, descricao: "LUVA ISOLANTE", numero_serie: "77", quantidade_estoque: 4 },
    ];
    banco.dados = {
      fornecedor_id: "x1",
      linhas: { f1: { marcada: false }, f5: { marcada: true, serie: "B-9" } },
      outras: [{ chave: 1, nome: "Detector de tensão", quantidade: "2" }],
    };
    expect(texto(folha("laboratorio"))).toContain(
      "Para Laboratório Vale: 3 ferramentas, 5 peças. Na volta, toque em Chegou."
    );
    const devolvido = envio({ itens: [item({ pendencia_id: "f2" }), item({ id: "i2" })] });
    gravado.mockResolvedValue(devolvido);
    const recarregar = vi.fn();
    await tocar(folha("laboratorio", { recarregar }), "Enviar e baixar a lista");
    const [, empresaId, dados] = gravado.mock.lastCall;
    expect(empresaId).toBe("e1");
    expect(dados).toEqual({
      id: expect.stringMatching(/^[\da-f-]{36}$/),
      tipo: "laboratorio",
      caminhao_id: "c1",
      fornecedor_id: "x1",
      saiu_em: HOJE,
      volta_prevista: null,
      observacao: null,
      itens: [
        {
          pendencia_id: "f2",
          nome: "Luva isolante",
          quantidade: 2,
          motivo: "Laudo vencido",
          serie: "77",
          vence: "",
        },
        {
          pendencia_id: "f5",
          nome: "Bastão",
          quantidade: 1,
          motivo: "Laudo vencido",
          serie: "B-9",
          vence: "",
        },
        { nome: "Detector de tensão", quantidade: 2 },
      ],
    });
    expect(recarregar).toHaveBeenCalled();
    await assentar();
    const [, noPapel, empresa] = papel.mock.lastCall;
    expect(noPapel.itens[0].aviso).toBe("No cadastro são 4.");
    expect(empresa).toBe(EMPRESA);
    // a mensagem do WhatsApp sai do mesmo envio, e leva o mesmo aviso
    const pronta = await depois(folha("laboratorio"), "Enviar e baixar a lista");
    const [, mensagem] = pronta.match(/href="https:\/\/wa\.me\/\d*\?text=([^"]*)"/);
    expect(decodeURIComponent(mensagem)).toMatch(/\n1\. .*\. No cadastro são 4\.\n2\. /);
  });

  it("se a gravação falhar, não baixa papel nenhum e a folha continua como estava", async () => {
    banco.dados = { fornecedor_id: "x1" };
    gravado.mockRejectedValue(new Error("Sem internet. Confira e tente de novo."));
    const recarregar = vi.fn();
    const toque = tocar(folha("laboratorio", { recarregar }), "Enviar e baixar a lista");
    await expect(toque).rejects.toThrow("Sem internet");
    expect(papel).not.toHaveBeenCalled();
    expect(recarregar).not.toHaveBeenCalled();
  });

  it("fornecedor novo: nome, telefone e CNPJ, no lugar da lista", async () => {
    banco.dados = { eNovo: true };
    expect(texto(folha("conserto"))).toMatch(
      /Nome do fornecedor Telefone .*CNPJ .*Escolher do cadastro .*Escreva o nome do fornecedor\./
    );
    // o que tinha sido escolhido na lista não vai junto, e o CNPJ vai limpo mesmo de quem não saiu do campo
    const novo = { nome: "Afiação Silva", telefone: "(34) 3333-0000", cnpj: "44.555.666/0001-99" };
    const colado = { ...novo, cnpj: "Afiação Silva, CNPJ nº 44555666000199" };
    banco.dados = { fornecedor_id: "x1", eNovo: true, novo: colado };
    gravado.mockResolvedValue(envio({ tipo: "conserto" }));
    await tocar(folha("conserto"), "Enviar e baixar a lista");
    expect(gravado.mock.lastCall[2]).toMatchObject({ fornecedor_novo: novo });
    expect(gravado.mock.lastCall[2]).not.toHaveProperty("fornecedor_id");
  });

  it("ao sair do campo, o CNPJ com letra fica como foi escrito, em maiúscula; o só de números ganha os pontos", () => {
    // cabe mais do que um CNPJ: colado com espaço na frente, o campo cortava os últimos números
    const CAMPO = /<input[^>]*maxLength="100"[^>]*value="([^"]*)"/;
    /** O que fica no campo depois de escrever e sair dele. */
    const aoSair = (cnpj) => {
      banco.dados = { eNovo: true, novo: { nome: "Afiação Exemplo", telefone: "", cnpj } };
      const f = folha("conserto");
      toques.mudou = new Map();
      toques.campos = [];
      try {
        expect(html(f).match(CAMPO)[1]).toBe(cnpj);
        toques.campos.find((campo) => campo.maxLength === 100).onBlur();
        return html(f).match(CAMPO)[1];
      } finally {
        toques.mudou = null;
      }
    };
    // com 3 letras sobram 11 algarismos, e ele virava um número com os pontos de um CPF
    expect(aoSair("44.abc.666/0001-99")).toBe("44.ABC.666/0001-99");
    expect(aoSair("44ABC66601DE99")).toBe("44ABC66601DE99");
    expect(aoSair("44555666000199")).toBe("44.555.666/0001-99");
    expect(aoSair(" 44.555.666/0001-99")).toBe("44.555.666/0001-99");
    expect(aoSair("")).toBe("");
  });

  it("oficina: os defeitos marcados, Fazer também? sem marcar, e a frase de que não para o caminhão", async () => {
    const f = folha("oficina");
    expect(caixas(f)).toEqual(["x Freio Não segura", "- Revisão do caminhão Venceu em 10/12/2026"]);
    expect(texto(f)).toMatch(/Enviar para a oficina Caminhão 1 .*Freio.*Fazer também\? .*Revisão/);
    expect(texto(f)).toContain("Colocar outro serviço");
    expect(texto(f)).not.toMatch(/Número de série|Quantas/);
    banco.dados = { fornecedor_id: "x2" };
    expect(texto(folha("oficina"))).toContain(
      "Para Oficina do Bairro: 1 serviço. A lista não para o caminhão. Para parar, decida no defeito."
    );
    gravado.mockResolvedValue(OFICINA);
    await tocar(folha("oficina"), "Enviar e baixar a lista");
    expect(gravado.mock.lastCall[2].itens).toEqual([
      { problema_id: "p1", nome: "Freio", quantidade: 1, motivo: "Não segura" },
    ]);
    await assentar();
    // com a placa e o KM no papel
    expect(papel).toHaveBeenLastCalledWith("envio", OFICINA, EMPRESA, C1);
  });

  it("gravado: baixar de novo, mandar no WhatsApp e fechar; se o papel não baixou, diz que está gravado", () => {
    const pronto = (erro) => (
      <Gravado
        envio={envio()}
        empresa={EMPRESA}
        erro={erro}
        ocupado={false}
        baixar={nada}
        aoFechar={nada}
      />
    );
    expect(texto(pronto())).toMatch(
      /^Envio 3 gravado\. .*Baixar de novo Mandar no WhatsApp Fechar$/
    );
    expect(html(pronto())).toMatch(/<a[^>]*href="https:\/\/wa\.me\/5534999990000\?text=/);
    expect(texto(pronto("Verifique sua conexão."))).toContain(
      "O envio está gravado, mas a lista não baixou. Verifique sua conexão."
    );
  });

  it("depois de gravar: Baixar de novo baixa o mesmo papel, sem gravar outra vez, e Fechar fecha", async () => {
    banco.dados = { fornecedor_id: "x1" };
    gravado.mockResolvedValue(envio());
    const aoFechar = vi.fn();
    const f = folha("laboratorio", { aoFechar });
    const pronta = await depois(f, "Enviar e baixar a lista", "Baixar de novo", "Fechar");
    expect(texto(pronta)).toMatch(
      /^Enviar para o laboratório Caminhão 1 Envio 3 gravado\. .*Mandei baixar a lista\. .*Baixar de novo Mandar no WhatsApp Fechar$/
    );
    expect(gravado).toHaveBeenCalledOnce();
    expect(papel).toHaveBeenCalledTimes(2);
    expect(papel.mock.calls[1]).toEqual(papel.mock.calls[0]);
    expect(aoFechar).toHaveBeenCalledOnce();
    // gravado, a folha não oferece mais enviar
    expect(nomes(pronta)).not.toContain("Enviar e baixar a lista");
  });
});

describe("a folha Chegou", () => {
  const folha = (e, extra, resto) => (
    <Chegou
      envio={e}
      irregular={irregular(extra)}
      recarregar={nada}
      irPara={nada}
      aoFechar={nada}
      {...resto}
    />
  );
  const tres = envio({
    itens: [
      item(),
      item({ id: "i2", nome: "Vara", quantidade: 3, fora: 3 }),
      item({ id: "i4", nome: "Bastão", boas: 1, fora: 0, situacao: "voltou" }),
    ],
  });

  it("voltou tudo certo num toque: todas as que estão fora, com quantas a tela mostrava", async () => {
    const f = folha(tres);
    expect(texto(f)).toMatch(
      /^Chegou Envio 3: Laboratório Vale Voltou em .*Aterramento Aprovada Reprovada Vara .*Aprovadas Reprovadas .*Voltou tudo certo$/
    );
    expect(texto(f)).not.toContain("Bastão"); // já tinha voltado
    gravado.mockResolvedValue(tres);
    const recarregar = vi.fn();
    await tocar(folha(tres, {}, { recarregar }), "Voltou tudo certo");
    expect(gravado).toHaveBeenLastCalledWith("voltou", "e3", {
      dia: HOJE,
      itens: [
        { id: "i1", fora: 1, boas: 1, sem_conserto: 0, texto: null },
        { id: "i2", fora: 3, boas: 3, sem_conserto: 0, texto: null },
      ],
    });
    expect(recarregar).toHaveBeenCalled();
  });

  it("linha por linha: grava só as marcadas, e pergunta por que a que não passou", async () => {
    const reprovada = { sem_conserto: 1, texto: "Trincado" };
    banco.dados = { voltas: { i1: reprovada } };
    expect(texto(folha(tres))).toContain("Por quê?");
    expect(texto(folha(tres))).toMatch(
      /As outras voltaram certas 1 reprovada\. O que não ficou bom continua na lista, para resolver\. Faltam voltar 3 peças\. Gravar$/
    );
    banco.dados = { voltas: { i1: reprovada, i2: { boas: "2" } } };
    const f = folha(tres);
    expect(texto(f)).toContain("2 aprovadas, 1 reprovada.");
    expect(nomes(f)).not.toContain("As outras voltaram certas"); // todas já têm resposta
    expect(botao(f, "Voltou tudo certo")).toBeUndefined();
    gravado.mockResolvedValue(tres);
    await tocar(f, "Gravar");
    expect(gravado.mock.lastCall[2].itens).toEqual([
      { id: "i1", fora: 1, boas: 0, sem_conserto: 1, texto: "Trincado" },
      { id: "i2", fora: 3, boas: 2, sem_conserto: 0, texto: null },
    ]);
    // no conserto as palavras são outras
    expect(texto(folha({ ...tres, tipo: "conserto" }))).toMatch(
      /Aterramento Voltou boa Sem conserto Por quê\? .*Boas Sem conserto/
    );
  });

  it("de várias com o mesmo nome, cada linha diz de quem é e o número: a reprovada não vai para a pessoa errada", () => {
    const itens = [
      item({ nome: "Luva", serie: "S-01, S-02", quantidade: 2, fora: 2 }),
      item({ id: "i2", nome: "Luva", quem: "Davi", serie: "S-03" }),
      item({ id: "i3", nome: "Luva", quem: "Ana" }),
    ];
    expect(texto(folha(envio({ itens })))).toMatch(
      /Luva 2 peças Nº de série: S-01, S-02 Aprovadas Reprovadas Luva É do eletricista Davi\. Nº de série: S-03 Aprovada Reprovada Luva É do eletricista Ana Aprovada Reprovada/
    );
  });

  it("a que foi escrita à mão e voltou reprovada não está na lista: a tela diz onde ela fica", () => {
    banco.dados = { voltas: { i1: { sem_conserto: 1 } } };
    const [primeira, ...outras] = tres.itens;
    const t = texto(folha({ ...tres, itens: [{ ...primeira, pendencia_id: null }, ...outras] }));
    expect(t).toMatch(
      /1 reprovada\. Não entra na lista, porque foi escrito à mão: Aterramento\. Fica anotado só neste envio\. Faltam voltar 3 peças\. Gravar$/
    );
    expect(t).not.toContain("continua na lista");
  });

  it("mais do que foi não grava", () => {
    banco.dados = { voltas: { i2: { boas: "4" } } };
    expect(texto(folha(tres))).toContain("Voltou mais do que foi: Vara. Gravar");
    expect(botao(folha(tres), "Gravar").travado).toBe(true);
  });

  it("oficina: registrar o conserto, o laudo que se resolve em Guias, o escrito à mão e o caminhão", async () => {
    const f = folha(OFICINA);
    const t = texto(f);
    expect(t).toMatch(
      /^O caminhão voltou Envio 5: Oficina do Bairro · Caminhão 1 Voltou em Freio Não segura Registrar conserto Revisão do caminhão .*Este aviso fecha sozinho quando o documento ou a data nova entra em Guias\. Abrir laudos e datas Trocar a palheta Feito/
    );
    expect(t).toContain(
      "O envio se encerra. O que não foi feito continua na lista, para resolver. Não entra na lista, porque foi escrito à mão: Trocar a palheta. Fica anotado só neste envio."
    );
    gravado.mockResolvedValue(OFICINA);
    await tocar(f, "Feito");
    expect(gravado).toHaveBeenLastCalledWith("voltou", "e5", {
      dia: HOJE,
      itens: [{ id: "i3", fora: 1, boas: 1 }],
    });
    await tocar(f, "O caminhão voltou");
    expect(gravado).toHaveBeenLastCalledWith("voltou", "e5", { dia: HOJE, encerrar: true });
    const irPara = vi.fn();
    await tocar(folha(OFICINA, {}, { irPara }), "Abrir laudos e datas");
    expect(irPara).toHaveBeenCalledWith("guias", REVISAO);
  });

  it("oficina: quem não decide não registra conserto, e lê quem decide", () => {
    const t = texto(folha(OFICINA, { eu_decido: false }));
    expect(t).not.toContain("Registrar conserto");
    expect(t).toContain("Quem decide é Gil Gestor ou Sara Substituta");
    expect(t).toContain("Feito");
  });

  it("oficina: o que já foi feito só mostra que está feito", () => {
    const [freio, revisao, palheta] = OFICINA.itens;
    const itens = [
      { ...freio, fora: 0, situacao: "resolvida" },
      revisao,
      { ...palheta, fora: 0, boas: 1, situacao: "voltou" },
    ];
    const t = texto(folha({ ...OFICINA, itens }, { problemas: [REVISAO] }));
    expect(t).toMatch(/Freio .*Resolvido .*Trocar a palheta Feito/);
    expect(t).not.toContain("Registrar conserto");
    expect(nomes(folha({ ...OFICINA, itens }))).not.toContain("Feito");
  });

  it("tocar em Reprovada marca a linha e pergunta por quê; As outras voltaram certas completa a conta", async () => {
    expect(texto(folha(tres))).not.toContain("Por quê?");
    const reprovou = await depois(folha(tres), "Reprovada");
    expect(html(reprovou)).toMatch(/aria-pressed="true"[^>]*>(<svg.*?<\/svg>)?Reprovada/);
    expect(texto(reprovou)).toContain("Por quê? (se souber)");
    expect(texto(reprovou)).toMatch(/As outras voltaram certas 1 reprovada\. .*Gravar$/);
    const todas = await depois(folha(tres), "Reprovada", "As outras voltaram certas");
    expect(texto(todas)).toMatch(
      /3 aprovadas, 1 reprovada\. O que não ficou bom continua na lista, para resolver\. Gravar$/
    );
    expect(nomes(todas)).not.toContain("As outras voltaram certas");
    // tocar de novo desmarca: ela ainda não voltou
    const desfez = await depois(folha(tres), "Reprovada", "Reprovada");
    expect(texto(desfez)).not.toContain("Por quê?");
    expect(botao(desfez, "Voltou tudo certo").travado).toBe(false);
  });

  it("de várias iguais, disse só quantas reprovaram: As outras voltaram certas completa a linha", async () => {
    const [, varas] = tres.itens;
    const soVaras = { ...tres, itens: [varas] };
    banco.dados = { voltas: { i2: { sem_conserto: "1", texto: "Trincada" } } };
    expect(texto(folha(soVaras))).toMatch(
      /As outras voltaram certas 1 reprovada\. Só entra na lista quando as outras iguais chegarem: Vara\. Faltam voltar 2 peças\. Gravar$/
    );
    for (const e of [soVaras, tres]) {
      const certas = await depois(folha(e), "As outras voltaram certas");
      expect(texto(certas)).toMatch(
        /[23] aprovadas, 1 reprovada\. O que não ficou bom continua na lista, para resolver\. Gravar$/
      );
      expect(nomes(certas)).not.toContain("As outras voltaram certas");
    }
    // quem já disse quantas voltaram boas não vê o botão: a outra ainda está lá
    banco.dados = { voltas: { i2: { boas: "2" } } };
    expect(nomes(folha(soVaras))).not.toContain("As outras voltaram certas");
  });

  it("gravou: a folha diz o que ficou registrado e ainda deixa anexar o laudo; Fechar fecha", async () => {
    gravado.mockResolvedValue(tres);
    const aoFechar = vi.fn();
    const f = folha(tres, {}, { aoFechar });
    const pronto = await depois(f, "Voltou tudo certo", "Fechar");
    expect(texto(pronto)).toBe(
      "Chegou Envio 3: Laboratório Vale Pronto. 4 aprovadas. Anexar laudo ou nota Fechar"
    );
    expect(gravado).toHaveBeenCalledOnce();
    expect(aoFechar).toHaveBeenCalledOnce();
  });

  it("enquanto grava, nada do que está indo para o banco muda: nem as marcas, nem o dia", () => {
    banco.dados = { voltas: { i1: { sem_conserto: 1 } } };
    /** Os botões e os campos que ainda aceitam o toque. */
    const vivos = (f) => {
      toques.campos = [];
      const soltos = botoes(f).filter((b) => !b.travado);
      return [soltos.map((b) => b.nome), toques.campos.filter((c) => !c.disabled).length];
    };
    const deUma = ["Aprovada", "Reprovada", "As outras voltaram certas", "Gravar"];
    expect(vivos(folha(tres))).toEqual([["Voltar", ...deUma], 4]);
    expect(vivos(folha(OFICINA))[1]).toBe(1);
    banco.ocupado = true;
    expect(vivos(folha(tres))).toEqual([["Voltar"], 0]);
    expect(vivos(folha(OFICINA))).toEqual([["Voltar"], 0]); // nem Registrar conserto, nem Abrir laudos e datas
  });

  it.each([true, "devagar"])(
    "quem toca duas vezes para abrir a folha não grava sem querer (%s)",
    async (duas) => {
      banco.tocouDuas = duas;
      await tocar(folha(tres), "Voltou tudo certo");
      await tocar(folha(OFICINA), "O caminhão voltou");
      await tocar(folha(OFICINA), "Feito");
      expect(gravado).not.toHaveBeenCalled();
    }
  );

  it("oficina: depois de Feito, a espera começa de novo, porque o botão seguinte sobe para o lugar dele", async () => {
    const ordem = [];
    gravado.mockImplementation(() => ordem.push("gravou"));
    banco.mudou = () => ordem.push("espera");
    await tocar(folha(OFICINA, {}, { recarregar: () => ordem.push("releu") }), "Feito");
    expect(ordem).toEqual(["gravou", "releu", "espera"]);
  });

  it("a tela inteira, com as folhas que abrem dela, não deixa passar o segundo toque que caiu em outra coisa", () => {
    let raiz;
    const props = { painel, irregular: irregular(), envios: [tres], empresa: EMPRESA };
    const Raiz = () => (raiz = Irregular(props));
    expect(nomes(<Raiz />)).toContain("Chegou");
    expect(raiz.props).toMatchObject(soUmToque);
    // o toque, e o que faz a lista andar: a barra de rolagem, o dedo que arrasta (o celular cancela o toque), a roda e as teclas
    expect(Object.keys(soUmToque)).toEqual([
      "onClickCapture",
      "onPointerDownCapture",
      "onPointerCancelCapture",
      "onWheelCapture",
      "onKeyDownCapture",
    ]);
  });

  it("quem toca duas vezes em Reprovada não desmarca sem querer, nem devagar", async () => {
    banco.tocouDuas = "devagar";
    banco.mudou = vi.fn();
    const t = await depois(folha(tres), "Reprovada", "Reprovada");
    expect(texto(t)).toMatch(/As outras voltaram certas 1 reprovada\. .*Gravar$/);
    expect(banco.mudou).toHaveBeenCalled(); // a espera conta de quando a pessoa marcou
    // mudar de uma para a outra vale na hora
    expect(texto(await depois(folha(tres), "Reprovada", "Aprovada"))).toMatch(
      / 1 aprovada\. .*Gravar$/
    );
  });

  it("escreveu zero em Aprovadas: o botão não vira Voltou tudo certo, nem as outras aprovam essa", async () => {
    banco.dados = { voltas: { i2: { boas: "0" } } };
    const f = folha(tres);
    expect(texto(f)).toMatch(/As outras voltaram certas Diga quantas voltaram\. Gravar$/);
    expect(botao(f, "Gravar").travado).toBe(true);
    const outras = await depois(f, "As outras voltaram certas");
    expect(texto(outras)).toMatch(/ 1 aprovada\. Faltam voltar 3 peças\. Gravar$/);
    // apagou o zero: não disse mais nada
    banco.dados = { voltas: { i2: { boas: "" } } };
    expect(botao(folha(tres), "Voltou tudo certo").travado).toBe(false);
  });

  describe("a lista muda com a folha aberta", () => {
    const [aterramento, vara, bastao] = tres.itens;
    const reprovado = { ...aterramento, fora: 0, sem_conserto: 1, situacao: "sem_conserto" };
    const SEM_INTERNET = "Sem internet. Confira e tente de novo.";
    /** A folha dentro da casca: `recarregar` traz `agora`, e o desenho seguinte já recebe a lista nova. */
    const relida = (antes, agora) => {
      let atual = antes;
      const recarregar = () => {
        atual = agora;
      };
      const Casca = () => folha(atual, {}, { recarregar });
      return <Casca />;
    };
    // o que o banco recusa vem com código; o que se perde no caminho, não
    const naoDeu = (erro, code) => {
      banco.guarda = true;
      gravado.mockRejectedValue(Object.assign(new Error(erro), { code }));
    };
    const JA_MUDOU = ["Esta lista já mudou. Atualize e confira.", "P0001"];
    const SO_FECHAR =
      "Chegou Envio 3: Laboratório Vale Este envio mudou depois que você abriu esta tela. Feche, confira e registre só o que falta. Fechar";

    it("a resposta se perdeu, e o banco gravou: diz o que gravou, e não sobra botão para gravar de novo", async () => {
      naoDeu(SEM_INTERNET);
      const f = relida(tres, { ...tres, itens: [reprovado, vara, bastao] });
      expect(texto(await depois(f, "Reprovada", "Gravar"))).toBe(
        "Chegou Envio 3: Laboratório Vale Pronto. 1 reprovada. O que não ficou bom continua na lista, para resolver. Faltam voltar 3 peças. Anexar laudo ou nota Fechar"
      );
      const todas = { ...tres, aberto: false, itens: [] };
      todas.itens = tres.itens.map((i) => ({ ...i, fora: 0, boas: i.quantidade }));
      expect(texto(await depois(relida(tres, todas), "Voltou tudo certo"))).toContain(
        "Pronto. 4 aprovadas."
      );
    });

    it("de várias iguais, a mesma reprovada não é gravada duas vezes", async () => {
      naoDeu(SEM_INTERNET);
      banco.dados = { voltas: { i2: { sem_conserto: "1" } } };
      const gravou = { ...vara, fora: 2, sem_conserto: 1 };
      const f = relida(tres, { ...tres, itens: [aterramento, gravou, bastao] });
      const t = await depois(f, "Gravar");
      expect(texto(t)).toMatch(/Pronto\. 1 reprovada\. .* Anexar laudo ou nota Fechar$/);
      expect(nomes(t)).not.toContain("Gravar");
    });

    it("não gravou, e a lista é a mesma: o que foi marcado continua, e dá para tentar de novo", async () => {
      naoDeu(SEM_INTERNET);
      const t = await depois(relida(tres, { ...tres }), "Reprovada", "Gravar");
      expect(texto(t)).toMatch(/As outras voltaram certas 1 reprovada\. .*Gravar$/);
    });

    describe("a resposta e a releitura se perderam, e o segundo toque é recusado", () => {
      /** `gravou`: o aterramento, como o primeiro toque deixou no banco. */
      const perdeuAsDuas = (gravou) => {
        let atual = tres;
        let vezes = 0;
        const recarregar = () => {
          if (++vezes === 1) throw new Error(SEM_INTERNET);
          atual = { ...tres, itens: [gravou, vara, bastao] };
        };
        naoDeu(...JA_MUDOU);
        gravado.mockRejectedValueOnce(new Error(SEM_INTERNET));
        const Casca = () => folha(atual, {}, { recarregar });
        return <Casca />;
      };

      it("a folha diz o que o primeiro gravou", async () => {
        const t = await depois(perdeuAsDuas(reprovado), "Reprovada", "Gravar", "Gravar");
        expect(texto(t)).toMatch(/ Pronto\. 1 reprovada\. .* Fechar$/);
        expect(gravado).toHaveBeenCalledTimes(2);
      });

      it("mas não se a pessoa trocou a marca entre os dois: não foi isso que ficou no banco", async () => {
        const f = perdeuAsDuas({ ...aterramento, fora: 0, boas: 1, situacao: "voltou" });
        const t = await depois(f, "Aprovada", "Gravar", "Reprovada", "Gravar");
        expect(texto(t)).toBe(SO_FECHAR);
        expect(gravado).toHaveBeenCalledTimes(2);
      });
    });

    it("gravou, e só a releitura falhou: diz Pronto do mesmo jeito", async () => {
      banco.guarda = true;
      const recarregar = () => {
        throw new Error(SEM_INTERNET);
      };
      const t = await depois(folha(tres, {}, { recarregar }), "Voltou tudo certo");
      expect(texto(t)).toMatch(/ Pronto\. 4 aprovadas\. .* Fechar$/);
    });

    it("duas pessoas com a mesma conta: a segunda foi recusada, e a folha não diz que gravou", async () => {
      naoDeu(...JA_MUDOU);
      banco.dados = { voltas: { i2: { boas: "1" } } };
      const daOutra = { ...vara, fora: 2, boas: 1 };
      const f = relida(tres, { ...tres, itens: [aterramento, daOutra, bastao] });
      expect(texto(await depois(f, "Gravar"))).toBe(SO_FECHAR);
    });

    it("oficina: outra pessoa já disse que o caminhão voltou, e só resta fechar", async () => {
      naoDeu("Este envio já foi encerrado. Atualize a lista.", "P0001");
      const f = relida(OFICINA, { ...OFICINA, aberto: false, voltou_em: HOJE });
      const t = await depois(f, "O caminhão voltou");
      expect(texto(t)).toMatch(/Este envio mudou depois que você abriu esta tela\. .* Fechar$/);
      expect(nomes(t)).toEqual(["Voltar", "Fechar"]);
    });

    it("oficina: gravou o conserto, e o envio acabou no meio por outra pessoa: diz as duas coisas", async () => {
      banco.dados = {
        feito: "Pastilha nova",
        quem_fez: "Zeca",
        pode_voltar: true,
        capacitado: true,
      };
      const f = relida(OFICINA, { ...OFICINA, aberto: false, voltou_em: HOJE });
      const t = await depois(f, "Registrar conserto", "Registrar");
      expect(gravado).toHaveBeenLastCalledWith("conserto", "p1", expect.any(Object));
      expect(texto(t)).toMatch(/ Conserto registrado\. .* Este envio mudou .* Fechar$/);
    });

    it("outra pessoa mexeu antes: o que está marcado não vale mais, e só resta fechar", async () => {
      naoDeu(...JA_MUDOU);
      const aprovado = { ...aterramento, fora: 0, boas: 1, situacao: "voltou" };
      const cancelado = { ...tres, aberto: false, cancelado_em: as("09:00") };
      for (const agora of [{ ...tres, itens: [aprovado, vara, bastao] }, cancelado]) {
        const t = await depois(relida(tres, agora), "Reprovada", "Gravar");
        expect(texto(t)).toBe(SO_FECHAR);
      }
    });

    it("mudou por trás, sem a pessoa tocar em nada: também fecha, e Fechar fecha", async () => {
      const aoFechar = vi.fn();
      let atual = tres;
      const Casca = () => folha(atual, {}, { aoFechar });
      toques.mudou = new Map(); // a folha guarda o envio de quando abriu
      try {
        expect(nomes(<Casca />)).toContain("Voltou tudo certo");
        atual = { ...tres, itens: [reprovado, vara, bastao] };
        expect(nomes(<Casca />)).toEqual(["Voltar", "Fechar"]);
        tocar(<Casca />, "Fechar");
      } finally {
        toques.mudou = null;
      }
      expect(aoFechar).toHaveBeenCalledOnce();
    });

    it("oficina: a resposta se perdeu, e o caminhão já está como de volta", async () => {
      naoDeu(SEM_INTERNET);
      const f = relida(OFICINA, { ...OFICINA, aberto: false, voltou_em: HOJE });
      expect(texto(await depois(f, "O caminhão voltou"))).toMatch(
        /^O caminhão voltou Envio 5: .* Pronto\. O envio se encerra\. .* Anexar laudo ou nota Fechar$/
      );
    });
  });

  it("o dia da volta fora do envio não grava, nem nas ferramentas nem no caminhão", () => {
    banco.dados = { dia: "2026-12-19" };
    const frase = "Confira o dia em que voltou: de 20/12/2026 até hoje.";
    expect(texto(folha(tres))).toMatch(new RegExp(`${frase} Voltou tudo certo$`));
    expect(botao(folha(tres), "Voltou tudo certo").travado).toBe(true);
    expect(texto(folha(OFICINA))).toMatch(new RegExp(`${frase} O caminhão voltou$`));
    expect(botoes(folha(OFICINA)).at(-1)).toEqual({ nome: "O caminhão voltou", travado: true });
  });

  it("o que o banco recusa aparece em cima do botão, e a lista é relida mesmo sem gravar", async () => {
    const encerrado = "Este envio já foi encerrado. Atualize a lista.";
    gravado.mockRejectedValue(new Error(encerrado));
    const recarregar = vi.fn();
    const toque = tocar(folha(tres, {}, { recarregar }), "Voltou tudo certo");
    await expect(toque).rejects.toThrow(encerrado);
    expect(recarregar).toHaveBeenCalledOnce();
    for (const frase of [encerrado, "Voltou mais do que foi."]) {
      banco.erro = frase;
      expect(avisoEmCimaDe(folha(tres), "Voltou tudo certo")).toBe(frase);
    }
    banco.erro = "Registre o conserto deste defeito.";
    expect(avisoEmCimaDe(folha(OFICINA), "O caminhão voltou")).toBe(banco.erro);
  });

  it("oficina: Registrar conserto abre o registro daquele defeito, na mesma folha", async () => {
    const t = texto(await depois(folha(OFICINA), "Registrar conserto"));
    expect(t).toMatch(
      /^Freio Envio 5: Oficina do Bairro · Caminhão 1 Registrar o conserto O que foi feito .*Ficou seguro\? Pode voltar a usar\? Pode Ainda não .*Registrar$/
    );
    expect(t).not.toContain("O caminhão voltou");
  });
});

describe("o laboratório, direto da lista de vencimentos", () => {
  const LUVA_17 = "Luva isolante 17 kV";
  /** Uma linha do cadastro do Ferramental: uma luva do Caminhão 1, vencida. */
  const peca = (id, extra) => ({
    id,
    descricao: LUVA_17,
    localizacao: "AAA-1A11",
    numero_serie: `S-${id}`,
    numero_laudo: "90180",
    data_vencimento_laudo: "2026-12-01",
    quantidade_estoque: 1,
    ativo: true,
    ...extra,
  });
  const daLista = (extra) =>
    item({ pendencia_id: null, cadastro_id: "1", nome: LUVA_17, serie: "S-1", vence: "01/12/2026", ...extra }); // prettier-ignore
  const aba = (envios = [], extra, resto) => (
    <LaudosDasFerramentas
      empresaAtiva={EMPRESA}
      painel={painel}
      irregular={irregular(extra)}
      envios={envios}
      recarregar={nada}
      irPara={nada}
      {...resto}
    />
  );
  const BOTAO = "Enviar para o laboratório";
  beforeEach(() => {
    banco.cadastro = [
      peca("1"),
      peca("2", { data_vencimento_laudo: "2027-01-10", localizacao: "BBB-2B22" }),
      peca("3", {
        data_vencimento_laudo: "2027-06-30",
        localizacao: null,
        funcionario_id: "u1",
        funcionario_nome: "Davi",
        quantidade_estoque: 4,
      }),
    ];
  });

  it("o botão abre a folha por lugar, com as vencidas e as que vencem em 30 dias já marcadas", async () => {
    const folha = naFolha(await depois(aba(), BOTAO));
    expect(texto(folha)).toContain(`${BOTAO} Todos os lugares Para quem?`);
    expect(texto(folha)).toMatch(
      /Caminhão 1 \(1 de 1 marcadas\) .* Caminhão 2 \(1 de 1 marcadas\) .* Com funcionários \(0 de 1 marcadas\)/
    );
    expect(caixas(folha)).toEqual([
      `x ${LUVA_17} Nº de série S-1. Laudo 90180 Venceu em 01/12/2026`,
      `x ${LUVA_17} Nº de série S-2. Laudo 90180 Vence em 10/01/2027`,
      `- ${LUVA_17} Nº de série S-3. Laudo 90180 Vence em 30/06/2027 Com Davi`,
    ]);
    // o número de série quem sabe é o cadastro: não se escreve aqui
    expect(texto(folha)).not.toContain("Número de série");
  });

  it("com o lugar escolhido, só vão as dele, numa lista sem dobra", async () => {
    const folha = naFolha(await depois(aba(), "Caminhão 2", BOTAO));
    expect(texto(folha)).toContain(`${BOTAO} Caminhão 2 Para quem?`);
    expect(texto(folha)).not.toContain("marcadas");
    expect(caixas(folha)).toHaveLength(1);
  });

  it("grava as marcadas pela peça do cadastro, com quantas vão", async () => {
    banco.dados = { fornecedor_id: "x1", linhas: { 3: { marcada: true, quantidade: "2" } } };
    gravado.mockResolvedValue(envio({ itens: [daLista()] }));
    const pronto = await depois(aba(), BOTAO, "Enviar e baixar a lista");
    const [qual, empresa, dados] = gravado.mock.calls[0];
    expect([qual, empresa, dados.tipo, dados.caminhao_id]).toEqual([
      "enviar",
      "e1",
      "laboratorio",
      null,
    ]);
    expect(JSON.parse(JSON.stringify(dados.itens))).toEqual([
      { cadastro_id: "1", nome: LUVA_17, quantidade: 1 },
      { cadastro_id: "2", nome: LUVA_17, quantidade: 1 },
      { cadastro_id: "3", nome: LUVA_17, quantidade: 2 },
    ]);
    expect(texto(naFolha(pronto))).toContain("Envio 3 gravado. Laboratório Vale");
    expect(papel).toHaveBeenCalledOnce();
  });

  it("não deixa mandar mais do que o cadastro tem", async () => {
    banco.dados = { fornecedor_id: "x1", linhas: { 3: { marcada: true, quantidade: "5" } } };
    const folha = naFolha(await depois(aba(), BOTAO));
    expect(texto(folha)).toContain(`${LUVA_17}: aqui são 4. Confira quantas vão.`);
    expect(botao(folha, "Enviar e baixar a lista").travado).toBe(true);
  });

  it("quem só olha não tem o botão, e o banco sem a função também não", () => {
    expect(nomes(aba())).toContain(BOTAO);
    expect(nomes(aba([], { posso_editar: false }))).not.toContain(BOTAO);
    expect(nomes(aba([], {}, { envios: undefined }))).not.toContain(BOTAO);
  });

  it("a que foi sai dos vencidos e aparece no quadro No laboratório, com o cartão do envio embaixo", () => {
    const foi = envio({ itens: [daLista()] });
    expect(texto(aba())).toMatch(/1 Vencidos 1 Vencem em 30 dias 1 Em dia 0 Sem data Todos/);
    const t = texto(aba([foi]));
    expect(t).toMatch(/0 Vencidos 1 Vencem em 30 dias 1 Em dia 0 Sem data 1 No laboratório Todos/);
    expect(t).toContain("Caminhão 1 No laboratório, envio 3");
    expect(t).toMatch(/No laboratório Envio 3: Laboratório Vale .*Luva isolante 17 kV, S-1/);
    // a oficina e o conserto não são daqui, nem o envio antigo que não espera laudo
    const outros = [OFICINA, envio({ id: "e8", numero: 8, aberto: false })];
    expect(texto(aba(outros))).not.toContain("Envio");
  });

  const APROVADA = { boas: 1, fora: 0, situacao: "voltou" };
  const VOLTOU = envio({
    aberto: false,
    itens: [daLista(APROVADA), daLista({ ...APROVADA, id: "i2", cadastro_id: "2", serie: "S-2" })],
  });

  it("a que voltou aprovada continua ali até alguém escrever o laudo novo, e o cartão tem o botão", async () => {
    const t = texto(aba([VOLTOU]));
    expect(t).toContain("Caminhão 1 Envio 3: Aprovada. Falta escrever o laudo novo");
    expect(t).toContain("No laboratório Envio 3: Laboratório Vale");
    const folha = naFolha(await depois(aba([VOLTOU]), "Escrever os laudos novos"));
    expect(texto(folha)).toMatch(/Laudos novos .*Vencimento igual para todas .*S-1 .*S-2/);
    // com os dois escritos, o cartão sai daqui
    const laudo = { laudo_numero: "77001", laudo_vence: "2027-06-30" };
    const escritos = envio({ ...VOLTOU, itens: VOLTOU.itens.map((i) => ({ ...i, ...laudo })) });
    expect(texto(aba([escritos]))).not.toContain("Envio 3");
  });

  it("depois de registrar a volta, a folha já leva a escrever os laudos novos", async () => {
    const laudos = vi.fn();
    const folha = (resto) => (
      <Chegou
        envio={envio({ itens: [daLista({ com: "Davi" })] })}
        irregular={irregular()}
        recarregar={nada}
        aoFechar={nada}
        {...resto}
      />
    );
    expect(texto(folha())).toContain("Com Davi. Nº de série: S-1");
    const pronto = await depois(folha({ laudos }), "Voltou tudo certo");
    expect(texto(pronto)).toContain("Pronto. 1 aprovada. Falta escrever o laudo novo.");
    expect(nomes(pronto)).toEqual(expect.arrayContaining(["Escrever os laudos novos", "Fechar"]));
    await depois(folha({ laudos }), "Voltou tudo certo", "Escrever os laudos novos");
    expect(laudos).toHaveBeenCalledOnce();
    // sem nenhuma do cadastro, a folha termina como sempre
    expect(nomes(await depois(folha(), "Voltou tudo certo"))).not.toContain(
      "Escrever os laudos novos"
    );
  });

  it("a lista que não se atualizou não abre uma folha vazia: diz o que fazer", () => {
    const foi = envio({ itens: [daLista()] });
    const folha = <LaudosNovos envio={foi} envios={[foi]} recarregar={nada} aoFechar={nada} />;
    expect(texto(folha)).toContain("Feche, toque em Atualizar e abra de novo.");
    expect(nomes(folha)).toEqual(["Voltar", "Fechar"]);
  });

  it("a folha dos laudos novos: a data de todas, o número de cada uma, e o que falta dito antes", async () => {
    const recarregar = vi.fn();
    const folha = (
      <LaudosNovos envio={VOLTOU} envios={[VOLTOU]} recarregar={recarregar} aoFechar={nada} />
    );
    const escrever = (...campos) => {
      for (const [qual, value] of campos) {
        toques.campos = [];
        html(folha);
        toques.campos[qual].onChange({ target: { value } });
      }
      return html(folha);
    };
    toques.mudou = new Map();
    try {
      expect(texto(folha)).toContain("Escreva o vencimento do laudo novo.");
      expect(botao(folha, "Gravar").travado).toBe(true);
      // os campos, na ordem da tela: a data de todas; número e data da S-1; número e data da S-2
      expect(texto(escrever([1, "77001"]))).toContain(`Escreva o vencimento: ${LUVA_17}, S-1.`);
      expect(texto(escrever([0, "2027-06-30"], [4, "2026-12-01"]))).toContain(
        `Confira o vencimento: ${LUVA_17}, S-2.`
      );
      expect(texto(escrever([4, "2027-07-15"]))).toContain(
        "Laudo novo no cadastro de 2 ferramentas. 1 fica sem o número do laudo."
      );
      await tocar(folha, "Gravar");
      expect(gravado).toHaveBeenCalledWith("laudos", "e3", [
        { id: "i1", numero: "77001", vence: "2027-06-30" },
        { id: "i2", numero: null, vence: "2027-07-15" },
      ]);
      expect(recarregar).toHaveBeenCalledOnce();
      expect(texto(folha)).toContain("Pronto. Laudo novo no cadastro de 2 ferramentas.");
      expect(nomes(folha)).toEqual(["Voltar", "Fechar"]);
    } finally {
      toques.mudou = null;
    }
  });

  it("o cartão diz o laudo novo de cada uma, e deixa corrigir", () => {
    const itens = [
      daLista({ boas: 1, fora: 0, situacao: "voltou", laudo_numero: "77001", laudo_vence: "2027-06-30" }), // prettier-ignore
      daLista({ id: "i2", cadastro_id: "3", com: "Davi", caminhao: null, boas: 1, fora: 0, situacao: "voltou", laudo_vence: "2027-07-01" }), // prettier-ignore
    ];
    const t = texto(tela({}, [envio({ aberto: false, itens })]));
    expect(t).toContain("S-1: Aprovada Laudo novo 77001, vence em 30/06/2027");
    expect(t).toContain("S-1, com Davi: Aprovada Laudo novo, vence em 01/07/2027");
    expect(t).toContain("Corrigir os laudos novos");
    expect(t).not.toContain("Escrever os laudos novos");
    const soOlha = tela({ posso_editar: false }, [envio({ aberto: false, itens })]);
    expect(nomes(soOlha)).not.toContain("Corrigir os laudos novos");
  });

  it("em Irregular, a de laudo vencido que foi pela lista não é mandada de novo", () => {
    const marcada = {
      ferramentas: [ferramenta("f1", "Luva isolante de alta tensão")],
      problemas: [],
    };
    const duas = { ferramentas: [{ ...marcada.ferramentas[0], quantidade: 2 }], problemas: [] };
    const foi = envio({ itens: [daLista()] });
    expect(nomes(tela(marcada))).toContain(BOTAO);
    expect(nomes(tela(marcada, [foi]))).not.toContain(BOTAO);
    // com duas no caminhão, a outra pode estar aqui: fica na lista, e a tela diz que uma já foi
    expect(nomes(tela(duas, [foi]))).toContain(BOTAO);
    expect(texto(tela(duas, [foi]))).toContain("1 no laboratório, envio 3");
    // voltou aprovada: não é mais laudo vencido, e ninguém manda de novo
    const voltou = envio({ aberto: false, itens: [daLista(APROVADA)] });
    expect(texto(tela(marcada, [voltou]))).not.toMatch(/Enviar para|com laudo vencido/);
    // a reprovada, sim, e a tela diz que ela já foi
    const ruim = envio({ aberto: false, itens: [daLista({ ...APROVADA, boas: 0, sem_conserto: 1 })] }); // prettier-ignore
    expect(nomes(tela(marcada, [ruim]))).toContain(BOTAO);
    expect(texto(tela(marcada, [ruim]))).toContain("1 reprovada, envio 3");
  });
});

describe("a aba inteira", () => {
  const ler = async () => {
    banco.painel = painel;
    banco.irregular = irregular();
    html(<Caminhoes empresaAtiva={EMPRESA} user={{}} />);
    return banco.leu;
  };

  it("lê os envios junto; se a função ainda não está no banco, o resto continua", async () => {
    banco.manutencoes = () => ({ envios: [envio()] });
    expect((await ler()).envios).toEqual([envio()]);
    banco.manutencoes = () => {
      throw Object.assign(new Error("Could not find the function"), { code: "PGRST202" });
    };
    const semEnvios = await ler();
    expect(semEnvios.envios).toBeUndefined();
    expect(semEnvios.irregular.ferramentas).toHaveLength(5);
    // outra falha não se esconde: sem saber o que está fora, a tela ofereceria de novo
    banco.manutencoes = () => {
      throw new Error("Sem internet. Confira e tente de novo.");
    };
    await expect(ler()).rejects.toThrow("Sem internet");
  });

  it("sem a função no banco, a aba abre e não oferece enviar; com ela, os envios chegam a Irregular", async () => {
    // `banco.casca`: o que a casca leu, já pronto, para ela desenhar a parte
    const aba = async () => {
      banco.casca = null;
      banco.casca = await ler();
      return <Caminhoes empresaAtiva={EMPRESA} user={{}} ver="irregular" />;
    };
    banco.manutencoes = () => {
      throw Object.assign(new Error("Could not find the function"), { code: "PGRST202" });
    };
    const semFuncao = await aba();
    expect(texto(semFuncao)).not.toMatch(/Enviar para|Na manutenção|ainda não foi ligado/);
    expect(texto(semFuncao)).toContain("Para decidir (2) Freio: Não segura");
    expect(texto(semFuncao)).toContain("Ferramentas com laudo vencido (3)");
    expect(nomes(semFuncao).filter((n) => n === "Resolver")).toHaveLength(5);
    banco.manutencoes = () => ({ envios: [envio({ itens: [item({ pendencia_id: "f1" })] })] });
    const comFuncao = await aba();
    expect(texto(comFuncao)).toMatch(
      /Enviar para manutenção Caminhão 1 1 ferramenta com laudo vencido .*Na manutenção \(1\) Envio 3: Laboratório Vale/
    );
    // o papel sai com a empresa que está aberta
    await tocar(comFuncao, "Baixar a lista");
    expect(papel.mock.lastCall[2]).toBe(EMPRESA);
  });

  it("na vistoria aberta em Hoje, o botão Enviar para manutenção leva à parte Irregular", async () => {
    banco.vistoria = {
      id: "v1",
      caminhao: "Caminhão 1",
      de: "caminhao",
      feito_por_nome: "Ana da Turma",
      celular_de_nome: "Ana da Turma",
      inicio: as("07:10"),
      fim: as("07:20"),
      terminado: true,
      itens: [
        {
          ferramenta_id: "t-f1",
          pendencia_id: "f1",
          nome: "Vara de manobra",
          resposta: "quebrada",
          quantidade: 1,
          faltam: null,
          texto: "Venceu",
          foto_ref: null,
        },
      ],
      arquivos: [],
    };
    const irPara = vi.fn();
    const aberta = (envios) => (
      <VistoriaDetalhe
        id="v1"
        hoje={HOJE}
        irregular={irregular()}
        envios={envios}
        irPara={irPara}
        aoFechar={nada}
      />
    );
    await tocar(aberta([]), "Enviar para manutenção");
    expect(irPara.mock.calls).toEqual([["irregular"]]);
    // sem a função no banco não há para onde levar
    expect(nomes(aberta(undefined))).not.toContain("Enviar para manutenção");
  });
});

describe("para quem não é técnico", () => {
  const enviar = (tipo, extra) => (
    <Enviar
      tipo={tipo}
      caminhao={{ id: "c1", nome: "Caminhão 1" }}
      painel={painel}
      irregular={irregular()}
      envios={[]}
      empresa={EMPRESA}
      recarregar={nada}
      aoFechar={nada}
      {...extra}
    />
  );
  const chegou = (e) => (
    <Chegou envio={e} irregular={irregular()} recarregar={nada} irPara={nada} aoFechar={nada} />
  );
  const acabou = envio({ id: "e1", numero: 1, aberto: false, itens: [item({ fora: 0 })] });
  /** Todas as telas da manutenção, como a pessoa as encontra. */
  const telas = () => [
    tela({}, [envio(), OFICINA, acabou]),
    ...["laboratorio", "conserto", "oficina"].map((tipo) => enviar(tipo)),
    enviar("laboratorio", { so: "f1" }),
    chegou(envio()),
    chegou(OFICINA),
    <Gravado
      key="gravado"
      envio={envio()}
      empresa={EMPRESA}
      ocupado={false}
      baixar={nada}
      aoFechar={nada}
    />,
  ];

  it("nenhuma palavra que a pessoa não entende", () => {
    const PROIBIDAS =
      /—|–|\bmuck\b|estorno|inapt|descartad|a definir|backend|status|upload|\brpc\b|null|undefined|NaN/i;
    for (const parte of telas()) expect(texto(parte).match(PROIBIDAS)).toBeNull();
    // com a pergunta de cancelar, o fornecedor novo e a linha escrita à mão abertos
    banco.motivo = "Foi engano";
    banco.dados = { eNovo: true, outras: [{ chave: 1, nome: "", quantidade: 1 }] };
    for (const parte of telas()) expect(texto(parte).match(PROIBIDAS)).toBeNull();
  });

  it("todo botão tem pelo menos 44 px de altura", () => {
    // h-11 são 44 px, h-12 são 48 e min-h-14 são 56
    const ALTO = /(?<![\w:-])(?:min-h|h)-(?:11|12|14)\b/;
    banco.motivo = "Foi engano"; // as perguntas abertas, com os botões delas
    toques.botoes = [];
    const desenhadas = telas().map(html);
    expect(toques.botoes.length).toBeGreaterThan(60);
    const baixos = toques.botoes.filter((b) => !ALTO.test(b.className ?? ""));
    expect(baixos.map((b) => b["aria-label"] ?? texto(<i>{b.children}</i>))).toEqual([]);
    // o que se toca e não passa pelo Button: o título que abre a lista, a escolha do fornecedor e a linha de marcar
    const outros = desenhadas.flatMap((pagina) => [
      ...pagina.matchAll(
        /<summary[^>]*>|<button[^>]*role="combobox"[^>]*>|<label[^>]*cursor-pointer[^>]*>/g
      ),
    ]);
    // as linhas de marcar: 3 no laboratório, 1 no conserto, 2 na oficina e 3 na folha aberta pelo botão da ferramenta
    expect(outros.filter(([toque]) => toque.startsWith("<label"))).toHaveLength(9);
    expect(outros.filter(([toque]) => !toque.startsWith("<label")).length).toBeGreaterThan(5);
    for (const [toque] of outros) expect(toque).toMatch(ALTO);
  });

  it("o texto de nenhum botão é comprido demais para a tela de 360 px", () => {
    // o texto do botão não quebra de linha; com até 26 letras ele cabe no cartão, que tem perto de 290 px
    banco.motivo = "Foi engano";
    toques.botoes = [];
    telas().forEach(html);
    const textos = toques.botoes.map((b) => texto(<i>{b.children}</i>));
    expect(textos).toContain("Enviar para o laboratório");
    expect(textos.filter((t) => t.length > 26)).toEqual([]);
  });
});

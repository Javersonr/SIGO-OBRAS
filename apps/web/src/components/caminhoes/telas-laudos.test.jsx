import React from "react";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

// Sem DOM os efeitos não rodam: cada leitura chega pronta de `banco`, ou é o erro que estiver lá.
const { banco, nada, palco } = vi.hoisted(() => ({
  banco: {},
  nada: () => {},
  palco: { guardado: null, vez: 0, agora: 0, efeitos: [] },
}));
const ler = (qual) => {
  if (banco[qual] instanceof Error) throw banco[qual];
  return banco[qual];
};
vi.stubGlobal("window", { self: 1, top: 1 });
afterAll(() => vi.unstubAllGlobals());
// Para tocar nos botões sem DOM, a leitura das etiquetas é chamada como função (`leitura`, lá embaixo), e o estado dela
// fica em `palco.guardado` de um toque para o outro. Os efeitos não rodam: ficam em `palco.efeitos`, para o teste rodar
// o que precisar. Fora disso os ganchos são os do React.
vi.mock("react", async (original) => {
  const real = await original();
  const guardar = (inicial) => {
    const { guardado } = palco;
    const meu = palco.vez++;
    if (!(meu in guardado)) guardado[meu] = inicial;
    const trocar = (novo) => {
      guardado[meu] = typeof novo === "function" ? novo(guardado[meu]) : novo;
    };
    return [guardado[meu], trocar];
  };
  const noPalco =
    (meu, doReact) =>
    (...args) =>
      palco.guardado ? meu(...args) : doReact(...args);
  const ganchos = {
    useState: noPalco(guardar, real.useState),
    useRef: noPalco((inicial) => guardar({ current: inicial })[0], real.useRef),
    useEffect: noPalco((efeito) => void palco.efeitos.push(efeito), real.useEffect),
  };
  return { ...real, ...ganchos, default: { ...real.default, ...ganchos } };
});
// a calma dos dois toques conta meio segundo: aqui o relógio só anda quando o teste manda
vi.mock("@/lib/caminhoes/voltar", async (original) => {
  const real = await original();
  return { ...real, criarCalma: () => real.criarCalma(() => palco.agora) };
});
vi.mock("@/api/sigoClient", () => ({
  // o que a aba pede ao cadastro fica em `banco.filtro`
  sigo: {
    entities: {
      Ferramenta: {
        filter: (filtro) => {
          banco.filtro = filtro;
          return ler("pecas");
        },
      },
    },
  },
  // só a leitura das etiquetas grava: o pedido fica em `banco.pedidos`, e volta o que `banco.anotar` responder. Como o
  // cliente de verdade, o pedido aceita o sinal de quem desiste de esperar: fica em `banco.sinal`.
  supabase: {
    rpc: (nome, args) => {
      const grava = nome === "cam_laudo_anotar";
      if (grava) banco.pedidos.push(args);
      const pedido = Promise.resolve(grava ? banco.anotar(args) : { data: null, error: null });
      return Object.assign(pedido, {
        abortSignal: (sinal) => {
          banco.sinal = sinal;
          return pedido;
        },
      });
    },
  },
  resolveStorageUrl: vi.fn(),
}));
vi.mock("@/lib/caminhoes/dados", async (original) => ({
  ...(await original()),
  lerPainel: nada,
  lerIrregular: nada,
  lerLaudos: () => ler("laudos"),
  verLaudo: () => ler("vistoria"),
}));
vi.mock("./comum", async (original) => ({
  ...(await original()),
  useDados: (leitura) => {
    const lido = { dados: null, erro: null, carregando: false, recarregar: vi.fn() };
    try {
      const dados = leitura();
      // a leitura da aba inteira é uma promessa
      return { ...lido, dados: dados instanceof Promise ? banco.dia : (dados ?? null) };
    } catch (erro) {
      return { ...lido, erro };
    }
  },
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

const { default: Caminhoes } = await import("./Caminhoes");
const { default: LaudoConferir } = await import("./LaudoConferir");
const { default: LaudosDasFerramentas } = await import("./LaudosDasFerramentas");

const HOJE = "2026-12-28";
const texto = (html) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const botoes = (html) =>
  [...html.matchAll(/<button([^>]*)>(.*?)<\/button>/gs)].map(([, attrs, dentro]) => ({
    nome: texto(dentro) || attrs.match(/aria-label="([^"]*)"/)?.[1],
    travado: /\sdisabled=""/.test(attrs),
    ligado: attrs.includes('aria-pressed="true"') || attrs.includes('aria-selected="true"'),
  }));
const nomes = (html) => botoes(html).map((b) => b.nome);
const botao = (html, nome) => botoes(html).find((b) => b.nome === nome);

const peca = (id, descricao, resto) => ({
  id,
  descricao,
  ativo: true,
  numero_laudo: null,
  data_vencimento_laudo: null,
  localizacao: null,
  funcionario_id: null,
  ...resto,
});
const VARA = "Bastão de manobra com 6 elementos";
const PECAS = [
  peca("1", VARA, { numero_laudo: "90180", data_vencimento_laudo: "2026-12-20" }),
  peca("2", VARA, {
    numero_laudo: "90181",
    data_vencimento_laudo: "2027-01-10",
    localizacao: "AAA-1A11",
  }),
  peca("3", "Luva isolante classe 2", {
    numero_laudo: "15300",
    data_vencimento_laudo: "2027-06-30",
    funcionario_id: "f1",
    funcionario_nome: "João Um",
  }),
  peca("4", "Detector de tensão", { laudo_obrigatorio: true }),
  peca("5", "Enxada"),
];
const VISTORIA = {
  id: "v1",
  lugar: "c1",
  nome: "Caminhão 1",
  placa: "AAA1A11",
  por: "João Motorista",
  cpf_confere: true,
  celular_de: null,
  inicio: "2026-12-28T09:40:00+00:00",
  fim: "2026-12-28T10:06:00+00:00",
  terminou: true,
  pecas: 30,
  ruins: 2,
  sem_etiqueta: 4,
  lidas: 12,
};
const laudos = (resto) => ({ posso_editar: true, feitas: [VISTORIA], ...resto });
const PAINEL = {
  dia: HOJE,
  hoje: HOJE,
  trabalha: true,
  ativo: true,
  caminhoes: [
    { id: "c1", apelido: "Caminhão 1", placa: "AAA1A11" },
    { id: "c2", apelido: "Caminhão 2", placa: "BBB2B22" },
  ],
};
/** Sem os envios, como no banco que ainda não tem a função: a de mandar ao laboratório está em telas-manutencao. */
const aba = () =>
  renderToStaticMarkup(
    <LaudosDasFerramentas
      empresaAtiva={{ id: "e1", nome: "Exemplo" }}
      painel={PAINEL}
      irregular={{ hoje: HOJE, posso_editar: true }}
    />
  );

beforeEach(() => {
  for (const x of Object.keys(banco)) delete banco[x];
  Object.assign(banco, { pecas: PECAS, laudos: laudos(), pedidos: [], gravadas: [] });
  Object.assign(banco, { anotar: gravou, fechou: 0, releu: 0, sinal: null });
});

describe("a aba Laudos", () => {
  it("fica entre Irregular e Guias, e o endereço abre nela", () => {
    banco.dia = { painel: PAINEL, irregular: { problemas: [] } };
    const html = renderToStaticMarkup(
      <Caminhoes empresaAtiva={{ id: "e1" }} user={{}} ver="laudos" />
    );
    expect(nomes(html).slice(0, 6)).toEqual([
      "Hoje",
      "Irregular",
      "Laudos",
      "Guias",
      "Cadastro",
      "Mês",
    ]);
    expect(botao(html, "Laudos").ligado).toBe(true);
    expect(texto(html)).toMatch(/Vencimentos .* Vistorias dos laudos/);
  });

  it("quem volta para a aba do navegador com Laudos aberto vê a vistoria que chegou: as listas são lidas de novo", () => {
    banco.dia = { painel: PAINEL, irregular: { problemas: [] } };
    const ouvintes = {};
    const pagina = {
      hidden: false,
      addEventListener: (nome, ouvinte) => {
        ouvintes[nome] = ouvinte;
      },
      removeEventListener: nada,
    };
    const guardado = [];
    const desenhar = () => {
      Object.assign(palco, { guardado, vez: 0, efeitos: [] });
      try {
        return Caminhoes({ empresaAtiva: { id: "e1" }, user: {}, ver: "laudos" });
      } finally {
        palco.guardado = null;
      }
    };
    // a `versao` que a parte Laudos recebe: quando muda, ela lê de novo o cadastro e as vistorias
    const daAba = () => pedacos(desenhar()).find((p) => p.type === LaudosDasFerramentas).props;
    vi.stubGlobal("document", pagina);
    try {
      const antes = daAba().versao;
      palco.efeitos.forEach((efeito) => efeito()); // a aba passa a ouvir a volta
      expect(Object.keys(ouvintes)).toEqual(["visibilitychange"]);
      // saiu para outra aba do navegador: nada é lido
      pagina.hidden = true;
      ouvintes.visibilitychange();
      expect(daAba().versao).toBe(antes);
      // voltou
      pagina.hidden = false;
      ouvintes.visibilitychange();
      const depois = daAba().versao;
      expect(depois).not.toBe(antes);
      // e o botão de atualizar continua relendo
      pedacos(desenhar())
        .find((p) => p.props["aria-label"] === "Atualizar")
        .props.onClick();
      expect(daAba().versao).not.toBe(depois);
    } finally {
      vi.stubGlobal("document", undefined);
    }
  });

  it("diz de onde vem a lista, e lê o cadastro sem pedir só as ativas: a que está sem a marca entra, a da sucata não", () => {
    const vencida = { data_vencimento_laudo: "2026-12-01" };
    banco.pecas = [
      ...PECAS,
      peca("6", "Cinto", { ...vencida, ativo: null, numero_laudo: "TESTE-6" }),
      peca("7", "Talha", { ...vencida, status: "Sucata", numero_laudo: "TESTE-7" }),
    ];
    const html = aba();
    expect(banco.filtro).toEqual({ empresa_id: "e1" });
    expect(texto(html)).toContain(
      "Vencimentos Pelo cadastro do Ferramental. O que se lê nas etiquetas fica em cada vistoria."
    );
    expect(nomes(html)).toContain("2 Vencidos");
    expect(texto(html)).toContain("Cinto Nº do laudo: TESTE-6 Venceu em 01/12/2026");
    expect(texto(html)).not.toContain("Talha");
  });

  it("conta os vencimentos, com todos os lugares, e lista na ordem de quem vence primeiro", () => {
    const html = aba();
    expect(nomes(html)).toEqual([
      "1 Vencidos",
      "1 Vencem em 30 dias",
      "1 Em dia",
      "1 Sem data",
      "Todos",
      "Caminhão 1",
      "Caminhão 2",
      "Estoque",
      "Com funcionários",
      "Baixar a lista",
      "Ler as etiquetas",
      "Baixar a lista",
    ]);
    expect(botao(html, "Todos").ligado).toBe(true);
    expect(texto(html)).toContain(
      `${VARA} Nº do laudo: 90180 Venceu em 20/12/2026 Estoque ` +
        `${VARA} Nº do laudo: 90181 Vence em 10/01/2027 Caminhão 1 ` +
        "Luva isolante classe 2 Nº do laudo: 15300 Vence em 30/06/2027 Com João Um " +
        "Detector de tensão Nº do laudo: sem número Sem data Estoque"
    );
    expect(texto(html)).not.toContain("Enxada");
  });

  it("com muitas, mostra as que vencem primeiro e o botão de ver o resto", () => {
    banco.pecas = Array.from({ length: 12 }, (_, i) =>
      peca(`${i}`, `Luva ${i}`, { data_vencimento_laudo: `2027-02-${10 + i}` })
    );
    const html = aba();
    expect(texto(html)).toContain("Luva 7 ");
    expect(texto(html)).not.toContain("Luva 8 ");
    expect(nomes(html)).toContain("Ver todas as 12");
  });

  it("cadastro sem nenhuma peça com laudo diz isso; a leitura que falhou não esconde as vistorias", () => {
    banco.pecas = [peca("5", "Enxada")];
    expect(texto(aba())).toContain("Nenhuma peça com laudo no cadastro do Ferramental.");
    expect(nomes(aba())).toEqual(["Ler as etiquetas", "Baixar a lista"]);
    banco.pecas = new Error("Failed to fetch");
    expect(texto(aba())).toMatch(/Não deu para ler as peças do cadastro.* Ler as etiquetas/);
    expect(texto(aba())).not.toContain("Failed");
  });
});

describe("as vistorias", () => {
  it("cada uma com o lugar, quem fez, quando, a conta e quantas etiquetas foram lidas", () => {
    expect(texto(aba())).toContain(
      "Caminhão 1 AAA1A11 João Motorista, hoje às 7:06 30 peças, 2 ruins, 4 sem foto da etiqueta Etiquetas lidas: 12 de 26 Ler"
    );
    const outra = {
      ...VISTORIA,
      nome: "Estoque",
      placa: null,
      celular_de: "Pedro Operador",
      cpf_confere: false,
      terminou: false,
      ruins: 0,
      sem_etiqueta: 30,
    };
    banco.laudos = laudos({ feitas: [outra] });
    expect(texto(aba())).toContain(
      "Estoque João Motorista, no celular de Pedro Operador, hoje às 7:06 CPF não confere 30 peças, 30 sem foto da etiqueta Não terminou"
    );
  });

  it("a conta do que se leu aparece no cartão, com a cor de cada uma; sem a conta do banco, nada", () => {
    banco.laudos = laudos({ feitas: [{ ...VISTORIA, vencidas: 3, perto: 4, sem_data: 1 }] });
    const html = aba();
    expect(texto(html)).toContain(
      "Etiquetas lidas: 12 de 26 3 vencidas 4 vencem em 30 dias 1 sem data Ler as etiquetas"
    );
    // a classe do selo que tem esta frase: o ícone é o que vem logo antes dela, sem outro selo no meio
    const selo = (frase) =>
      html.match(new RegExp(`<span class="([^"]*)"><svg(?:(?!<span).)*</svg>${frase}`))[1];
    expect(selo("3 vencidas")).toContain("bg-red-100");
    expect(selo("4 vencem em 30 dias")).toContain("bg-amber-100");
    expect(selo("1 sem data")).toContain("bg-slate-100");
    banco.laudos = laudos({ feitas: [{ ...VISTORIA, vencidas: 0, perto: 1, sem_data: 0 }] });
    expect(texto(aba())).toContain("Etiquetas lidas: 12 de 26 1 vence em 30 dias Ler as etiquetas");
    banco.laudos = laudos(); // o banco de antes da 0208 não manda a conta
    expect(texto(aba())).toContain("Etiquetas lidas: 12 de 26 Ler as etiquetas");
  });

  it("a vistoria em que nada foi achado não parece vazia", () => {
    const nada = { pecas: 0, ruins: 0, sem_etiqueta: 0, lidas: 0, ferramentas: 6, nao_tem: 6 };
    banco.laudos = laudos({ feitas: [{ ...VISTORIA, ...nada }] });
    expect(texto(aba())).toContain("hoje às 7:06 0 peças, 6 não tem lá Ler as etiquetas");
  });

  it("quem só vê não lê a etiqueta: abre para ver, e baixa a lista", () => {
    banco.laudos = laudos({ posso_editar: false });
    expect(nomes(aba()).slice(-2)).toEqual(["Ver", "Baixar a lista"]);
  });

  it("sem nenhuma, ensina onde fazer", () => {
    banco.laudos = laudos({ feitas: [] });
    expect(texto(aba())).toContain(
      "Nenhuma vistoria dos laudos ainda. No celular, toque em FERRAMENTAS COM LAUDO."
    );
  });

  it("o banco sem a 0207 avisa no lugar das vistorias, e os vencimentos continuam", () => {
    banco.laudos = Object.assign(new Error("Could not find the function"), { code: "PGRST202" });
    expect(texto(aba())).toContain("A vistoria dos laudos ainda não foi ligada no banco de dados.");
    expect(nomes(aba())).toContain("1 Vencidos");
    banco.laudos = new Error("Você não tem permissão para ver isto.");
    expect(texto(aba())).toContain("Você não tem permissão para ver isto.");
  });
});

const foto = (ponto, n, resto) => ({
  id: `${ponto}/${n}`,
  ponto,
  n,
  motivo: null,
  ref: `inspecoes/e1/${n}.jpg`,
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
  lida_em: null,
  lida_por: null,
  leitura: null,
  ...resto,
});
const LIDA = {
  lida: true,
  leitura: "do-teo",
  numero: "90180",
  vence_em: "2026-12-20",
  lida_por: "Téo Técnico",
  lida_em: "2026-12-28T11:00:00+00:00",
};
const item = (chave, nome, unidades, resto) => ({
  laudo_id: `l-${chave}`,
  chave,
  nome,
  nome_lista: null,
  quantas: unidades.length,
  unidades,
  arquivos: unidades.flatMap(({ n }) => [foto(chave, n), foto(`laudo:${chave}`, n)]),
  ...resto,
});
const CADASTRO = [
  {
    id: "1",
    nome: VARA,
    numero: "90180",
    vence_em: "2026-12-20",
    lugar: "estoque",
    onde: "Estoque",
  },
  { id: "2", nome: VARA, numero: "90181", vence_em: "2027-01-10", lugar: "c1", onde: "Caminhão 1" },
  // o certificado de outro caminhão nunca serve: no tacógrafo o cadastro não oferece nada
  {
    id: "3",
    nome: "Tacógrafo",
    numero: "T-9",
    vence_em: "2027-03-01",
    lugar: "c2",
    onde: "Caminhão 2",
  },
];
const conferir = (itens, resto) => {
  banco.vistoria = { ...VISTORIA, posso_editar: true, itens, ...resto };
  return renderToStaticMarkup(
    <LaudoConferir id="v1" pecas={CADASTRO} hoje={HOJE} empresa="Exemplo" aoFechar={nada} />
  );
};

describe("ler as etiquetas", () => {
  const DUAS = item("t1", "Vara de manobra", [
    unidade(1, LIDA),
    unidade(2, { resposta: "ruim", texto: "Quebrou a ponta" }),
  ]);
  const TACOGRAFO = item("tacografo", "Tacógrafo", [unidade(1)]);

  it("abre na primeira que falta, com a etiqueta, a ferramenta, como ela está e o que há no cadastro", () => {
    const html = conferir([DUAS, TACOGRAFO]);
    expect(texto(html)).toMatch(/^Caminhão 1 · AAA1A11 João Motorista, hoje às 7:06/);
    expect(texto(html)).toContain(
      "Peça 2 de 3 Etiquetas lidas: 1 de 3 1 vencida Vara de manobra 2 de 2 RUIM Quebrou a ponta No cadastro:"
    );
    expect(nomes(html)).toEqual([
      "Voltar",
      "Abrir maior: Etiqueta: Vara de manobra",
      "Abrir maior: Vara de manobra",
      "90181 · 10/01/2027", // a do mesmo lugar primeiro; a outra diz onde está
      "90180 · 20/12/2026 Estoque",
      "Gravar",
      "Não dá para ler",
      "Anterior",
      "Próxima",
    ]);
    expect(texto(html)).toMatch(/Nº do laudo .*Vence em/);
    // o ano fica com quatro números, dentro do que o banco aceita
    expect(html).toMatch(/<input type="date"[^>]* min="2000-01-01" max="2100-12-31"/);
    // nada escrito: não há o que gravar
    expect(botao(html, "Gravar").travado).toBe(true);
    expect(botoes(html).filter((b) => b.ligado)).toEqual([]);
    for (const nome of ["Não dá para ler", "Anterior", "Próxima"])
      expect(botao(html, nome).travado).toBe(false);
  });

  it("a que já foi lida traz o que se escreveu e quem escreveu, e dá para corrigir", () => {
    const html = conferir([item("t1", "Vara de manobra", [unidade(1, LIDA)])]);
    expect(html).toContain('value="90180"');
    expect(html).toContain('value="2026-12-20"');
    expect(texto(html)).toContain("Venceu em 20/12/2026 Anotado por Téo Técnico, hoje às 8:00");
    // a do cadastro com o mesmo número e a mesma data fica marcada
    expect(
      botoes(html)
        .filter((b) => b.ligado)
        .map((b) => b.nome)
    ).toEqual(["90180 · 20/12/2026 Estoque"]);
    expect(botao(html, "Gravar").travado).toBe(false);
    expect(["Anterior", "Próxima"].map((nome) => botao(html, nome).travado)).toEqual([true, true]);
    const ilegivel = { ...LIDA, numero: null, vence_em: null };
    expect(texto(conferir([item("t1", "Vara", [unidade(1, ilegivel)])]))).toContain(
      "Não dá para ler Anotado por Téo Técnico"
    );
  });

  it("sem etiqueta mostra por quê, e aceita número e data mesmo assim", () => {
    const arquivos = [
      foto("t1", 1),
      foto("laudo:t1", 1, { ref: null, motivo: "Não tem etiqueta" }),
    ];
    const html = conferir([
      item("t1", "Vara de manobra", [unidade(1, { tem_etiqueta: false })], { arquivos }),
    ]);
    expect(texto(html)).toContain("BOM Não tem etiqueta No cadastro:");
    expect(nomes(html)).toEqual(expect.arrayContaining(["Abrir maior: Vara de manobra", "Gravar"]));
    expect(nomes(html)).not.toContain("Não dá para ler");
    expect(nomes(html)).not.toContain("Apagar"); // nada gravado nela: não há o que apagar
  });

  it("a conta do que já se leu fica no alto da leitura: a vencida não passa sem ninguém ver", () => {
    const html = conferir([
      item("t1", "Vara de manobra", [
        unidade(1, LIDA), // venceu em 20/12
        unidade(2, { ...LIDA, numero: "90181", vence_em: "2027-01-10" }),
        unidade(3, { ...LIDA, numero: "90182", vence_em: null }),
        unidade(4),
      ]),
    ]);
    expect(texto(html)).toContain(
      "Peça 4 de 4 Etiquetas lidas: 3 de 4 1 vencida 1 vence em 30 dias 1 sem data Vara de manobra 4 de 4"
    );
  });

  it("o número lido que está no cadastro com outra data avisa qual é a do cadastro, também a quem só vê", () => {
    // no cadastro a 90181 vence em 10/01/2027; na etiqueta está 19/11/2026
    const lida = unidade(1, { ...LIDA, numero: "90181", vence_em: "2026-11-19" });
    const itens = [item("t1", "Vara de manobra", [lida])];
    const aviso = "No cadastro esta peça vence em 10/01/2027.";
    expect(texto(conferir(itens))).toContain(aviso);
    expect(texto(conferir(itens, { posso_editar: false }))).toContain(aviso);
    // a mesma data do cadastro não tem o que avisar
    const igual = unidade(1, { ...LIDA, numero: "90181", vence_em: "2027-01-10" });
    expect(texto(conferir([item("t1", "Vara de manobra", [igual])]))).not.toContain(
      "No cadastro esta"
    );
  });

  it("a foto que ainda está no celular não é etiqueta ilegível", () => {
    const arquivos = [foto("t1", 1), foto("laudo:t1", 1, { ref: null })];
    const html = conferir([item("t1", "Vara de manobra", [unidade(1)], { arquivos })]);
    expect(texto(html)).toContain("A foto ainda não chegou do celular.");
    expect(texto(html)).toContain("1 foto ainda não chegou do celular.");
    expect(nomes(html)).not.toContain("Não dá para ler");
  });

  it("no tacógrafo o papel é o certificado, e o cadastro não tem o que oferecer", () => {
    const html = conferir([TACOGRAFO]);
    expect(texto(html)).toContain("Nº do certificado");
    expect(texto(html)).not.toMatch(/Nº do laudo|No cadastro/);
    expect(nomes(html)).toContain("Abrir maior: Certificado do tacógrafo");
    const sem = item("tacografo", "Tacógrafo", [unidade(1, { tem_etiqueta: false })], {
      arquivos: [],
    });
    expect(texto(conferir([sem]))).toContain("Não tem certificado");
  });

  it("o que a pessoa falou é um áudio", () => {
    const arquivos = [foto("laudo:t1", 1), foto("audio:t1", 1, { mime: "audio/mp4" })];
    const itens = [item("t1", "Vara", [unidade(1, { resposta: "ruim" })], { arquivos })];
    expect(conferir(itens)).toContain("<audio");
    expect(texto(conferir(itens))).toContain("RUIM Sem foto"); // a da ferramenta não veio
  });

  it("todas lidas: diz isso e oferece a lista; e sempre diz o que não tem lá", () => {
    const itens = [item("t1", "Vara", [unidade(1, LIDA)]), item("t2", "Detector", [])];
    const html = conferir(itens);
    expect(texto(html)).toContain("Todas as etiquetas foram lidas. Baixar a lista");
    expect(texto(html)).toContain("Não tem lá: Detector.");
    const nenhuma = conferir([item("t2", "Detector", [])]);
    expect(texto(nenhuma)).toContain("Nenhuma ferramenta foi vista. Não tem lá: Detector.");
    expect(nomes(nenhuma)).toEqual(["Voltar"]);
  });

  it("quem só vê lê o número em texto, sem campo nem botão de gravar", () => {
    const html = conferir([item("t1", "Vara de manobra", [unidade(1, LIDA)])], {
      posso_editar: false,
    });
    expect(html).not.toContain("<input");
    expect(texto(html)).toContain(
      "Nº do laudo: 90180 Venceu em 20/12/2026 Anotado por Téo Técnico"
    );
    expect(nomes(html)).not.toEqual(expect.arrayContaining(["Gravar"]));
    const falta = (itens) => texto(conferir(itens, { posso_editar: false }));
    expect(falta([item("t1", "Vara", [unidade(1)])])).toContain("Ninguém leu esta etiqueta ainda.");
    expect(falta([TACOGRAFO])).toContain("Ninguém leu este certificado ainda.");
  });

  it("quem parou no meio: diz de quantas eram; e o escrito sem espaço quebra a linha, não sai da tela", () => {
    const [letras, numero] = ["A".repeat(90), "N".repeat(60)];
    const parou = (resto) => [
      item("t1", "Vara de manobra", [unidade(1, { texto: letras, ...resto })], { quantas: 5 }),
    ];
    const html = conferir(parou({ resposta: "ruim" }));
    expect(texto(html)).toContain(
      "Peça 1 de 1 Etiquetas lidas: 0 de 1 Vara de manobra 1 de 5 RUIM"
    );
    // as quatro que a pessoa disse que tinha e não chegou a ver
    expect(texto(html)).toContain("Faltou ver: 4 Vara de manobra.");
    expect(texto(conferir([item("t1", "Vara", [unidade(1)])]))).not.toContain("Faltou ver");
    expect(html).toMatch(new RegExp(`<p class="[^"]*break-words[^"]*">${letras}</p>`));
    expect(conferir(parou({ ...LIDA, numero }), { posso_editar: false })).toMatch(
      new RegExp(`<p class="[^"]*break-words[^"]*">Nº do laudo: <b>${numero}</b></p>`)
    );
  });

  it("espera a leitura, e mostra o erro do banco como veio", () => {
    const abrir = () => renderToStaticMarkup(<LaudoConferir id="v1" pecas={[]} hoje={HOJE} />);
    expect(texto(abrir())).toBe("Vistoria dos laudos Carregando...");
    banco.vistoria = new Error("Sem internet. Confira e tente de novo.");
    expect(texto(abrir())).toBe("Vistoria dos laudos Sem internet. Confira e tente de novo.");
  });
});

/**
 * O banco, decidindo como cam_laudo_anotar (0208): a leitura que a pessoa ainda não viu segura a gravação. A vistoria como
 * está lá fica em `banco.deAgora`, e o que entrou, em `banco.gravadas`.
 */
const gravou = ({ p_id, p_conhecidas, ...nova }) => {
  const agora = banco.deAgora ?? banco.vistoria;
  const { p_laudo_id, p_n, p_numero: numero, p_vence_em: vence_em } = nova;
  const ehEsta = (i, u) => i.laudo_id === p_laudo_id && u.n === p_n;
  const esta = agora.itens.flatMap((i) => i.unidades.filter((u) => ehEsta(i, u)))[0];
  const igual = esta.numero === numero && esta.vence_em === vence_em;
  const pode = !esta.leitura || p_conhecidas.includes(esta.leitura) || igual;
  const lida = { ...LIDA, numero, vence_em, leitura: p_id };
  const itens = agora.itens.map((i) => ({
    ...i,
    unidades: i.unidades.map((u) => (pode && ehEsta(i, u) ? { ...u, ...lida } : u)),
  }));
  if (pode) banco.gravadas.push(nova);
  banco.deAgora = { ...agora, itens };
  return { data: { ...banco.deAgora, gravou: pode }, error: null };
};
/** O banco gravou, e a resposta se perdeu no caminho; ou o pedido nem chegou lá. */
const CAIU = { data: null, error: { message: "TypeError: Failed to fetch" } };
const semResposta = (args) => gravou(args) && CAIU;
/** O banco que só responde quando o teste chama `soltar`. */
const devagar = (responder = gravou) => {
  const espera = {};
  banco.anotar = (args) =>
    new Promise((ok) => {
      espera.soltar = () => ok(responder(args));
    });
  return espera;
};
/** O que a tela devolveu, sem entrar nos componentes dela: o corpo e o rodapé da folha. */
const pedacos = (no) => {
  if (Array.isArray(no)) return no.flatMap(pedacos);
  return React.isValidElement(no) ? [no, ...Object.values(no.props).flatMap(pedacos)] : [];
};
/** A leitura de uma vistoria, com o estado guardado de um toque para o outro. Abre meio segundo depois da anterior. */
function leitura(itens, resto) {
  banco.vistoria = { ...VISTORIA, posso_editar: true, ...resto, itens };
  const guardado = [];
  const reler = () => {
    banco.releu += 1;
  };
  const aoFechar = () => {
    banco.fechou += 1;
  };
  const desenhar = () => {
    Object.assign(palco, { guardado, vez: 0, efeitos: [] });
    try {
      return LaudoConferir({ id: "v1", pecas: CADASTRO, hoje: HOJE, aoFechar, reler });
    } finally {
      palco.guardado = null;
    }
  };
  const achar = (serve) => pedacos(desenhar()).find(serve);
  const tela = {
    html: () => renderToStaticMarkup(desenhar()),
    texto: () => texto(tela.html()),
    /** O que está em vermelho. */
    avisos: () =>
      [...tela.html().matchAll(/role="alert"[^>]*>(.*?)<\/div>/gs)].map((m) => texto(m[1])),
    /** O campo de escrever: `props.onChange` é o que a pessoa digita, e `ref.current`, o campo no navegador. */
    campo: (nome) => achar((p) => p.props.nome === nome).props.children,
    escrever: (nome, value) => tela.campo(nome).props.onChange({ target: { value } }),
    /** Botão do rodapé. O toque seguinte, só meio segundo depois: `esperar`. */
    tocar: (nome) => {
      const b = achar((p) => p.props.onClick && nomes(renderToStaticMarkup(p))[0] === nome);
      if (!b || b.props.disabled) throw new Error(`Não dá para tocar em ${nome}.`);
      return b.props.onClick();
    },
    esperar: () => {
      palco.agora += 1000;
    },
    /** O mesmo botão apertado pelo teclado: o clique vem com 0 toques. Devolve onde o foco parou depois da resposta. */
    teclar: async (nome, toques = 0) => {
      let foco = null;
      const focavel = (onde) => ({ focus: () => (foco = onde) });
      const rodarEfeitos = () => {
        tela.campo("Nº do laudo").ref.current = focavel("no número");
        palco.efeitos.forEach((efeito) => efeito());
      };
      const clique = { detail: toques, target: focavel("no botão") };
      achar((p) => p.props.onClickCapture).props.onClickCapture(clique);
      const gravando = tela.tocar(nome);
      rodarEfeitos();
      if (foco) throw new Error("O foco andou antes da resposta.");
      await gravando;
      rodarEfeitos();
      return foco;
    },
    /** O toque na foto, "etiqueta" ou "foto", e o que o visor dela recebeu. */
    abrirFoto: (qual) => achar((p) => p.props.abrirFoto).props.abrirFoto(qual),
    visor: () => achar((p) => "anexo" in p.props).props,
    /** Uma das peças do cadastro: preenche os dois campos. */
    escolher: (numero, vence_em) =>
      achar((p) => p.props.pecas).props.escrever({ numero, vence_em }),
    /** A seta da folha, o voltar do celular, a tecla Esc e o toque fora: todos chamam o `voltar` dela. */
    fechar: () => achar((p) => typeof p.props.voltar === "function").props.voltar(),
    /** 31/11, ou sem o ano: o navegador entrega o campo vazio, e só marca que o que está escrito não é uma data. */
    dataPelaMetade: (badInput = true, ao = "onKeyUp") => {
      const data = tela.campo("Vence em");
      data.ref.current = { validity: { badInput, valid: !badInput } };
      data.props[ao]();
    },
    /** A data inteira, como o navegador entrega: 11/01/26 chega como 0026-01-11, fora do limite do campo. */
    escreverData: (value) => {
      const data = tela.campo("Vence em");
      const { min, max } = data.props;
      data.ref.current = { validity: { badInput: false, valid: value >= min && value <= max } };
      data.props.onChange({ target: { value } });
    },
  };
  tela.esperar();
  return tela;
}

describe("ler as etiquetas, com os toques", () => {
  const VARA_1 = { p_laudo_id: "l-t1", p_n: 1 };
  const DUAS_POR_LER = () => [item("t1", "Vara de manobra", [unidade(1), unidade(2)])];
  const JA_LIDAS = () => [item("t1", "Vara de manobra", [unidade(1, LIDA), unidade(2, LIDA)])];
  const PERGUNTA = "Apagar o número e a data desta etiqueta?";
  const DATA_RUIM =
    "Confira o vencimento. Falta um pedaço da data, ou esse dia não existe no calendário.";
  const ANO_RUIM = "Confira o ano do vencimento. Ele tem quatro números, como 2027.";
  const SEM_INTERNET = "Sem internet. Confira e tente de novo.";
  const REFEITA =
    "A equipe fez esta ferramenta de novo no celular. Feche e abra a vistoria para ver as fotos novas.";

  it("Gravar manda o que se escreveu, sem espaço nas pontas, e vai para a próxima que falta", async () => {
    const t = leitura(DUAS_POR_LER());
    t.escrever("Nº do laudo", " 90181 ");
    t.escrever("Vence em", "2027-01-09");
    await t.tocar("Gravar");
    expect(banco.gravadas).toEqual([{ ...VARA_1, p_numero: "90181", p_vence_em: "2027-01-09" }]);
    expect(t.texto()).toContain("Peça 2 de 2 Etiquetas lidas: 1 de 2");
    expect(t.avisos()).toEqual([]);
  });

  // outra pessoa, em outro computador, lê a mesma vistoria enquanto esta tela está aberta
  const DA_ADA = {
    lida: true,
    leitura: "da-ada",
    numero: "90181",
    vence_em: "2027-01-11",
    lida_por: "Ada Almoxarife",
    lida_em: "2026-12-28T12:00:00+00:00",
  };
  const outraPessoaLeu = (...unidades) => {
    banco.deAgora = { ...banco.vistoria, itens: [item("t1", "Vara de manobra", unidades)] };
  };
  const ADA_LEU =
    "Enquanto esta tela estava aberta, Ada Almoxarife leu esta peça: 90181 · 11/01/2027. Nada foi gravado. Se for para trocar, grave de novo.";

  it("a peça que outra pessoa acabou de ler não é trocada sem ver: mostra o que ela leu, e só o toque seguinte grava", async () => {
    const t = leitura(DUAS_POR_LER());
    outraPessoaLeu(unidade(1, DA_ADA), unidade(2));
    t.escrever("Nº do laudo", "90999");
    await t.tocar("Gravar");
    expect(banco.gravadas).toEqual([]);
    expect(t.avisos()).toEqual([ADA_LEU]);
    expect(t.texto()).toContain("Peça 1 de 2 Etiquetas lidas: 1 de 2");
    expect(t.texto()).toContain("Anotado por Ada Almoxarife");
    expect(t.html()).toContain('value="90999"'); // o que se escreveu continua no campo

    t.esperar();
    await t.tocar("Gravar");
    expect(banco.gravadas).toEqual([{ ...VARA_1, p_numero: "90999", p_vence_em: null }]);
    expect(t.avisos()).toEqual([]);
  });

  it("o segundo de dois toques seguidos não grava por cima do que outra pessoa leu: o aviso acabou de aparecer", async () => {
    const t = leitura(DUAS_POR_LER());
    t.esperar(); // a tela está aberta há um tempo
    outraPessoaLeu(unidade(1, DA_ADA), unidade(2));
    t.escrever("Nº do laudo", "90999");
    await t.tocar("Gravar");
    await t.tocar("Gravar");
    expect(banco.gravadas).toEqual([]);
    expect(t.avisos()).toEqual([ADA_LEU]);
  });

  it("Não dá para ler na peça que outra pessoa acabou de ler não apaga: mostra o que ela leu, e o toque seguinte pergunta", async () => {
    const t = leitura(DUAS_POR_LER());
    outraPessoaLeu(unidade(1, DA_ADA), unidade(2));
    await t.tocar("Não dá para ler");
    expect(banco.gravadas).toEqual([]);
    expect(t.avisos()).toEqual([ADA_LEU]);
    expect(t.html()).toContain('value="90181"');

    t.esperar();
    await t.tocar("Não dá para ler");
    expect(banco.gravadas).toEqual([]);
    expect(t.texto()).toContain(PERGUNTA);
  });

  it("a que outra pessoa leu depois que se escreveu nela avisa, mesmo quando a leitura chegou à tela pela gravação de outra peça", async () => {
    const t = leitura(DUAS_POR_LER());
    t.escrever("Nº do laudo", "90999"); // na peça 1, e vai para a 2 sem gravar
    await t.tocar("Próxima");
    outraPessoaLeu(unidade(1, DA_ADA), unidade(2));
    t.escrever("Nº do laudo", "90182");
    await t.tocar("Gravar");
    expect(banco.gravadas).toEqual([{ ...VARA_1, p_n: 2, p_numero: "90182", p_vence_em: null }]);

    t.esperar();
    await t.tocar("Anterior");
    expect(t.html()).toContain('value="90999"'); // o que se escreveu espera a volta
    t.escrever("Vence em", "2028-05-20"); // e continuar a escrever não é ter visto o que ela leu
    t.esperar();
    await t.tocar("Gravar");
    expect(banco.gravadas).toHaveLength(1);
    expect(t.avisos()).toEqual([ADA_LEU]);
    expect(t.html()).toContain('value="90999"');

    t.esperar();
    await t.tocar("Gravar");
    expect(banco.gravadas).toHaveLength(2);
    expect(banco.gravadas[1]).toEqual({ ...VARA_1, p_numero: "90999", p_vence_em: "2028-05-20" });
    expect(t.avisos()).toEqual([]);
  });

  it("o que se escreveu e se apagou não esconde o que outra pessoa leu, nem pergunta ao sair", async () => {
    const t = leitura(DUAS_POR_LER());
    t.escrever("Nº do laudo", "ERREI");
    t.escrever("Nº do laudo", "");
    await t.tocar("Próxima");
    outraPessoaLeu(unidade(1, DA_ADA), unidade(2));
    t.escrever("Nº do laudo", "90182");
    await t.tocar("Gravar");

    t.esperar();
    await t.tocar("Anterior");
    expect(t.html()).toContain('value="90181"');
    expect(t.texto()).not.toContain("Escrito, falta gravar");
    t.fechar();
    expect(t.texto()).not.toContain("Sair sem gravar?");
    expect(banco.fechou).toBe(1);
  });

  it("nem na própria peça: Não dá para ler avisa, e o campo passa a mostrar o que ela leu", async () => {
    const t = leitura(DUAS_POR_LER());
    t.escrever("Nº do laudo", "ERREI");
    t.escrever("Nº do laudo", "");
    outraPessoaLeu(unidade(1, DA_ADA), unidade(2));
    t.esperar();
    await t.tocar("Não dá para ler");
    expect(banco.gravadas).toEqual([]);
    expect(t.avisos()).toEqual([ADA_LEU]);
    expect(t.html()).toContain('value="90181"');
    expect(t.texto()).not.toContain("Escrito, falta gravar");
  });

  it("quem abriu a que já estava lida e grava sem mudar nada não desfaz a correção que outra pessoa acabou de fazer", async () => {
    const t = leitura(JA_LIDAS());
    outraPessoaLeu(unidade(1, DA_ADA), unidade(2, LIDA));
    await t.tocar("Gravar");
    expect(banco.gravadas).toEqual([]);
    expect(t.avisos()).toEqual([ADA_LEU]);
    expect(t.html()).toContain('value="90181"');
    t.esperar();
    await t.tocar("Gravar"); // o que está nos campos agora é o que ela leu
    expect(banco.gravadas).toEqual([{ ...VARA_1, p_numero: "90181", p_vence_em: "2027-01-11" }]);
  });

  it("o aviso vale para a leitura que ele mostrou: se outra pessoa mudar de novo, avisa de novo", async () => {
    const t = leitura(DUAS_POR_LER());
    outraPessoaLeu(unidade(1, DA_ADA), unidade(2));
    t.escrever("Nº do laudo", "90999");
    await t.tocar("Gravar");
    outraPessoaLeu(unidade(1, { ...DA_ADA, numero: "90184", leitura: "da-ada-2" }), unidade(2));
    t.esperar();
    await t.tocar("Gravar");
    expect(banco.gravadas).toEqual([]);
    expect(t.avisos()).toEqual([ADA_LEU.replace("90181", "90184")]);
    t.esperar();
    await t.tocar("Gravar");
    expect(banco.gravadas).toHaveLength(1);
  });

  it("a resposta que se perdeu, uma ou duas vezes, não vira aviso de outra pessoa quando se muda o número antes de mandar de novo", async () => {
    const t = leitura(DUAS_POR_LER());
    banco.anotar = semResposta;
    for (const numero of ["90999", "90998"]) {
      t.escrever("Nº do laudo", numero);
      t.esperar();
      await t.tocar("Gravar");
      expect(t.avisos()).toEqual([SEM_INTERNET]);
    }
    banco.anotar = gravou;
    t.escrever("Nº do laudo", "90181");
    t.esperar();
    await t.tocar("Gravar");
    expect(banco.gravadas.map((g) => g.p_numero)).toEqual(["90999", "90998", "90181"]);
    expect(t.avisos()).toEqual([]);
    expect(t.texto()).toContain("Peça 2 de 2");
  });

  it("nem quando a primeira entrou no banco e a segunda nem chegou lá", async () => {
    const t = leitura(DUAS_POR_LER());
    for (const [numero, anotar] of [
      ["90999", semResposta],
      ["90998", () => CAIU],
      ["90181", gravou],
    ]) {
      banco.anotar = anotar;
      t.escrever("Nº do laudo", numero);
      t.esperar();
      await t.tocar("Gravar");
    }
    expect(banco.gravadas.map((g) => g.p_numero)).toEqual(["90999", "90181"]);
    expect(t.avisos()).toEqual([]);
  });

  it("quem fecha no meio e abre de novo antes de terminar não é avisado do que ele mesmo mandou", async () => {
    const t = leitura(DUAS_POR_LER());
    const lento = devagar();
    t.escrever("Nº do laudo", "90999");
    const gravando = t.tocar("Gravar");
    t.fechar();
    await t.tocar("Sair sem gravar");
    const outra = leitura(DUAS_POR_LER()); // a vistoria ainda sem ela
    lento.soltar();
    await gravando;
    banco.anotar = gravou;
    outra.escrever("Nº do laudo", "90181");
    await outra.tocar("Gravar");
    expect(banco.gravadas.map((g) => g.p_numero)).toEqual(["90999", "90181"]);
    expect(outra.avisos()).toEqual([]);
  });

  it("o pedido que nem chegou ao banco não libera a leitura de outra pessoa, mesmo igual à dele", async () => {
    const t = leitura(DUAS_POR_LER());
    banco.anotar = () => CAIU;
    t.escrever("Nº do laudo", DA_ADA.numero);
    t.escrever("Vence em", DA_ADA.vence_em);
    await t.tocar("Gravar");
    banco.anotar = gravou;
    outraPessoaLeu(unidade(1, DA_ADA), unidade(2)); // ela leu o mesmo que está escrito aqui
    t.escrever("Nº do laudo", "90999");
    t.esperar();
    await t.tocar("Gravar");
    expect(banco.gravadas).toEqual([]);
    expect(t.avisos()).toEqual([ADA_LEU]);
  });

  it("cada gravação leva o número dela e as leituras que a pessoa já viu", async () => {
    const t = leitura([item("so-esta", "Vara de manobra", [unidade(1, LIDA)])]);
    await t.tocar("Gravar");
    t.esperar();
    await t.tocar("Gravar");
    const [antes, depois] = banco.pedidos;
    expect(antes.p_id).toMatch(/^[0-9a-f]{8}-[0-9a-f-]{27}$/);
    expect(depois.p_id).not.toBe(antes.p_id);
    expect(antes.p_conhecidas).toEqual([LIDA.leitura]);
    expect(depois.p_conhecidas).toContain(antes.p_id);
  });

  it("o número vai com um espaço só no meio, como o banco guarda: mandar de novo o mesmo não avisa", async () => {
    const t = leitura(DUAS_POR_LER());
    outraPessoaLeu(unidade(1, { ...DA_ADA, numero: "LV 77", vence_em: null }), unidade(2));
    t.escrever("Nº do laudo", " LV  77 ");
    await t.tocar("Gravar");
    expect(banco.gravadas).toEqual([{ ...VARA_1, p_numero: "LV 77", p_vence_em: null }]);
    expect(t.avisos()).toEqual([]);
  });

  it("a data pela metade some junto com o campo, quando a leitura de outra pessoa troca o campo", async () => {
    const t = leitura(DUAS_POR_LER());
    t.dataPelaMetade();
    await t.tocar("Não dá para ler");
    outraPessoaLeu(unidade(1, DA_ADA), unidade(2));
    t.esperar();
    await t.tocar("Apagar");
    expect(banco.gravadas).toEqual([]);
    expect(t.avisos()).toEqual([ADA_LEU]);
    expect(t.texto()).not.toContain("Escrito, falta gravar");
  });

  it("o aviso de outra pessoa entra no lugar do da data pela metade: o segundo Apagar não é às cegas", async () => {
    const t = leitura(DUAS_POR_LER());
    t.escrever("Nº do laudo", "90999");
    t.dataPelaMetade();
    await t.tocar("Gravar");
    expect(t.avisos()).toEqual([DATA_RUIM]);
    await t.tocar("Não dá para ler");
    outraPessoaLeu(unidade(1, DA_ADA), unidade(2));
    t.esperar();
    await t.tocar("Apagar");
    expect(banco.gravadas).toEqual([]);
    expect(t.avisos()).toEqual([ADA_LEU]);
  });

  it("e quando o campo é o mesmo, a data pela metade continua nele depois do aviso: sair ainda pergunta", async () => {
    const t = leitura(DUAS_POR_LER());
    t.escrever("Nº do laudo", DA_ADA.numero);
    await t.tocar("Próxima");
    outraPessoaLeu(unidade(1, { ...DA_ADA, vence_em: null }), unidade(2)); // o mesmo que se escreveu na 1
    await t.tocar("Não dá para ler"); // gravar a 2 traz a leitura da 1
    await t.tocar("Anterior");
    t.dataPelaMetade();
    t.esperar();
    await t.tocar("Não dá para ler");
    t.esperar();
    await t.tocar("Apagar");
    expect(t.avisos()[0]).toContain("Ada Almoxarife leu esta peça: 90181 · sem data.");
    t.fechar();
    expect(t.texto()).toContain("Sair sem gravar?");
  });

  it("a foto que chegou do celular enquanto a tela estava aberta aparece depois de gravar", async () => {
    const [vara] = DUAS_POR_LER();
    const semAFoto1 = vara.arquivos.map((a) => (a.n === 1 ? { ...a, ref: null } : a));
    const t = leitura([{ ...vara, arquivos: semAFoto1 }]); // abre na 2, a que dá para ler
    const NAO_CHEGOU = "A foto ainda não chegou do celular.";
    await t.tocar("Anterior");
    expect(t.texto()).toContain(NAO_CHEGOU);
    outraPessoaLeu(unidade(1), unidade(2));
    t.escrever("Nº do laudo", "90181");
    t.esperar();
    await t.tocar("Gravar");
    expect(banco.gravadas).toHaveLength(1);
    t.esperar();
    await t.tocar("Anterior");
    expect(t.texto()).toContain("Peça 1 de 2");
    expect(t.texto()).not.toContain(NAO_CHEGOU);
  });

  it("o que outra pessoa leu nas outras peças entra na conta, e a próxima pula o que já foi lido", async () => {
    const t = leitura([item("t1", "Vara de manobra", [unidade(1), unidade(2), unidade(3)])]);
    outraPessoaLeu(unidade(1), unidade(2, DA_ADA), unidade(3));
    t.escrever("Nº do laudo", "90180");
    await t.tocar("Gravar");
    expect(banco.gravadas).toHaveLength(1);
    expect(t.texto()).toContain("Peça 3 de 3 Etiquetas lidas: 2 de 3");
  });

  it("mandar de novo o mesmo que já está lá, porque a resposta se perdeu, grava sem avisar", async () => {
    const t = leitura(DUAS_POR_LER());
    outraPessoaLeu(unidade(1, { ...DA_ADA, vence_em: null }), unidade(2));
    t.escrever("Nº do laudo", "90181");
    await t.tocar("Gravar");
    expect(banco.gravadas).toHaveLength(1);
    expect(t.avisos()).toEqual([]);
    expect(t.texto()).toContain("Peça 2 de 2");
  });

  it("a data pela metade não vira etiqueta sem data: avisa nesta peça, e só grava com a data inteira", async () => {
    const t = leitura(DUAS_POR_LER());
    t.escrever("Nº do laudo", "90181");
    t.dataPelaMetade();
    await t.tocar("Gravar");
    expect(banco.gravadas).toEqual([]);
    expect(t.avisos()).toEqual([DATA_RUIM]);
    expect(t.texto()).toContain("Peça 1 de 2 Etiquetas lidas: 0 de 2");
    expect(t.html()).toContain('value="90181"');

    t.dataPelaMetade(false);
    t.escrever("Vence em", "2027-01-09");
    await t.tocar("Gravar");
    expect(banco.gravadas).toEqual([{ ...VARA_1, p_numero: "90181", p_vence_em: "2027-01-09" }]);
    expect(t.texto()).toContain("Peça 2 de 2");
    expect(t.avisos()).toEqual([]);
  });

  it("a data pela metade conta como escrita ao soltar a tecla e também ao sair do campo", () => {
    for (const ao of ["onKeyUp", "onBlur"]) {
      const t = leitura(DUAS_POR_LER());
      expect(t.texto()).not.toContain("Escrito, falta gravar");
      t.dataPelaMetade(true, ao);
      expect(t.texto()).toContain("Escrito, falta gravar");
    }
  });

  it("na que já tem data, a data pela metade não apaga a que está gravada", async () => {
    const t = leitura(JA_LIDAS());
    t.escrever("Vence em", ""); // o que o navegador entrega enquanto a data está pela metade
    t.dataPelaMetade();
    await t.tocar("Gravar");
    expect(banco.gravadas).toEqual([]);
    expect(t.avisos()).toEqual([DATA_RUIM]);
    expect(t.html()).toContain('value="90180"');
  });

  it("a data pela metade é de uma peça só: o campo da outra é outro", async () => {
    const t = leitura(DUAS_POR_LER());
    const daPrimeira = t.campo("Vence em").key;
    await t.tocar("Próxima");
    expect(t.campo("Vence em").key).not.toBe(daPrimeira);
  });

  it("gravada a última, a tela não muda de peça: o que ficou pela metade no campo dela some também", async () => {
    const t = leitura([item("t1", "Vara de manobra", [unidade(1)])]);
    const antes = t.campo("Vence em").key;
    t.dataPelaMetade();
    await t.tocar("Não dá para ler");
    t.esperar();
    await t.tocar("Apagar");
    expect(t.texto()).toContain("Peça 1 de 1");
    expect(t.campo("Vence em").key).not.toBe(antes);
    expect(t.texto()).not.toContain("Escrito, falta gravar");
  });

  it("com a data pela metade não se muda de peça, porque ela não tem como ficar guardada: avisa", async () => {
    const t = leitura(JA_LIDAS());
    t.escrever("Vence em", ""); // escreveu por cima da data gravada
    t.dataPelaMetade();
    await t.tocar("Próxima");
    expect(t.texto()).toContain("Peça 1 de 2");
    expect(t.avisos()).toEqual([DATA_RUIM]);

    t.escrever("Vence em", "2027-11-30"); // arrumou: o aviso some na hora, e não volta com a peça
    expect(t.avisos()).toEqual([]);
    t.campo("Vence em").ref.current = { validity: { badInput: false, valid: true } };
    await t.tocar("Próxima");
    expect(t.texto()).toContain("Peça 2 de 2");
    await t.tocar("Anterior");
    expect(t.avisos()).toEqual([]);
    await t.tocar("Próxima");
    t.dataPelaMetade();
    await t.tocar("Anterior");
    expect(t.texto()).toContain("Peça 2 de 2");
    expect(t.avisos()).toEqual([DATA_RUIM]);
    t.dataPelaMetade(false); // apagou
    expect(t.avisos()).toEqual([]);
    await t.tocar("Anterior");
    expect(t.texto()).toContain("Peça 1 de 2");
    expect(t.html()).toContain('value="2027-11-30"');
    expect(banco.gravadas).toEqual([]);
  });

  it("o ano com dois números não vai ao banco: diz o que falta, e a frase some assim que a data muda", async () => {
    const t = leitura(DUAS_POR_LER());
    t.escrever("Nº do laudo", "90181");
    t.escreverData("0026-01-11");
    for (const nome of ["Gravar", "Próxima"]) {
      await t.tocar(nome);
      expect(banco.pedidos).toEqual([]);
      expect(t.texto()).toContain("Peça 1 de 2");
      expect(t.avisos()).toEqual([ANO_RUIM]);
    }
    t.escreverData("0202-01-11"); // no meio de escrever 2027
    expect(t.avisos()).toEqual([]);
    t.escreverData("2027-01-11");
    await t.tocar("Gravar");
    expect(banco.gravadas).toEqual([{ ...VARA_1, p_numero: "90181", p_vence_em: "2027-01-11" }]);
    expect(t.avisos()).toEqual([]);
  });

  it("escolher a peça do cadastro traz outra data: a frase da que estava escrita some", async () => {
    const t = leitura(DUAS_POR_LER());
    for (const [estragar, frase] of [
      [() => t.escreverData("0026-01-11"), ANO_RUIM],
      [() => t.dataPelaMetade(), DATA_RUIM],
    ]) {
      estragar();
      await t.tocar("Gravar");
      expect(t.avisos()).toEqual([frase]);
      t.escolher("90181", "2027-01-10");
      expect(t.avisos()).toEqual([]);
      t.escreverData("");
    }
  });

  it("a peça do cadastro sem data não tira do campo o que está pela metade nele", async () => {
    const t = leitura(DUAS_POR_LER());
    t.dataPelaMetade();
    t.escolher("90181", "");
    expect(t.texto()).toContain("Escrito, falta gravar");
    await t.tocar("Gravar");
    expect(banco.pedidos).toEqual([]);
    expect(t.avisos()).toEqual([DATA_RUIM]);
  });

  it("enquanto grava, os campos e as peças do cadastro ficam parados: o que mudasse ali se perderia", async () => {
    const lento = devagar();
    const t = leitura(DUAS_POR_LER());
    const parados = () => [
      ...["Nº do laudo", "Vence em"].map((nome) => Boolean(t.campo(nome).props.disabled)),
      botoes(t.html()).filter((b) => b.nome.includes(" · ") && !b.travado).length,
    ];
    const [, , doCadastro] = parados();
    expect(doCadastro).toBeGreaterThan(0);
    expect(parados()).toEqual([false, false, doCadastro]);
    t.escrever("Nº do laudo", "90181");
    const gravando = t.tocar("Gravar");
    expect(parados()).toEqual([true, true, 0]);
    lento.soltar();
    await gravando;
    expect(t.texto()).toContain("Peça 2 de 2");
    expect(parados()).toEqual([false, false, doCadastro]);
  });

  it("só com a data pela metade: o Gravar diz o que falta, e sair pergunta antes", async () => {
    const t = leitura(DUAS_POR_LER());
    expect(botao(t.html(), "Gravar").travado).toBe(true);
    t.dataPelaMetade();
    expect(t.texto()).toContain("Escrito, falta gravar");
    await t.tocar("Gravar");
    expect(banco.gravadas).toEqual([]);
    expect(t.avisos()).toEqual([DATA_RUIM]);
    t.fechar();
    expect(banco.fechou).toBe(0);
    expect(t.texto()).toContain("Sair sem gravar? O que você escreveu em 1 peça vai se perder.");
    await t.tocar("Continuar aqui");
    // a peça do cadastro traz a data inteira: a que estava pela metade some do campo
    t.escrever("Vence em", "2027-01-09");
    t.escrever("Vence em", "");
    t.dataPelaMetade(false);
    expect(t.texto()).not.toContain("Escrito, falta gravar");
    expect(botao(t.html(), "Gravar").travado).toBe(true);
    t.fechar();
    expect(banco.fechou).toBe(1);
  });

  it("quem diz que não dá para ler não é barrado pela data pela metade, só responde a pergunta", async () => {
    const t = leitura(DUAS_POR_LER());
    t.dataPelaMetade();
    await t.tocar("Não dá para ler");
    expect(banco.gravadas).toEqual([]);
    expect(t.texto()).toContain(PERGUNTA);
    t.esperar();
    await t.tocar("Apagar");
    expect(banco.gravadas).toEqual([{ ...VARA_1, p_numero: null, p_vence_em: null }]);
    expect(t.avisos()).toEqual([]);
    // na seguinte ninguém escreveu nada
    expect(t.texto()).toContain("Peça 2 de 2");
    expect(t.texto()).not.toContain("Escrito, falta gravar");
    expect(botao(t.html(), "Gravar").travado).toBe(true);
  });

  it("Não dá para ler na etiqueta já lida pergunta antes de apagar, na própria folha", async () => {
    const t = leitura(JA_LIDAS());
    await t.tocar("Não dá para ler");
    expect(banco.gravadas).toEqual([]);
    expect(t.texto()).toContain(`${PERGUNTA} Apagar Voltar Anterior Próxima`);
    expect(nomes(t.html())).not.toEqual(expect.arrayContaining(["Gravar", "Não dá para ler"]));
    // Apagar é o escuro e Voltar o claro, os dois da altura dos outros botões da folha (48 px)
    const classe = (nome) =>
      t.html().match(new RegExp(`<button class="([^"]*)"[^>]*>${nome}</button>`))[1];
    expect(classe("Apagar")).toMatch(/bg-primary .*\bh-12\b/);
    expect(classe("Voltar")).toMatch(/bg-background .*\bh-12\b/);

    t.esperar();
    await t.tocar("Voltar");
    expect(t.texto()).not.toContain(PERGUNTA);
    expect(nomes(t.html())).toEqual(expect.arrayContaining(["Gravar", "Não dá para ler"]));
    expect(banco.gravadas).toEqual([]);

    t.esperar();
    await t.tocar("Não dá para ler");
    t.esperar();
    await t.tocar("Apagar");
    expect(banco.gravadas).toEqual([{ ...VARA_1, p_numero: null, p_vence_em: null }]);
    expect(t.texto()).not.toContain(PERGUNTA);
    expect(t.texto()).toContain("Não dá para ler Anotado por Téo Técnico");
  });

  it("no tacógrafo a pergunta fala do certificado", async () => {
    const t = leitura([item("tacografo", "Tacógrafo", [unidade(1, LIDA)])]);
    await t.tocar("Não dá para ler");
    expect(t.texto()).toContain("Apagar o número e a data deste certificado?");
  });

  it("na etiqueta que ninguém leu, e na que já era ilegível, não há o que apagar: continua com um toque", async () => {
    const ilegivel = { ...LIDA, numero: null, vence_em: null };
    const t = leitura([item("t1", "Vara de manobra", [unidade(1, ilegivel), unidade(2)])]);
    const semLer = { p_numero: null, p_vence_em: null };
    await t.tocar("Não dá para ler"); // abre na que falta, a segunda
    expect(banco.gravadas).toEqual([{ ...VARA_1, p_n: 2, ...semLer }]);
    t.esperar();
    await t.tocar("Anterior");
    await t.tocar("Não dá para ler");
    expect(banco.gravadas).toEqual([
      { ...VARA_1, p_n: 2, ...semLer },
      { ...VARA_1, ...semLer },
    ]);
    expect(t.texto()).not.toContain("Apagar");
  });

  it("só a data gravada também é o que apagar", async () => {
    const t = leitura([item("t1", "Vara de manobra", [unidade(1, { ...LIDA, numero: null })])]);
    await t.tocar("Não dá para ler");
    expect(banco.gravadas).toEqual([]);
    expect(t.texto()).toContain(PERGUNTA);
  });

  it("trocar de peça desfaz a pergunta, e ela não volta com a peça", async () => {
    const t = leitura(JA_LIDAS());
    await t.tocar("Não dá para ler");
    await t.tocar("Próxima");
    expect(t.texto()).toContain("Peça 2 de 2");
    expect(t.texto()).not.toContain(PERGUNTA);
    await t.tocar("Anterior");
    expect(t.texto()).toContain("Peça 1 de 2");
    expect(t.texto()).not.toContain(PERGUNTA);
    expect(nomes(t.html())).toEqual(expect.arrayContaining(["Gravar", "Não dá para ler"]));
    expect(banco.gravadas).toEqual([]);
  });

  it("quem toca duas vezes seguidas não responde à pergunta sem ver", async () => {
    const t = leitura(JA_LIDAS());
    await t.tocar("Não dá para ler");
    await t.tocar("Voltar"); // o segundo toque cai onde estava o Não dá para ler
    expect(t.texto()).toContain(PERGUNTA);
    await t.tocar("Apagar");
    expect(banco.gravadas).toEqual([]);
    expect(t.texto()).toContain(PERGUNTA);
    // nem a faz de novo: o segundo toque em Voltar cai onde o Não dá para ler volta a aparecer
    t.esperar();
    await t.tocar("Voltar");
    await t.tocar("Não dá para ler");
    expect(t.texto()).not.toContain(PERGUNTA);
    expect(banco.gravadas).toEqual([]);
  });

  it("apagar que não gravou deixa a pergunta e diz por quê", async () => {
    const t = leitura(JA_LIDAS());
    banco.anotar = () => CAIU;
    await t.tocar("Não dá para ler");
    t.esperar();
    await t.tocar("Apagar");
    expect(t.avisos()).toEqual([SEM_INTERNET]);
    expect(t.texto()).toContain(`${PERGUNTA} Apagar Voltar`);
  });

  it("a vencida que acabou de ser gravada aparece na conta do alto, mesmo com a tela já na próxima", async () => {
    const t = leitura(DUAS_POR_LER());
    t.escrever("Nº do laudo", "90180");
    t.escrever("Vence em", "2026-11-19");
    await t.tocar("Gravar");
    expect(t.texto()).toContain("Peça 2 de 2 Etiquetas lidas: 1 de 2 1 vencida Vara de manobra");
  });

  it("escrever um número do cadastro com outra data avisa na hora, antes de gravar", () => {
    const t = leitura(DUAS_POR_LER());
    const aviso = "No cadastro esta peça vence em 10/01/2027.";
    t.escrever("Nº do laudo", "90181");
    expect(t.texto()).not.toContain(aviso); // ainda sem data: nada a comparar
    t.escrever("Vence em", "2026-11-19");
    expect(t.texto()).toContain(aviso);
    t.escrever("Vence em", "2027-01-10");
    expect(t.texto()).not.toContain(aviso);
  });

  it("fechar com algo escrito e não gravado pergunta antes; sem nada escrito, fecha direto", async () => {
    const t = leitura(DUAS_POR_LER());
    t.fechar();
    expect(banco.fechou).toBe(1);

    t.escrever("Nº do laudo", "90181");
    expect(t.texto()).toContain("Escrito, falta gravar");
    await t.tocar("Próxima"); // Próxima não grava
    expect(banco.gravadas).toEqual([]);
    expect(t.texto()).not.toContain("Escrito, falta gravar"); // a marca é da peça em que se escreveu
    t.escrever("Vence em", "2027-01-09");
    t.fechar();
    // não fechou: a pergunta entra no lugar dos botões, com os dois botões do tamanho dos outros
    expect(banco.fechou).toBe(1);
    expect(t.texto()).toContain(
      "Sair sem gravar? O que você escreveu em 2 peças vai se perder. Continuar aqui Sair sem gravar"
    );
    expect(nomes(t.html()).slice(-2)).toEqual(["Continuar aqui", "Sair sem gravar"]);
    for (const outro of ["Gravar", "Não dá para ler", "Anterior", "Próxima"])
      expect(nomes(t.html())).not.toContain(outro);
    expect(t.html()).toMatch(/<button[^>]*\bh-12\b[^>]*>Continuar aqui<\/button>/);
    expect(t.html()).toMatch(/<button[^>]*\bh-12\b[^>]*>Sair sem gravar<\/button>/);
    t.fechar(); // o voltar do celular outra vez não responde por ela
    expect(banco.fechou).toBe(1);
    await t.tocar("Continuar aqui");
    expect(t.texto()).not.toContain("Sair sem gravar");
    expect(t.html()).toContain('value="2027-01-09"'); // continua aberta, com o que se escreveu
    await t.tocar("Anterior");
    expect(t.texto()).toContain("Escrito, falta gravar");

    t.fechar();
    await t.tocar("Sair sem gravar");
    expect(banco.fechou).toBe(2);
  });

  it("o que já foi gravado, e o que foi escrito e apagado, não seguram a saída", async () => {
    const t = leitura(DUAS_POR_LER());
    t.escrever("Nº do laudo", "90181");
    await t.tocar("Gravar");
    t.escrever("Nº do laudo", "9"); // na segunda
    expect(t.texto()).toContain("Escrito, falta gravar");
    t.escrever("Nº do laudo", "");
    expect(t.texto()).not.toContain("Escrito, falta gravar");
    t.fechar();
    expect(banco.fechou).toBe(1);
  });

  it("uma peça só por gravar: a pergunta diz uma; e quem volta a escrever continua na leitura", () => {
    const t = leitura(JA_LIDAS());
    t.escrever("Vence em", "2027-01-09"); // corrigiu a data e não gravou
    t.fechar();
    expect(t.texto()).toContain("Sair sem gravar? O que você escreveu em 1 peça vai se perder.");
    t.escrever("Vence em", "2027-01-10");
    expect(t.texto()).not.toContain("Sair sem gravar");
    expect(nomes(t.html())).toContain("Gravar");
    expect(banco.fechou).toBe(0);
  });

  it("quem só vê fecha direto: não tem o que gravar", () => {
    const t = leitura(JA_LIDAS(), { posso_editar: false });
    t.fechar();
    expect(banco.fechou).toBe(1);
  });

  it("com algo escrito e ainda não gravado, Não dá para ler pergunta antes de apagar", async () => {
    const t = leitura(DUAS_POR_LER());
    t.escrever("Nº do laudo", "90181");
    await t.tocar("Não dá para ler");
    expect(banco.gravadas).toEqual([]);
    expect(t.texto()).toContain(`${PERGUNTA} Apagar Voltar`);
    t.esperar();
    await t.tocar("Voltar");
    expect(t.html()).toContain('value="90181"'); // o que se escreveu continua lá
    t.esperar();
    await t.tocar("Não dá para ler");
    t.esperar();
    await t.tocar("Apagar");
    expect(banco.gravadas).toEqual([{ ...VARA_1, p_numero: null, p_vence_em: null }]);
    expect(t.texto()).toContain("Peça 2 de 2");
  });

  it("o número gravado por engano na peça sem foto da etiqueta tem como apagar, com pergunta antes", async () => {
    const DA_PECA = "Apagar o número e a data desta peça?"; // não há etiqueta na tela para a pergunta apontar
    const arquivos = [
      foto("t1", 1),
      foto("laudo:t1", 1, { ref: null, motivo: "Não tem etiqueta" }),
    ];
    const semFoto = (resto) => [
      item("t1", "Vara de manobra", [unidade(1, { tem_etiqueta: false, ...resto })], { arquivos }),
    ];
    const t = leitura(semFoto(LIDA));
    expect(nomes(t.html())).not.toContain("Não dá para ler");
    expect(t.texto()).toContain("Anotado por Téo Técnico");
    await t.tocar("Apagar");
    expect(banco.gravadas).toEqual([]);
    expect(t.texto()).toContain(`${DA_PECA} Apagar Voltar`);
    t.esperar();
    await t.tocar("Apagar");
    expect(banco.gravadas).toEqual([{ ...VARA_1, p_numero: null, p_vence_em: null }]);
    expect(t.texto()).not.toContain(DA_PECA);
    // apagada, a peça sem etiqueta fica como se ninguém tivesse escrito: não diz "Não dá para ler", que é da etiqueta
    expect(t.texto()).not.toContain("Não dá para ler");
    expect(t.texto()).not.toContain("Anotado por");
    expect(nomes(t.html())).not.toContain("Apagar");
    // só a data gravada também é o que apagar
    expect(nomes(leitura(semFoto({ ...LIDA, numero: null })).html())).toContain("Apagar");
  });

  it("enquanto grava, o botão diz Gravando... e espera", async () => {
    const t = leitura(DUAS_POR_LER());
    const lento = devagar();
    t.escrever("Nº do laudo", "90181");
    const gravando = t.tocar("Gravar");
    expect(botoes(t.html()).filter((b) => b.nome.startsWith("Grav"))).toEqual([
      { nome: "Gravando...", travado: true, ligado: false },
    ]);
    lento.soltar();
    await gravando;
    expect(botoes(t.html()).filter((b) => b.nome.startsWith("Grav"))).toEqual([
      { nome: "Gravar", travado: true, ligado: false }, // a próxima, ainda sem nada escrito
    ]);
    expect(t.texto()).toContain("Peça 2 de 2 Etiquetas lidas: 1 de 2");
    expect(banco.sinal.aborted).toBe(false); // respondeu a tempo: ninguém desistiu do pedido
  });

  it.each([
    ["termina", gravou],
    ["grava, e a resposta se perde", semResposta],
  ])(
    "quem fecha no meio de uma gravação vê a lista certa: ela é lida de novo quando a gravação %s",
    async (_como, responder) => {
      const t = leitura(DUAS_POR_LER());
      const lento = devagar(responder);
      const gravando = t.tocar("Não dá para ler");
      t.fechar(); // nada escrito: fecha sem perguntar
      expect(banco.fechou).toBe(1);
      expect(banco.releu).toBe(0);
      lento.soltar();
      await gravando;
      expect(banco.gravadas).toHaveLength(1);
      expect(banco.releu).toBe(1);
    }
  );

  it("com a folha aberta, gravar não lê a lista de trás: quem lê é o fechar", async () => {
    const t = leitura(DUAS_POR_LER());
    t.escrever("Nº do laudo", "90181");
    await t.tocar("Gravar");
    expect(banco.gravadas).toHaveLength(1);
    expect(banco.releu).toBe(0);
  });

  it("a pergunta de sair, feita no meio de uma gravação lenta, não volta sozinha na peça seguinte", async () => {
    const t = leitura(DUAS_POR_LER());
    const lento = devagar();
    t.escrever("Nº do laudo", "90181");
    const gravando = t.tocar("Gravar");
    t.fechar();
    expect(t.texto()).toContain("Sair sem gravar?");
    lento.soltar();
    await gravando;
    expect(t.texto()).toContain("Peça 2 de 2");
    t.dataPelaMetade(); // começa a peça seguinte pela data: nada disso é pedido de sair
    expect(t.texto()).not.toContain("Sair sem gravar?");
    expect(banco.fechou).toBe(0);
  });

  it("nem quando se apaga o que estava escrito, e se volta a escrever", () => {
    const t = leitura(DUAS_POR_LER());
    t.dataPelaMetade();
    t.fechar();
    expect(t.texto()).toContain("Sair sem gravar?");
    t.dataPelaMetade(false);
    expect(t.texto()).not.toContain("Sair sem gravar?");
    t.dataPelaMetade();
    expect(t.texto()).not.toContain("Sair sem gravar?");
  });

  it("internet lenta sem cair: depois de 20 segundos para de esperar e diz o que fazer", async () => {
    vi.useFakeTimers();
    try {
      const t = leitura(DUAS_POR_LER());
      banco.anotar = () => new Promise(nada); // o servidor nunca responde
      t.escrever("Nº do laudo", "90181");
      const gravando = t.tocar("Gravar");
      await vi.advanceTimersByTimeAsync(19_000);
      expect(t.avisos()).toEqual([]);
      expect(botao(t.html(), "Gravando...").travado).toBe(true);
      expect(banco.sinal.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1_000);
      await gravando;
      expect(t.avisos()).toEqual([
        "A internet está lenta. Não deu para saber se gravou. Grave de novo.",
      ]);
      // o pedido que ficou no caminho é cortado: não chega depois do que a pessoa gravar de novo, valendo por cima
      expect(banco.sinal.aborted).toBe(true);
      // não segue para a próxima, o que se escreveu continua no campo, e dá para gravar de novo
      expect(t.texto()).toContain("Peça 1 de 2 Etiquetas lidas: 0 de 2");
      expect(t.html()).toContain('value="90181"');
      expect(botao(t.html(), "Gravar").travado).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("no campo do número, a tecla de concluir fecha o teclado do celular, que cobre os botões", () => {
    const t = leitura(DUAS_POR_LER());
    const campo = t.campo("Nº do laudo");
    expect(campo.props.enterKeyHint).toBe("done");
    const blur = vi.fn();
    campo.props.onKeyDown({ key: "a", currentTarget: { blur } });
    expect(blur).not.toHaveBeenCalled();
    campo.props.onKeyDown({ key: "Enter", currentTarget: { blur } });
    expect(blur).toHaveBeenCalledOnce();
  });

  it("a foto aberta acompanha a peça e diz qual é, sem oferecer a janela do navegador, que ficaria na anterior", async () => {
    const t = leitura(DUAS_POR_LER());
    t.abrirFoto("etiqueta");
    const { anexo } = t.visor();
    expect(t.visor()).toMatchObject({ open: true, semJanelaPropria: true });
    expect(anexo.nome).toBe("Vara de manobra 1 de 2");
    await t.tocar("Não dá para ler");
    expect(t.visor().open).toBe(true);
    expect(t.visor().anexo.nome).toBe("Vara de manobra 2 de 2");
    expect(t.visor().anexo.url).not.toBe(anexo.url);
  });

  it("enquanto grava, a foto não abre: quando a resposta chegasse, ela viraria sozinha a da peça seguinte", async () => {
    const t = leitura(DUAS_POR_LER());
    const lento = devagar();
    const paradas = () =>
      botoes(t.html())
        .filter((b) => b.nome.startsWith("Abrir maior"))
        .map((b) => b.travado);
    expect(paradas()).toEqual([false, false]);
    const gravando = t.tocar("Não dá para ler");
    expect(paradas()).toEqual([true, true]);
    lento.soltar();
    await gravando;
    expect(paradas()).toEqual([false, false]);
  });

  it("quem grava pelo teclado não perde o lugar: gravou, vai para o número; não gravou, volta para o botão", async () => {
    const t = leitura(DUAS_POR_LER());
    t.escrever("Nº do laudo", "90181");
    banco.anotar = () => CAIU;
    expect(await t.teclar("Gravar")).toBe("no botão");
    banco.anotar = gravou;
    t.esperar();
    expect(await t.teclar("Gravar")).toBe("no número");
    expect(t.texto()).toContain("Peça 2 de 2");
    t.esperar();
    expect(await t.teclar("Não dá para ler", 1)).toBe(null); // tocou na tela: o teclado do celular abriria sozinho
    expect(banco.gravadas).toHaveLength(2);
  });

  it("a ferramenta que a equipe refez no celular entra na tela, por ler, e não se diz que acabou", async () => {
    const t = leitura([
      item("t1", "Vara de manobra", [unidade(1)]),
      item("t2", "Detector", [unidade(1, LIDA)]),
    ]);
    const deNovo = item("t2", "Detector", [unidade(1), unidade(2)], { laudo_id: "l-t2-de-novo" });
    banco.deAgora = { ...banco.vistoria, itens: [banco.vistoria.itens[0], deNovo] };
    t.escrever("Nº do laudo", "90181");
    t.escrever("Vence em", "2028-01-11");
    await t.tocar("Gravar");
    expect(t.texto()).toContain("Peça 2 de 3 Etiquetas lidas: 1 de 3 Detector 1 de 2");
    expect(t.texto()).not.toContain("Todas as etiquetas foram lidas.");
    t.escrever("Nº do laudo", "70001");
    t.esperar();
    await t.tocar("Gravar");
    expect(banco.gravadas[1]).toMatchObject({ p_laudo_id: "l-t2-de-novo", p_n: 1 });
  });

  it("refeita com mais peças, a que está na tela muda de lugar na conta, e a tela continua nela", async () => {
    const t = leitura([
      item("t1", "Detector", [unidade(1, LIDA)]),
      item("t2", "Vara de manobra", [unidade(1), unidade(2)]),
    ]);
    const deNovo = item("t1", "Detector", [unidade(1, LIDA), unidade(2, LIDA)], { laudo_id: "x" });
    const varas = item("t2", "Vara de manobra", [unidade(1, DA_ADA), unidade(2)]);
    banco.deAgora = { ...banco.vistoria, itens: [deNovo, varas] };
    t.escrever("Nº do laudo", "90999");
    await t.tocar("Gravar");
    expect(t.avisos()).toEqual([ADA_LEU]);
    expect(t.texto()).toContain("Peça 3 de 4 Etiquetas lidas: 3 de 4");
    expect(t.texto()).toContain("Vara de manobra 1 de 2");
    expect(t.html()).toContain('value="90999"');
    t.esperar();
    await t.tocar("Gravar");
    expect(banco.gravadas).toEqual([
      { p_laudo_id: "l-t2", p_n: 1, p_numero: "90999", p_vence_em: null },
    ]);
    expect(t.texto()).toContain("Peça 4 de 4");
  });

  it("refeita com menos peças, a próxima ainda é a seguinte à que se gravou: nenhuma é pulada", async () => {
    const t = leitura([
      item("t1", "Detector", [unidade(1, LIDA), unidade(2, LIDA)]),
      item("t2", "Vara de manobra", [unidade(1), unidade(2), unidade(3)]),
    ]);
    const deNovo = item("t1", "Detector", [unidade(1, LIDA)], { laudo_id: "x" });
    banco.deAgora = { ...banco.vistoria, itens: [deNovo, banco.vistoria.itens[1]] };
    t.escrever("Nº do laudo", "90181");
    await t.tocar("Gravar");
    expect(t.texto()).toContain("Peça 3 de 4");
    expect(t.texto()).toContain("Vara de manobra 2 de 3");
  });

  it("gravada a última, a tela fica nela, mesmo que uma de antes tenha ganhado peças no celular", async () => {
    const t = leitura([
      item("t1", "Detector", [unidade(1, LIDA)]),
      item("t2", "Vara de manobra", [unidade(1)]),
    ]);
    const deNovo = item("t1", "Detector", [unidade(1, LIDA), unidade(2, LIDA)], { laudo_id: "x" });
    banco.deAgora = { ...banco.vistoria, itens: [deNovo, banco.vistoria.itens[1]] };
    t.escrever("Nº do laudo", "90181");
    await t.tocar("Gravar");
    expect(t.texto()).toContain("Todas as etiquetas foram lidas.");
    expect(t.texto()).toContain("Peça 3 de 3");
    expect(t.html()).toContain('value="90181"');
  });

  it("a equipe refez a ferramenta com a leitura aberta, e o banco recusa: a frase aparece uma vez, nesta peça", async () => {
    const t = leitura(DUAS_POR_LER());
    banco.anotar = () => ({ data: null, error: { code: "P0001", message: REFEITA } });
    t.escrever("Nº do laudo", "90181");
    await t.tocar("Gravar");
    expect(banco.pedidos).toHaveLength(1);
    expect(t.avisos()).toEqual([REFEITA]);
    // não finge que gravou, não segue para a próxima, e o que se escreveu continua no campo
    expect(t.texto()).toContain("Peça 1 de 2 Etiquetas lidas: 0 de 2");
    expect(t.html()).toContain('value="90181"');
    await t.tocar("Próxima");
    expect(t.texto()).toContain("Peça 2 de 2");
    expect(t.avisos()).toEqual([]);
  });
});

it("nenhuma palavra que a pessoa não entende", () => {
  const PROIBIDAS =
    /—|–|\bmuck\b|estorno|inapt|descartad|a definir|backend|status|upload|\brpc\b|null|undefined/i;
  const tudo = [aba(), conferir([item("t1", "Vara de manobra", [unidade(1, LIDA)])])];
  expect(texto(tudo.join(" "))).not.toMatch(PROIBIDAS);
});

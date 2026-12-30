// Ler as etiquetas andando ao acaso, com outra pessoa lendo a mesma vistoria, a equipe refazendo uma ferramenta no
// celular, a internet que cai, demora ou perde a resposta, a folha fechada no meio e o toque dobrado. A cada passo se
// confere o que está na tela e o que entrou no banco. O de mentira decide como cam_laudo_anotar (0208), que
// t0208-laudos-ajustes confere no banco de verdade.
import { env } from "node:process";
import React from "react";
import { afterAll, expect, it, vi } from "vitest";
import { sorteio } from "@/campo/nucleo/testes/passeio";

const { palco, mundo } = vi.hoisted(() => ({
  palco: { guardado: null, vez: 0, agora: 0, efeitos: [] },
  mundo: {},
}));

vi.stubGlobal("window", { self: 1, top: 1 });
afterAll(() => vi.unstubAllGlobals());
// Sem DOM: a tela é chamada como função, com o estado de cada folha aberta em `palco.guardado`.
vi.mock("react", async (original) => {
  const real = await original();
  const useState = (inicial) => {
    const { guardado } = palco;
    const meu = palco.vez++;
    if (!(meu in guardado)) guardado[meu] = inicial;
    const trocar = (novo) => {
      guardado[meu] = typeof novo === "function" ? novo(guardado[meu]) : novo;
    };
    return [guardado[meu], trocar];
  };
  const ganchos = {
    useState,
    useRef: (inicial) => useState({ current: inicial })[0],
    useEffect: (efeito, deps) => {
      const antes = useState(null);
      if (antes[0]?.every((d, i) => Object.is(d, deps[i]))) return;
      antes[1](deps);
      palco.efeitos.push(efeito);
    },
  };
  return { ...real, ...ganchos, default: { ...real.default, ...ganchos } };
});
vi.mock("@/lib/caminhoes/voltar", async (original) => {
  const real = await original();
  return { ...real, criarCalma: () => real.criarCalma(() => palco.agora) };
});
vi.mock("@/api/sigoClient", () => ({ sigo: {}, supabase: {}, resolveStorageUrl: () => null }));
vi.mock("@/lib/caminhoes/dados", () => ({
  verLaudo: () => null,
  anotarLaudo: (...pedido) => mundo.pedir(...pedido),
}));
vi.mock("./comum", async (original) => ({
  ...(await original()),
  useDados: () => ({ dados: mundo.folha.abriuCom, erro: null }), // como estava no banco ao abrir
}));
const { default: LaudoConferir } = await import("./LaudoConferir");

const SEM_INTERNET = "Sem internet. Confira e tente de novo.";
const LENTA = "A internet está lenta. Não deu para saber se gravou. Grave de novo.";
const DATA_RUIM =
  "Confira o vencimento. Falta um pedaço da data, ou esse dia não existe no calendário.";
const ANO_RUIM = "Confira o ano do vencimento. Ele tem quatro números, como 2027.";
const REFEITA =
  "A equipe fez esta ferramenta de novo no celular. Feche e abra a vistoria para ver as fotos novas.";
const EU = "Rita";
const VAZIO = { numero: null, vence_em: null };
const CADASTRO = [
  { id: "1", nome: "Vara", numero: "2", vence_em: "2027-01-01", lugar: "c1", onde: "Caminhão 1" },
  { id: "2", nome: "Vara", numero: "3", vence_em: null, lugar: "c1", onde: "Caminhão 1" },
];
/** 11/01/26 chega do navegador como 0026-01-11: o banco só guarda de 2000 a 2100. */
const foraDoLimite = (data) => Boolean(data) && (data < "2000-01-01" || data > "2100-12-31");
const oMesmo = (a, b) => a.numero === b.numero && a.vence_em === b.vence_em;
const nosCampos = (l) => ({ numero: l?.numero ?? "", vence_em: l?.vence_em ?? "" });

const pedacos = (no) => {
  if (Array.isArray(no)) return no.flatMap(pedacos);
  return React.isValidElement(no) ? [no, ...Object.values(no.props).flatMap(pedacos)] : [];
};
const dito = (no) => {
  if (Array.isArray(no)) return no.map(dito).join("");
  if (React.isValidElement(no)) return dito(no.props.children);
  return typeof no === "string" || typeof no === "number" ? String(no) : "";
};
/** O rodapé como a pessoa vê: cada botão com o lugar dele, contando as fileiras de baixo para cima. */
function noPe(rodape) {
  const celulas = (no) => {
    if (Array.isArray(no)) return no.flatMap(celulas);
    if (!React.isValidElement(no)) return [];
    return no.type === React.Fragment ? celulas(no.props.children) : [no];
  };
  const grade = celulas(rodape).find((p) => p.type === "div");
  let casa = 0;
  const botoes = celulas(grade.props.children).map((p) => {
    const largo = /col-span-2/.test(p.props.className ?? "");
    const casas = largo ? [casa, casa + 1] : [casa];
    casa += casas.length;
    return { nome: dito(p), tocar: p.props.onClick, travado: Boolean(p.props.disabled), casas };
  });
  return botoes
    .filter((b) => b.tocar)
    .map((b) => ({ ...b, casas: b.casas.map((c) => casa - 1 - c) })); // 0 e 1: a fileira de baixo
}

/** Um passeio de `passos` passos. Devolve as regras quebradas e quantas vezes cada coisa aconteceu. */
async function passear(semente, passos) {
  const sorte = sorteio(semente);
  const um = (lista) => lista[Math.floor(sorte() * lista.length)];
  const erros = [];
  const conta = {};
  const contar = (oQue) => {
    conta[oQue] = (conta[oQue] ?? 0) + 1;
  };
  let passo = 0;
  const quebrou = (regra) => erros.push(`${semente}, passo ${passo}: ${regra}`);

  // ─── o banco: as ferramentas da vistoria e, de cada peça delas, as leituras na ordem em que entraram
  let daVez = 0;
  const ferramenta = (nome, versao, quantas) => ({
    nome,
    versao,
    laudo_id: `${nome}-${versao}`,
    etiqueta: um(["chegou", "chegou", "chegou", "vem", "não tem"]), // a foto dela
    pecas: Array.from({ length: quantas }, () => []),
  });
  const ferramentas = [ferramenta("Vara", 1, 2), ferramenta("Luva", 1, 1)];
  const lidas = () =>
    Object.fromEntries(
      ferramentas.flatMap((f) => f.pecas.map((dela, i) => [`${f.laudo_id}/${i + 1}`, dela]))
    );
  const lerComo = (por, id, leitura) =>
    lidas()[id].push({ id: `${por}-${++daVez}`, por, ...leitura });
  const vistoria = () => ({
    nome: "Caminhão 1",
    lugar: "c1",
    posso_editar: true,
    itens: ferramentas.map(({ nome, laudo_id, etiqueta, pecas }) => ({
      laudo_id,
      chave: nome,
      nome,
      nome_lista: nome,
      quantas: pecas.length,
      arquivos: pecas.map((_, i) => ({
        ponto: `laudo:${nome}`,
        n: i + 1,
        ref: etiqueta === "chegou" ? `${i}.jpg` : null,
        motivo: etiqueta === "não tem" ? "Não tem etiqueta" : null,
      })),
      unidades: pecas.map((dela, i) => ({
        n: i + 1,
        resposta: "boa",
        tem_etiqueta: etiqueta !== "não tem",
        lida: dela.length > 0,
        ...VAZIO,
        ...(dela.length > 0 && { ...dela.at(-1), lida_por: dela.at(-1).por }),
        leitura: dela.at(-1)?.id ?? null,
      })),
    })),
  });
  /** As peças de uma vistoria, na ordem da tela. `porLer`: a foto já chegou, e ninguém leu. */
  const pecasDe = ({ itens }) =>
    itens.flatMap(({ laudo_id, arquivos, unidades }) =>
      unidades.map((x) => ({
        ...x,
        id: `${laudo_id}/${x.n}`,
        porLer: !x.lida && Boolean(arquivos[x.n - 1].ref),
      }))
    );
  const noBanco = ({ id, novo, leitura, conhecidas, vistas }) => {
    const dela = lidas()[id];
    if (!dela) return null; // a equipe refez a ferramenta: recusa
    const ultima = dela.at(-1);
    const gravou = !ultima || conhecidas.includes(ultima.id) || oMesmo(ultima, novo);
    if (gravou) {
      if (ultima && ultima.por !== EU && !oMesmo(ultima, novo) && !vistas.has(ultima.id))
        quebrou("trocou a leitura de outra pessoa sem ela ter visto");
      if (foraDoLimite(novo.vence_em)) quebrou("mandou ao banco a data com o ano errado");
      dela.push({ id: leitura, por: EU, ...novo });
    }
    return { ...vistoria(), gravou };
  };

  // ─── a folha aberta, com o campo da data do navegador: pela metade, entrega vazio, e só marca que há algo nele
  const vistas = new Set(); // as leituras que apareceram para a pessoa
  const caminho = []; // o que saiu da tela e ainda não teve resposta
  const atrasados = []; // o que a tela cansou de esperar e ainda pode chegar ao banco
  let folha;
  let pediu = null; // a pergunta que a pessoa provocou
  const abrir = () => {
    const abriuCom = vistoria();
    folha = {
      guardado: [],
      abriuCom,
      sabe: pecasDe(abriuCom),
      meu: {},
      data: {},
      releu: 0,
      foco: null,
    };
    folha.fechar = () => (folha.fechou = true);
    pediu = null;
    repetir(um([2, 3])); // o segundo toque em "Ler as etiquetas" cai onde os botões de gravar aparecem
  };
  const desenhar = () => {
    mundo.folha = folha;
    Object.assign(palco, { guardado: folha.guardado, vez: 0, efeitos: [] });
    const minha = folha;
    const reler = () => (minha.releu += 1);
    const no = LaudoConferir({
      id: "v1",
      pecas: CADASTRO,
      hoje: "2026-12-28",
      aoFechar: folha.fechar,
      reler,
    });
    const todos = pedacos(no);
    const campo = (nome) => todos.find((p) => p.props.nome === nome).props.children;
    const data = campo("Vence em");
    const { value, min, max } = data.props;
    // outro campo nasce sem nada pela metade; e o mesmo, quando a tela põe nele uma data
    if (data.key !== folha.data.key) folha.data = { key: data.key, valor: value, metade: false };
    else if (value !== folha.data.valor) Object.assign(folha.data, { valor: value, metade: false });
    // o campo diz como está na hora em que perguntam, e não como estava ao desenhar
    data.ref.current = {
      get validity() {
        const { valor, metade } = minha.data;
        return { badInput: metade, valid: !metade && (!valor || (valor >= min && valor <= max)) };
      },
    };
    campo("Nº do laudo").ref.current = { focus: () => (minha.foco = "no número") };
    palco.efeitos.forEach((efeito) => efeito());
    return { no, campo, todos };
  };
  const dataRuim = () =>
    folha.data.metade ? DATA_RUIM : foraDoLimite(folha.data.valor) ? ANO_RUIM : "";
  const olhar = () => {
    const { no, campo, todos } = desenhar();
    const { rodape, voltar } = no.props;
    const alto = dito(no.props.children);
    const [, peca, de] = /Peça (\d) de (\d)/.exec(alto).map(Number);
    const tela = {
      voltar,
      campo,
      peca: peca - 1,
      de,
      id: folha.sabe[peca - 1]?.id,
      conta: /Etiquetas lidas: \d de \d/.exec(alto)?.[0] ?? "",
      acabou: alto.includes("Todas as etiquetas foram lidas."),
      fotoParada: todos.find((p) => p.props.abrirFoto).props.disabled,
      cadastro: todos.find((p) => p.props.pecas && p.props.escrever)?.props,
      apertar: todos.find((p) => p.props.onClickCapture)?.props.onClickCapture,
      escrito: {
        numero: campo("Nº do laudo").props.value,
        vence_em: campo("Vence em").props.value,
      },
      travada: campo("Nº do laudo").props.disabled,
      falta: alto.includes("Escrito, falta gravar"),
      botoes: noPe(rodape),
      frase: pedacos(rodape)
        .filter((p) => p.props.tom === "erro")
        .map((p) => dito(p))
        .join(" | "),
      pergunta: /Sair sem gravar\?/.test(dito(rodape))
        ? "sair"
        : /Apagar o número/.test(dito(rodape)) && "apagar",
      quantas: Number(/em (\d) peça/.exec(dito(rodape))?.[1] ?? 0),
    };
    return { ...tela, botao: (nome) => tela.botoes.find((b) => b.nome === nome && !b.travado) };
  };
  /** O que se escreveu nesta e ainda não está gravado. */
  const porGravar = (id) => {
    const sabe = folha.sabe.find((x) => x.id === id);
    return Boolean(sabe && folha.meu[id]) && !oMesmo(folha.meu[id], nosCampos(sabe));
  };
  const conferir = () => {
    if (folha.fechou) return null;
    const t = olhar();
    const sabe = folha.sabe[t.peca];
    const deve = folha.meu[t.id] ?? nosCampos(sabe);
    if (t.de !== folha.sabe.length) quebrou(`diz que são ${t.de} e são ${folha.sabe.length}`);
    if (!oMesmo(t.escrito, deve)) quebrou(`nos campos está ${JSON.stringify(t.escrito)}`);
    if (t.falta !== Boolean(porGravar(t.id) || folha.data.metade)) quebrou("marca de falta gravar");
    const etiquetas = folha.sabe.filter((x) => x.tem_etiqueta);
    const lidasDelas = etiquetas.filter((x) => x.lida).length;
    const conta = etiquetas.length ? `Etiquetas lidas: ${lidasDelas} de ${etiquetas.length}` : "";
    if (t.conta !== conta) quebrou(`diz "${t.conta}", e são ${conta}`);
    if (t.acabou !== (Boolean(conta) && lidasDelas === etiquetas.length))
      quebrou("disse que acabou, e não acabou, ou não disse");
    if (t.fotoParada !== t.travada) quebrou("a foto abre no meio da gravação, ou não abre mais");
    if (!folha.meu[t.id]) vistas.add(sabe.leitura);
    if (t.pergunta && t.pergunta !== pediu) quebrou(`"${t.pergunta}" apareceu sem ninguém pedir`);
    if (t.frase.includes("Enquanto") && !t.frase.includes(`${sabe.lida_por} `))
      quebrou("o aviso não é da leitura que está lá");
    if (t.frase.includes(`${EU} `)) quebrou("a tela acusou a própria pessoa");
    if (t.travada && t.frase) quebrou(`está gravando, e ainda diz "${t.frase}"`);
    return t;
  };

  // ─── o que a pessoa faz
  const digitar = (numero, data) => {
    const { id, escrito, frase, pergunta } = olhar();
    const escrever = (nome, mudou, noCampo = () => {}) => {
      const { props } = olhar().campo(nome);
      folha.meu[id] = { ...escrito, ...folha.meu[id], ...mudou };
      pediu = null;
      noCampo(); // o navegador muda o campo antes de avisar a tela
      const [value] = Object.values(mudou);
      props.onChange({ target: { value } });
    };
    // o navegador só avisa do que mudou
    if (numero !== undefined && numero !== escrito.numero) escrever("Nº do laudo", { numero });
    if (data === undefined) return;
    const metade = data === "metade";
    const vence_em = metade ? "" : data;
    const mudou = folha.data.valor !== vence_em;
    const outra = mudou || metade !== folha.data.metade;
    const noCampo = () => Object.assign(folha.data, { valor: vence_em, metade });
    if (mudou) escrever("Vence em", { vence_em }, noCampo);
    else noCampo();
    if (outra) pediu = null;
    olhar().campo("Vence em").props[um(["onKeyUp", "onBlur"])]();
    const deve = [DATA_RUIM, ANO_RUIM].includes(frase) && outra ? "" : frase;
    if (pergunta !== "sair" && olhar().frase !== deve)
      quebrou(`escrever a data mexeu em "${frase}"`);
  };
  /** Uma das peças do cadastro preenche os dois campos. A sem data não tira do campo o que está pela metade nele. */
  const escolher = () => {
    const { id, cadastro } = olhar();
    if (!cadastro) return;
    const { numero, vence_em } = um(cadastro.pecas);
    folha.meu[id] = nosCampos({ numero, vence_em });
    pediu = null;
    cadastro.escrever(folha.meu[id]);
    if ([DATA_RUIM, ANO_RUIM].includes(olhar().frase)) quebrou("a frase da data de antes ficou");
    contar("escolheu");
  };
  const soPassar = () => {
    const antes = olhar();
    antes.campo("Vence em").props[um(["onKeyUp", "onBlur"])]();
    const { pergunta, frase } = olhar();
    if (pergunta !== antes.pergunta || frase !== antes.frase)
      quebrou("passar pela data sem mudar nada mexeu na pergunta ou na frase");
  };
  /** A resposta do que saiu da tela: chegou, caiu na ida, caiu na volta, ou a tela cansou de esperar. */
  const responder = async (
    pedido,
    como = um(["chegou", "chegou", "chegou", "ida", "volta", "cansou"])
  ) => {
    caminho.splice(caminho.indexOf(pedido), 1);
    const { dona, id } = pedido;
    const noFim = ["chegou", "volta"].includes(como) && noBanco(pedido);
    if (como === "cansou") atrasados.push(pedido);
    const relidas = dona.releu;
    const recusou = como === "chegou" && !noFim;
    const queda = { ida: SEM_INTERNET, volta: SEM_INTERNET, cansou: LENTA }[como];
    const erro = recusou ? REFEITA : queda;
    dona.foco = null;
    if (erro) pedido.falhar(new Error(erro));
    else pedido.chegar(structuredClone(noFim));
    await pedido.toque;
    contar(recusou ? "recusou" : como);
    if (dona.fechou) {
      contar("fechada no meio");
      if (dona.releu === relidas) quebrou("a lista de trás ficou sem a última gravação");
      return;
    }
    if (pediu === "sair") pediu = null;
    const gravou = !erro && noFim.gravou;
    let vai = id;
    if (!erro) {
      for (const x of Object.keys(dona.meu)) if (!porGravar(x)) delete dona.meu[x];
      const antes = dona.sabe;
      dona.sabe = pecasDe(noFim);
      const aqui = dona.sabe.findIndex((x) => x.id === id);
      if (antes.some((x) => !dona.sabe.find((y) => y.id === x.id))) contar("entrou a refeita");
      if (gravou) {
        delete dona.meu[id];
        pediu = null;
        const voltaToda = [...dona.sabe.slice(aqui + 1), ...dona.sabe.slice(0, aqui)];
        vai = voltaToda.find((x) => x.porLer)?.id ?? id;
      } else {
        contar("avisou");
        vistas.add(dona.sabe[aqui].leitura);
      }
    }
    // o segundo toque de quem estava esperando: nada do que acabou de aparecer grava, nem é respondido
    repetir(um([2, 3]));
    const { frase, id: nesta } = conferir();
    if (erro && frase !== erro) quebrou(`em vez de "${erro}" diz "${frase}"`);
    if (gravou && frase) quebrou(`gravou e diz "${frase}"`);
    if (!erro && !gravou && !frase.startsWith("Enquanto esta tela estava aberta, "))
      quebrou(`não avisou: "${frase}"`);
    if (nesta !== vai) quebrou(`está em ${nesta}, e devia estar em ${vai}`);
    const foco = pedido.teclado ? (gravou ? "no número" : "no botão") : null;
    if (dona.foco !== foco) quebrou(`o foco está ${dona.foco}, e devia estar ${foco}`);
  };
  /** O toque, ou o Enter no botão, e o que ele mandou gravar. */
  const apertar = (botao) => {
    const minha = folha;
    const teclado = sorte() < 0.3;
    const target = { focus: () => (minha.foco = "no botão") };
    olhar().apertar?.({ detail: teclado ? 0 : 1, target });
    const toque = botao.tocar();
    const pedido = caminho.find((p) => !p.toque);
    if (pedido) {
      Object.assign(pedido, { toque, teclado, vistas: new Set(vistas) });
      desenhar(); // "Gravando..."
    }
    return pedido;
  };
  const tocar = (botao) => {
    const antes = olhar();
    const ruim = dataRuim();
    const pedido = apertar(botao);
    const apaga = botao.nome !== "Gravar";
    if (pedido && !oMesmo(nosCampos(pedido.novo), apaga ? nosCampos() : antes.escrito))
      quebrou(`${botao.nome} mandou ${JSON.stringify(pedido.novo)}`);
    if (["Não dá para ler", "Apagar"].includes(botao.nome) && !pedido) pediu = "apagar";
    if (["Voltar", "Continuar aqui"].includes(botao.nome)) pediu = null;
    if (botao.nome === "Sair sem gravar" && !folha.fechou) quebrou("não saiu");
    const andou = { Anterior: -1, Próxima: 1, Gravar: 0 }[botao.nome];
    if (andou !== undefined && ruim) {
      const { peca, frase } = olhar();
      if (pedido || peca !== antes.peca || frase !== ruim)
        quebrou(`${botao.nome} não disse o que há com a data`);
      contar(ruim === ANO_RUIM ? "ano errado" : "data pela metade");
    } else if (andou) {
      pediu = null;
      const { peca, frase } = olhar();
      if (peca !== antes.peca + andou || frase)
        quebrou(`${botao.nome} não andou, ou diz "${frase}"`);
    }
    return pedido;
  };
  /** O segundo de dois toques, no mesmo lugar e no mesmo instante. */
  const repetir = (casa) => {
    if (folha.fechou || casa < 2) return;
    const { botoes, pergunta } = olhar();
    const botao = botoes.find((b) => b.casas.includes(casa) && !b.travado);
    if (!botao || (botao.nome === "Gravar" && dataRuim())) return;
    if (apertar(botao)) quebrou(`o segundo toque, em ${botao.nome}, gravou`);
    if (olhar().pergunta !== pergunta) quebrou("o segundo toque mexeu na pergunta");
    contar("dobrado");
  };
  const fechar = () => {
    const t = olhar();
    const quantas = folha.sabe.filter(
      ({ id }) => porGravar(id) || (id === t.id && folha.data.metade)
    );
    t.voltar();
    if (Boolean(folha.fechou) === quantas.length > 0)
      quebrou("saiu sem perguntar, ou perguntou à toa");
    if (folha.fechou) return;
    pediu = "sair";
    const depois = olhar();
    if (depois.pergunta !== "sair" || depois.quantas !== quantas.length)
      quebrou(`perguntou por ${depois.quantas} e eram ${quantas.length}`);
    contar("perguntou");
  };
  const NUMEROS = ["", "1", "2", "3"];
  const DATAS = ["", "2027-01-01", "2028-02-02", "metade", "metade", "0026-01-11"];
  const outraLe = () => {
    const id = um(Object.keys(lidas()));
    const { numero, vence_em } = folha.meu[id] ?? {}; // às vezes, o mesmo que a pessoa acabou de escrever
    const leitura = um([
      VAZIO,
      { numero: um(["1", "2", "3"]), vence_em: um([null, "2027-01-01", "2026-11-19"]) },
      { numero: numero || null, vence_em: foraDoLimite(vence_em) ? null : vence_em || null },
    ]);
    lerComo("Ada", id, leitura);
  };
  /** A equipe faz uma das ferramentas de novo no celular: as fotos e a conta são outras, e ninguém leu. */
  const refazer = () => {
    const i = um([0, 1]);
    const { nome, versao } = ferramentas[i];
    ferramentas[i] = ferramenta(nome, versao + 1, um([1, 2]));
  };
  const chegarFotos = () => {
    for (const f of ferramentas) if (f.etiqueta === "vem") f.etiqueta = "chegou";
  };
  mundo.pedir = (u, novo, leitura, conhecidas) =>
    new Promise((chegar, falhar) => {
      caminho.push({ id: u.id, novo, leitura, conhecidas, dona: folha, chegar, falhar });
    });

  // ─── o passeio
  if (sorte() < 0.5) lerComo("Téo", "Vara-1/1", { numero: "9", vence_em: "2027-01-01" });
  abrir();
  conferir(); // se não há o que ler, abre numa que já foi lida: a pessoa vê a leitura antes de escrever
  const PASSOS = [
    ...Array(4).fill(() => digitar(um(NUMEROS))),
    ...Array(4).fill(() => digitar(undefined, um(DATAS))),
    () => digitar(um(NUMEROS), um(DATAS)),
    ...Array(12).fill(async () => {
      const botao = um(olhar().botoes.filter((b) => !b.travado));
      const pedido = tocar(botao);
      if (pedido && sorte() < 0.6) await responder(pedido);
      else if (!pedido && sorte() < 0.5) repetir(um(botao.casas));
    }),
    ...Array(2).fill(fechar),
    ...Array(2).fill(soPassar),
    ...Array(4).fill(outraLe),
    ...Array(2).fill(escolher),
    refazer,
    chegarFotos,
  ];
  const tocarNoQueDer = () => {
    const botao = um(olhar().botoes.filter((b) => !b.travado)); // enquanto grava, só a pergunta de sair responde
    if (botao) tocar(botao);
  };
  for (passo = 1; passo <= passos; passo += 1) {
    palco.agora += 1000;
    if (atrasados.length && sorte() < 0.3) noBanco(atrasados.shift());
    if (caminho.length && sorte() < 0.3) await responder(um(caminho));
    else if (folha.fechou) abrir();
    else if (olhar().travada) um([fechar, fechar, outraLe, refazer, tocarNoQueDer])();
    else await um(PASSOS)();
    conferir();
  }

  // ─── no fim, a tela não ficou presa: com a internet boa, dá para gravar
  while (caminho.length) await responder(caminho[0], "chegou");
  while (atrasados.length) noBanco(atrasados.shift());
  if (folha.fechou) abrir();
  const gravada = () => Object.values(lidas()).some((dela) => dela.at(-1)?.numero === "FIM");
  for (let vezes = 0; vezes < 4 && !gravada(); vezes += 1) {
    if (conferir().frase === REFEITA) abrir(); // fecha e abre, como a frase diz
    const { botao } = conferir();
    const sair = botao("Continuar aqui") ?? botao("Voltar");
    if (sair) tocar(sair);
    palco.agora += 1000;
    digitar("FIM", "2030-01-01");
    const gravar = olhar().botao("Gravar");
    const pedido = gravar && tocar(gravar);
    if (pedido) await responder(pedido, "chegou");
    palco.agora += 1000;
  }
  if (!gravada()) quebrou("no fim não dá mais para gravar");
  return { erros, conta };
}

it("andando ao acaso: ninguém troca a leitura de outra pessoa sem ver, e a tela diz sempre o que aconteceu", async () => {
  // PASSEIO="1000 60 5000": mil passeios de 60 passos, da semente 5000 em diante
  const [passeios, passos, de = 1] = (env.PASSEIO ?? "80 60").split(" ").map(Number);
  const erros = [];
  const total = {};
  for (let semente = de; semente < de + passeios; semente += 1) {
    const { erros: dele, conta } = await passear(semente, passos);
    erros.push(...dele.slice(0, 1)); // depois do primeiro, os outros costumam ser o mesmo
    for (const [oQue, n] of Object.entries(conta)) total[oQue] = (total[oQue] ?? 0) + n;
  }
  expect(erros.slice(0, 12)).toEqual([]);
  // passou de verdade por tudo o que este teste existe para conferir
  for (const oQue of [
    "avisou",
    "ida",
    "volta",
    "cansou",
    "fechada no meio",
    "dobrado",
    "perguntou",
    "recusou",
    "entrou a refeita",
    "escolheu",
    "ano errado",
    "data pela metade",
  ])
    expect(total[oQue] ?? 0, oQue).toBeGreaterThan(passeios / 8);
}, 60_000);

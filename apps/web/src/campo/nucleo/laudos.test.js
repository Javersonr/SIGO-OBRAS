import { describe, expect, it } from "vitest";
import { proximaTarefa, tarefasDeHoje, temEstoque } from "./inicio.js";
import { comLaudo, ESTOQUE, laudosFeitos, TACOGRAFO } from "./laudos.js";
import { telaDoTrabalho } from "./telas.js";
import { agir, arquivosDoRascunho, fecharPelaMetade, passouDoPrazo } from "./trabalho.js";
import {
  caminhao,
  celular,
  comecarNo,
  FERRAMENTAS,
  lerModelo,
  naEquipe,
  passear,
  PESSOAS,
  sorteio,
  tocar,
} from "./testes/passeio.js";

const modelo = lerModelo();
const AGORA = "2026-03-02T10:00:00.000Z"; // 7h em Brasília
const { ana, beto, caio } = PESSOAS;

const ferramenta = (n, nome, mudar) => ({
  ...FERRAMENTAS.itens[1],
  id: `00000000-0000-4000-8000-0000000000e${n}`,
  nome,
  caminhao: false,
  laudo: true,
  ...mudar,
});
const VARA = ferramenta(1, "Vara de manobra", { caminhao: true, quantidade: 3, foto: "v1" });
const CORDA = ferramenta(2, "Corda", { caminhao: true, laudo: false });
const LUVA = ferramenta(3, "Luva isolante", { eletricista: true });
const LENCOL = ferramenta(4, "Lençol isolante", { caminhao: true });
const LOADBUSTER = ferramenta(5, "Loadbuster"); // só no estoque
const LOADBUSTER_AQUI = { ...LOADBUSTER, caminhao: true };
const LISTA = { foto: "todas", itens: [VARA, CORDA, LUVA, LENCOL, LOADBUSTER] };

const nomes = (itens) => itens.map((f) => f.nome);
const lugarDe = (mudar) => ({ ferramentas: LISTA, caminhao: caminhao(mudar) });
const NO_ESTOQUE = { ferramentas: LISTA, caminhao: ESTOQUE };

function preparar({ base = caminhao(), ferramentas = LISTA } = {}) {
  const cel = celular({
    modelo,
    base,
    pessoa: caio,
    agora: AGORA,
    aleatorio: sorteio(7),
    ferramentas,
  });
  if (base === ESTOQUE) cel.visto = () => ESTOQUE;
  const ctx = () => ({ ...cel.ctx(), caminhao: cel.visto() });
  let r = comecarNo(cel, "laudos", { pessoa: caio });
  let fim = null;
  const tela = () => telaDoTrabalho(r, ctx());
  const toque = (acao) => {
    const passo = tocar({ ...cel, ctx }, r, typeof acao === "string" ? { tipo: acao } : acao);
    r = passo.r;
    fim = passo.fim;
  };
  const c = {
    cel,
    ctx,
    tela,
    toque,
    quantas: (valor) => toque({ tipo: "escolher", valor }),
    olhar: (tipo) => toque({ tipo, foto: cel.novoArquivo() }),
    foto: () => toque({ tipo: "foto", arquivo: cel.novoArquivo() }),
    /** Uma boa, com a etiqueta. */
    boa: () => {
      c.olhar("bom");
      c.foto();
      toque("sim");
    },
    r: () => r,
    fim: () => fim,
    laudos: () => cel.registros.map((x) => x.dados),
  };
  return c;
}

describe("o que tem laudo em cada lugar", () => {
  it("no caminhão: as dele, as dos eletricistas e, no fim, o tacógrafo", () => {
    expect(nomes(comLaudo(lugarDe()))).toEqual([
      "Vara de manobra",
      "Luva isolante",
      "Lençol isolante",
      "Tacógrafo",
    ]);
    const semVara = lugarDe({ ferramentas_dif: { [VARA.id]: 0 }, tem_tacografo: false });
    expect(nomes(comLaudo(semVara))).toEqual(["Luva isolante", "Lençol isolante"]);
  });

  it("no estoque: todas, e tacógrafo não", () => {
    expect(nomes(comLaudo(NO_ESTOQUE))).toEqual([
      "Vara de manobra",
      "Luva isolante",
      "Lençol isolante",
      "Loadbuster",
    ]);
  });

  it("nenhuma marcada no escritório: não há o que conferir", () => {
    expect(comLaudo({ ferramentas: FERRAMENTAS, caminhao: caminhao() })).toEqual([]);
    expect(comLaudo({ ferramentas: null, caminhao: ESTOQUE })).toEqual([]);
  });
});

describe("vistoria dos laudos", () => {
  it("três iguais: foto e etiqueta de cada uma, e um registro quando a ferramenta fica pronta", () => {
    const c = preparar();
    expect(c.tela()).toMatchObject({
      tipo: "quantas",
      titulo: "Quantas tem aqui?",
      destaque: "Vara de manobra",
      nao_tem: true,
      progresso: { n: 1, total: 4 },
    });
    c.quantas(3);
    expect(c.tela()).toMatchObject({
      tipo: "olhar",
      titulo: "Vara de manobra",
      dica: "1ª de 3",
      lado: 1024,
    });
    c.olhar("bom");
    expect(c.tela()).toMatchObject({
      tipo: "foto",
      titulo: "Agora a etiqueta do laudo",
      semFoto: "Não tem etiqueta",
    });
    c.foto();
    expect(c.tela()).toMatchObject({ titulo: "Dá para ler?", arquivo: { id: expect.any(String) } });
    c.toque("sim");

    expect(c.tela().dica).toBe("2ª de 3");
    c.olhar("ruim");
    expect(c.tela().opcoes.map((o) => o.rotulo)).toEqual(["QUEBROU", "VENCEU", "OUTRA COISA"]);
    c.toque({ tipo: "escolher", valor: "quebrou" });
    expect(c.tela()).toMatchObject({ tipo: "falar", titulo: "O que quebrou?" });
    c.toque({ tipo: "escrever", texto: "a ponta" });
    c.toque({ tipo: "sem_foto", motivo: "Não tem etiqueta" }); // responde na hora, sem "Dá para ler?"

    expect(c.tela().dica).toBe("3ª de 3");
    c.toque({ tipo: "sem_foto", motivo: "Está escuro" });
    expect(c.tela()).toMatchObject({ tipo: "pergunta", titulo: "Vara de manobra" });
    c.toque("ruim");
    c.toque({ tipo: "escolher", valor: "outra" });
    c.toque({ tipo: "audio", arquivo: c.cel.novoArquivo() });
    c.foto();
    const tremida = c.tela().arquivo.id;
    c.toque("nao"); // não dá para ler: tira outra vez
    expect(c.tela().tipo).toBe("foto");
    expect(c.laudos()).toEqual([]);
    c.foto();
    expect(c.tela().arquivo.id).not.toBe(tremida);
    c.toque("sim");

    const [d] = c.laudos();
    expect(d).toMatchObject({
      vistoria_id: c.r().id,
      caminhao_id: c.ctx().caminhao.id,
      chave: VARA.id,
      nome: "Vara de manobra",
      quantas: 3,
      terminou: false,
      inicio: AGORA,
      fim: AGORA,
      sem_internet: true,
      feito_por: caio,
      unidades: [
        { n: 1, resposta: "boa" },
        { n: 2, resposta: "ruim", texto: "Quebrou: a ponta" },
        { n: 3, resposta: "ruim" },
      ],
    });
    expect(d.unidades[2]).not.toHaveProperty("texto");
    expect(d.arquivos.map((a) => [a.ponto, a.n, a.motivo ?? "foto"])).toEqual([
      [VARA.id, 1, "foto"],
      [`laudo:${VARA.id}`, 1, "foto"],
      [VARA.id, 2, "foto"],
      [`laudo:${VARA.id}`, 2, "Não tem etiqueta"],
      [VARA.id, 3, "Está escuro"],
      [`laudo:${VARA.id}`, 3, "foto"],
      [`audio:${VARA.id}`, 3, "foto"],
    ]);
    expect(d.arquivos.some((a) => a.id === tremida)).toBe(false);
    expect(c.tela().destaque).toBe("Luva isolante");
  });

  it("não tem: um toque, e a seguinte; mais de oito: MAIS", () => {
    const c = preparar();
    expect(c.tela().opcoes.map((o) => o.rotulo)).toEqual([..."12345678", "MAIS"]);
    c.toque("mais");
    expect(c.tela()).toMatchObject({ nao_tem: false });
    expect(c.tela().opcoes[0].rotulo).toBe("9");
    c.quantas(9);
    expect(c.tela().dica).toBe("1ª de 9");
    c.toque("voltar"); // cada seta muda a tela: primeiro o número, depois a página
    expect(c.tela().opcoes[0].rotulo).toBe("9");
    c.toque("voltar");
    c.toque("nao_tem");
    expect(c.laudos()[0]).toMatchObject({ quantas: 0, unidades: [], arquivos: [] });
    expect(c.tela().destaque).toBe("Luva isolante");
  });

  it("disse que eram três e só achou uma: vai uma", () => {
    const c = preparar();
    c.quantas(3);
    expect(c.tela().semFoto[0].valor).toBe("Não tem");
    c.boa();
    const [acabou] = c.tela().semFoto;
    expect(acabou.valor).toBe("Não tem mais");
    c.toque(acabou.acao);
    expect(c.laudos()[0]).toMatchObject({ quantas: 1, unidades: [{ n: 1, resposta: "boa" }] });
  });

  it("o tacógrafo é um só, com o certificado; a última diz que terminou, e o fim conta tudo", () => {
    const c = preparar();
    c.quantas(2);
    c.boa();
    c.boa();
    c.toque("nao_tem");
    c.toque("nao_tem");
    expect(c.tela()).toMatchObject({
      tipo: "olhar",
      titulo: "Tacógrafo",
      desenho: "tacografo",
      progresso: { n: 4, total: 4 },
    });
    c.olhar("ruim");
    c.toque({ tipo: "escolher", valor: "venceu" }); // não abre a observação
    expect(c.tela()).toMatchObject({ tipo: "foto", semFoto: "Não tem certificado" });
    c.toque({ tipo: "sem_foto", motivo: "Não tem certificado" });
    expect(c.laudos().map((d) => d.terminou)).toEqual([false, false, false, true]);
    expect(c.laudos()[3]).toMatchObject({
      chave: "tacografo",
      quantas: 1,
      unidades: [{ n: 1, resposta: "ruim", texto: "Venceu" }],
    });
    expect(c.tela()).toMatchObject({
      tipo: "resultado",
      titulo: "ACABOU",
      linhas: ["3 conferidas", "1 ruim", "1 sem etiqueta"],
    });
    c.toque("acabar");
    expect(c.fim()).toBe("terminou");
    expect(c.laudos()).toHaveLength(4);
  });

  it("não dá para ler: tira outra uma vez; na segunda, a foto vai assim mesmo", () => {
    const c = preparar();
    c.quantas(2);
    c.olhar("bom");
    c.foto();
    c.toque("nao");
    expect(c.tela()).toMatchObject({ tipo: "foto", titulo: "Agora a etiqueta do laudo" });
    c.foto();
    expect(c.tela()).toMatchObject({ titulo: "Dá para ler?" });
    c.toque("nao"); // etiqueta apagada: outra foto não resolve
    expect(c.tela()).toMatchObject({ tipo: "olhar", dica: "2ª de 2" });
    c.toque("voltar"); // a seta volta para a pergunta, com a mesma foto
    expect(c.tela()).toMatchObject({ titulo: "Dá para ler?" });
    c.toque("nao");
    c.olhar("bom"); // a segunda tem a sua tentativa
    c.foto();
    c.toque("nao");
    expect(c.tela()).toMatchObject({ tipo: "foto", titulo: "Agora a etiqueta do laudo" });
    c.toque("voltar"); // e a seta não fica presa na câmera
    expect(c.tela()).toMatchObject({ tipo: "olhar", dica: "2ª de 2" });
    c.olhar("bom");
    c.foto();
    c.toque("nao"); // desta já tirou outra: vai
    expect(c.tela()).toMatchObject({ titulo: "Quantas tem aqui?", destaque: "Luva isolante" });
    const [dados] = c.laudos();
    expect(dados.arquivos.filter((a) => a.ponto === `laudo:${VARA.id}` && a.sha256)).toHaveLength(
      2
    );
    expect(c.r().feitas[VARA.id]).toEqual({ quantas: 2, ruins: 0, sem_etiqueta: 0 });
  });

  it("a lista encolheu e a última pronta não disse que terminou: o TERMINAR manda o fecho", () => {
    const c = preparar({ base: caminhao({ tem_tacografo: false }) });
    c.toque("nao_tem");
    c.quantas(1);
    c.boa(); // a Vara e a Luva estão prontas; falta o Lençol
    expect(c.laudos().map((d) => d.terminou)).toEqual([false, false]);
    const semLencol = { ...c.ctx(), ferramentas: { ...LISTA, itens: [VARA, LUVA] } };
    expect(telaDoTrabalho(c.r(), semLencol)).toMatchObject({ titulo: "ACABOU" });
    const { feito, registros } = agir(c.r(), { tipo: "acabar" }, semLencol);
    expect(feito).toEqual({});
    expect(registros).toHaveLength(1);
    expect(registros[0]).toMatchObject({
      tipo: "laudo",
      dados: {
        vistoria_id: c.r().id,
        caminhao_id: c.r().caminhao_id,
        chave: "fecho",
        quantas: 0,
        terminou: true,
        fim: AGORA,
        unidades: [],
        arquivos: [],
      },
    });
    expect(laudosFeitos({}, registros)[c.r().caminhao_id]).toEqual({ por: caio.nome, em: AGORA });
    // sem nada pronto não há o que fechar
    const vazio = preparar();
    const semNada = { ...vazio.ctx(), ferramentas: { ...LISTA, itens: [] } };
    expect(agir(vazio.r(), { tipo: "acabar" }, semNada).registros).toEqual([]);
  });

  it("no estoque é igual, e o registro diz que é do estoque", () => {
    const c = preparar({ base: ESTOQUE });
    for (let n = 0; n < 4; n += 1) c.toque("nao_tem");
    expect(c.laudos().map((d) => [d.caminhao_id, d.terminou])).toEqual([
      ["estoque", false],
      ["estoque", false],
      ["estoque", false],
      ["estoque", true],
    ]);
    expect(c.tela().linhas).toEqual(["0 conferidas"]);
  });

  it("a seta desfaz um toque por vez, até sair", () => {
    const c = preparar();
    c.quantas(2);
    c.olhar("ruim");
    c.toque({ tipo: "escolher", valor: "quebrou" });
    c.toque({ tipo: "escrever", texto: "" });
    c.foto();
    c.toque("sim");
    const visto = [];
    for (let n = 0; n < 7; n += 1) {
      visto.push(c.tela().titulo);
      c.toque("voltar");
    }
    expect(visto).toEqual([
      "Vara de manobra", // a segunda
      "Dá para ler?",
      "Agora a etiqueta do laudo",
      "O que quebrou?",
      "O que aconteceu?",
      "Vara de manobra", // a primeira
      "Quantas tem aqui?",
    ]);
    expect(c.fim()).toBe("saiu");
    expect(c.laudos()).toEqual([]);
  });

  it("voltar a uma pronta pergunta se é para fazer de novo; feita de novo, vai outro registro", () => {
    const c = preparar();
    c.toque("nao_tem");
    c.toque("voltar");
    expect(c.tela()).toMatchObject({ titulo: "Fazer de novo?", destaque: "Vara de manobra" });
    c.toque("nao");
    expect(c.tela().destaque).toBe("Luva isolante");
    c.toque("voltar");
    c.toque("sim");
    expect(c.tela().titulo).toBe("Quantas tem aqui?");
    c.toque("voltar"); // desistiu: a pronta continua valendo
    expect(c.tela().titulo).toBe("Fazer de novo?");
    c.toque("sim");
    c.quantas(1);
    c.boa();
    const [antes, depois] = c.laudos();
    expect(depois).toMatchObject({ vistoria_id: antes.vistoria_id, chave: VARA.id, quantas: 1 });
    expect(c.cel.registros[0].id).not.toBe(c.cel.registros[1].id);
    expect(c.r().feitas[VARA.id]).toEqual({ quantas: 1, ruins: 0, sem_etiqueta: 0 });
    c.toque("voltar");
    c.toque("voltar"); // antes da primeira não há nada
    expect(c.fim()).toBe("saiu");
  });

  it("a anterior entrou na lista agora, pelo escritório: pergunta por ela, e não se é para refazer", () => {
    const c = preparar();
    c.toque("nao_tem");
    const comOutra = {
      ...c.ctx(),
      ferramentas: { ...LISTA, itens: [VARA, LOADBUSTER_AQUI, LUVA] },
    };
    const { r } = agir(c.r(), { tipo: "escolher", valor: 1 }, comOutra);
    expect(telaDoTrabalho(r, comOutra)).toMatchObject({ tipo: "olhar", titulo: "Loadbuster" });
    const passou = {
      ...c.r(),
      feitas: { ...c.r().feitas, [LUVA.id]: {} },
      passo: LOADBUSTER_AQUI.id,
    };
    expect(telaDoTrabalho(passou, comOutra).titulo).toBe("Quantas tem aqui?");
  });

  it("do fim, a seta volta para a última, e refazer termina outra vez", () => {
    const c = preparar({ base: caminhao({ tem_tacografo: false }) });
    for (let n = 0; n < 3; n += 1) c.toque("nao_tem");
    c.toque("voltar");
    expect(c.tela()).toMatchObject({ titulo: "Fazer de novo?", destaque: "Lençol isolante" });
    c.toque("sim");
    c.toque("nao_tem");
    expect(c.laudos().map((d) => d.terminou)).toEqual([false, false, true, true]);
    expect(c.tela().titulo).toBe("ACABOU");
  });
});

describe("parou no meio", () => {
  const OITO_DIAS = "2026-03-10T10:00:01.000Z";

  it("continua por uma semana, na mesma pergunta", () => {
    const c = preparar();
    expect(passouDoPrazo(c.r(), "2026-03-09T09:59:00.000Z")).toBe(false);
    expect(passouDoPrazo(c.r(), OITO_DIAS)).toBe(true);
  });

  it("passou: a que ficou no meio vai com o que já se viu dela", () => {
    const c = preparar();
    const fechar = () => fecharPelaMetade(c.r(), { ...c.ctx(), agora: OITO_DIAS });
    expect(fechar()).toEqual([]);
    c.quantas(3);
    c.boa();
    c.olhar("ruim");
    expect(arquivosDoRascunho(c.r()).size).toBe(3); // as fotos continuam guardadas
    const [{ dados }] = fechar();
    expect(dados).toMatchObject({ quantas: 3, terminou: false, fim: AGORA });
    expect(dados.unidades).toEqual([
      { n: 1, resposta: "boa" },
      { n: 2, resposta: "ruim", texto: "Avisou e não disse o que é" },
    ]);
    expect(dados.arquivos.at(-1)).toMatchObject({
      ponto: `laudo:${VARA.id}`,
      n: 2,
      motivo: "Parou antes",
    });
  });

  it("estava refazendo uma pronta: vale a pronta", () => {
    const c = preparar();
    c.quantas(1);
    c.boa();
    c.toque("voltar");
    c.toque("sim");
    c.quantas(2);
    c.olhar("bom");
    expect(fecharPelaMetade(c.r(), c.ctx())).toEqual([]);
  });

  it("a pronta era NÃO TEM, tocado sem querer: vai o que já se viu da refeita", () => {
    const c = preparar();
    c.toque("nao_tem");
    c.toque("voltar");
    c.toque("sim");
    c.quantas(3);
    c.boa();
    c.olhar("bom");
    const [{ dados }] = fecharPelaMetade(c.r(), c.ctx());
    expect(dados).toMatchObject({ chave: VARA.id, quantas: 3, terminou: false });
    expect(dados.unidades.map((u) => u.n)).toEqual([1, 2]);
  });

  it("a ferramenta saiu da lista no meio: a seguinte começa do zero", () => {
    const c = preparar();
    c.quantas(2);
    c.olhar("bom");
    const semVara = { ...c.ctx(), ferramentas: { ...LISTA, itens: [LUVA, LENCOL] } };
    expect(telaDoTrabalho(c.r(), semVara)).toMatchObject({
      titulo: "Quantas tem aqui?",
      destaque: "Luva isolante",
    });
  });
});

describe("cartão do início", () => {
  const cartoes = ({ visto = caminhao(), pessoa = caio, ...mais } = {}) =>
    tarefasDeHoje({
      visto,
      caminhoes: [caminhao()],
      ferramentas: LISTA,
      pessoa,
      rascunhos: [],
      agora: AGORA,
      ...mais,
    });
  const dosLaudos = (mais) => cartoes(mais).find((t) => t.tarefa === "laudos");

  it("vem depois das tarefas do dia e espera; no estoque é a única, e chama", () => {
    expect(cartoes().map((t) => t.tarefa)).toEqual(["ferramentas", "minhas", "laudos"]);
    expect(dosLaudos()).toMatchObject({ rotulo: "FERRAMENTAS COM LAUDO", estado: "fazer" });
    expect(proximaTarefa(cartoes()).tarefa).toBe("ferramentas");
    const noEstoque = cartoes({ visto: ESTOQUE });
    expect(noEstoque.map((t) => t.tarefa)).toEqual(["laudos"]);
    expect(proximaTarefa(noEstoque).tarefa).toBe("laudos");
  });

  it("é de quem confere as ferramentas, e só com alguma marcada", () => {
    expect(dosLaudos({ pessoa: beto })).toBeUndefined();
    expect(dosLaudos({ ferramentas: FERRAMENTAS })).toBeUndefined();
  });

  it("o ESTOQUE aparece para quem confere ferramenta em algum caminhão, ou para todos sem ninguém marcado", () => {
    const base = (equipe) => ({ ferramentas: LISTA, caminhoes: [caminhao({ equipe })] });
    const equipe = [naEquipe(ana, "dirige"), naEquipe(caio, "almoxarife")];
    expect(temEstoque(base(equipe), caio.id)).toBe(true);
    expect(temEstoque(base(equipe), ana.id)).toBe(false);
    expect(temEstoque(base([]), ana.id)).toBe(true);
    expect(temEstoque({ ...base([]), ferramentas: FERRAMENTAS }, ana.id)).toBe(false);
  });

  it("no meio, diz quantas faltam; pronto, quem fez e quando, por um mês", () => {
    const c = preparar();
    c.toque("nao_tem");
    expect(dosLaudos({ rascunhos: [c.r()] })).toMatchObject({
      estado: "continuar",
      falta: "Faltam 3",
    });
    const feito = (em) =>
      dosLaudos({ visto: { ...caminhao(), laudos: { por: "Beto Operador", em } } });
    expect(feito("2026-02-20T12:00:00.000Z")).toMatchObject({
      estado: "feito",
      detalhe: "Feito dia 20/02 por Beto",
    });
    expect(feito("2026-01-20T12:00:00.000Z").estado).toBe("fazer");
  });

  it("vale o que saiu deste celular, por cima do que o servidor disse", () => {
    const c = preparar({ base: ESTOQUE });
    const antes = { estoque: { por: "Beto Operador", em: "2026-01-20T12:00:00.000Z" } };
    c.toque("nao_tem");
    expect(laudosFeitos(antes, c.cel.registros)).toEqual(antes);
    for (let n = 0; n < 3; n += 1) c.toque("nao_tem");
    expect(laudosFeitos(antes, c.cel.registros).estoque).toEqual({
      por: "Caio Ajudante",
      em: AGORA,
    });
    expect(laudosFeitos(undefined, [])).toEqual({});
  });
});

/** O que há de errado num registro, sem depender do servidor. */
function defeitosDoLaudo({ dados: d }) {
  const erros = [];
  if (d.quantas !== d.unidades.length) erros.push("unidade a mais ou a menos");
  for (const u of d.unidades) {
    const tem = (ponto) => d.arquivos.filter((a) => a.ponto === ponto && a.n === u.n);
    if (tem(d.chave).length !== 1) erros.push("sem a foto da ferramenta");
    if (tem(`laudo:${d.chave}`).length !== 1) erros.push("sem a foto da etiqueta");
    const contou = u.texto || tem(`audio:${d.chave}`).length;
    if ((u.resposta === "ruim") !== Boolean(contou)) erros.push("ruim sem explicação");
  }
  for (const a of d.arquivos)
    if (!a.id || Boolean(a.sha256) === Boolean(a.motivo)) erros.push("arquivo sem foto nem motivo");
  return erros;
}

it("andando ao acaso: nenhuma tela trava, todo registro fecha, e quem termina passou por todas", () => {
  const erros = [];
  let terminou = 0;
  for (let semente = 1; semente <= 40; semente += 1) {
    const aleatorio = sorteio(semente);
    const base = semente % 3 ? caminhao({ tem_tacografo: semente % 2 === 0 }) : ESTOQUE;
    const cel = celular({ modelo, base, pessoa: ana, agora: AGORA, aleatorio, ferramentas: LISTA });
    if (base === ESTOQUE) cel.visto = () => ESTOQUE;
    const ctx = cel.ctx;
    cel.ctx = () => ({ ...ctx(), caminhao: cel.visto() });
    const { r, fim } = passear(cel, comecarNo(cel, "laudos", { pessoa: ana }), {
      aleatorio,
      limite: 1500,
      olhar: (tela, rascunho) => {
        if (!tela.titulo || (tela.botoes?.length ?? 0) > 2) erros.push(`${semente}: ${tela.id}`);
        if (JSON.stringify(rascunho) !== JSON.stringify(structuredClone(rascunho)))
          erros.push(`${semente}: não guarda`);
      },
    });
    if (!fim) erros.push(`${semente}: não acabou`);
    const { registros } = cel;
    erros.push(...registros.flatMap(defeitosDoLaudo).map((e) => `${semente}: ${e}`));
    if (new Set(registros.map((x) => x.id)).size !== registros.length) erros.push("id repetido");
    if (fim !== "terminou") continue;
    terminou += 1;
    const lista = comLaudo(cel.ctx()).map((f) => f.id);
    const mandou = new Set(registros.map((x) => x.dados.chave));
    if (lista.some((id) => !mandou.has(id) || !r.feitas[id])) erros.push(`${semente}: faltou uma`);
    if (!registros.at(-1).dados.terminou) erros.push(`${semente}: a última não disse que terminou`);
  }
  expect(erros.slice(0, 10)).toEqual([]);
  expect(terminou).toBeGreaterThan(10);
  expect(TACOGRAFO.id).toBe("tacografo"); // o banco conhece por este nome
}, 30_000);

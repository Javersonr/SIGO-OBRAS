// A vistoria só do que tem laudo: as ferramentas marcadas no escritório e o tacógrafo, num caminhão, ou o que há no
// estoque. Quantas tem de cada uma e, de cada uma, a foto dela e a da etiqueta. Cada ferramenta pronta já vai num
// registro: dá para parar e continuar outro dia.
import { arquivo, NAO_DISSE, semArquivo } from "./defeito.js";
import { vale } from "./modelo.js";
import { contado, pedeParaContar, TEXTO } from "./vistoria.js";

/** Não é caminhão, mas se escolhe e se confere do mesmo jeito. */
export const ESTOQUE = {
  id: "estoque",
  apelido: "ESTOQUE",
  placa: null,
  problemas: [],
  pendencias: [],
  hoje: {},
  parado: {},
};

export const TACOGRAFO = { id: "tacografo", nome: "Tacógrafo", foto: null };

/** O registro que só diz que a pessoa terminou. O banco conhece por este nome. */
export const FECHO = "fecho";

export const novosLaudos = ({ id, caminhao, pessoa, agora }) => ({
  tipo: "laudos",
  id,
  caminhao_id: caminhao.id,
  feito_por: pessoa,
  inicio: agora,
  ultima: agora,
  feitas: {}, // de cada ferramenta pronta: { quantas, ruins, sem_etiqueta }
  fechou: false, // algum registro já disse que a vistoria terminou
  passo: null, // a ferramenta para onde a pessoa voltou
  vez: null, // a de agora: { de, quantas, pagina, unidades }, e de cada unidade os toques dados, na ordem
});

/** O que tem laudo neste lugar. No caminhão, as dele, as dos eletricistas e, por último, o tacógrafo; no estoque, todas. */
export function comLaudo({ ferramentas, caminhao }) {
  const todas = (ferramentas?.itens ?? []).filter((f) => f.laudo);
  if (caminhao.id === ESTOQUE.id || !todas.length) return todas;
  const daqui = todas.filter(
    (f) => f.eletricista || (f.caminhao && caminhao.ferramentas_dif?.[f.id] !== 0)
  );
  return vale(caminhao, "tacografo") ? [...daqui, TACOGRAFO] : daqui;
}

export const laudosQueFaltam = (r, ctx) => comLaudo(ctx).filter((f) => !r.feitas[f.id]).length;

/** Quem fez por último em cada lugar: o que o servidor disse, mais o que saiu deste celular. */
export function laudosFeitos(feitos, registros) {
  const terminados = registros.filter((r) => r.tipo === "laudo" && r.dados.terminou);
  return Object.fromEntries([
    ...Object.entries(feitos ?? {}),
    ...terminados.map(({ dados: d }) => [
      d.caminhao_id,
      { por: d.feito_por?.nome ?? null, em: d.fim },
    ]),
  ]);
}

const novaVez = ({ id }) => ({
  de: id,
  quantas: id === TACOGRAFO.id ? 1 : null,
  pagina: 0,
  unidades: [[]],
});

/** Cada toque responde uma parte da unidade: desfazer o último é voltar uma tela. */
const juntar = (toques) => Object.assign({}, ...toques);

/** A pergunta de agora sobre a unidade; null quando ela está pronta. */
function etapaDaUnidade(u) {
  if (!u.foto) return "olhar";
  if (!u.resposta) return "responder"; // foi sem foto: a pergunta vem sem a câmera
  if (u.resposta === "ruim" && !u.o_que) return "o_que";
  if (pedeParaContar(u.o_que) && !u.contou) return "falar";
  if (!u.etiqueta) return "etiqueta";
  return u.etiqueta.sha256 && u.deu_para_ler === undefined ? "ler" : null;
}

/** Onde a pessoa está: na ferramenta aberta, na que ela voltou para ver ou na primeira que falta. Sem nenhuma, acabou. */
export function laudoAgora(r, ctx) {
  const lista = comLaudo(ctx);
  const escolhida = lista.findIndex((f) => f.id === (r.vez?.de ?? r.passo));
  const indice = escolhida >= 0 ? escolhida : lista.findIndex((f) => !r.feitas[f.id]);
  const f = lista[indice] ?? null;
  if (!f) return { lista, indice, f, etapa: "fim" };
  const aberta = escolhida >= 0 ? r.vez : null; // a que saiu da lista no meio não vale para a seguinte
  const vez = aberta ?? novaVez(f);
  const unidade = juntar(vez.unidades.at(-1));
  const voltou = escolhida >= 0 && !aberta && Boolean(r.feitas[f.id]);
  const etapa = voltou ? "de_novo" : vez.quantas ? etapaDaUnidade(unidade) : "quantas";
  return { lista, indice, f, aberta, vez, unidade, etapa };
}

/** O que cada toque responde sobre a unidade. */
const RESPOSTA = {
  "olhar/bom": ({ foto }) => ({ foto, resposta: "boa" }),
  "olhar/ruim": ({ foto }) => ({ foto, resposta: "ruim" }),
  "olhar/sem_foto": ({ motivo }) => ({ foto: { motivo } }),
  "responder/bom": () => ({ resposta: "boa" }),
  "responder/ruim": () => ({ resposta: "ruim" }),
  "o_que/escolher": ({ valor }) => ({ o_que: valor, texto: TEXTO[valor] ?? null }),
  "falar/audio": ({ arquivo: audio }) => ({ audio, contou: true }),
  "falar/escrever": ({ texto }, { o_que }) => ({ texto: contado(o_que, texto), contou: true }),
  "etiqueta/foto": ({ arquivo: etiqueta }) => ({ etiqueta }),
  "etiqueta/sem_foto": ({ motivo }) => ({ etiqueta: { motivo } }),
  "ler/sim": () => ({ deu_para_ler: true }),
  "ler/nao": () => ({ deu_para_ler: false }), // a etiqueta está apagada: a foto vai assim mesmo
};

/** A tela de antes. Uma ferramenta já pronta não se desfaz sozinha: a tela pergunta se é para fazer de novo. */
function voltar(r, { lista, indice, f, aberta, vez }) {
  if (!f) return { passo: lista.at(-1).id };
  const toques = vez.unidades.filter((u) => u.length);
  if (toques.length)
    return { vez: { ...vez, unidades: [...toques.slice(0, -1), toques.at(-1).slice(0, -1)] } };
  if (vez.quantas && f.id !== TACOGRAFO.id) return { vez: { ...vez, quantas: null } };
  if (vez.pagina) return { vez: { ...vez, pagina: vez.pagina - 1 } };
  if (aberta && r.feitas[f.id]) return { passo: f.id, vez: null };
  return indice ? { passo: lista[indice - 1].id, vez: null } : null;
}

/** Largou antes de dizer por que está ruim: o escritório fica sabendo. */
const dito = ({ resposta, texto, audio }) =>
  texto ?? (resposta === "ruim" && !audio ? NAO_DISSE : null);

/** A ferramenta está pronta: vira um registro. A que completa a lista diz que a vistoria terminou. */
function fechar(r, f, { quantas, unidades }, ctx) {
  const prontas = unidades.map(juntar);
  const feitas = {
    ...r.feitas,
    [f.id]: {
      quantas,
      ruins: prontas.filter((u) => u.resposta === "ruim").length,
      sem_etiqueta: prontas.filter((u) => !u.etiqueta?.sha256).length,
    },
  };
  const foto = (x, ponto, n) =>
    x?.sha256 ? arquivo(x, ponto, n) : semArquivo(ctx.novoId, ponto, n, x?.motivo ?? "Parou antes");
  const registro = {
    id: ctx.novoId(),
    tipo: "laudo",
    dados: {
      vistoria_id: r.id,
      caminhao_id: r.caminhao_id,
      chave: f.id,
      nome: f.nome,
      quantas,
      terminou: prontas.length >= quantas && comLaudo(ctx).every((x) => feitas[x.id]),
      inicio: r.inicio,
      fim: ctx.agora,
      sem_internet: !ctx.online,
      feito_por: r.feito_por,
      unidades: prontas.map((u, i) => ({
        n: i + 1,
        resposta: u.resposta,
        ...(dito(u) ? { texto: dito(u) } : {}),
      })),
      arquivos: prontas.flatMap((u, i) => [
        foto(u.foto, f.id, i + 1),
        foto(u.etiqueta, `laudo:${f.id}`, i + 1),
        ...(u.audio ? [arquivo(u.audio, `audio:${f.id}`, i + 1)] : []),
      ]),
    },
  };
  const fechou = Boolean(r.fechou) || registro.dados.terminou;
  return { r: { ...r, feitas, fechou, passo: null, vez: null }, registros: [registro] };
}

/**
 * A lista encolheu no meio (o escritório tirou a que faltava) e a última pronta saiu sem dizer que terminou: o aviso vai
 * sozinho, sem ferramenta. Sem ele o lugar voltaria a pedir tudo.
 */
const fecho = (r, ctx) => ({
  id: ctx.novoId(),
  tipo: "laudo",
  dados: {
    vistoria_id: r.id,
    caminhao_id: r.caminhao_id,
    chave: FECHO,
    nome: "Fecho",
    quantas: 0,
    terminou: true,
    inicio: r.inicio,
    fim: ctx.agora,
    sem_internet: !ctx.online,
    feito_por: r.feito_por,
    unidades: [],
    arquivos: [],
  },
});

/** { r, registros, sair, feito }. ctx: { ferramentas, caminhao, agora, novoId, online } */
export function agirNosLaudos(r, acao, ctx) {
  const igual = { r, registros: [], sair: false, feito: null };
  const com = (novo) => ({ ...igual, r: { ...r, ...novo, ultima: ctx.agora } });
  const onde = laudoAgora(r, ctx);
  const { f, vez, unidade, etapa } = onde;
  // "Dá para ler?" NÃO: tira outra, uma vez por unidade. Na segunda a foto vai assim mesmo, e o escritório vê.
  const outraFoto = etapa === "ler" && acao.tipo === "nao" && vez.releu !== vez.unidades.length;
  if (acao.tipo === "voltar" || outraFoto) {
    const antes = voltar(r, onde);
    if (!antes) return { ...igual, sair: true };
    return com(outraFoto ? { vez: { ...antes.vez, releu: vez.unidades.length } } : antes);
  }
  if (etapa === "fim") {
    if (acao.tipo !== "acabar") return igual;
    const falta = !r.fechou && Object.keys(r.feitas).length > 0;
    return { ...igual, feito: {}, registros: falta ? [fecho(r, ctx)] : [] };
  }
  if (etapa === "de_novo") {
    if (acao.tipo === "sim") return com({ vez: novaVez(f) });
    return acao.tipo === "nao" ? com({ passo: null }) : igual;
  }
  const pronta = (feita) => ({ ...igual, ...fechar({ ...r, ultima: ctx.agora }, f, feita, ctx) });
  if (acao.tipo === "nao_tem") {
    const unidades = vez.unidades.slice(0, -1); // disse que eram três e só achou duas
    return pronta({ quantas: unidades.length, unidades });
  }
  if (etapa === "quantas") {
    if (acao.tipo === "mais") return com({ vez: { ...vez, pagina: vez.pagina + 1 } });
    return acao.tipo === "escolher" ? com({ vez: { ...vez, quantas: acao.valor } }) : igual;
  }
  const toque = RESPOSTA[`${etapa}/${acao.tipo}`]?.(acao, unidade);
  if (!toque) return igual;
  const unidades = [...vez.unidades.slice(0, -1), [...vez.unidades.at(-1), toque]];
  if (etapaDaUnidade(juntar(unidades.at(-1)))) return com({ vez: { ...vez, unidades } });
  return unidades.length < vez.quantas
    ? com({ vez: { ...vez, unidades: [...unidades, []] } })
    : pronta({ quantas: vez.quantas, unidades });
}

/** { pecas, ruins, sem_etiqueta } de tudo o que ficou pronto. */
export const resumoDosLaudos = (r) =>
  Object.values(r.feitas).reduce(
    (t, f) => ({
      pecas: t.pecas + f.quantas,
      ruins: t.ruins + f.ruins,
      sem_etiqueta: t.sem_etiqueta + f.sem_etiqueta,
    }),
    { pecas: 0, ruins: 0, sem_etiqueta: 0 }
  );

/**
 * Passou do prazo: as prontas já foram, e a que ficou no meio vai com o que já se viu dela. Refazendo uma pronta, vale a
 * pronta; menos quando a pronta era "não tem", tocado sem querer: aí o que já se viu da refeita vale mais.
 */
export function laudosPelaMetade(r, ctx) {
  const { f, vez } = laudoAgora(r, ctx);
  if (!f || r.feitas[f.id]?.quantas) return [];
  const unidades = vez.unidades.filter((toques) => juntar(toques).resposta);
  if (!unidades.length) return [];
  return fechar(r, f, { ...vez, unidades }, { ...ctx, agora: r.ultima }).registros;
}

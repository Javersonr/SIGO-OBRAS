// O guia do mês da concessionária, um item por vez, lugar por lugar. Cada RUIM vira aviso e vai na hora; as respostas
// ficam no celular até a última, e aí vai um registro só, com o guia inteiro.
import { agirNoDefeito, etapaDoDefeito, fecharDefeito, largado, novoDefeito } from "./defeito.js";
import { vale } from "./modelo.js";
import { munckComDefeito, problemasDoItem } from "./situacao.js";

export const novoGuia = ({ id, caminhao, pessoa, agora }) => ({
  tipo: "guia",
  id,
  caminhao_id: caminhao.id,
  feito_por: pessoa,
  inicio: agora,
  tecnico: null, // quem está junto; false: ninguém
  itens: {}, // a resposta de cada um, pela chave: "10.05"
  lugar: null, // null: na lista dos lugares
  passo: null, // o item para onde a pessoa voltou
  defeito: null,
  parou: null,
  recado: null,
  foi: false, // o guia já foi com a última resposta; falta a pessoa ver o vermelho ou o "Anotado" dela
});

/** Os lugares deste caminhão, cada um com os itens dele. Sem munck fica só o guia dos veículos, o Anexo 16. */
export function lugaresDoGuia({ modelo, caminhao }) {
  const itens = modelo.guia.itens
    .filter((i) => (i.anexo !== 10 || caminhao.tem_munck) && vale(caminhao, i.quando))
    .sort((a, b) => a.ordem - b.ordem);
  return modelo.guia.lugares
    .map((l) => ({ ...l, itens: itens.filter((i) => i.lugar === l.chave) }))
    .filter((l) => l.itens.length);
}

/** O que pede para mexer no munck espera, enquanto ele estiver com defeito. */
const espera = (item, { caminhao }) => Boolean(item.mexe) && munckComDefeito(caminhao);

const semResposta = (r, itens) => itens.filter((i) => !r.itens[i.chave]);

/** O que falta responder agora, e o que falta e fica para depois do conserto. */
export const faltamEm = (r, itens, ctx) => semResposta(r, itens).filter((i) => !espera(i, ctx));
export const esperamEm = (r, itens, ctx) => semResposta(r, itens).filter((i) => espera(i, ctx));

/** Os do guia inteiro, pelo modelo e pela ficha de agora. */
const itensDoGuia = (ctx) => lugaresDoGuia(ctx).flatMap((l) => l.itens);
export const faltamNoGuia = (r, ctx) => faltamEm(r, itensDoGuia(ctx), ctx).length;
export const esperamNoGuia = (r, ctx) => esperamEm(r, itensDoGuia(ctx), ctx).length;

/** O que saiu RUIM já foi para o gestor: não se responde de novo. Nem o que espera o conserto. */
const podeRever = (r, ctx) => (item) =>
  r.itens[item.chave]?.resposta !== "nao_conforme" && !espera(item, ctx);

/** Onde a pessoa está: { lista, lugar, item }. Sem `lugar`, é na lista dos lugares. */
export function guiaAgora(r, ctx) {
  const lista = lugaresDoGuia(ctx);
  const lugar = lista.find((l) => l.chave === r.lugar);
  const itens = lugar?.itens ?? [];
  // o defeito que ela está contando não some no meio, mesmo que o munck pare agora
  const passo = itens.find((i) => i.chave === r.passo && (r.defeito || !espera(i, ctx)));
  const item = passo ?? faltamEm(r, itens, ctx)[0];
  return item ? { lista, lugar, item } : { lista, lugar: null, item: null };
}

const ehTecnico = (r, { modelo }) => modelo.guia.tecnicos.some((t) => t.id === r.feito_por.id);

/** Só pergunta quem é o técnico se há algum cadastrado, e se não é ele mesmo que está com o celular. */
export const perguntaTecnico = (r, ctx) =>
  r.tecnico === null && ctx.modelo.guia.tecnicos.length > 0 && !ehTecnico(r, ctx);

/** Abre na primeira sem resposta. O lugar pronto abre no que ainda pode mudar; se não há nada, não abre. */
function abrir(r, lugar, ctx) {
  const item = faltamEm(r, lugar.itens, ctx)[0] ?? lugar.itens.find(podeRever(r, ctx));
  return item ? { ...r, lugar: lugar.chave, passo: item.chave } : r;
}

/** Guarda a resposta e segue: a próxima sem resposta ou, revendo um lugar pronto, a próxima que ainda pode mudar. */
function seguir(r, lugar, chave, resposta, ctx) {
  const itens = lugar?.itens ?? [];
  const novo = { ...r, itens: { ...r.itens, [chave]: resposta }, passo: null };
  if (faltamEm(novo, itens, ctx).length) return novo;
  const depois = itens.slice(itens.findIndex((i) => i.chave === chave) + 1);
  const seguinte = r.itens[chave] && depois.find(podeRever(novo, ctx));
  return seguinte ? { ...novo, passo: seguinte.chave } : { ...novo, lugar: null };
}

/** "Qual pneu?" ainda não foi respondido: vão os defeitos abertos de todos, e a escolha fica com os dela. */
function abrirDefeito(item, { caminhao, agora }) {
  const chaves = item.item ? [item.item] : item.qual.opcoes.map((o) => o.item);
  const defeito = novoDefeito({
    origem: "guia",
    chave: item.item,
    guia_item: item.chave,
    abertos: [...new Set(chaves)].flatMap((chave) => problemasDoItem(caminhao, chave)),
  });
  return { ...defeito, desde: agora }; // se ela largar no meio, é a hora em que viu
}

/** O defeito já contado vira a resposta do item, e o aviso dele vai na hora. */
function guardarDefeito(r, d, ctx) {
  const { item, registro, parou } = fecharDefeito(d, { ...ctx, feito_por: r.feito_por });
  const resposta = { ...item, resposta: "nao_conforme", em: ctx.agora, item: d.chave };
  return {
    r: {
      ...seguir(r, guiaAgora(r, ctx).lugar, d.guia_item, resposta, ctx),
      defeito: null,
      parou: parou ? { chave: d.chave, problema_id: item.problema_id } : null,
      recado: parou ? null : "anotado",
    },
    registros: [registro],
  };
}

const guardarLargado = (r, ctx) =>
  guardarDefeito(r, largado(r.defeito), { ...ctx, agora: r.defeito.desde });

function tocar(r, acao, ctx) {
  const com = (mudanca) => ({ r: { ...r, ...mudanca }, registros: [] });
  if (r.recado) return com(acao.tipo === "visto" ? { recado: null } : {});
  if (r.parou) return com(acao.tipo === "continuar" ? { parou: null } : {});
  if (r.defeito) {
    const d = agirNoDefeito(r.defeito, acao, ctx.modelo);
    return !d || etapaDoDefeito(d, ctx.modelo) ? com({ defeito: d }) : guardarDefeito(r, d, ctx);
  }

  const sair = acao.tipo === "voltar";
  if (perguntaTecnico(r, ctx))
    return { ...com(acao.tipo === "escolher" ? { tecnico: acao.valor ?? false } : {}), sair };
  const { lista, lugar, item } = guiaAgora(r, ctx);
  if (!lugar) {
    // saiu sem responder nada: pode ter tocado no nome errado, e a pergunta do técnico volta
    if (sair) return { ...com(Object.keys(r.itens).length ? {} : { tecnico: null }), sair };
    const escolhido = acao.tipo === "escolher" && lista.find((l) => l.chave === acao.valor);
    return com(escolhido ? abrir(r, escolhido, ctx) : {});
  }

  const responder = (resposta) =>
    com(seguir(r, lugar, item.chave, { resposta, em: ctx.agora }, ctx));
  if (acao.tipo === "bom") return responder("conforme");
  if (acao.tipo === "nao_tem" && item.nao_tem) return responder("nao_se_aplica");
  if (acao.tipo === "ruim") return com({ passo: item.chave, defeito: abrirDefeito(item, ctx) });
  if (acao.tipo !== "voltar") return com({});
  const antes = lugar.itens.slice(0, lugar.itens.indexOf(item)).filter(podeRever(r, ctx));
  return com(antes.length ? { passo: antes.at(-1).chave } : { passo: null, lugar: null });
}

/**
 * Um toque na tela. { r, registros, sair, feito }: `feito` = { ruins } quando acabou. A última resposta já leva o guia.
 * ctx: { modelo (com o `guia`), caminhao (visto), pessoa, agora, novoId, online }
 */
export function agirNoGuia(r, acao, ctx) {
  const { r: novo, registros, sair = false } = tocar(r, acao, ctx);
  return sair ? { r: novo, registros, sair, feito: null } : concluir(novo, registros, ctx);
}

/**
 * Respondeu tudo: o guia vai junto. O que espera o conserto do munck conta como falta. O guia que já foi não volta às
 * perguntas, mesmo que a ficha tenha ganhado itens.
 */
function concluir(novo, registros, ctx) {
  const falta =
    !novo.foi && (guiaAgora(novo, ctx).lugar || semResposta(novo, itensDoGuia(ctx)).length);
  if (novo.defeito || falta) return { r: novo, registros, sair: false, feito: null };
  const registro = registroDoGuia(novo, ctx);
  const ruins = registro.dados.itens.filter((i) => i.resposta === "nao_conforme").length;
  return {
    r: { ...novo, foi: true },
    registros: novo.foi ? registros : [...registros, registro],
    sair: false,
    feito: novo.parou || novo.recado ? null : { ruins },
  };
}

/** O guia que vai para o servidor: só o que foi respondido, e só do que o caminhão ainda tem. */
export function registroDoGuia(r, ctx) {
  const { guia } = ctx.modelo;
  const itens = lugaresDoGuia(ctx).flatMap((l) => l.itens);
  const respondidos = itens.flatMap(({ chave }) =>
    r.itens[chave] ? { chave, ...r.itens[chave] } : []
  );
  const terminado = respondidos.length === itens.length;
  const horas = respondidos.map((i) => i.em).sort();
  return {
    id: r.id,
    tipo: "guia",
    dados: {
      caminhao_id: r.caminhao_id,
      modelo_versao: guia.versao,
      terminado,
      inicio: r.inicio,
      fim: terminado ? horas.at(-1) : null,
      sem_internet: !ctx.online,
      tecnico_id: ehTecnico(r, ctx) ? r.feito_por.id : r.tecnico || null,
      feito_por: r.feito_por,
      itens: respondidos,
      arquivos: [],
    },
  };
}

/** O RUIM que ficou aberto de um dia para o outro: o aviso vai, e o guia continua. O que parou aparece no início. */
export function soltarDefeito(r, ctx) {
  const { r: novo, registros } = guardarLargado(r, ctx);
  return concluir({ ...novo, parou: null, recado: null }, registros, ctx);
}

/** Passou o mês: vai como "não terminado", com o que tem. O RUIM que ela largou no meio também vira aviso. */
export function guiaPelaMetade(r, ctx) {
  if (r.foi) return [];
  const { r: fim, registros } = r.defeito ? guardarLargado(r, ctx) : { r, registros: [] };
  const registro = registroDoGuia(fim, ctx);
  return registro.dados.itens.length ? [...registros, registro] : registros;
}

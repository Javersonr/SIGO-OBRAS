// O checklist do motorista e o de quem opera o munck: os passos, as respostas e o registro final. A foto do item sai no
// mesmo toque da resposta; no fim ficam só o KM do painel e o abastecimento.
import { consumo } from "./abastecimento.js";
import {
  agirNoDefeito,
  arquivo,
  etapaDoDefeito,
  fecharDefeito,
  largado,
  novoDefeito,
  semArquivo,
} from "./defeito.js";
import { agirNaLeitura, leituraPronta, lerDaFoto, novaLeitura, reabrir } from "./leitura.js";
import { itensDaParte, perguntaQuemOpera, temMunck } from "./modelo.js";
import { conferirKm } from "./numeros.js";
import { problemasDoItem } from "./situacao.js";
import { diaBrasilia } from "./tempo.js";

export const novoChecklist = ({ id, parte, caminhao, pessoa, agora }) => ({
  tipo: "checklist",
  id,
  parte,
  caminhao_id: caminhao.id,
  feito_por: pessoa,
  inicio: agora,
  opera_tambem: null,
  itens: {},
  fotos: {}, // de cada item: { id, sha256, tirada_em } ou { motivo }; `foi`: já viajou no registro do defeito
  mais: null, // false: não tem mais nada estragado
  km: novaLeitura(),
  tanque: null, // false: não abasteceu; ou { litros, encheu, visto }
  passo: null,
  refazer: null, // a foto que a pessoa quis tirar de novo: a chave do item, "km" ou "comprovante"
  defeito: null,
  parou: null,
  recado: null,
});

/** Só quem encheu o tanque tem conta: { rodou, gastou, media, estranha } ou null. */
export function contaDoTanque(r, { caminhao }, litros = r.tanque?.litros?.valor) {
  if (!r.tanque?.encheu) return null;
  return consumo(caminhao.abastecimento, { km: r.km.valor, litros });
}

/** Tudo o que falta e o que já foi respondido, na ordem da tela. */
export function passos(r, ctx) {
  const { modelo, caminhao, pessoa } = ctx;
  const motorista = r.parte === "motorista";
  const pergunta = motorista && perguntaQuemOpera(caminhao, pessoa.id);
  const itens = itensDaParte(modelo, caminhao, r.parte, pergunta && r.opera_tambem === true);
  const conta = contaDoTanque(r, ctx);
  return [
    ...(pergunta ? [{ id: "quem_opera" }] : []),
    ...itens.map((item) => ({ id: `item:${item.chave}`, item })),
    ...(motorista ? [{ id: "mais" }, { id: "km" }, { id: "abasteceu" }] : []),
    ...(r.tanque ? [{ id: "comprovante" }, { id: "encheu" }] : []),
    ...(conta && !conta.estranha ? [{ id: "media" }] : []),
    { id: "conferir" },
  ];
}

/** Os passos em que o número vem de uma foto. */
const LEITURAS = {
  km: {
    ler: (r) => r.km,
    por: (r, km) => ({ ...r, km }),
    estranho: (r, ctx) => (km) => conferirKm(km, ctx.caminhao.km_atual) !== "ok",
  },
  comprovante: {
    ler: (r) => r.tanque.litros,
    por: (r, litros) => ({ ...r, tanque: { ...r.tanque, litros } }),
    estranho: (r, ctx) => (litros) => Boolean(contaDoTanque(r, ctx, litros)?.estranha),
  },
};

export const leituraDo = (r, passo) => LEITURAS[passo.id]?.ler(r) ?? null;

function respondido(r, passo) {
  if (passo.id === "quem_opera") return r.opera_tambem !== null;
  if (passo.item) return Boolean(r.itens[passo.item.chave]);
  if (passo.id === "mais") return r.mais !== null;
  if (passo.id === "abasteceu") return r.tanque !== null;
  if (passo.id === "encheu") return r.tanque.encheu !== null;
  if (passo.id === "media") return r.tanque.visto;
  const leitura = leituraDo(r, passo);
  return Boolean(leitura) && leituraPronta(leitura);
}

/** O passo da tela: o que a pessoa escolheu (voltou para ele) ou o primeiro sem resposta. */
export function passoAtual(r, ctx) {
  const lista = passos(r, ctx);
  const indice = lista.findIndex((p) => p.id === r.passo);
  const atual = indice >= 0 ? indice : lista.findIndex((p) => !respondido(r, p));
  return { lista, indice: atual, passo: lista[atual] };
}

/** A resposta que já viajou não muda: ninguém altera o que o gestor já recebeu. */
export const respostaPresa = (r, passo) =>
  Boolean(passo.item) && Boolean(r.itens[passo.item.chave]?.problema_id);

/** { n, total } para a barra: os itens e as três perguntas do fim. null no começo e no quadro final. */
export function progresso(r, ctx) {
  const { lista, indice, passo } = passoAtual(r, ctx);
  const conta = (p) => p.item || ["mais", "km", "abasteceu"].includes(p.id);
  const n = lista.slice(0, indice + 1).filter(conta).length;
  return n && passo.id !== "conferir" ? { n, total: lista.filter(conta).length } : null;
}

const seguir = (r, mudanca = {}) => ({ ...r, ...mudanca, passo: null });
const comFoto = (r, chave, foto) => ({ ...r, fotos: { ...r.fotos, [chave]: foto } });

function responderItem(r, acao, passo, ctx) {
  const { chave } = passo.item;
  if (acao.tipo === "outra_foto" && passo.item.foto) return { ...r, refazer: chave };
  if (respostaPresa(r, passo)) {
    if (acao.tipo !== "continuar") return null;
    const { lista, indice } = passoAtual(r, ctx);
    const seguinte = lista.slice(indice + 1).find((p) => !respondido(r, p)) ?? lista.at(-1);
    return { ...r, passo: seguinte.id };
  }
  if (acao.tipo === "sem_foto") return comFoto(r, chave, { motivo: acao.motivo });
  const visto = acao.foto ? comFoto(r, chave, acao.foto) : r;
  const abertos = problemasDoItem(ctx.caminhao, chave);
  if (acao.tipo === "bom") {
    const jaAvisado = abertos.length ? { trocou: true, texto: "Já consertaram" } : {};
    return seguir(visto, { itens: { ...r.itens, [chave]: { resposta: "ok", ...jaAvisado } } });
  }
  if (acao.tipo === "ruim") {
    const defeito = novoDefeito({ origem: "checklist", chave, abertos, foto: visto.fotos[chave] });
    return { ...visto, passo: passo.id, defeito };
  }
  return null;
}

/** O defeito que não está em nenhuma pergunta: foto, o que é, e volta aqui até a pessoa dizer que acabou. */
function responderMais(r, acao) {
  if (acao.tipo === "nao") return seguir(r, { mais: false });
  if (acao.tipo !== "sim") return null;
  return { ...r, mais: null, passo: "mais", defeito: novoDefeito({ origem: "foto_dano" }) };
}

/** O defeito já contado entra no checklist, e o aviso dele vai na hora. */
function guardarDefeito(r, d, ctx) {
  const { item, registro, parou, foto_foi } = fecharDefeito(d, {
    ...ctx,
    feito_por: r.feito_por,
    checklist_id: r.id,
  });
  const { chave } = d;
  const novo = seguir(r, {
    defeito: null,
    itens: chave ? { ...r.itens, [chave]: item } : r.itens,
    parou: parou ? { chave, problema_id: item.problema_id } : null,
    recado: registro && !parou ? "anotado" : null,
  });
  return {
    r: foto_foi ? comFoto(novo, chave, { ...r.fotos[chave], foi: true }) : novo,
    registros: registro ? [registro] : [],
  };
}

/**
 * Com os litros e o "encheu" respondidos: conta que não fecha pergunta os litros mais uma vez, e sem conta a pessoa fica
 * sabendo por quê. A conta boa ganha uma tela só dela.
 */
function conferirTanque(r, ctx) {
  const { tanque } = r;
  if (!tanque || !leituraPronta(tanque.litros) || tanque.encheu === null) return r;
  const conta = contaDoTanque(r, ctx);
  if (conta && !conta.estranha) return r;
  if (conta && !tanque.litros.confirmada)
    return { ...r, tanque: { ...tanque, litros: reabrir(tanque.litros) } };
  return { ...r, recado: conta ? "gestor_confere" : "sem_media" };
}

function responderLeitura(r, acao, passo, ctx) {
  const { ler, por, estranho } = LEITURAS[passo.id];
  const leitura = agirNaLeitura(ler(r), acao, estranho(r, ctx), ctx);
  const novo = por({ ...r, passo: passo.id }, leitura);
  if (!leituraPronta(leitura)) return novo;
  const tanque = novo.tanque && { ...novo.tanque, visto: false }; // mudou o KM ou os litros: a média é outra
  return conferirTanque(seguir(novo, { tanque }), ctx);
}

function responderTanque(r, acao, passo, ctx) {
  if (passo.id === "media")
    return acao.tipo === "continuar" ? seguir(r, { tanque: { ...r.tanque, visto: true } }) : null;
  if (acao.tipo !== "sim" && acao.tipo !== "nao") return null;
  const sim = acao.tipo === "sim";
  if (passo.id === "encheu")
    return conferirTanque(seguir(r, { tanque: { ...r.tanque, encheu: sim, visto: false } }), ctx);
  const tanque = r.tanque || { litros: novaLeitura(), encheu: null, visto: false };
  return seguir(r, { tanque: sim && tanque });
}

/** A foto tirada de novo troca só a foto; a do painel e a do comprovante fazem ler o número outra vez. */
function refazerFoto(r, acao, ctx) {
  const chave = r.refazer;
  const novo = { ...r, refazer: null };
  if (acao.tipo === "voltar") return novo;
  if (acao.tipo === "foto" && LEITURAS[chave])
    return LEITURAS[chave].por({ ...novo, passo: chave }, lerDaFoto(acao.arquivo, ctx));
  if (acao.tipo === "foto") return comFoto(novo, chave, acao.arquivo);
  if (acao.tipo !== "sem_foto") return r;
  const fica = LEITURAS[chave] || r.fotos[chave]?.sha256; // não deu: vale a que já tinha
  return fica ? novo : comFoto(novo, chave, { motivo: acao.motivo });
}

function voltar(r, ctx) {
  const { lista, indice, passo } = passoAtual(r, ctx);
  const leitura = leituraDo(r, passo);
  const outraFoto = leitura && agirNaLeitura(leitura, { tipo: "voltar" });
  if (outraFoto) return LEITURAS[passo.id].por({ ...r, passo: passo.id }, outraFoto);
  if (indice <= 0) return null;
  const anterior = lista[indice - 1];
  const novo = { ...r, passo: anterior.id };
  const lida = leituraDo(r, anterior);
  return lida ? LEITURAS[anterior.id].por(novo, reabrir(lida)) : novo;
}

/**
 * Um toque na tela. { r, registros, sair }: `sair` = a seta de voltar na primeira pergunta (o rascunho fica guardado).
 * ctx: { modelo, caminhao (visto), pessoa, agora, novoId, online }
 */
export function agirNoChecklist(r, acao, ctx) {
  const igual = { r, registros: [], sair: false };
  if (acao.tipo === "visto") return { ...igual, r: { ...r, recado: null } };
  if (r.parou) return acao.tipo === "continuar" ? { ...igual, r: { ...r, parou: null } } : igual;
  if (r.refazer) return { ...igual, r: refazerFoto(r, acao, ctx) };

  if (r.defeito) {
    const d = agirNoDefeito(r.defeito, acao, ctx.modelo);
    if (!d || etapaDoDefeito(d, ctx.modelo)) return { ...igual, r: { ...r, defeito: d } };
    return { ...guardarDefeito(r, d, ctx), sair: false };
  }

  if (acao.tipo === "voltar") {
    const novo = voltar(r, ctx);
    return novo ? { ...igual, r: novo } : { ...igual, sair: true };
  }
  const { passo } = passoAtual(r, ctx);
  let novo = null;
  if (passo.id === "quem_opera" && (acao.tipo === "sim" || acao.tipo === "nao"))
    novo = seguir(r, { opera_tambem: acao.tipo === "sim" });
  else if (passo.item) novo = responderItem(r, acao, passo, ctx);
  else if (passo.id === "mais") novo = responderMais(r, acao);
  else if (LEITURAS[passo.id]) novo = responderLeitura(r, acao, passo, ctx);
  else if (passo.id !== "conferir") novo = responderTanque(r, acao, passo, ctx);
  else if (acao.tipo === "repetir_foto") novo = { ...r, refazer: acao.chave };
  return novo ? { ...igual, r: novo } : igual;
}

/**
 * As fotos que vão com o checklist, na ordem da tela: { chave, item?, leitura?, foto }. Sem `foto`: ainda não chegou
 * nela. A do item ruim já foi com o defeito.
 */
export const fotosDoChecklist = (r, ctx) =>
  passos(r, ctx).flatMap((p) => {
    if (p.item) {
      const foto = r.fotos[p.item.chave];
      return p.item.foto && !foto?.foi ? { chave: p.item.chave, item: p.item, foto } : [];
    }
    const leitura = leituraDo(r, p);
    if (!leitura) return [];
    const semFoto = leitura.sem_foto === null ? undefined : { motivo: leitura.sem_foto };
    return { chave: p.id, leitura, foto: leitura.foto ?? semFoto };
  });

const SEM_FOTO = "não tirou";

function dadosDoTanque(r, ctx) {
  if (!r.tanque) return {};
  const { litros, encheu } = r.tanque;
  const conta = contaDoTanque(r, ctx);
  return {
    abastecimento: {
      ...(litros.valor ? { litros: litros.valor } : {}),
      ...(litros.motivo ? { litros_motivo: litros.motivo } : {}),
      ...(encheu !== null ? { encheu } : {}),
      ...(conta && !conta.estranha ? { media: conta.media } : {}),
    },
  };
}

/** O registro que vai para o servidor. `resposta`: o que a tela disse; null no checklist que ficou pela metade. */
export function registroDoChecklist(r, ctx, resposta) {
  const { modelo, caminhao, agora, novoId, online } = ctx;
  const terminado = resposta !== null;
  const itens = [];
  const arquivos = [];
  for (const { item } of passos(r, ctx)) {
    if (!item) continue;
    const { arquivos: doItem = [], ...dado } = r.itens[item.chave] ?? { resposta: "sem_resposta" };
    itens.push({ chave: item.chave, ...dado });
    arquivos.push(...doItem);
  }
  for (const { chave, foto } of fotosDoChecklist(r, ctx)) {
    if (foto?.sha256) arquivos.push(arquivo(foto, chave, 1));
    else if (terminado || foto)
      arquivos.push(semArquivo(novoId, chave, 1, foto?.motivo ?? SEM_FOTO));
  }
  return {
    id: r.id,
    tipo: "checklist",
    dados: {
      caminhao_id: r.caminhao_id,
      parte: r.parte,
      modelo_versao: modelo.versao,
      terminado,
      ...(terminado ? { resposta, fim: agora } : {}),
      ...(r.km.valor ? { km: r.km.valor } : {}),
      ...(r.km.motivo ? { km_motivo: r.km.motivo } : {}),
      ...(r.km.confirmada ? { km_confirmada: true } : {}),
      ...dadosDoTanque(r, ctx),
      ...(temMunck(caminhao) && r.opera_tambem !== null ? { opera_tambem: r.opera_tambem } : {}),
      inicio: r.inicio,
      sem_internet: !online,
      feito_por: r.feito_por,
      itens,
      arquivos,
    },
  };
}

export const passouDoDia = (r, agora) => diaBrasilia(r.inicio) !== diaBrasilia(agora);

/** Ficou pela metade: vai como "não terminado", se a pessoa respondeu alguma coisa. Os registros, na ordem. */
export function checklistPelaMetade(r, ctx) {
  const { r: fim, registros } = r.defeito
    ? guardarDefeito(r, largado(r.defeito), ctx)
    : { r, registros: [] };
  const respondeu = [fim.itens, fim.fotos].some((x) => Object.keys(x).length) || fim.km.foto;
  return respondeu ? [...registros, registroDoChecklist(fim, ctx, null)] : registros;
}

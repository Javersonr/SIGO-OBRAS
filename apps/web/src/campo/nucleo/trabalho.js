// O trabalho em andamento, qualquer que seja: começar, tocar, acabar e o que ficou de ontem.
import { agirNoAviso, avisoPelaMetade, novoAviso } from "./aviso.js";
import { agirNoChecklist, checklistPelaMetade, novoChecklist } from "./checklist.js";
import { agirNoGuia, guiaPelaMetade, novoGuia } from "./guia.js";
import { diaBrasilia, mesBrasilia } from "./tempo.js";
import { agirNaVistoria, novaVistoria, vistoriaPelaMetade } from "./vistoria.js";

const VISTORIA_DE = { ferramentas: "caminhao", minhas: "eletricista" };

export function comecar(tarefa, dados) {
  if (tarefa === "aviso") return novoAviso(dados);
  if (tarefa === "guia") return novoGuia(dados);
  const de = VISTORIA_DE[tarefa];
  return de ? novaVistoria({ ...dados, de }) : novoChecklist({ ...dados, parte: tarefa });
}

const AGIR = {
  checklist: agirNoChecklist,
  vistoria: agirNaVistoria,
  aviso: agirNoAviso,
  guia: agirNoGuia,
};

/** Abriu de novo o que estava pela metade. No guia, quem estava sem técnico pode estar com um agora: pergunta outra vez. */
export const retomar = (r) => (r.tipo === "guia" && !r.tecnico ? { ...r, tecnico: null } : r);

/** { r, registros, sair, feito } */
export const agir = (r, acao, ctx) => ({ feito: null, ...AGIR[r.tipo](r, acao, ctx) });

/** O id de cada foto e áudio que o rascunho ainda usa. O resto pode sair do celular. */
export function arquivosDoRascunho(r) {
  const ids = new Set();
  const olhar = (valor) => {
    if (Array.isArray(valor)) valor.forEach(olhar);
    else if (valor && typeof valor === "object") {
      if (valor.sha256 && valor.id) ids.add(valor.id);
      Object.values(valor).forEach(olhar);
    }
  };
  olhar(r);
  return ids;
}

const FECHAR = {
  checklist: checklistPelaMetade,
  vistoria: vistoriaPelaMetade,
  aviso: avisoPelaMetade,
  guia: guiaPelaMetade,
};

/** Os registros de um rascunho que não vai continuar: o que já foi respondido vai como está, e o resto sai. */
export const fecharPelaMetade = (r, ctx) => FECHAR[r.tipo](r, ctx);

/** O guia pode continuar até o fim do mês, mesmo que o relógio do celular volte para trás; o resto, só no mesmo dia. */
export const passouDoPrazo = (r, agora) =>
  r.tipo === "guia"
    ? mesBrasilia(r.inicio) < mesBrasilia(agora)
    : diaBrasilia(r.inicio) !== diaBrasilia(agora);

/** No guia, o RUIM largado no meio não espera o fim do mês: vai no dia seguinte, como no checklist. */
export const largouRuim = (r, agora) =>
  r.tipo === "guia" && Boolean(r.defeito) && diaBrasilia(r.defeito.desde) < diaBrasilia(agora);

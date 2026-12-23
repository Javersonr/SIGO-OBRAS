// O trabalho em andamento, qualquer que seja: começar, tocar, acabar e o que ficou de ontem.
import { agirNoAviso, avisoPelaMetade, novoAviso } from "./aviso.js";
import { agirNoChecklist, checklistPelaMetade, novoChecklist, passouDoDia } from "./checklist.js";
import { agirNaVistoria, novaVistoria, vistoriaPelaMetade } from "./vistoria.js";

const VISTORIA_DE = { ferramentas: "caminhao", minhas: "eletricista" };

export function comecar(tarefa, dados) {
  if (tarefa === "aviso") return novoAviso(dados);
  const de = VISTORIA_DE[tarefa];
  return de ? novaVistoria({ ...dados, de }) : novoChecklist({ ...dados, parte: tarefa });
}

const AGIR = { checklist: agirNoChecklist, vistoria: agirNaVistoria, aviso: agirNoAviso };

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
};

/** Os registros de um rascunho que não vai continuar: o que já foi respondido vai como está, e o resto sai. */
export const fecharPelaMetade = (r, ctx) => FECHAR[r.tipo](r, ctx);

export { passouDoDia };

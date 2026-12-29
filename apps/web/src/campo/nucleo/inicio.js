// A tela de início: o caminhão da pessoa, o que está parado, o que falta fazer hoje e o guia do mês.
import { esperamNoGuia, faltamNoGuia } from "./guia.js";
import { comLaudo, ESTOQUE, laudosQueFaltam } from "./laudos.js";
import { confereEstoque, ehEletricista, fazOGuia, nomeDaArea, tarefasDaPessoa } from "./modelo.js";
import { AREAS, oQueParou } from "./situacao.js";
import { DEPOIS_DO_CONSERTO, defeitoCurto, faltam, primeiroNome } from "./textos.js";
import { diaBrasilia, diaCurto, horaCurta, ultimoDiaDoMes } from "./tempo.js";
import { ferramentasDa } from "./vistoria.js";

/** Os caminhões em que a pessoa trabalha; se não está em nenhum, todos. */
export function caminhoesDaPessoa(caminhoes, pessoaId) {
  const dela = caminhoes.filter((c) => c.equipe?.some((p) => p.id === pessoaId));
  return dela.length ? dela : caminhoes;
}

/** A última vistoria que o eletricista fez hoje das ferramentas dele, em qualquer caminhão. */
const minhaDeHoje = (caminhoes, pessoaId) =>
  caminhoes
    .flatMap((c) => c.hoje?.eletricistas ?? [])
    .filter((v) => v.funcionario_id === pessoaId)
    .sort((a, b) => Date.parse(b.em) - Date.parse(a.em))[0];

const TAREFA = {
  motorista: {
    rotulo: () => "CONFERIR O CAMINHÃO",
    desenho: "inicio:caminhao",
    ehDela: (r) => r.parte === "motorista",
    feito: ({ visto }) => visto.hoje?.motorista,
  },
  operador: {
    rotulo: (caminhao) => `CONFERIR O ${nomeDaArea(caminhao, "munck").toUpperCase()}`,
    desenho: "inicio:munck",
    ehDela: (r) => r.parte === "operador",
    feito: ({ visto }) => visto.hoje?.munck,
  },
  ferramentas: {
    rotulo: () => "FERRAMENTAS DO CAMINHÃO",
    desenho: "inicio:ferramentas",
    ehDela: (r) => r.de === "caminhao",
    feito: ({ visto }) => visto.hoje?.ferramentas,
  },
  minhas: {
    rotulo: () => "MINHAS FERRAMENTAS",
    desenho: "inicio:minhas",
    ehDela: (r) => r.de === "eletricista",
    feito: ({ caminhoes, pessoa }) => minhaDeHoje(caminhoes, pessoa.id),
  },
  guia: { ehDela: (r) => r.tipo === "guia" },
  laudos: { ehDela: (r) => r.tipo === "laudos" },
};

/** O rascunho desta pessoa, nesta tarefa. As ferramentas dela vão junto quando ela troca de caminhão. */
export const rascunhoDa = (rascunhos, tarefa, caminhaoId, pessoa) =>
  rascunhos.find(
    (r) =>
      r.feito_por.cpf === pessoa.cpf &&
      TAREFA[tarefa].ehDela(r) &&
      (tarefa === "minhas" || r.caminhao_id === caminhaoId)
  ) ?? null;

/** O ESTOQUE aparece junto com os caminhões para esta pessoa? */
export const temEstoque = ({ ferramentas, caminhoes }, pessoaId) =>
  comLaudo({ ferramentas, caminhao: ESTOQUE }).length > 0 && confereEstoque(caminhoes, pessoaId);

/** Quem confere as ferramentas confere também os laudos: do caminhão ou do estoque. */
const temLaudos = (pessoa, { visto, ferramentas }) =>
  comLaudo({ ferramentas, caminhao: visto }).length > 0 &&
  (visto.id === ESTOQUE.id || tarefasDaPessoa(visto, pessoa.id).includes("ferramentas"));

/** Sem ferramenta marcada no escritório, a tarefa não aparece. No estoque não há as de todo dia. */
function tarefasDa(pessoa, { visto, caminhoes, ferramentas }) {
  if (visto.id === ESTOQUE.id) return [];
  const tem = (de) => ferramentasDa(de, { ferramentas, caminhao: visto }).length > 0;
  const tarefas = tarefasDaPessoa(visto, pessoa.id).filter(
    (t) => t !== "ferramentas" || tem("caminhao")
  );
  const minhas = ehEletricista(caminhoes, pessoa.id) && tem("eletricista");
  return minhas ? [...tarefas, "minhas"] : tarefas;
}

/** " por Pedro", quando não foi a própria pessoa. */
const porQuem = (feito, pessoa) =>
  feito?.por && feito.por !== pessoa.nome ? ` por ${primeiroNome(feito.por)}` : "";

const PERTO_DO_FIM = 7; // dias

/** O guia do mês é um só: feito por um, está feito para todos. Longe do fim do mês, o que não começou não chama. */
function tarefaDoGuia({ visto, guia, pessoa, rascunhos, agora }) {
  const cartao = { tarefa: "guia", rotulo: "GUIA DO MÊS", desenho: "inicio:guia" };
  if (visto.guia) {
    const dia = Number(diaBrasilia(visto.guia.em).slice(8));
    const detalhe = `Feito dia ${dia}${porQuem(visto.guia, pessoa)}`;
    return { ...cartao, estado: "feito", detalhe };
  }
  const r = rascunhoDa(rascunhos, "guia", visto.id, pessoa);
  if (r) {
    const ctx = { modelo: { guia }, caminhao: visto };
    const n = faltamNoGuia(r, ctx);
    if (n || !esperamNoGuia(r, ctx)) return { ...cartao, estado: "continuar", falta: faltam(n) };
    return { ...cartao, estado: "esperar", falta: DEPOIS_DO_CONSERTO, espera: true };
  }
  const hoje = diaBrasilia(agora);
  const ultimo = ultimoDiaDoMes(hoje);
  const espera = ultimo - Number(hoje.slice(8)) > PERTO_DO_FIM;
  return { ...cartao, estado: "fazer", falta: `Até o dia ${ultimo}`, espera };
}

const MES_MS = 30 * 24 * 3600 * 1000;

/** Não é de todo dia: feita uma vez, vale por um mês. No caminhão ela espera; no estoque é a única. */
function tarefaDosLaudos({ visto, ferramentas, pessoa, rascunhos, agora }) {
  const cartao = {
    tarefa: "laudos",
    rotulo: "FERRAMENTAS COM LAUDO",
    desenho: "inicio:laudos",
    espera: visto.id !== ESTOQUE.id,
  };
  const r = rascunhoDa(rascunhos, "laudos", visto.id, pessoa);
  if (r) {
    const n = laudosQueFaltam(r, { ferramentas, caminhao: visto });
    return { ...cartao, estado: "continuar", ...(n ? { falta: faltam(n) } : {}) };
  }
  const feito = visto.laudos;
  if (!feito || new Date(agora) - new Date(feito.em) > MES_MS)
    return { ...cartao, estado: "fazer" };
  const detalhe = `Feito dia ${diaCurto(feito.em)}${porQuem(feito, pessoa)}`;
  return { ...cartao, estado: "feito", detalhe };
}

/**
 * `visto`: o caminhão de agora; `caminhoes`: todos, também vistos; `ferramentas` e `guia`: os da base. Com os guias
 * ligados, o do mês vem depois das tarefas do dia e dos laudos. `falta`: quanto falta, ou até quando.
 */
export function tarefasDeHoje({ visto, caminhoes, ferramentas, guia, pessoa, rascunhos, agora }) {
  const doDia = tarefasDa(pessoa, { visto, caminhoes, ferramentas }).map((tarefa) => {
    const feito = TAREFA[tarefa].feito({ visto, caminhoes, pessoa });
    const estado = rascunhoDa(rascunhos, tarefa, visto.id, pessoa)
      ? "continuar"
      : feito
        ? "feito"
        : "fazer";
    return {
      tarefa,
      rotulo: TAREFA[tarefa].rotulo(visto),
      desenho: TAREFA[tarefa].desenho,
      estado,
      detalhe:
        estado === "feito" ? `Feito às ${horaCurta(feito.em)}${porQuem(feito, pessoa)}` : null,
    };
  });
  const laudos = temLaudos(pessoa, { visto, ferramentas });
  const doMes = guia && visto.id !== ESTOQUE.id && fazOGuia(visto, pessoa.id);
  return [
    ...doDia,
    ...(laudos ? [tarefaDosLaudos({ visto, ferramentas, pessoa, rascunhos, agora })] : []),
    ...(doMes ? [tarefaDoGuia({ visto, guia, pessoa, rascunhos, agora })] : []),
  ];
}

/** A que fica escura: a primeira que falta. */
export const proximaTarefa = (tarefas) => tarefas.find((t) => t.estado !== "feito" && !t.espera);

const CABEM = 2; // defeitos escritos nas faixas: com mais, a tarefa do dia sairia da tela

/** O que está parado agora, uma faixa por área. Com muitos defeitos, só o nome dela: o toque abre a tela com eles. */
export function paradasDeHoje(visto) {
  const paradas = AREAS.filter((area) => visto.parado[area]).map((area) => ({
    area,
    titulo: `${nomeDaArea(visto, area).toUpperCase()} ${area.startsWith("escada") ? "PARADA" : "PARADO"}`,
    linhas: oQueParou(visto, area).map(defeitoCurto),
  }));
  const muitos = paradas.flatMap((p) => p.linhas).length > CABEM;
  return muitos ? paradas.map((p) => ({ ...p, linhas: [] })) : paradas;
}

// A tela de início: o caminhão da pessoa, o que está parado e o que falta fazer hoje.
import { ehEletricista, nomeDaArea, tarefasDaPessoa } from "./modelo.js";
import { oQueParou } from "./situacao.js";
import { defeitoCurto, primeiroNome } from "./textos.js";
import { horaCurta } from "./tempo.js";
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
};

/** O rascunho desta pessoa, nesta tarefa. As ferramentas dela vão junto quando ela troca de caminhão. */
export const rascunhoDa = (rascunhos, tarefa, caminhaoId, pessoa) =>
  rascunhos.find(
    (r) =>
      r.feito_por.cpf === pessoa.cpf &&
      TAREFA[tarefa].ehDela(r) &&
      (tarefa === "minhas" || r.caminhao_id === caminhaoId)
  ) ?? null;

/** Sem ferramenta marcada no escritório, a tarefa não aparece. */
function tarefasDa(pessoa, { visto, caminhoes, ferramentas }) {
  const tem = (de) => ferramentasDa(de, { ferramentas, caminhao: visto }).length > 0;
  const tarefas = tarefasDaPessoa(visto, pessoa.id).filter(
    (t) => t !== "ferramentas" || tem("caminhao")
  );
  const minhas = ehEletricista(caminhoes, pessoa.id) && tem("eletricista");
  return minhas ? [...tarefas, "minhas"] : tarefas;
}

/** `visto`: o caminhão de agora; `caminhoes`: todos, também vistos; `ferramentas`: as da base. */
export function tarefasDeHoje({ visto, caminhoes, ferramentas, pessoa, rascunhos }) {
  return tarefasDa(pessoa, { visto, caminhoes, ferramentas }).map((tarefa) => {
    const feito = TAREFA[tarefa].feito({ visto, caminhoes, pessoa });
    const estado = rascunhoDa(rascunhos, tarefa, visto.id, pessoa)
      ? "continuar"
      : feito
        ? "feito"
        : "fazer";
    const quem = feito?.por && feito.por !== pessoa.nome ? ` por ${primeiroNome(feito.por)}` : "";
    return {
      tarefa,
      rotulo: TAREFA[tarefa].rotulo(visto),
      desenho: TAREFA[tarefa].desenho,
      estado,
      detalhe: estado === "feito" ? `Feito às ${horaCurta(feito.em)}${quem}` : null,
    };
  });
}

/** O que está parado agora, uma faixa por área. */
export const paradasDeHoje = (visto) =>
  ["caminhao", "munck", "escada"]
    .filter((area) => visto.parado[area])
    .map((area) => ({
      area,
      titulo: `${nomeDaArea(visto, area).toUpperCase()} ${area === "escada" ? "PARADA" : "PARADO"}`,
      linhas: oQueParou(visto, area).map(defeitoCurto),
    }));

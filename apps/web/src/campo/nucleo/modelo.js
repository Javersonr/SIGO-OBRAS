// O que o checklist pergunta para cada caminhão. O modelo vem do banco (cam_checklist_modelo).

/** Condição que esta página não conhece (modelo mais novo): melhor perguntar do que calar. */
export function vale(caminhao, quando) {
  if (quando === "munck_ou_cesto") return Boolean(caminhao.tem_munck || caminhao.tem_cesto);
  if (quando === "tacografo") return Boolean(caminhao.tem_tacografo);
  if (quando === "escada") return Boolean(caminhao.tem_escada);
  if (quando === "banheiro") return Boolean(caminhao.tem_banheiro);
  return true;
}

export const temMunck = (caminhao) => vale(caminhao, "munck_ou_cesto");

/** Quem dirige e também opera confere o munck antes: depois de testar, guarda o braço e confere se ficou guardado. */
export function itensDaParte(modelo, caminhao, parte, operaTambem) {
  const valem = modelo.itens.filter((i) => vale(caminhao, i.quando));
  const munck = valem.filter((i) => i.grupo === "munck");
  if (parte === "operador") return munck;
  const resto = valem.filter((i) => i.grupo !== "munck");
  return operaTambem ? [...munck, ...resto] : resto;
}

/** O item do checklist; null para "outra coisa" (dano). */
export const itemDoModelo = (modelo, chave) => modelo.itens.find((i) => i.chave === chave) ?? null;

/** Este defeito impede o uso? A mesma regra de _cam_problema_criar (0196), que refaz a conta. */
export const impede = (item, { da_para_usar, noite_ou_chuva } = {}) =>
  Boolean(item?.para) || da_para_usar === false || noite_ou_chuva === true;

export const nomeDaArea = (caminhao, area) => {
  if (area === "escada") return "escada";
  if (area !== "munck") return "caminhão";
  return caminhao.tem_munck ? "munck" : "cesto";
};

const papeisDe = (caminhao, pessoaId) =>
  caminhao.equipe?.find((p) => p.id === pessoaId)?.papeis ?? [];

const alguem = (caminhao, ...papeis) =>
  Boolean(caminhao.equipe?.some((p) => p.papeis.some((x) => papeis.includes(x))));

/** Só pergunta quem opera a quem pode responder "eu": quem opera, ou quando a lista não tem ninguém que opere. */
export const perguntaQuemOpera = (caminhao, pessoaId) =>
  temMunck(caminhao) &&
  (papeisDe(caminhao, pessoaId).includes("opera") || !alguem(caminhao, "opera"));

const DA_TURMA = ["turma", "encarregado", "eletricista"];

/** O eletricista confere as ferramentas dele em qualquer caminhão em que esteja hoje. */
export const ehEletricista = (caminhoes, pessoaId) =>
  caminhoes.some((c) => papeisDe(c, pessoaId).includes("eletricista"));

/** As tarefas da pessoa neste caminhão, na ordem da tela de início. Quem não está na lista pode fazer todas. */
export function tarefasDaPessoa(caminhao, pessoaId) {
  const papeis = papeisDe(caminhao, pessoaId);
  const munck = temMunck(caminhao);
  if (!papeis.length) return ["motorista", munck && "operador", "ferramentas"].filter(Boolean);
  const feito = caminhao.hoje ?? {};
  return [
    papeis.includes("dirige") && "motorista",
    // quem dirige e opera já confere o munck no próprio checklist; o botão só volta se ele disse "outra pessoa"
    munck &&
      papeis.includes("opera") &&
      (!papeis.includes("dirige") || (feito.motorista && !feito.motorista.opera_tambem)) &&
      "operador",
    (papeis.some((p) => DA_TURMA.includes(p)) || !alguem(caminhao, ...DA_TURMA)) && "ferramentas",
  ].filter(Boolean);
}

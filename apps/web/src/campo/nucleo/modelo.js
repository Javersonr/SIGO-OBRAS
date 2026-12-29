// O que se pergunta de cada caminhão. O modelo do checklist vem do banco (cam_checklist_modelo); o dos guias do mês vai
// junto com ele, em `guia`, e só existe com os guias ligados (cam_guia_modelo).

/** Condição que esta página não conhece (modelo mais novo): melhor perguntar do que calar. */
export function vale(caminhao, quando) {
  if (quando === "munck_ou_cesto") return Boolean(caminhao.tem_munck || caminhao.tem_cesto);
  if (quando === "tacografo") return Boolean(caminhao.tem_tacografo);
  if (quando === "escada") return Boolean(caminhao.tem_escada);
  if (quando === "banheiro") return Boolean(caminhao.tem_banheiro);
  if (quando === "cabine") return Boolean(caminhao.tem_cabine);
  if (quando === "controle_remoto") return caminhao.tem_controle_remoto !== false; // ninguém disse: pergunta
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

/** O item do guia do mês, pelo número dele: "10.05". */
export const itemDoGuia = (modelo, chave) =>
  modelo.guia?.itens.find((i) => i.chave === chave) ?? null;

/** O item do checklist, ou o do guia quando a chave é "guia:10.05"; null para "outra coisa" (dano). */
export const itemDoModelo = (modelo, chave) =>
  chave?.startsWith("guia:")
    ? itemDoGuia(modelo, chave.slice(5))
    : (modelo.itens.find((i) => i.chave === chave) ?? null);

/** Este defeito impede o uso? A mesma regra de _cam_problema_criar (0196), que refaz a conta. */
export const impede = (item, { da_para_usar, noite_ou_chuva } = {}) =>
  Boolean(item?.para) || da_para_usar === false || noite_ou_chuva === true;

export const nomeDaArea = (caminhao, area) => {
  if (area === "escada") return "escada";
  if (area === "escada_mao") return "escada de mão";
  if (area === "cesto") return "cesto";
  if (area !== "munck") return "caminhão";
  return caminhao.tem_munck ? "munck" : "cesto";
};

const papeisDe = (caminhao, pessoaId) =>
  caminhao.equipe?.find((p) => p.id === pessoaId)?.papeis ?? [];

const temPapel = (papeis, lista) => papeis.some((p) => lista.includes(p));

const alguem = (caminhao, lista) =>
  Boolean(caminhao.equipe?.some((p) => temPapel(p.papeis, lista)));

// quem faz o quê. Os três primeiros da empresa conferem tudo, em qualquer caminhão; o almoxarife, só as ferramentas
const DO_CAMINHAO = ["dirige", "encarregado", "tecnico", "engenheiro", "supervisor"];
const DAS_FERRAMENTAS = ["tecnico", "engenheiro", "supervisor", "almoxarife"];
const DA_TURMA = ["turma", "encarregado", "eletricista"];

/** Quem não está em lista nenhuma é motorista emprestado: também confere. */
const confereCaminhao = (papeis) => !papeis.length || temPapel(papeis, DO_CAMINHAO);

/** Sem ninguém da empresa cadastrado para isso, conferem os da turma; sem turma, todos. */
function confereFerramentas(caminhao, papeis) {
  if (alguem(caminhao, DAS_FERRAMENTAS)) return temPapel(papeis, DAS_FERRAMENTAS);
  return !papeis.length || temPapel(papeis, DA_TURMA) || !alguem(caminhao, DA_TURMA);
}

/** O estoque não é de caminhão nenhum: é de quem confere ferramenta em algum deles. */
export const confereEstoque = (caminhoes, pessoaId) =>
  !caminhoes.some((c) => alguem(c, DAS_FERRAMENTAS)) ||
  caminhoes.some((c) => temPapel(papeisDe(c, pessoaId), DAS_FERRAMENTAS));

/** "Quem vai operar o munck hoje?" aparece para todos que podem conferir o munck. */
export const perguntaQuemOpera = (caminhao, pessoaId) =>
  temMunck(caminhao) && confereCaminhao(papeisDe(caminhao, pessoaId));

/** O guia do mês é de quem confere o caminhão ou o munck; se não há ninguém com esses papéis, é de todos. */
export function fazOGuia(caminhao, pessoaId) {
  const conferem = [...DO_CAMINHAO, "opera"];
  const papeis = papeisDe(caminhao, pessoaId);
  return !papeis.length || temPapel(papeis, conferem) || !alguem(caminhao, conferem);
}

/** O eletricista confere as ferramentas dele em qualquer caminhão em que esteja hoje. */
export const ehEletricista = (caminhoes, pessoaId) =>
  caminhoes.some((c) => papeisDe(c, pessoaId).includes("eletricista"));

/** As tarefas da pessoa neste caminhão, na ordem da tela de início. */
export function tarefasDaPessoa(caminhao, pessoaId) {
  const papeis = papeisDe(caminhao, pessoaId);
  const confere = confereCaminhao(papeis);
  // na lista e confere o caminhão: o munck já vai no mesmo checklist, e o botão só volta se ele disse "outra pessoa"
  const { motorista } = caminhao.hoje ?? {};
  const depois = Boolean(motorista) && !motorista.opera_tambem;
  const munck = !papeis.length || (confere ? depois : papeis.includes("opera"));
  return [
    confere && "motorista",
    temMunck(caminhao) && munck && "operador",
    confereFerramentas(caminhao, papeis) && "ferramentas",
  ].filter(Boolean);
}

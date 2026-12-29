// As frases da página. Curtas: quem lê pouco se guia pelo desenho.
export const primeiroNome = (nome) =>
  String(nome ?? "")
    .trim()
    .split(/\s+/)[0] ?? "";

const NAO_USE = {
  caminhao: "NÃO SAIA",
  munck: "NÃO USE O MUNCK",
  cesto: "NÃO USE O CESTO",
  escada: "NÃO USE A ESCADA",
  escada_mao: "SEPARE A ESCADA DE MÃO. NÃO USE",
};

export function naoUse(caminhao, area) {
  if (area !== "munck" || !caminhao.tem_cesto) return NAO_USE[area];
  return caminhao.tem_munck ? "NÃO USE O MUNCK NEM O CESTO" : "NÃO USE O CESTO";
}

/**
 * "Pneus e porcas: Careca". O defeito do guia já traz o nome dele, mais certeiro que o do checklist: "Soldas do munck:
 * Trinca na solda". Menos o do pneu, que só diz qual é. O laudo a que faltam testes vem com o nome de todos eles.
 */
export function defeitoCurto({ titulo, texto, origem, item }) {
  if (!texto) return titulo;
  if (texto.startsWith("Não traz: ")) return `${titulo}: Faltam testes`;
  const [nome, ...resto] = texto.split(": ");
  if (resto.length && titulo.toLowerCase().endsWith(nome.toLowerCase()))
    return `${titulo}: ${resto.join(": ")}`;
  const jaTemNome = origem === "guia" && !item?.startsWith("guia:");
  return jaTemNome ? texto : `${titulo}: ${texto}`;
}

export const faltam = (n) => (n === 1 ? "Falta 1" : `Faltam ${n}`);

/** O que só dá para olhar mexendo no munck, e ele está com defeito. */
export const DEPOIS_DO_CONSERTO = "Depois do conserto";

export const ESCURO = "Está escuro";
export const CAMERA_NAO_ABRE = "A câmera não abre";

export const SEM_FOTO = [
  { valor: ESCURO, desenho: "escuro" },
  { valor: "Não dá para chegar perto", desenho: "longe" },
  { valor: "Não tem", desenho: "nao_tem" },
];

/** Da que a pessoa já disse que está ruim. */
export const SEM_FOTO_DA_RUIM = [
  ...SEM_FOTO.slice(0, 2),
  { valor: CAMERA_NAO_ABRE, desenho: "sem_camera" },
];

/** Não estar lá não é motivo para ficar sem foto: já é a resposta, FALTA. */
export const SEM_FOTO_DA_FERRAMENTA = [
  { valor: "Não está aqui", desenho: "ferramenta:falta", acao: { tipo: "nao_esta" } },
  ...SEM_FOTO_DA_RUIM,
];

export const SEM_COMPROVANTE = [
  { valor: "Não tenho o comprovante", desenho: "sem_comprovante" },
  { valor: ESCURO, desenho: "escuro" },
];

/** Por que não entrou, dito para quem está com o celular na mão: [o que houve, o que fazer]. */
export const RECUSA = {
  nao_existe: ["Este link não vale mais", "Peça o link no escritório."],
  nao_achei: [
    "Não achei você no cadastro",
    "Confira o CPF. Se estiver certo, fale com o escritório.",
  ],
  pessoa_inativa: ["O seu cadastro está parado", "Fale com o escritório."],
  desligado: ["O checklist ainda não está ligado", "Fale com o escritório."],
  limite: ["Muitas tentativas", "Espere um pouco e tente de novo."],
  sem_sinal: ["Procure um lugar com internet", "Só na primeira vez deste celular."],
};

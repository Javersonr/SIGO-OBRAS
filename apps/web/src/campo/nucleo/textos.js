// As frases da página. Curtas: quem lê pouco se guia pelo desenho.
export const primeiroNome = (nome) =>
  String(nome ?? "")
    .trim()
    .split(/\s+/)[0] ?? "";

const NAO_USE = { caminhao: "NÃO SAIA", munck: "NÃO USE O MUNCK", escada: "NÃO USE A ESCADA" };

export function naoUse(caminhao, area) {
  if (area !== "munck" || !caminhao.tem_cesto) return NAO_USE[area];
  return caminhao.tem_munck ? "NÃO USE O MUNCK NEM O CESTO" : "NÃO USE O CESTO";
}

/** "Pneus e porcas: Careca" */
export const defeitoCurto = (p) => (p.texto ? `${p.titulo}: ${p.texto}` : p.titulo);

export const SEM_FOTO = [
  { valor: "Está escuro", desenho: "escuro" },
  { valor: "Não dá para chegar perto", desenho: "longe" },
  { valor: "Não tem", desenho: "nao_tem" },
];

export const SEM_FOTO_DA_FERRAMENTA = SEM_FOTO.slice(0, 2); // "não tem" aqui é a resposta FALTA

export const SEM_COMPROVANTE = [
  { valor: "Não tenho o comprovante", desenho: "sem_comprovante" },
  { valor: "Está escuro", desenho: "escuro" },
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

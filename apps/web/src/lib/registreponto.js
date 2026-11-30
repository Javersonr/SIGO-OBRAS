// Integração com o Registre Ponto (RH): textos e conferências da tela. Puro: não importa o sigoClient.

/** Formato da chave gerada no Registre Ponto (Empresa → Integração com o SIGO Obras). */
export function chaveRegistrePontoValida(texto) {
  return typeof texto === "string" && /^rps_[0-9a-f]{48}$/.test(texto.trim());
}

// [campo das contagens, singular, plural], na ordem em que o RH lê: o que entrou, o que mudou, o que ficou de fora.
const PARTES = [
  ["criados", "ficha criada no ponto", "fichas criadas no ponto"],
  ["vinculados", "ligado a ficha que já existia", "ligados a fichas que já existiam"],
  ["atualizados", "atualizado", "atualizados"],
  ["desativados", "desativado", "desativados"],
  ["reativados", "reativado", "reativados"],
  ["inalterados", "já estava igual no ponto", "já estavam iguais no ponto"],
  ["ignorados", "desligado sem ficha ativa no ponto", "desligados sem ficha ativa no ponto"],
  ["ambiguos", "com fichas repetidas no ponto", "com fichas repetidas no ponto"],
  [
    "divergentes",
    "com status diferente no ponto e no SIGO",
    "com status diferente no ponto e no SIGO",
  ],
  ["erros", "com erro", "com erro"],
  // sem CPF válido, sem nome ou com o CPF repetido em outro cadastro ativo: não saem do SIGO
  ["sem_dados", "com cadastro a corrigir no SIGO", "com cadastro a corrigir no SIGO"],
];

/** Contagens da última sincronização em frases curtas; zero não aparece. */
export function resumoDaSincronizacao(contagens) {
  if (!contagens || typeof contagens !== "object") return [];
  const n = (campo) => Number(contagens[campo]) || 0;
  const partes = [];
  if (n("enviados") > 0)
    partes.push(`${n("enviados")} ${n("enviados") === 1 ? "enviado" : "enviados"}`);
  for (const [campo, um, varios] of PARTES) {
    if (n(campo) > 0) partes.push(`${n(campo)} ${n(campo) === 1 ? um : varios}`);
  }
  if (n("enviados") === 0 && partes.length === 0) {
    return [n("iguais") > 0 ? "nada mudou desde o último envio" : "nenhum funcionário para enviar"];
  }
  if (n("enviados") > 0 && n("iguais") > 0) partes.push(`${n("iguais")} sem mudança`);
  return partes;
}

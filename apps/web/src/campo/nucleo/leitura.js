// Um número que está numa foto: o KM do painel ou os litros do comprovante. Tira a foto, a IA lê quando há sinal, e a
// pessoa confirma ou digita.

export const novaLeitura = () => ({
  foto: null,
  sem_foto: null,
  digitando: false,
  duvida: null,
  valor: null,
  confirmada: false,
  motivo: null,
});

export const leituraPronta = (l) => l.valor !== null || l.motivo !== null;

/** foto, lendo, e_este, digitar, ou null (pronta). */
export function etapaDaLeitura(l) {
  if (leituraPronta(l)) return null;
  if (!l.foto && l.sem_foto === null) return "foto";
  if (l.duvida !== null) return "e_este";
  return l.foto && !l.digitando ? "lendo" : "digitar";
}

/** Sem sinal na hora da foto, a pessoa digita; se o sinal voltar no meio, a tela não muda debaixo do dedo dela. */
export const lerDaFoto = (foto, { online }) => ({ ...novaLeitura(), foto, digitando: !online });

/** A pessoa voltou para um número já respondido: a tela mostra de novo e pergunta se é este. */
export const reabrir = (l) => ({
  ...l,
  duvida: l.valor,
  valor: null,
  motivo: null,
  confirmada: false,
  digitando: true,
});

/** `estranho(numero)`: pede confirmação até do que a pessoa digitou. null quando "voltar" sai da foto. */
export function agirNaLeitura(l, acao, estranho, ctx) {
  switch (acao.tipo) {
    case "voltar":
      return l.foto || l.sem_foto !== null ? novaLeitura() : null;
    case "foto":
      return lerDaFoto(acao.arquivo, ctx);
    case "sem_foto":
      return { ...novaLeitura(), sem_foto: acao.motivo };
    case "numero_lido":
      return acao.numero ? { ...l, duvida: acao.numero } : { ...l, digitando: true };
    case "numero_digitado":
      return estranho(acao.numero)
        ? { ...l, digitando: true, duvida: acao.numero }
        : { ...l, digitando: true, valor: acao.numero };
    case "numero_nao_da":
      return { ...l, digitando: true, motivo: acao.motivo };
    case "sim":
      return { ...l, valor: l.duvida, duvida: null, confirmada: estranho(l.duvida) };
    case "nao":
      return { ...l, duvida: null, digitando: true };
    default:
      return l;
  }
}

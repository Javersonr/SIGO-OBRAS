/**
 * dados-pagamento — bloco "Dados para pagamento" gravado em `transacao_financeira.observacoes` e leitura dele
 * (Anexo B.6 da especificação do agente de Despesas). Formato estável: o mesmo leitor serve à tela depois.
 * Puro: sem rede, sem Deno.
 */
import type { TipoChave } from "./pix-boleto.ts";

export interface DadosPagamento {
  chaves: Array<{ tipo: TipoChave; chave: string }>;
  copiaECola: string | null;
  linhaDigitavel: string | null;
  recebedor: string | null;
}

export const CABECALHO = "=== Dados para pagamento (copiados do pedido, sem alteração) ===";
export const LINHA_TEXTO = "=== Texto original do pedido ===";
export const LINHA_FIM = "=== Fim do pedido ===";

const ROTULO_CHAVE: Record<TipoChave, string> = {
  cpf: "Chave PIX (CPF): ",
  cnpj: "Chave PIX (CNPJ): ",
  email: "Chave PIX (e-mail): ",
  telefone: "Chave PIX (telefone): ",
  aleatoria: "Chave PIX (aleatória): ",
};
const ROTULO_COPIA = "PIX copia e cola: ";
const ROTULO_RECEBEDOR = "Recebedor no código PIX: ";
const ROTULO_LINHA = "Linha digitável: ";

/** `livre` sem espaços no fim; sem pagamento e sem texto original, devolve só `livre`. */
export function montarObservacoes(
  livre: string,
  pagamento: DadosPagamento | null,
  textoOriginal: string | null
): string {
  const parteLivre = String(livre ?? "").trimEnd();
  if (!pagamento && textoOriginal === null) return parteLivre;
  const linhas: string[] = [];
  if (parteLivre) linhas.push(parteLivre, "");
  linhas.push(CABECALHO);
  if (pagamento) {
    for (const c of pagamento.chaves) linhas.push(ROTULO_CHAVE[c.tipo] + c.chave);
    if (pagamento.copiaECola) linhas.push(ROTULO_COPIA + pagamento.copiaECola);
    if (pagamento.recebedor) linhas.push(ROTULO_RECEBEDOR + pagamento.recebedor);
    if (pagamento.linhaDigitavel) linhas.push(ROTULO_LINHA + pagamento.linhaDigitavel);
  }
  linhas.push(LINHA_TEXTO, textoOriginal ?? "", LINHA_FIM);
  return linhas.join("\n");
}

export interface ObservacoesLidas {
  livre: string;
  pagamento: DadosPagamento | null;
  textoOriginal: string | null;
}

function lerLinhaRotulada(
  linha: string
):
  | { tipo: "chave"; t: TipoChave; v: string }
  | { tipo: "copia" | "recebedor" | "linha"; v: string }
  | null {
  for (const [t, rot] of Object.entries(ROTULO_CHAVE)) {
    if (linha.startsWith(rot))
      return { tipo: "chave", t: t as TipoChave, v: linha.slice(rot.length) };
  }
  if (linha.startsWith(ROTULO_COPIA)) return { tipo: "copia", v: linha.slice(ROTULO_COPIA.length) };
  if (linha.startsWith(ROTULO_RECEBEDOR))
    return { tipo: "recebedor", v: linha.slice(ROTULO_RECEBEDOR.length) };
  if (linha.startsWith(ROTULO_LINHA)) return { tipo: "linha", v: linha.slice(ROTULO_LINHA.length) };
  return null;
}

export function lerObservacoes(texto: string): ObservacoesLidas {
  const t = String(texto ?? "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
  const semBloco: ObservacoesLidas = { livre: t, pagamento: null, textoOriginal: null };
  const linhas = t.trimEnd().split("\n");
  const fim = linhas.length - 1;
  if (fim < 1 || linhas[fim] !== LINHA_FIM) return semBloco;
  for (let h = fim - 1; h >= 0; h--) {
    if (linhas[h] !== CABECALHO) continue;
    let i = h + 1;
    const pagamento: DadosPagamento = {
      chaves: [],
      copiaECola: null,
      linhaDigitavel: null,
      recebedor: null,
    };
    let achouRotulo = false;
    while (i < fim) {
      const r = lerLinhaRotulada(linhas[i]);
      if (!r) break;
      achouRotulo = true;
      if (r.tipo === "chave") pagamento.chaves.push({ tipo: r.t, chave: r.v });
      else if (r.tipo === "copia") pagamento.copiaECola = r.v;
      else if (r.tipo === "recebedor") pagamento.recebedor = r.v;
      else pagamento.linhaDigitavel = r.v;
      i++;
    }
    if (i >= fim || linhas[i] !== LINHA_TEXTO) continue;
    let ate = h;
    if (ate > 0 && linhas[ate - 1] === "") ate--;
    return {
      livre: linhas.slice(0, ate).join("\n"),
      pagamento: achouRotulo ? pagamento : null,
      textoOriginal: linhas.slice(i + 1, fim).join("\n"),
    };
  }
  return semBloco;
}

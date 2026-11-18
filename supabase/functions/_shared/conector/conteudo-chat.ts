/**
 * Arquivo pequeno que só existe na conversa do Claude (declaração, proposta ou planilha que ele gerou,
 * PDF curto que o usuário mandou no chat) chega ao conector como base64, junto com o SHA-256 dos bytes
 * (ferramenta anexar_arquivo_do_chat). Regras puras: ler o pedido, decodificar o base64 com tolerância
 * (prefixo data:, quebras de linha, base64url, sem "=") e montar a origem que troca o arquivo no lugar.
 *
 * Por que existe: no chat (claude.ai, app, celular, Cowork) a rede do ambiente do Claude bloqueia o envio
 * direto ao Storage do SIGO (o PUT da upload_url nunca chega: 09/10 e 16–17/11/2026, 39 arquivos), e a
 * página de envio obriga o usuário a baixar e escolher cada arquivo de novo. O SHA-256 pega o base64
 * copiado com erro: o Claude transcreve o conteúdo, e um caractere trocado estragaria o arquivo sem aviso.
 */
import { extensaoDoNome, nomeParaExibir } from "./arquivo-servidor.ts";
import { uuidOuNull } from "./entrada.ts";
import { CATEGORIAS_EDITAL } from "./envio-regras.ts";

export const EXTENSOES_CHAT = ["pdf", "xlsx", "docx"] as const;
export type TipoChat = (typeof EXTENSOES_CHAT)[number];

/** Teto do servidor (1 MB). Na prática, uma chamada do Claude carrega bem menos que isso. */
export const LIMITE_BYTES_CHAT = 1_048_576;
/** base64 de 1 MB tem 1.398.104 caracteres; a folga cobre quebras de linha e o prefixo data:. */
export const MAX_CARACTERES_BASE64 = 1_450_000;
/**
 * Arquivo maior vai em partes: o Claude corta o TEXTO base64 em pedaços deste tamanho (múltiplo de 4, então
 * cada pedaço vira bytes sozinho). Cabe na saída da execução de código e numa chamada de ferramenta.
 */
export const CARACTERES_POR_PARTE = 40_000;
/** 40 partes de 40.000 caracteres passam de 1 MB com folga. */
export const MAX_PARTES = 40;

const MAX_NOME = 200;
const MAX_PASTA = 120;
/** Quebra de linha e demais caracteres de controle não entram em nome nem pasta. */
const CONTROLE = /[\u0000-\u001f\u007f-\u009f]/;
const SHA256 = /^[0-9a-f]{64}$/i;

export interface PedidoChat {
  oportunidadeId: string;
  nome: string; // já limpo para exibir (nomeParaExibir)
  extensao: TipoChat;
  categoria: string | null;
  pasta: string | null; // aparada e com espaços juntos; "Outros" ainda não foi tratado
  sha256: string; // minúsculo, do arquivo INTEIRO
  base64: string; // como veio (desta parte): decodificarBase64 é quem confere
  parte: number; // 1..totalPartes
  totalPartes: number; // 1 = o arquivo inteiro numa chamada só
}

/** O texto base64 sem prefixo data:, sem espaços e no alfabeto comum (o mesmo preparo da decodificação). */
const limparBase64 = (texto: string) =>
  texto
    .trim()
    .replace(/^data:[^,]*;base64,/i, "")
    .replace(/\s+/g, "")
    .replace(/-/g, "+")
    .replace(/_/g, "/");

/**
 * Pedaço que não é o último: precisa fechar em múltiplo de 4 caracteres e não ter "=", senão os bytes dele
 * não se juntam com os do pedaço seguinte.
 */
export function parteAlinhada(texto: string): boolean {
  const t = limparBase64(texto);
  return t.length % 4 === 0 && !t.includes("=");
}

/** Pasta das partes já recebidas: dentro da pasta da empresa, separada por autorização, arquivo e corte. */
export function pastaDasPartes(
  empresaId: string,
  autorizacaoId: string,
  sha256: string,
  totalPartes: number
): string {
  return `${empresaId}/conector-partes/${autorizacaoId}/${sha256}-${totalPartes}`;
}

/** "parte-001": três dígitos, para a ordem alfabética ser a ordem das partes. */
export const nomeDaParte = (n: number): string => `parte-${String(n).padStart(3, "0")}`;

/**
 * Texto base64 → bytes. Aceita o prefixo "data:...;base64,", espaços e quebras de linha, o alfabeto
 * base64url (- e _) e o "=" final ausente. Qualquer outra coisa (caractere estranho, "=" no meio ou
 * sobrando, tamanho impossível) → null. Texto vazio → zero bytes (quem chama diz que está vazio).
 */
export function decodificarBase64(entrada: unknown): Uint8Array | null {
  if (typeof entrada !== "string") return null;
  const t = limparBase64(entrada);
  if (!t) return new Uint8Array(0);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(t)) return null;
  const semIgual = t.replace(/=+$/, "");
  const resto = semIgual.length % 4;
  if (resto === 1) return null;
  const faltam = resto === 0 ? 0 : 4 - resto;
  // com "=", ele só completa o último grupo de 4
  if (t.length !== semIgual.length && t.length - semIgual.length !== faltam) return null;
  let binario: string;
  try {
    binario = atob(semIgual + "=".repeat(faltam));
  } catch {
    return null;
  }
  const bytes = new Uint8Array(binario.length);
  for (let i = 0; i < binario.length; i++) bytes[i] = binario.charCodeAt(i);
  return bytes;
}

/** SHA-256 em hexadecimal minúsculo. */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

/** Confere o pedido inteiro e devolve todos os erros de uma vez (o Claude corrige tudo numa volta só). */
export function validarPedidoChat(
  args: Record<string, unknown>
): ({ ok: true } & PedidoChat) | { ok: false; erros: string[] } {
  const erros: string[] = [];

  const oportunidadeId = uuidOuNull(args.oportunidade_id);
  if (!oportunidadeId) erros.push("oportunidade_id: informe o UUID da oportunidade.");

  const bruto = typeof args.nome === "string" ? args.nome.trim() : "";
  let nome = "";
  let extensao: TipoChat | null = null;
  if (!bruto || bruto.length > MAX_NOME) {
    erros.push(`nome: de 1 a ${MAX_NOME} caracteres, com a extensão.`);
  } else if (CONTROLE.test(bruto)) {
    erros.push("nome: sem quebra de linha nem caractere de controle.");
  } else {
    nome = nomeParaExibir(bruto);
    const ext = extensaoDoNome(nome);
    if ((EXTENSOES_CHAT as readonly string[]).includes(ext)) extensao = ext as TipoChat;
    else erros.push("nome: o arquivo deve terminar em .pdf, .xlsx ou .docx.");
  }

  const categoria = args.categoria === undefined || args.categoria === null ? null : args.categoria;
  if (categoria !== null && !(CATEGORIAS_EDITAL as readonly unknown[]).includes(categoria)) {
    erros.push(`categoria: use ${CATEGORIAS_EDITAL.join(", ")} ou null.`);
  }

  let pasta: string | null = null;
  if (args.pasta !== undefined && args.pasta !== null) {
    if (typeof args.pasta !== "string" || CONTROLE.test(args.pasta)) {
      erros.push("pasta: texto sem quebra de linha, ou null.");
    } else {
      pasta = args.pasta.trim().replace(/\s+/g, " ") || null;
      if (pasta && pasta.length > MAX_PASTA) {
        erros.push(`pasta: até ${MAX_PASTA} caracteres.`);
      }
    }
  }

  const sha = typeof args.sha256 === "string" ? args.sha256.trim() : "";
  if (!SHA256.test(sha)) {
    erros.push("sha256: os 64 caracteres hexadecimais do SHA-256 dos bytes do arquivo.");
  }

  const base64 = args.conteudo_base64;
  if (typeof base64 !== "string") {
    erros.push("conteudo_base64: o conteúdo do arquivo em base64 (texto).");
  } else if (base64.length > MAX_CARACTERES_BASE64) {
    erros.push(
      "conteudo_base64: arquivo grande demais para mandar pelo chat (até 1 MB); use gerar_link_envio."
    );
  }

  const inteiro = (v: unknown, padrao: number) =>
    v === undefined || v === null ? padrao : Number.isInteger(v) ? (v as number) : NaN;
  const totalPartes = inteiro(args.total_partes, 1);
  const parte = inteiro(args.parte, 1);
  if (!(totalPartes >= 1 && totalPartes <= MAX_PARTES)) {
    erros.push(`total_partes: inteiro de 1 a ${MAX_PARTES}.`);
  } else if (!(parte >= 1 && parte <= totalPartes)) {
    erros.push(`parte: inteiro de 1 a total_partes (${totalPartes}).`);
  }

  if (erros.length || !oportunidadeId || !extensao || typeof base64 !== "string") {
    return { ok: false, erros };
  }
  return {
    ok: true,
    oportunidadeId,
    nome,
    extensao,
    categoria: categoria as string | null,
    pasta,
    sha256: sha.toLowerCase(),
    base64,
    parte,
    totalPartes,
  };
}

/**
 * "chat:" + 24 hexadecimais do SHA-256 de pasta e nome (sem caixa). Mesmo nome na mesma pasta = mesma
 * origem, e a RPC conector_gravar_arquivo troca o arquivo no lugar em vez de duplicar (versão corrigida
 * de uma declaração, por exemplo). `pasta` é a que vai ser gravada (depois do pastaParaGravarServidor).
 */
export async function origemDoChat(nome: string, pasta: string | null): Promise<string> {
  const chave = `${(pasta ?? "").normalize("NFC").toLowerCase()}\n${nome
    .normalize("NFC")
    .toLowerCase()}`;
  const hex = await sha256Hex(new TextEncoder().encode(chave));
  return `chat:${hex.slice(0, 24)}`;
}

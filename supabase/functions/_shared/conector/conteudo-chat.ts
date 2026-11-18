/**
 * Arquivo que só existe na conversa do Claude (o PDF do edital que o usuário mandou no chat, um anexo, um
 * arquivo que o usuário pediu para anexar) chega ao conector como base64, junto com o SHA-256 dos bytes
 * (ferramenta anexar_arquivo_do_chat). Regras puras: ler o pedido, decodificar o base64 com tolerância
 * (prefixo data:, quebras de linha, base64url, sem "=") e montar a origem que troca o arquivo no lugar.
 *
 * Por que existe: no chat (claude.ai, app, celular, Cowork) a rede do ambiente do Claude bloqueia o envio
 * direto ao Storage do SIGO (o PUT da upload_url nunca chega: 09/10 e 16–17/11/2026, 39 arquivos), e a
 * página de envio obriga o usuário a baixar e escolher cada arquivo de novo. O SHA-256 pega o base64
 * copiado com erro: o Claude transcreve o conteúdo, e um caractere trocado estragaria o arquivo sem aviso.
 *
 * Cada caractere do base64 passa DUAS vezes pela conversa (a saída da execução de código e o argumento da
 * chamada): por isso o teto é baixo (256 KB) e o recomendado ao Claude é bem menor (uns 60 KB).
 */
import { extensaoDoNome, nomeParaExibir } from "./arquivo-servidor.ts";
import { uuidOuNull } from "./entrada.ts";
import { CATEGORIAS_EDITAL } from "./envio-regras.ts";

export const EXTENSOES_CHAT = ["pdf", "xlsx", "docx"] as const;
export type TipoChat = (typeof EXTENSOES_CHAT)[number];

/** Teto do servidor (256 KB). Maior que isso não cabe na conversa: o caminho é o link de envio. */
export const LIMITE_BYTES_CHAT = 262_144;
/** O que o Claude deve mandar por aqui sem pensar duas vezes (dito na descrição da ferramenta). */
export const RECOMENDADO_BYTES_CHAT = 61_440;
/** base64 de 256 KB tem 349.528 caracteres; a folga cobre quebras de linha e o prefixo data:. */
export const MAX_CARACTERES_BASE64 = 360_000;
/**
 * Arquivo acima disso vai em partes: o Claude corta o TEXTO base64 (sem quebra de linha) em pedaços deste
 * tamanho, múltiplo de 4, então cada pedaço vira bytes sozinho e é conferido pelo próprio SHA-256.
 */
export const CARACTERES_POR_PARTE = 40_000;
/** 10 partes de 40.000 caracteres passam dos 256 KB. */
export const MAX_PARTES = 10;
/**
 * O nome não pode passar do corte do nomeParaExibir (150): dois nomes longos diferentes cortados no mesmo
 * ponto dariam a mesma origem, e um arquivo trocaria o outro.
 */
export const MAX_NOME_CHAT = 150;

const MAX_PASTA = 120;
/** Quebra de linha e demais caracteres de controle não entram em nome nem pasta. */
const CONTROLE = /[\u0000-\u001f\u007f-\u009f]/;
const SHA256 = /^[0-9a-f]{64}$/i;

export interface PedidoChat {
  oportunidadeId: string;
  nome: string; // já limpo para exibir (nomeParaExibir), até 150
  extensao: TipoChat;
  categoria: string | null;
  pasta: string | null; // aparada e com espaços juntos; "Outros" ainda não foi tratado
  sha256: string; // minúsculo, do arquivo INTEIRO
  base64: string; // como veio (desta parte): decodificarBase64 é quem confere
  parte: number; // 1..totalPartes
  totalPartes: number; // 1 = o arquivo inteiro numa chamada só
  tamanho: number | null; // bytes do arquivo inteiro (obrigatório em partes)
  sha256Parte: string | null; // SHA-256 dos bytes DESTA parte (obrigatório em partes)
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
 * não se juntam com os do pedaço seguinte. Quebras de linha não contam (por isso o corte tem de ser feito no
 * base64 SEM quebra de linha: o do comando base64 quebra a cada 76 colunas e desalinha os pedaços).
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
  if (!bruto || bruto.length > MAX_NOME_CHAT) {
    erros.push(`nome: de 1 a ${MAX_NOME_CHAT} caracteres, com a extensão (encurte o nome).`);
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
    erros.push("sha256: os 64 caracteres hexadecimais do SHA-256 dos bytes do arquivo inteiro.");
  }

  const base64 = args.conteudo_base64;
  if (typeof base64 !== "string") {
    erros.push("conteudo_base64: o conteúdo do arquivo em base64 (texto).");
  } else if (base64.length > MAX_CARACTERES_BASE64) {
    erros.push(
      "conteudo_base64: grande demais para uma chamada; arquivo acima de 256 KB vai por gerar_link_envio."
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
  const emPartes = totalPartes > 1;

  let tamanho: number | null = null;
  if (args.tamanho !== undefined && args.tamanho !== null) {
    if (Number.isInteger(args.tamanho) && (args.tamanho as number) >= 1) {
      tamanho = args.tamanho as number;
    } else {
      erros.push("tamanho: inteiro, os bytes do arquivo inteiro.");
    }
  } else if (emPartes) {
    erros.push(
      "tamanho: obrigatório quando o arquivo vai em partes (os bytes do arquivo inteiro)."
    );
  }

  let sha256Parte: string | null = null;
  if (args.sha256_parte !== undefined && args.sha256_parte !== null) {
    const s = typeof args.sha256_parte === "string" ? args.sha256_parte.trim() : "";
    if (SHA256.test(s)) sha256Parte = s.toLowerCase();
    else
      erros.push("sha256_parte: os 64 caracteres hexadecimais do SHA-256 dos bytes desta parte.");
  } else if (emPartes) {
    erros.push("sha256_parte: obrigatório quando o arquivo vai em partes (SHA-256 desta parte).");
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
    tamanho,
    sha256Parte,
  };
}

/**
 * "chat:" + 24 hexadecimais do SHA-256 de pasta e nome (sem caixa). Mesmo nome na mesma pasta = mesma
 * origem, e a RPC conector_gravar_arquivo troca no lugar o arquivo que veio antes POR ESTA FERRAMENTA (outro
 * arquivo com o mesmo nome, vindo da tela ou do servidor, tem outra origem e fica). `pasta` é a que vai ser
 * gravada (depois do pastaParaGravarServidor).
 */
export async function origemDoChat(nome: string, pasta: string | null): Promise<string> {
  const chave = `${(pasta ?? "").normalize("NFC").toLowerCase()}\n${nome
    .normalize("NFC")
    .toLowerCase()}`;
  const hex = await sha256Hex(new TextEncoder().encode(chave));
  return `chat:${hex.slice(0, 24)}`;
}

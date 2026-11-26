/**
 * Os modelos de mensagem do enviar-whatsapp (Lote 3, E3; achado C-06) — regras puras, sem Deno e sem rede.
 *
 * O número do WhatsApp do SIGO é UM só para todas as empresas, e é por ele que saem os códigos de
 * recuperação de senha. Texto livre para qualquer número permitia phishing com a marca do SIGO e um
 * banimento do número derrubaria o canal de todo mundo. Por isso só saem estas seis mensagens, as mesmas
 * que a tela já mandava, e o texto é montado AQUI a partir do que o servidor leu do banco.
 *
 * Os textos são cópia dos montadores da tela, que continuam existindo para o plano B (wa.me):
 *  - portal_credenciais   → textoCredenciais (apps/web/src/lib/portal-funcionario-acesso.js)
 *  - treinamento_aviso    → textoAvisoNoPortal (idem), aviso de treinamento
 *  - entrega_ciencia      → textoAvisoNoPortal (idem), ciência da entrega de itens
 *  - treinamento_atrasado → textoDeAtraso (apps/web/src/lib/ead-aviso-matricula.js)
 *  - duvida_respondida    → textoDuvidaRespondida (apps/web/src/lib/whatsapp-modelos.js)
 *  - recibo_quitacao      → textoReciboQuitacao (idem)
 * O teste de paridade (apps/web/src/lib/whatsapp-modelos-paridade.test.js) confere que os dois lados
 * montam o MESMO texto para os mesmos dados: mudou um, mude o outro.
 */

export const TIPOS_DE_MODELO = [
  "portal_credenciais",
  "treinamento_aviso",
  "entrega_ciencia",
  "treinamento_atrasado",
  "duvida_respondida",
  "recibo_quitacao",
] as const;

export type TipoDeModelo = (typeof TIPOS_DE_MODELO)[number];

/** De qual cadastro sai o telefone de cada modelo. */
export const DESTINATARIO_DO_MODELO: Record<TipoDeModelo, "funcionario" | "fornecedor"> = {
  portal_credenciais: "funcionario",
  treinamento_aviso: "funcionario",
  entrega_ciencia: "funcionario",
  treinamento_atrasado: "funcionario",
  duvida_respondida: "funcionario",
  recibo_quitacao: "fornecedor",
};

// ------------------------------------------------------------------------------------------- links

/** Endereço oficial dos links que saem do sistema (o mesmo de apps/web/src/lib/url-publica.js). */
export const BASE_CANONICA = "https://www.sigoobras.com.br";

/**
 * Origens de desenvolvimento (as mesmas de _shared/cors.ts e do fornecedor-acesso): ali o link aponta para a
 * própria origem, como a tela faz. Cópia de `baseDoLink` do fornecedor-acesso (uma função não importa da pasta
 * de outra); o teste confere as duas.
 */
const ORIGENS_DE_DESENVOLVIMENTO: ReadonlySet<string> = new Set([
  "http://localhost:5173",
  "http://localhost:4173",
  "http://127.0.0.1:5173",
]);

/** Base do link: sempre o endereço com www, salvo em desenvolvimento. Nunca uma URL vinda do corpo. */
export function baseDoLink(origem: string | null | undefined): string {
  return origem && ORIGENS_DE_DESENVOLVIMENTO.has(origem) ? origem : BASE_CANONICA;
}

export const urlDoPortal = (base: string) => `${base}/PortalFuncionario`;

/** Link público do recibo, com o token assinado pelo recibo-fornecedor (o mesmo caminho do `url_path`). */
export const urlDoRecibo = (base: string, token: string) =>
  `${base}/ReciboPagamento?token=${encodeURIComponent(token)}`;

// ------------------------------------------------------------------------------------------ número

/**
 * O número para onde a mensagem vai, a partir do telefone do CADASTRO: a mesma conta que a tela fazia antes
 * de mandar `{ numero }` (`digitosTelefone` + `telefoneValido` de apps/web/src/lib/telefone.js, e o 55 que o
 * `normalizarTelefoneBR` punha na frente). Assim o destino continua o mesmo de hoje. null = sem telefone ou
 * telefone inválido (o servidor responde SEM_TELEFONE e não envia para um número errado).
 */
export function numeroDoCadastro(valor: unknown): string | null {
  const bruto = String(valor ?? "").trim();
  let d = bruto.replace(/\D/g, "");
  if (!d || /^0[3589]00/.test(d)) return null; // 0800 e afins: número de serviço
  const mascarado = bruto.startsWith("(");
  if (d.startsWith("55") && (d.length === 13 || (d.length === 12 && !mascarado))) d = d.slice(2);
  if (d.startsWith("0") && (d.length === 11 || d.length === 12)) d = d.slice(1);
  if (d[0] === "0" || d[1] === "0") return null;
  const valido = d.length === 11 ? d[2] === "9" : d.length === 10;
  return valido ? "55" + d : null;
}

// ------------------------------------------------------------------------------------- mensagens

/** A senha provisória vence em 7 dias (`VALIDADE_PROVISORIA_DIAS` do funcionario-acesso e da tela). */
export const VALIDADE_PROVISORIA_DIAS = 7;

/** A linha de quem já usa o portal em outra empresa (T38), em toda mensagem com senha provisória. */
export const LINHA_JA_USO_O_PORTAL =
  'Se você já usa o portal em outra empresa, entre com o CPF e esta senha provisória, toque em "Já uso o portal ' +
  'em outra empresa" e digite a senha que você já usa.';

/** O aviso de cada envio que passa pelo `avisarNoPortal` da tela. */
export const AVISO_DO_PORTAL = {
  treinamento_aviso: "🎓 Você tem treinamentos no Portal do Funcionário.",
  entrega_ciencia:
    "📋 Você recebeu itens da empresa. Entre no Portal do Funcionário e DÊ CIÊNCIA da entrega.",
} as const;

/** Quantos cursos atrasados aparecem por nome; o resto vira "e mais N". */
export const ITENS_NO_TEXTO = 8;

// ------------------------------------------------------------- campos de texto que vêm do banco

/**
 * Tamanhos máximos dos campos de texto do banco dentro da mensagem. Folgados: um dado normal não é cortado.
 */
export const MAX_NOME = 80;
export const MAX_CURSO = 150;
export const MAX_EMPRESA = 120;
export const MAX_DESCRICAO = 200;

/**
 * Domínios soltos que o WhatsApp transforma em link. Lista fechada de terminações (e não "qualquer coisa.algo"),
 * para não apagar "LTDA.ME", "1.5 t" ou abreviações com ponto num dado normal.
 */
const URL_RE =
  /(?:https?:\/\/|www\.)\S*|\b[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.(?:com|net|org|br|io|ly|co|info|biz|xyz|app|link|site|online|top|club|shop|store|live|click|gl|gd|tk|ru|cn|tv|cc|ws|pw)\b(?:\/\S*)?/gi;

/**
 * Campo de texto livre do banco (nome, curso, empresa, descrição) limpo para entrar na mensagem, no padrão do
 * `limparNome` do fornecedor-acesso: quebras de linha, controles (0-31, 127-159), U+2028/2029 e o `*` do negrito
 * viram espaço; URL e domínio solto saem; espaços juntados; corte em `max` caracteres. Quem cadastra o curso ou o
 * pagamento não consegue, assim, pôr um link ou um parágrafo próprio na mensagem do número oficial. ESPELHO de
 * `limparCampo` em apps/web/src/lib/whatsapp-modelos.js (a paridade testa os dois): mudou aqui, mude lá.
 */
export function limparCampo(v: unknown, max: number): string {
  const limpo = Array.from(String(v ?? ""))
    .map((c) => {
      const n = c.charCodeAt(0);
      return n < 32 || (n >= 127 && n <= 159) || n === 0x2028 || n === 0x2029 || c === "*"
        ? " "
        : c;
    })
    .join("")
    .replace(URL_RE, " ")
    .replace(/\s+/g, " ")
    .trim();
  return Array.from(limpo).slice(0, max).join("").trim();
}

const primeiroNome = (nome: unknown) => limparCampo(nome, MAX_NOME).split(" ")[0] || "";
const dataBR = (d: unknown) => (d ? String(d).slice(0, 10).split("-").reverse().join("/") : "");
const linhaDaProvisoria = (senha: string) =>
  `Senha provisória: ${senha} (vale por ${VALIDADE_PROVISORIA_DIAS} dias)`;
const fmtMoeda = (v: unknown) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format((v as number) || 0);

export interface Credenciais {
  usuario: string;
  senha: string;
}

export interface ReciboCongelado {
  codigo: string;
  // deno-lint-ignore no-explicit-any
  dados: any;
}

export interface ContextoDoModelo {
  portal_credenciais: { nome: string; usuario: string; senha: string; urlPortal: string };
  treinamento_aviso: { urlPortal: string; credenciais: Credenciais | null };
  entrega_ciencia: { urlPortal: string; credenciais: Credenciais | null };
  treinamento_atrasado: {
    nome: string;
    itens: { cursoNome: string; limite: string }[];
    urlPortal: string;
    primeiroAcessoPendente: boolean;
  };
  duvida_respondida: { cursoNome: string; urlPortal: string };
  recibo_quitacao: { recibo: ReciboCongelado; url: string };
}

function textoCredenciais({
  nome,
  usuario,
  senha,
  urlPortal,
}: ContextoDoModelo["portal_credenciais"]) {
  return (
    `🔐 Olá, ${primeiroNome(nome)}! Este é o seu acesso ao Portal do Funcionário:\n${urlPortal}\n\n` +
    `Usuário: ${usuario}\n${linhaDaProvisoria(senha)}\n\n` +
    "No primeiro acesso você vai criar a sua senha pessoal. Não compartilhe sua senha com ninguém.\n\n" +
    LINHA_JA_USO_O_PORTAL
  );
}

function textoAvisoNoPortal(aviso: string, urlPortal: string, credenciais: Credenciais | null) {
  return [
    aviso,
    `Acesse: ${urlPortal}`,
    credenciais
      ? `Usuário: ${credenciais.usuario}\n${linhaDaProvisoria(credenciais.senha)}\n` +
        "(no primeiro acesso você cria a sua senha pessoal)\n\n" +
        LINHA_JA_USO_O_PORTAL
      : "Entre com o seu usuário (CPF) e a sua senha. Se não conseguir entrar, fale com o RH.",
  ].join("\n\n");
}

function textoDeAtraso({
  nome,
  itens,
  urlPortal,
  primeiroAcessoPendente,
}: ContextoDoModelo["treinamento_atrasado"]) {
  const lista = itens ?? [];
  const n = lista.length;
  const saudacao = primeiroNome(nome) ? `Olá, ${primeiroNome(nome)}!` : "Olá!";
  const linhas = lista
    .slice(0, ITENS_NO_TEXTO)
    .map((i) => `- ${limparCampo(i.cursoNome, MAX_CURSO)} (prazo: ${dataBR(i.limite)})`);
  if (n > ITENS_NO_TEXTO) linhas.push(`e mais ${n - ITENS_NO_TEXTO}`);
  return [
    `${saudacao} Você tem ${n} ${n === 1 ? "treinamento atrasado" : "treinamentos atrasados"} ` +
      "no Portal do Funcionário:",
    linhas.join("\n"),
    `Conclua o quanto antes: ${urlPortal}`,
    primeiroAcessoPendente
      ? "Entre com o seu usuário (CPF) e a senha provisória que o RH passou (vale por " +
        `${VALIDADE_PROVISORIA_DIAS} dias); no primeiro acesso você cria a sua senha. Se a senha provisória ` +
        "já venceu ou você não a tem mais, fale com o RH."
      : "Entre com o seu usuário (CPF) e a sua senha. Se não conseguir entrar, fale com o RH.",
  ].join("\n\n");
}

function textoReciboQuitacao({ recibo: r, url }: ContextoDoModelo["recibo_quitacao"]) {
  return (
    `🧾 Recibo de pagamento — ${limparCampo(r.dados?.empresa?.nome, MAX_EMPRESA)}\n` +
    `${fmtMoeda(r.dados?.pagamento?.valor)} em ${dataBR(r.dados?.pagamento?.data_pagamento)}` +
    ` · referente a: ${limparCampo(r.dados?.pagamento?.descricao, MAX_DESCRICAO)}\n\n` +
    `Confira e dê quitação neste link:\n${url}\n\nCódigo: ${r.codigo}`
  );
}

/** O texto da mensagem. O pedido já chega validado (`interpretarPedido`); tipo fora da lista lança. */
export function montarMensagem<T extends TipoDeModelo>(
  tipo: T,
  contexto: ContextoDoModelo[T]
): string {
  switch (tipo) {
    case "portal_credenciais":
      return textoCredenciais(contexto as ContextoDoModelo["portal_credenciais"]);
    case "treinamento_aviso":
    case "entrega_ciencia": {
      const c = contexto as ContextoDoModelo["treinamento_aviso"];
      return textoAvisoNoPortal(
        AVISO_DO_PORTAL[tipo as keyof typeof AVISO_DO_PORTAL],
        c.urlPortal,
        c.credenciais
      );
    }
    case "treinamento_atrasado":
      return textoDeAtraso(contexto as ContextoDoModelo["treinamento_atrasado"]);
    case "duvida_respondida": {
      const c = contexto as ContextoDoModelo["duvida_respondida"];
      return `💬 Sua dúvida no curso "${limparCampo(c.cursoNome, MAX_CURSO)}" foi respondida. Veja no Portal do Funcionário:\n${c.urlPortal}`;
    }
    case "recibo_quitacao":
      return textoReciboQuitacao(contexto as ContextoDoModelo["recibo_quitacao"]);
    default:
      throw new Error(`Modelo desconhecido: ${String(tipo)}`);
  }
}

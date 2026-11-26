/**
 * Os modelos do WhatsApp automático (Lote 3, E3) — regras puras, sem rede.
 *
 * O enviar-whatsapp só manda estas seis mensagens: a tela manda o tipo, o id do destinatário e, em `dados`,
 * só o que o banco não guarda (senha provisória recém-criada, prazo das matrículas atrasadas, token do recibo).
 * O servidor monta o texto (supabase/functions/enviar-whatsapp/modelos.ts) e lê o telefone do cadastro.
 *
 * Os montadores de texto da tela continuam existindo para o plano B (wa.me, com o WhatsApp de quem clicou):
 * `textoCredenciais` e `textoAvisoNoPortal` (portal-funcionario-acesso.js), `textoDeAtraso`
 * (ead-aviso-matricula.js) e os dois abaixo. O teste whatsapp-modelos-paridade.test.js confere que tela e
 * servidor montam o MESMO texto para os mesmos dados.
 */

export const MODELOS = Object.freeze({
  PORTAL_CREDENCIAIS: "portal_credenciais",
  TREINAMENTO_AVISO: "treinamento_aviso",
  ENTREGA_CIENCIA: "entrega_ciencia",
  TREINAMENTO_ATRASADO: "treinamento_atrasado",
  DUVIDA_RESPONDIDA: "duvida_respondida",
  RECIBO_QUITACAO: "recibo_quitacao",
});

/**
 * O corpo do `enviarWhatsApp` por modelo: `{ tipo, funcionario_id | fornecedor_id, dados }`. Só o recibo vai para
 * fornecedor; o resto, para funcionário.
 */
export function pedidoDoModelo({ tipo, funcionarioId, fornecedorId, dados } = {}) {
  const destinatario =
    tipo === MODELOS.RECIBO_QUITACAO
      ? { fornecedor_id: fornecedorId }
      : { funcionario_id: funcionarioId };
  return { tipo, ...destinatario, dados: dados ?? {} };
}

// ------------------------------------------------------------- campos de texto que vêm do banco

/** Tamanhos máximos dos campos de texto do banco na mensagem (folgados: dado normal não é cortado). */
export const MAX_NOME = 80;
export const MAX_CURSO = 150;
export const MAX_EMPRESA = 120;
export const MAX_DESCRICAO = 200;

/** Domínios soltos que o WhatsApp vira link (lista fechada, para não apagar "LTDA.ME" nem "1.5 t"). */
const URL_RE =
  /(?:https?:\/\/|www\.)\S*|\b[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.(?:com|net|org|br|io|ly|co|info|biz|xyz|app|link|site|online|top|club|shop|store|live|click|gl|gd|tk|ru|cn|tv|cc|ws|pw)\b(?:\/\S*)?/gi;

/**
 * Campo de texto livre do cadastro (nome, curso, empresa, descrição) limpo para a mensagem: quebras, controles,
 * U+2028/2029 e `*` viram espaço; URL e domínio solto saem; espaços juntados; corte em `max`. ESPELHO de
 * `limparCampo` em supabase/functions/enviar-whatsapp/modelos.ts (o servidor monta o texto oficial e a tela o do
 * wa.me; a paridade testa os dois): mudou aqui, mude lá.
 */
export function limparCampo(v, max) {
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

/** Primeira palavra do nome, já limpo. */
export const primeiroNomeLimpo = (nome) => limparCampo(nome, MAX_NOME).split(" ")[0] || "";

/** Aviso ao aluno de que a dúvida dele foi respondida. */
export function textoDuvidaRespondida({ cursoNome, urlPortal }) {
  return `💬 Sua dúvida no curso "${limparCampo(cursoNome, MAX_CURSO)}" foi respondida. Veja no Portal do Funcionário:\n${urlPortal}`;
}

const fmtMoeda = (v) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v || 0);
const fmtData = (d) => (d ? String(d).slice(0, 10).split("-").reverse().join("/") : "");

/** O recibo (conteúdo congelado na emissão) com o link de quitação. */
export function textoReciboQuitacao(r, url) {
  return (
    `🧾 Recibo de pagamento — ${limparCampo(r.dados?.empresa?.nome, MAX_EMPRESA)}\n` +
    `${fmtMoeda(r.dados?.pagamento?.valor)} em ${fmtData(r.dados?.pagamento?.data_pagamento)}` +
    ` · referente a: ${limparCampo(r.dados?.pagamento?.descricao, MAX_DESCRICAO)}\n\n` +
    `Confira e dê quitação neste link:\n${url}\n\nCódigo: ${r.codigo}`
  );
}

/**
 * O token do link do recibo (`url_path` = "/ReciboPagamento?token=..." que o recibo-fornecedor devolve ao emitir).
 * O servidor do WhatsApp confere a assinatura e monta o link de novo: a tela nunca manda a URL.
 */
export function tokenDoLink(urlPath) {
  const consulta = String(urlPath ?? "").split("?")[1];
  if (!consulta) return null;
  return new URLSearchParams(consulta).get("token") || null;
}

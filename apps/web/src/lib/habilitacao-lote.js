/**
 * Envio de vários documentos de uma vez (Documentação de Habilitação → Documentos e certidões).
 *
 * Módulo PURO: sugere o tipo, a emissão e a validade de cada arquivo pelo nome e pelo texto do PDF,
 * acha a "nova versão" automática e os avisos da lista de conferência. A tela grava pelo mesmo
 * caminho do "Novo documento" (upload no bucket habilitacao + acervo_documento).
 * Desenho: docs/superpowers/specs/2026-12-15-habilitacao-envio-em-lote-design.md
 */
import { substituidoPadrao, tipoDocumento, validarDocumento } from "./habilitacao-documentos";

export const LIMITE_ARQUIVOS_LOTE = 60;
/** O limite do bucket "habilitacao" (0159). */
export const LIMITE_BYTES_LOTE = 50 * 1024 * 1024;
export const TIPOS_ACEITOS_LOTE = ["application/pdf", "image/jpeg", "image/png"];
const EXTENSOES_ACEITAS = /\.(pdf|jpe?g|png)$/i;

/** Minúsculas, sem acento, `_` como espaço e espaços juntos: a forma que as regras comparam. */
const normalizar = (s) =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/_/g, " ")
    .replace(/\s+/g, " ")
    .trim();

// A primeira regra que casa decide. Valem para o nome do arquivo e para o texto do PDF.
// A ordem importa: o SICAF lista as outras certidões dentro dele; o comprovante de inscrição
// estadual não é CND estadual.
const REGRAS_TIPO = [
  ["sicaf", /\bsicaf\b|cadastramento unificado de fornecedores/],
  ["crf_fgts", /\bfgts\b|\bcrf\b/],
  ["cndt_trabalhista", /\bcndt\b|debitos trabalhistas|cnd trabalhista/],
  ["certidao_falencia", /falencia|recuperacao judicial|concordata/],
  ["certidao_junta", /junta comercial|certidao simplificada/],
  [
    "certidao_crea_pj",
    /\bcrea\b|conselho regional de engenharia|registro profissional e quitacao|registro de pessoa juridica/,
  ],
  ["inscricao_estadual", /inscricao estadual|contribuintes do icms|\bsintegra\b/],
  ["inscricao_municipal", /inscricao municipal|cadastro municipal de contribuintes/],
  ["cnd_federal", /cnd federal|tributos federais|divida ativa da uniao|\bpgfn\b/],
  [
    "cnd_estadual",
    /cnd estadual|debitos estaduais|tributos estaduais|fazenda estadual|secretaria de estado de fazenda|debitos tributarios/,
  ],
  ["cnd_municipal", /cnd municipal|debitos municipais|tributos municipais|fazenda municipal/],
  ["alvara", /alvara/],
  ["cartao_cnpj", /cartao cnpj|comprovante de inscricao e de situacao cadastral/],
  ["contrato_social", /contrato social|alteracao contratual|consolidacao contratual/],
  [
    "balanco_dre",
    /balanco|\bdre\b|demonstracao d[eo]s? resultado|\bsped\b|\becd\b|escrituracao contabil|indices (economicos|financeiros)|termo de abertura/,
  ],
  ["procuracao", /procuracao/],
  [
    "documento_representante",
    /\bcnh\b|carteira nacional de habilitacao|\brg\b|carteira de identidade|documento de identidade/,
  ],
];

function tipoPelasRegras(texto) {
  const t = normalizar(texto);
  if (!t) return null;
  for (const [tipo, regra] of REGRAS_TIPO) if (regra.test(t)) return tipo;
  return null;
}

/** O tipo pelo texto do PDF, ou null se nenhuma regra reconhece. */
export function tipoPeloTexto(texto) {
  return tipoPelasRegras(texto);
}

// ------------------------------------------------------------------------------------ datas

const DATA = String.raw`(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4}|\d{2})(?!\d)`;

/** dd, mm, aaaa (ou aa → 20aa) → "AAAA-MM-DD", ou "" se a data não existe. */
function isoDe(d, m, a) {
  const ano = a.length === 2 ? 2000 + Number(a) : Number(a);
  const mes = Number(m);
  const dia = Number(d);
  if (ano < 1990 || ano > 2100 || mes < 1 || mes > 12 || dia < 1) return "";
  const ultimo = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
  if (dia > ultimo) return "";
  return `${ano}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
}

function primeira(texto, regras) {
  for (const r of regras) {
    const m = r.exec(texto);
    if (m) {
      const iso = isoDe(m[m.length - 3], m[m.length - 2], m[m.length - 1]);
      if (iso) return iso;
    }
  }
  return "";
}

const VALIDADE_NO_TEXTO = [
  // SICAF: a validade do cadastro, não a das certidões listadas dentro dele
  new RegExp(`vencimento do cadastro[^0-9]{0,15}${DATA}`),
  // "Validade: 13/09/2026 a 12/10/2026" → a última data
  new RegExp(
    `validade[^0-9]{0,15}\\d{1,2}[\\/.\\-]\\d{1,2}[\\/.\\-]\\d{2,4}\\s*(?:a|ate|-)\\s*${DATA}`
  ),
  new RegExp(`(?:valid[ao] ate|validade|data de validade|vencimento)[^0-9]{0,20}${DATA}`),
];

const EMISSAO_NO_TEXTO = [
  new RegExp(`emitid[ao] as \\d{1,2}:\\d{2}(?::\\d{2})? do dia ${DATA}`),
  new RegExp(
    `(?:emitid[ao] em|data de emissao|data da emissao|emissao|expedicao|expedid[ao] em|gerad[ao] em)[^0-9]{0,20}${DATA}`
  ),
];

/** Emissão e validade escritas no texto do PDF ("" quando não acha). */
export function datasDoTexto(texto) {
  const t = normalizar(texto);
  if (!t) return { emissao: "", validade: "" };
  return { emissao: primeira(t, EMISSAO_NO_TEXTO), validade: primeira(t, VALIDADE_NO_TEXTO) };
}

const VALIDADE_NO_NOME = new RegExp(`(?:validade|val|venc(?:imento)?)\\s*[:.\\-]?\\s*${DATA}`);

/** Emissão e validade no nome do arquivo: "Validade 31-03-2027", "VAL 27-10-2026", "Val 31-12-26"; outra data = emissão. */
export function datasDoNome(nome) {
  const n = normalizar(nome);
  const mv = VALIDADE_NO_NOME.exec(n);
  const validade = mv ? isoDe(mv[1], mv[2], mv[3]) : "";
  const resto = mv ? n.slice(0, mv.index) + " " + n.slice(mv.index + mv[0].length) : n;
  return { emissao: primeira(resto, [new RegExp(DATA)]), validade };
}

/** A sugestão de uma linha do lote: nome sem extensão, tipo (nome → texto → "outro"), emissão e validade. */
export function sugestaoDoArquivo({ nomeArquivo, texto = "" } = {}) {
  const base = String(nomeArquivo ?? "")
    .replace(/\.[^.]+$/, "")
    .trim();
  const porNome = tipoPelasRegras(base);
  const porTexto = porNome ? null : tipoPelasRegras(texto);
  const doTexto = datasDoTexto(texto);
  const doNome = datasDoNome(base);
  const validade = doTexto.validade || doNome.validade;
  let emissao = doTexto.emissao || doNome.emissao;
  if (emissao && validade && emissao > validade) emissao = "";
  return {
    nome: base.slice(0, 200) || "Documento",
    tipo: porNome || porTexto || "outro",
    tipoDe: porNome ? "nome" : porTexto ? "texto" : "padrao",
    emissao,
    validade,
  };
}

// ------------------------------------------------------------------------- lista do lote

/**
 * O documento que a linha substitui como "nova versão": tipo único, primeira linha do lote com esse tipo e
 * exatamente um documento ativo dele na biblioteca (a regra do botão "Nova versão"); senão null.
 */
export function alvoDaNovaVersao(linha, linhas, docs) {
  if (!tipoDocumento(linha?.tipo)?.unico) return null;
  const primeiraDoTipo = (linhas || []).find((l) => l?.tipo === linha.tipo);
  if (primeiraDoTipo?.chave !== linha.chave) return null;
  return substituidoPadrao(linha.tipo, docs);
}

/** Os avisos da linha na lista de conferência (não impedem gravar). */
export function avisosDaLinha(linha, linhas, docs, hojeISO) {
  const avisos = [];
  const tipo = tipoDocumento(linha?.tipo);
  if (!tipo || tipo.id === "outro") avisos.push("Tipo não reconhecido: escolha o tipo");
  if (tipo?.grupo === "certidao" && !linha.validade) avisos.push("Certidão sem validade");
  if (linha?.validade && hojeISO && linha.validade < hojeISO) avisos.push("Já chega vencido");
  const nome = normalizar(linha?.nome);
  if (nome && (docs || []).some((d) => d && d.ativo !== false && normalizar(d.nome) === nome)) {
    avisos.push("Já existe um documento em vigor com este nome");
  }
  if (tipo?.unico && (linhas || []).find((l) => l?.tipo === linha.tipo)?.chave !== linha.chave) {
    avisos.push("Há mais de um arquivo deste tipo no lote");
  }
  return avisos;
}

/** Os erros que impedem gravar a linha: as regras do "Novo documento" (o arquivo sobe na gravação). */
export function errosDaLinha(linha) {
  return validarDocumento({ ...linha, arquivo_ref: "habilitacao/pendente" }).erros;
}

/** Separa os arquivos escolhidos: aceitos (tipo, tamanho e o limite do lote) e recusados com o motivo. */
export function filtrarArquivosDoLote(arquivos, jaNaLista = 0) {
  const aceitos = [];
  const recusados = [];
  for (const a of arquivos || []) {
    const nome = String(a?.name ?? "");
    const tipoOk =
      TIPOS_ACEITOS_LOTE.includes(a?.type) || (!a?.type && EXTENSOES_ACEITAS.test(nome));
    if (!tipoOk) recusados.push({ nome, motivo: "não é PDF, JPG ou PNG" });
    else if (!(a.size > 0)) recusados.push({ nome, motivo: "está vazio" });
    else if (a.size > LIMITE_BYTES_LOTE) recusados.push({ nome, motivo: "passa de 50 MB" });
    else if (jaNaLista + aceitos.length >= LIMITE_ARQUIVOS_LOTE) {
      recusados.push({
        nome,
        motivo: `passa do limite de ${LIMITE_ARQUIVOS_LOTE} arquivos por vez`,
      });
    } else aceitos.push(a);
  }
  return { aceitos, recusados };
}

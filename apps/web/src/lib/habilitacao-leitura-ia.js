/**
 * Documentos e certidões da habilitação × leitura por IA (função ler-documento-ia, molde certidao)
 * e a regra do dono (16/12): "as certidões novas vão substituir as antigas, as antigas vão ficar
 * salvas por data de substituição". Módulo PURO (sem React, sem banco).
 *
 * Substituição (a cadeia substitui_id da 0159; quem tira de vigor é o trigger):
 *  - tipo único (CND Federal, FGTS, CNDT…): substitui o único em vigor do tipo;
 *  - CND Estadual, CND Municipal, CREA PJ e SICAF (vários em vigor): só o do MESMO órgão
 *    (município / UF lidos pela IA contra o órgão e o nome do documento em vigor);
 *    nenhum igual → entra como novo; mais de um → a pessoa escolhe;
 *  - os demais (contrato social, balanço, procuração…): não substitui sozinho.
 * Duas linhas do lote nunca substituem o mesmo documento: vale a primeira.
 */
import { tipoDocumento } from "./habilitacao-documentos";

/** tipos com vários em vigor em que a versão nova troca a do mesmo órgão */
export const TIPOS_POR_ORGAO = ["cnd_estadual", "cnd_municipal", "certidao_crea_pj", "sicaf"];

const UFS = {
  AC: "acre",
  AL: "alagoas",
  AP: "amapa",
  AM: "amazonas",
  BA: "bahia",
  CE: "ceara",
  DF: "distrito federal",
  ES: "espirito santo",
  GO: "goias",
  MA: "maranhao",
  MT: "mato grosso",
  MS: "mato grosso do sul",
  MG: "minas gerais",
  PA: "para",
  PB: "paraiba",
  PR: "parana",
  PE: "pernambuco",
  PI: "piaui",
  RJ: "rio de janeiro",
  RN: "rio grande do norte",
  RS: "rio grande do sul",
  RO: "rondonia",
  RR: "roraima",
  SC: "santa catarina",
  SP: "sao paulo",
  SE: "sergipe",
  TO: "tocantins",
};

/** minúsculo, sem acento, só letras/dígitos separados por um espaço */
const normal = (s) =>
  String(s ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const contemPalavras = (texto, trecho) => !!trecho && ` ${texto} `.includes(` ${trecho} `);

/** a linha (o que a IA leu) e o documento em vigor são do mesmo órgão emissor? */
export function mesmoOrgao(linha, doc) {
  const textoDoc = normal(`${doc?.orgao_emissor ?? ""} ${doc?.nome ?? ""}`);
  const municipio = normal(linha?.municipio);
  const uf = String(linha?.uf ?? "").toUpperCase();
  if (linha?.tipo === "cnd_municipal" && municipio) return contemPalavras(textoDoc, municipio);
  if ((linha?.tipo === "cnd_estadual" || linha?.tipo === "certidao_crea_pj") && UFS[uf]) {
    return contemPalavras(textoDoc, uf.toLowerCase()) || contemPalavras(textoDoc, UFS[uf]);
  }
  const orgao = normal(linha?.orgao_emissor);
  return !!orgao && orgao === normal(doc?.orgao_emissor);
}

/** { id, candidatos } sem olhar as outras linhas do lote; escolha da pessoa vence */
function alvoSemLote(linha, docs) {
  const tipo = tipoDocumento(linha?.tipo);
  if (!tipo) return { id: null, candidatos: [] };
  const ativos = (docs || []).filter((d) => d && d.ativo !== false && d.tipo === linha.tipo);
  let candidatos = [];
  if (tipo.unico) candidatos = ativos;
  else if (TIPOS_POR_ORGAO.includes(tipo.id))
    candidatos = ativos.filter((d) => mesmoOrgao(linha, d));
  if (linha?.substituiEscolhido !== undefined && linha?.substituiEscolhido !== null) {
    const escolhido = ativos.find((d) => d.id === linha.substituiEscolhido);
    return { id: escolhido ? escolhido.id : null, candidatos, escolhido: true };
  }
  return { id: candidatos.length === 1 ? candidatos[0].id : null, candidatos };
}

/**
 * O documento em vigor que a linha substitui.
 * @returns {{ id: string | null, candidatos: object[], escolhido?: boolean, repetido?: boolean }}
 *   candidatos com 2+ e id null = a pessoa escolhe; repetido = outra linha antes já o substitui.
 */
export function alvoDaSubstituicao(linha, linhas, docs) {
  const r = alvoSemLote(linha, docs);
  if (!r.id) return r;
  for (const outra of linhas || []) {
    if (outra?.chave === linha?.chave) break;
    if (outra?.marcada !== false && alvoSemLote(outra, docs).id === r.id) {
      return { ...r, id: null, repetido: true };
    }
  }
  return r;
}

/** a certidão lida vale menos tempo que a que está em vigor (é mais antiga): não deve substituir */
export function maisAntigaQueAtual(linha, alvo) {
  return !!(linha?.validade && alvo?.validade && String(linha.validade) < String(alvo.validade));
}

/**
 * A linha do "Enviar vários" depois da leitura da IA. A leitura local (nome e texto do PDF) vem
 * antes; a da IA vale por cima quando tem o dado (tipo "outro" não apaga um tipo achado).
 */
export function linhaComLeitura(linha, lido) {
  const l = { ...linha };
  const r = lido || {};
  if (r.tipo && r.tipo !== "outro") {
    l.tipo = r.tipo;
    l.tipoDe = "ia";
  }
  if (r.nome && r.nome !== "Documento") l.nome = String(r.nome).slice(0, 200);
  for (const campo of ["numero", "orgao_emissor", "emissao", "validade", "uf", "municipio"]) {
    if (r[campo]) l[campo] = r[campo];
  }
  if (l.emissao && l.validade && l.emissao > l.validade) l.emissao = "";
  return l;
}

/**
 * O formulário de um documento (Novo documento / Nova versão) depois da leitura: só os campos
 * vazios; o nome tirado do nome do arquivo conta como vazio; o tipo só no documento novo.
 * @returns {{ form: object, preenchidos: string[] }}
 */
export function formComLeitura(form, lido, { novo = false, nomeDoArquivo = "" } = {}) {
  const f = { ...form };
  const r = lido || {};
  const preenchidos = [];
  const vazio = (v) => !String(v ?? "").trim();
  if (novo && vazio(f.tipo) && r.tipo) {
    f.tipo = r.tipo;
    preenchidos.push("tipo");
  }
  if (r.nome && r.nome !== "Documento" && (vazio(f.nome) || f.nome === nomeDoArquivo)) {
    f.nome = String(r.nome).slice(0, 200);
    preenchidos.push("nome");
  }
  for (const campo of ["numero", "orgao_emissor", "emissao", "validade"]) {
    if (r[campo] && vazio(f[campo])) {
      f[campo] = r[campo];
      preenchidos.push(campo);
    }
  }
  if (f.emissao && f.validade && f.emissao > f.validade) f.emissao = "";
  return { form: f, preenchidos };
}

/** AAAA-MM-DD de um timestamp no fuso de Brasília (null se inválido) */
function diaEmBrasilia(ts) {
  const d = new Date(ts);
  if (!ts || Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(d);
}

/**
 * Data em que cada versão anterior saiu de vigor: o dia em que a versão seguinte foi cadastrada.
 * `versoes` = versoesAnteriores(doc, docs) (da mais nova para a mais antiga): a 1ª foi
 * substituída pelo próprio doc, a 2ª pela 1ª, e assim por diante.
 * @returns {(string|null)[]} AAAA-MM-DD na ordem de `versoes`
 */
export function datasDeSubstituicao(doc, versoes) {
  return (versoes || []).map((_, i) => diaEmBrasilia((i === 0 ? doc : versoes[i - 1])?.created_at));
}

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

/** palavras sem acento; "-", "/", "," e parênteses viram o marcador "-" (fim de um nome) */
const palavras = (s) =>
  String(s ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[-/,()|:;–—]+/g, " - ")
    .replace(/[^a-z0-9-]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);

/** o órgão e o nome do documento, separados (o fim de um não emenda no começo do outro) */
const palavrasDoDoc = (doc) => [...palavras(doc?.orgao_emissor), "-", ...palavras(doc?.nome)];

const SIGLAS = Object.keys(UFS).map((u) => u.toLowerCase());
// "para" (Pará) é palavra comum: o Pará só conta pela sigla
const NOMES_UF = Object.entries(UFS)
  .filter(([, nome]) => nome !== "para")
  .sort((a, b) => b[1].length - a[1].length);

/** as UFs citadas no documento ("mato grosso do sul" não conta também como "mato grosso") */
function ufsDoDoc(doc) {
  let texto = ` ${palavrasDoDoc(doc).join(" ")} `;
  const achadas = new Set();
  for (const [sigla, nome] of NOMES_UF) {
    if (texto.includes(` ${nome} `)) {
      achadas.add(sigla);
      texto = texto.split(` ${nome} `).join(" - ");
    }
  }
  for (const p of texto.split(" ")) if (SIGLAS.includes(p)) achadas.add(p.toUpperCase());
  return achadas;
}

// palavras que podem vir logo antes do nome do município ("Prefeitura de X", "CND Municipal X")
const ANTES_DO_MUNICIPIO = new Set([
  "-",
  "de",
  "do",
  "da",
  "dos",
  "das",
  "pm",
  "prefeitura",
  "municipal",
  "municipio",
  "cnd",
  "certidao",
  "negativa",
  "positiva",
  "debitos",
  "tributos",
  "fazenda",
]);

/** o município aparece inteiro: "Campos" não casa com "Campos Altos", nem "Alegre" com "Porto Alegre" */
function citaMunicipio(doc, municipio) {
  const m = palavras(municipio).filter((p) => p !== "-");
  const t = palavrasDoDoc(doc);
  if (!m.length) return false;
  for (let i = 0; i + m.length <= t.length; i++) {
    if (!m.every((p, k) => t[i + k] === p)) continue;
    const antes = t[i - 1];
    const depois = t[i + m.length];
    const inicioOk = antes === undefined || ANTES_DO_MUNICIPIO.has(antes);
    const fimOk =
      depois === undefined ||
      depois === "-" ||
      /^\d+$/.test(depois) ||
      (SIGLAS.includes(depois) && [undefined, "-"].includes(t[i + m.length + 1]));
    if (inicioOk && fimOk) return true;
  }
  return false;
}

// palavras de data que mudam de uma versão para outra ("Validade 31-12-2024", "VAL 17-05-2027")
const PALAVRAS_DE_DATA = new Set([
  "validade",
  "valida",
  "val",
  "vencimento",
  "venc",
  "emissao",
  "emitida",
  "emitido",
  "ate",
]);

/**
 * O nome sem as datas: "9- CND Municipal -28-09-2026" e "9- CND Municipal - 04-12-2026" viram
 * "9 cnd municipal" (o mesmo documento em outra data). Anos soltos ficam ("Balanço 2024" ≠ 2025).
 */
export function nomeSemDatas(nome) {
  const semDatas = String(nome ?? "")
    .replace(/\d{4}-\d{1,2}-\d{1,2}/g, " ")
    .replace(/\d{1,2}\s*[./-]\s*\d{1,2}\s*[./-]\s*\d{2,4}/g, " ");
  return normal(semDatas)
    .split(" ")
    .filter((p) => p && !PALAVRAS_DE_DATA.has(p))
    .join(" ");
}

const semExtensao = (nome) => String(nome ?? "").replace(/\.[a-z0-9]{2,4}$/i, "");

/** a linha e o documento são o mesmo documento em outra data (pelo nome ou pelo nome do arquivo) */
function mesmoNome(linha, doc) {
  const alvo = nomeSemDatas(doc?.nome);
  if (!/[a-z]/.test(alvo)) return false;
  return [linha?.nome, semExtensao(linha?.nomeArquivo)].some((n) => n && nomeSemDatas(n) === alvo);
}

const NOMES_GENERICOS = new Set(
  "scan scanner img image imagem doc docs documento documentos arquivo digitalizado digitalizacao digitalizar whatsapp at foto page pagina cam camscanner file download pdf copia certidao".split(
    " "
  )
);

/** nome de arquivo que não diz o que é ("scan001", "WhatsApp Image 2026-12-04", "documento (2)") */
export function nomeGenerico(nome) {
  // "scan001", "IMG_20261204": as letras separadas dos números
  const resto = nomeSemDatas(nome)
    .replace(/\d+/g, " ")
    .split(" ")
    .filter((p) => p && !NOMES_GENERICOS.has(p));
  return resto.length === 0;
}

/** a linha (o que a IA leu) e o documento em vigor são do mesmo órgão emissor? */
export function mesmoOrgao(linha, doc) {
  const uf = String(linha?.uf ?? "").toUpperCase();
  if (linha?.tipo === "cnd_municipal" && palavras(linha?.municipio).length) {
    return citaMunicipio(doc, linha.municipio);
  }
  if ((linha?.tipo === "cnd_estadual" || linha?.tipo === "certidao_crea_pj") && UFS[uf]) {
    const ufs = ufsDoDoc(doc);
    return ufs.size === 1 && ufs.has(uf);
  }
  const orgao = normal(linha?.orgao_emissor);
  return !!orgao && orgao === normal(doc?.orgao_emissor);
}

/**
 * { id, candidatos, opcoes } sem olhar as outras linhas do lote; a escolha da pessoa vence.
 * opcoes = o que mostrar para a pessoa escolher: os vários do mesmo órgão ou, quando nenhum é do
 * mesmo órgão, todos os em vigor do tipo (de saída, nenhum escolhido).
 * Mesmo documento = mesmo órgão (certidões estaduais/municipais, CREA, SICAF) ou, sem órgão para
 * comparar, o mesmo nome sem as datas ("Procuração Ana - Validade 2024" → "... 2025").
 */
function alvoSemLote(linha, docs) {
  const tipo = tipoDocumento(linha?.tipo);
  if (!tipo) return { id: null, candidatos: [], opcoes: [] };
  const ativos = (docs || []).filter((d) => d && d.ativo !== false && d.tipo === linha.tipo);
  let candidatos = [];
  let opcoes = [];
  if (tipo.unico) {
    candidatos = ativos;
    if (candidatos.length > 1) opcoes = candidatos;
  } else if (TIPOS_POR_ORGAO.includes(tipo.id)) {
    candidatos = ativos.filter((d) => mesmoOrgao(linha, d));
    // sem o do mesmo órgão: o de mesmo nome (sem as datas) que não diz de que órgão é
    if (candidatos.length === 0) {
      candidatos = ativos.filter(
        (d) => mesmoNome(linha, d) && !normal(d.orgao_emissor) && ufsDoDoc(d).size === 0
      );
    }
    if (candidatos.length > 1) opcoes = candidatos;
    else if (candidatos.length === 0) opcoes = ativos;
  } else {
    // CNH, procuração, contrato, balanço…: o de mesmo nome sem as datas
    candidatos = ativos.filter((d) => mesmoNome(linha, d));
    if (candidatos.length > 1) opcoes = candidatos;
  }
  if (linha?.substituiEscolhido !== undefined && linha?.substituiEscolhido !== null) {
    const escolhido = ativos.find((d) => d.id === linha.substituiEscolhido);
    return { id: escolhido ? escolhido.id : null, candidatos, opcoes, escolhido: true };
  }
  return { id: candidatos.length === 1 ? candidatos[0].id : null, candidatos, opcoes };
}

/**
 * O documento em vigor que a linha substitui.
 * @returns {{ id: string | null, candidatos: object[], opcoes: object[], escolhido?: boolean,
 *   repetido?: boolean }} candidatos com 2+ e id null = a pessoa escolhe; repetido = uma linha
 *   anterior (marcada e substituindo) já substitui o mesmo documento.
 */
export function alvoDaSubstituicao(linha, linhas, docs) {
  const r = alvoSemLote(linha, docs);
  if (!r.id) return r;
  for (const outra of linhas || []) {
    if (outra?.chave === linha?.chave) break;
    if (
      outra?.marcada !== false &&
      outra?.novaVersao !== false &&
      alvoSemLote(outra, docs).id === r.id
    ) {
      return { ...r, id: null, repetido: true };
    }
  }
  return r;
}

/** a certidão lida vale menos tempo que a que está em vigor (é mais antiga): não deve substituir */
/**
 * O documento em vigor igual à linha (mesmo tipo, mesmo nome e mesma validade): o mesmo arquivo
 * enviado de novo. A linha começa desmarcada para não duplicar a biblioteca.
 */
export function jaNaBiblioteca(linha, docs) {
  const nome = normal(linha?.nome);
  if (!nome || !linha?.tipo) return null;
  const validade = String(linha.validade || "");
  return (
    (docs || []).find(
      (d) =>
        d &&
        d.ativo !== false &&
        d.tipo === linha.tipo &&
        normal(d.nome) === nome &&
        String(d.validade || "") === validade
    ) || null
  );
}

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
  // o nome do arquivo que já diz o que é fica ("9- CND Municipal - 04-12-2026"); genérico, troca
  if (r.nome && r.nome !== "Documento" && (!String(l.nome ?? "").trim() || nomeGenerico(l.nome))) {
    l.nome = String(r.nome).slice(0, 200);
  }
  for (const campo of ["numero", "orgao_emissor", "emissao", "validade", "uf", "municipio"]) {
    if (r[campo]) l[campo] = r[campo];
  }
  if (l.emissao && l.validade && l.emissao > l.validade) l.emissao = "";
  return l;
}

/**
 * O formulário de um documento (Novo documento / Nova versão) depois da leitura: só os campos
 * vazios; o nome tirado de um arquivo genérico ("scan001") conta como vazio; o tipo só no novo.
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
  if (
    r.nome &&
    r.nome !== "Documento" &&
    (vazio(f.nome) || (f.nome === nomeDoArquivo && nomeGenerico(f.nome)))
  ) {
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

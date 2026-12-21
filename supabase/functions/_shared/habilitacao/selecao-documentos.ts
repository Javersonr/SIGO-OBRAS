/**
 * Quais documentos da biblioteca vão para o envelope da habilitação (spec 2026-12-21 §A). Decisão do dono: sem
 * ninguém escolher, só o que o edital pede e as certidões essenciais, e o tipo com vários documentos em vigor volta
 * para o usuário escolher. O tipo "outro" só entra escolhido um a um (`documentoIds`): no padrão ele é só listado. Documento pessoal ou de outra obra não pode ir parar num envelope por
 * estar na biblioteca. Puro: sem Deno e sem import de URL.
 */
import {
  IDS_TIPO_DOCUMENTO,
  situacaoDaValidade,
  TIPOS_ESSENCIAIS,
  type DocumentoBiblioteca,
} from "./documentos-regras.ts";

export interface Selecao<D> {
  copiar: D[];
  vencidos: D[];
  /** Tipos com documento em vigor que só entram escolhidos um a um. */
  escolher: { tipo: string; documentos: D[] }[];
  /** Tipos do pedido sem nenhum documento (nem vencido, que aparece em `vencidos`). */
  faltam: string[];
  /** Ids pedidos que não estão em vigor na biblioteca da empresa. */
  foraDaBiblioteca: string[];
  /** No padrão: os documentos em vigor do tipo "outro", que não são copiados (o usuário vê que existem). */
  outros: D[];
}

/**
 * `documentos`: os ativos da biblioteca, já na ordem em que serão copiados. `tipos` e `documentoIds` são
 * alternativas (os dois nulos = o padrão). `comCopia`: ids dos documentos que já têm cópia na oportunidade; num tipo
 * com vários, é a escolha que o usuário já fez.
 */
export function selecionarDocumentos<D extends DocumentoBiblioteca>(p: {
  documentos: readonly D[];
  hojeISO: string;
  tipos: readonly string[] | null;
  documentoIds: readonly string[] | null;
  exigidos: ReadonlySet<string>;
  comCopia: ReadonlySet<string>;
  /** A sessão (futura): a escolha já feita que vence antes dela não resolve o tipo se outro documento a cobre. */
  sessaoISO?: string | null;
}): Selecao<D> {
  const vencido = (d: D) => situacaoDaValidade(d.validade, p.hojeISO).situacao === "vencido";
  const valeNaSessao = (d: D) =>
    !p.sessaoISO || situacaoDaValidade(d.validade, p.sessaoISO).situacao !== "vencido";
  if (p.documentoIds) {
    const pedidos = new Set(p.documentoIds);
    const achados = p.documentos.filter((d) => pedidos.has(d.id));
    const idsAchados = new Set(achados.map((d) => d.id));
    return {
      copiar: achados.filter((d) => !vencido(d)),
      vencidos: achados.filter(vencido),
      escolher: [],
      faltam: [],
      foraDaBiblioteca: p.documentoIds.filter((id) => !idsAchados.has(id)),
      outros: [],
    };
  }

  const essenciais = new Set<string>(TIPOS_ESSENCIAIS);
  const escopo =
    p.tipos ??
    IDS_TIPO_DOCUMENTO.filter((t) => t !== "outro" && (p.exigidos.has(t) || essenciais.has(t)));
  const doEscopo = p.documentos.filter((d) => escopo.includes(d.tipo));
  const validos = doEscopo.filter((d) => !vencido(d));
  const copiar = new Set<D>();
  const escolher: Selecao<D>["escolher"] = [];
  for (const tipo of escopo) {
    const doTipo = validos.filter((d) => d.tipo === tipo);
    const jaEscolhidos = doTipo.filter((d) => p.comCopia.has(d.id));
    if (tipo === "outro") {
      if (doTipo.length > 0) escolher.push({ tipo, documentos: doTipo });
    } else if (p.tipos || doTipo.length < 2) {
      doTipo.forEach((d) => copiar.add(d));
    } else if (
      jaEscolhidos.length > 0 &&
      // a escolha feita vence antes da sessão e outro documento vale nela: o usuário escolhe de novo
      (jaEscolhidos.some(valeNaSessao) ||
        !doTipo.some((d) => !p.comCopia.has(d.id) && valeNaSessao(d)))
    ) {
      jaEscolhidos.forEach((d) => copiar.add(d));
    } else {
      escolher.push({ tipo, documentos: doTipo });
    }
  }
  return {
    copiar: validos.filter((d) => copiar.has(d)),
    vencidos: doEscopo.filter(vencido),
    escolher,
    faltam: escopo.filter((t) => !doEscopo.some((d) => d.tipo === t)),
    foraDaBiblioteca: [],
    outros: p.tipos ? [] : p.documentos.filter((d) => d.tipo === "outro" && !vencido(d)),
  };
}

/** Folga para o documento que mudou enquanto a cópia dele era feita. */
const FOLGA_DA_COPIA_MS = 5 * 60_000;

/**
 * A cópia que está na oportunidade ainda é a do documento da biblioteca? Compara a CRIAÇÃO da cópia, e não a última
 * mudança dela: mover o arquivo de pasta mexe no `updated_at` e faria uma certidão trocada na biblioteca passar por
 * atual. A troca no lugar não mexe na criação, então quem mudou depois da primeira cópia é copiado sempre: repete
 * trabalho, nunca deixa versão velha. Data ausente ou ilegível = não está em dia.
 */
export function copiaEstaEmDia(copiaCriadaEm: unknown, documentoMudouEm: unknown): boolean {
  if (typeof copiaCriadaEm !== "string" || typeof documentoMudouEm !== "string") return false;
  // NaN em qualquer lado: a comparação dá false
  return Date.parse(copiaCriadaEm) >= Date.parse(documentoMudouEm) + FOLGA_DA_COPIA_MS;
}

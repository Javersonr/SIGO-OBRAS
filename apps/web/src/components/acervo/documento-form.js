/**
 * Formulário de CAT/atestado do Acervo Técnico (DocumentoSheet) sem React: conversões
 * documento ↔ formulário, validação e gravação (documento + quantitativos). Usado também pelo
 * "Enviar vários" da aba Documentos, que grava o que a IA leu pelo MESMO caminho do formulário.
 */
import { ehSintese, inteiroOuNull, numeroOuNull, textoOuNull } from "./acervo-utils";

export const BUCKET_ACERVO = "certificados";
export const LIMITE_PDF = 25 * 1024 * 1024; // limite do bucket "certificados"

let seqChave = 0;
export const novaChave = () => `n${++seqChave}`;

const artsParaTexto = (arr) =>
  (Array.isArray(arr) ? arr : [])
    .map((x) => (typeof x === "string" ? x : x?.art || x?.numero || JSON.stringify(x)))
    .join("\n");

export function paraForm(d) {
  return {
    tipo: d?.tipo || "cat",
    numero: d?.numero || "",
    conselho: d?.conselho || "",
    art_numero: d?.art_numero || "",
    art_observacao: d?.art_observacao || "",
    contratante: d?.contratante || "",
    contratante_cnpj: d?.contratante_cnpj || "",
    contrato: d?.contrato || "",
    valor: d?.valor ?? "",
    data_inicio: d?.data_inicio || "",
    data_fim: d?.data_fim || "",
    objeto: d?.objeto || "",
    cidade: d?.cidade || "",
    uf: d?.uf || "",
    situacao: d?.situacao || "concluida",
    com_execucao: d?.com_execucao === true ? "sim" : d?.com_execucao === false ? "nao" : "ni",
    atividades: Array.isArray(d?.atividades) ? d.atividades : [],
    profissional_id: d?.profissional_id || "",
    profissional_nome: d?.profissional_nome || "",
    empresa_executora: d?.empresa_executora || "",
    cobre_arts: artsParaTexto(d?.cobre_arts),
    riscos: d?.riscos || "",
    observacoes: d?.observacoes || "",
    arquivo_ref: d?.arquivo_ref || null,
    ordem: d?.ordem ?? "",
    codigos_crea: (Array.isArray(d?.codigos_crea) ? d.codigos_crea : []).map((c) => ({
      ...c,
      _k: novaChave(),
      codigo: c?.codigo ?? "",
      descricao: c?.descricao ?? "",
      quantidade: c?.quantidade ?? "",
      unidade: c?.unidade ?? "",
    })),
  };
}

export function payloadDoc(f) {
  return {
    tipo: f.tipo,
    numero: textoOuNull(f.numero),
    conselho: textoOuNull(f.conselho),
    art_numero: textoOuNull(f.art_numero),
    art_observacao: textoOuNull(f.art_observacao),
    contratante: textoOuNull(f.contratante),
    contratante_cnpj: textoOuNull(f.contratante_cnpj),
    contrato: textoOuNull(f.contrato),
    valor: numeroOuNull(f.valor),
    data_inicio: f.data_inicio || null,
    data_fim: f.data_fim || null,
    objeto: textoOuNull(f.objeto),
    cidade: textoOuNull(f.cidade),
    uf: textoOuNull(f.uf)?.toUpperCase() ?? null,
    situacao: f.situacao,
    com_execucao: f.com_execucao === "sim" ? true : f.com_execucao === "nao" ? false : null,
    atividades: f.atividades,
    profissional_id: f.profissional_id || null,
    profissional_nome: textoOuNull(f.profissional_nome),
    empresa_executora: textoOuNull(f.empresa_executora),
    cobre_arts: String(f.cobre_arts || "")
      .split(/[\n,;]+/)
      .map((s) => s.trim())
      .filter(Boolean),
    riscos: textoOuNull(f.riscos),
    observacoes: textoOuNull(f.observacoes),
    arquivo_ref: f.arquivo_ref || null,
    ordem: inteiroOuNull(f.ordem),
    // campos extras do jsonb (se houver) são preservados pelo spread
    codigos_crea: f.codigos_crea
      .filter((c) => textoOuNull(c.codigo) || textoOuNull(c.descricao))
      .map(({ _k, ...c }) => ({
        ...c,
        codigo: textoOuNull(c.codigo),
        descricao: textoOuNull(c.descricao),
        quantidade: numeroOuNull(c.quantidade),
        unidade: textoOuNull(c.unidade),
      })),
  };
}

export function quantParaForm(q) {
  return {
    _k: q.id || novaChave(),
    id: q.id,
    categoria: q.categoria || "outro",
    descricao: q.descricao || "",
    quantidade: q.quantidade ?? "",
    unidade: q.unidade || "",
    especificacao: q.especificacao || "",
    na_atividade_tecnica: !!q.na_atividade_tecnica,
    sintese: ehSintese(q),
    observacao: q.observacao || "",
    ordem: q.ordem ?? null,
  };
}

export function quantPayload(r) {
  // observacao guarda a marca "síntese" (conta nos totais) ou "detalhe"
  const tinhaSintese = ehSintese(r);
  let observacao = r.observacao || null;
  if (r.sintese && !tinhaSintese) observacao = "síntese";
  if (!r.sintese && (tinhaSintese || !observacao)) observacao = "detalhe";
  return {
    categoria: r.categoria || "outro",
    descricao: String(r.descricao || "").trim(),
    quantidade: numeroOuNull(r.quantidade),
    unidade: textoOuNull(r.unidade),
    especificacao: textoOuNull(r.especificacao),
    na_atividade_tecnica: !!r.na_atividade_tecnica,
    observacao,
  };
}

export const quantVazia = (r) =>
  !String(r.descricao || "").trim() && String(r.quantidade ?? "") === "" && !r.especificacao;

/** Só as chaves que mudaram (update parcial não mexe no resto). */
export function diffCampos(novo, antigo) {
  const out = {};
  for (const k of Object.keys(novo)) {
    if (JSON.stringify(novo[k]) !== JSON.stringify(antigo[k])) out[k] = novo[k];
  }
  return out;
}

export async function emLotes(tarefas, tamanho = 6) {
  for (let i = 0; i < tarefas.length; i += tamanho) {
    await Promise.all(tarefas.slice(i, i + tamanho).map((t) => t()));
  }
}

/** O que impede salvar (mensagem para a pessoa) ou null. */
export function validarFormAcervo(form, linhas = []) {
  if (!textoOuNull(form?.numero) && !textoOuNull(form?.contratante) && !textoOuNull(form?.objeto)) {
    return "Informe ao menos o número, o contratante ou o objeto";
  }
  if (form.valor !== "" && form.valor !== null && numeroOuNull(form.valor) === null) {
    return "Valor do contrato inválido";
  }
  if (linhas.find((l) => !quantVazia(l) && !String(l.descricao).trim())) {
    return "Há quantitativo sem descrição";
  }
  return null;
}

/**
 * Grava o documento (cria ou atualiza só o que mudou) e os quantitativos (atualiza os alterados,
 * cria os novos, exclui os removidos). Erro no documento lança; erro em parte dos quantitativos
 * volta em erroQuantitativos (o documento já foi gravado: tentar de novo duplicaria linhas).
 * @returns {Promise<{ doc: object, erroQuantitativos: Error | null }>}
 */
export async function gravarDocumentoAcervo(
  entities,
  { empresaId, documento = null, quantitativos = [], form, linhas = [] }
) {
  const payload = payloadDoc(form);
  let doc = documento;
  if (documento?.id) {
    const mudou = diffCampos(payload, payloadDoc(paraForm(documento)));
    if (Object.keys(mudou).length) {
      doc = await entities.AcervoAtestado.update(documento.id, mudou);
    }
  } else {
    doc = await entities.AcervoAtestado.create({ ...payload, empresa_id: empresaId });
  }

  const originais = new Map(quantitativos.map((q) => [q.id, q]));
  let proxOrdem = quantitativos.reduce((m, q) => Math.max(m, Number(q.ordem) || 0), 0) + 1;
  const tarefas = [];
  const mantidos = new Set();
  for (const l of linhas) {
    if (quantVazia(l)) continue;
    const p = quantPayload(l);
    if (l.id && originais.has(l.id)) {
      mantidos.add(l.id);
      const mudou = diffCampos(p, quantPayload(quantParaForm(originais.get(l.id))));
      if (Object.keys(mudou).length) {
        tarefas.push(() => entities.AcervoQuantitativo.update(l.id, mudou));
      }
    } else {
      const ordem = proxOrdem++;
      tarefas.push(() =>
        entities.AcervoQuantitativo.create({
          ...p,
          ordem,
          empresa_id: empresaId,
          atestado_id: doc.id,
        })
      );
    }
  }
  for (const q of quantitativos) {
    if (!mantidos.has(q.id)) tarefas.push(() => entities.AcervoQuantitativo.delete(q.id));
  }
  try {
    await emLotes(tarefas);
  } catch (e) {
    return { doc, erroQuantitativos: e };
  }
  return { doc, erroQuantitativos: null };
}

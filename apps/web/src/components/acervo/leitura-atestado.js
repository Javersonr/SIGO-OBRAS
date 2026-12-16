/**
 * O que a IA leu de uma CAT/atestado (função ler-documento-ia, molde "atestado") → o formulário
 * do DocumentoSheet. Regra do dono (16/12): a IA PREENCHE e a pessoa confere antes de salvar —
 * só campos vazios recebem a leitura (no documento novo, também o tipo e a situação, que têm
 * valor padrão); quantitativos só entram sozinhos se a tabela estiver vazia, senão a tela pergunta.
 */
import { semAcento } from "./acervo-utils";
import { novaChave, quantParaForm, quantVazia } from "./documento-form";

const vazio = (v) =>
  v === null ||
  v === undefined ||
  (typeof v === "string" && !v.trim()) ||
  (Array.isArray(v) && v.length === 0);

const soDigitos = (s) => String(s ?? "").replace(/\D/g, "");
const nomeNormal = (s) =>
  semAcento(s)
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** nº da CAT/CAO só com dígitos e "/" (a regra da RPC 0152); sem dígito → null */
export function numeroCat(n) {
  const s = String(n ?? "").replace(/[^0-9/]/g, "");
  return /[0-9]/.test(s) ? s : null;
}

/** documento do acervo com o mesmo nº (fora o que está sendo editado) ou null */
export function catJaNoAcervo(numero, atestados, idAtual = null) {
  const alvo = numeroCat(numero);
  if (!alvo) return null;
  return (
    (atestados || []).find((a) => a && a.id !== idAtual && numeroCat(a.numero) === alvo) || null
  );
}

/**
 * O profissional do Quadro técnico que a CAT cita: pelo registro (dígitos iguais) e, se não der,
 * pelo nome igual (sem acento e caixa). Só quando há EXATAMENTE um candidato; senão null.
 */
export function profissionalDoQuadro(profissionais, nome, registro) {
  const ativos = (profissionais || []).filter((p) => p && p.ativo !== false);
  const reg = soDigitos(registro);
  if (reg.length >= 4) {
    const porRegistro = ativos.filter((p) => soDigitos(p.registro) === reg);
    if (porRegistro.length === 1) return porRegistro[0];
  }
  const n = nomeNormal(nome);
  if (!n) return null;
  const porNome = ativos.filter((p) => nomeNormal(p.nome) === n);
  return porNome.length === 1 ? porNome[0] : null;
}

const cnpjFormatado = (d) =>
  /^\d{14}$/.test(String(d ?? ""))
    ? `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`
    : d || "";

/** a leitura → linhas da tabela de quantitativos (formato do formulário) */
export function linhasDaLeitura(quantitativos) {
  return (Array.isArray(quantitativos) ? quantitativos : []).map((q) =>
    quantParaForm({
      categoria: q?.categoria,
      descricao: q?.descricao,
      quantidade: q?.quantidade,
      unidade: q?.unidade,
      especificacao: q?.especificacao,
      na_atividade_tecnica: q?.na_atividade_tecnica,
      observacao: q?.observacao,
    })
  );
}

/**
 * Mistura a leitura no formulário.
 * @param {object} form formulário atual (paraForm)
 * @param {object[]} linhas quantitativos atuais (quantParaForm)
 * @param {object} lido resultado da função (AtestadoLido)
 * @param {object[]} profissionais Quadro técnico
 * @param {{ novo?: boolean }} opcoes novo = documento ainda não gravado (tipo e situação da IA valem)
 * @returns {{ form: object, linhas: object[], linhasLidas: object[],
 *   conflito: { atuais: number, lidos: number } | null, preenchidos: string[] }}
 */
export function aplicarLeituraAtestado(form, linhas, lido, profissionais = [], opcoes = {}) {
  const r = lido || {};
  const novo = { ...form };
  const preenchidos = [];
  const pegar = (campo, valor, rotulo = campo) => {
    if (vazio(valor) || !vazio(novo[campo])) return;
    novo[campo] = valor;
    preenchidos.push(rotulo);
  };

  if (opcoes.novo) {
    if (r.tipo && r.tipo !== novo.tipo) {
      novo.tipo = r.tipo;
      preenchidos.push("tipo");
    }
    if (r.situacao && r.situacao !== novo.situacao) {
      novo.situacao = r.situacao;
      preenchidos.push("situacao");
    }
  }
  pegar("numero", r.numero);
  pegar("conselho", r.conselho);
  pegar("art_numero", r.art_numero);
  pegar("contratante", r.contratante);
  pegar("contratante_cnpj", r.contratante_cnpj ? cnpjFormatado(r.contratante_cnpj) : null);
  pegar("contrato", r.contrato);
  pegar("valor", typeof r.valor === "number" ? r.valor : null);
  pegar("data_inicio", r.data_inicio);
  pegar("data_fim", r.data_fim);
  pegar("objeto", r.objeto);
  pegar("cidade", r.cidade);
  pegar("uf", r.uf);
  pegar("empresa_executora", r.empresa_executora);
  pegar("atividades", Array.isArray(r.atividades) ? r.atividades : []);
  pegar("cobre_arts", Array.isArray(r.cobre_arts) ? r.cobre_arts.join("\n") : "");
  if (novo.com_execucao === "ni" && typeof r.com_execucao === "boolean") {
    novo.com_execucao = r.com_execucao ? "sim" : "nao";
    preenchidos.push("com_execucao");
  }
  if (vazio(novo.codigos_crea) && Array.isArray(r.codigos_crea) && r.codigos_crea.length) {
    novo.codigos_crea = r.codigos_crea.map((c) => ({
      _k: novaChave(),
      codigo: c?.codigo ?? "",
      descricao: c?.descricao ?? "",
      quantidade: c?.quantidade ?? "",
      unidade: c?.unidade ?? "",
    }));
    preenchidos.push("codigos_crea");
  }
  if (!novo.profissional_id && vazio(novo.profissional_nome)) {
    const prof = profissionalDoQuadro(profissionais, r.profissional_nome, r.profissional_registro);
    if (prof) {
      novo.profissional_id = prof.id;
      novo.profissional_nome = r.profissional_nome || prof.nome || "";
      preenchidos.push("profissional");
    } else {
      pegar("profissional_nome", r.profissional_nome, "profissional");
    }
  }

  const linhasLidas = linhasDaLeitura(r.quantitativos);
  const atuais = (linhas || []).filter((l) => !quantVazia(l)).length;
  let novasLinhas = linhas || [];
  let conflito = null;
  if (linhasLidas.length) {
    if (atuais === 0) {
      novasLinhas = linhasLidas;
      preenchidos.push("quantitativos");
    } else {
      conflito = { atuais, lidos: linhasLidas.length };
    }
  }
  return { form: novo, linhas: novasLinhas, linhasLidas, conflito, preenchidos };
}

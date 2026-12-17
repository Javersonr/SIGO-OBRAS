/**
 * acoes — o que cada ação do contrato faz (§6.4, §7.1 a §7.3, §7.11 e §7.12), sobre a camada presa à
 * empresa (camada.ts) e com a IA, a cota e o registro de uso injetados. O index.ts só liga a rede, o
 * banco e a porta de entrada. Sem Deno e sem import de URL: roda no Node (node --test).
 *
 * Nesta rodada: estado, abrir_lote, ler_item, concluir_lote, registrar_edicao e limpeza. As outras
 * ações do contrato respondem `acao_desconhecida` (400) até a próxima rodada.
 */
import type { ChamarIA } from "../ia-processar/escalonamento.ts";
import { novoMedidor, type MedidorUso } from "../ia-processar/ia-uso.ts";
import { soDigitos } from "../_shared/documentos/formatos.ts";
import { lerPedidoTexto } from "../_shared/financeiro/pedido-texto.ts";
import type { Acao } from "./acesso.ts";
import { BUCKET, ErroAgente, type CamadaAgente } from "./camada.ts";
import {
  dataBrasilia,
  decidirNotaSozinha,
  type CandidataNota,
  type RespostaCandidatas,
} from "./casamento.ts";
import {
  hashGrupo,
  hashMensagem,
  respostaErro,
  respostaOk,
  statusDoCodigo,
  type Modo,
} from "./contrato.ts";
import { LIMITE_ARQUIVO, lerItemComIA, verificarArquivo, type LeituraItem } from "./leitura.ts";
import {
  criarAviso,
  montarDespesaDeNota,
  montarLote,
  resultadoDoLote,
  type DespesaPlano,
  type DocumentoPlano,
  type EntradaMontagem,
  type ItemMontagem,
  type PlanoLote,
} from "./montagem.ts";

// ------------------------------------------------------------------ tipos

export interface ConfigCanal {
  id: string;
  empresa_id: string;
  modo: Modo;
  grupos_hash: string[];
  cota_leituras_dia: number;
  valor_alerta: number | null;
  data_corte: string;
}

export interface Dependencias {
  camada: CamadaAgente;
  config: ConfigCanal;
  agora: Date;
  /** consome uma leitura da cota de IA do canal (§6.7); false = negada ou limitador fora (T8) */
  consumirCotaIA(): Promise<boolean>;
  chamarIA: ChamarIA;
  /** grava o consumo de IA da requisição (ia_uso); erro fica só no log */
  registrarUso(m: MedidorUso): Promise<void>;
  /** _shared/openai.ts:validarRef — lança com ref fora do formato */
  validarRef(ref: string): unknown;
}

export interface RespostaAcao {
  status: number;
  corpo: Record<string, unknown>;
  /** texto fixo para o log ("<codigo> [pg]"): nunca dado da mensagem */
  log?: string;
}

// deno-lint-ignore no-explicit-any
type Linha = Record<string, any>;

const DIA = 86400000;
const MIMES: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};
const MAX_ARQUIVOS = 5;
const MAX_TEXTO = 10000;
const MAX_DESPESAS = 5;
const ECO = "[Agente de Despesas]";
const FINAIS = new Set(["lido", "nao_lido", "recusado", "sem_sinal"]);
const MENSAGENS: Record<string, string> = {
  grupo_nao_cadastrado: "Grupo não cadastrado no SIGO",
  lote_nao_encontrado: "Lote não encontrado",
  arquivo_nao_enviado: "O arquivo ainda não foi enviado",
  itens_pendentes: "Há itens ainda não lidos",
  modo_mudou: "O modo do canal mudou desde a abertura do lote",
  documento_nao_encontrado: "Documento não encontrado",
  documento_ja_resolvido: "O documento já foi resolvido",
  despesa_invalida: "Despesa inválida",
  modo_ensaio: "Ação indisponível no modo ensaio",
  acao_desconhecida: "Ação ainda não disponível nesta versão do SIGO",
  indisponivel: "SIGO indisponível no momento. Tente de novo em instantes.",
  entrada_invalida: "Pedido fora do contrato",
};

function erro(codigo: string, campo?: string): RespostaAcao {
  return {
    status: statusDoCodigo(codigo),
    corpo: respostaErro(codigo, MENSAGENS[codigo] ?? codigo, campo),
  };
}
const ok = (modo: Modo, dados: Record<string, unknown>): RespostaAcao => ({
  status: 200,
  corpo: respostaOk(modo, dados),
});

/** "comprovantes/<empresa>/agente-despesas/..." → caminho dentro do bucket */
const caminhoDaRef = (ref: string) => ref.slice(BUCKET.length + 1);
const isoCurto = (v: unknown) => new Date(String(v)).toISOString().replace(".000Z", "Z");

function refDoItem(empresa: string, modo: Modo, itemId: string, mime: string, agora: Date): string {
  const ext = MIMES[mime];
  if (modo === "ensaio") return `${BUCKET}/${empresa}/agente-despesas/ensaio/${itemId}.${ext}`;
  const [ano, mes] = dataBrasilia(agora).split("-");
  return `${BUCKET}/${empresa}/agente-despesas/real/${ano}/${mes}/${itemId}.${ext}`;
}

async function cnpjDaEmpresa(d: Dependencias): Promise<string[]> {
  const e = await d.camada.empresa<{ cnpj: string | null }>("cnpj");
  const c = soDigitos(e?.cnpj ?? "");
  return c ? [c] : [];
}

/** Remove objetos do Storage preso à empresa. Falha não derruba a ação: devolve quantos saíram. */
async function removerObjetos(d: Dependencias, refs: string[]): Promise<number> {
  const lista = [
    ...new Set(refs.filter((r) => typeof r === "string" && r.startsWith(`${BUCKET}/`))),
  ];
  if (!lista.length) return 0;
  try {
    const r = await d.camada.storage.from(BUCKET).remove(lista.map(caminhoDaRef));
    if (r.error) return 0;
    return lista.length;
  } catch {
    return 0;
  }
}

/** Refs que já viraram anexo ou documento: nunca saem do Storage. */
async function refsProtegidas(d: Dependencias, refs: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  if (!refs.length) return out;
  const anexos = await d.camada.lerLinhas<{ url: string }>("transacao_anexo", "url", (q) =>
    q.in("url", refs)
  );
  const docs = await d.camada.lerLinhas<{ arquivo_ref: string }>(
    "agente_despesas_documento",
    "arquivo_ref",
    (q) => q.in("arquivo_ref", refs)
  );
  for (const a of anexos) out.add(a.url);
  for (const x of docs) out.add(x.arquivo_ref);
  return out;
}

// ------------------------------------------------------------------ estado

async function estado(d: Dependencias): Promise<RespostaAcao> {
  const e = await d.camada.empresa<{ nome: string | null }>("nome");
  return ok(d.config.modo, {
    empresa_nome: e?.nome ?? null,
    cota_leituras_dia: d.config.cota_leituras_dia,
    data_corte: d.config.data_corte,
    grupos_cadastrados: d.config.grupos_hash.length,
    grupos_hash: d.config.grupos_hash,
  });
}

// ------------------------------------------------------------------ abrir_lote (§6.4 e §7.1)

interface MensagemLote {
  id: string;
  enviada_em: string;
  tipo: "texto" | "imagem" | "documento" | "audio" | "outro";
  texto: string | null;
  arquivo: { nome: string | null; mime: string; tamanho: number; sha256: string | null } | null;
  recusa: "formato" | "tamanho" | "download" | null;
}
interface EntradaAbrir {
  lote: {
    chave: string;
    grupo: string;
    remetente: { chave: string; nome: string };
    mensagens: MensagemLote[];
  };
}

function conclusaoGuardada(lote: Linha): Record<string, unknown> {
  const r = lote.resposta;
  if (r && typeof r === "object" && typeof r.resultado === "string") return r;
  return respostaOk(lote.modo, {
    lote_id: lote.id,
    resultado: lote.resultado,
    motivo_ignorada: lote.motivo_ignorada ?? null,
    primeira_mensagem_em: isoCurto(lote.primeira_mensagem_em),
    remetente_nome: lote.remetente_nome ?? null,
    despesas: [],
    documentos: [],
    avisos_lote: [],
  });
}

async function estadoDoLote(d: Dependencias, lote: Linha): Promise<RespostaAcao> {
  const itens = await d.camada.lerLinhas<Linha>(
    "agente_despesas_item",
    "id,indice,tipo,estado,motivo,arquivo_ref,arquivo_mime",
    (q) => q.eq("lote_id", lote.id)
  );
  itens.sort((a, b) => a.indice - b.indice);
  const saida = [];
  for (const i of itens) {
    let envio = null;
    if (i.estado === "aguardando_envio" && i.arquivo_ref) {
      const r = await d.camada.storage
        .from(BUCKET)
        .createSignedUploadUrl(caminhoDaRef(i.arquivo_ref));
      if (r.error || !r.data) return erro("indisponivel");
      envio = { url: r.data.signedUrl, metodo: "PUT", content_type: i.arquivo_mime };
    }
    saida.push({
      indice: i.indice,
      tipo: i.tipo,
      estado: i.estado,
      motivo: i.motivo ?? null,
      envio,
    });
  }
  return ok(d.config.modo, {
    lote_id: lote.id,
    situacao: lote.situacao,
    itens: saida,
    conclusao: lote.situacao === "concluido" ? conclusaoGuardada(lote) : null,
  });
}

async function abrirLote(d: Dependencias, e: EntradaAbrir): Promise<RespostaAcao> {
  const { camada, config, agora } = d;
  const l = e.lote;
  const grupoHash = await hashGrupo(l.grupo);
  if (!config.grupos_hash.includes(grupoHash)) return erro("grupo_nao_cadastrado");

  const lerPorChave = () =>
    camada.lerUma<Linha>("agente_despesas_lote", "*", (q) => q.eq("chave", l.chave));
  const existente = await lerPorChave();
  if (existente) return estadoDoLote(d, existente);

  const msgs = l.mensagens
    .map((m, i) => ({ m, i }))
    .sort((a, b) => Date.parse(a.m.enviada_em) - Date.parse(b.m.enviada_em) || a.i - b.i)
    .map((x) => x.m);
  const hashes = await Promise.all(msgs.map((m) => hashMensagem(l.grupo, m.id)));

  // T24: mensagem que já está em outro lote da empresa sai deste
  const outros = await camada.lerLinhas<{ mensagens_hash: string[] }>(
    "agente_despesas_lote",
    "id,mensagens_hash",
    (q) => q.overlaps("mensagens_hash", hashes),
    100
  );
  const ja = new Set(outros.flatMap((o) => o.mensagens_hash ?? []));
  let ficam = msgs.map((m, i) => ({ m, h: hashes[i] })).filter((x) => !ja.has(x.h));
  const repetidas = msgs.length - ficam.length;

  const loteId = crypto.randomUUID();
  const base = {
    id: loteId,
    config_id: config.id,
    chave: l.chave,
    modo: config.modo,
    grupo_hash: grupoHash,
    remetente_hash: l.remetente.chave,
    remetente_nome: l.remetente.nome,
    mensagens_repetidas: repetidas,
    primeira_mensagem_em: msgs[0].enviada_em,
    ultima_mensagem_em: msgs[msgs.length - 1].enviada_em,
  };
  const avisosRepetidas =
    repetidas > 0 ? [criarAviso("mensagem_ja_processada", { n: String(repetidas) })] : [];

  const gravarLote = async (linha: Record<string, unknown>) => {
    try {
      await camada.inserir("agente_despesas_lote", [linha]);
      return null;
    } catch (falha) {
      if (!(falha instanceof ErroAgente) || falha.codigo !== "unico") throw falha;
      const outro = await lerPorChave();
      if (!outro) throw new ErroAgente("banco", "23505");
      return outro;
    }
  };
  const ignorarNaHora = async (motivo: string, mensagensHash: string[], itens: Linha[]) => {
    const resposta = respostaOk(config.modo, {
      lote_id: loteId,
      resultado: "ignorada",
      motivo_ignorada: motivo,
      primeira_mensagem_em: isoCurto(base.primeira_mensagem_em),
      remetente_nome: base.remetente_nome,
      despesas: [],
      documentos: [],
      avisos_lote: avisosRepetidas,
    });
    const corrida = await gravarLote({
      ...base,
      mensagens_hash: mensagensHash,
      texto_original: null,
      situacao: "concluido",
      resultado: "ignorada",
      motivo_ignorada: motivo,
      resposta,
    });
    if (corrida) return estadoDoLote(d, corrida);
    if (itens.length)
      await camada.inserir(
        "agente_despesas_item",
        itens.map((i) => ({ ...i, lote_id: loteId }))
      );
    return estadoDoLote(d, { id: loteId, situacao: "concluido", resposta, modo: config.modo });
  };

  if (!ficam.length) return ignorarNaHora("repetida", [], []);
  ficam = ficam.filter((x) => !(x.m.texto ?? "").trimStart().startsWith(ECO));
  if (!ficam.length) return ignorarNaHora("eco", [], []);

  // item 0: o texto e as legendas, juntados com uma linha em branco, exatamente como vieram
  const partes = ficam
    .filter((x) => ["texto", "imagem", "documento"].includes(x.m.tipo))
    .map((x) => x.m.texto)
    .filter((t): t is string => typeof t === "string" && t.length > 0);
  const textoInteiro = partes.join("\n\n");
  const texto = textoInteiro.slice(0, MAX_TEXTO);
  const itens: Linha[] = [];
  let temOutros = false;
  let sinal = false;
  // legenda de arquivo também vai à IA (revisão de 07/12): "Pagar só a entrada dessa fatura" não tem valor nem
  // chave, mas diz que é uma parte. Sem sinal de pedido, ela só ajuda a despesa do documento (valor e projeto),
  // nunca vira despesa sozinha (montagem)
  const comArquivo = ficam.some(
    (x) => (x.m.tipo === "imagem" || x.m.tipo === "documento") && !!x.m.arquivo
  );
  if (texto) {
    sinal = lerPedidoTexto(texto, { documentosIgnorados: await cnpjDaEmpresa(d) }).sinal;
    itens.push({
      id: crypto.randomUUID(),
      indice: 0,
      tipo: "texto",
      estado: sinal || comArquivo ? "pendente" : "sem_sinal",
    });
  }
  let indice = 1;
  let aceitos = 0;
  for (const { m } of ficam) {
    if (m.tipo === "texto") continue;
    if ((m.tipo === "imagem" || m.tipo === "documento") && !m.arquivo && !m.recusa) continue;
    temOutros = true;
    const id = crypto.randomUUID();
    if (m.tipo === "audio" || m.tipo === "outro") {
      itens.push({ id, indice: indice++, tipo: m.tipo, estado: "nao_lido", motivo: m.tipo });
      continue;
    }
    const a = m.arquivo;
    const mime = a && MIMES[a.mime] ? a.mime : null;
    const linha: Linha = {
      id,
      indice: indice++,
      tipo: "arquivo",
      arquivo_nome: a?.nome ? a.nome.slice(0, 200) : null,
      arquivo_mime: mime,
      arquivo_tamanho: a && a.tamanho >= 1 && a.tamanho <= LIMITE_ARQUIVO ? a.tamanho : null,
      arquivo_sha256: a?.sha256 ? a.sha256.toLowerCase() : null,
    };
    let recusa: string | null = m.recusa;
    if (!recusa && !mime) recusa = "formato";
    if (!recusa && (!a || a.tamanho < 1 || a.tamanho > LIMITE_ARQUIVO)) recusa = "tamanho";
    if (!recusa && aceitos >= MAX_ARQUIVOS) recusa = "arquivos_demais";
    if (recusa) {
      itens.push({ ...linha, estado: "recusado", motivo: recusa });
    } else {
      aceitos++;
      itens.push({
        ...linha,
        estado: "aguardando_envio",
        arquivo_ref: refDoItem(camada.empresaId, config.modo, id, mime as string, agora),
      });
    }
  }
  const mensagensHash = ficam.map((x) => x.h);

  // D8 sem IA: só texto, e sem sinal de pedido → conversa, sem guardar o texto
  if (!temOutros && !sinal) return ignorarNaHora("conversa", mensagensHash, itens);

  const corrida = await gravarLote({
    ...base,
    mensagens_hash: mensagensHash,
    texto_original: texto || null,
    situacao: "aberto",
  });
  if (corrida) return estadoDoLote(d, corrida);
  await camada.inserir(
    "agente_despesas_item",
    itens.map((i) => ({ ...i, lote_id: loteId }))
  );
  return estadoDoLote(d, { id: loteId, situacao: "aberto", modo: config.modo });
}

// ------------------------------------------------------------------ ler_item (§7.2)

const naoEncontrado = (e: { message?: string; statusCode?: string | number } | null) =>
  !!e && (/not.?found/i.test(String(e.message ?? "")) || String(e.statusCode ?? "") === "404");

async function baixarConferido(
  d: Dependencias,
  item: Linha
): Promise<"ok" | "diferente" | "nao_enviado" | "indisponivel"> {
  const r = await d.camada.storage.from(BUCKET).download(caminhoDaRef(item.arquivo_ref));
  if (r.error) return naoEncontrado(r.error) ? "nao_enviado" : "indisponivel";
  if (!r.data) return "nao_enviado";
  const bytes = new Uint8Array(await r.data.arrayBuffer());
  const v = await verificarArquivo(bytes, {
    mime: item.arquivo_mime,
    tamanho: item.arquivo_tamanho,
    sha256: item.arquivo_sha256,
  });
  return v.ok ? "ok" : "diferente";
}

function respostaItem(modo: Modo, i: Linha, tentarDeNovo = false): RespostaAcao {
  return ok(modo, {
    indice: i.indice,
    estado: i.estado,
    classe: i.classe ?? null,
    motivo: i.motivo ?? null,
    tentar_de_novo: tentarDeNovo,
  });
}

async function lerItem(
  d: Dependencias,
  e: { lote_id: string; indice: number }
): Promise<RespostaAcao> {
  const { camada } = d;
  const lote = await camada.porId<Linha>(
    "agente_despesas_lote",
    e.lote_id,
    "id,modo,situacao,texto_original,primeira_mensagem_em"
  );
  if (!lote) return erro("lote_nao_encontrado");
  const item = await camada.lerUma<Linha>("agente_despesas_item", "*", (q) =>
    q.eq("lote_id", lote.id).eq("indice", e.indice)
  );
  if (!item) return erro("entrada_invalida", "indice");
  if (FINAIS.has(item.estado) || lote.situacao === "concluido")
    return respostaItem(d.config.modo, item);

  const atualizar = (patch: Linha) => camada.atualizar("agente_despesas_item", item.id, patch);
  if (item.tipo === "arquivo" && item.estado === "aguardando_envio") {
    const conf = await baixarConferido(d, item);
    if (conf === "nao_enviado") return erro("arquivo_nao_enviado");
    if (conf === "indisponivel") return erro("indisponivel");
    if (conf === "diferente") {
      const saiu = (await removerObjetos(d, [item.arquivo_ref])) > 0;
      const patch = {
        estado: "recusado",
        motivo: "arquivo_diferente",
        ...(saiu ? { arquivo_ref: null } : {}),
      };
      await atualizar(patch);
      return respostaItem(d.config.modo, { ...item, ...patch });
    }
    await atualizar({ estado: "pendente" });
  }

  const medidor = novoMedidor();
  let r;
  try {
    if (item.tipo === "arquivo") {
      d.validarRef(item.arquivo_ref);
      r = await lerItemComIA({
        tipo: "arquivo",
        ref: item.arquivo_ref,
        chamarIA: d.chamarIA,
        medidor,
        cotaOk: await d.consumirCotaIA(),
        iaTentativas: item.ia_tentativas ?? 0,
      });
    } else {
      r = await lerItemComIA({
        tipo: "texto",
        texto: lote.texto_original ?? "",
        // a data sem ano do texto ("27/11") é ancorada no dia da mensagem, em Brasília
        dataMensagem: lote.primeira_mensagem_em
          ? dataBrasilia(isoCurto(lote.primeira_mensagem_em))
          : undefined,
        documentosIgnorados: await cnpjDaEmpresa(d),
        chamarIA: d.chamarIA,
        medidor,
        cotaOk: await d.consumirCotaIA(),
        iaTentativas: item.ia_tentativas ?? 0,
      });
    }
  } finally {
    await d.registrarUso(medidor);
  }

  const patch: Linha = {
    estado: r.estado,
    classe: r.classe,
    motivo: r.motivo,
    leitura: r.leitura,
    ia_tentativas: (item.ia_tentativas ?? 0) + (r.somarTentativa ? 1 : 0),
  };
  // ensaio: o arquivo sai do Storage logo depois da leitura (T13)
  if (lote.modo === "ensaio" && item.tipo === "arquivo" && r.estado !== "pendente") {
    if ((await removerObjetos(d, [item.arquivo_ref])) > 0) patch.arquivo_ref = null;
    else patch.motivo = "ensaio_arquivo_nao_removido";
  }
  await atualizar(patch);
  return respostaItem(d.config.modo, { ...item, ...patch }, r.tentarDeNovo);
}

// ------------------------------------------------------------------ concluir_lote (§6.4 e §7.3)

async function emLotes<T>(ids: string[], ler: (fatia: string[]) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  const unicos = [...new Set(ids)];
  for (let i = 0; i < unicos.length; i += 200) out.push(...(await ler(unicos.slice(i, i + 200))));
  return out;
}

async function carregarHistorico(
  d: Dependencias,
  lote: Linha,
  fornecedores: Linha[],
  chavesNfe: string[]
): Promise<EntradaMontagem["historico"]> {
  const { camada, agora } = d;
  const lancs = await camada.lerLinhas<Linha>(
    "agente_despesas_lancamento",
    "lote_id,transacao_id,created_at,chaves_pix,linha_digitavel,copia_e_cola_sha256,arquivos_sha256,documento_favorecido",
    (q) => q.gte("created_at", new Date(agora.getTime() - 180 * DIA).toISOString()),
    5000
  );
  const doLote = new Set(lancs.filter((x) => x.lote_id === lote.id).map((x) => x.transacao_id));
  const outros = lancs.filter((x) => x.lote_id !== lote.id);
  const lotes = await emLotes(
    outros.map((x) => x.lote_id),
    (f) =>
      camada.lerLinhas<Linha>("agente_despesas_lote", "id,remetente_hash,grupo_hash", (q) =>
        q.in("id", f)
      )
  );
  const lotePorId = new Map(lotes.map((x) => [x.id, x]));
  const txs = await emLotes(
    outros.map((x) => x.transacao_id),
    (f) =>
      camada.lerLinhas<Linha>(
        "transacao_financeira",
        "id,valor,descricao,data,numero_documento,chave_nfe",
        (q) => q.in("id", f)
      )
  );
  const txPorId = new Map(txs.map((x) => [x.id, x]));
  const doMesmoGrupo = new Set(
    outros
      .filter((x) => lotePorId.get(x.lote_id)?.grupo_hash === lote.grupo_hash)
      .map((x) => x.transacao_id)
  );
  const lancamentos = outros
    .filter((x) => txPorId.has(x.transacao_id))
    .map((x) => ({
      transacao_id: x.transacao_id,
      lote_id: x.lote_id,
      criado_em: x.created_at,
      valor: Number(txPorId.get(x.transacao_id)!.valor ?? 0),
      descricao: txPorId.get(x.transacao_id)!.descricao ?? "",
      arquivos_sha256: x.arquivos_sha256 ?? [],
      linha_digitavel: x.linha_digitavel ?? null,
      copia_e_cola_sha256: x.copia_e_cola_sha256 ?? null,
      chaves_pix: x.chaves_pix ?? [],
      remetente_hash: lotePorId.get(x.lote_id)?.remetente_hash ?? null,
      mesmo_grupo: doMesmoGrupo.has(x.transacao_id),
      data: txPorId.get(x.transacao_id)!.data ? String(txPorId.get(x.transacao_id)!.data) : null,
      numero_documento: txPorId.get(x.transacao_id)!.numero_documento ?? null,
      chave_nfe: txPorId.get(x.transacao_id)!.chave_nfe ?? null,
      documento_favorecido: x.documento_favorecido ?? null,
    }));

  const colunas = "id,tipo,valor,data,descricao,chave_nfe,observacoes,fornecedor_id";
  const desde = dataBrasilia(new Date(agora.getTime() - 8 * DIA));
  const recentes = await camada.lerLinhas<Linha>(
    "transacao_financeira",
    colunas,
    (q) => q.gte("data", desde),
    5000
  );
  const porChave = chavesNfe.length
    ? await camada.lerLinhas<Linha>("transacao_financeira", colunas, (q) =>
        q.in("chave_nfe", chavesNfe)
      )
    : [];
  const dadosForn = new Map(fornecedores.map((f) => [f.id, f.dados_bancarios ?? null]));
  const vistas = new Set<string>();
  const despesas = [];
  for (const t of [...recentes, ...porChave]) {
    if (vistas.has(t.id) || doLote.has(t.id)) continue;
    vistas.add(t.id);
    if (
      String(t.tipo ?? "")
        .trim()
        .toLowerCase() !== "despesa"
    )
      continue;
    despesas.push({
      transacao_id: t.id,
      valor: Number(t.valor ?? 0),
      data: String(t.data ?? ""),
      descricao: t.descricao ?? "",
      chave_nfe: t.chave_nfe ?? null,
      observacoes: t.observacoes ?? null,
      fornecedor_dados_bancarios: t.fornecedor_id ? (dadosForn.get(t.fornecedor_id) ?? null) : null,
      mesmo_grupo: doMesmoGrupo.has(t.id),
    });
  }
  return { lancamentos, despesas };
}

function itemDeMontagem(i: Linha): ItemMontagem {
  return {
    indice: i.indice,
    tipo: i.tipo,
    estado: i.estado,
    motivo: i.motivo ?? null,
    leitura: (i.leitura as LeituraItem | null) ?? null,
    arquivo:
      i.tipo === "arquivo" && i.arquivo_sha256 && i.arquivo_mime
        ? {
            nome: i.arquivo_nome ?? null,
            mime: i.arquivo_mime,
            sha256: i.arquivo_sha256,
            ref: i.arquivo_ref ?? "",
          }
        : null,
  };
}

function linhaDoDocumento(loteId: string, doc: DocumentoPlano, candidatas: unknown[]): Linha {
  return {
    lote_id: loteId,
    indice: doc.indice,
    tipo: doc.tipo,
    arquivo_ref: doc.arquivo_ref,
    arquivo_nome: doc.arquivo_nome ? doc.arquivo_nome.slice(0, 200) : null,
    arquivo_sha256: doc.arquivo_sha256,
    emitente_nome: doc.emitente_nome ? doc.emitente_nome.slice(0, 200) : null,
    emitente_documento: doc.emitente_documento,
    valor: doc.valor,
    data_emissao: doc.data_emissao,
    numero: doc.documento?.numero ? String(doc.documento.numero).slice(0, 60) : null,
    chave_nfe: doc.chave_nfe,
    situacao: "aguardando",
    candidatas,
  };
}

const resumoCandidata = (c: CandidataNota) => ({
  transacao_id: c.transacao_id,
  descricao: c.descricao,
  valor: c.valor,
  data: c.data,
  mesmo_documento: c.mesmo_documento,
  mesmo_valor: c.mesmo_valor,
  tem_nota: c.tem_nota,
});

/**
 * O grupo do lote é de fundo fixo (0188)? Devolve o nome da conta do fundo. O vínculo existe mas a conta sumiu: ainda é
 * fundo fixo (o lançamento pago é recusado pela RPC; nunca cai para "em aberto").
 */
async function fundoFixoDoLote(
  d: Dependencias,
  lote: Linha
): Promise<{ conta_nome: string } | null> {
  if (!d.config.grupos_hash.includes(lote.grupo_hash)) return null;
  // a tabela não tem coluna id (a chave é canal + grupo): lerUma, que não ordena; no máximo uma linha
  const vinculo = await d.camada.lerUma<Linha>("agente_despesas_fundo_fixo", "conta_id", (q) =>
    q.eq("config_id", d.config.id).eq("grupo_hash", lote.grupo_hash)
  );
  if (!vinculo?.conta_id) return null;
  const conta = await d.camada.porId<Linha>("conta_financeira", vinculo.conta_id, "id,nome");
  return { conta_nome: limparNomeConta(conta?.nome) };
}

const limparNomeConta = (s: unknown) =>
  (typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, 80) : "") || "Fundo fixo";

const RE_SHA256 = /^[0-9a-f]{64}$/;

/**
 * 0192 (§7.16): o sha256 dos arquivos que o lote guardou — anexo de despesa lançada (do pedido ou da nota) e documento
 * gravado ou reaproveitado (aguardando ou anexado; o descartado não conta). Arquivo que sai do Storage nunca entra.
 */
function arquivosGuardados(
  plano: PlanoLote,
  despesasNotas: DespesaPlano[],
  documentos: Linha[],
  porIndice: Map<number, Linha>
): string[] {
  const apagados = new Set(plano.apagar_itens);
  const shas = new Set<string>();
  const guardar = (indice: number, sha: unknown) => {
    if (!apagados.has(indice) && typeof sha === "string" && RE_SHA256.test(sha)) shas.add(sha);
  };
  for (const desp of [...plano.despesas, ...despesasNotas])
    for (const k of desp.itens_anexados) guardar(k, porIndice.get(k)?.arquivo_sha256);
  for (const r of documentos) {
    const doc = r.documento_id ? plano.documentos.find((x) => x.indice === r.indice) : null;
    if (doc) guardar(doc.indice, doc.arquivo_sha256);
  }
  return [...shas];
}

/**
 * 0192 (§7.16): o mesmo arquivo reenviado no grupo fecha a cópia que um lote mais antigo do mesmo grupo deixou
 * aguardando (o envio novo a carrega). Melhor esforço: a falha não muda o lote nem a resposta; devolve só o código curto
 * para o log (nunca dado da mensagem).
 */
async function resolverReenviados(
  d: Dependencias,
  loteId: string,
  shas: string[]
): Promise<string | null> {
  if (!shas.length) return null;
  try {
    await d.camada.rpc("agente_despesas_resolver_reenviados", { p_lote_id: loteId, p_shas: shas });
    return null;
  } catch (falha) {
    const cod =
      falha instanceof ErroAgente
        ? [falha.codigo, falha.interno, falha.pg].filter(Boolean).join(" ")
        : falha instanceof Error
          ? falha.name
          : "erro";
    return `reenviados ${cod}`.slice(0, 80);
  }
}

async function concluirLote(
  d: Dependencias,
  e: { lote_id: string; forcar: boolean }
): Promise<RespostaAcao> {
  const { camada, config, agora } = d;
  const lote = await camada.porId<Linha>("agente_despesas_lote", e.lote_id, "*");
  if (!lote) return erro("lote_nao_encontrado");
  if (lote.situacao === "concluido") return { status: 200, corpo: conclusaoGuardada(lote) };

  let itens = await camada.lerLinhas<Linha>("agente_despesas_item", "*", (q) =>
    q.eq("lote_id", lote.id)
  );
  itens.sort((a, b) => a.indice - b.indice);
  const pendentes = itens.filter((i) => i.estado === "pendente" || i.estado === "aguardando_envio");
  if (pendentes.length && !e.forcar) return erro("itens_pendentes");
  if (lote.modo !== config.modo) return erro("modo_mudou");
  const real = lote.modo === "real";

  // forcar: o que a IA não leu vira nao_lido; arquivo que nem chegou (ou chegou diferente) vira recusado
  for (const p of pendentes) {
    let patch: Linha = { estado: "nao_lido", motivo: p.motivo ?? "ia_indisponivel" };
    if (p.tipo === "arquivo" && p.estado === "aguardando_envio") {
      const conf = await baixarConferido(d, p);
      if (conf === "indisponivel") return erro("indisponivel");
      if (conf === "nao_enviado") patch = { estado: "recusado", motivo: "download" };
      if (conf === "diferente") patch = { estado: "recusado", motivo: "arquivo_diferente" };
    }
    await camada.atualizar("agente_despesas_item", p.id, patch);
    Object.assign(p, patch);
  }

  const cnpj = await cnpjDaEmpresa(d);
  const fornecedores = await camada.lerLinhas<Linha>(
    "fornecedor",
    "id,nome_razao,nome_fantasia,cnpj,dados_bancarios"
  );
  const projetos = (
    await camada.lerLinhas<Linha>("projeto", "id,nome,titulo,numero_contrato,arquivado")
  ).filter((p) => !p.arquivado);
  const chavesNfe = itens
    .map((i) => i.leitura?.final?.documento?.chave)
    .filter((c): c is string => typeof c === "string" && /^[0-9]{44}$/.test(c));
  const historico = await carregarHistorico(d, lote, fornecedores, chavesNfe);
  const fundoFixo = await fundoFixoDoLote(d, lote);

  const entrada: EntradaMontagem = {
    loteId: lote.id,
    itens: itens.map(itemDeMontagem),
    textoLote: lote.texto_original ?? null,
    textoCortado: (lote.texto_original ?? "").length >= MAX_TEXTO,
    remetente: { nome: lote.remetente_nome ?? "Participante", hash: lote.remetente_hash ?? null },
    primeiraMensagemEm: isoCurto(lote.primeira_mensagem_em),
    mensagensRepetidas: lote.mensagens_repetidas ?? 0,
    agora,
    valorAlerta: config.valor_alerta === null ? null : Number(config.valor_alerta),
    empresaCnpj: cnpj[0] ?? null,
    fornecedores: fornecedores.map((f) => ({
      id: f.id,
      // o que a tela de despesa grava em fornecedor_nome (DespesaModal): a razão social
      nome: f.nome_razao || f.nome_fantasia || "",
      cnpj: f.cnpj ?? null,
      dados_bancarios: f.dados_bancarios ?? null,
    })),
    projetos: projetos.map((p) => ({
      id: p.id,
      nome: p.nome ?? "",
      titulo: p.titulo ?? null,
      numero_contrato: p.numero_contrato ?? null,
    })),
    historico,
    fundoFixo,
  };
  const plano = await montarLote(entrada);

  // passo 0 (T25): o que já foi gravado deste lote
  const docsGravados = await camada.lerLinhas<Linha>("agente_despesas_documento", "*", (q) =>
    q.eq("lote_id", lote.id)
  );
  const lancsGravados = await camada.lerLinhas<Linha>(
    "agente_despesas_lancamento",
    "indice,transacao_id",
    (q) => q.eq("lote_id", lote.id)
  );

  const lancar = async (desp: DespesaPlano) => {
    if (!real) return; // ensaio: nada gravado, nenhum fornecedor cadastrado (criado_agora fica false)
    const params = {
      p_lote_id: lote.id,
      p_indice: desp.indice,
      // o favorecido fora do cadastro vai junto: a RPC (0186) acha pelo CPF/CNPJ ou cadastra, na mesma transação
      p_despesa: desp.fornecedor_novo
        ? { ...desp.p_despesa, fornecedor_novo: desp.fornecedor_novo }
        : desp.p_despesa,
      p_anexos: desp.p_anexos.map((a) => ({ ref: a.ref, nome: a.nome, tipo: a.tipo })),
      p_marcas: desp.p_marcas,
    };
    type Lancada = {
      transacao_id: string;
      chave_nfe_descartada?: boolean;
      fornecedor_id?: string | null;
      fornecedor_nome?: string | null;
      fornecedor_criado?: boolean;
      paga?: { conta_nome?: string | null; data_pagamento?: string | null } | null;
    };
    // grupo de fundo fixo: a RPC da 0188 confere o grupo do lote e lança paga na conta do fundo
    const r = fundoFixo
      ? await camada.rpc<Lancada>("agente_despesas_lancar_paga", {
          ...params,
          p_pagamento: desp.pagamento ?? { data_pagamento: null, forma_pagamento: null },
        })
      : await camada.rpc<Lancada>("agente_despesas_lancar", params);
    desp.resumo.transacao_id = r.transacao_id;
    if (fundoFixo) {
      desp.resumo.paga =
        r.paga && typeof r.paga.data_pagamento === "string"
          ? {
              conta_nome: limparNomeConta(r.paga.conta_nome),
              data_pagamento: r.paga.data_pagamento,
            }
          : null;
    }
    if (r.chave_nfe_descartada) desp.resumo.avisos.push(criarAviso("chave_nfe_repetida"));
    if (r.fornecedor_id) {
      desp.resumo.fornecedor = {
        nome: r.fornecedor_nome || desp.resumo.fornecedor.nome,
        cadastrado: true,
        criado_agora: r.fornecedor_criado === true,
      };
      desp.resumo.faltando = desp.resumo.faltando.filter((f) => f !== "fornecedor");
    }
  };
  const gravarDocumento = async (
    doc: DocumentoPlano,
    candidatas: unknown[],
    transacaoId: string | null
  ) => {
    if (!real) return null;
    const linha = await camada.inserirDocumento<Linha>(linhaDoDocumento(lote.id, doc, candidatas));
    if (transacaoId && linha.situacao === "aguardando") {
      await camada.rpc("agente_despesas_anexar", {
        p_documento_id: linha.id,
        p_transacao_id: transacaoId,
        p_por: "agente",
      });
    }
    return linha.id as string;
  };

  for (const desp of plano.despesas) await lancar(desp);

  const despesasNotas: DespesaPlano[] = [];
  const desfechos: Array<"anexado" | "aguardando" | "despesa"> = [];
  const documentos: Linha[] = [];
  let proximo = plano.proximo_indice;
  const respDoc = (doc: DocumentoPlano, extra: Linha) => ({
    indice: doc.indice,
    documento_id: null,
    tipo: doc.tipo,
    situacao: "aguardando",
    valor: doc.valor,
    emitente_nome: doc.emitente_nome,
    despesa_indice: null,
    transacao_id: null,
    candidatas: 0,
    ...extra,
  });

  for (const doc of plano.documentos) {
    const gravado = docsGravados.find((x) => x.indice === doc.indice);
    if (gravado && gravado.situacao !== "aguardando") {
      // reaproveitado como está, sem recalcular D6(b) nem os avisos dele
      if (gravado.situacao !== "anexado") continue;
      let despesaIndice: number | null = null;
      const daNota = lancsGravados.find((x) => x.transacao_id === gravado.transacao_id);
      const doPedido = plano.despesas.find((x) => x.resumo.transacao_id === gravado.transacao_id);
      if (doPedido) despesaIndice = doPedido.indice;
      else if (daNota && doc.sozinho) {
        const desp = await montarDespesaDeNota(entrada, doc, daNota.indice, plano.texto_diz_pago);
        desp.resumo.transacao_id = daNota.transacao_id;
        despesasNotas.push(desp);
        despesaIndice = daNota.indice;
        proximo = Math.max(proximo, daNota.indice + 1);
        desfechos.push("despesa");
      } else desfechos.push("anexado");
      documentos.push(
        respDoc(doc, {
          documento_id: gravado.id,
          situacao: "anexado",
          despesa_indice: despesaIndice,
          transacao_id: gravado.transacao_id,
        })
      );
      continue;
    }

    if (doc.tipo !== "nota_fiscal" && doc.tipo !== "recibo") {
      // 0191 (§7.15): o boleto e o comprovante que a montagem do fundo fixo deixou aguardando vão direto para
      // Documentos do WhatsApp, sem D6(b) e sem candidatas: uma pessoa resolve no SIGO (o agente nunca escolhe sozinho)
      const id = await gravarDocumento(doc, [], null);
      documentos.push(respDoc(doc, { documento_id: id, retido_fundo: true }));
      continue;
    }

    if (!doc.sozinho) {
      // D6(a): a nota vai para a despesa escolhida do lote, ou fica aguardando com elas como candidatas (a nota retida
      // no fundo fixo também, como antes da 0191: a resposta só ganha a marca retido_fundo)
      const alvo =
        doc.despesa_indice === null
          ? null
          : plano.despesas.find((x) => x.indice === doc.despesa_indice);
      const candidatas = alvo
        ? []
        : plano.despesas.map((x) => ({
            transacao_id: x.resumo.transacao_id,
            descricao: x.p_despesa.descricao,
            valor: x.p_despesa.valor,
          }));
      const id = await gravarDocumento(doc, candidatas, alvo?.resumo.transacao_id ?? null);
      documentos.push(
        respDoc(doc, {
          documento_id: id,
          situacao: alvo ? "anexado" : "aguardando",
          despesa_indice: alvo ? alvo.indice : null,
          transacao_id: alvo && real ? alvo.resumo.transacao_id : null,
          candidatas: alvo ? 0 : candidatas.length,
          ...(doc.retido_fundo ? { retido_fundo: true } : {}),
        })
      );
      continue;
    }

    // D6(b) e D15 (§7.9), com as despesas do próprio lote fora das candidatas (T27)
    const rc: RespostaCandidatas =
      doc.emitente_documento || doc.valor !== null
        ? await camada.rpc<RespostaCandidatas>("agente_despesas_candidatas_nota", {
            p_documento: doc.emitente_documento,
            p_valor: doc.valor,
            p_hoje: dataBrasilia(agora),
            p_lote_excluido: lote.id,
          })
        : { exatas_total: 0, candidatas: [] };
    const semExata = !doc.emitente_documento || doc.valor === null;
    let decisao = decidirNotaSozinha(
      doc.tipo,
      semExata
        ? { exatas_total: 0, candidatas: rc.candidatas ?? [] }
        : { ...rc, candidatas: rc.candidatas ?? [] },
      doc.emitente_nome
    );
    if (decisao.acao === "criar_despesa" && proximo >= MAX_DESPESAS) {
      decisao = { acao: "aguardando", candidatas: rc.candidatas ?? [] };
    }
    if (decisao.acao === "anexar") {
      const id = await gravarDocumento(doc, [], decisao.transacao_id);
      documentos.push(
        respDoc(doc, {
          documento_id: id,
          situacao: "anexado",
          transacao_id: real ? decisao.transacao_id : null,
        })
      );
      desfechos.push("anexado");
    } else if (decisao.acao === "aguardando") {
      const candidatas = decisao.candidatas.map(resumoCandidata);
      const id = await gravarDocumento(doc, candidatas, null);
      documentos.push(respDoc(doc, { documento_id: id, candidatas: candidatas.length }));
      desfechos.push("aguardando");
    } else {
      const desp = await montarDespesaDeNota(entrada, doc, proximo++, plano.texto_diz_pago);
      await lancar(desp);
      const id = await gravarDocumento(doc, [], desp.resumo.transacao_id);
      despesasNotas.push(desp);
      documentos.push(
        respDoc(doc, {
          documento_id: id,
          situacao: "anexado",
          despesa_indice: desp.indice,
          transacao_id: desp.resumo.transacao_id,
        })
      );
      desfechos.push("despesa");
    }
  }

  // arquivos que não viraram anexo nem documento saem do Storage (no real); no ensaio, os que sobraram
  const porIndice = new Map(itens.map((i) => [i.indice, i]));
  if (real) {
    const refs = plano.apagar_itens
      .map((k) => porIndice.get(k)?.arquivo_ref)
      .filter((r): r is string => !!r);
    const protegidas = await refsProtegidas(d, refs);
    await removerObjetos(
      d,
      refs.filter((r) => !protegidas.has(r))
    );
  } else {
    for (const i of itens.filter((x) => x.tipo === "arquivo" && x.arquivo_ref)) {
      if ((await removerObjetos(d, [i.arquivo_ref])) > 0) {
        await camada.atualizar("agente_despesas_item", i.id, { arquivo_ref: null });
      }
    }
  }
  // 0192 (§7.16): o arquivo reenviado fecha a cópia aguardando de um lote mais antigo do grupo (melhor esforço)
  const logReenviados = real
    ? await resolverReenviados(
        d,
        lote.id,
        arquivosGuardados(plano, despesasNotas, documentos, porIndice)
      )
    : null;
  const { resultado, motivo_ignorada } = resultadoDoLote(plano, desfechos);
  const resposta = respostaOk(lote.modo, {
    lote_id: lote.id,
    resultado,
    motivo_ignorada,
    primeira_mensagem_em: isoCurto(lote.primeira_mensagem_em),
    remetente_nome: lote.remetente_nome ?? null,
    despesas: [...plano.despesas, ...despesasNotas].map((x) => x.resumo),
    documentos,
    avisos_lote: plano.avisos_lote,
  });
  await camada.atualizar(
    "agente_despesas_lote",
    lote.id,
    {
      situacao: "concluido",
      resultado,
      motivo_ignorada,
      resposta,
      ...(resultado === "ignorada" ? { texto_original: null } : {}),
    },
    "id",
    (q) => q.eq("situacao", "aberto")
  );
  // T19: comprovante, conversa e outro ficam só com a classe — só depois de o lote concluir: se algo cair antes, a
  // retomada remonta o plano das leituras inteiras (a montagem não sabe ler um item reduzido à classe)
  for (const c of plano.classes_finais) {
    const i = porIndice.get(c.indice);
    if (i)
      await camada.atualizar("agente_despesas_item", i.id, {
        leitura: { final: { classe: c.classe } },
      });
  }
  return { status: 200, corpo: resposta, ...(logReenviados ? { log: logReenviados } : {}) };
}

// ------------------------------------------------------------------ registrar_edicao (§7.11)

async function registrarEdicao(
  d: Dependencias,
  e: { grupo: string; mensagem_id: string; evento: "editada" | "apagada"; em: string }
): Promise<RespostaAcao> {
  const { camada } = d;
  const h = await hashMensagem(e.grupo, e.mensagem_id);
  const lote = await camada.lerUma<Linha>("agente_despesas_lote", "id", (q) =>
    q.contains("mensagens_hash", [h]).order("created_at", { ascending: false })
  );
  if (!lote)
    return ok(d.config.modo, {
      lote_id: null,
      havia_lancamento: false,
      despesas: [],
      documentos: [],
    });
  await camada.atualizar(
    "agente_despesas_lote",
    lote.id,
    e.evento === "editada" ? { editada_em: e.em } : { apagada_em: e.em }
  );
  const lancs = await camada.lerLinhas<Linha>(
    "agente_despesas_lancamento",
    "indice,transacao_id",
    (q) => q.eq("lote_id", lote.id)
  );
  lancs.sort((a, b) => a.indice - b.indice);
  const txs = await emLotes(
    lancs.map((x) => x.transacao_id),
    (f) =>
      camada.lerLinhas<Linha>("transacao_financeira", "id,valor,descricao,fornecedor_nome", (q) =>
        q.in("id", f)
      )
  );
  const porId = new Map(txs.map((t) => [t.id, t]));
  const docs = await camada.lerLinhas<Linha>(
    "agente_despesas_documento",
    "id,indice,tipo,situacao",
    (q) => q.eq("lote_id", lote.id)
  );
  docs.sort((a, b) => a.indice - b.indice);
  return ok(d.config.modo, {
    lote_id: lote.id,
    havia_lancamento: lancs.length > 0,
    despesas: lancs
      .filter((x) => porId.has(x.transacao_id))
      .map((x) => {
        const t = porId.get(x.transacao_id)!;
        return {
          transacao_id: t.id,
          valor: Number(t.valor ?? 0),
          descricao: t.descricao ?? "",
          fornecedor_nome: t.fornecedor_nome ?? null,
        };
      }),
    documentos: docs.map((x) => ({ documento_id: x.id, tipo: x.tipo, situacao: x.situacao })),
  });
}

// ------------------------------------------------------------------ limpeza (§6.4)

async function limpeza(d: Dependencias): Promise<RespostaAcao> {
  const { camada, agora } = d;
  let lotesEncerrados = 0;
  let arquivosRemovidos = 0;
  let orcamento = 200;
  const remover = async (refs: string[]) => {
    const lista = refs.slice(0, Math.max(0, orcamento));
    if (!lista.length) return 0;
    const n = await removerObjetos(d, lista);
    orcamento -= lista.length;
    arquivosRemovidos += n;
    return n;
  };

  // 1. lote real aberto há mais de 7 dias: encerra com o que já foi gravado, sem criar nem anexar nada
  const abertos = await camada.lerLinhas<Linha>(
    "agente_despesas_lote",
    "id",
    (q) =>
      q
        .eq("modo", "real")
        .eq("situacao", "aberto")
        .lt("created_at", new Date(agora.getTime() - 7 * DIA).toISOString()),
    50
  );
  for (const l of abertos) {
    const lancs = await camada.lerLinhas<Linha>("agente_despesas_lancamento", "id", (q) =>
      q.eq("lote_id", l.id)
    );
    const docs = await camada.lerLinhas<Linha>("agente_despesas_documento", "situacao", (q) =>
      q.eq("lote_id", l.id)
    );
    const resultado = lancs.length
      ? "lancada"
      : docs.some((x) => x.situacao === "anexado")
        ? "anexada"
        : docs.some((x) => x.situacao === "aguardando")
          ? "aguardando"
          : "nao_lido";
    const itens = await camada.lerLinhas<Linha>("agente_despesas_item", "id,arquivo_ref", (q) =>
      q.eq("lote_id", l.id).not("arquivo_ref", "is", null)
    );
    const refs = itens.map((i) => i.arquivo_ref as string);
    const protegidas = await refsProtegidas(d, refs);
    await remover(refs.filter((r) => !protegidas.has(r)));
    const feito = await camada.atualizar(
      "agente_despesas_lote",
      l.id,
      {
        situacao: "concluido",
        resultado,
        motivo_ignorada: null,
        resposta: { encerrado_pela_limpeza: true },
      },
      "id",
      (q) => q.eq("situacao", "aberto")
    );
    if (feito) lotesEncerrados++;
  }

  // 2. documento descartado há mais de 30 dias: o objeto sai, a linha fica para a auditoria
  const descartados = await camada.lerLinhas<Linha>(
    "agente_despesas_documento",
    "id,arquivo_ref",
    (q) =>
      q
        .eq("situacao", "descartado")
        .lt("resolvido_em", new Date(agora.getTime() - 30 * DIA).toISOString())
        .is("arquivo_removido_em", null),
    200
  );
  for (const x of descartados) {
    if (orcamento <= 0) break;
    if ((await remover([x.arquivo_ref])) > 0) {
      await camada.atualizar("agente_despesas_documento", x.id, {
        arquivo_removido_em: agora.toISOString(),
      });
    }
  }

  // 3. item de ensaio que ficou com o arquivo (exclusão que falhou): tenta de novo
  const ensaio = await camada.lerLinhas<Linha>(
    "agente_despesas_item",
    "id,estado,arquivo_ref",
    (q) => q.like("arquivo_ref", `${BUCKET}/${camada.empresaId}/agente-despesas/ensaio/%`),
    200
  );
  for (const i of ensaio.filter((x) => FINAIS.has(x.estado))) {
    if (orcamento <= 0) break;
    if ((await remover([i.arquivo_ref])) > 0) {
      await camada.atualizar("agente_despesas_item", i.id, { arquivo_ref: null });
    }
  }

  return ok(d.config.modo, {
    lotes_encerrados: lotesEncerrados,
    arquivos_removidos: arquivosRemovidos,
  });
}

// ------------------------------------------------------------------ despacho

const HTTP_DA_CAMADA: Record<string, true> = {
  modo_mudou: true,
  documento_nao_encontrado: true,
  documento_ja_resolvido: true,
  despesa_invalida: true,
};

/** Executa a ação já validada. Nunca lança: erro vira resposta do contrato ou 500 sem `codigo`. */
// deno-lint-ignore no-explicit-any
export async function executarAcao(
  acao: Acao,
  entrada: any,
  d: Dependencias
): Promise<RespostaAcao> {
  try {
    switch (acao) {
      case "estado":
        return await estado(d);
      case "abrir_lote":
        return await abrirLote(d, entrada);
      case "ler_item":
        return await lerItem(d, entrada);
      case "concluir_lote":
        return await concluirLote(d, entrada);
      case "registrar_edicao":
        return await registrarEdicao(d, entrada);
      case "limpeza":
        return await limpeza(d);
      default:
        return erro("acao_desconhecida");
    }
  } catch (falha) {
    if (falha instanceof ErroAgente) {
      if (HTTP_DA_CAMADA[falha.codigo]) return { ...erro(falha.codigo), log: falha.codigo };
      return {
        status: 500,
        corpo: { success: false, error: "Erro interno" },
        log: [falha.codigo, falha.interno, falha.pg].filter(Boolean).join(" "),
      };
    }
    const nome = falha instanceof Error ? falha.name : "erro";
    return {
      status: 500,
      corpo: { success: false, error: "Erro interno" },
      log: nome.slice(0, 40),
    };
  }
}

/** Para o teste: o ensaio nunca chama as RPCs de gravação. */
export const RPCS_DE_GRAVACAO = [
  "agente_despesas_lancar",
  "agente_despesas_lancar_paga",
  "agente_despesas_anexar",
  "agente_despesas_descartar",
  "agente_despesas_resolver_reenviados",
];

export type { CandidataNota };

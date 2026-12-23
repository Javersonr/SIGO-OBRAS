/**
 * portal-campo — a regra da página do campo (/campo): um celular sem usuário do SIGO manda o
 * checklist do caminhão. Sem Deno e sem import de endereço: o index.ts liga o banco, o Storage e a
 * IA, e o teste roda no Node.
 *
 * A empresa sai do segredo do celular (cam_aparelho_ver), nunca do corpo do pedido. Quem fez vem em
 * cada registro, com o CPF que a pessoa digitou, e é o banco que confere. Ao log só vão a ação, a
 * função do banco e o código do erro.
 */
import { ipDaRequisicao, type Consumo, type Limite } from "../_shared/limite-tentativas.ts";

// ─── O que entra, o que sai e o que o index.ts liga ─────────────────────────

export interface Pedido {
  acao: string;
  /** o segredo do celular, em claro: o banco só conhece o resumo */
  celular: string;
  agora_aparelho: string | null;
  versao: string | null;
  campos: Record<string, unknown>;
  arquivo: Uint8Array | null;
  ip: string | null;
}

export interface Resposta {
  status: number;
  corpo: Record<string, unknown>;
}

/** O que se lê na foto: a KM do painel ou os litros do comprovante do posto. */
export type TipoDeLeitura = "km" | "litros";

export interface Leitura {
  numero: number | null;
  certeza: "alta" | "media" | "baixa" | null;
  /** por que ficou sem o número */
  motivo: string | null;
}

export type LeituraDaIA = Leitura & { modelo: string; ms: number };

// deno-lint-ignore no-explicit-any
type Dado = any;

export interface Deps {
  rpc(
    nome: string,
    args: Record<string, unknown>
  ): Promise<{ data: Dado; error: { code?: string; message: string } | null }>;
  /** grava no balde campo-arquivos, por cima do que houver no caminho */
  guardar(caminho: string, bytes: Uint8Array, mime: string): Promise<{ ok: boolean }>;
  /** endereço curto de cada ref da empresa: ref -> endereço. O que não existe fica fora. */
  assinar(empresaId: string, refs: string[]): Promise<Map<string, string>>;
  /** consumirTentativa: conta mais uma e diz se ainda cabe no limite */
  tentativa(
    escopo: string,
    janelaSeg: number,
    limites: Limite[],
    falharFechado: boolean
  ): Promise<Consumo>;
  /** liberarTentativas: a que não era para contar */
  liberar(consumo: Consumo): Promise<void>;
  /** null = sem cota, sem chave ou IA fora do ar */
  lerFoto(p: {
    empresaId: string;
    bytes: Uint8Array;
    tipo: TipoDeLeitura;
  }): Promise<LeituraDaIA | null>;
  /** o que não prende a resposta */
  depois(tarefa: Promise<unknown>): void;
  agora(): Date;
  /** log, sem dado pessoal */
  aviso(mensagem: string): void;
}

interface Celular {
  id: string;
  empresa_id: string;
  caiu: "cancelado" | "vencido" | null;
}

// ─── Tetos ──────────────────────────────────────────────────────────────────

const BALDE = "campo-arquivos";
export const MAX_ARQUIVO = 2 * 1024 * 1024; // o mesmo do balde
export const MAX_CORPO = 2.5 * 1024 * 1024; // o arquivo e os campos em volta dele
export const MAX_JSON = 512 * 1024;
export const MAX_DESCARTE = 16 * 1024 * 1024; // acima disto nem o resto é recebido
export const MAX_REGISTROS = 50;
export const MAX_REGISTRO = 200 * 1024; // uma vistoria tem mais de cem ferramentas, cada uma com a sua foto
export const MAX_FOTOS = 50;
const MAX_KM = 3_000_000;
const MAX_LITROS = 2_000; // o mesmo do acerto do escritório (cam_abastecimento_acertar)

/**
 * Entrada por internet e por link, o resto por celular. No link só ficam contados os erros de CPF e
 * de nome: quem o tem pode estar tentando achar o CPF de um colega. Janela de até 1 dia: a 0112 apaga
 * as mais velhas.
 */
const LIMITES = {
  entrar: { tipo: "ip", janelaSeg: 900, max: 100 },
  link: { tipo: "conta", janelaSeg: 3600, max: 60, aoAcertar: "devolver" },
  enviar: { tipo: "conta", janelaSeg: 3600, max: 240 },
  arquivo: { tipo: "conta", janelaSeg: 86_400, max: 1000 },
  fotos: { tipo: "conta", janelaSeg: 3600, max: 60 },
  ler_foto: { tipo: "conta", janelaSeg: 3600, max: 60 },
} as const;

/** Só a leitura por IA, que custa, para quando o limitador está fora do ar. */
async function contar(
  deps: Deps,
  acao: keyof typeof LIMITES,
  valor: string | null
): Promise<Consumo> {
  const { janelaSeg, ...limite } = LIMITES[acao];
  const falharFechado = acao === "ler_foto";
  try {
    const limites = [{ ...limite, valor }];
    return await deps.tentativa(`portal-campo-${acao}`, janelaSeg, limites, falharFechado);
  } catch (e) {
    deps.aviso(`${acao}: limitador (${descrever(e)})`);
    return { permitido: !falharFechado, chaves: {} };
  }
}

const deixa = async (deps: Deps, acao: keyof typeof LIMITES, valor: string | null) =>
  (await contar(deps, acao, valor)).permitido;

// ─── Respostas ──────────────────────────────────────────────────────────────

const RECUSAS = {
  PEDIDO: [400, "Não entendi o pedido."],
  METODO: [405, "Não entendi o pedido."],
  CELULAR_CAIU: [401, "Este celular não está liberado. Entre de novo."],
  ENTRADA: [403, "Não deu para entrar. Fale com o escritório."],
  ARQUIVO: [404, "O registro desta foto ainda não chegou."],
  RESUMO: [409, "O arquivo não é o que o registro disse."],
  TAMANHO: [413, "Ficou grande demais para enviar."],
  TIPO: [415, "Só serve foto ou áudio."],
  LIMITE: [429, "Muitas tentativas. Espere um pouco e tente de novo."],
  TENTE_DE_NOVO: [503, "Não deu certo agora. Tente de novo daqui a pouco."],
} as const;

const certo = (corpo: Record<string, unknown>): Resposta => ({
  status: 200,
  corpo: { success: true, ...corpo },
});

function recusa(codigo: keyof typeof RECUSAS, extra: Record<string, unknown> = {}): Resposta {
  const [status, error] = RECUSAS[codigo];
  return { status, corpo: { success: false, error, codigo, ...extra } };
}

const desconhecido = (): Resposta => recusa("CELULAR_CAIU", { motivo: "desconhecido" });

/** Falha de banco, de rede ou exceção: o celular guarda tudo e tenta depois. */
export const foraDoAr = (): Resposta => recusa("TENTE_DE_NOVO");

// ─── Banco ──────────────────────────────────────────────────────────────────

/** A mensagem serve só para reconhecer o caso: não vai ao celular nem ao log. */
class ErroDoBanco extends Error {
  rpc: string;
  codigo: string;
  constructor(rpc: string, erro: { code?: string; message: string }) {
    super(erro.message);
    this.rpc = rpc;
    this.codigo = erro.code || "sem código";
  }
}

async function noBanco(deps: Deps, rpc: string, args: Record<string, unknown>): Promise<Dado> {
  const { data, error } = await deps.rpc(rpc, args);
  if (error) throw new ErroDoBanco(rpc, error);
  return data;
}

const descrever = (e: unknown): string =>
  e instanceof ErroDoBanco ? `${e.rpc}, ${e.codigo}` : ((e as Error)?.name ?? "erro");

/** A única recusa que o cam_receber dá ao pedido inteiro; o resto é falha nossa, 503. */
const celularSumiu = (e: unknown): boolean =>
  e instanceof ErroDoBanco && e.codigo === "42501" && e.message === "celular não encontrado";

// ─── Regras pequenas ────────────────────────────────────────────────────────

const SEGREDO = /^[A-Za-z0-9_-]{32,200}$/;
const LINK = /^[0-9a-f]{32}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_COM_FUSO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

const texto = (v: unknown): string | null => (typeof v === "string" ? v : null);
const uuid = (v: unknown): string | null =>
  UUID.test(texto(v) ?? "") ? String(v).toLowerCase() : null;

/** SHA-256 em hexadecimal, do segredo ou do arquivo. */
async function resumo(dado: string | Uint8Array): Promise<string> {
  const bytes = typeof dado === "string" ? new TextEncoder().encode(dado) : dado;
  const d = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Hora do servidor menos a do celular, em segundos: é o que o _cam_corrigir soma ao que o celular
 * marcou. Relógio adiantado dá negativo. Hora ausente ou que não é data: 0, sem correção.
 */
export function diferencaDoRelogio(agora: Date, aparelho: string | null): number {
  if (!aparelho || !ISO_COM_FUSO.test(aparelho)) return 0;
  const s = Math.round((agora.getTime() - Date.parse(aparelho)) / 1000);
  return Math.abs(s) < 2 ** 31 ? s : 0; // NaN também cai aqui
}

const FOTO_HEIC = /^(he(ic|ix|im|is|vc|vx|vm|vs)|mif1|msf1|avi[fs])$/;

/** O tipo pelos primeiros bytes, nunca pelo nome. null = o balde não aceita. */
export function tipoDoArquivo(b: Uint8Array): { mime: string; ext: string } | null {
  const letras = (de: number, ate: number) => String.fromCharCode(...b.subarray(de, ate));
  if (letras(0, 3) === "\xff\xd8\xff") return { mime: "image/jpeg", ext: "jpg" };
  if (letras(0, 4) === "\x1a\x45\xdf\xa3") return { mime: "audio/webm", ext: "webm" };
  if (letras(0, 4) === "OggS") return { mime: "audio/ogg", ext: "ogg" };
  // a foto HEIC do iPhone usa a mesma caixa do MP4
  if (letras(4, 8) === "ftyp" && !FOTO_HEIC.test(letras(8, 12))) {
    return { mime: "audio/mp4", ext: "mp4" };
  }
  return null;
}

// ─── Ler o pedido ───────────────────────────────────────────────────────────

/** O jsonb recusa o caractere nulo e o emoji cortado ao meio, e um só prenderia o lote inteiro. */
const semLixo = (s: string): string => s.replace(/\0|\p{Surrogate}/gu, "");

async function doFormulario(corpoCru: ArrayBuffer, tipo: string) {
  const form = await new Response(corpoCru, { headers: { "content-type": tipo } }).formData();
  const corpo: Record<string, unknown> = {};
  let arquivo: Uint8Array | null = null;
  for (const [nome, valor] of form.entries()) {
    if (typeof valor === "string") corpo[nome] = semLixo(valor);
    else arquivo = new Uint8Array(await valor.arrayBuffer());
  }
  return { corpo, arquivo };
}

const doJson = (corpoCru: ArrayBuffer): Record<string, unknown> =>
  JSON.parse(new TextDecoder().decode(corpoCru), (_, v) =>
    typeof v === "string" ? semLixo(v) : v
  );

/**
 * Recebe até o fim, sem guardar o que passa do teto. Respondendo antes, a Supabase segura a resposta, e o celular nunca
 * fica sabendo que tem de mandar menos de cada vez. null = passou do teto.
 */
async function lerCorpo(req: Request, teto: number): Promise<ArrayBuffer | null> {
  const leitor = req.body?.getReader();
  let partes: BlobPart[] = [];
  let tamanho = 0;
  while (leitor) {
    const { done, value } = await leitor.read();
    if (done) break;
    tamanho += value.byteLength;
    if (tamanho > MAX_DESCARTE) {
      leitor.cancel().catch(() => {});
      return null;
    }
    if (tamanho > teto) partes = [];
    else partes.push(value as BlobPart);
  }
  return tamanho > teto ? null : new Blob(partes).arrayBuffer();
}

/** JSON, ou multipart quando leva arquivo. O que não dá para entender já volta como recusa. */
export async function lerPedido(req: Request): Promise<Pedido | Resposta> {
  if (req.method !== "POST") return recusa("METODO");
  const tipo = req.headers.get("content-type") ?? "";
  const temArquivo = tipo.toLowerCase().startsWith("multipart/form-data");
  const teto = temArquivo ? MAX_CORPO : MAX_JSON;
  if (Number(req.headers.get("content-length")) > MAX_DESCARTE) return recusa("TAMANHO");

  let corpoCru: ArrayBuffer | null;
  try {
    corpoCru = await lerCorpo(req, teto);
  } catch {
    return foraDoAr(); // a internet caiu no meio do envio
  }
  if (!corpoCru) return recusa("TAMANHO");

  try {
    const { corpo, arquivo } = temArquivo
      ? await doFormulario(corpoCru, tipo)
      : { corpo: doJson(corpoCru), arquivo: null };
    const { acao, celular, agora_aparelho, versao, ...campos } = corpo;
    return {
      acao: texto(acao) ?? "",
      celular: texto(celular) ?? "",
      agora_aparelho: texto(agora_aparelho),
      versao: texto(versao),
      campos,
      arquivo,
      ip: ipDaRequisicao(req),
    };
  } catch {
    return recusa("PEDIDO");
  }
}

// ─── As ações ───────────────────────────────────────────────────────────────

/** A primeira vez de um celular: o link da equipe, e o nome e o CPF que a pessoa digitou. */
async function entrar(pedido: Pedido, deps: Deps): Promise<Resposta> {
  const { link, nome, cpf, sou_eu, descricao } = pedido.campos;
  if (!SEGREDO.test(pedido.celular)) return desconhecido();
  if (!LINK.test(texto(link) ?? "")) return recusa("ENTRADA", { motivo: "nao_existe" });
  if (!(await deixa(deps, "entrar", pedido.ip))) return recusa("LIMITE");
  // conta antes de perguntar ao banco, para uma rajada não passar do limite; quem não errou recebe
  // a sua de volta
  const tentativa = await contar(deps, "link", await resumo(link as string));
  if (!tentativa.permitido) return recusa("LIMITE");

  let r: Dado;
  try {
    r = await noBanco(deps, "cam_aparelho_liberar", {
      p_dados: {
        link,
        nome: texto(nome),
        cpf: texto(cpf),
        sou_eu: sou_eu === true,
        resumo: await resumo(pedido.celular),
        descricao: texto(descricao),
        versao_pagina: pedido.versao,
      },
    });
  } finally {
    const errou = ["nao_achei", "nome"].includes(r?.motivo);
    if (!errou) porFora(deps, "link", deps.liberar(tentativa));
  }
  if (!r.ok) {
    return recusa("ENTRADA", {
      motivo: r.motivo,
      // o primeiro nome do cadastro, para a tela perguntar "Você é José?"
      ...(r.nome ? { nome: r.nome } : {}),
      // este celular ainda vale em outra empresa
      ...(r.outra ? { outra: true } : {}),
    });
  }
  const base = await noBanco(deps, "cam_baixar", { p_aparelho_id: r.id });
  guardarContato(pedido, r.id, deps);
  return certo({ pessoa: r.pessoa, base });
}

async function baixar(_: Pedido, celular: Celular, deps: Deps): Promise<Resposta> {
  const base = await noBanco(deps, "cam_baixar", { p_aparelho_id: celular.id });
  return base ? certo({ base }) : desconhecido();
}

const pesoDe = (registro: unknown): number =>
  new TextEncoder().encode(JSON.stringify(registro)).length;

async function receberRegistros(pedido: Pedido, celular: Celular, deps: Deps): Promise<Resposta> {
  const { registros } = pedido.campos;
  if (!Array.isArray(registros)) return recusa("PEDIDO");
  // recusa o lote inteiro: a página o divide até achar o registro que não cabe
  if (registros.length > MAX_REGISTROS || registros.some((r) => pesoDe(r) > MAX_REGISTRO)) {
    return recusa("TAMANHO");
  }
  if (!(await deixa(deps, "enviar", celular.id))) return recusa("LIMITE");

  const r = await noBanco(deps, "cam_receber", {
    p_aparelho_id: celular.id,
    p_diferenca_s: diferencaDoRelogio(deps.agora(), pedido.agora_aparelho),
    p_registros: registros,
  });
  const corpo = { registros: r.registros, agora: r.agora, caiu: celular.caiu };
  return certo(celular.caiu ? corpo : { ...corpo, avisos: r.avisos, caminhoes: r.caminhoes });
}

async function situacao(pedido: Pedido, celular: Celular, deps: Deps): Promise<Resposta> {
  const id = uuid(pedido.campos.caminhao_id);
  if (!id) return recusa("PEDIDO");
  const args = { p_aparelho_id: celular.id, p_caminhao_id: id };
  return certo({ caminhao: await noBanco(deps, "cam_situacao_caminhao", args) });
}

async function receberArquivo(pedido: Pedido, celular: Celular, deps: Deps): Promise<Resposta> {
  const id = uuid(pedido.campos.id);
  const bytes = pedido.arquivo;
  if (!id || !bytes?.length) return recusa("PEDIDO");
  if (bytes.length > MAX_ARQUIVO) return recusa("TAMANHO");
  const tipo = tipoDoArquivo(bytes);
  if (!tipo) return recusa("TIPO");

  const args = { p_aparelho_id: celular.id, p_arquivo_id: id };
  const esperado = await noBanco(deps, "cam_arquivo_ver", args);
  if (!esperado) return recusa("ARQUIVO");
  const chegou = certo({ ok: true, caiu: celular.caiu });
  if (esperado.chegou) return chegou;
  const sha256 = await resumo(bytes);
  if (sha256 !== esperado.sha256) return recusa("RESUMO");
  if (!(await deixa(deps, "arquivo", celular.id))) return recusa("LIMITE");

  // o dia é o que o banco guardou: repetir o envio cai no mesmo caminho
  const [ano, mes] = esperado.dia.split("-");
  const caminho = `${celular.empresa_id}/${ano}/${mes}/${id}.${tipo.ext}`;
  const { ok } = await deps.guardar(caminho, bytes, tipo.mime);
  if (!ok) {
    deps.aviso("arquivo: o Storage não guardou");
    return foraDoAr();
  }
  await noBanco(deps, "cam_arquivo_chegou", {
    p_arquivo_id: id,
    p_ref: `${BALDE}/${caminho}`,
    p_mime: tipo.mime,
    p_tamanho: bytes.length,
    p_sha256: sha256,
  });
  const aLer = LER_NO_PONTO.get(esperado.ponto);
  if (aLer && tipo.mime === "image/jpeg") {
    porFora(deps, "ler_foto", leituraDaFoto(deps, celular, aLer, bytes, sha256));
  }
  return chegou;
}

/** Sem leitura não é erro: a pessoa digita o número. */
async function lerFoto(pedido: Pedido, celular: Celular, deps: Deps): Promise<Resposta> {
  const { tipo } = pedido.campos;
  const bytes = pedido.arquivo;
  if ((tipo !== "km" && tipo !== "litros") || !bytes?.length) return recusa("PEDIDO");
  if (bytes.length > MAX_ARQUIVO) return recusa("TAMANHO");
  if (tipoDoArquivo(bytes)?.mime !== "image/jpeg") return recusa("TIPO");
  const leitura = await leituraDaFoto(deps, celular, tipo, bytes, await resumo(bytes));
  return certo({ ...(leitura ?? { numero: null, certeza: null, motivo: "sem_leitura" }) });
}

/** As fotos que o escritório cadastrou das ferramentas: o celular guarda, para mostrar sem internet. */
async function fotosDasFerramentas(
  pedido: Pedido,
  celular: Celular,
  deps: Deps
): Promise<Resposta> {
  const { ids } = pedido.campos;
  if (!Array.isArray(ids) || !ids.every(uuid)) return recusa("PEDIDO");
  if (ids.length > MAX_FOTOS) return recusa("TAMANHO");
  if (!(await deixa(deps, "fotos", celular.id))) return recusa("LIMITE");
  const args = { p_aparelho_id: celular.id, p_ids: ids };
  const lista: { id: string; ref: string }[] = await noBanco(deps, "cam_ferramenta_fotos", args);
  const enderecos = await deps.assinar(
    celular.empresa_id,
    lista.map((f) => f.ref)
  );
  return certo({
    fotos: lista.flatMap(({ id, ref }) => {
      const url = enderecos.get(ref);
      return url ? [{ id, url }] : [];
    }),
  });
}

// ─── O número na foto ───────────────────────────────────────────────────────

/** O que se lê na foto de cada ponto do registro; as outras não vão à IA. */
const LER_NO_PONTO = new Map<string, TipoDeLeitura>([
  ["km", "km"],
  ["comprovante", "litros"],
]);

function conferirLeitura(tipo: TipoDeLeitura, { numero, certeza, motivo }: Leitura): Leitura {
  if (numero === null) return { numero, certeza: null, motivo: motivo ?? "nao_leu" };
  // o comprovante costuma trazer três casas, e o banco guarda duas
  const n = tipo === "litros" ? Math.round(numero * 100) / 100 : numero;
  const cabe = tipo === "litros" ? n <= MAX_LITROS : Number.isInteger(n) && n <= MAX_KM;
  if (cabe && n >= 1) return { numero: n, certeza, motivo: null };
  return { numero: null, certeza: null, motivo: "fora_da_faixa" };
}

/** Uma leitura por foto e tipo, venha por ler_foto ou por arquivo. null = ficou sem leitura. */
async function leituraDaFoto(
  deps: Deps,
  celular: Celular,
  tipo: TipoDeLeitura,
  bytes: Uint8Array,
  sha256: string
): Promise<Leitura | null> {
  const foto = { p_empresa_id: celular.empresa_id, p_sha256: sha256, p_tipo: tipo };
  const jaLida = await noBanco(deps, "cam_leitura_ver", foto);
  if (jaLida) return jaLida;
  if (!(await deixa(deps, "ler_foto", celular.id))) return null;

  let nova: LeituraDaIA | null;
  try {
    nova = await deps.lerFoto({ empresaId: celular.empresa_id, bytes, tipo });
  } catch (e) {
    deps.aviso(`ler_foto: IA (${descrever(e)})`);
    return null;
  }
  if (!nova) return null;
  const leitura = conferirLeitura(tipo, nova);
  try {
    await noBanco(deps, "cam_leitura_gravar", {
      ...foto,
      p_numero: leitura.numero,
      p_certeza: leitura.certeza,
      p_motivo: leitura.motivo,
      p_modelo: nova.modelo,
      p_ms: Math.round(nova.ms),
    });
  } catch (e) {
    deps.aviso(`ler_foto: ${descrever(e)}`); // a pessoa recebe a leitura mesmo assim
  }
  return leitura;
}

// ─── Porta de entrada ───────────────────────────────────────────────────────

/** Trabalho depois da resposta: o erro dele só vai para o log. */
function porFora(deps: Deps, nome: string, tarefa: Promise<unknown>): void {
  deps.depois(tarefa.catch((e) => deps.aviso(`${nome}: ${descrever(e)}`)));
}

function guardarContato(pedido: Pedido, aparelhoId: string, deps: Deps): void {
  const args = {
    p_id: aparelhoId,
    p_diferenca_s: diferencaDoRelogio(deps.agora(), pedido.agora_aparelho),
    p_versao: pedido.versao,
  };
  porFora(deps, "contato", noBanco(deps, "cam_aparelho_contato", args));
}

type Acao = (pedido: Pedido, celular: Celular, deps: Deps) => Promise<Resposta>;

const ACOES = new Map<string, Acao>([
  ["baixar", baixar],
  ["enviar", receberRegistros],
  ["situacao", situacao],
  ["arquivo", receberArquivo],
  ["ler_foto", lerFoto],
  ["fotos", fotosDasFerramentas],
]);

/** O celular cancelado ou vencido ainda entrega o que guardou; para o resto, a pessoa entra de novo. */
const CAIDO_PODE = new Set(["enviar", "arquivo"]);

export async function tratar(pedido: Pedido, deps: Deps): Promise<Resposta> {
  const { acao } = pedido;
  const agir = ACOES.get(acao);
  if (!agir && acao !== "entrar") return recusa("PEDIDO");
  try {
    if (!agir) return await entrar(pedido, deps);

    const celular: Celular | null = SEGREDO.test(pedido.celular)
      ? await noBanco(deps, "cam_aparelho_ver", { p_resumo: await resumo(pedido.celular) })
      : null;
    if (!celular) return desconhecido();
    if (celular.caiu && !CAIDO_PODE.has(acao)) {
      return recusa("CELULAR_CAIU", { motivo: celular.caiu });
    }
    const resposta = await agir(pedido, celular, deps);
    if (resposta.status === 200 && !celular.caiu) guardarContato(pedido, celular.id, deps);
    return resposta;
  } catch (e) {
    if (celularSumiu(e)) return desconhecido();
    deps.aviso(`${acao}: ${descrever(e)}`);
    return foraDoAr();
  }
}

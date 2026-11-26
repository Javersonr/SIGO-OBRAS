/**
 * O que o enviar-whatsapp aceita no corpo (Lote 3, E3) — regra pura, sem Deno e sem rede.
 *
 * Pedido por modelo: `{ tipo, funcionario_id | fornecedor_id, dados }`. O telefone e quase todo o texto saem do
 * banco (ver index.ts); de `dados` só vem o que o banco não guarda, e cada campo tem formato estrito (conjunto de
 * caracteres e tamanho), para nenhum texto ou link próprio entrar na mensagem:
 *  - senha provisória: só existe na resposta do funcionario-acesso (o banco guarda o hash);
 *  - prazo de cada matrícula atrasada: depende do prazo padrão escolhido na tela; vai como data AAAA-MM-DD;
 *  - token do recibo: assinado pelo recibo-fornecedor (quem tem permissão de emitir); o servidor confere a
 *    assinatura e monta o link.
 *
 * Formato antigo `{ numero, texto }` (texto livre para qualquer número, achado C-06): aceito só enquanto
 * `aceitarFormatoAntigo` for verdadeiro, na convivência com o site publicado antes desta mudança.
 */
import { normalizarTelefoneBR } from "../_shared/whatsapp-envio.ts";
import { DESTINATARIO_DO_MODELO, TIPOS_DE_MODELO, type TipoDeModelo } from "./modelos.ts";

/** Teto do texto livre do formato antigo (o mesmo de antes). */
export const MAX_TEXTO = 4000;

/** Matrículas atrasadas por mensagem: o texto mostra 8 e conta o resto; isto só impede um pedido gigante. */
export const MAX_ITENS_ATRASADOS = 100;

export interface DadosDoModelo {
  portal_credenciais: { senha: string };
  treinamento_aviso: { senha: string | null };
  entrega_ciencia: { senha: string | null };
  treinamento_atrasado: { itens: { matricula_id: string; limite: string }[] };
  duvida_respondida: { duvida_id: string };
  recibo_quitacao: { recibo_id: string; token: string };
}

export type PedidoPorModelo = {
  [T in TipoDeModelo]: {
    formato: "modelo";
    tipo: T;
    destinatario: "funcionario" | "fornecedor";
    destinatarioId: string;
    dados: DadosDoModelo[T];
  };
}[TipoDeModelo];

export interface PedidoAntigo {
  formato: "antigo";
  numero: string;
  texto: string;
}

export interface Recusa {
  ok: false;
  status: number;
  mensagem: string;
  codigo?: string;
}

export type ResultadoDoPedido = { ok: true; pedido: PedidoPorModelo | PedidoAntigo } | Recusa;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** O alfabeto de `gerarSenhaProvisoria` (_shared/portal-funcionario.ts): 8 caracteres, sem 0/O/1/I. */
const SENHA_PROVISORIA_RE = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/;
/** Token do portal (_shared/portal-token.ts): `<base64url>.<base64url>`. */
const TOKEN_RE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const MAX_TOKEN = 2048;

const CAMPOS_DO_PEDIDO = new Set(["tipo", "funcionario_id", "fornecedor_id", "dados"]);

const recusa = (status: number, mensagem: string, codigo?: string): Recusa =>
  codigo ? { ok: false, status, mensagem, codigo } : { ok: false, status, mensagem };
const dadosInvalidos = () => recusa(400, "Dados do modelo inválidos", "DADOS_INVALIDOS");

const ehObjeto = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const idValido = (v: unknown): v is string => typeof v === "string" && UUID_RE.test(v);
const senhaValida = (v: unknown): v is string =>
  typeof v === "string" && SENHA_PROVISORIA_RE.test(v);
const soCampos = (o: Record<string, unknown>, permitidos: string[]) =>
  Object.keys(o).every((k) => permitidos.includes(k));

/** "AAAA-MM-DD" de um dia que existe no calendário. */
function dataValida(v: unknown): v is string {
  if (typeof v !== "string") return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return false;
  const [ano, mes, dia] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const d = new Date(Date.UTC(ano, mes - 1, dia));
  return d.getUTCFullYear() === ano && d.getUTCMonth() === mes - 1 && d.getUTCDate() === dia;
}

function validarDados(
  tipo: TipoDeModelo,
  dados: Record<string, unknown>
): { ok: true; dados: DadosDoModelo[TipoDeModelo] } | Recusa {
  switch (tipo) {
    case "portal_credenciais":
      if (!soCampos(dados, ["senha"]) || !senhaValida(dados.senha)) return dadosInvalidos();
      return { ok: true, dados: { senha: dados.senha } };
    case "treinamento_aviso":
    case "entrega_ciencia": {
      if (!soCampos(dados, ["senha"])) return dadosInvalidos();
      const senha = dados.senha ?? null;
      if (senha !== null && !senhaValida(senha)) return dadosInvalidos();
      return { ok: true, dados: { senha } };
    }
    case "treinamento_atrasado": {
      const itens = dados.itens;
      if (!soCampos(dados, ["itens"]) || !Array.isArray(itens)) return dadosInvalidos();
      if (itens.length === 0 || itens.length > MAX_ITENS_ATRASADOS) return dadosInvalidos();
      const vistos = new Set<string>();
      const lidos: { matricula_id: string; limite: string }[] = [];
      for (const i of itens) {
        if (!ehObjeto(i) || !soCampos(i, ["matricula_id", "limite"])) return dadosInvalidos();
        if (!idValido(i.matricula_id) || !dataValida(i.limite)) return dadosInvalidos();
        const id = i.matricula_id.toLowerCase();
        if (vistos.has(id)) return dadosInvalidos();
        vistos.add(id);
        lidos.push({ matricula_id: id, limite: i.limite });
      }
      return { ok: true, dados: { itens: lidos } };
    }
    case "duvida_respondida":
      if (!soCampos(dados, ["duvida_id"]) || !idValido(dados.duvida_id)) return dadosInvalidos();
      return { ok: true, dados: { duvida_id: dados.duvida_id.toLowerCase() } };
    case "recibo_quitacao": {
      const { recibo_id, token } = dados;
      if (!soCampos(dados, ["recibo_id", "token"]) || !idValido(recibo_id)) return dadosInvalidos();
      if (typeof token !== "string" || token.length > MAX_TOKEN || !TOKEN_RE.test(token)) {
        return dadosInvalidos();
      }
      return { ok: true, dados: { recibo_id: recibo_id.toLowerCase(), token } };
    }
  }
}

function interpretarModelo(body: Record<string, unknown>): ResultadoDoPedido {
  const tipo = body.tipo;
  if (typeof tipo !== "string" || !(TIPOS_DE_MODELO as readonly string[]).includes(tipo)) {
    return recusa(400, "Modelo de mensagem desconhecido", "MODELO_INVALIDO");
  }
  // nada de número, texto, empresa ou outro campo junto: o modelo não tem como levá-los
  if (!soCampos(body, [...CAMPOS_DO_PEDIDO])) {
    return recusa(400, "Pedido inválido: só tipo, destinatário e dados", "MODELO_INVALIDO");
  }
  const t = tipo as TipoDeModelo;
  const destinatario = DESTINATARIO_DO_MODELO[t];
  const outro = destinatario === "funcionario" ? "fornecedor_id" : "funcionario_id";
  const id = body[`${destinatario}_id`];
  if (!idValido(id) || body[outro] !== undefined) {
    return recusa(400, "Destinatário inválido", "DESTINATARIO_INVALIDO");
  }
  const dados = body.dados ?? {};
  if (!ehObjeto(dados)) return dadosInvalidos();
  const lidos = validarDados(t, dados);
  if (!lidos.ok) return lidos;
  return {
    ok: true,
    pedido: {
      formato: "modelo",
      tipo: t,
      destinatario,
      // uuid minúsculo, como o banco devolve: as conferências de dono comparam texto
      destinatarioId: id.toLowerCase(),
      dados: lidos.dados,
    } as PedidoPorModelo,
  };
}

/**
 * Lê o corpo da requisição. `aceitarFormatoAntigo` falso recusa `{ numero, texto }` com 426 FORMATO_ANTIGO (o site
 * em cache mostra a mensagem no aviso e cai no wa.me), antes de olhar número e texto.
 */
export function interpretarPedido(
  body: unknown,
  { aceitarFormatoAntigo }: { aceitarFormatoAntigo: boolean }
): ResultadoDoPedido {
  if (!ehObjeto(body)) return recusa(400, "Payload inválido");
  if (body.tipo !== undefined) return interpretarModelo(body);

  if (!aceitarFormatoAntigo) {
    return recusa(
      426,
      "versão antiga da tela do SIGO: recarregue a página para o envio automático",
      "FORMATO_ANTIGO"
    );
  }
  const numero = normalizarTelefoneBR(typeof body.numero === "string" ? body.numero : "");
  const texto = (typeof body.texto === "string" ? body.texto : "").trim();
  if (!numero) return recusa(400, "Telefone inválido");
  if (!texto || texto.length > MAX_TEXTO) return recusa(400, "Texto inválido");
  return { ok: true, pedido: { formato: "antigo", numero, texto } };
}

/**
 * Do pedido por modelo à mensagem pronta (Lote 3, E3): o destinatário, o telefone e os campos do texto saem do
 * banco, SEMPRE filtrados pela empresa da sessão do chamador (vale também para o super admin). Sem Deno: o
 * cliente do banco e a conferência do token do recibo chegam de fora, e o teste usa um banco de mentira.
 *
 * Registro de outra empresa e registro que não existe recebem a MESMA resposta (404 NAO_ENCONTRADO): a função
 * não serve para descobrir ids de outra empresa.
 */
import {
  COLUNAS_CADASTRO,
  COLUNAS_CREDENCIAL,
  COLUNAS_VINCULO,
  cadastroAtivo,
  provisoriaValida,
  statusDoVinculo,
  type CadastroDoPortal,
  type CredencialDoPortal,
  type VinculoDoPortal,
} from "../_shared/portal-credencial.ts";
import {
  baseDoLink,
  montarMensagem,
  numeroDoCadastro,
  urlDoPortal,
  urlDoRecibo,
  type ContextoDoModelo,
  type Credenciais,
} from "./modelos.ts";
import type { PedidoPorModelo, Recusa } from "./pedido.ts";

export const MENSAGEM_NAO_ENCONTRADO = "Registro não encontrado";

const naoEncontrado = (): Recusa => ({
  ok: false,
  status: 404,
  mensagem: MENSAGEM_NAO_ENCONTRADO,
  codigo: "NAO_ENCONTRADO",
});
const semTelefone = (): Recusa => ({
  ok: false,
  status: 400,
  mensagem: "Destinatário sem telefone válido no cadastro",
  codigo: "SEM_TELEFONE",
});
const semAcesso = (): Recusa => ({
  ok: false,
  status: 409,
  mensagem: "O funcionário não tem acesso ao portal",
  codigo: "SEM_ACESSO",
});
const credenciaisNaoConferem = (): Recusa => ({
  ok: false,
  status: 400,
  mensagem: "As credenciais da mensagem não conferem: gere a senha provisória de novo",
  codigo: "CREDENCIAIS_INVALIDAS",
});

/**
 * O que sai de um erro do envio para o log, o console e a resposta: só o código. A mensagem de
 * `enviarWhatsAppTexto` traz o corpo devolvido pela Evolution ("Evolution 400: {...}"), que pode ecoar o texto da
 * mensagem, com senha provisória ou token do recibo.
 */
export function resumoDoErroDoEnvio(mensagem: unknown): string {
  const msg = typeof mensagem === "string" ? mensagem : "";
  const status = /^Evolution \d{3}/.exec(msg)?.[0];
  if (status) return status;
  if (msg.startsWith("Evolution: tempo esgotado")) return "Evolution: tempo esgotado";
  return "falha no envio";
}

/** Erro de leitura do banco: quem chama responde 500 (o site cai no wa.me). Nunca vira "não encontrado". */
export class ErroDeLeitura extends Error {}

/** O payload do token do portal que importa aqui (o mesmo que o recibo-fornecedor assina). */
export interface PayloadDoToken {
  scope?: string;
  empresa_id?: string;
  recibo_id?: unknown;
}

export interface Ambiente {
  /** Empresa da sessão (do JWT). */
  empresaId: string;
  /** Cabeçalho Origin da requisição: só escolhe entre o endereço oficial e o de desenvolvimento. */
  origem: string | null;
  agora: number;
  /** `verifyPortalToken` (_shared/portal-token.ts): assinatura e validade. */
  verificarToken: (token: string) => Promise<PayloadDoToken | null>;
  /** Compara a senha com um hash bcrypt (`verifyPassword` de _shared/passwords.ts). */
  compararSenha: (senha: string, hash: string) => Promise<boolean>;
}

export type MensagemPronta = { ok: true; numero: string; texto: string } | Recusa;

type Cadastro = CadastroDoPortal & { telefone?: string | null };

// deno-lint-ignore no-explicit-any
type Banco = any;

async function umaLinha<T>(consulta: PromiseLike<{ data: T | null; error: unknown }>, o: string) {
  const { data, error } = await consulta;
  if (error) throw new ErroDeLeitura(`${o}: ${(error as { message?: string })?.message ?? error}`);
  return data ?? null;
}

/** Vínculo do funcionário com o portal NESTA empresa e a credencial dele (a pessoa). */
async function acessoDoFuncionario(banco: Banco, funcionarioId: string, empresaId: string) {
  const vinculo = await umaLinha<VinculoDoPortal>(
    banco
      .from("funcionario_portal_acesso")
      .select(COLUNAS_VINCULO)
      .eq("funcionario_id", funcionarioId)
      .eq("empresa_id", empresaId)
      .maybeSingle(),
    "vínculo do portal"
  );
  const credencial = vinculo?.credencial_id
    ? await umaLinha<CredencialDoPortal>(
        banco
          .from("portal_credencial")
          .select(COLUNAS_CREDENCIAL)
          .eq("id", vinculo.credencial_id)
          .maybeSingle(),
        "credencial do portal"
      )
    : null;
  return { vinculo, credencial };
}

/**
 * Mensagem que leva credenciais (reforço pós-revisão): o vínculo desta empresa tem de estar ATIVO (critério
 * estrito, `ativo === true`, o mesmo do servidor em todo o Lote) e apontar uma credencial; e a senha do pedido tem
 * de ser a provisória que o banco guarda (hash) e que ainda vale. Assim ninguém manda, pelo número oficial, uma
 * "senha" inventada para um funcionário. O usuário sai da credencial; da senha, só o pedido tem o texto.
 */
async function credenciaisDoPortal(
  banco: Banco,
  amb: Ambiente,
  funcionarioId: string,
  senha: string
): Promise<Credenciais | Recusa> {
  const { vinculo, credencial } = await acessoDoFuncionario(banco, funcionarioId, amb.empresaId);
  if (!vinculo || vinculo.ativo !== true || !credencial?.usuario) return semAcesso();
  // hash que não confere e provisória vencida dão a MESMA resposta (não diz qual parte falhou); o bcrypt roda
  // sempre que há hash, também com a provisória vencida
  const hash = vinculo.provisoria_hash;
  const confere = hash ? await amb.compararSenha(senha, hash) : false;
  if (!confere || !provisoriaValida(vinculo, amb.agora)) return credenciaisNaoConferem();
  return { usuario: credencial.usuario, senha };
}

const ehRecusa = (v: unknown): v is Recusa =>
  typeof v === "object" && v !== null && (v as { ok?: unknown }).ok === false;

/**
 * Monta a mensagem do pedido. Recusa: 404 (destinatário ou registro fora da empresa da sessão), 400 SEM_TELEFONE,
 * 409 SEM_ACESSO (credenciais ou lembrete de atraso para quem não tem acesso ativo ao portal), 400
 * CREDENCIAIS_INVALIDAS (a senha não é a provisória guardada ou ela venceu) e 400 DADOS_INVALIDOS (token do recibo que não é
 * deste recibo, desta empresa, ou venceu). Erro de leitura LANÇA `ErroDeLeitura`.
 */
export async function montarPedido(
  banco: Banco,
  amb: Ambiente,
  pedido: PedidoPorModelo
): Promise<MensagemPronta> {
  const { empresaId } = amb;

  // 1. destinatário: do cadastro DESTA empresa (apagado conta como inexistente)
  let telefone: unknown;
  let funcionario: Cadastro | null = null;
  if (pedido.destinatario === "funcionario") {
    funcionario = await umaLinha<Cadastro>(
      banco
        .from("funcionario")
        .select(`${COLUNAS_CADASTRO}, telefone`)
        .eq("id", pedido.destinatarioId)
        .eq("empresa_id", empresaId)
        .maybeSingle(),
      "funcionário"
    );
    // ex-funcionário (inativo ou apagado) conta como inexistente: a tela já não avisa quem saiu. O critério é o do
    // cadastro (`cadastroAtivo`: `ativo !== false`, como a tela e o portal), não o estrito do vínculo: a coluna é
    // nula em cadastros antigos e a tela os trata como ativos
    if (!funcionario || !cadastroAtivo(funcionario)) return naoEncontrado();
    telefone = funcionario.telefone;
  } else {
    const fornecedor = await umaLinha<{ id: string; telefone: string | null }>(
      banco
        .from("fornecedor")
        .select("id, telefone")
        .eq("id", pedido.destinatarioId)
        .eq("empresa_id", empresaId)
        .is("deleted_at", null)
        .maybeSingle(),
      "fornecedor"
    );
    if (!fornecedor) return naoEncontrado();
    telefone = fornecedor.telefone;
  }
  const lido = numeroDoCadastro(telefone);
  if (!lido) return semTelefone();
  const numero: string = lido;

  // 2. os links saem do endereço do próprio site, nunca do corpo
  const base = baseDoLink(amb.origem);
  const urlPortal = urlDoPortal(base);
  const pronta = <T extends PedidoPorModelo["tipo"]>(tipo: T, ctx: ContextoDoModelo[T]) =>
    ({ ok: true, numero, texto: montarMensagem(tipo, ctx) }) as const;

  // 3. os campos do texto
  switch (pedido.tipo) {
    case "portal_credenciais": {
      const cred = await credenciaisDoPortal(banco, amb, pedido.destinatarioId, pedido.dados.senha);
      if (ehRecusa(cred)) return cred;
      return pronta("portal_credenciais", {
        nome: funcionario?.nome_completo ?? "",
        usuario: cred.usuario,
        senha: cred.senha,
        urlPortal,
      });
    }

    case "treinamento_aviso":
    case "entrega_ciencia": {
      let credenciais: Credenciais | null = null;
      if (pedido.dados.senha) {
        const cred = await credenciaisDoPortal(
          banco,
          amb,
          pedido.destinatarioId,
          pedido.dados.senha
        );
        if (ehRecusa(cred)) return cred;
        credenciais = cred;
      }
      return pronta(pedido.tipo, { urlPortal, credenciais });
    }

    case "treinamento_atrasado": {
      const ids = pedido.dados.itens.map((i) => i.matricula_id);
      const { data: matriculas, error } = await banco
        .from("treinamento_matricula")
        .select("id, curso_id")
        .in("id", ids)
        .eq("empresa_id", empresaId)
        .eq("funcionario_id", pedido.destinatarioId)
        .is("deleted_at", null);
      if (error) throw new ErroDeLeitura("matrículas: " + error.message);
      const matPorId = new Map<string, { id: string; curso_id: string }>(
        (matriculas ?? []).map((m: { id: string; curso_id: string }) => [m.id.toLowerCase(), m])
      );
      // toda matrícula tem de ser DESTE funcionário nesta empresa
      if (ids.some((id) => !matPorId.has(id.toLowerCase()))) return naoEncontrado();
      const cursoIds = [...new Set([...matPorId.values()].map((m) => m.curso_id))];
      const { data: cursos, error: erroCursos } = await banco
        .from("treinamento_curso")
        .select("id, nome")
        .in("id", cursoIds)
        .eq("empresa_id", empresaId)
        .is("deleted_at", null);
      if (erroCursos) throw new ErroDeLeitura("cursos: " + erroCursos.message);
      const nomeDoCurso = new Map<string, string>(
        (cursos ?? []).map((c: { id: string; nome: string }) => [c.id, c.nome])
      );
      // a frase do primeiro acesso pela MESMA regra do status que a tela consultou
      const { vinculo, credencial } = await acessoDoFuncionario(
        banco,
        pedido.destinatarioId,
        empresaId
      );
      // sem acesso ou acesso desativado: a tela deixa de fora do lote (sem_acesso, acesso_desativado), e o
      // servidor recusa igual (critério estrito do vínculo)
      if (!vinculo || vinculo.ativo !== true) return semAcesso();
      const primeiroAcessoPendente =
        statusDoVinculo({ vinculo, credencial, cadastro: funcionario, agora: amb.agora })
          .primeiro_acesso_pendente === true;
      return pronta("treinamento_atrasado", {
        nome: funcionario?.nome_completo ?? "",
        itens: pedido.dados.itens.map((i) => ({
          // o mesmo rótulo da tabela da tela (`montarLinhas`) para curso apagado
          cursoNome:
            nomeDoCurso.get(matPorId.get(i.matricula_id.toLowerCase())!.curso_id) ||
            "(curso removido)",
          limite: i.limite,
        })),
        urlPortal,
        primeiroAcessoPendente,
      });
    }

    case "duvida_respondida": {
      const duvida = await umaLinha<{
        curso_id: string;
        funcionario_id: string;
        resposta: string | null;
      }>(
        banco
          .from("treinamento_duvida")
          .select("curso_id, funcionario_id, resposta")
          .eq("id", pedido.dados.duvida_id)
          .eq("empresa_id", empresaId)
          .is("deleted_at", null)
          .maybeSingle(),
        "dúvida"
      );
      // a dúvida é DESTE funcionário e já tem resposta (o aviso diz que foi respondida)
      if (
        !duvida ||
        duvida.funcionario_id !== pedido.destinatarioId ||
        !String(duvida.resposta ?? "").trim()
      ) {
        return naoEncontrado();
      }
      const curso = await umaLinha<{ nome: string | null }>(
        banco
          .from("treinamento_curso")
          .select("nome")
          .eq("id", duvida.curso_id)
          .eq("empresa_id", empresaId)
          .is("deleted_at", null)
          .maybeSingle(),
        "curso da dúvida"
      );
      return pronta("duvida_respondida", { cursoNome: curso?.nome || "", urlPortal });
    }

    case "recibo_quitacao": {
      // o token é o que o recibo-fornecedor assinou ao emitir (quem emite precisa de permissão no Financeiro):
      // tem de ser DESTE recibo, DESTA empresa e estar no prazo
      const payload = await amb.verificarToken(pedido.dados.token);
      if (
        !payload ||
        payload.scope !== "recibo_fornecedor" ||
        payload.recibo_id !== pedido.dados.recibo_id ||
        payload.empresa_id !== empresaId
      ) {
        return {
          ok: false,
          status: 400,
          mensagem: "Link do recibo inválido ou vencido: emita de novo",
          codigo: "DADOS_INVALIDOS",
        };
      }
      const recibo = await umaLinha<{
        codigo: string;
        dados: unknown;
        fornecedor_id: string | null;
        transacao_id: string;
      }>(
        banco
          .from("recibo_pagamento")
          .select("codigo, dados, fornecedor_id, transacao_id")
          .eq("id", pedido.dados.recibo_id)
          .eq("empresa_id", empresaId)
          .is("deleted_at", null)
          .maybeSingle(),
        "recibo"
      );
      if (!recibo) return naoEncontrado();
      // o fornecedor do recibo (ou, no recibo antigo sem ele, o da despesa) é o destinatário
      let fornecedorDoRecibo = recibo.fornecedor_id;
      if (!fornecedorDoRecibo) {
        const tx = await umaLinha<{ fornecedor_id: string | null }>(
          banco
            .from("transacao_financeira")
            .select("fornecedor_id")
            .eq("id", recibo.transacao_id)
            .eq("empresa_id", empresaId)
            .maybeSingle(),
          "despesa do recibo"
        );
        fornecedorDoRecibo = tx?.fornecedor_id ?? null;
      }
      if (fornecedorDoRecibo !== pedido.destinatarioId) return naoEncontrado();
      return pronta("recibo_quitacao", {
        recibo: { codigo: recibo.codigo, dados: recibo.dados },
        url: urlDoRecibo(base, pedido.dados.token),
      });
    }
  }
}

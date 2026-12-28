/**
 * Fluxo do gerenciar-usuario, sem rede: o banco vem injetado (`Banco`, feito em banco.ts). Testado em nucleo.test.ts.
 *
 * Auditoria: uma linha `iniciado` ANTES de alterar (sem ela nada muda) e outra com o resultado. Senha e hash nunca vão
 * para o registro.
 */
import { PERFIL_CLIENTE } from "../_shared/perfis.ts";
import {
  Recusa,
  SEM_SENHA_EM_OUTRA_EMPRESA,
  administraEmpresa,
  conferirPerfil,
  emailObrigatorio,
  idValido,
  limparPermissoes,
  limparTexto,
  linhaDaLista,
  mesmoEmail,
  mesmoTelefone,
  motivoProtegido,
  nomeObrigatorio,
  perguntaDaTrocaDeNome,
  planejarCadastro,
  podeDefinirCredencial,
  senhaObrigatoria,
  type Chamador,
  type Conta,
  type Vinculo,
} from "./regras.ts";

type Campos = Record<string, unknown>;

/** O que o fluxo precisa do banco. Toda falha lança. */
export interface Banco {
  /** contas (logins) não apagadas destes e-mails */
  contas(emails: string[]): Promise<Conta[]>;
  /** vínculos não apagados do e-mail, em todas as empresas, ativos ou não */
  vinculos(email: string): Promise<Vinculo[]>;
  /** vínculos ativos da empresa */
  vinculosDaEmpresa(empresaId: string): Promise<Vinculo[]>;
  projeto(empresaId: string, id: string): Promise<{ id: string; nome: string } | null>;
  criarConta(campos: Campos): Promise<string>;
  alterarConta(id: string, campos: Campos): Promise<void>;
  apagarConta(id: string): Promise<void>;
  criarVinculo(campos: Campos): Promise<string>;
  alterarVinculo(id: string, campos: Campos): Promise<void>;
  auditar(linha: Campos): Promise<void>;
  hashSenha(senha: string): Promise<string>;
  /** encerra as sessões abertas e o conector do Claude da conta */
  derrubarAcessos(conta: Conta): Promise<void>;
}

/** Quem chama, do token (`usuarioDaRequisicao`): nunca do corpo. */
export interface Sessao {
  email: string;
  superAdmin: boolean;
  empresaId: string | null;
}

interface Contexto {
  banco: Banco;
  chamador: Chamador;
  empresaId: string;
}

const AVISO_TELEFONE =
  " O telefone não foi gravado: ele recupera a senha, então só a própria pessoa troca (em Meu Perfil).";

const contaDe = (contas: Conta[], email: string): Conta | null => {
  const dela = contas.filter((c) => mesmoEmail(c.email, email));
  return dela.find((c) => c.ativo === true) ?? dela[0] ?? null;
};

/** A empresa é a da sessão. Só o super admin escolhe outra (tela Administração SaaS). */
function empresaDoPedido(sessao: Sessao, pedida: unknown): string {
  if (pedida && pedida !== sessao.empresaId) {
    if (!sessao.superAdmin) {
      throw new Recusa(
        "OUTRA_EMPRESA_ABERTA",
        "A empresa mudou em outra aba. Recarregue a página e tente de novo.",
        409
      );
    }
    if (!idValido(pedida)) throw new Recusa("EMPRESA_INVALIDA", "Empresa inválida.");
    return pedida;
  }
  if (!sessao.empresaId) throw new Recusa("SEM_EMPRESA", "Escolha uma empresa antes.");
  return sessao.empresaId;
}

export async function gerenciarUsuario(banco: Banco, sessao: Sessao, pedido: Campos) {
  const empresaId = empresaDoPedido(sessao, pedido.empresa_id);
  const vinculos = await banco.vinculos(sessao.email);
  const chamador = { email: sessao.email, superAdmin: sessao.superAdmin, vinculos };
  if (!administraEmpresa(chamador, empresaId)) {
    throw new Recusa(
      "SEM_PERMISSAO",
      "Só um administrador da empresa cadastra e altera usuários.",
      403
    );
  }
  const ctx = { banco, chamador, empresaId };
  if (pedido.acao === "listar") return listar(ctx);
  if (pedido.acao === "criar") return criar(ctx, pedido);
  if (pedido.acao === "atualizar") return atualizar(ctx, pedido);
  if (pedido.acao === "remover") return remover(ctx, pedido);
  throw new Recusa("ACAO_INVALIDA", "Ação inválida.");
}

async function listar({ banco, chamador, empresaId }: Contexto) {
  const vinculos = await banco.vinculosDaEmpresa(empresaId);
  const contas = await banco.contas(vinculos.map((v) => v.usuario_email));
  const usuarios = vinculos
    .map((v) => linhaDaLista(chamador, v, contaDe(contas, v.usuario_email)))
    .sort((a, b) => a.nome_completo.localeCompare(b.nome_completo, "pt-BR"));
  return { usuarios };
}

async function criar(ctx: Contexto, pedido: Campos) {
  const { banco, chamador, empresaId } = ctx;
  const email = emailObrigatorio(pedido.email);
  const nome = nomeObrigatorio(pedido.nome_completo);
  const acesso = await acessoPedido(ctx, pedido, null);
  const [contas, vinculos] = await Promise.all([banco.contas([email]), banco.vinculos(email)]);
  const conta = contaDe(contas, email);
  const plano = planejarCadastro({ chamador, empresaId, email, nome, conta, vinculos });
  const senha = plano.conta === "manter" ? null : senhaObrigatoria(pedido.senha);
  confirmar(plano.pergunta, pedido);

  const telefone = limparTexto(pedido.telefone, 30) || null;
  const vinculo = {
    usuario_email: email,
    empresa_id: empresaId,
    nome_completo: nome,
    ...acesso,
    telefone: plano.controla ? telefone : null,
    ativo: true,
  };
  const situacao = { criar: "conta nova", redefinir: "senha nova", manter: "conta que já existia" };
  const id = await comRastro(
    ctx,
    {
      tipo_acao: "criar",
      entidade_nome: nome,
      descricao: `Cadastrou ${nome} (${email}) como ${acesso.perfil}: ${situacao[plano.conta]}`,
      dados_novos: vinculo,
    },
    async () => {
      if (plano.conta === "criar") {
        const contaId = await banco.criarConta(await contaNova(ctx, email, nome, senha as string));
        try {
          return await banco.criarVinculo(vinculo);
        } catch (e) {
          await banco.apagarConta(contaId);
          throw e;
        }
      }
      // a senha antiga e as sessões dela caem ANTES de o vínculo devolver o acesso
      if (plano.conta === "redefinir" && conta) {
        await banco.alterarConta(conta.id, await contaNova(ctx, email, nome, senha as string));
        await banco.derrubarAcessos(conta);
      }
      return await banco.criarVinculo(vinculo);
    }
  );
  const mensagem = senha
    ? `${nome} já pode entrar com este e-mail e a senha que você definiu. No primeiro acesso, o SIGO pede uma senha nova.`
    : `${nome} agora tem acesso a esta empresa. Este e-mail já tinha conta: a pessoa entra com a senha que já usa, e a senha digitada aqui não foi usada.`;
  return { id, mensagem: mensagem + (telefone && !plano.controla ? AVISO_TELEFONE : "") };
}

async function atualizar(ctx: Contexto, pedido: Campos) {
  const { banco, chamador } = ctx;
  const { vinculo, conta } = await alvo(ctx, pedido.vinculo_id);
  const email = vinculo.usuario_email;
  const nome = nomeObrigatorio(pedido.nome_completo);
  const acesso = await acessoPedido(ctx, pedido, vinculo.perfil);
  if (
    mesmoEmail(chamador.email, email) &&
    !chamador.superAdmin &&
    acesso.perfil !== vinculo.perfil
  ) {
    throw new Recusa(
      "PROPRIO_PERFIL",
      "Você não pode mudar o próprio perfil. Peça a outro administrador.",
      403
    );
  }
  if (conta && pedido.senha) {
    throw new Recusa(
      "JA_TEM_SENHA",
      "Este usuário já tem senha. Para trocar, use Redefinir senha.",
      409
    );
  }
  const senha = pedido.senha ? senhaObrigatoria(pedido.senha) : null;
  const vinculos = await banco.vinculos(email);
  const controla = podeDefinirCredencial({ chamador, email, conta, vinculos });
  if (senha && !controla) throw new Recusa("OUTRA_EMPRESA", SEM_SENHA_EM_OUTRA_EMPRESA, 403);
  confirmar(perguntaDaTrocaDeNome(vinculo.nome_completo, nome), pedido);

  const telefone = limparTexto(pedido.telefone, 30) || null;
  const mudouTelefone = !mesmoTelefone(telefone, vinculo.telefone);
  const campos: Campos = { nome_completo: nome, ...acesso };
  if (mudouTelefone && controla) campos.telefone = telefone;
  await comRastro(
    ctx,
    {
      tipo_acao: "editar",
      entidade_id: vinculo.id,
      entidade_nome: nome,
      descricao: `Alterou o usuário ${nome} (${email})${senha ? " e criou a senha de acesso" : ""}`,
      dados_anteriores: Object.fromEntries(
        Object.keys(campos).map((c) => [c, vinculo[c as keyof Vinculo]])
      ),
      dados_novos: campos,
    },
    async () => {
      if (senha) await banco.criarConta(await contaNova(ctx, email, nome, senha));
      // o nome que aparece para a pessoa depois do login é o da conta
      else if (conta && controla && conta.nome_completo !== nome) {
        await banco.alterarConta(conta.id, { nome_completo: nome });
      }
      await banco.alterarVinculo(vinculo.id, campos);
    }
  );
  const mensagem = senha
    ? `${nome} já pode entrar com a senha que você definiu. No primeiro acesso, o SIGO pede uma senha nova.`
    : "Usuário atualizado.";
  return { mensagem: mensagem + (mudouTelefone && !controla ? AVISO_TELEFONE : "") };
}

async function remover(ctx: Contexto, pedido: Campos) {
  const { banco, chamador } = ctx;
  const { vinculo } = await alvo(ctx, pedido.vinculo_id);
  const nome = vinculo.nome_completo || vinculo.usuario_email;
  if (mesmoEmail(chamador.email, vinculo.usuario_email) && !chamador.superAdmin) {
    throw new Recusa("PROPRIO_ACESSO", "Você não pode remover o próprio acesso.", 403);
  }
  await comRastro(
    ctx,
    {
      tipo_acao: "deletar",
      entidade_id: vinculo.id,
      entidade_nome: nome,
      descricao: `Removeu o acesso de ${nome} (${vinculo.usuario_email}) à empresa`,
      dados_anteriores: { ativo: true, perfil: vinculo.perfil },
      dados_novos: { ativo: false },
    },
    () => banco.alterarVinculo(vinculo.id, { ativo: false })
  );
  return { mensagem: `${nome} não tem mais acesso a esta empresa.` };
}

// ---------------------------------------------------------------- peças

/** O cadastro ativo desta empresa que o chamador pode alterar, com a conta dele. */
async function alvo({ banco, chamador, empresaId }: Contexto, id: unknown) {
  const vinculo = (await banco.vinculosDaEmpresa(empresaId)).find((v) => v.id === id);
  if (!vinculo) {
    throw new Recusa(
      "NAO_ENCONTRADO",
      "Este usuário não está mais ativo nesta empresa. Atualize a lista.",
      404
    );
  }
  const conta = contaDe(await banco.contas([vinculo.usuario_email]), vinculo.usuario_email);
  const protegido = motivoProtegido(chamador, vinculo, conta);
  if (protegido) throw new Recusa("PROTEGIDO", protegido, 403);
  return { vinculo, conta };
}

/** Perfil, permissões e projeto (do Cliente) prontos para gravar no vínculo. */
async function acessoPedido(ctx: Contexto, pedido: Campos, perfilAtual: string | null) {
  const perfil = conferirPerfil(pedido.perfil, ctx.chamador, perfilAtual);
  const cliente = perfil === PERFIL_CLIENTE;
  const projeto =
    cliente && idValido(pedido.projeto_id)
      ? await ctx.banco.projeto(ctx.empresaId, pedido.projeto_id)
      : null;
  if (cliente && !projeto) {
    throw new Recusa("PROJETO_OBRIGATORIO", "Selecione o projeto que o cliente vai acompanhar.");
  }
  return {
    perfil,
    permissoes: cliente || perfil === "Admin" ? {} : limparPermissoes(pedido.permissoes),
    projeto_id: projeto?.id ?? null,
    projeto_nome: projeto?.nome ?? null,
  };
}

/** A conta com a senha definida pelo administrador: sempre provisória, porque ele também a conhece. */
async function contaNova(ctx: Contexto, email: string, nome: string, senha: string) {
  return {
    email: email.toLowerCase(),
    nome_completo: nome,
    empresa_id: ctx.empresaId,
    senha_hash: await ctx.banco.hashSenha(senha),
    senha_provisoria: true,
    senha_alterada_em: new Date().toISOString(),
    reset_token: null,
    reset_token_expira: null,
    reset_tentativas: 0,
    ativo: true,
  };
}

function confirmar(pergunta: string | null, pedido: Campos) {
  if (pergunta && pedido.confirmar !== true) throw new Recusa("CONFIRMAR", pergunta, 409);
}

async function comRastro<T>(ctx: Contexto, dados: Campos, fazer: () => Promise<T>): Promise<T> {
  const auditar = (status: string, mensagem_erro: string | null = null) =>
    ctx.banco.auditar({
      empresa_id: ctx.empresaId,
      usuario_email: ctx.chamador.email,
      entidade: "usuario_empresa",
      modulo: "Usuários",
      ...dados,
      status,
      mensagem_erro,
    });
  const semRastroDoFim = (e: Error) =>
    console.warn("[gerenciar-usuario] auditoria do resultado não gravada:", e?.message);
  await auditar("iniciado");
  try {
    const feito = await fazer();
    await auditar("sucesso").catch(semRastroDoFim);
    return feito;
  } catch (e) {
    await auditar("erro", (e as Error)?.message ?? "erro").catch(semRastroDoFim);
    // a trava do banco (um e-mail por pessoa): outro administrador cadastrou no mesmo instante
    if ((e as { code?: string })?.code === "23505") {
      throw new Recusa(
        "JA_CADASTRADO",
        "Este e-mail acabou de ser cadastrado. Atualize a lista.",
        409
      );
    }
    throw e;
  }
}

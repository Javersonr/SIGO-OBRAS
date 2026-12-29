/**
 * Fluxo do gerenciar-usuario, sem rede: o banco vem injetado (`Banco`, feito em banco.ts). Testado em nucleo.test.ts.
 *
 * Auditoria: uma linha `iniciado` ANTES de alterar (sem ela nada muda) e outra com o resultado. Senha e hash nunca vão
 * para o registro.
 */
import { PERFIL_CLIENTE } from "../_shared/perfis.ts";
import { MSG_EMAIL_OCUPADO } from "../_shared/trava-email.ts";
import {
  Recusa,
  USADO_FORA_DAQUI,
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
  quemRecebeOCodigo,
  removidosDaqui,
  senhaObrigatoria,
  soAtivos,
  telefoneValido,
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
  /** vínculos não apagados da empresa, ativos ou não */
  vinculosDaEmpresa(empresaId: string): Promise<Vinculo[]>;
  projeto(empresaId: string, id: string): Promise<{ id: string; nome: string } | null>;
  criarConta(campos: Campos): Promise<string>;
  alterarConta(id: string, campos: Campos): Promise<void>;
  apagarConta(id: string): Promise<void>;
  criarVinculo(campos: Campos): Promise<string>;
  alterarVinculo(id: string, campos: Campos): Promise<void>;
  /** tira o e-mail de quem assina com os certificados digitais da empresa; devolve de quantos saiu */
  tirarDasAssinaturas(empresaId: string, email: string, porQuem: string): Promise<number>;
  /** tira do e-mail o papel de gestor ou substituto dos caminhões da empresa; devolve de quantos saiu */
  tirarDosCaminhoes(empresaId: string, email: string, porQuem: string): Promise<number>;
  /** uma alteração de login por vez neste e-mail; null = há outra em andamento, e esta nem começou */
  umPorVez<T>(email: string, fazer: () => Promise<T>): Promise<T | null>;
  /** conta mais uma tentativa na última hora; false = passou do máximo */
  dentroDoLimite(escopo: string, chave: string, max: number): Promise<boolean>;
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

/** Só quem usa o sistema tem Meu Perfil: quem só entra no portal do cliente depende do suporte. */
const avisoDoTelefone = (ativos: Vinculo[]) =>
  ativos.some((v) => v.perfil !== PERFIL_CLIENTE)
    ? " O telefone não foi gravado: ele recupera a senha, então só a própria pessoa troca (em Meu Perfil)."
    : " O telefone não foi gravado: ele recupera a senha, que abre também outra empresa. Peça a troca ao suporte do SIGO.";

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
        "A empresa aberta aqui não é a da sua sessão. No menu do seu nome, clique em Trocar Empresa e escolha a empresa de novo.",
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
  if (pedido.acao === "listar") return listar(ctx, pedido.removidos === true);
  if (pedido.acao === "remover") return remover(ctx, pedido);
  if (pedido.acao === "criar") {
    // a resposta diz se o e-mail é usado fora daqui: não pode ser varrida
    await limitar(ctx, "cadastro-usuario", empresaId, 60);
    const email = emailObrigatorio(pedido.email);
    return umPorVez(ctx, email, () => criar(ctx, pedido, email));
  }
  if (pedido.acao === "atualizar") {
    const { vinculo } = await alvo(ctx, pedido.vinculo_id);
    // mudar o perfil derruba as sessões da pessoa em todas as empresas dela (gatilho da 0182)
    await limitar(ctx, "alteracao-usuario", vinculo.id, 30);
    return umPorVez(ctx, vinculo.usuario_email, () => atualizar(ctx, pedido));
  }
  throw new Recusa("ACAO_INVALIDA", "Ação inválida.");
}

/** Quem define senha ou telefone confere e grava sem outra empresa mexer no mesmo e-mail no meio (trava-email.ts). */
async function umPorVez<T>({ banco }: Contexto, email: string, fazer: () => Promise<T>) {
  const feito = await banco.umPorVez(email, fazer);
  if (feito === null) throw new Recusa("OCUPADO", MSG_EMAIL_OCUPADO, 409);
  return feito;
}

async function listar({ banco, chamador, empresaId }: Contexto, comRemovidos: boolean) {
  const todos = await banco.vinculosDaEmpresa(empresaId);
  const vinculos = comRemovidos ? todos : soAtivos(todos);
  const contas = await banco.contas(vinculos.map((v) => v.usuario_email));
  const usuarios = vinculos
    .map((v) => linhaDaLista(chamador, v, contaDe(contas, v.usuario_email)))
    .sort(
      (a, b) =>
        Number(a.removido) - Number(b.removido) ||
        a.nome_completo.localeCompare(b.nome_completo, "pt-BR")
    );
  return { usuarios };
}

async function criar(ctx: Contexto, pedido: Campos, email: string) {
  const { banco, chamador, empresaId } = ctx;
  const nome = nomeObrigatorio(pedido.nome_completo);
  const acesso = await acessoPedido(ctx, pedido, null);
  const [contas, vinculos] = await Promise.all([banco.contas([email]), banco.vinculos(email)]);
  const conta = contaDe(contas, email);
  const plano = planejarCadastro({ chamador, empresaId, email, nome, conta, vinculos });
  const { deAntes } = plano;
  const emOutras = soAtivos(vinculos);
  const senha = plano.conta === "manter" ? null : senhaObrigatoria(pedido.senha);
  const digitado = telefoneValido(pedido.telefone);
  if (!digitado && emOutras.length) {
    throw new Recusa(
      "TELEFONE_OBRIGATORIO",
      "Esta pessoa já usa o SIGO em outra empresa. Informe o telefone dela com DDD: é para ele que vai o código quando ela esquece a senha."
    );
  }
  confirmar(plano.pergunta, pedido);

  const telefone = digitado ?? deAntes?.telefone ?? null;
  // o que o cadastro de antes concedia não volta sozinho: só o super admin devolve o dono e o grupo de empresas
  const devolve = chamador.superAdmin ? deAntes : null;
  const voltaComoDono = devolve?.is_owner === true;
  const vinculo = {
    usuario_email: email,
    empresa_id: empresaId,
    nome_completo: nome,
    ...acesso,
    telefone,
    is_owner: voltaComoDono,
    grupo_id: devolve?.perfil === acesso.perfil ? devolve.grupo_id : null,
    ativo: true,
  };
  const gravarVinculo = async () => {
    if (!deAntes) return await banco.criarVinculo(vinculo);
    await banco.alterarVinculo(deAntes.id, vinculo);
    return deAntes.id;
  };
  const situacao = { criar: "conta nova", redefinir: "senha nova", manter: "conta que já existia" };
  const naoPassou: string[] = [];
  const id = await comRastro(
    ctx,
    {
      tipo_acao: "criar",
      entidade_id: deAntes?.id ?? null,
      entidade_nome: nome,
      descricao: `Cadastrou ${nome} (${email}) como ${acesso.perfil}: ${situacao[plano.conta]}${deAntes ? ", de volta ao cadastro que já tinha" : ""}`,
      dados_novos: vinculo,
    },
    async () => {
      // estes papéis são do e-mail: não passam de quem o usava aqui para a pessoa nova
      const [ultimo] = removidosDaqui(vinculos, empresaId);
      if (ultimo && ultimo !== deAntes) {
        const papel = [empresaId, email, chamador.email] as const;
        if (await banco.tirarDasAssinaturas(...papel)) {
          naoPassou.push("a autorização para assinar com o certificado digital");
        }
        if (await banco.tirarDosCaminhoes(...papel)) {
          naoPassou.push("o papel de gestor ou substituto dos caminhões");
        }
      }
      if (plano.conta === "redefinir" && conta) {
        // a senha e as sessões antigas caem ANTES de o vínculo dar o acesso, e antes de o telefone mudar: com a sessão
        // aberta, quem a tem trocaria o telefone de volta em Meu Perfil
        await banco.alterarConta(conta.id, await contaNova(ctx, email, nome, senha as string));
        await banco.derrubarAcessos(conta);
        await telefoneEmTodos(ctx, emOutras, telefone);
        const vinculoId = await gravarVinculo();
        // e de novo DEPOIS: um login com a senha antiga que já estava no meio do caminho
        await banco
          .derrubarAcessos(conta)
          .catch((e) => console.warn("[gerenciar-usuario] segunda derrubada:", e?.message));
        return vinculoId;
      }
      await telefoneEmTodos(ctx, emOutras, telefone);
      if (plano.conta === "manter") return await gravarVinculo();
      const contaId = await banco.criarConta(await contaNova(ctx, email, nome, senha as string));
      try {
        return await gravarVinculo();
      } catch (e) {
        await banco.apagarConta(contaId);
        throw e;
      }
    }
  );
  const mensagem = [
    senha
      ? `${nome} já pode entrar com este e-mail e a senha que você definiu. No primeiro acesso, o SIGO pede uma senha nova.`
      : `${nome} agora tem acesso a esta empresa e entra com a senha que já usa: a digitada aqui não foi usada.`,
  ];
  if (emOutras.length) {
    const oQue = senha ? "A senha e o telefone passaram" : "O telefone passou";
    mensagem.push(`${oQue} a valer em todas as empresas dessa pessoa.`);
  }
  if (voltaComoDono) mensagem.push("Voltou como dono da conta desta empresa.");
  if (naoPassou.length) {
    mensagem.push(
      `Não passou de uma pessoa para a outra: ${naoPassou.join(" e ")}. Se for o caso, escolha ${nome} de novo.`
    );
  }
  return { id, mensagem: mensagem.join(" ") };
}

async function atualizar(ctx: Contexto, pedido: Campos) {
  const { banco, chamador } = ctx;
  const { vinculo, conta } = await alvo(ctx, pedido.vinculo_id);
  if (pedido.versao !== vinculo.updated_at) {
    throw new Recusa(
      "MUDOU",
      "Este cadastro mudou depois que você abriu a janela. Feche, abra o usuário de novo e refaça a alteração.",
      409
    );
  }
  // o login procura o e-mail em minúsculas. Acertar aqui daria a empresa a quem já tem a conta deste e-mail em outra,
  // sem passar pelas conferências do cadastro
  const email = vinculo.usuario_email;
  if (email !== email.trim().toLowerCase()) {
    throw new Recusa(
      "EMAIL_FORA_DO_PADRAO",
      "O e-mail deste cadastro está com letra maiúscula ou espaço, por isso a pessoa não consegue entrar. Remova este usuário e cadastre de novo com o e-mail certo.",
      409
    );
  }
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
  if (senha && !controla) throw new Recusa("OUTRA_EMPRESA", USADO_FORA_DAQUI, 403);
  const mudouTelefone = !mesmoTelefone(pedido.telefone, vinculo.telefone);
  const trocaTelefone = mudouTelefone && controla;
  const telefone = trocaTelefone ? telefoneValido(pedido.telefone) : vinculo.telefone;
  confirmar(
    perguntaDaTrocaDeNome({
      antes: vinculo.nome_completo,
      daConta: controla ? conta?.nome_completo : null,
      depois: nome,
    }),
    pedido
  );

  const campos: Campos = { nome_completo: nome, ...acesso };
  if (trocaTelefone) campos.telefone = telefone;
  const ativos = soAtivos(vinculos);
  const recebeOCodigo = trocaTelefone ? null : quemRecebeOCodigo(ativos, vinculo);
  const daConta: Campos = {};
  // o nome que aparece para a pessoa depois do login é o da conta
  if (controla && conta && conta.nome_completo !== nome) daConta.nome_completo = nome;
  // o código de recuperação que já saiu para o telefone antigo deixa de valer
  if (trocaTelefone) daConta.reset_token = null;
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
      const outros = ativos.filter((v) => v.id !== vinculo.id);
      if (trocaTelefone) await telefoneEmTodos(ctx, outros, telefone);
      if (senha) await banco.criarConta(await contaNova(ctx, email, nome, senha));
      await banco.alterarVinculo(vinculo.id, campos);
      if (conta && Object.keys(daConta).length) await banco.alterarConta(conta.id, daConta);
      if (recebeOCodigo) {
        await banco.alterarVinculo(recebeOCodigo.id, { telefone: recebeOCodigo.telefone });
      }
    }
  );
  const mensagem = senha
    ? `${nome} já pode entrar com a senha que você definiu. No primeiro acesso, o SIGO pede uma senha nova.`
    : "Usuário atualizado.";
  return { mensagem: mensagem + (mudouTelefone && !controla ? avisoDoTelefone(ativos) : "") };
}

async function remover(ctx: Contexto, pedido: Campos) {
  const { banco, chamador } = ctx;
  const { vinculo, conta } = await alvo(ctx, pedido.vinculo_id);
  const { usuario_email: email } = vinculo;
  const nome = vinculo.nome_completo || email;
  if (mesmoEmail(chamador.email, email) && !chamador.superAdmin) {
    throw new Recusa("PROPRIO_ACESSO", "Você não pode remover o próprio acesso.", 403);
  }
  // quem segue em outra empresa só volta para esta pelas mãos de quem administra as duas
  const vinculos = (await banco.vinculos(email)).filter((v) => v.id !== vinculo.id);
  const soComSuporte = !podeDefinirCredencial({ chamador, email, conta, vinculos });
  await comRastro(
    ctx,
    {
      tipo_acao: "deletar",
      entidade_id: vinculo.id,
      entidade_nome: nome,
      descricao: `Removeu o acesso de ${nome} (${email}) à empresa`,
      dados_anteriores: { ativo: true, perfil: vinculo.perfil },
      dados_novos: { ativo: false },
    },
    () => banco.alterarVinculo(vinculo.id, { ativo: false })
  );
  return {
    mensagem:
      `${nome} não tem mais acesso a esta empresa.` +
      (soComSuporte ? " Se foi engano, peça ao suporte do SIGO para devolver o acesso." : "") +
      (vinculo.is_owner ? " Era o dono da conta: com outro e-mail, não volta como dono." : ""),
  };
}

// ---------------------------------------------------------------- peças

/** O cadastro ativo desta empresa que o chamador pode alterar, com a conta dele. */
async function alvo({ banco, chamador, empresaId }: Contexto, id: unknown) {
  const vinculo = soAtivos(await banco.vinculosDaEmpresa(empresaId)).find((v) => v.id === id);
  if (!vinculo) {
    throw new Recusa("NAO_ENCONTRADO", "Este usuário não está mais ativo nesta empresa.", 404);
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

/** O telefone recupera a senha, que é uma só: o novo vale em todos os cadastros ativos da pessoa. */
async function telefoneEmTodos({ banco }: Contexto, ativos: Vinculo[], telefone: string | null) {
  for (const v of ativos) {
    if (!mesmoTelefone(v.telefone, telefone)) await banco.alterarVinculo(v.id, { telefone });
  }
}

async function limitar({ banco }: Contexto, escopo: string, chave: string, maxPorHora: number) {
  if (await banco.dentroDoLimite(escopo, chave, maxPorHora)) return;
  throw new Recusa(
    "LIMITE",
    "Muitas tentativas em pouco tempo. Espere até uma hora e tente de novo.",
    429
  );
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
        "Este e-mail acabou de ser cadastrado. Confira na lista.",
        409
      );
    }
    throw e;
  }
}

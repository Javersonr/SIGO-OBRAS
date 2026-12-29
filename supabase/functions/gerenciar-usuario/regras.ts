/**
 * Regras puras do gerenciar-usuario (sem I/O; testadas em regras.test.ts).
 *
 * Duas perguntas diferentes, que não podem virar uma só:
 *   1. quem ADMINISTRA a empresa (cadastra, altera e remove usuários dela): perfil Admin ou Admin Holding no
 *      vínculo ativo, ou super admin. É a definição do banco (`usuario_eh_administrador`: o dono com outro perfil
 *      não conta);
 *   2. quem controla a CREDENCIAL de alguém (`podeDefinirCredencial`): a mesma regra do redefinir-senha-admin.
 *      Vale para a senha, para o TELEFONE do vínculo (o recuperar-senha manda o código para ele: quem troca o telefone
 *      de uma pessoa entra como ela, em todas as empresas dela) e para LIGAR a uma empresa quem já entra em outra: a
 *      senha é a mesma nas duas, então quem a conhece ou recupera lá entraria aqui.
 *
 * Um e-mail é de UMA pessoa (dono, 28/12): a conta e a senha são do e-mail, não do cadastro na empresa. Cadastrar
 * outra pessoa com um e-mail em uso daria a ela a conta de quem já o usa, então é recusado. O e-mail de quem saiu
 * pode passar para outra pessoa, com senha nova e depois de o administrador confirmar (`planejarCadastro`).
 *
 * A senha definida no cadastro vale SEMPRE, também para quem já entra em outra empresa: aproveitar a antiga abriria
 * esta empresa a quem a conhece lá (a exceção é a conta de super admin, que já entra em todas).
 */
import { lerPermissoes } from "../_shared/conector/acesso.ts";
import { PERFIL_CLIENTE, PERFIL_HOLDING, PERFIS_ADMINISTRADOR } from "../_shared/perfis.ts";
import { motivoSenhaFraca } from "../_shared/politica-senha.ts";
import { normalizarTelefoneBR } from "../_shared/whatsapp-envio.ts";
import { motivoSemControle } from "../redefinir-senha-admin/regras.ts";

/** Perfis que o administrador da empresa concede. "Admin Holding" alcança o grupo: só o super admin. */
const PERFIS_DA_EMPRESA = ["Admin", "Gestor", "Compras", "Estoque", "Financeiro", PERFIL_CLIENTE];

export interface Conta {
  id: string;
  email: string;
  nome_completo: string | null;
  empresa_id: string | null;
  is_super_admin: boolean | null;
  ativo: boolean | null;
  /** gravado no primeiro acesso: vazio = ninguém nunca entrou com esta conta */
  auth_user_id: string | null;
}

export interface Vinculo {
  id: string;
  usuario_email: string;
  empresa_id: string;
  perfil: string | null;
  is_owner: boolean | null;
  ativo: boolean | null;
  updated_at: string | null;
  nome_completo: string | null;
  telefone: string | null;
  permissoes: unknown;
  projeto_id: string | null;
  projeto_nome: string | null;
  grupo_id: string | null;
}

export interface Chamador {
  email: string;
  superAdmin: boolean;
  /** vínculos ativos do chamador em TODAS as empresas */
  vinculos: Vinculo[];
}

/** Recusa com mensagem para a tela: o index.ts responde `fail(mensagem, status, { codigo })`. */
export class Recusa extends Error {
  codigo: string;
  status: number;
  constructor(codigo: string, mensagem: string, status = 400) {
    super(mensagem);
    this.codigo = codigo;
    this.status = status;
  }
}

// ---------------------------------------------------------------- textos de entrada

const minusculo = (v: unknown) =>
  String(v ?? "")
    .trim()
    .toLowerCase();
export const mesmoEmail = (a: unknown, b: unknown) => minusculo(a) === minusculo(b);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const idValido = (v: unknown): v is string => typeof v === "string" && UUID_RE.test(v);

/** E-mail de login em minúsculas (o login-custom procura assim: gravado com maiúscula, a pessoa nunca entrava). */
export function emailObrigatorio(v: unknown): string {
  const e = minusculo(v);
  if (e.length > 254 || !/^[a-z0-9][a-z0-9._+-]*@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(e)) {
    throw new Recusa("EMAIL_INVALIDO", "Informe um e-mail válido.");
  }
  return e;
}

/** Texto de uma linha: sem caracteres de controle, espaços juntados e cortado em `max`. */
export function limparTexto(v: unknown, max: number): string {
  return (typeof v === "string" ? v : "")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/** O número como o recuperar-senha manda o código; null = ele não aceita (sem DDD, dígitos a mais). */
const numeroDoCodigo = (v: unknown) => normalizarTelefoneBR(String(v ?? ""));
const soDigitos = (v: unknown) => String(v ?? "").replace(/\D/g, "");
export const mesmoTelefone = (a: unknown, b: unknown) =>
  (numeroDoCodigo(a) ?? soDigitos(a)) === (numeroDoCodigo(b) ?? soDigitos(b));

/** Telefone digitado: em branco (null) ou um que receba o código da senha. */
export function telefoneValido(v: unknown): string | null {
  const telefone = limparTexto(v, 30) || null;
  if (telefone && !numeroDoCodigo(telefone)) {
    throw new Recusa(
      "TELEFONE_INVALIDO",
      "Informe o telefone com DDD, por exemplo (34) 98888-0002."
    );
  }
  return telefone;
}

const LIGACOES = new Set(["de", "da", "do", "das", "dos", "e"]);
const palavras = (nome: unknown) =>
  limparTexto(nome, 200)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((p) => p && !LIGACOES.has(p));

export function nomeObrigatorio(v: unknown): string {
  const nome = limparTexto(v, 120);
  if (!palavras(nome).length) {
    throw new Recusa("NOME_OBRIGATORIO", "Informe o nome completo do usuário.");
  }
  return nome;
}

/**
 * Os dois nomes são da mesma pessoa? Sem olhar acento nem maiúscula: o primeiro nome é igual e o nome mais curto cabe
 * no mais longo ("Ana Lima" × "Ana Souza Lima"). Nome em branco não diz nada: conta como a mesma.
 */
export function mesmaPessoa(a: unknown, b: unknown): boolean {
  const [curto, longo] = [palavras(a), palavras(b)].sort((x, y) => x.length - y.length);
  return !curto.length || (curto[0] === longo[0] && curto.every((p) => longo.includes(p)));
}

/** Senha de acesso digitada pelo administrador: a política única, sem os espaços das pontas. */
export function senhaObrigatoria(v: unknown): string {
  const senha = typeof v === "string" ? v.trim() : "";
  if (!senha) throw new Recusa("SENHA_OBRIGATORIA", "Defina a senha de acesso do usuário.");
  const motivo = motivoSenhaFraca(senha);
  if (motivo) throw new Recusa("SENHA_FRACA", motivo);
  return senha;
}

const MAX_CHAVES = 60;
const chaves = (o: Record<string, unknown>) =>
  Object.entries(o)
    .filter(([k]) => k !== "__proto__" && k.length <= 80)
    .slice(0, MAX_CHAVES);
const ehObjeto = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);

/**
 * Permissões da tela → só o que concede acesso: `{ módulo: { aba: { função: true } } }` ou `{ módulo: { aba: true } }`
 * (as duas formas que o `tem_permissao` do banco lê). O resto é descartado. Aceita objeto ou texto JSON.
 */
export function limparPermissoes(v: unknown): Record<string, Record<string, unknown>> {
  const saida: Record<string, Record<string, unknown>> = {};
  for (const [modulo, abas] of chaves(lerPermissoes(v))) {
    if (!ehObjeto(abas)) continue;
    const limpas: Record<string, unknown> = {};
    for (const [aba, funcoes] of chaves(abas)) {
      const ligadas = ehObjeto(funcoes) ? chaves(funcoes).filter(([, x]) => x === true) : [];
      if (funcoes === true) limpas[aba] = true;
      else if (ligadas.length) limpas[aba] = Object.fromEntries(ligadas);
    }
    if (Object.keys(limpas).length) saida[modulo] = limpas;
  }
  return saida;
}

// ---------------------------------------------------------------- quem pode o quê

export const soAtivos = (vinculos: Vinculo[]) => vinculos.filter((v) => v.ativo === true);

const vinculosEm = (c: Chamador, empresaId: string) =>
  soAtivos(c.vinculos).filter((v) => v.empresa_id === empresaId);

export const administraEmpresa = (c: Chamador, empresaId: string) =>
  c.superAdmin === true ||
  vinculosEm(c, empresaId).some((v) => PERFIS_ADMINISTRADOR.includes(String(v.perfil)));

const ehDono = (c: Chamador, empresaId: string) =>
  vinculosEm(c, empresaId).some((v) => v.is_owner === true);

/**
 * O chamador pode definir a credencial (senha ou telefone de recuperação) deste e-mail? Mesma regra do
 * redefinir-senha-admin (`motivoSemControle`), em todas as empresas em que a pessoa entra. Quem não entra em nenhuma
 * não tem o que proteger: a conta não abre nada. Conta de super admin, só outro super admin.
 */
export function podeDefinirCredencial(p: {
  chamador: Chamador;
  email: string;
  conta: Conta | null;
  /** vínculos do e-mail em todas as empresas */
  vinculos: Vinculo[];
}): boolean {
  const { chamador, conta } = p;
  if (chamador.superAdmin === true || mesmoEmail(chamador.email, p.email)) return true;
  if (conta?.is_super_admin === true) return false;
  return motivoSemControle(soAtivos(chamador.vinculos), soAtivos(p.vinculos)) === null;
}

const SO_SUPER_ADMIN = "Só um super administrador do SIGO altera este usuário.";

/** Motivo para o chamador NÃO alterar nem remover este cadastro da empresa; null = pode. */
export function motivoProtegido(
  chamador: Chamador,
  vinculo: Vinculo,
  conta: Conta | null
): string | null {
  if (chamador.superAdmin === true) return null;
  if (conta?.is_super_admin === true) return SO_SUPER_ADMIN;
  if (vinculo.is_owner === true && !ehDono(chamador, vinculo.empresa_id)) {
    return "Este é o dono da conta: só ele ou um super administrador altera.";
  }
  const chamadorHolding = vinculosEm(chamador, vinculo.empresa_id).some(
    (v) => v.perfil === PERFIL_HOLDING
  );
  return vinculo.perfil === PERFIL_HOLDING && !chamadorHolding ? SO_SUPER_ADMIN : null;
}

/** Perfil que pode ser gravado. `atual` = perfil de hoje (manter o que já é não é conceder). */
export function conferirPerfil(perfil: unknown, chamador: Chamador, atual: string | null): string {
  const p = String(perfil ?? "");
  if (PERFIS_DA_EMPRESA.includes(p)) return p;
  if (p !== PERFIL_HOLDING) throw new Recusa("PERFIL_INVALIDO", "Escolha o perfil do usuário.");
  if (chamador.superAdmin === true || atual === PERFIL_HOLDING) return p;
  throw new Recusa(
    "PERFIL_RESTRITO",
    "Só um super administrador concede o perfil Admin Holding.",
    403
  );
}

// ---------------------------------------------------------------- cadastro novo

export interface PlanoDoCadastro {
  /** criar = não há conta; redefinir = vale a senha definida agora; manter = conta de super admin, senha intocada */
  conta: "criar" | "redefinir" | "manter";
  /**
   * O cadastro removido que volta a valer porque a pessoa é a mesma: as oportunidades dela apontam para o id dele, e o
   * que ela preencheu em Meu Perfil está ali. null = cadastro novo.
   */
  deAntes: Vinculo | null;
  /** o que o administrador precisa confirmar antes de gravar; null = segue direto */
  pergunta: string | null;
}

/** A mesma frase para todos os casos (pessoa de outra empresa, super admin): não conta de quem é o e-mail. */
export const USADO_FORA_DAQUI =
  "Este e-mail já é usado no SIGO fora desta empresa. Cadastre a pessoa com outro e-mail ou peça ao suporte do SIGO para liberar este.";

/**
 * O token de quem saiu vale até 1 hora (sessoes-auth.ts), e a guarda do banco (0182) volta a aceitá-lo assim que o
 * e-mail tem cadastro ativo na mesma empresa: uma aba esquecida aberta viraria a pessoa nova, com direito a trocar o
 * telefone que recupera a senha. O e-mail só muda de pessoa depois disso (com 1 minuto de folga).
 */
const ESPERA_DO_TOKEN_MS = 61 * 60_000;

export const maisRecentePrimeiro = (vinculos: Vinculo[]) =>
  [...vinculos].sort((a, b) =>
    String(b.updated_at ?? "").localeCompare(String(a.updated_at ?? ""))
  );

/** Cadastros deste e-mail que já foram removidos da empresa, do mais recente para o mais antigo. */
export const removidosDaqui = (vinculos: Vinculo[], empresaId: string) =>
  maisRecentePrimeiro(vinculos.filter((v) => v.ativo !== true && v.empresa_id === empresaId));

/**
 * É a pessoa de antes que voltou? Ela retoma o cadastro (CPF, endereço) e o que assina, sem pergunta nem espera: só o
 * primeiro nome igual ("Maria" × "Maria Souza") não prova que é ela.
 */
function mesmaPessoaDeVolta(antes: unknown, agora: unknown): boolean {
  const [a, b] = [palavras(antes), palavras(agora)];
  return (a.length > 1 && b.length > 1 && mesmaPessoa(antes, agora)) || a.join(" ") === b.join(" ");
}

function recusaJaCadastrado(nomeAtual: string, temConta: boolean): Recusa {
  const cadastro = `Este e-mail já está no cadastro de ${nomeAtual || "outro usuário"} nesta empresa`;
  const comoAlterar = temConta
    ? ". Para alterar, abra o usuário na lista."
    : ", ainda sem senha. Para definir a senha, abra o usuário na lista.";
  return new Recusa(
    "JA_CADASTRADO",
    `${cadastro}${comoAlterar} Se for outra pessoa, use o e-mail dela: cada uma precisa do próprio.`,
    409
  );
}

/**
 * Situação do e-mail na hora de cadastrar.
 *
 * A conta ganha SEMPRE a senha definida agora, venha de onde vier: aproveitar a antiga abriria esta empresa a quem a
 * conhece (quem saiu, ou quem criou a conta em outra empresa). Só a de super admin fica como está: ela já entra em
 * todas as empresas, e o cadastro não abre nada de novo a quem sabe a senha.
 */
export function planejarCadastro(p: {
  chamador: Chamador;
  empresaId: string;
  email: string;
  nome: string;
  conta: Conta | null;
  /** vínculos do e-mail em todas as empresas, ativos ou não */
  vinculos: Vinculo[];
  agora?: number;
}): PlanoDoCadastro {
  const { chamador, conta, nome } = p;
  const ativos = soAtivos(p.vinculos);
  const aqui = ativos.find((v) => v.empresa_id === p.empresaId);
  if (aqui) throw recusaJaCadastrado(limparTexto(aqui.nome_completo, 120), !!conta);
  if (!podeDefinirCredencial(p)) throw new Recusa("OUTRA_EMPRESA", USADO_FORA_DAQUI, 403);

  // de quem era o e-mail em OUTRA empresa não é da conta desta
  const removidos = removidosDaqui(p.vinculos, p.empresaId);
  const [ultimo] = removidos;
  /** o nome do cadastro a própria pessoa troca em Meu Perfil; o da conta, não: para o último dono, valem os dois */
  const nomesDe = (v: Vinculo) =>
    [v.nome_completo, v === ultimo ? conta?.nome_completo : null]
      .map((n) => limparTexto(n, 120))
      .filter((n) => palavras(n).length > 0);
  // o primeiro nome prova; o da conta só não pode desmentir: quem completa o do cadastro ("Maria" → "Maria Souza Lima")
  // continua com o da conta como era
  const eraDe = (v: Vinculo, alguem: string) => {
    const [prova, daConta] = nomesDe(v);
    return !!prova && mesmaPessoaDeVolta(prova, alguem) && mesmaPessoa(daConta, alguem);
  };
  const deAntes = removidos.find((v) => eraDe(v, nome)) ?? null;

  const quemUsa =
    limparTexto(maisRecentePrimeiro(ativos)[0]?.nome_completo, 120) ||
    limparTexto(conta?.nome_completo, 120) ||
    "outra pessoa";
  const seForOutra = "Se for outra pessoa, cancele e use o e-mail dela.";
  if (conta?.is_super_admin === true && conta.ativo === true) {
    const pergunta = mesmaPessoa(quemUsa, nome)
      ? null
      : `Este e-mail já é usado no SIGO por ${quemUsa}. Se for a mesma pessoa, continue: ela entra com a senha que já usa. ${seForOutra}`;
    return { conta: "manter", deAntes, pergunta };
  }

  const avisos: string[] = [];
  if (conta && conta.ativo !== true) {
    if (conta.is_super_admin === true) {
      throw new Recusa(
        "CONTA_DESATIVADA",
        "Este e-mail é de um super administrador desativado, e o cadastro não o reativa: ele voltaria a entrar em todas as empresas. Use outro e-mail.",
        409
      );
    }
    if (!chamador.superAdmin) {
      throw new Recusa(
        "CONTA_DESATIVADA",
        "Este e-mail tem uma conta desativada. Peça ao suporte do SIGO para reativar.",
        409
      );
    }
    avisos.push(
      "Este e-mail tem uma conta desativada. Se continuar, ela volta a funcionar com a senha que você definiu agora."
    );
  }
  if (ativos.length) {
    avisos.push(
      `Este e-mail já é usado no SIGO por ${quemUsa}, em outra empresa. Se for a mesma pessoa, continue: a senha que você definiu agora passa a valer em todas as empresas dela, a antiga deixa de valer, e o SIGO pede uma senha nova no próximo acesso. ${seForOutra}`
    );
  }
  // sem conta, ninguém nunca entrou com este e-mail: não há login para passar de uma pessoa para a outra
  if (conta && ultimo && ultimo !== deAntes) {
    const nomes = nomesDe(ultimo);
    const deQuem = nomes.find((n) => !mesmaPessoaDeVolta(n, nome)) ?? "outra pessoa";
    // um nome em comum já basta para a dica: "Joao Slva" cadastrado de novo como "João Silva"
    const parecido = (n: string) => palavras(n).some((p) => palavras(nome).includes(p));
    const comoEstava = nomes.find((n) => parecido(n) && eraDe(ultimo, n));
    const seForEla = comoEstava
      ? ` Se for a mesma pessoa, escreva o nome como estava antes (${comoEstava}) e acerte depois, na lista.`
      : "";
    // o cadastro já era dela: só o login ficou no nome de quem usava o e-mail antes
    const soOLogin = mesmaPessoaDeVolta(ultimo.nome_completo, nome);
    const noNomeDe = `O login deste e-mail ainda está no nome de ${deQuem}`;
    const livre = Math.ceil((Date.parse(ultimo.updated_at ?? "") + ESPERA_DO_TOKEN_MS) / 60_000);
    if (conta.auth_user_id && livre * 60_000 > (p.agora ?? Date.now())) {
      const hora = new Date(livre * 60_000).toLocaleTimeString("pt-BR", {
        timeZone: "America/Sao_Paulo",
        hour: "2-digit",
        minute: "2-digit",
      });
      const aberto = soOLogin
        ? `${noNomeDe}, e o acesso foi retirado há menos de uma hora: um aparelho em que ele entrou ainda pode estar aberto.`
        : `O acesso de ${deQuem} foi retirado há menos de uma hora, e um aparelho em que essa pessoa entrou ainda pode estar aberto.`;
      throw new Recusa(
        "AGUARDE",
        `${aberto} Por segurança, este e-mail só passa para ${nome} depois das ${hora}. Se tiver pressa, use outro e-mail.${seForEla}`,
        409
      );
    }
    const deAlguem = soOLogin
      ? `${noNomeDe}.`
      : `Este e-mail era de ${deQuem}, que não tem mais acesso.`;
    avisos.push(
      `${deAlguem} Se continuar, o login passa para ${nome}: a senha antiga deixa de valer, vale a que você definiu agora, e ${nome} fica com o que está neste e-mail: as conversas, os avisos e as obras e contas em que ele é o responsável. Para não misturar, use um e-mail só de ${nome}.${seForEla}`
    );
  }
  return { conta: conta ? "redefinir" : "criar", deAntes, pergunta: avisos.join(" ") || null };
}

/**
 * Trocar o nome para o de outra pessoa entregaria a ela o login de quem já o usa. `daConta` = nome que aparece depois do
 * login, quando a alteração também o troca: cadastros antigos passaram para outra pessoa e a conta ficou com o nome da
 * primeira. null = não há o que perguntar.
 */
export function perguntaDaTrocaDeNome(p: {
  antes: unknown;
  daConta: unknown;
  depois: string;
}): string | null {
  const { depois } = p;
  if (!mesmaPessoa(p.antes, depois)) {
    return `O nome vai mudar de ${limparTexto(p.antes, 120)} para ${depois}, mas o login e a senha continuam os mesmos. Se for outra pessoa, cancele, remova este usuário e cadastre a pessoa nova.`;
  }
  if (mesmaPessoa(p.daConta, depois)) return null;
  const deQuem = limparTexto(p.daConta, 120);
  return `O login deste e-mail ainda está no nome de ${deQuem}. Se continuar, passa para o nome de ${depois}, com a senha de hoje. Se ${deQuem} ainda souber essa senha, redefina a senha depois de salvar.`;
}

/**
 * O recuperar-senha manda o código para o cadastro ativo mexido por último que tenha um telefone válido. Se salvar este
 * aqui o desviar para outro número, devolve quem recebe hoje: ele tem de continuar sendo o último mexido.
 */
export function quemRecebeOCodigo(ativos: Vinculo[], salvo: Vinculo): Vinculo | null {
  const recebe = maisRecentePrimeiro(ativos).find((v) => numeroDoCodigo(v.telefone));
  const desvia =
    recebe &&
    recebe.id !== salvo.id &&
    numeroDoCodigo(salvo.telefone) &&
    !mesmoTelefone(recebe.telefone, salvo.telefone);
  return desvia ? recebe : null;
}

// ---------------------------------------------------------------- lista da tela

/** O cadastro como a tela mostra: situação do acesso e se quem está vendo pode alterar. */
export function linhaDaLista(chamador: Chamador, vinculo: Vinculo, conta: Conta | null) {
  return {
    id: vinculo.id,
    /** volta com o "atualizar": se o cadastro mudou depois que a lista abriu, a alteração é recusada */
    versao: vinculo.updated_at,
    removido: vinculo.ativo !== true,
    usuario_email: vinculo.usuario_email,
    nome_completo: vinculo.nome_completo ?? "",
    telefone: vinculo.telefone ?? "",
    perfil: vinculo.perfil,
    permissoes: lerPermissoes(vinculo.permissoes),
    projeto_id: vinculo.projeto_id,
    projeto_nome: vinculo.projeto_nome,
    /** sem_senha = o cadastro antigo da tela não criava a conta: a pessoa aparece na lista e não consegue entrar */
    acesso: !conta ? "sem_senha" : conta.ativo === true ? "ok" : "desativado",
    /** motivo de quem está vendo não poder alterar; null = pode */
    protegido: motivoProtegido(chamador, vinculo, conta),
  };
}

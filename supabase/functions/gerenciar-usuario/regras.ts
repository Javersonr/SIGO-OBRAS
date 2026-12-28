/**
 * Regras puras do gerenciar-usuario (sem I/O; testadas em regras.test.ts).
 *
 * Duas perguntas diferentes, que não podem virar uma só:
 *   1. quem ADMINISTRA a empresa (cadastra, altera e remove usuários dela): perfil Admin ou Admin Holding no
 *      vínculo ativo, ou super admin. É a definição do banco (`usuario_eh_administrador`: o dono com outro perfil
 *      não conta);
 *   2. quem controla a CREDENCIAL de alguém (`podeDefinirCredencial`): a mesma regra do redefinir-senha-admin.
 *      Vale para a senha e também para o TELEFONE do vínculo, porque o recuperar-senha manda o código para ele:
 *      quem troca o telefone de uma pessoa consegue entrar como ela, em todas as empresas dela.
 *
 * Um e-mail é de UMA pessoa (dono, 28/12): a conta e a senha são do e-mail, não do cadastro na empresa. Cadastrar
 * outra pessoa com um e-mail em uso daria a ela a conta de quem já o usa, então é recusado. O e-mail de quem saiu
 * pode passar para outra pessoa, com senha nova e depois de o administrador confirmar (`planejarCadastro`).
 */
import { lerPermissoes } from "../_shared/conector/acesso.ts";
import { PERFIL_CLIENTE, PERFIS_ADMINISTRADOR } from "../_shared/perfis.ts";
import { motivoSenhaFraca } from "../_shared/politica-senha.ts";
import { controlaCredenciais } from "../redefinir-senha-admin/regras.ts";

const PERFIL_HOLDING = "Admin Holding";
/** Perfis que o administrador da empresa concede. "Admin Holding" alcança o grupo: só o super admin. */
const PERFIS_DA_EMPRESA = ["Admin", "Gestor", "Compras", "Estoque", "Financeiro", PERFIL_CLIENTE];

export interface Conta {
  id: string;
  email: string;
  nome_completo: string | null;
  /** empresa de origem: o administrador dela é quem redefine a senha */
  empresa_id: string | null;
  is_super_admin: boolean | null;
  ativo: boolean | null;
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

const soDigitos = (v: unknown) => String(v ?? "").replace(/\D/g, "");
export const mesmoTelefone = (a: unknown, b: unknown) => soDigitos(a) === soDigitos(b);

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

const vinculosEm = (c: Chamador, empresaId: string) =>
  c.vinculos.filter((v) => v.ativo === true && v.empresa_id === empresaId);

export const administraEmpresa = (c: Chamador, empresaId: string) =>
  c.superAdmin === true ||
  vinculosEm(c, empresaId).some((v) => PERFIS_ADMINISTRADOR.includes(String(v.perfil)));

const ehDono = (c: Chamador, empresaId: string) =>
  vinculosEm(c, empresaId).some((v) => v.is_owner === true);

const controlaSenhasDe = (c: Chamador, empresaId: string) =>
  vinculosEm(c, empresaId).some(controlaCredenciais);

/**
 * O chamador pode definir a credencial (senha ou telefone de recuperação) deste e-mail? Mesma regra do
 * redefinir-senha-admin: super admin; ou administrador/dono da empresa de origem da conta e de TODAS as empresas em que
 * a pessoa tem acesso, e dono onde ela for dona. Conta de super admin, só outro super admin.
 *
 * `conta` nula = ainda não existe conta: os vínculos ativos em outra empresa contam do mesmo jeito. Sem isso, o
 * administrador de uma empresa criaria a senha de quem já tem acesso liberado (e nunca entrou) em outra.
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
  if (conta && !(conta.empresa_id && controlaSenhasDe(chamador, conta.empresa_id))) return false;
  return p.vinculos
    .filter((v) => v.ativo === true)
    .every(
      (v) =>
        controlaSenhasDe(chamador, v.empresa_id) &&
        (v.is_owner !== true || ehDono(chamador, v.empresa_id))
    );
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
  /** criar = não há conta; redefinir = conta que ninguém usa, com senha nova; manter = em uso, senha intocada */
  conta: "criar" | "redefinir" | "manter";
  /** o chamador pode definir senha e telefone deste e-mail */
  controla: boolean;
  /** o que o administrador precisa confirmar antes de gravar; null = segue direto */
  pergunta: string | null;
}

export const SEM_SENHA_EM_OUTRA_EMPRESA =
  "Este e-mail já tem cadastro em outra empresa e ainda não tem senha. Peça ao suporte do SIGO para criar o acesso.";

function recusaJaCadastrado(nomeAtual: string, nomeNovo: string, temConta: boolean): Recusa {
  const quem = nomeAtual || "Este usuário";
  const mensagem = !mesmaPessoa(nomeAtual, nomeNovo)
    ? `Este e-mail já é de ${quem} nesta empresa, e cada pessoa precisa do próprio e-mail. Se ${quem} não usa mais o SIGO, remova esse usuário antes.`
    : temConta
      ? `${quem} já está cadastrado nesta empresa com este e-mail. Abra o usuário na lista para alterar.`
      : `${quem} já está cadastrado nesta empresa, mas ainda sem senha. Abra o usuário na lista e defina a senha.`;
  return new Recusa("JA_CADASTRADO", mensagem, 409);
}

/**
 * Situação do e-mail na hora de cadastrar.
 *
 * Conta que ninguém usa (nenhum vínculo ativo em empresa nenhuma) ganha a senha nova: aproveitar a antiga devolveria
 * o acesso a quem a conhecia. Só quem controla a credencial faz isso; os outros só vinculam.
 */
export function planejarCadastro(p: {
  chamador: Chamador;
  empresaId: string;
  email: string;
  nome: string;
  conta: Conta | null;
  /** vínculos do e-mail em todas as empresas, ativos ou não */
  vinculos: Vinculo[];
}): PlanoDoCadastro {
  const { chamador, conta, nome, vinculos } = p;
  const ativos = vinculos.filter((v) => v.ativo === true);
  const aqui = ativos.find((v) => v.empresa_id === p.empresaId);
  if (aqui) throw recusaJaCadastrado(limparTexto(aqui.nome_completo, 120), nome, !!conta);
  if (conta?.is_super_admin === true && !chamador.superAdmin) {
    throw new Recusa("PROTEGIDO", SO_SUPER_ADMIN, 403);
  }
  if (conta && conta.ativo !== true) {
    throw new Recusa(
      "CONTA_DESATIVADA",
      "Este e-mail tem uma conta desativada. Peça ao suporte do SIGO para reativar.",
      409
    );
  }

  const controla = podeDefinirCredencial(p);
  if (!conta) {
    if (!controla) throw new Recusa("OUTRA_EMPRESA", SEM_SENHA_EM_OUTRA_EMPRESA, 403);
    return { conta: "criar", controla, pergunta: null };
  }

  const semUso = !ativos.length && conta.is_super_admin !== true;
  const acao = semUso && controla ? "redefinir" : "manter";
  // quem usa (ou usou por último) este e-mail
  const [ultimo] = [...(ativos.length ? ativos : vinculos)].sort((a, b) =>
    String(b.updated_at ?? "").localeCompare(String(a.updated_at ?? ""))
  );
  const deQuem = limparTexto(ultimo?.nome_completo || conta.nome_completo, 120);
  const mesma = mesmaPessoa(deQuem, nome);
  // conta que o chamador não controla: quem a criou em outra empresa pode conhecer a senha, mesmo com o nome certo
  if (mesma && acao === "manter" && !controla) {
    return {
      conta: acao,
      controla,
      pergunta:
        "Este e-mail já tem conta no SIGO em outra empresa. Confirme com a pessoa que a conta é dela: se continuar, ela entra aqui com a senha que já usa lá.",
    };
  }
  if (mesma) return { conta: acao, controla, pergunta: null };
  if (acao === "redefinir") {
    return {
      conta: acao,
      controla,
      pergunta: `Este e-mail era de ${deQuem}, que não tem mais acesso. Se continuar, o login passa para ${nome}: a senha antiga deixa de valer e vale a que você definiu agora.`,
    };
  }
  // o nome só aparece para quem administra a empresa onde a pessoa está
  const conhece = !!ultimo && administraEmpresa(chamador, ultimo.empresa_id);
  return {
    conta: acao,
    controla,
    pergunta: `Este e-mail já é usado no SIGO ${conhece ? `por ${deQuem}` : "com outro nome"}. Se for a mesma pessoa, continue: ela entra com a senha que já usa. Se for outra pessoa, cancele e use o e-mail dela.`,
  };
}

/** Trocar o nome para o de outra pessoa entregaria a ela o login de quem já o usa. null = não há o que perguntar. */
export function perguntaDaTrocaDeNome(antes: unknown, depois: string): string | null {
  if (mesmaPessoa(antes, depois)) return null;
  return `O nome vai mudar de ${limparTexto(antes, 120)} para ${depois}, mas o login e a senha continuam os mesmos. Se for outra pessoa, cancele, remova este usuário e cadastre a pessoa nova.`;
}

// ---------------------------------------------------------------- lista da tela

/** O cadastro como a tela mostra: situação do acesso e se quem está vendo pode alterar. */
export function linhaDaLista(chamador: Chamador, vinculo: Vinculo, conta: Conta | null) {
  return {
    id: vinculo.id,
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

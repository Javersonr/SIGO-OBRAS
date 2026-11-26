/**
 * Acesso do funcionário ao Portal (lado do RH): criar/redefinir login e avisar
 * pelo WhatsApp. A senha provisória só existe na resposta de criar/redefinir —
 * o servidor guarda apenas o hash, e o funcionário troca no primeiro acesso.
 */
import { sigo } from "@/api/sigoClient";
import { dispararModelo } from "@/lib/whatsapp";
import { MODELOS, primeiroNomeLimpo } from "@/lib/whatsapp-modelos";
import { urlPublica } from "@/lib/url-publica";

export const urlPortal = () => urlPublica("/PortalFuncionario");

/**
 * Código que o `funcionario-acesso` devolve (HTTP 409) quando o funcionário já tem login. O front
 * decide por ele, nunca pelo texto da mensagem: o texto é para o RH ler e pode mudar.
 */
export const CODIGO_JA_TEM_ACESSO = "JA_TEM_ACESSO";

/**
 * Outros códigos do `funcionario-acesso` (T18). `CONFLITO` (409): a matrícula mudou desde que a tela foi
 * carregada (a tela mostrava um número de tentativas extras que já não vale). `EFEITO_SEM_REGISTRO` (500):
 * a ação ficou gravada, mas o registro na trilha falhou e não deu para desfazer.
 */
export const CODIGO_CONFLITO = "CONFLITO";
export const CODIGO_EFEITO_SEM_REGISTRO = "EFEITO_SEM_REGISTRO";

async function chamar(acao, dados = {}) {
  const { data, error } = await sigo.functions.invoke("funcionarioAcesso", { acao, ...dados });
  if (data?.success === false) {
    const erro = new Error(data.error || "Erro no acesso ao portal");
    // o sigoClient mantém no `data` os campos extras do erro do servidor (ex.: `codigo`)
    if (data.codigo) erro.codigo = data.codigo;
    // e a resposta HTTP no `error.context`: nem todo erro leva `codigo` (o "certificado já está
    // revogado" é só um 409), e a tela precisa do status para saber que o que ela mostra ficou velho
    const status = Number(error?.context?.status);
    if (Number.isInteger(status) && status > 0) erro.status = status;
    throw erro;
  }
  return data;
}

export const acessoPortal = {
  status: (empresaId) => chamar("status", { empresa_id: empresaId }),
  criar: (funcionarioId, usuario) =>
    chamar("criar", { funcionario_id: funcionarioId, usuario: usuario || undefined }),
  redefinir: (funcionarioId) => chamar("redefinir", { funcionario_id: funcionarioId }),
  ativo: (funcionarioId, ativo) => chamar("ativo", { funcionario_id: funcionarioId, ativo }),
  // ações de matrícula (T18): o servidor confere a permissão, grava o evento com o e-mail do RH.
  // `extrasVistas` = as tentativas extras que a tela mostra (`extrasDaMatricula`): o servidor só libera
  // se a matrícula ainda tem esse número, e assim um 2º clique com a tela antiga não soma de novo.
  liberarTentativa: (matriculaId, extrasVistas) =>
    chamar("liberar_tentativa", {
      matricula_id: matriculaId,
      tentativas_extras_vistas: extrasVistas,
    }),
  revogarCertificado: (matriculaId, motivo) =>
    chamar("revogar_certificado", { matricula_id: matriculaId, motivo }),
  // editar a resposta de uma dúvida já respondida (A6, T21): o servidor guarda a versão ANTERIOR na trilha
  // (evento `duvida_resposta_editada`); autor e empresa vêm da sessão. A 1ª resposta segue direto pela tela.
  editarRespostaDuvida: (duvidaId, resposta) =>
    chamar("editar_resposta_duvida", { duvida_id: duvidaId, resposta }),
};

/**
 * Tentativas extras da matrícula como a tela as mostra, lidas do mesmo jeito que o servidor lê
 * (`decidirLiberacao`): inteiro positivo, senão 0. É o número que `liberarTentativa` manda de volta.
 */
export function extrasDaMatricula(matricula) {
  const lidas = Number(matricula?.tentativas_extras);
  return Number.isInteger(lidas) && lidas > 0 ? lidas : 0;
}

/** Quanto tempo (ms) o aviso de "NÃO repita" fica na tela: o toast comum some antes de dar para ler. */
export const DURACAO_AVISO_SEM_REGISTRO_MS = 20000;

/**
 * O que a tela do RH faz quando uma ação de matrícula (liberar, revogar) falha: o texto do servidor, quanto
 * tempo mostrar e se a matrícula precisa ser recarregada, painel E lista da aba (`recarregarMatricula`).
 * Recarrega quando o que a tela mostra ficou velho: conflito (`CONFLITO`: o número de tentativas que a tela
 * tinha já não vale), HTTP 409 (outro RH já revogou: o servidor responde só "já está revogado", sem
 * `codigo`) e 404 (matrícula ou certificado que já não existe). Sem recarregar, todo clique seguinte repetiria o
 * mesmo erro e a lixeira da lista seguiria achando que o certificado é válido (T18, M3). Já "efeito sem
 * registro" (500) NÃO recarrega: a tela antiga é o que impede o servidor de repetir a liberação.
 * @returns {{ texto: string, duracao: number | undefined, recarregarMatricula: boolean }}
 */
export function falhaDaAcaoDoRH(erro) {
  const codigo = erro?.codigo;
  const status = Number(erro?.status);
  return {
    texto: erro?.message || "Não foi possível concluir a ação",
    duracao: codigo === CODIGO_EFEITO_SEM_REGISTRO ? DURACAO_AVISO_SEM_REGISTRO_MS : undefined,
    recarregarMatricula:
      codigo !== CODIGO_EFEITO_SEM_REGISTRO &&
      (codigo === CODIGO_CONFLITO || status === 409 || status === 404),
  };
}

// Os mesmos limites do servidor (funcionario-acesso/regras.ts); o teste confere os dois lados.
export const MOTIVO_REVOGACAO_MIN = 5;
export const MOTIVO_REVOGACAO_MAX = 300;

/**
 * Confere o motivo da revogação antes de chamar o servidor (que repete a conferência). O motivo
 * aparece na consulta pública do certificado: uma linha só, então quebras e espaços repetidos viram um.
 * @returns {{ ok: true, motivo: string } | { ok: false, erro: string }}
 */
export function validarMotivoRevogacao(bruto) {
  const motivo = typeof bruto === "string" ? bruto.replace(/\s+/g, " ").trim() : "";
  if (!motivo) return { ok: false, erro: "Informe o motivo da revogação" };
  if (motivo.length < MOTIVO_REVOGACAO_MIN) {
    return {
      ok: false,
      erro: `O motivo precisa ter pelo menos ${MOTIVO_REVOGACAO_MIN} caracteres`,
    };
  }
  if (motivo.length > MOTIVO_REVOGACAO_MAX) {
    return { ok: false, erro: `O motivo pode ter no máximo ${MOTIVO_REVOGACAO_MAX} caracteres` };
  }
  return { ok: true, motivo };
}

const AVISO_DA_REVOGACAO = {
  enviado: ["success", "Certificado revogado. O funcionário foi avisado no WhatsApp."],
  inativo: [
    "success",
    "Certificado revogado. O funcionário está inativo: nenhum aviso foi enviado.",
  ],
  sem_telefone: [
    "warning",
    "Certificado revogado, mas o funcionário não tem telefone cadastrado: avise-o por outro meio.",
  ],
  telefone_invalido: [
    "warning",
    "Certificado revogado, mas o telefone do funcionário é inválido: corrija o cadastro e avise-o por outro meio.",
  ],
  canal_nao_configurado: [
    "warning",
    "Certificado revogado, mas o WhatsApp automático não está configurado: avise o funcionário por outro meio.",
  ],
  falhou: [
    "warning",
    "Certificado revogado, mas o aviso por WhatsApp falhou: avise o funcionário por outro meio.",
  ],
};

/**
 * O que mostrar ao RH depois de revogar: a revogação vale sempre; o texto diz se o aluno foi avisado
 * (`aviso_whatsapp` da resposta de `revogar_certificado`) ou o que fazer quando o aviso não saiu.
 * @returns {{ tipo: "success"|"warning", texto: string }}
 */
export function avisoDaRevogacao(resposta) {
  const chave = resposta?.aviso_whatsapp;
  const [tipo, texto] = Object.hasOwn(AVISO_DA_REVOGACAO, chave)
    ? AVISO_DA_REVOGACAO[chave]
    : ["success", "Certificado revogado"];
  return { tipo, texto };
}

// o nome vem do cadastro: limpo como o servidor do WhatsApp limpa (mesmo texto nos dois lados)
const primeiroNome = primeiroNomeLimpo;

/** A senha provisória vence em 7 dias (T38, P3; `VALIDADE_PROVISORIA_DIAS` do servidor). */
export const VALIDADE_PROVISORIA_DIAS = 7;

/**
 * T38 (um login em mais de uma empresa): quem já usa o portal em outra empresa entra com a provisória desta e digita
 * a senha que já usa. A linha vai em toda mensagem que leva uma senha provisória.
 */
export const LINHA_JA_USO_O_PORTAL =
  'Se você já usa o portal em outra empresa, entre com o CPF e esta senha provisória, toque em "Já uso o portal ' +
  'em outra empresa" e digite a senha que você já usa.';

const linhaDaProvisoria = (senha) =>
  `Senha provisória: ${senha} (vale por ${VALIDADE_PROVISORIA_DIAS} dias)`;

export function textoCredenciais({ nome, usuario, senha }) {
  return (
    `🔐 Olá, ${primeiroNome(nome)}! Este é o seu acesso ao Portal do Funcionário:\n${urlPortal()}\n\n` +
    `Usuário: ${usuario}\n${linhaDaProvisoria(senha)}\n\n` +
    "No primeiro acesso você vai criar a sua senha pessoal. Não compartilhe sua senha com ninguém.\n\n" +
    LINHA_JA_USO_O_PORTAL
  );
}

/**
 * O aviso de cada modelo que passa por `avisarNoPortal` (o texto é fixo: o servidor do WhatsApp tem a mesma
 * lista, em supabase/functions/enviar-whatsapp/modelos.ts, e não aceita aviso vindo da tela).
 */
export const AVISO_DO_PORTAL = Object.freeze({
  [MODELOS.TREINAMENTO_AVISO]: "🎓 Você tem treinamentos no Portal do Funcionário.",
  [MODELOS.ENTREGA_CIENCIA]:
    "📋 Você recebeu itens da empresa. Entre no Portal do Funcionário e DÊ CIÊNCIA da entrega.",
});

/** A mensagem do `avisarNoPortal`: o aviso, o link e, se o acesso acabou de ser criado, usuário e senha. */
export function textoAvisoNoPortal(aviso, credenciais) {
  return [
    aviso,
    `Acesse: ${urlPortal()}`,
    credenciais
      ? `Usuário: ${credenciais.usuario}\n${linhaDaProvisoria(credenciais.senha_provisoria)}\n` +
        "(no primeiro acesso você cria a sua senha pessoal)\n\n" +
        LINHA_JA_USO_O_PORTAL
      : "Entre com o seu usuário (CPF) e a sua senha. Se não conseguir entrar, fale com o RH.",
  ].join("\n\n");
}

/**
 * Manda um aviso com o link do portal. Se o funcionário ainda não tem acesso,
 * cria agora e junta usuário e senha provisória na mesma mensagem.
 * `modelo` = `MODELOS.TREINAMENTO_AVISO` ou `MODELOS.ENTREGA_CIENCIA` (o texto do aviso é o de `AVISO_DO_PORTAL`).
 *
 * Limitação (T38): com o acesso já existente (409 `JA_TEM_ACESSO`) esta função NÃO sabe o estado dele. A provisória
 * dura 7 dias, então o acesso pode já "precisar de nova senha provisória" (`precisa_provisoria` do `status`), e a
 * mensagem "Entre com o seu usuário (CPF) e a sua senha" não vale para quem nunca criou a senha. Por isso a frase
 * termina mandando falar com o RH. O lembrete em lote (`prepararLoteDeAtrasados`) tem o estado em mãos e pula
 * esses casos; consultar o `status` da empresa inteira a cada aviso individual seria caro demais.
 * @returns {{ via: "evolution"|"wa.me"|null, texto: string, credenciais: object|null }}
 */
export async function avisarNoPortal(funcionario, modelo) {
  const aviso = AVISO_DO_PORTAL[modelo];
  if (!aviso) throw new Error(`Aviso do portal desconhecido: ${modelo}`);
  let credenciais = null;
  try {
    credenciais = await acessoPortal.criar(funcionario.id);
  } catch (e) {
    if (e?.codigo !== CODIGO_JA_TEM_ACESSO) throw e;
  }
  const texto = textoAvisoNoPortal(aviso, credenciais);
  // o servidor lê o usuário do banco; da senha provisória só o banco guarda o hash, então ela vai no pedido
  const via = funcionario.telefone
    ? await dispararModelo({
        tipo: modelo,
        funcionarioId: funcionario.id,
        dados: credenciais ? { senha: credenciais.senha_provisoria } : {},
        telefone: funcionario.telefone,
        texto,
      })
    : null;
  return { via, texto, credenciais };
}

/** O que fazer quando o acesso pede nova senha provisória (T38). */
export const DICA_PRECISA_PROVISORIA =
  "A senha do portal mudou ou o CPF do cadastro mudou. Gere uma senha provisória em Redefinir senha e " +
  "entregue ao funcionário.";

/**
 * Rótulo e cor do status do acesso (lista de funcionários e ficha). T38: "Precisa de nova senha provisória" quando o
 * servidor diz `precisa_provisoria` (a senha foi criada com a provisória de outra empresa, a provisória desta venceu
 * sem uso, ou o CPF do cadastro mudou), com a `dica`. O servidor só manda `bloqueado` em acesso liberado, e nada
 * aqui diz se a provisória pode ou não criar senha nova (isso revelaria se a pessoa já tem senha).
 */
export function statusAcesso(acesso) {
  if (!acesso) return { rotulo: "Sem acesso", classe: "text-slate-500 border-slate-200" };
  if (!acesso.ativo)
    return { rotulo: "Desativado", classe: "bg-slate-100 text-slate-600 border-slate-300" };
  if (acesso.precisa_provisoria)
    return {
      rotulo: "Precisa de nova senha provisória",
      classe: "bg-orange-100 text-orange-700 border-orange-200",
      dica: DICA_PRECISA_PROVISORIA,
    };
  if (acesso.bloqueado)
    return { rotulo: "Bloqueado", classe: "bg-red-100 text-red-700 border-red-200" };
  if (acesso.primeiro_acesso_pendente)
    return {
      rotulo: "Aguardando 1º acesso",
      classe: "bg-amber-100 text-amber-700 border-amber-200",
    };
  return { rotulo: "Ativo", classe: "bg-emerald-100 text-emerald-700 border-emerald-200" };
}

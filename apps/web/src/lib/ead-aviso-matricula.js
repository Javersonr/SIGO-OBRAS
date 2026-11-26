/**
 * Avisos ao funcionário sobre a matrícula (T22) — regras puras, sem DOM e sem rede.
 *
 * Duas coisas:
 *  1. O que a tela do RH faz depois de avisar UM funcionário pelo botão do WhatsApp (`decidirAvisoAoRH`):
 *     a mensagem com a senha provisória NÃO é mais copiada para a área de transferência sozinha. Quando
 *     há senha nova, ou quando nada foi enviado (sem telefone, telefone inválido), abre uma janela que
 *     mostra a senha UMA vez e deixa o RH copiar a mensagem se quiser.
 *  2. O aviso em lote aos atrasados (`prepararLoteDeAtrasados`): uma mensagem por funcionário, só pelo
 *     canal automático e sem senha (quem não tem acesso ao portal fica de fora e é listado). O envio em
 *     lote respeita o teto do canal (`LIMITE_DO_LOTE`) e pára quando o canal recusa (`deveInterromperOLote`).
 *
 * Quem usa: components/seguranca/AvisoAcessoDialog.jsx, AvisoAtrasadosDialog.jsx e TreinamentosEadTab.jsx.
 * Os testes ficam em ead-aviso-matricula.test.js.
 */
import { digitosTelefone, telefoneValido } from "./telefone";
import { MAX_CURSO, MODELOS, limparCampo, primeiroNomeLimpo } from "./whatsapp-modelos";

const COLADOR = new Intl.Collator("pt-BR", { numeric: true, sensitivity: "base" });
const dataBR = (d) => (d ? String(d).slice(0, 10).split("-").reverse().join("/") : "");
// o nome e o curso vêm do cadastro: limpos como o servidor do WhatsApp limpa (mesmo texto nos dois lados)
const primeiroNome = primeiroNomeLimpo;

// ------------------------------------------------------------------------- aviso a um funcionário

/**
 * O que fazer depois de `avisarNoPortal`: `via` é o canal ("evolution" = automático; "wa.me" = o WhatsApp do
 * RH foi aberto; "invalido" = telefone inválido; "recusado" = o servidor recusou a credencial, CREDENCIAIS_INVALIDAS
 * ou SEM_ACESSO; null = sem telefone) e `credenciais` o acesso recém-criado (com `senha_provisoria`).
 * "recusado" não abre a janela: ela mostraria a senha que o servidor disse que não vale, mandando entregá-la; o
 * `dispararModelo` já mostrou o motivo do servidor (gerar a senha provisória de novo).
 * @returns {{
 *   situacao: "enviado"|"aberto"|"telefone_invalido"|"sem_telefone"|"recusado",
 *   temSenha: boolean,
 *   dialogo: boolean,
 *   aviso: { tipo: "success", texto: string } | null,
 * }}
 */
export function decidirAvisoAoRH({ via, credenciais } = {}) {
  const situacao =
    via === "evolution"
      ? "enviado"
      : via === "wa.me"
        ? "aberto"
        : via === "invalido"
          ? "telefone_invalido"
          : via === "recusado"
            ? "recusado"
            : "sem_telefone";
  const temSenha = !!credenciais?.senha_provisoria;
  const naoEntregue = situacao === "telefone_invalido" || situacao === "sem_telefone";
  return {
    situacao,
    temSenha,
    // recusado: nem com senha nova (ela é justamente a que não vale)
    dialogo: situacao !== "recusado" && (temSenha || naoEntregue),
    aviso:
      situacao === "enviado" ? { tipo: "success", texto: "Aviso enviado pelo WhatsApp" } : null,
  };
}

const TEXTO_DA_SITUACAO = {
  enviado: "A mensagem foi enviada pelo WhatsApp.",
  aberto:
    "O WhatsApp foi aberto com a mensagem pronta. Confira se você a enviou; o envio não é automático.",
  sem_telefone:
    "O funcionário não tem telefone cadastrado, então nada foi enviado. Copie a mensagem e entregue a ele por outro meio.",
  telefone_invalido:
    "O telefone cadastrado é inválido, então nada foi enviado. Corrija o cadastro e, por enquanto, copie a mensagem e entregue por outro meio.",
};

/** O parágrafo da janela: o que aconteceu com a mensagem e, havendo senha, que ela aparece só agora. */
export function textoDoDialogoDeAviso({ situacao, temSenha } = {}) {
  const partes = [TEXTO_DA_SITUACAO[situacao] ?? TEXTO_DA_SITUACAO.sem_telefone];
  if (temSenha) {
    partes.push(
      "A senha provisória aparece só desta vez e não fica guardada em lugar nenhum. " +
        "No primeiro acesso o funcionário cria a senha pessoal dele."
    );
  }
  return partes.join(" ");
}

// -------------------------------------------------------------------------------- lote de atrasados

/** Mensagens por clique em "Avisar atrasados": o canal aceita 60 por hora por usuário. */
export const LIMITE_DO_LOTE = 30;
const ITENS_NO_TEXTO = 8;

/**
 * A senha provisória vale 7 dias (T38, P3: `VALIDADE_PROVISORIA_DIAS` do servidor; o teste confere os dois lados).
 * Declarada aqui e não importada de `portal-funcionario-acesso.js` para esta lib continuar pura (aquele arquivo
 * puxa o cliente do SIGO).
 */
const VALIDADE_PROVISORIA_DIAS = 7;

/**
 * A mensagem do lembrete: os cursos atrasados com o prazo de cada um e o link do portal. Não leva senha:
 * só vai a quem já tem acesso. Quem ainda não fez o primeiro acesso (`primeiroAcessoPendente`) não tem "a sua
 * senha": a mensagem manda usar a provisória que o RH passou, que vale 7 dias, e criar a pessoal (A6, T38).
 *
 * Quem tem a provisória vencida ou perdida (`precisa_provisoria` no status) NÃO chega aqui: o lote o deixa de
 * fora (`prepararLoteDeAtrasados`), porque nenhuma das duas frases é verdade para ele. A frase comum termina
 * mandando falar com o RH: ela também sai quando o status veio recortado (quem só matricula não recebe o estado
 * do acesso) e o RH não pôde saber que a senha mudou.
 * @param {{ nome: string, itens: Array<{ cursoNome: string, limite: string }>, urlPortal: string,
 *   primeiroAcessoPendente?: boolean }} p
 */
export function textoDeAtraso({ nome, itens, urlPortal, primeiroAcessoPendente = false }) {
  const lista = itens ?? [];
  const n = lista.length;
  const saudacao = primeiroNome(nome) ? `Olá, ${primeiroNome(nome)}!` : "Olá!";
  const linhas = lista
    .slice(0, ITENS_NO_TEXTO)
    .map((i) => `- ${limparCampo(i.cursoNome, MAX_CURSO)} (prazo: ${dataBR(i.limite)})`);
  if (n > ITENS_NO_TEXTO) linhas.push(`e mais ${n - ITENS_NO_TEXTO}`);
  return [
    `${saudacao} Você tem ${n} ${n === 1 ? "treinamento atrasado" : "treinamentos atrasados"} ` +
      "no Portal do Funcionário:",
    linhas.join("\n"),
    `Conclua o quanto antes: ${urlPortal}`,
    primeiroAcessoPendente
      ? "Entre com o seu usuário (CPF) e a senha provisória que o RH passou (vale por " +
        `${VALIDADE_PROVISORIA_DIAS} dias); no primeiro acesso você cria a sua senha. Se a senha provisória ` +
        "já venceu ou você não a tem mais, fale com o RH."
      : "Entre com o seu usuário (CPF) e a sua senha. Se não conseguir entrar, fale com o RH.",
  ].join("\n\n");
}

const MOTIVO_PULADO = {
  sem_telefone: "Sem telefone cadastrado",
  telefone_invalido: "Telefone inválido: corrija o cadastro",
  sem_acesso:
    "Sem acesso ao portal: use o botão do WhatsApp da linha da matrícula, que cria o acesso e envia a senha",
  acesso_desativado: "Acesso ao portal desativado: reative na Ficha do funcionário",
  precisa_provisoria:
    "Precisa de nova senha provisória (a anterior venceu, a senha mudou ou o CPF do cadastro mudou): " +
    "gere em Redefinir senha na Ficha do funcionário",
  acesso_desconhecido: "Não foi possível conferir o acesso ao portal",
  avisado_hoje: "Já recebeu o aviso hoje",
};

/**
 * Quem só matricula (sem Segurança do Trabalho → Funcionários → Editar) não cria o acesso ao portal (T33, P3 = C1):
 * criar entrega o login e a senha provisória, e com ela se leem os documentos do funcionário no portal.
 */
const SEM_ACESSO_SEM_CRIAR =
  "Sem acesso ao portal: peça a quem tem Segurança do Trabalho → Funcionários → Editar para criar o acesso " +
  "(Ficha do funcionário)";

/**
 * Mesma ideia para o acesso que precisa de nova senha provisória (T38): quem recebe a lista completa do status
 * (qualquer função de Funcionários) vê o estado, mas redefinir exige Funcionários → Editar.
 */
const PRECISA_PROVISORIA_SEM_REDEFINIR =
  "Precisa de nova senha provisória (a anterior venceu, a senha mudou ou o CPF do cadastro mudou): peça a " +
  "quem tem Segurança do Trabalho → Funcionários → Editar para gerar em Redefinir senha (Ficha do funcionário)";

/**
 * Texto de tela do motivo de um funcionário não receber o aviso em lote. `podeCriarAcesso` (padrão true) = quem vê a
 * tela pode criar o acesso ao portal (e redefinir a senha); sem isso, o "sem acesso" e o "precisa de nova senha
 * provisória" mandam procurar quem pode.
 */
export function rotuloDoMotivoPulado(motivo, { podeCriarAcesso = true } = {}) {
  if (motivo === "sem_acesso" && !podeCriarAcesso) return SEM_ACESSO_SEM_CRIAR;
  if (motivo === "precisa_provisoria" && !podeCriarAcesso) return PRECISA_PROVISORIA_SEM_REDEFINIR;
  return MOTIVO_PULADO[motivo] ?? "Não foi possível avisar";
}

/** A dica do botão do WhatsApp da linha da matrícula (T22; T33: quem só matricula não cria o acesso). */
export function dicaDoAvisoDaLinha({ inativo, podeCriarAcesso }) {
  if (inativo) return "Funcionário inativo: não há a quem avisar";
  return podeCriarAcesso
    ? "Avisar pelo WhatsApp (cria o acesso ao portal se ainda não tiver)"
    : "Avisar pelo WhatsApp quem já tem acesso ao portal (criar o acesso exige Segurança do Trabalho → " +
        "Funcionários → Editar)";
}

/**
 * Separa quem recebe o lembrete de quem fica de fora. `linhas` são as linhas da tabela
 * (`montarLinhas`); só entram as `atrasada`. `acessos` = a lista de `funcionarioAcesso.status`
 * (`funcionario_id`, `ativo`, `bloqueado`, `primeiro_acesso_pendente`, `precisa_provisoria`), ou null se não
 * deu para consultar (ninguém é enviado). Quem só matricula recebe a lista recortada (`funcionario_id` e `ativo`).
 * Quem tem acesso bloqueado por erro de senha ainda recebe: o bloqueio passa sozinho. `avisadosHoje` são os
 * ids de quem já recebeu o lembrete hoje (uma rodada anterior): ficam de fora para ninguém receber duas vezes.
 *
 * Curso DESPUBLICADO (`linha.curso.ativo === false`) fica fora (A6): o aluno não consegue fazê-lo, então o
 * lembrete não pode cobrá-lo; `despublicados` conta as matrículas atrasadas ignoradas por isso, e quem só
 * tem atraso nelas não recebe nem aparece em `pulados`. Quem ainda não fez o primeiro acesso recebe o texto
 * da senha provisória, não "a sua senha" (`textoDeAtraso`).
 *
 * T38: acesso com `precisa_provisoria` (a provisória venceu sem uso, a senha mudou em outra empresa ou o CPF do
 * cadastro mudou) fica de fora com o motivo `precisa_provisoria`. Nenhum texto do lembrete serve a ele: não
 * há senha que abra esta empresa, e cada tentativa errada conta no bloqueio da pessoa em todas as empresas.
 * O RH vê o caso entre os que ficaram de fora e gera a nova provisória (Redefinir senha na Ficha).
 * @returns {{
 *   enviar: Array<{ funcionarioId: string, nome: string, telefone: string, numero: string,
 *                   itens: Array<{ cursoNome: string, limite: string, diasDeAtraso: number }>, texto: string,
 *                   primeiroAcessoPendente: boolean }>,
 *   pulados: Array<{ funcionarioId: string, nome: string, motivo: string, itens: object[] }>,
 *   excedente: number,
 *   despublicados: number,
 * }}
 */
export function prepararLoteDeAtrasados({
  linhas,
  acessos,
  urlPortal,
  limite = LIMITE_DO_LOTE,
  avisadosHoje = [],
} = {}) {
  const jaAvisados = new Set(avisadosHoje ?? []);
  const porFuncionario = new Map();
  let despublicados = 0;
  for (const l of linhas ?? []) {
    if (!l?.atrasada) continue;
    if (l.curso?.ativo === false) {
      despublicados += 1;
      continue;
    }
    const grupo = porFuncionario.get(l.funcionarioId) ?? {
      funcionario: l.funcionario,
      nome: l.funcionario?.nome_completo || l.funcionarioNome || "",
      itens: [],
    };
    grupo.itens.push({
      // o servidor do WhatsApp lê o curso pela matrícula (`pedidoDeAtraso`)
      matriculaId: l.id,
      cursoNome: l.cursoNome,
      limite: l.prazo?.limite ?? "",
      diasDeAtraso: l.prazo?.diasDeAtraso ?? 0,
    });
    porFuncionario.set(l.funcionarioId, grupo);
  }
  const acessoDe = Array.isArray(acessos)
    ? new Map(acessos.map((a) => [a.funcionario_id, a]))
    : null;

  const enviar = [];
  const pulados = [];
  const grupos = [...porFuncionario.entries()].sort((a, b) =>
    COLADOR.compare(a[1].nome, b[1].nome)
  );
  for (const [funcionarioId, g] of grupos) {
    const itens = g.itens.sort((a, b) => String(a.limite).localeCompare(String(b.limite)));
    const pular = (motivo) => pulados.push({ funcionarioId, nome: g.nome, motivo, itens });
    const telefone = g.funcionario?.telefone ?? "";
    const acesso = acessoDe?.get(funcionarioId);
    if (jaAvisados.has(funcionarioId)) pular("avisado_hoje");
    else if (!acessoDe) pular("acesso_desconhecido");
    else if (!acesso) pular("sem_acesso");
    else if (acesso.ativo === false) pular("acesso_desativado");
    else if (acesso.precisa_provisoria === true) pular("precisa_provisoria");
    else if (!digitosTelefone(telefone)) pular("sem_telefone");
    else if (!telefoneValido(telefone)) pular("telefone_invalido");
    else {
      const primeiroAcessoPendente = acesso.primeiro_acesso_pendente === true;
      enviar.push({
        funcionarioId,
        nome: g.nome,
        telefone,
        numero: digitosTelefone(telefone),
        itens,
        primeiroAcessoPendente,
        texto: textoDeAtraso({ nome: g.nome, itens, urlPortal, primeiroAcessoPendente }),
      });
    }
  }
  const excedente = Math.max(0, enviar.length - limite);
  return { enviar: enviar.slice(0, limite), pulados, excedente, despublicados };
}

/**
 * O pedido do envio automático de UM lembrete (`sigo.functions.invoke("enviarWhatsApp", ...)`), no contrato por
 * modelo (Lote 3, E3): o funcionário e, de cada curso atrasado, a matrícula e o prazo. O servidor lê o nome, o
 * telefone, os cursos e o estado do acesso do banco e monta o MESMO texto de `textoDeAtraso` (o prazo vai daqui
 * porque depende do prazo padrão escolhido na tela). `alvo` = um item de `prepararLoteDeAtrasados().enviar`.
 */
export function pedidoDeAtraso(alvo) {
  return {
    tipo: MODELOS.TREINAMENTO_ATRASADO,
    funcionario_id: alvo.funcionarioId,
    dados: {
      itens: (alvo.itens ?? []).map((i) => ({ matricula_id: i.matriculaId, limite: i.limite })),
    },
  };
}

/**
 * Quem já recebeu o lembrete hoje, a partir do texto guardado no navegador (JSON `{ dia, ids }`). Texto
 * vazio, quebrado ou de outro dia = ninguém: o registro vale só no dia em que foi feito.
 * @returns {string[]}
 */
export function idsAvisadosHoje(bruto, hoje) {
  try {
    const lido = JSON.parse(bruto);
    if (lido?.dia !== hoje || !Array.isArray(lido.ids)) return [];
    return lido.ids.filter((id) => typeof id === "string");
  } catch {
    return [];
  }
}

/** O texto a guardar depois de um lote: os de hoje que já estavam mais os recém-avisados, sem repetir. */
export function guardarAvisadosHoje(bruto, hoje, novosIds) {
  const ids = [...new Set([...idsAvisadosHoje(bruto, hoje), ...(novosIds ?? [])])];
  return JSON.stringify({ dia: hoje, ids });
}

/**
 * Como o envio automático de UMA mensagem terminou, a partir do que `sigo.functions.invoke("enviarWhatsApp")`
 * devolve (`{ data, error }`; o `error.context.status` é o HTTP).
 * @returns {"enviado"|"canal_nao_configurado"|"limite"|"indisponivel"|"falhou"}
 */
export function classificarEnvio(resposta) {
  const data = resposta?.data;
  if (!data) return "falhou";
  if (data.success !== false) return "enviado";
  if (data.error === "EVOLUTION_NAO_CONFIGURADA") return "canal_nao_configurado";
  const status = Number(resposta?.error?.context?.status);
  if (data.codigo === "LIMITE" || status === 429) return "limite";
  if (status === 503) return "indisponivel";
  return "falhou";
}

/** O lote pára quando o canal não vai aceitar os próximos; falha de uma mensagem só não pára os outros. */
export function deveInterromperOLote(classe) {
  return classe === "limite" || classe === "indisponivel" || classe === "canal_nao_configurado";
}

const MOTIVO_DA_INTERRUPCAO = {
  limite:
    "O canal chegou ao limite de mensagens por hora. Os que faltam podem ser avisados daqui a pouco.",
  indisponivel: "O envio automático ficou indisponível no momento.",
  canal_nao_configurado: "O WhatsApp automático não está configurado.",
};

/**
 * O resultado do lote para a tela: quantos foram, quem falhou, o que não chegou a ser tentado.
 * `resultados` = `[{ funcionarioId, nome, classe }]` na ordem em que foram tentados.
 */
export function resumirLote({ resultados, naoTentados = 0, interrompidoPor = null } = {}) {
  const lista = resultados ?? [];
  const enviados = lista.filter((r) => r.classe === "enviado").length;
  const falhas = lista.filter((r) => r.classe !== "enviado");
  const partes = [`${enviados} de ${lista.length} aviso(s) enviado(s).`];
  if (falhas.length) partes.push(`${falhas.length} falharam: veja a lista abaixo.`);
  if (naoTentados) partes.push(`${naoTentados} não chegaram a ser enviados.`);
  if (interrompidoPor) partes.push(MOTIVO_DA_INTERRUPCAO[interrompidoPor] ?? "");
  return {
    enviados,
    falhas,
    naoTentados,
    interrompidoPor,
    tipo: falhas.length || naoTentados || interrompidoPor ? "warning" : "success",
    texto: partes.filter(Boolean).join(" "),
  };
}

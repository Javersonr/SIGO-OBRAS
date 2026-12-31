// O que o gestor pode fazer com cada problema, o que falta preencher e o que vai acontecer. As regras são as do
// cam_decidir e do cam_registrar_conserto (0196 e 0199), ditas antes de gravar; quem manda continua sendo o banco.
import { dataHoraCurtaBrasilia } from "@/lib/data-brasilia";
import { somarDias } from "@/lib/data-calendario";
import { numeroBr } from "@/lib/numero-br";
import { formatarDataBR } from "@/lib/financeiro-utils";
import { formatNumber } from "@/lib/formatters";
import { contadas } from "./ferramentas";
import { destinoDe, fazNaOficina, podeIr, separarFerramentas } from "./manutencao";
import {
  contarItens,
  doSistema,
  ferramentaRuim,
  maiuscula,
  nomeDoMunck,
  pedeTroca,
  quando,
  quemFez,
  resolveEmGuias,
  respostaDe,
  seloDaVistoria,
  soComDocumento,
} from "./semaforo";

export const QUEM_CONSERTA = { oficina: "Oficina de fora", equipe: "Nossa equipe" };

// ─── O que dá para fazer ────────────────────────────────────────────────────

/**
 * As datas que valem. Programada: até 30 dias, sem passar da que já estava marcada antes de piorar. Adiamento: até 15
 * dias depois da marcada. `de` maior que `ate` = nenhuma data vale mais.
 */
export function datasDe(tipo, p, hoje) {
  const adia = tipo === "adiamento";
  const base = adia ? p.data_limite : hoje;
  const maximo = somarDias(base, adia ? 15 : 30);
  const de = adia && p.data_limite >= hoje ? somarDias(p.data_limite, 1) : hoje;
  const ate = !adia && p.data_limite && p.data_limite < maximo ? p.data_limite : maximo;
  const atalhos = (adia ? [7, 15] : [7, 15, 30])
    .map((dias) => ({ dias, data: somarDias(base, dias) }))
    .filter(({ data }) => data >= de && data <= ate);
  return { de, ate, atalhos };
}

const temData = (tipo, p, hoje) => {
  const { de, ate } = datasDe(tipo, p, hoje);
  return de <= ate;
};

/** Os botões do problema, o principal na frente. Sem `hoje`, não confere se ainda há data que valha. */
export function botoesDe(p, { euDecido, meuEmail, hoje = "" }) {
  if (!euDecido) return [];
  if (pedeTroca(p) && ["decidir", "programada"].includes(p.situacao)) return ["troca"];
  const programada =
    !p.so_corretiva && !soComDocumento(p) && temData("programada", p, hoje) && "programada";
  const adiamento =
    !p.adiado && !p.so_troca && p.data_limite && temData("adiamento", p, hoje) && "adiamento";
  const mesmo = p.iguais?.length > 0 && "mesmo";
  const citado = p.telefone?.quem_email;
  // só a pessoa citada nega; se ela não decide mais, quem decide hoje pode dizer que não houve
  const podeNegar = !citado || citado === meuEmail || p.telefone.quem_ativo === false;
  const negou = podeNegar && "negou_telefone";
  const dito =
    p.telefone?.disse === "nao_defeito" ? ["nao_defeito", "conserto"] : ["conserto", "nao_defeito"];
  if (doSistema(p))
    return [
      { decidir: programada, programada: adiamento, confirmar_telefone: negou }[p.situacao],
    ].filter(Boolean);
  const botoes = {
    decidir: [programada, "corretiva", "conserto", "nao_defeito", mesmo],
    conserto: ["conserto", "corretiva", programada, "nao_defeito", mesmo],
    programada: ["conserto", adiamento, "corretiva", "nao_defeito", mesmo],
    confirmar_telefone: [...dito, negou],
  };
  return (botoes[p.situacao] ?? []).filter(Boolean);
}

/** Por que falta um botão que o gestor vai procurar. */
export function porQueNao(p, hoje) {
  if (resolveEmGuias(p))
    return "Este aviso fecha sozinho quando o documento ou a data nova entra em Guias.";
  if (doSistema(p)) return null;
  if (["decidir", "conserto"].includes(p.situacao)) {
    if (p.so_corretiva) return "Programada não vale aqui: este defeito compromete a segurança.";
    if (!temData("programada", p, hoje))
      return `Programada não vale mais: a data marcada, ${formatarDataBR(p.data_limite)}, já passou.`;
  }
  if (p.situacao === "programada") {
    if (p.adiado) return "Já foi adiada uma vez. Agora só vale a corretiva.";
    if (!temData("adiamento", p, hoje)) return "Venceu há mais de 15 dias: não dá mais para adiar.";
  }
  return null;
}

/** Quem decide, para quem só olha; sem gestor, o que fazer. Nulo = quem está na tela decide. */
export function quemDecide({ eu_decido, gestor, substituto }) {
  if (!gestor) return "Falta cadastrar o gestor, que é quem decide. Complete o Cadastro.";
  if (eu_decido) return null;
  return `Quem decide é ${[gestor, substituto].filter(Boolean).join(" ou ")}. Você pode ver tudo.`;
}

// ─── O que falta preencher ──────────────────────────────────────────────────

/** O motivo que a decisão pede: serve para a pergunta e para dizer o que falta. */
function motivoPedido(tipo, p) {
  if (tipo === "adiamento") return "por que precisa adiar";
  if (tipo === "nao_defeito") return "por que não é defeito";
  if (tipo === "programada" && (p.exige_motivo || p.situacao === "conserto"))
    return "por que dá para usar até o conserto";
  return null;
}
export function perguntaDoMotivo(tipo, p) {
  const motivo = motivoPedido(tipo, p);
  return motivo && `${maiuscula(motivo)}?`;
}

/** A frase do que falta para gravar a decisão, ou null. `dados` é o que vai para o cam_decidir. */
export function conferirDecisao(tipo, dados, p, hoje) {
  if (tipo === "corretiva" && !QUEM_CONSERTA[dados.quem_conserta])
    return "Escolha quem vai consertar.";
  if (tipo === "mesmo" && !dados.mesmo_que) return "Escolha qual é o outro aviso.";
  if (tipo === "troca" && !(dados.data_limite > hoje))
    return "Escolha o dia da troca, de amanhã em diante.";
  if (tipo === "troca" && dados.data_limite > somarDias(hoje, 3650))
    return "Confira o ano da troca.";
  if (tipo === "programada" || tipo === "adiamento") {
    const { de, ate } = datasDe(tipo, p, hoje);
    const data = dados.data_limite;
    if (!data || data < de || data > ate)
      return `Escolha uma data de ${formatarDataBR(de)} até ${formatarDataBR(ate)}.`;
  }
  const motivo = motivoPedido(tipo, p);
  return motivo && !dados.motivo?.trim() ? `Escreva ${motivo}.` : null;
}

export const pedeCapacitado = (p) => ["munck", "escada"].includes(p.area);

/** A frase do que falta para registrar o conserto, ou null. */
export function conferirConserto(dados, p, hoje) {
  if (!dados.feito?.trim()) return "Escreva o que foi feito.";
  if (!dados.quem_fez?.trim()) return "Escreva quem fez.";
  if (!dados.dia || dados.dia < p.dia || dados.dia > hoje)
    return `Confira o dia do conserto: de ${formatarDataBR(p.dia)} até hoje.`;
  if (dados.pode_voltar == null) return "Diga se pode voltar a usar.";
  if (pedeCapacitado(p) && dados.pode_voltar && !dados.capacitado)
    return "Confirme: feito por pessoa capacitada e autorizada, com peça original ou equivalente.";
  return null;
}

/**
 * O que foi escrito no acerto do abastecimento, em número. Na KM, o ponto é o dos milhares. Nos litros, só em "1.084":
 * "108.4" e "108.456" são da bomba, com ponto no lugar da vírgula.
 */
export const lerAcerto = ({ km, litros, encheu }) => ({
  km: numeroBr(km.replace(/\./g, "")),
  litros: numeroBr(litros.trim().replace(/^([1-9])\.(\d{3})$/, "$1$2")),
  encheu,
});

/** A frase do que falta para acertar o abastecimento, ou null. `dados`: o do lerAcerto. */
export function conferirAcerto({ km, litros }) {
  if (!(km > 0 && km < 1e7)) return "Escreva a KM do painel.";
  if (!(litros > 0 && litros <= 2000)) return "Escreva os litros do comprovante, até 2.000.";
  return null;
}

// ─── O que vai acontecer ────────────────────────────────────────────────────

export const resumoDoAcerto = ({ km, litros, encheu }) =>
  `Fica com ${formatNumber(litros)} litros na KM ${formatNumber(km)}, ${
    encheu ? "com o tanque cheio" : "sem encher o tanque"
  }. A média se refaz sozinha.`;

/** Os outros problemas que também param alguma parte do mesmo caminhão. */
export const outrosParados = (p, problemas) =>
  problemas.filter((o) => o.id !== p.id && o.caminhao_id === p.caminhao_id && o.parado);

// a escada do caminhão vem com o nome dele junto, e a frase já diz de qual é
const nomeDaParte = (p) => (p.area === "escada" ? "escada" : nomeDoMunck(p.area_nome));
const genero = (p) => (p.area.startsWith("escada") ? "a" : "o");
const parteInteira = (p) =>
  p.area === "caminhao"
    ? `O ${p.caminhao}`
    : `${genero(p).toUpperCase()} ${nomeDaParte(p)} do ${p.caminhao}`;
const titulos = (problemas) => problemas.map((o) => o.titulo).join("; ");

/** Como fica a parte quando este problema deixa de segurar: outro defeito pode continuar parando. */
function semEste(p, outros) {
  const nome = parteInteira(p);
  // o cesto vai na ponta do munck: munck parado segura os dois
  const seguram = ["caminhao", p.area, p.area === "cesto" && "munck"];
  const segura = outros.filter((o) => seguram.includes(o.area));
  if (segura.length) {
    const por = segura.length > 1 ? "outros defeitos" : "outro defeito";
    return `${nome} continua parad${genero(p)} por ${por}: ${titulos(segura)}.`;
  }
  if (!p.parado) return `${nome} continua em uso.`;
  const presas = outros.map((o) => `${genero(o)} ${nomeDaParte(o)}`);
  const sem = presas.length ? `, sem usar ${[...new Set(presas)].join(" e ")}` : "";
  return `${nome} pode voltar a ser usad${genero(p)}${p.area === "caminhao" ? sem : ""}.`;
}

/** O que vai acontecer, dito antes de gravar. `outros`: os outrosParados do mesmo caminhão. */
export function resumoDe(tipo, dados, p, outros = []) {
  const nome = parteInteira(p);
  const parado = `parad${genero(p)}`;
  switch (tipo) {
    case "corretiva":
      return `${nome} fica ${parado} até você registrar o conserto.`;
    case "programada":
      return `${semEste(p, outros)} ${doSistema(p) ? "Resolver" : "Consertar"} até ${formatarDataBR(dados.data_limite)}.`;
    case "troca":
      return `Fica em Programadas até ${formatarDataBR(dados.data_limite)}. Dá para mudar a data depois.`;
    case "adiamento":
      return `A data passa de ${formatarDataBR(p.data_limite)} para ${formatarDataBR(dados.data_limite)}. Só dá para adiar esta vez.`;
    case "nao_defeito":
      return `Sai da lista. ${semEste(p, outros)}`;
    case "mesmo":
      return "Este aviso se junta ao outro e sai da lista. Vale o que estiver decidido no outro.";
    case "negou_telefone":
      return `${nome} volta a ficar ${parado}.`;
    case "conserto":
      if (dados.pode_voltar) return `Sai da lista. ${semEste(p, outros)}`;
      return `${nome} ${p.parado ? "continua" : "fica"} ${parado}.`;
    default:
      return "";
  }
}

// ─── O problema em palavras ─────────────────────────────────────────────────

const MARCOU = {
  true: " Marcou: dá para usar até o conserto.",
  false: " Marcou: não dá para usar.",
};
const ONDE = { checklist: ", no checklist", guia: ", no guia do mês" };
export function quemViu(p) {
  if (doSistema(p)) return "Visto pelo Sistema, nos laudos e datas.";
  const quem = quemFez({ por: p.visto_por, celular_de: p.celular_de });
  return `Visto por ${quem}${ONDE[p.origem] ?? ""}.${MARCOU[p.da_para_usar] ?? ""}`;
}

export function porQueParado(p, outros, hoje) {
  if (p.situacao === "fechado") return "";
  const este =
    p.parado && `${parteInteira(p)} está parad${genero(p)} desde ${quando(p.parou_em, hoje)}.`;
  const tambem = p.parado ? "também " : "";
  const quem =
    outros.length > 1 ? `Outros defeitos ${tambem}seguram` : `Outro defeito ${tambem}segura`;
  const mais = outros.length > 0 && `${quem} este caminhão: ${titulos(outros)}.`;
  return [este, mais].filter(Boolean).join(" ");
}

/** O que já foi decidido, e por quem. Vazio = ninguém decidiu ainda. */
export function comoEsta(p, hoje) {
  // o motivo já diz tudo: "Laudo de 20/12/2026, vale até 20/12/2027"
  if (doSistema(p) && p.situacao === "fechado")
    return `${p.motivo}. Fechado ${p.decidido_por === "Sistema" ? "pelo" : "por"} ${p.decidido_por}, ${quando(p.decidido_em, hoje)}.`;
  if (p.situacao === "confirmar_telefone") {
    const { disse, quem, anotado_por, em } = p.telefone;
    const consertou = doSistema(p) ? "já está em dia" : "já consertou";
    const motivo = disse === "nao_defeito" ? "não é defeito" : consertou;
    return `${quem} disse por telefone que ${motivo}. Quem anotou: ${anotado_por}, ${quando(em, hoje)}.`;
  }
  const decisao = {
    conserto: p.quem_conserta
      ? `Corretiva: ${QUEM_CONSERTA[p.quem_conserta]}`
      : "O conserto ainda não resolveu",
    programada: `${p.so_troca ? "Troca marcada para" : "Programada até"} ${formatarDataBR(p.data_limite)}${p.adiado ? ", já adiada" : ""}`,
    fechado: FECHADO[p.fechado_como]?.palavra,
  }[p.situacao];
  if (!decisao) return "";
  const quem = p.decidido_por && `Decidido por ${p.decidido_por}, ${quando(p.decidido_em, hoje)}.`;
  return [`${[decisao, p.motivo].filter(Boolean).join(": ")}.`, quem].filter(Boolean).join(" ");
}

/** O que pesa na decisão, em poucas palavras. */
export function marcasDe(p) {
  const deNovo = p.avisos - 1;
  return [
    p.piorou && "Piorou",
    deNovo > 0 && !doSistema(p) && `Avisaram de novo ${deNovo} ${deNovo === 1 ? "vez" : "vezes"}`,
    p.rodou?.texto,
    p.tel_negada && "Anotaram uma liberação por telefone que não houve",
    p.repetido_de && "Já tinha sido resolvido e apareceu de novo",
    p.noite_ou_chuva && "Ia rodar de noite ou na chuva",
    p.atrasado && "Chegou atrasado: depois dele, o item já foi dado como bom",
  ].filter(Boolean);
}

const HISTORICO = {
  de_novo: () => "Avisaram de novo",
  igual: () => "Continua igual",
  piorou: () => "Piorou",
  km: (h) => `KM ${formatNumber(h.km)}`,
  corretiva: (h) => `Corretiva: ${QUEM_CONSERTA[h.quem_conserta]}`,
  programada: (h) => `Programada até ${formatarDataBR(h.data_limite)}`,
  adiamento: (h) => `Adiada até ${formatarDataBR(h.data_limite)}`,
  troca: (h) => `Troca marcada para ${formatarDataBR(h.data_limite)}`,
  nao_defeito: () => "Não é defeito",
  mesmo: () => "É o mesmo que outro",
  tel_consertado: (_, p) =>
    `Disse por telefone que já ${doSistema(p) ? "está em dia" : "consertou"}`,
  tel_nao_defeito: () => "Disse por telefone que não é defeito",
  negou_telefone: () => "Disse que não houve liberação por telefone",
  conserto: (h) =>
    h.pode_voltar ? "Consertado, pode voltar a usar" : "Conserto, ainda não pode voltar",
};
/** `p`: o problema. O que o Sistema viu, ninguém avisou de novo nem consertou. */
export function linhaDoHistorico(h, p) {
  if (doSistema(p) && h.tipo === "conserto") return { titulo: "Fechado", texto: h.texto };
  if (doSistema(p) && h.tipo === "de_novo") return { titulo: h.texto };
  const titulo = HISTORICO[h.tipo]?.(h, p);
  if (!titulo) return { titulo: h.texto }; // "Rodou 12 km sem liberação" já vem pronto do banco
  if (h.tipo === "conserto")
    return {
      titulo,
      texto: `${h.texto}. Peças: ${h.pecas}. Feito por ${h.quem_fez} em ${formatarDataBR(h.dia)}`,
    };
  return { titulo, texto: h.anotado_por ? `Quem anotou: ${h.anotado_por}` : h.texto };
}

// ─── A lista ────────────────────────────────────────────────────────────────

/**
 * Os grupos da lista: o que está parado na frente, as programadas pela data. `documentos`: o que só fecha em Guias, com o
 * laudo ou a data nova.
 */
export function gruposDe(problemas) {
  const de = (situacao) => problemas.filter((p) => p.situacao === situacao);
  const abertos = de("decidir").sort((a, b) => b.parado - a.parado);
  return {
    decidir: abertos.filter((p) => !soComDocumento(p)),
    documentos: abertos.filter(soComDocumento),
    telefone: de("confirmar_telefone"),
    conserto: de("conserto"),
    programadas: de("programada").sort((a, b) => a.data_limite.localeCompare(b.data_limite)),
  };
}

const FECHADO = {
  conserto: { cor: "verde", palavra: "Consertado" },
  nao_defeito: { cor: "cinza", palavra: "Não é defeito" },
  mesmo: { cor: "cinza", palavra: "Junto com outro" },
};
// documento novo não é conserto; e o que deixou de valer (guias desligados, munck tirado) não está em dia
function fechadoDe(p) {
  if (!doSistema(p)) return FECHADO[p.fechado_como];
  return p.motivo?.startsWith("Não se aplica mais")
    ? { cor: "cinza", palavra: "Não se aplica mais" }
    : { cor: "verde", palavra: "Em dia" };
}
export function seloDe(p, hoje) {
  if (p.situacao === "fechado") return fechadoDe(p);
  if (p.situacao === "confirmar_telefone")
    return { cor: "amarelo", palavra: "Liberado por telefone" };
  if (p.situacao === "programada") {
    const data = formatarDataBR(p.data_limite);
    if (p.vencida) return { cor: "vermelho", palavra: `Venceu em ${data}` };
    if (p.vence_amanha) return { cor: "amarelo", palavra: "Vence amanhã" };
    if (p.data_limite === hoje) return { cor: "amarelo", palavra: "Vence hoje" };
    return { cor: "cinza", palavra: `Até ${data}` };
  }
  if (!p.parado) return { cor: "amarelo", palavra: "Pode esperar" };
  return { cor: "vermelho", palavra: `${maiuscula(nomeDaParte(p))} parad${genero(p)}` };
}

/** O resultado de uma vistoria que ficou separada, com o nome do que veio ruim. */
function daVistoria({ terminado, itens }) {
  const lidos = Array.isArray(itens) ? itens : [];
  const ruins = lidos.filter(ferramentaRuim);
  return [
    seloDaVistoria({ terminado, ...contarItens(lidos) }).palavra,
    ruins.map((i) => i.nome).join(", "),
  ];
}
// `ruins`: o nome dos itens que vieram com defeito, que o banco já traduziu
const SEPARADO = {
  checklist: ["Checklist", (d, ruins) => [respostaDe(d), ruins]],
  problema: ["Defeito", (d, ruins) => [ruins, d.texto]],
  registro: ["Aviso sobre um defeito", (d) => [d.tipo, d.texto]],
  liberacao: ["Liberação por telefone", (d) => [d.quem, d.disse]],
  vistoria: ["Vistoria das ferramentas", daVistoria],
  guia: ["Guia do mês", (d, ruins) => [d.terminado ? "Terminado" : "Não terminou", ruins]],
};
/** O que dá para dizer de um registro que não entrou: ele pode ter vindo torto, e a tela não pode cair por isso. */
export function descreverSeparado({ tipo, dados, itens_ruins = [] }) {
  const [titulo, partes] = SEPARADO[tipo] ?? ["Registro", () => []];
  const ruins = itens_ruins.map((i) => i.nome).join(", ");
  const lido = partes(dados ?? {}, ruins).filter((v) => v && typeof v === "string");
  const texto = lido.join(": ").replace(/_/g, " ");
  return { titulo, texto: texto && maiuscula(texto) };
}

/** Quem fez e quando, pelo que o celular disse; e por que ficou de fora. */
export function porQueSeparado({ motivo, erro, dados, ...s }, hoje) {
  const por = dados?.feito_por?.nome;
  const quem = por ? quemFez({ por, celular_de: s.celular_de }) : s.celular_de;
  const feito = quando(dados?.feito_em ?? dados?.fim ?? dados?.inicio, hoje);
  return [
    [quem, feito].filter(Boolean).join(", "),
    motivo === "nao_entendido"
      ? `O sistema não entendeu: ${erro}`
      : `Feito depois que o celular foi cancelado, ${quando(s.cancelado_em, hoje)}: ${s.cancelado_motivo}`,
  ];
}

// ─── As ferramentas para resolver ───────────────────────────────────────────

/**
 * As do caminhão, contadas: "2 ferramentas que faltam ou estão com defeito, 1 para manutenção, 19 na manutenção". `falta`:
 * se há o que resolver. As que já foram num envio que não voltou não esperam nada do gestor, a não ser que a equipe
 * tenha avisado de novo depois do envio; as que voltaram do laboratório aprovadas, também não.
 */
export function ferramentasParaResolver({ id }, ferramentas, envios = []) {
  const dele = ferramentas.filter((f) => f.caminhao_id === id);
  const { laudo, conserto, falta, fora } = separarFerramentas(dele, envios);
  const aqui = [...laudo, ...conserto, ...falta];
  const manutencao = aqui.filter((f) => f.tipo === "manutencao").length;
  const outras = aqui.length - manutencao;
  const itens = envios.flatMap((envio) => envio.itens);
  const avisos = fora.filter((f) =>
    itens.some((i) => i.pendencia_id === f.id && i.situacao === "fora" && i.depois)
  ).length;
  const partes = [
    [outras, `${outras === 1 ? "que falta ou está" : "que faltam ou estão"} com defeito`],
    [manutencao, "para manutenção"],
    [fora.length, "na manutenção"],
    [avisos, "com aviso depois do envio"],
  ].filter(([quantas]) => quantas > 0);
  return {
    falta: aqui.length + avisos > 0,
    texto: partes.map(([n, como], i) => `${i ? n : contadas(n)} ${como}`).join(", "),
  };
}

/** Como uma ferramenta se resolve. A chave é o `p_como` do cam_ferramenta_resolver. */
export const COMO_RESOLVEU = {
  chegou_outra: "Chegou outra",
  consertou: "Consertou",
  apareceu: "Apareceu",
  nao_precisa: "Não precisa mais",
};
/** As respostas para tocar. A que foi para a manutenção quase sempre volta consertada: é a primeira. */
export function opcoesDaFerramenta({ tipo }) {
  const { consertou, ...outras } = COMO_RESOLVEU;
  return tipo === "manutencao" ? { consertou, ...outras } : COMO_RESOLVEU;
}
/** Resolver aqui não muda a lista de ferramentas do caminhão: a vistoria de amanhã pergunta por ela de novo. */
export const resumoDaFerramenta = (como) =>
  como === "nao_precisa"
    ? "Sai daqui. Para a vistoria não perguntar mais por ela, mude a lista em Cadastro, Ferramentas."
    : "Sai daqui. Se faltar, der defeito ou precisar de manutenção na próxima vistoria, ela volta para cá.";

/** [{ id, nome, itens }], um por caminhão, na ordem do nome. */
export function porCaminhao(ferramentas) {
  const grupos = new Map();
  for (const f of ferramentas) {
    const grupo = grupos.get(f.caminhao_id) ?? { id: f.caminhao_id, nome: f.caminhao, itens: [] };
    grupo.itens.push(f);
    grupos.set(grupo.id, grupo);
  }
  const porNome = (a, b) => a.nome.localeCompare(b.nome, "pt-BR", { numeric: true });
  return [...grupos.values()].sort(porNome);
}

/** Com várias iguais, a que precisa de manutenção é uma, e o RUIM de depois é das outras: "Das outras, faltam 3". */
export const faltaDasOutras = ({ tipo, faltam }) =>
  tipo === "manutencao" && faltam > 0
    ? `Das outras, ${faltam === 1 ? "falta 1" : `faltam ${faltam}`}`
    : null;

/**
 * O que a pessoa disse, com o que falta das outras. Na manutenção, sem nada disso nem áudio: ela só respondeu que a
 * ferramenta não voltou.
 */
export function oQueDisse(f) {
  const { tipo, texto, arquivos } = f;
  const outras = faltaDasOutras(f);
  if (outras) return [texto, `${outras}.`].filter(Boolean).join(". ");
  const falou = texto || arquivos.some(({ ponto }) => ponto.startsWith("audio"));
  return tipo === "manutencao" && !falou ? "A equipe disse que ainda não voltou." : texto;
}

/** O dono, na ferramenta que não é do caminhão: o nome dela se repete de um eletricista para outro. */
export const deQuem = ({ quem }) => quem && `É do eletricista ${quem}`;

/**
 * Há quanto tempo, de quem é, e quem avisou. A última resposta fica em outra linha: pode ser de outra pessoa, que só
 * disse que ela não voltou, ou que avisou de uma coisa já arrumada.
 */
export const linhasDaFerramenta = ({ dias, quem, por, visto_em }, hoje) => [
  ["Desde hoje", "Desde ontem"][dias] ?? `Há ${dias} dias`,
  deQuem({ quem }),
  `Quem avisou: ${por}`,
  `Último aviso da equipe: ${quando(visto_em, hoje)}`,
];

/** `conferida`: ninguém resolveu na tela, a vistoria seguinte encontrou a ferramenta boa. */
export function comoResolveu({ como, texto, por, resolvido_em }, hoje) {
  const feito = COMO_RESOLVEU[como] ?? "Estava boa na vistoria seguinte";
  return `${[feito, texto].filter(Boolean).join(": ")}. ${por}, ${quando(resolvido_em, hoje)}`;
}

// ─── Enviar para manutenção ─────────────────────────────────────────────────

/** Um caminhão por vez, com o que dá para resolver nele. O que já foi num envio que não voltou não vai de novo. */
export function paraEnviar({ ferramentas, problemas }, envios = []) {
  const { laudo, conserto, falta } = separarFerramentas(ferramentas, envios);
  const itens = envios.flatMap((envio) => envio.itens);
  const foram = new Set(itens.filter((i) => i.situacao === "fora").map((i) => i.problema_id));
  const abertos = problemas.filter((p) => !foram.has(p.id));
  const partes = {
    laudo,
    conserto,
    falta,
    defeitos: abertos.filter((p) => !doSistema(p)),
    datas: abertos.filter(doSistema),
  };
  return porCaminhao(Object.values(partes).flat()).map(({ id, nome }) => {
    const dele = ([parte, lista]) => [parte, lista.filter((x) => x.caminhao_id === id)];
    return { id, nome, ...Object.fromEntries(Object.entries(partes).map(dele)) };
  });
}

/** Alguma ferramenta da vistoria ainda dá para mandar. Sem `envios`, o banco não tem a função. */
export function daParaEnviar({ itens }, irregular, envios) {
  if (!envios || !irregular.posso_editar) return false;
  const { laudo, conserto, falta } = separarFerramentas(irregular.ferramentas, envios);
  const podem = [...laudo, ...conserto, ...falta.filter(podeIr)];
  return podem.some((f) => itens.some((i) => i.pendencia_id === f.id));
}

/** O cartão do caminhão: quantas são em cada linha, e para onde dá para mandar (`tipo`; nulo = não se envia). */
export function linhasParaEnviar({ laudo, conserto, falta, defeitos, datas }) {
  const quebradas = conserto.length === 1 ? "quebrada" : "quebradas";
  const aviso = datas.length === 1 ? "1 laudo ou data" : `${datas.length} laudos e datas`;
  return [
    laudo.length > 0 && {
      tipo: "laboratorio",
      texto: `${contadas(laudo.length)} com laudo vencido`,
    },
    conserto.length > 0 && {
      tipo: "conserto",
      texto: `${contadas(conserto.length)} ${quebradas} ou para manutenção`,
    },
    defeitos.length > 0 && {
      tipo: "oficina",
      texto: `${defeitos.length} ${defeitos.length === 1 ? "defeito" : "defeitos"} no caminhão`,
    },
    // com defeito, eles aparecem dentro da folha, em "Fazer também?"; sem botão, a linha diz onde se resolve
    !defeitos.length &&
      datas.length > 0 &&
      (datas.some(fazNaOficina)
        ? { tipo: "oficina", texto: aviso }
        : { tipo: null, texto: `${aviso}. Resolve em Guias.` }),
    falta.length > 0 && { tipo: null, texto: `${contadas(falta.length)} faltando` },
  ].filter(Boolean);
}

/**
 * O que a folha Enviar mostra, parte por parte: { nome, marcada, itens }. As do caminhão do botão vêm marcadas; as que
 * vão para o mesmo lugar nos outros, embaixo e sem marcar. À oficina vai um caminhão só. `so`: a ferramenta em que a
 * pessoa tocou; ela vem na frente das outras do caminhão, e a folha marca só ela.
 */
export function listasDoEnvio(tipo, caminhaoId, irregular, envios, so) {
  const caminhoes = paraEnviar(irregular, envios);
  const este = caminhoes.find((c) => c.id === caminhaoId);
  const temItens = ({ itens }) => itens.length > 0;
  if (tipo === "oficina") {
    const { defeitos } = este;
    const datas = este.datas.filter(fazNaOficina);
    // sem defeito, foi por causa dos laudos e das datas que se tocou no botão
    if (!defeitos.length) return [{ nome: null, marcada: true, itens: datas }];
    return [
      { nome: null, marcada: true, itens: defeitos },
      { nome: "Fazer também?", marcada: false, itens: datas },
    ].filter(temItens);
  }
  const parte = tipo === "laboratorio" ? "laudo" : "conserto";
  // a que a equipe escreveu que não está ali só entra pelo botão dela
  const daqui = (c) => [...c[parte], ...c.falta.filter((f) => f.id === so)];
  // as outras continuam na ordem em que estavam
  const naFrente = (itens) => [...itens].sort((a, b) => (b.id === so) - (a.id === so));
  return [este, ...caminhoes.filter((c) => c !== este)]
    .map((c) => ({ nome: c.nome, marcada: c === este, itens: naFrente(daqui(c)) }))
    .filter(temItens);
}

// ─── Chegou da manutenção ───────────────────────────────────────────────────

/** Como se diz que voltou: a que é uma só; "1 boa"; "2 boas". */
export const COMO_VOLTA = {
  laboratorio: {
    boas: ["Aprovada", "aprovada", "aprovadas"],
    sem_conserto: ["Reprovada", "reprovada", "reprovadas"],
  },
  conserto: {
    boas: ["Voltou boa", "boa", "boas"],
    sem_conserto: ["Sem conserto", "sem conserto", "sem conserto"],
  },
};
/** ["2 aprovadas", "1 reprovada"] */
const contadasNaVolta = (tipo, volta) =>
  Object.entries(COMO_VOLTA[tipo])
    .filter(([como]) => volta[como] > 0)
    .map(([como, palavras]) => `${volta[como]} ${palavras[volta[como] === 1 ? 1 : 2]}`);

/**
 * As linhas que a pessoa marcou, como o cam_manutencao_voltou espera. `voltas`: { id: { boas, sem_conserto, texto } }.
 * `fora`: quantas a tela mostrava; com ele, o toque repetido não soma duas vezes.
 */
export const itensDaVolta = ({ itens }, voltas) =>
  itens
    .filter(({ fora }) => fora > 0)
    .map(({ id, fora }) => {
      const { boas, sem_conserto, texto } = voltas[id] ?? {};
      const ruins = Number(sem_conserto) || 0;
      return {
        id,
        fora,
        boas: Number(boas) || 0,
        sem_conserto: ruins,
        texto: (ruins > 0 && texto?.trim()) || null,
      };
    })
    .filter((i) => i.boas + i.sem_conserto > 0);

/** A pessoa já marcou ou escreveu alguma coisa. Zero escrito também é resposta: quem diz 0 aprovadas não aprovou nenhuma. */
export const marcouAlgo = (voltas) =>
  Object.values(voltas).some(({ boas, sem_conserto }) => Boolean(boas || sem_conserto));

/**
 * Voltou tudo certo. O que a pessoa já marcou fica como ela disse; de várias iguais, se ela só disse quantas não ficaram
 * boas, as outras da mesma linha também voltaram certas.
 */
export function asOutrasCertas(envio, voltas = {}) {
  const certa = ({ id, fora }) => {
    const volta = voltas[id];
    const ruins = Number(volta?.sem_conserto) || 0;
    const respondida = volta?.boas || ruins >= fora;
    return respondida ? volta : { ...volta, boas: fora - ruins };
  };
  return Object.fromEntries(envio.itens.filter((i) => i.fora > 0).map((i) => [i.id, certa(i)]));
}

const linhaDe = ({ itens }, id) => itens.find((i) => i.id === id);

/** O envio mudou de `antes` para `agora`: voltou mais alguma, ou ele acabou. */
export const mudouDesde = (antes, agora) =>
  antes.aberto !== agora.aberto ||
  agora.itens.some(({ id, fora }) => linhaDe(antes, id)?.fora !== fora);

/**
 * A volta mandada já está no banco? A resposta pode se perder no caminho com a volta gravada: quem diz é a lista relida.
 * `antes`: o envio que a pessoa via quando mandou.
 */
export function jaGravou(antes, { itens, encerrar }, agora) {
  if (encerrar) return Boolean(agora.voltou_em);
  return itens.every(({ id, boas, sem_conserto }) => {
    const era = linhaDe(antes, id);
    const ficou = linhaDe(agora, id);
    return (
      ficou?.boas === era.boas + boas && ficou.sem_conserto === era.sem_conserto + sem_conserto
    );
  });
}

/** A frase do que falta para gravar a volta, ou null. `itens`: os do itensDaVolta; na oficina, só o dia. */
export function conferirVolta(envio, { dia, itens }, hoje) {
  if (!dia || dia < envio.saiu_em || dia > hoje)
    return `Confira o dia em que voltou: de ${formatarDataBR(envio.saiu_em)} até hoje.`;
  if (itens?.length === 0) return "Diga quantas voltaram.";
  const demais = itens?.find((i) => i.boas + i.sem_conserto > i.fora);
  if (!demais) return null;
  return `Voltou mais do que foi: ${envio.itens.find(({ id }) => id === demais.id).nome}.`;
}

export function faltaVoltar(pecas) {
  if (!pecas) return "";
  return pecas === 1 ? "Falta voltar 1 peça." : `Faltam voltar ${pecas} peças.`;
}

/**
 * Onde fica o que não ficou pronto. A tela não pode prometer: o que foi escrito à mão não está em lista nenhuma, e com
 * alguma das iguais ainda lá (`incompleta`) a ferramenta só entra na lista quando as outras chegarem. A do cadastro está
 * na lista de vencimentos.
 */
const ondeFica = (linhas, comoFicou, incompleta = () => false) => {
  const nomes = (lista) => lista.map((i) => i.nome).join(", ");
  const daLista = linhas.filter((i) => i.pendencia_id || i.problema_id || i.cadastro_id);
  const aMao = linhas.filter((i) => !daLista.includes(i));
  const depois = daLista.filter(incompleta);
  return [
    depois.length < daLista.length && `O que não ${comoFicou} continua na lista, para resolver.`,
    depois.length > 0 && `Só entra na lista quando as outras iguais chegarem: ${nomes(depois)}.`,
    aMao.length > 0 &&
      `Não entra na lista, porque foi escrito à mão: ${nomes(aMao)}. Fica anotado só neste envio.`,
  ];
};

/** A do cadastro que voltou aprovada continua vencida até alguém escrever o laudo que veio. */
export const FALTA_LAUDO = "Falta escrever o laudo novo.";

/** O que vai acontecer, dito antes de gravar. `itens`: os do itensDaVolta. */
export function resumoDaVolta(envio, itens) {
  const soma = (lista, campo) => lista.reduce((total, i) => total + i[campo], 0);
  const volta = { boas: soma(itens, "boas"), sem_conserto: soma(itens, "sem_conserto") };
  const veio = new Map(itens.map((i) => [i.id, i]));
  const ruins = envio.itens.filter((i) => veio.get(i.id)?.sem_conserto > 0);
  const incompleta = ({ id, fora }) => fora > veio.get(id).boas + veio.get(id).sem_conserto;
  return [
    `${contadasNaVolta(envio.tipo, volta).join(", ")}.`,
    ...ondeFica(ruins, "ficou bom", incompleta),
    envio.itens.some((i) => i.cadastro_id && veio.get(i.id)?.boas > 0) && FALTA_LAUDO,
    faltaVoltar(soma(envio.itens, "fora") - volta.boas - volta.sem_conserto),
  ]
    .filter(Boolean)
    .join(" ");
}

/** O caminhão voltou da oficina: o mesmo, com o que ainda não foi marcado como feito. */
export function resumoDaOficina({ itens }) {
  const abertas = itens.filter((i) => i.fora > 0);
  const onde = abertas.length ? ondeFica(abertas, "foi feito") : ["Está tudo feito."];
  return ["O envio se encerra.", ...onde].filter(Boolean).join(" ");
}

const AVISOU = { falta: "falta", quebrada: "quebrada", manutencao: "precisa de manutenção" };
/**
 * O que a equipe disse da ferramenta depois que ela foi, enquanto a linha está fora: { cor, texto } ou null. `depois`: a
 * que ficou faltou, quebrou ou precisa de manutenção. `boa_em`: marcaram BOM, e ela pode já ter voltado. O banco antigo
 * não manda nenhum dos dois.
 */
export function avisoDaEquipe({ situacao, depois, boa_em }, hoje) {
  if (situacao !== "fora") return null;
  if (depois) {
    const { tipo, faltam, texto, por, em } = depois;
    const oQue = faltam > 0 ? `${faltam === 1 ? "falta" : "faltam"} ${faltam}` : AVISOU[tipo];
    const disse = [oQue, texto].filter(Boolean).join(": ");
    const quem = [por, quando(em, hoje)].filter(Boolean).join(", ");
    return { cor: "vermelho", texto: `A equipe avisou depois do envio: ${disse}. ${quem}` };
  }
  const dia = dataHoraCurtaBrasilia(boa_em).slice(0, 5);
  if (!dia) return null;
  return {
    cor: "amarelo",
    texto: `A equipe marcou BOM em ${dia}. Se já voltou, registre em Chegou.`,
  };
}

const NA_OFICINA = {
  voltou: "Feito",
  resolvida: "Resolvido",
  sem_conserto: "Não marcado como feito",
};
/** Como a linha voltou. Vazio: ainda está toda fora, ou o envio foi cancelado. */
export function comoVoltou(item, tipo) {
  if (tipo === "oficina") return NA_OFICINA[item.situacao] ?? "";
  if (item.situacao === "cancelado") return "";
  const { boas, sem_conserto, fora } = item;
  const uma = item.quantidade === 1 && boas + sem_conserto === 1;
  const partes = uma
    ? [COMO_VOLTA[tipo][boas ? "boas" : "sem_conserto"][0]]
    : contadasNaVolta(tipo, item);
  if (partes.length && fora > 0) partes.push(`falta voltar ${fora}`);
  if (item.situacao === "resolvida") partes.push("já resolvida");
  const como = partes.length ? maiuscula(partes.join(", ")) : "";
  return [como, item.volta_texto].filter(Boolean).join(": ");
}

/**
 * A ferramenta que já foi e não voltou boa, uma linha por envio: "Envio 1, Laboratório Exemplo: Reprovada: Trincada".
 * Ela continua na lista, e quem vai mandar de novo precisa saber. `envios`: os que a tela já tem.
 */
export const voltasRuins = (f, envios = []) =>
  envios.flatMap((envio) =>
    envio.itens
      .filter((i) => i.pendencia_id === f.id && i.sem_conserto > 0)
      .map((i) => `Envio ${envio.numero}, ${envio.fornecedor}: ${comoVoltou(i, envio.tipo)}`)
  );

/**
 * Onde andam as iguais a ela que foram pela lista de vencimentos: ["2 no laboratório, 1 reprovada, envio 4"]. `pelaLista`: o
 * que foramPelaLista devolve. Como elas voltaram só interessa na de laudo vencido.
 */
export const iguaisNoLaboratorio = (f, pelaLista) =>
  pelaLista(f)
    .filter(({ fora }) => fora > 0 || destinoDe(f) === "laudo")
    .map(({ numero, fora, ...volta }) =>
      [
        fora > 0 && `${fora} no laboratório`,
        ...contadasNaVolta("laboratorio", volta),
        `envio ${numero}`,
      ]
        .filter(Boolean)
        .join(", ")
    );

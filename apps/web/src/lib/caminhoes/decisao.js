// O que o gestor pode fazer com cada problema, o que falta preencher e o que vai acontecer. As regras são as do
// cam_decidir e do cam_registrar_conserto (0196 e 0199), ditas antes de gravar; quem manda continua sendo o banco.
import { somarDias } from "@/lib/data-calendario";
import { numeroBr } from "@/lib/fechamento-caixa";
import { formatarDataBR } from "@/lib/financeiro-utils";
import { formatNumber } from "@/lib/formatters";
import {
  contarItens,
  doSistema,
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
  const ruins = lidos.filter((i) => ["falta", "quebrada"].includes(i?.resposta));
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

// ─── As ferramentas que faltam ou estão com defeito ─────────────────────────

/** Como uma ferramenta se resolve. A chave é o `p_como` do cam_ferramenta_resolver. */
export const COMO_RESOLVEU = {
  chegou_outra: "Chegou outra",
  consertou: "Consertou",
  apareceu: "Apareceu",
  nao_precisa: "Não precisa mais",
};
/** Resolver aqui não muda a lista de ferramentas do caminhão: a vistoria de amanhã pergunta por ela de novo. */
export const resumoDaFerramenta = (como) =>
  como === "nao_precisa"
    ? "Sai daqui. Para a vistoria não perguntar mais por ela, mude a lista em Cadastro, Ferramentas."
    : "Sai daqui. Se faltar ou der defeito de novo na próxima vistoria, ela volta.";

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

/** Há quanto tempo, de quem é, e quem avisou por último. */
export const linhasDaFerramenta = ({ dias, quem, por, visto_em }, hoje) => [
  ["Desde hoje", "Desde ontem"][dias] ?? `Há ${dias} dias`,
  quem && `É do eletricista ${quem}`,
  `Quem avisou: ${por}, ${quando(visto_em, hoje)}`,
];

/** `conferida`: ninguém resolveu na tela, a vistoria seguinte encontrou a ferramenta boa. */
export function comoResolveu({ como, texto, por, resolvido_em }, hoje) {
  const feito = COMO_RESOLVEU[como] ?? "Estava boa na vistoria seguinte";
  return `${[feito, texto].filter(Boolean).join(": ")}. ${por}, ${quando(resolvido_em, hoje)}`;
}

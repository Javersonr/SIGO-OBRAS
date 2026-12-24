// As regras da parte Guias: a cor e a palavra de cada laudo e data, o que cada documento pede e o que vai para o banco. As
// conferências são as do cam_documento_lancar e do cam_equipamento_salvar (0199), ditas antes de gravar; quem manda
// continua sendo o banco.
import { dataPorExtenso, diaCalendario, diasAte, lerData } from "@/lib/data-calendario";
import { numeroBr } from "@/lib/fechamento-caixa";
import { formatarDataBR } from "@/lib/financeiro-utils";
import { formatNumber } from "@/lib/formatters";
import { duracao, primeiroDia } from "./cadastro";
import { nomeDoMunck, quando, quemFez } from "./semaforo";

const PARTE = {
  caminhao: "o caminhão",
  munck: "o munck",
  cesto: "o cesto",
  escada: "a escada",
};

/** "dezembro de 2026" */
export const nomeDoMes = (mes) => dataPorExtenso(mes, { month: "long", year: "numeric" });

// ─── Laudos e datas ─────────────────────────────────────────────────────────

const SELO = {
  em_dia: ["verde", "Em dia"],
  vence: ["amarelo", "Perto de vencer"],
  vencido: ["vermelho", "Venceu"],
  falta: ["vermelho", "Falta"],
  reprovado: ["vermelho", "Reprovado"],
  incompleto: ["vermelho", "Faltam testes"],
  fora: ["vermelho", "Não está no documento"],
};
const DA_IDADE = { vence: "Último ano", vencido: "Passou da idade", falta: "Falta o ano" };
const ehIdade = (chave) => chave.startsWith("idade_");
const estaBom = ({ situacao }) => ["em_dia", "vence"].includes(situacao);

/** A cor e a palavra de um controle. Pela KM ou pelas horas, a data ainda pode estar longe: "Perto de vencer". */
export function seloDoControle({ chave, situacao, vence }, hoje) {
  const [cor, palavra] = SELO[situacao];
  if (ehIdade(chave)) return { cor, palavra: DA_IDADE[situacao] ?? palavra };
  const dias = situacao === "vence" ? diasAte(vence, lerData(hoje)) : null;
  if (dias === null || dias > 30) return { cor, palavra };
  return { cor, palavra: ["Vence hoje", "Vence amanhã"][dias] ?? `Vence em ${dias} dias` };
}

export const ehLaudo = (tipo) => tipo.startsWith("laudo_");

/** O que se faz com o laudo depois de lançar: levar à concessionária e deixar a cópia no caminhão. */
export const MARCAS = {
  entrega: { falta: "Falta entregar à concessionária", botao: "Já foi entregue à concessionária" },
  copia: { falta: "Falta a cópia no caminhão", botao: "A cópia já está no caminhão" },
};
/** As marcas que faltam no laudo que está valendo. */
export const marcasQueFaltam = (c) =>
  ehLaudo(c.chave) && estaBom(c) ? Object.keys(MARCAS).filter((marca) => !c[marca]) : [];

const PESO = { vermelho: 0, amarelo: 1, verde: 2 };
/** O que pede atenção na frente, o vermelho primeiro; o que está em dia, à parte. */
export function separarControles(controles, hoje) {
  const peso = (c) => PESO[seloDoControle(c, hoje).cor];
  const atencao = controles.filter((c) => peso(c) < PESO.verde || marcasQueFaltam(c).length > 0);
  return {
    atencao: atencao.sort((a, b) => peso(a) - peso(b)),
    emDia: controles.filter((c) => !atencao.includes(c)),
  };
}

/** O que o controle ruim segura, com os guias ligados. */
export const oQueSegura = (c) =>
  c.para && !estaBom(c)
    ? `Sem isso, ${PARTE[c.area]} não pode ser ${c.area === "escada" ? "usada" : "usado"}.`
    : null;

/** Onde se resolve: lançando um "documento", nos dados do "equipamento" ou, passada a idade, só com a "troca". */
export function comoResolver({ chave, situacao }) {
  if (ehIdade(chave)) return { falta: "equipamento", vencido: "troca" }[situacao];
  return chave === "cabine_documento" ? "equipamento" : "documento";
}

// ─── O guia do mês ──────────────────────────────────────────────────────────

/** `mes`: o dia 1º do mês na tela. No mês que passou, o guia que falta não chega mais. */
export function seloDoGuia({ guia, sem_uso, ficha }, { ligado, ligado_em, hoje }, mes) {
  if (guia?.terminado) return { cor: "verde", palavra: "Feito" };
  if (guia) return { cor: "amarelo", palavra: "Não terminado" };
  // desligado, ou antes do mês em que foi ligado, não há o que cobrar
  if (!ligado || mes < primeiroDia(diaCalendario(ligado_em)))
    return { cor: "cinza", palavra: "Sem registro" };
  const passou = mes < primeiroDia(hoje);
  if (sem_uso && (!passou || ficha.sem_uso_desde <= mes))
    return { cor: "cinza", palavra: "Sem uso" };
  return { cor: passou ? "vermelho" : "amarelo", palavra: "Falta" };
}

/**
 * "Pedro Operador, com o técnico Téo Técnico, hoje às 9:40". `tecnicos`: os da empresa. O celular não pergunta quem é o
 * técnico quando é ele mesmo que responde.
 */
export function quemFezOGuia({ por, celular_de, tecnico, inicio, fim }, tecnicos, hoje) {
  const junto = tecnico
    ? tecnico !== por && `com o técnico ${tecnico}`
    : !tecnicos.some((t) => t.nome === por) && "sem técnico";
  return [quemFez({ por, celular_de }), junto, quando(fim ?? inicio, hoje)]
    .filter(Boolean)
    .join(", ");
}

export const tempoDoGuia = ({ segundos }) => `Respondeu em ${duracao(segundos / 60)}`;

/** "2 Não Conformes, 3 sem resposta" */
export const ruinsDoGuia = ({ nao_conformes: ruins, sem_resposta }) =>
  [
    ruins ? `${ruins} ${ruins === 1 ? "Não Conforme" : "Não Conformes"}` : "Nenhum Não Conforme",
    sem_resposta > 0 && `${sem_resposta} sem resposta`,
  ]
    .filter(Boolean)
    .join(", ");

/** Como está hoje o problema de um item que saiu Não Conforme. */
export function comoEstaOProblema({ situacao, data_limite, conserto }) {
  if (conserto) return { cor: "verde", palavra: `Resolvido em ${formatarDataBR(conserto.dia)}` };
  if (situacao === "fechado") return { cor: "cinza", palavra: "Já resolvido" };
  if (situacao === "programada")
    return { cor: "amarelo", palavra: `Marcado para ${formatarDataBR(data_limite)}` };
  if (situacao === "conserto") return { cor: "amarelo", palavra: "Em conserto" };
  return { cor: "vermelho", palavra: "Falta resolver" };
}

/** "O munck do Caminhão 1 vai parar: falta o laudo" */
export function vaiParar({ caminhao, area_nome, texto }) {
  const daArea = { caminhão: "O", "escada do caminhão": "A escada do" };
  const parte = daArea[area_nome] ?? `O ${nomeDoMunck(area_nome)} do`;
  return `${parte} ${caminhao} vai parar: ${texto[0].toLowerCase()}${texto.slice(1)}`;
}

// ─── Lançar um documento ────────────────────────────────────────────────────

const PALAVRAS = {
  revisao_munck: ["a", "revisão"],
  revisao_veiculo: ["a", "revisão"],
  oleo_filtros: ["a", "troca"],
  licenciamento: ["o", "licenciamento"],
};
/** [artigo, nome] do que se lança: ["o", "laudo"]. */
export const palavrasDe = (tipo) => PALAVRAS[tipo] ?? ["o", "laudo"];

/** "laudo de 10/06/2026". Do licenciamento só se escreve até quando vale. */
export const nomeDoDocumento = ({ tipo, dia, validade }) =>
  `${palavrasDe(tipo)[1]} ${tipo === "licenciamento" ? "até" : "de"} ${formatarDataBR(tipo === "licenciamento" ? validade : dia)}`;

/** O outro jeito de vencer, além do dia. */
export const PROXIMO = {
  revisao_munck: { campo: "proximo_horimetro", unidade: "horas" },
  revisao_veiculo: { campo: "proximo_km", unidade: "km" },
  oleo_filtros: { campo: "proximo_km", unidade: "km" },
};

export const pedeArquivo = (tipo) => ehLaudo(tipo) || tipo === "oleo_filtros";

const ACEITOS = ["application/pdf", "image/jpeg", "image/png"]; // os que o balde "laudos" aceita
/** O que o botão deixa escolher. Com a lista, o iPhone converte a foto para JPEG. */
export const tiposDeArquivo = (tipo) => (ehLaudo(tipo) ? ACEITOS : ACEITOS.slice(1)).join(",");

/** O que está errado com o arquivo escolhido, ou null. */
export function conferirArquivo({ type, size }) {
  if (!ACEITOS.includes(type)) return "O arquivo tem de ser PDF, JPG ou PNG.";
  return size > 25 * 1024 * 1024 ? "O arquivo passou de 25 MB. Escolha um menor." : null;
}

/** O mesmo dia do ano que vem, como o banco conta: 29/02 vira 28/02. */
export function umAnoDepois(dia) {
  if (!dia) return "";
  const [ano, mes, d] = dia.split("-");
  const seguinte = String(Number(ano) + 1).padStart(4, "0");
  return `${seguinte}-${mes}-${mes === "02" && d === "29" ? "28" : d}`;
}

/** O laudo vale um ano, até a pessoa escrever outra data. */
export const validadeDe = (tipo, { dia, validade }) =>
  validade ?? (ehLaudo(tipo) ? umAnoDepois(dia) : "");

/** "45.000", "45000" e "1.250,5" viram número. Ponto que não separa três casas é vírgula: "1250.5". */
export const lerNumero = (texto) =>
  numeroBr(
    String(texto ?? "")
      .trim()
      .replace(/\.(?=\d{3}(\D|$))/g, "")
  );

/** A frase do que falta para lançar, uma por vez e na ordem da tela, ou null. `dados`: o que a pessoa preencheu. */
export function conferirDocumento(tipo, dados, arquivo, hoje) {
  const { dia, responsavel, registro, aprovado } = dados;
  const laudo = ehLaudo(tipo);
  if (pedeArquivo(tipo) && !arquivo)
    return laudo ? "Escolha o arquivo do laudo." : "Ponha a foto da etiqueta da troca.";
  const errado = arquivo && conferirArquivo(arquivo);
  if (errado) return errado;
  const validade = validadeDe(tipo, dados);
  if (tipo === "licenciamento") return validade ? null : "Escreva até quando ele vale.";
  // ano digitado com dois números chega como "0026"
  if (!dia || dia < "1950" || dia > hoje)
    return `Escreva o dia ${laudo ? "do laudo" : "em que foi feito"}, até hoje.`;
  if (laudo) {
    const maximo = umAnoDepois(dia);
    if (validade < dia || validade > maximo)
      return `O laudo vale no máximo um ano: até ${formatarDataBR(maximo)}.`;
    if (!responsavel?.trim()) return "Escreva o nome do engenheiro.";
    if (!registro?.trim()) return "Escreva o registro do engenheiro.";
    return aprovado == null ? "Diga se foi aprovado ou reprovado." : null;
  }
  const { campo, unidade } = PROXIMO[tipo];
  const numero = dados[campo]?.trim();
  const nome = unidade === "km" ? "a KM" : "as horas";
  if (validade && validade <= dia) return "A próxima tem de ser depois do dia em que foi feito.";
  if (numero && !(lerNumero(numero) > 0)) return `Confira ${nome} da próxima.`;
  return validade || numero ? null : `Escreva quando é a próxima: o dia, ${nome} ou os dois.`;
}

/** O que vai para o cam_documento_lancar. `arquivo_ref`: "bucket/caminho". */
export function documentoParaLancar(tipo, dados, arquivo_ref, hoje) {
  const { campo } = PROXIMO[tipo] ?? {};
  return {
    dia: dados.dia ?? hoje,
    validade: validadeDe(tipo, dados) || null,
    ...(arquivo_ref && { arquivo_ref }),
    ...(campo && { [campo]: lerNumero(dados[campo]) }),
    ...(ehLaudo(tipo) && {
      responsavel: dados.responsavel.trim(),
      registro: dados.registro.trim(),
      aprovado: dados.aprovado,
    }),
    ...(tipo === "laudo_munck" && dados.aprovado && { testes: dados.testes ?? [] }),
  };
}

/** O documento do mesmo tipo com data depois da que está sendo lançada: é ele que continua valendo. */
export const maisNovoQue = (dia, tipo, documentos) =>
  documentos.find((d) => d.tipo === tipo && !d.anulado && d.dia > dia);

/**
 * O que vai acontecer, dito antes de gravar. `testes`: quantos o laudo do munck tem de trazer. `atual`: a KM do caminhão
 * ou as horas do munck, quando se sabe.
 */
export function resumoDoDocumento(tipo, dados, { hoje, testes, atual, maisNovo }) {
  if (maisNovo)
    return `Fica guardado, mas continua valendo o de ${formatarDataBR(maisNovo.dia)}, que é mais novo.`;
  const validade = validadeDe(tipo, dados);
  const venceu = Boolean(validade) && validade < hoje;
  if (ehLaudo(tipo)) {
    const faltam = tipo === "laudo_munck" ? testes - (dados.testes?.length ?? 0) : 0;
    const porque =
      (!dados.aprovado && "foi reprovado") ||
      (venceu && "já venceu") ||
      (faltam > 0 && (faltam === 1 ? "falta 1 teste" : `faltam ${faltam} testes`));
    if (porque) return `Este laudo não libera ${PARTE[tipo.replace("laudo_", "")]}: ${porque}.`;
  }
  const { campo, unidade } = PROXIMO[tipo] ?? {};
  const numero = campo && lerNumero(dados[campo]);
  if (venceu) return "Esta data já passou: vai continuar vencido.";
  if (numero && numero < atual)
    return unidade === "km"
      ? "O caminhão já passou desta KM: vai continuar vencido."
      : "O munck já passou destas horas: vai continuar vencido.";
  const ate = [
    validade && formatarDataBR(validade),
    numero && `${formatNumber(numero)} ${unidade}`,
  ].filter(Boolean);
  return `Fica em dia até ${ate.join(" ou ")}${ate.length > 1 ? ", o que vier primeiro" : ""}.`;
}

/** A frase do que falta para marcar a entrega ou a cópia, ou null. */
export function conferirMarca(marca, dados, documento, hoje) {
  if (!dados.dia || dados.dia < documento.dia || dados.dia > hoje)
    return `Confira o dia: de ${formatarDataBR(documento.dia)} até hoje.`;
  return marca === "entrega" && !dados.quem?.trim() ? "Escreva quem recebeu." : null;
}

/** Um documento já lançado: até quando, quem assinou, quem lançou e as marcas. */
export function linhasDoDocumento(d, hoje) {
  const ate = [
    d.validade && formatarDataBR(d.validade),
    d.proximo_km != null && `${formatNumber(d.proximo_km)} km`,
    d.proximo_horimetro != null && `${formatNumber(d.proximo_horimetro)} horas`,
  ].filter(Boolean);
  return [
    `${PROXIMO[d.tipo] ? "A próxima é em" : "Vale até"} ${ate.join(" ou ")}`,
    d.responsavel && `Engenheiro: ${d.responsavel}, registro ${d.registro}`,
    d.observacao,
    `Lançado por ${d.por}, ${quando(d.em, hoje)}`,
    d.entrega &&
      `Entregue à concessionária em ${formatarDataBR(d.entrega.dia)}, a ${d.entrega.quem}`,
    d.copia && `Cópia no caminhão desde ${formatarDataBR(d.copia.dia)}`,
  ].filter(Boolean);
}

// ─── Dados do equipamento ───────────────────────────────────────────────────

const ANOS = {
  ano_fabricacao: "do caminhão",
  munck_ano: "do munck",
  cesto_ano: "do cesto",
  escada_ano: "da escada",
  cabine_ano: "da cabine da turma",
};
const ANO_MINIMO = 1950;
/** [serve?, a frase quando não serve] */
const NUMEROS = {
  horimetro: [(n) => n >= 0, "Confira as horas do relógio do munck."],
  munck_capacidade: [(n) => n > 0 && n <= 200, "Confira a capacidade do munck, em toneladas."],
  cabine_lugares: [
    (n) => Number.isInteger(n) && n > 0 && n <= 50,
    "Confira quantas pessoas cabem na cabine da turma.",
  ],
};

/** O que está gravado, como se escreve no campo: "12,5". O ano não leva ponto. */
export const comoSeEscreve = (campo, valor) =>
  campo in NUMEROS && valor != null ? formatNumber(valor) : String(valor ?? "");

/** Os campos que mudaram, prontos para o cam_equipamento_salvar. Campo apagado vai nulo; o que ficou igual não vai. */
export function equipamentoParaSalvar(dados, ficha) {
  const pronto = (campo, valor) => {
    if (typeof valor !== "string") return valor;
    return campo in ANOS || campo in NUMEROS ? lerNumero(valor) : valor.trim() || null;
  };
  return Object.fromEntries(
    Object.entries(dados)
      .map(([campo, valor]) => [campo, pronto(campo, valor)])
      .filter(([campo, valor]) => valor !== (ficha[campo] ?? null))
  );
}

/** A frase do campo que não dá para gravar, ou null. `dados`: o que a pessoa digitou. */
export function conferirEquipamento(dados, hoje) {
  const atual = Number(hoje.slice(0, 4));
  for (const [campo, valor] of Object.entries(dados)) {
    if (typeof valor !== "string" || !valor.trim()) continue;
    const n = lerNumero(valor);
    if (campo in ANOS && !(Number.isInteger(n) && n >= ANO_MINIMO && n <= atual))
      return `Confira o ano ${ANOS[campo]}: de ${ANO_MINIMO} até ${atual}.`;
    const [serve, frase] = NUMEROS[campo] ?? [];
    if (serve && (n === null || !serve(n))) return frase;
  }
  return null;
}

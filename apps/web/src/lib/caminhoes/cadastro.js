// As regras do Cadastro e do Mês: o que vai para o banco, onde se resolve cada falta e o que pede atenção.
import { lerData, somarDias } from "@/lib/data-calendario";
import { formatarDataBR } from "@/lib/financeiro-utils";
import { formatNumber } from "@/lib/formatters";
import { avisosDoAbastecimento, maiuscula, mediaEscrita, porQueSemMedia } from "./semaforo";

/** O que o caminhão pode ter, na ordem da ficha. */
export const TEM = {
  tem_munck: "munck",
  tem_cesto: "cesto",
  tem_escada: "escada",
  tem_banheiro: "banheiro",
  tem_tacografo: "tacógrafo",
  tem_cabine: "cabine da turma",
};

/**
 * O objeto inteiro da cam_salvar_ficha, que troca tudo. A ficha lida traz `sem_uso_desde`, não `sem_uso`: devolver a
 * lida sem traduzir poria o caminhão em uso.
 */
export function fichaParaSalvar(ficha) {
  const sem_uso = ficha?.sem_uso ?? Boolean(ficha?.sem_uso_desde);
  return {
    apelido: ficha?.apelido ?? "",
    no_checklist: ficha?.no_checklist ?? true,
    ...Object.fromEntries([...Object.keys(TEM), "locado"].map((c) => [c, Boolean(ficha?.[c])])),
    sem_uso,
    sem_uso_motivo: sem_uso ? (ficha.sem_uso_motivo ?? "") : null,
  };
}

export function oQueTem(ficha) {
  const tem = Object.keys(TEM).flatMap((c) => (ficha[c] ? TEM[c] : []));
  const lista = new Intl.ListFormat("pt-BR").format(tem);
  return `${lista ? `Tem ${lista}` : "Sem munck, cesto e escada"}${ficha.locado ? ". Alugado" : ""}`;
}

/** [cor, palavra] do caminhão no Cadastro. */
export function situacaoDoCaminhao(ficha) {
  if (!ficha) return ["amarelo", "Falta a ficha"];
  if (!ficha.no_checklist) return ["cinza", "Fora do checklist"];
  return ficha.sem_uso_desde ? ["cinza", "Sem uso"] : ["verde", "No checklist"];
}

/** Quem inspeciona qualquer caminhão: a função, uma por pessoa, e o que ela confere. */
export const FUNCOES = {
  tecnico: { nome: "Técnico de segurança", confere: "Caminhão, munck e ferramentas" },
  supervisor: { nome: "Supervisor", confere: "Caminhão, munck e ferramentas" },
  engenheiro: { nome: "Engenheiro", confere: "Caminhão, munck e ferramentas" },
  almoxarife: { nome: "Almoxarife", confere: "Ferramentas" },
};

/**
 * [papel, nome, o que ele confere]. Só se pergunta quem opera se há munck ou cesto. `equipe`: quem inspeciona; com
 * alguém, a turma e o encarregado deixam as ferramentas do caminhão. Sem ela (banco sem a 0199), a regra é a antiga.
 */
export function papeisPossiveis(ficha, equipe) {
  const partes = ["munck", "cesto"].filter((nome) => ficha?.[`tem_${nome}`]);
  const munck = partes.join(" e o ");
  const confere = (...nomes) =>
    equipe && `Confere ${new Intl.ListFormat("pt-BR").format(nomes.flat())}`;
  const ferramentas = equipe?.length ? [] : ["ferramentas"];
  return [
    ["dirige", "Dirige", confere("caminhão", partes)],
    ...(munck ? [["opera", `Opera o ${munck}`, confere(partes)]] : []),
    ["turma", "É da turma", equipe?.length ? "Só avisa defeito" : confere(ferramentas)],
    ["encarregado", "Encarregado", confere("caminhão", partes, ferramentas)],
    ["eletricista", "É eletricista", "Confere as ferramentas dele todo dia"],
  ];
}

/** { funcionario_id: papeis }, sem o papel que o caminhão não tem mais. */
export function mapaDePessoas({ ficha, pessoas }) {
  const podem = papeisPossiveis(ficha).map(([papel]) => papel);
  return Object.fromEntries(
    pessoas.map((p) => [p.funcionario_id, p.papeis.filter((papel) => podem.includes(papel))])
  );
}

/** Liga ou desliga o papel de uma pessoa. O encarregado é um só: sai dos outros. */
export const trocarPapel = (mapa, id, papel) =>
  Object.fromEntries(
    Object.entries(mapa).map(([quem, papeis]) => {
      const semEle = papeis.filter((p) => p !== papel);
      if (quem !== id) return [quem, papel === "encarregado" ? semEle : papeis];
      return [quem, semEle.length < papeis.length ? semEle : [...papeis, papel]];
    })
  );

export const semPapel = (mapa) => Object.keys(mapa).filter((id) => !mapa[id].length);

export const pessoasParaSalvar = (mapa) =>
  Object.entries(mapa)
    .filter(([, papeis]) => papeis.length)
    .map(([funcionario_id, papeis]) => ({ funcionario_id, papeis }));

// pode não ter ninguém: sem nome, não aparece no cartão do caminhão
const PODE_FALTAR = { turma: "Turma", eletricista: "Eletricista" };

/** [o que faz, nomes]; nomes nulo = falta escolher. */
export const quemFazOQue = ({ ficha, pessoas }) =>
  papeisPossiveis(ficha).flatMap(([papel, nome]) => {
    const nomes = pessoas.filter((p) => p.papeis.includes(papel)).map((p) => p.nome);
    if (!nomes.length && PODE_FALTAR[papel]) return [];
    return [[PODE_FALTAR[papel] ?? nome, nomes.join(", ") || null]];
  });

const QUEM_USA = {
  sem_dirige: "o motorista",
  sem_opera: "o operador",
  sem_encarregado: "o encarregado",
};
const PRIMEIRO = {
  sem_placa: 1, // sem isto o caminhão, ou a pessoa, não abre no celular
  sem_cpf: 1,
  sem_ferramentas: 2,
  sem_eletricista: 2,
  ferramenta_sem_foto: 2,
};
const emLista = (nomes) =>
  nomes.length > 1 ? `${nomes.slice(0, -1).join(", ")} e ${nomes.at(-1)}` : nomes[0];

/** Os caminhões sem motorista, operador ou encarregado viram uma falta só. */
function quemUsa(faltas, caminhoes) {
  const ids = [...new Set(faltas.map((f) => f.caminhao_id))];
  if (!ids.length) return [];
  const nomes = caminhoes.filter((c) => ids.includes(c.id)).map((c) => c.ficha.apelido);
  const papeis = emLista(
    Object.keys(QUEM_USA)
      .filter((tipo) => faltas.some((f) => f.tipo === tipo))
      .map((tipo) => QUEM_USA[tipo])
  );
  const texto =
    ids.length > 1
      ? `Falta escolher ${papeis}: ${emLista(nomes)}.`
      : `${nomes[0]}: falta escolher ${papeis}.`;
  return [{ tipo: "quem_usa", grave: false, caminhao_id: ids.length > 1 ? null : ids[0], texto }];
}

/**
 * As faltas da _cam_faltas (0196) na ordem de resolver: o que impede ligar, o que não abre no celular, as ferramentas e o
 * resto. Quem usa cada caminhão vai por último e num aviso só, porque as vistorias funcionam sem isso.
 */
export function faltasEmOrdem({ faltas, caminhoes }) {
  const vez = (f) => (f.grave ? 0 : (PRIMEIRO[f.tipo] ?? 3));
  const outras = faltas.filter((f) => !QUEM_USA[f.tipo]).sort((a, b) => vez(a) - vez(b));
  const daEquipe = faltas.filter((f) => QUEM_USA[f.tipo]);
  return [...outras, ...quemUsa(daEquipe, caminhoes)];
}

const SEM_ISTO = "As vistorias funcionam sem isto.";

/** Onde se resolve cada falta da `faltasEmOrdem`, pelo `tipo`: { ir, id }, com ou sem uma dica. */
export function lugarDaFalta({ tipo, caminhao_id: id }, cadastro) {
  switch (tipo) {
    case "sem_caminhao":
      return { ir: "caminhoes" };
    case "sem_gestor":
    case "sem_substituto":
      return { ir: "gestor" };
    case "quem_usa":
      return id
        ? { ir: "pessoas", id, dica: SEM_ISTO }
        : { ir: "caminhoes", dica: `Toque em Quem usa, no caminhão. ${SEM_ISTO}` };
    case "encarregado_sem_telefone":
      return { dica: "Escreva o telefone dele na aba Funcionários." };
    case "sem_placa":
      return { ir: "editar", id }; // a placa é do formulário do caminhão, e não da ficha do checklist
    case "sem_cpf":
      return { dica: "Escreva o CPF na aba Funcionários." };
    case "sem_celular":
      return { ir: "celulares" };
    case "sem_ferramentas":
      return { ir: "ferramentas", id: "todas" };
    case "ferramenta_sem_foto":
      return { ir: "ferramentas", id: "sem_foto" };
    case "sem_eletricista": {
      const usados = cadastro.caminhoes.filter((c) => c.ficha?.no_checklist);
      if (usados.length === 1) return { ir: "pessoas", id: usados[0].id };
      return { ir: "caminhoes", dica: "No caminhão dele, toque em Quem usa e marque a pessoa." };
    }
    default:
      return {};
  }
}

export function duracao(minutos) {
  const m = Math.round(minutos);
  if (minutos < 1) return "menos de 1 min";
  if (m < 60) return `${m} min`;
  if (m < 10 * 60) return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
  return m < 48 * 60 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} dias`;
}

/** `s`: hora do servidor menos a do celular. Até 2 minutos o banco não corrige, e a tela não reclama. */
export const relogioErrado = (s) =>
  Math.abs(s) > 120
    ? `Relógio ${s > 0 ? "atrasado" : "adiantado"} ${duracao(Math.abs(s) / 60)}`
    : null;

/** `teste`: o que a cam_testar_aviso devolve. `espera`: já foi um há menos de 5 minutos. */
export function recadoDoTeste({ enviados: n, espera }) {
  if (espera) return "Já foi mandado um teste há pouco. Espere 5 minutos.";
  if (!n) return "Não foi para ninguém. Confira o WhatsApp do gestor, com o DDD.";
  return n === 1
    ? "Mandado para 1 pessoa. Confira o WhatsApp dela."
    : `Mandado para ${n} pessoas. Confira o WhatsApp delas.`;
}

/**
 * O que o dia é e o que o botão manda. `mandar` nulo apaga a marca: o dia volta ao normal, que é de segunda a sexta,
 * menos feriado nacional.
 */
export function situacaoDoDia(dia, dias, feriados) {
  const normal = ![0, 6].includes(lerData(dia).getDay()) && !feriados.includes(dia);
  const trabalha = dias.find((d) => d.dia === dia)?.trabalha ?? normal;
  const mandar = !trabalha === normal ? null : !trabalha;
  return {
    trabalha,
    mandar,
    botao: `${mandar === null ? "Voltar a" : "Marcar como"} dia ${trabalha ? "sem" : "de"} trabalho`,
  };
}

export const primeiroDia = (dia) => `${dia.slice(0, 7)}-01`;
/** `mes` é o dia 1º; `sentido` -1 ou 1. */
export const outroMes = (mes, sentido) => primeiroDia(somarDias(mes, sentido < 0 ? -1 : 32));

/** De que dias são os números. `vazio`: naquele mês o checklist ainda não estava ligado, e não há o que mostrar. */
export function periodoDoMes({ de, ate, desde, dias_de_trabalho: dias }) {
  if (!desde)
    return {
      vazio: true,
      texto: "O checklist ainda não foi ligado. Os números começam no dia em que ele for ligado.",
    };
  const ligado = formatarDataBR(desde);
  if (desde > ate)
    return {
      vazio: true,
      texto: `O checklist foi ligado em ${ligado}. Antes disso não há números.`,
    };
  const inicio = desde > de ? `${ligado}, quando o checklist foi ligado,` : formatarDataBR(de);
  const quantos = dias === 1 ? "1 dia" : `${dias} dias`;
  return { texto: `${quantos} de trabalho, de ${inicio} a ${formatarDataBR(ate)}` };
}

const PARTES = { caminhao: "caminhão", munck: "munck ou cesto", escada: "escada" };

function tempoParado(horas) {
  const texto = Object.keys(PARTES)
    .filter((parte) => horas[parte] > 0)
    .map((parte) => `${PARTES[parte]} ${duracao(horas[parte] * 60)}`)
    .join(", ");
  return texto && maiuscula(texto);
}

const contar = (n, um, varios) => n > 0 && `${n} ${n === 1 ? um : varios}`;

/**
 * [nome, valor, cor, detalhes] do caminhão no mês. Achar problema ou ferramenta ruim é o checklist funcionando: não
 * ganha cor. De quem está `fora` não se cobram os dias.
 */
export function numerosDoCaminhao(c, { dias_de_trabalho: dias, ate }, hoje) {
  const deQuantos = (n) => (c.fora || !dias || n > dias ? n : `${n} de ${dias}`);
  // no mês que ainda corre, o checklist de hoje pode chegar
  const faltam = !c.fora && dias - c.feitos - (ate === hoje ? 1 : 0) > 0;
  const conferidas = deQuantos(c.vistorias);
  const [estranha] = avisosDoAbastecimento({ media: c.media });
  const semMedia = c.abastecimentos.length ? "Sem média" : 0;
  const alertas = [
    c.rodou > 0 && `rodou ${contar(c.rodou, "vez", "vezes")} sem poder`,
    contar(c.passou_da_data, "defeito passou da data", "defeitos passaram da data"),
    contar(c.telefone_negado, "liberação negada", "liberações negadas"),
  ].filter(Boolean);
  const parado = tempoParado(c.horas_parado);
  return [
    [
      "Checklists",
      deQuantos(c.feitos),
      faltam || c.nao_terminados ? "amarelo" : null,
      [contar(c.nao_terminados, "sem terminar", "sem terminar")],
    ],
    [
      "Ferramentas",
      `${conferidas} ${conferidas === 1 ? "dia" : "dias"}`,
      null,
      [
        contar(c.vistorias_eletricistas, "vistoria de eletricista", "vistorias de eletricista"),
        contar(c.ferramentas_ruins, "ficou ruim", "ficaram ruins"),
      ],
    ],
    [
      "Problemas",
      c.problemas,
      null,
      [contar(c.nao_defeito, "não era defeito", "não eram defeito")],
    ],
    [
      "Combustível",
      c.media == null ? semMedia : mediaEscrita(c.media),
      estranha ? "amarelo" : null,
      [c.litros != null && `${formatNumber(c.litros)} litros`, estranha],
    ],
    alertas.length
      ? ["Alertas", maiuscula(alertas.join(", ")), "vermelho", []]
      : ["Alertas", 0, null, []],
    ["Tempo parado", parado || 0, parado ? "amarelo" : null, []],
  ];
}

const NUMEROS = [
  "feitos",
  "nao_terminados",
  "vistorias",
  "vistorias_eletricistas",
  "ferramentas_ruins",
  "problemas",
  "nao_defeito",
  "passou_da_data",
  "rodou",
  "telefone_negado",
];
/** O relatório traz todo caminhão com ficha, também o que já saiu do checklist. */
export const semNada = (c) =>
  !tempoParado(c.horas_parado) && !c.abastecimentos.length && NUMEROS.every((n) => !c[n]);

/** "KM 45.320 · 210,5 litros · 3,4 km por litro" */
export const numerosDoAbastecimento = (a) =>
  [
    a.km == null ? "KM não informada" : `KM ${formatNumber(a.km)}`,
    a.litros == null ? "litros não informados" : `${formatNumber(a.litros)} litros`,
    a.media == null ? `sem média, ${porQueSemMedia(a)}` : mediaEscrita(a.media),
  ].join(" · ");

export const numerosDaPessoa = (p) => [
  ["Checklists", p.feitos, null],
  ["Costuma levar", duracao(p.minutos), p.minutos < 1 ? "amarelo" : null],
  ["Problemas vistos", p.problemas, null],
];

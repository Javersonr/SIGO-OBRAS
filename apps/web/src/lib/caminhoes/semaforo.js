// O dia de cada caminhão: a cor com a palavra, e o que o gestor precisa saber de cada checklist, de cada vistoria das
// ferramentas e de cada abastecimento.
import { dataHoraCurtaBrasilia } from "@/lib/data-brasilia";
import { lerData, somarDias } from "@/lib/data-calendario";
import { formatarDataBR } from "@/lib/financeiro-utils";
import { formatNumber } from "@/lib/formatters";

export const maiuscula = (texto) => texto[0].toUpperCase() + texto.slice(1);

/** "munck e cesto" param juntos: nas frases, "o munck com cesto". */
export const nomeDoMunck = (nome) => nome.replace(" e ", " com ");

/** "7:06", na hora de Brasília. */
export const hora = (valor) =>
  dataHoraCurtaBrasilia(valor)
    .split(" ")[1]
    ?.replace(/^0(?=\d:)/, "") ?? "";

/** "hoje às 7:06", "ontem às 23:30" ou "20/12/2026 às 10:05". `hoje` é o do servidor; sem data, vazio. */
export function quando(valor, hoje) {
  const [data] = dataHoraCurtaBrasilia(valor).split(" ");
  if (!data) return "";
  const perto = { [formatarDataBR(hoje)]: "hoje", [formatarDataBR(somarDias(hoje, -1))]: "ontem" };
  return `${perto[data] ?? data} às ${hora(valor)}`;
}

/** O que vale na frente: o último terminado; sem nenhum, o último começado. */
const oQueVale = (lista) => {
  const novos = [...lista].reverse();
  return [...novos.filter((x) => x.terminado), ...novos.filter((x) => !x.terminado)];
};

/** Os checklists do motorista no dia, o que vale na frente. */
export const doMotorista = (c) => oQueVale(c.checklists.filter((k) => k.parte === "motorista"));

/** O último checklist que conferiu o munck: o de quem opera, ou o do motorista que também opera. */
export const doMunck = (c) =>
  c.checklists.filter((k) => k.terminado && (k.parte === "operador" || k.opera_tambem)).pop();

/** A vistoria das ferramentas do caminhão que vale no dia. */
export const vistoriaDoCaminhao = ({ ferramentas }) =>
  oQueVale(ferramentas.vistorias.filter((v) => v.de === "caminhao"))[0];

const doEletricista = ({ vistorias }, id) =>
  oQueVale(vistorias.filter((v) => v.de === "eletricista" && v.funcionario_id === id))[0];

/** Os eletricistas do caminhão, cada um com a vistoria dele no dia (`v`). Sem `v`, ainda não fez. */
export function dosEletricistas({ ferramentas }) {
  const { eletricistas, vistorias } = ferramentas;
  // quem fez e não está na lista, ou já saiu dela, aparece também
  const deFora = vistorias.filter(
    (v) => v.de === "eletricista" && !eletricistas.some((e) => e.id === v.funcionario_id)
  );
  return [
    ...eletricistas.map((e) => ({ ...e, v: doEletricista(ferramentas, e.id) })),
    ...deFora.map((v) => ({ id: v.id, nome: v.por, v })),
  ];
}

/** A vistoria que falta no dia, a do caminhão ou a de quem é eletricista nele. */
function faltaVistoria(c) {
  const { total, eletricistas } = c.ferramentas;
  if (total > 0 && !vistoriaDoCaminhao(c)?.terminado) return "Falta a vistoria das ferramentas";
  const faltam = eletricistas.filter((e) => !doEletricista(c.ferramentas, e.id)?.terminado).length;
  return faltam > 0 && `Falta a vistoria de ${faltam} eletricista${faltam > 1 ? "s" : ""}`;
}

/** Laudo ou data que o Sistema achou ruim: ninguém conserta aqui, o aviso fecha quando o documento novo entra em Guias. */
export const doSistema = (p) => p.origem === "documento";

/** O aviso do guia diz de novo qual é o pneu, que já está no nome. Ao lado do nome, basta uma vez. */
export function textoAoLadoDoNome({ titulo, texto }) {
  const [qual, ...resto] = String(texto ?? "").split(": ");
  const repete = resto.length > 0 && titulo.toLowerCase().endsWith(qual.toLowerCase());
  return repete ? resto.join(": ") : texto;
}

/** Passou da idade: só trocando. Sem o ano no cadastro ninguém sabe a idade, e o que falta é escrever o ano em Guias. */
export const pedeTroca = (p) => p.so_troca && p.texto !== "Falta o ano";

export const resolveEmGuias = (p) => doSistema(p) && !pedeTroca(p) && p.situacao !== "fechado";

/** O laudo ou a data segura o caminhão, ou falta só um ano: não há o que decidir. */
export const soComDocumento = (p) => resolveEmGuias(p) && Boolean(p.para || p.parado || p.so_troca);

const parou = (c, area) => c.parado.some((p) => p.area === area);
/** Em caminhão que só tem o cesto, ele é o que se confere no lugar do munck: o laudo do cesto para tudo. */
const munckParado = (c) => parou(c, "munck") || (c.munck_nome === "cesto" && parou(c, "cesto"));

/** O que leva o gestor à lista: o que está parado e o que espera por ele. */
export const pendentesDe = (c, problemas) =>
  problemas.filter(
    (p) =>
      p.caminhao_id === c.id &&
      (p.parado || p.situacao === "decidir" || p.situacao === "confirmar_telefone")
  );

/** A cor e a palavra do caminhão AGORA. `problemas`: os abertos da empresa. */
export function situacaoDe(c, trabalha, problemas) {
  const para = (area) => parou(c, area);
  const semMunck = munckParado(c);
  // sem decisão a tomar, o laudo que falta não esconde o checklist: o que ele para já entra na palavra
  const espera = (situacao) =>
    problemas.some(
      (p) =>
        p.caminhao_id === c.id &&
        p.situacao === situacao &&
        !(situacao === "decidir" && soComDocumento(p))
    );
  const amarelo = (palavra) => ({ cor: "amarelo", palavra });

  if (para("caminhao")) return { cor: "vermelho", palavra: "Não sair" };
  if (espera("decidir")) return amarelo("Falta decidir");
  if (espera("confirmar_telefone")) return amarelo("Falta confirmar");
  if (c.sem_uso) return { cor: "cinza", palavra: "Sem uso" };
  if (!trabalha) return { cor: "cinza", palavra: "Sem trabalho" };
  if (!doMotorista(c)[0]?.terminado) return amarelo("Falta o checklist");
  if (c.tem_munck && !semMunck && !doMunck(c)) return amarelo(`Falta conferir o ${c.munck_nome}`);
  // ferramenta que falta não segura o caminhão; a vistoria que ninguém fez pede atenção
  const falta = faltaVistoria(c);
  if (falta) return amarelo(falta);
  const sem = [
    semMunck ? `o ${c.munck_nome}` : para("cesto") && "o cesto",
    para("escada") && "a escada",
    para("escada_mao") && "a escada de mão",
  ].filter(Boolean);
  return { cor: "verde", palavra: ["Pode sair", ...sem].join(", sem ") };
}
export const semaforo = (c, trabalha, problemas) => situacaoDe(c, trabalha, problemas).cor;

const semUsoEm = (c, dia) => c.sem_uso && c.sem_uso_desde <= dia;

/** Antes do primeiro dia em que o checklist foi ligado, ninguém é cobrado pelo que não fez. */
export const antesDeLigar = ({ dia, ligado_em }) => Boolean(ligado_em) && dia < ligado_em;

/** Alguém mandou alguma coisa deste caminhão no dia. */
export const temRegistro = (c) => c.checklists.length + c.ferramentas.vistorias.length > 0;

/**
 * O selo da linha. Em dia passado só o cinza vale: o banco devolve o que está parado e pendente AGORA, e pintar aquele
 * dia com isso seria mentira. Nulo = sem selo.
 */
export function seloDoDia(c, painel, problemas) {
  const { dia, hoje, trabalha } = painel;
  if (dia === hoje) return situacaoDe(c, trabalha, problemas);
  if (antesDeLigar(painel) && !temRegistro(c)) return { cor: "cinza", palavra: "Sem registro" };
  const antes = { ...c, parado: [], sem_uso: semUsoEm(c, dia) };
  const selo = situacaoDe(antes, trabalha, []);
  return selo.cor === "cinza" ? selo : null;
}

/** `motivo_dia`: o que o escritório escreveu ao marcar o dia ("Feriado"). */
export function porQueCinza(c, { dia, motivo_dia }) {
  if (!semUsoEm(c, dia))
    return (
      motivo_dia ??
      { 0: "Domingo", 6: "Sábado" }[lerData(dia).getDay()] ??
      "Dia marcado sem trabalho"
    );
  const desde = `desde ${formatarDataBR(c.sem_uso_desde)}`;
  return c.sem_uso_motivo ? `${c.sem_uso_motivo}, ${desde}` : `Sem uso ${desde}`;
}

/** "João Motorista", ou "João Motorista, no celular de Pedro Operador". */
export const quemFez = ({ por, celular_de }) =>
  celular_de ? `${por}, no celular de ${celular_de}` : por;

export const corDaResposta = ({ terminado, resposta }) =>
  (terminado && { pode_sair: "verde", nao_saia: "vermelho" }[resposta]) || "amarelo";

export function respostaDe({ parte, terminado, resposta }, munck = "munck") {
  if (!terminado) return "Não terminou";
  if (resposta === "nao_saia") return "Não sair";
  const opera = parte === "operador";
  if (resposta === "sem_munck") return opera ? `Não usar o ${munck}` : `Pode sair, sem o ${munck}`;
  if (resposta === "pode_sair") return opera ? `Pode usar o ${munck}` : "Pode sair";
  return "Sem resposta";
}

/** O munck no dia: parado agora ou o que respondeu quem conferiu (`k`). Vazio: não chegou nada dele. */
export function munckDoDia(c, eHoje) {
  const k = doMunck(c) ?? c.checklists.filter((x) => x.parte === "operador").pop();
  if (eHoje && munckParado(c)) return { k, cor: "vermelho", palavra: "Parado" };
  if (!k) return {};
  const cor = corDaResposta(k);
  if (eHoje && cor === "verde" && parou(c, "cesto"))
    return { k, cor: "vermelho", palavra: "Cesto parado" };
  return { k, cor, palavra: cor === "verde" ? "Conferido" : respostaDe(k, c.munck_nome) };
}

/** Quantas fotos chegaram, separando a que ainda está no celular da que não deu para tirar. */
export function textoDasFotos({ fotos, fotos_chegaram, fotos_sem }) {
  if (!fotos && !fotos_sem) return "Sem fotos";
  const falta = fotos_chegaram < fotos;
  const partes = [
    falta
      ? `${fotos_chegaram} de ${fotos} fotos chegaram, o resto está no celular`
      : `${fotos} ${fotos === 1 ? "foto" : "fotos"}`,
  ];
  if (fotos_sem) partes.push(`${fotos_sem} ${fotos_sem === 1 ? "não tirada" : "não tiradas"}`);
  return partes.join(", ");
}

const RELOGIO_CERTO_S = 120; // a mesma folga do _cam_corrigir (0196): até aqui é atraso de rede

/** Vale para o checklist e para a vistoria das ferramentas. */
export function avisosDe(k, hoje) {
  const avisos = [];
  if (k.fora_da_lista) avisos.push("Quem fez não está na lista");
  if (Math.abs(k.relogio_s ?? 0) > RELOGIO_CERTO_S)
    avisos.push("Relógio do celular errado: a hora foi corrigida");
  if (k.sem_internet) avisos.push(`Estava sem internet: chegou ${quando(k.chegou_em, hoje)}`);
  if (k.km != null && k.km_ia != null && Math.round(k.km) !== Math.round(k.km_ia))
    avisos.push(`KM digitada ${formatNumber(k.km)}, mas na foto a IA leu ${formatNumber(k.km_ia)}`);
  return avisos;
}

// ─── As ferramentas ─────────────────────────────────────────────────────────

// "na_manutencao": já estava na manutenção, e a equipe disse que ainda não voltou
const RUINS = ["falta", "quebrada", "manutencao", "na_manutencao"];
/** A ferramenta que veio ruim na vistoria: está na lista do gestor. */
export const ferramentaRuim = (item) => RUINS.includes(item?.resposta);

/** Os números de uma vistoria aberta, item a item. No painel, eles já vêm contados. */
export function contarItens(itens) {
  const n = (...respostas) => itens.filter((i) => respostas.includes(i?.resposta)).length;
  return {
    total: itens.length,
    faltando: n("falta"),
    quebradas: n("quebrada"),
    manutencao: n("manutencao", "na_manutencao"),
    na_manutencao: n("na_manutencao"),
    sem_resposta: n("sem_resposta"),
  };
}

const quantas = (n, uma, varias) => n > 0 && `${n === 1 ? uma : varias} ${n}`;

/**
 * O resultado da vistoria: "Tudo certo", ou "Faltam 2, 1 com defeito, 1 para manutenção, 19 na manutenção". Sem
 * terminar, até onde foi (`detalhe`). `manutencao` soma as que precisam e as que a equipe disse que não voltaram;
 * `na_manutencao` são só estas, e saem com as palavras da linha "Falta resolver". O banco antigo não manda nenhum dos
 * dois, ou manda só o primeiro.
 */
export function seloDaVistoria({
  terminado,
  total,
  faltando,
  quebradas,
  manutencao = 0,
  na_manutencao,
  sem_resposta,
}) {
  const fora = na_manutencao ?? 0;
  const precisam = manutencao - fora;
  const ruins = [
    quantas(faltando, "falta", "faltam"),
    quebradas > 0 && `${quebradas} com defeito`,
    precisam > 0 && `${precisam} para manutenção`,
    fora > 0 && `${fora} na manutenção`,
  ].filter(Boolean);
  if (!terminado) {
    const detalhe = [`Conferiu ${total - sem_resposta} de ${total}`, ...ruins].join(", ");
    return { cor: "amarelo", palavra: "Não terminou", detalhe };
  }
  if (sem_resposta) ruins.push(`${sem_resposta} sem resposta`);
  if (!ruins.length) return { cor: "verde", palavra: "Tudo certo" };
  return { cor: "amarelo", palavra: maiuscula(ruins.join(", ")) };
}

/** Uma ferramenta: "Boa", "Com defeito" (quebrou, venceu ou outra coisa), "Precisa de manutenção", "Faltam 3 de 20". */
export function respostaDaFerramenta({ resposta, faltam, quantidade }) {
  if (resposta === "boa") return { cor: "verde", palavra: "Boa" };
  if (resposta === "quebrada") return { cor: "vermelho", palavra: "Com defeito" };
  if (resposta === "manutencao") return { cor: "vermelho", palavra: "Precisa de manutenção" };
  if (resposta === "na_manutencao") return { cor: "vermelho", palavra: "Ainda na manutenção" };
  if (resposta !== "falta") return { cor: "amarelo", palavra: "Sem resposta" };
  const de = quantidade > 1 ? ` de ${quantidade}` : "";
  const palavra = faltam ? `${quantas(faltam, "Falta", "Faltam")}${de}` : "Falta";
  return { cor: "vermelho", palavra };
}

/** As fotos de uma ferramenta. As duas primeiras são o par que o gestor compara: a do dia e a do cadastro. */
export function fotosDaFerramenta(arquivos, foto_ref) {
  const audios = arquivos.filter((a) => a.ponto.startsWith("audio"));
  const [doDia, ...outras] = arquivos
    .filter((a) => !audios.includes(a))
    .map((a) => ({ ...a, nome: "Foto do dia" }));
  const cadastrada = foto_ref && { id: "cadastro", ref: foto_ref, nome: "Foto cadastrada" };
  return [
    doDia,
    cadastrada,
    ...outras,
    ...audios.map((a) => ({ ...a, nome: SOLTAS.audio })),
  ].filter(Boolean);
}

// ─── O abastecimento ────────────────────────────────────────────────────────

/** "108,4 litros, KM 84.562", ou "KM 84.562, sem os litros: a nota não saiu". */
export function oQueAbasteceu({ litros, litros_motivo, km }) {
  const partes = [
    litros != null && `${formatNumber(litros)} litros`,
    km != null && `KM ${formatNumber(km)}`,
    litros == null && ["sem os litros", litros_motivo].filter(Boolean).join(": "),
  ];
  return maiuscula(partes.filter(Boolean).join(", "));
}

/** "3,4 km por litro", com uma casa, como o celular mostra ao motorista. */
export const mediaEscrita = (media) => `${formatNumber(Math.round(media * 10) / 10)} km por litro`;

/** Por que não dá para fazer a média. A conta é do banco (_cam_consumo, 0196), de tanque cheio a tanque cheio. */
export function porQueSemMedia({ encheu, litros, km, rodou }) {
  if (!encheu) return "o tanque não foi cheio";
  if (litros == null) return "faltam os litros";
  if (km == null) return "falta a KM";
  if (rodou == null) return "é o primeiro abastecimento com o tanque cheio";
  if (rodou <= 0) return "a KM não passou da última vez que encheu";
  return "faltam os litros de um abastecimento anterior";
}

// fora disto, um caminhão não anda: a mesma faixa do celular (campo/nucleo/abastecimento.js)
const [MEDIA_MINIMA, MEDIA_MAXIMA] = [1, 15];

/** O número que o gestor precisa conferir no comprovante. */
export function avisosDoAbastecimento({ litros, litros_ia, media, acertado_por }) {
  const avisos = [];
  if (!acertado_por && litros != null && litros_ia != null && Math.abs(litros - litros_ia) >= 1)
    avisos.push(
      `Litros digitados ${formatNumber(litros)}, mas na foto a IA leu ${formatNumber(litros_ia)}`
    );
  if (media != null && (media < MEDIA_MINIMA || media > MEDIA_MAXIMA))
    avisos.push("Média estranha: confira a KM e os litros");
  return avisos;
}

/** O que mudou depois que o motorista guardou o celular: quem acertou, e a média que ele tinha visto. */
export function depoisDoMotorista({ media, media_dita, acertado_por }) {
  const viuOutra =
    media_dita != null && (media == null || mediaEscrita(media_dita) !== mediaEscrita(media));
  return [
    acertado_por && `Acertado por ${acertado_por}.`,
    viuOutra && `No celular, o motorista viu ${mediaEscrita(media_dita)}.`,
  ]
    .filter(Boolean)
    .join(" ");
}

// ─── As fotos do checklist ──────────────────────────────────────────────────

/** "Freio: pedal firme, freio de mão segurando" → "Freio" */
export const nomeDoItem = (pergunta) => pergunta.split(":")[0];

// a foto leva a chave da pergunta que respondeu. "item:<chave>" é a do que a pessoa consertou na hora; "dano:<chave>", as
// outras do defeito que ela avisou: a primeira fica com a chave
const daPergunta = ({ ponto }, { chave }) =>
  [chave, `item:${chave}`, `dano:${chave}`].includes(ponto);
const COMPLEMENTO = { item: ", consertado na hora", dano: ", de perto" };
const SOLTAS = {
  km: "KM no painel",
  comprovante: "Comprovante do abastecimento",
  dano: "Foto do defeito",
  audio: "Áudio",
};
export function nomeDaFoto(arquivo, itens = []) {
  const [tipo] = arquivo.ponto.split(":");
  const item = itens.find((i) => daPergunta(arquivo, i));
  if (!item) return SOLTAS[tipo] ?? "Foto";
  return nomeDoItem(item.pergunta) + (COMPLEMENTO[tipo] ?? "");
}

/** Na ordem das perguntas, que é a da volta no caminhão. */
export function naOrdem(arquivos, itens) {
  const lugar = (arquivo) => itens.findIndex((i) => daPergunta(arquivo, i));
  return [...arquivos].sort((a, b) => lugar(a) - lugar(b));
}

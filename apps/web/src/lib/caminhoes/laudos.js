// Os laudos das ferramentas: o que venceu e vai vencer no cadastro, e a vistoria que a equipe fez no celular, uma
// ferramenta por vez, com o que o escritório leu na foto de cada etiqueta.
import { dataHoraCurtaBrasilia } from "@/lib/data-brasilia";
import { diasAte, lerData } from "@/lib/data-calendario";
import { unidades } from "@/lib/ferramental-peca";
import { formatarDataBR } from "@/lib/financeiro-utils";
import { nomeCurto, semAcento } from "./ferramentas";
import { quemFez } from "./semaforo";

const contar = (n, uma, varias) => `${n} ${n === 1 ? uma : varias}`;
const quantasPecas = (n) => contar(n, "peça", "peças");

// ─── Os vencimentos do cadastro ─────────────────────────────────────────────

export const SITUACOES = {
  vencido: { nome: "Vencidos", cor: "vermelho" },
  perto: { nome: "Vencem em 30 dias", cor: "amarelo" },
  em_dia: { nome: "Em dia", cor: "verde" },
  sem_data: { nome: "Sem data", cor: "cinza" },
  laboratorio: { nome: "No laboratório", cor: "cinza" }, // quem põe a peça aqui é comEnvios (laboratorio.js)
};

/** O que vence hoje ainda não venceu. */
export function situacaoDe(vence_em, hoje) {
  const dias = diasAte(vence_em, lerData(hoje));
  if (dias === null) return "sem_data";
  if (dias < 0) return "vencido";
  return dias <= 30 ? "perto" : "em_dia";
}

/** A cor e a frase do vencimento. */
export function vencimento(vence_em, hoje) {
  const situacao = situacaoDe(vence_em, hoje);
  const dia = formatarDataBR(vence_em);
  const frase = { vencido: `Venceu em ${dia}`, sem_data: "Sem data" }[situacao];
  const vence = vence_em === hoje ? "Vence hoje" : `Vence em ${dia}`;
  return { cor: SITUACOES[situacao].cor, texto: frase ?? vence };
}

/** "AAA-1A11", "aaa 1a11" e "AAA1A11" são a mesma. */
const placaEm = (texto) =>
  /\b[a-z]{3}[- ]?\d[a-z\d]\d{2}\b/i.exec(texto)?.[0].replace(/[- ]/g, "").toUpperCase();

/** A placa escrita na peça vale mais que o nome de quem está com ela. `lugar`: o mesmo da vistoria. */
function ondeEsta({ localizacao, funcionario_id, funcionario_nome }, caminhoes) {
  const placa = placaEm(localizacao);
  if (placa) {
    const c = caminhoes.find((x) => placaEm(x.placa) === placa);
    return { lugar: c?.id ?? placa, onde: c?.apelido ?? placa };
  }
  if (!funcionario_id) return { lugar: "estoque", onde: "Estoque" };
  const com = funcionario_nome || "funcionário";
  return { lugar: "funcionarios", onde: `Com ${com}`, com };
}

const SEM_DATA = "9999"; // no fim da lista
const porVencimento = (a, b) =>
  (a.vence_em ?? SEM_DATA).localeCompare(b.vence_em ?? SEM_DATA) ||
  a.nome.localeCompare(b.nome, "pt-BR");

/**
 * As peças do cadastro que têm laudo, ou que precisam de um, na ordem do vencimento. A baixada para a sucata continua
 * ativa no cadastro e não cobra laudo, como no painel do Ferramental. A que está sem a marca de ativa (vazio) entra.
 */
export const pecasComLaudo = (cadastro, caminhoes, hoje) =>
  cadastro
    .filter((p) => p.ativo !== false && !p.deleted_at && p.status !== "Sucata")
    .filter((p) => p.laudo_obrigatorio || p.numero_laudo?.trim() || p.data_vencimento_laudo)
    .map((p) => ({
      id: p.id,
      nome: p.descricao ?? "",
      serie: p.numero_serie?.trim() || null,
      tem: Math.ceil(unidades(p)),
      numero: p.numero_laudo?.trim() || null,
      vence_em: p.data_vencimento_laudo || null,
      situacao: situacaoDe(p.data_vencimento_laudo, hoje),
      ...ondeEsta(p, caminhoes),
    }))
    .sort(porVencimento);

const FORA_DOS_CAMINHOES = { estoque: "Estoque", funcionarios: "Com funcionários" };
/** [[lugar, nome]] do filtro. O caminhão que está nas peças e não no checklist entra pela placa. */
export function lugaresDe(pecas, caminhoes) {
  const nomes = new Map([["todos", "Todos"], ...caminhoes.map((c) => [c.id, c.apelido])]);
  for (const { lugar, onde } of pecas)
    if (!nomes.has(lugar) && !(lugar in FORA_DOS_CAMINHOES)) nomes.set(lugar, onde);
  return [...nomes, ...Object.entries(FORA_DOS_CAMINHOES)];
}

// ─── A vistoria ─────────────────────────────────────────────────────────────

/**
 * "30 peças, 2 ruins, 4 sem foto da etiqueta, 1 não tem lá". Sem foto da etiqueta: a peça não tem etiqueta, ou tem e a
 * foto não veio (celular cheio, a pessoa parou antes). `nao_tem`: as ferramentas em que a pessoa tocou "Não tem".
 */
export const resumoDaVistoria = ({ pecas, ruins, sem_etiqueta, nao_tem }) =>
  [
    quantasPecas(pecas),
    ruins > 0 && contar(ruins, "ruim", "ruins"),
    sem_etiqueta > 0 && `${sem_etiqueta} sem foto da etiqueta`,
    nao_tem > 0 && `${nao_tem} não tem lá`,
  ]
    .filter(Boolean)
    .join(", ");

/** O que o escritório leu, em números. Sem data: tem o número e não tem o vencimento. */
export function contaDoQueSeLeu(unidades, hoje) {
  const conta = { vencidas: 0, perto: 0, sem_data: 0 };
  for (const u of unidades.filter((x) => x.lida)) {
    const situacao = situacaoDe(u.vence_em, hoje);
    if (situacao === "vencido") conta.vencidas += 1;
    if (situacao === "perto") conta.perto += 1;
    if (situacao === "sem_data" && u.numero) conta.sem_data += 1;
  }
  return conta;
}

/** A conta em selos: [{ cor, texto }]. Zero não aparece, e o banco de antes da 0208 não manda a conta. */
export const avisosDoQueSeLeu = ({ vencidas, perto, sem_data }) =>
  [
    vencidas > 0 && { cor: "vermelho", texto: contar(vencidas, "vencida", "vencidas") },
    perto > 0 && { cor: "amarelo", texto: contar(perto, "vence em 30 dias", "vencem em 30 dias") },
    sem_data > 0 && { cor: "cinza", texto: `${sem_data} sem data` },
  ].filter(Boolean);

/** De quantas etiquetas com foto. `lidas` soma também a sem etiqueta em que alguém escreveu o número: não passa do total. */
export function etiquetasLidas({ pecas, sem_etiqueta, lidas }) {
  const total = pecas - sem_etiqueta;
  return total > 0 ? `Etiquetas lidas: ${Math.min(lidas, total)} de ${total}` : "";
}

/** Tudo o que foi visto, uma por uma, na ordem da lista, cada uma com as fotos e o áudio dela. */
export const unidadesDe = ({ itens }) =>
  itens.flatMap(({ laudo_id, chave, nome, nome_lista, quantas, unidades, arquivos }) =>
    unidades.map((u) => {
      const dela = (ponto) => arquivos.filter((a) => a.ponto === ponto && a.n === u.n);
      return {
        ...u,
        id: `${laudo_id}/${u.n}`,
        laudo_id,
        nome,
        nome_lista,
        tacografo: chave === "tacografo",
        qual: quantas > 1 ? `${u.n} de ${quantas}` : "",
        foto: dela(chave)[0],
        etiqueta: dela(`laudo:${chave}`)[0],
        audios: dela(`audio:${chave}`),
      };
    })
  );

export const naoTemLa = ({ itens }) => itens.filter((i) => !i.quantas).map((i) => i.nome);

/** Parou no meio: as que a pessoa disse que tinha e não chegou a ver. ["1 Luva isolante"] */
export const faltouVer = ({ itens }) =>
  itens
    .filter((i) => i.quantas > i.unidades.length)
    .map((i) => `${i.quantas - i.unidades.length} ${i.nome}`);

/** `escrito`: o que está nos campos desta peça, { numero, vence_em }. Igual ao que já está gravado não falta gravar. */
export const faltaGravar = (u, escrito) =>
  Boolean(escrito) &&
  (escrito.numero.trim() !== (u.numero ?? "") || escrito.vence_em !== (u.vence_em ?? ""));

/** Dá para ler agora: a foto da etiqueta já chegou do celular, e ninguém leu. */
const faltaLer = (u) => !u.lida && Boolean(u.etiqueta?.ref);

/** Onde está a próxima que falta ler depois de `daqui`, dando a volta. -1 = nenhuma. */
export function proximaQueFalta(unidades, daqui = -1) {
  const depois = unidades.findIndex((u, i) => i > daqui && faltaLer(u));
  return depois >= 0 ? depois : unidades.findIndex(faltaLer);
}

/** Até onde a leitura foi: "Etiquetas lidas: 12 de 26". Com `fim`, não há mais o que ler agora. */
export function andamento(unidades) {
  const comEtiqueta = unidades.filter((u) => u.tem_etiqueta);
  const pecas = comEtiqueta.length;
  const lidas = comEtiqueta.filter((u) => u.lida).length;
  const texto = etiquetasLidas({ pecas, sem_etiqueta: 0, lidas });
  if (!pecas || unidades.some(faltaLer)) return { texto };
  if (lidas === pecas)
    return { texto, fim: { tom: "certo", texto: "Todas as etiquetas foram lidas." } };
  const faltam = contar(pecas - lidas, "foto ainda não chegou", "fotos ainda não chegaram");
  return { texto, fim: { tom: "aviso", texto: `${faltam} do celular.` } };
}

/** As peças do cadastro que são a mesma ferramenta: primeiro as do lugar da vistoria, sem repetir número e data. */
export function doCadastro(pecas, { nome, nome_lista }, lugar) {
  const mesma = (p) =>
    semAcento(nomeCurto(p.nome)?.nome) === semAcento(nome) ||
    (nome_lista && semAcento(p.nome) === semAcento(nome_lista));
  const iguais = pecas.filter((p) => (p.numero || p.vence_em) && mesma(p));
  const vistas = new Set();
  return [...iguais.filter((p) => p.lugar === lugar), ...iguais].filter((p) => {
    const chave = numeroEData(p);
    return !vistas.has(chave) && vistas.add(chave);
  });
}

/**
 * O número que se leu na etiqueta está no cadastro com outra data: a frase que avisa. `iguais`: de doCadastro. Sem
 * número ou sem data na leitura, e com a peça do cadastro sem data, não há o que comparar.
 */
export function outraDataNoCadastro(iguais, { numero, vence_em }, hoje) {
  const lido = semAcento(numero);
  if (!lido || !vence_em) return "";
  const mesmas = iguais.filter((p) => p.vence_em && semAcento(p.numero) === lido);
  if (!mesmas.length || mesmas.some((p) => p.vence_em === vence_em)) return "";
  const { texto } = vencimento(mesmas[0].vence_em, hoje);
  return `No cadastro esta peça ${texto[0].toLowerCase()}${texto.slice(1)}.`;
}

/** "90180 · 30/12/2026" */
export const numeroEData = ({ numero, vence_em }) =>
  [numero ?? "Sem número", vence_em ? formatarDataBR(vence_em) : "sem data"].join(" · ");

/** O banco não gravou, porque outra pessoa leu esta peça com a tela aberta: a frase que diz o que ela leu. */
export function lidaPorOutra({ lida_por, tem_etiqueta, numero, vence_em }) {
  const vazia = tem_etiqueta
    ? "anotou que esta não dá para ler"
    : "apagou o que estava anotado nesta peça";
  const oQue = numero || vence_em ? `leu esta peça: ${numeroEData({ numero, vence_em })}` : vazia;
  return `Enquanto esta tela estava aberta, ${lida_por} ${oQue}. Nada foi gravado. Se for para trocar, grave de novo.`;
}

// ─── As duas listas para baixar ─────────────────────────────────────────────

/**
 * A data e, embaixo dela, a palavra: impresso sem cor, o vencido não pode ser só a linha vermelha. Duas linhas da mesma
 * célula vão numa lista.
 */
function venceNoPapel(vence_em, situacao, hoje) {
  if (situacao === "sem_data" || !vence_em) return "-";
  const dia = formatarDataBR(vence_em);
  if (situacao === "vencido") return [dia, "VENCIDO"];
  if (situacao !== "perto") return dia;
  const dias = diasAte(vence_em, lerData(hoje));
  return [dia, dias ? `em ${contar(dias, "dia", "dias")}` : "vence hoje"];
}

/** `situacao` pinta a linha. */
function linha(nome, numero, vence_em, resto, hoje, situacao = situacaoDe(vence_em, hoje)) {
  return { situacao, colunas: [nome, numero, venceNoPapel(vence_em, situacao, hoje), resto] };
}

/** Cada parte só com letras sem acento, números e hífen; a que fica vazia não entra. */
const nomeDoArquivo = (...partes) =>
  `${partes
    .map((parte) =>
      semAcento(parte)
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
    )
    .filter(Boolean)
    .join("-")}.pdf`;

/** "Total: 135 peças. 9 vencidas, 94 vencem em 30 dias, 13 em dia, 19 sem data." */
function totalDasPecas(pecas) {
  const quantas = (situacao) => pecas.filter((p) => p.situacao === situacao).length;
  const partes = [
    ...avisosDoQueSeLeu({ vencidas: quantas("vencido"), perto: quantas("perto") }),
    quantas("em_dia") > 0 && { texto: `${quantas("em_dia")} em dia` },
    quantas("sem_data") > 0 && { texto: `${quantas("sem_data")} sem data` },
    quantas("laboratorio") > 0 && { texto: `${quantas("laboratorio")} no laboratório` },
  ].filter(Boolean);
  const conta = partes.map((p) => p.texto).join(", ");
  return [`Total: ${quantasPecas(pecas.length)}.`, conta && `${conta}.`].filter(Boolean).join(" ");
}

/**
 * `pecas`: as que a tela mostra. `lugar` e `situacao`: os nomes dos filtros ligados, que vão também no nome do arquivo,
 * para duas listas do mesmo dia não saírem com o mesmo nome.
 */
export const papelDosVencimentos = (pecas, { lugar, situacao }, hoje) => ({
  titulo: "Vencimentos dos laudos",
  detalhes: [`Lugar: ${lugar}`, [situacao, quantasPecas(pecas.length)].filter(Boolean).join(": ")],
  cabecalho: ["Ferramenta", "Nº do laudo", "Vence em", "Onde está"],
  linhas: pecas.map(({ nome, numero, vence_em, onde, aviso, situacao }) =>
    linha(nome, numero ?? "-", vence_em, aviso ? [onde, aviso] : onde, hoje, situacao)
  ),
  embaixo: totalDasPecas(pecas),
  arquivo: nomeDoArquivo("vencimentos-dos-laudos", lugar, situacao, hoje),
});

const NAO_TEM = ["Não tem etiqueta", "Não tem certificado"]; // o que a pessoa responde no celular
/**
 * Sem número, o papel diz por quê. A etiqueta pode existir e só a foto não ter vindo (celular cheio, a pessoa parou
 * antes): aí vai o motivo que o celular mandou, e não "Sem etiqueta".
 */
function numeroNoPapel({ numero, vence_em, tem_etiqueta, lida, tacografo, etiqueta }) {
  if (numero || vence_em) return numero ?? "-";
  if (tem_etiqueta) return lida ? "Não dá para ler" : "Falta ler";
  if (etiqueta?.motivo && !NAO_TEM.includes(etiqueta.motivo)) return `Sem foto: ${etiqueta.motivo}`;
  return tacografo ? "Sem certificado" : "Sem etiqueta";
}

function comoEsta({ resposta, texto, audios, tacografo }) {
  if (resposta === "boa") return tacografo ? "Bom" : "Boa";
  return ["Ruim", texto ?? (audios.length > 0 && "explicou por áudio")].filter(Boolean).join(": ");
}

/** A folha que vai com as ferramentas para o laboratório. `v`: a vistoria inteira (cam_laudo_ver). */
export function papelDaVistoria(v, hoje) {
  const unidades = unidadesDe(v);
  const lido = avisosDoQueSeLeu(contaDoQueSeLeu(unidades, hoje)).map((a) => a.texto);
  const [naoTem, faltou] = [naoTemLa(v), faltouVer(v)];
  return {
    titulo: "Vistoria dos laudos",
    detalhes: [
      [v.nome, v.placa].filter(Boolean).join(" · "),
      `Feita por ${quemFez(v)}, ${dataHoraCurtaBrasilia(v.fim)}`,
      [resumoDaVistoria(v), !v.terminou && "Não terminou"].filter(Boolean).join(". "),
      lido.length > 0 && `Do que se leu: ${lido.join(", ")}`,
    ].filter(Boolean),
    cabecalho: ["Ferramenta", "Nº do laudo", "Vence em", "Está"],
    linhas: unidades.map((u) =>
      linha(
        u.qual ? `${u.nome} (${u.qual})` : u.nome,
        numeroNoPapel(u),
        u.vence_em,
        comoEsta(u),
        hoje
      )
    ),
    embaixo:
      [
        naoTem.length > 0 && `Não tem lá: ${naoTem.join(", ")}.`,
        faltou.length > 0 && `Faltou ver: ${faltou.join(", ")}.`,
      ]
        .filter(Boolean)
        .join(" ") || false,
    arquivo: nomeDoArquivo("vistoria-dos-laudos", v.nome, hoje),
  };
}

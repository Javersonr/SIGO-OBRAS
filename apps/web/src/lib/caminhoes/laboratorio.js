// As peças do cadastro que vão ao laboratório pela lista de vencimentos: onde cada uma anda, o que vai na folha Enviar, e
// o laudo novo depois que ela volta aprovada. As regras são as da 0215, ditas antes de gravar; quem manda é o banco.
import { somarDias } from "@/lib/data-calendario";
import { formatarDataBR } from "@/lib/financeiro-utils";
import { comoVoltou } from "./decisao";
import { contadas } from "./ferramentas";
import { vencimento } from "./laudos";
import { chaveDaMarcada, chaveDaPeca, ultimasIdas } from "./manutencao";

// ─── Onde ela anda ──────────────────────────────────────────────────────────

/** O número com que a peça vai escrita num envio: o de série ou, sem ele, o do laudo. */
const numeroDa = ({ serie, numero }) => serie ?? (numero && `Laudo ${numero}`);
const temONumero = (p, { serie }) =>
  (serie ?? "")
    .split(",")
    .map((escrito) => escrito.trim())
    .includes(numeroDa(p));

const ONDE = { laboratorio: "no laboratório", conserto: "no conserto" };
const noLaboratorio = ({ numero }) => ({
  situacao: "laboratorio",
  aviso: `No laboratório, envio ${numero}`,
});

/** O que falta fazer com a que voltou. Se alguém já mudou o vencimento no cadastro, não falta nada. */
function depoisDaVolta(p, { envio, item }) {
  const eAMesma = (item.vence ?? "") === (p.vence_em ? formatarDataBR(p.vence_em) : "");
  if (!eAMesma || item.laudo_vence) return {};
  const como = comoVoltou(item, envio.tipo);
  const falta = item.sem_conserto > 0 ? "" : ". Falta escrever o laudo novo";
  return { aviso: `Envio ${envio.numero}: ${como}${falta}` };
}

/** `iguais`: as que a equipe marcou na vistoria e foram pela tela Irregular, com o mesmo nome e do mesmo lugar. */
function ondeAnda(p, ida, iguais = []) {
  if (ida?.item.situacao === "fora") return noLaboratorio(ida.envio);
  const certa = iguais.find(
    ({ envio, item }) => envio.tipo === "laboratorio" && temONumero(p, item)
  );
  if (certa) return noLaboratorio(certa.envio);
  if (iguais.length > 0) {
    const [{ envio }] = iguais;
    return { duvida: true, aviso: `Pode já estar ${ONDE[envio.tipo]}, envio ${envio.numero}` };
  }
  return ida ? depoisDaVolta(p, ida) : {};
}

/**
 * `pecas`: as de pecasComLaudo. `envios`: os do cam_manutencoes; o banco antigo não manda. A que está no laboratório muda
 * de `situacao` e vai para o fim: na frente ficam as que ainda há o que fazer. `aviso`: o que dizer dela. `duvida`: pode
 * ter ido pela tela Irregular, junto com outras de mesmo nome.
 */
export function comEnvios(pecas, envios = []) {
  const idas = ultimasIdas(envios);
  const daVistoria = new Map();
  for (const envio of envios)
    for (const item of envio.itens.filter((i) => i.pendencia_id && i.situacao === "fora")) {
      const chave = chaveDaMarcada(item);
      daVistoria.set(chave, [...(daVistoria.get(chave) ?? []), { envio, item }]);
    }
  const lista = pecas.map((p) => ({
    ...p,
    ...ondeAnda(p, idas.get(p.id), daVistoria.get(chaveDaPeca({ ...p, caminhao: p.onde }))),
  }));
  const foi = (p) => p.situacao === "laboratorio";
  return [...lista.filter((p) => !foi(p)), ...lista.filter(foi)];
}

// ─── A folha Enviar ─────────────────────────────────────────────────────────

const PARA_JA = ["vencido", "perto"];
const frase = (...partes) => partes.filter(Boolean).join(". ");

/**
 * As partes da folha, uma por lugar, na ordem dos filtros: [{ nome, itens }]. De um lugar só, sem o nome: a folha já diz
 * qual é. `pecas`: as que a tela mostra. `situacao`: o quadro escolhido, e aí vêm todas marcadas; sem ele, só as
 * vencidas e as que vencem em 30 dias.
 */
export function partesDaLista(pecas, lugares, situacao, hoje) {
  const linha = (p) => ({
    id: p.id,
    cadastro_id: p.id,
    marcada: !p.duvida && (Boolean(situacao) || PARA_JA.includes(p.situacao)),
    nome: p.nome,
    quantidade: p.tem,
    todas: p.tem,
    varias: p.tem > 1,
    disse: [
      frase(p.serie && `Nº de série ${p.serie}`, p.numero && `Laudo ${p.numero}`),
      vencimento(p.vence_em, hoje).texto,
      p.com && `Com ${p.com}`,
      p.aviso,
    ].filter(Boolean),
  });
  const podem = pecas.filter((p) => p.situacao !== "laboratorio");
  const partes = lugares
    .map(([id, nome]) => ({ nome, itens: podem.filter((p) => p.lugar === id).map(linha) }))
    .filter(({ itens }) => itens.length > 0);
  return partes.length === 1 ? [{ ...partes[0], nome: null }] : partes;
}

// ─── O laudo novo ───────────────────────────────────────────────────────────

const faltam = (itens) => itens.filter((i) => !i.laudo_vence);

/** As que voltaram aprovadas e são peça do cadastro. A que já foi outra vez ganha o laudo no envio mais novo. */
export function ganhamLaudo(envio, envios) {
  const idas = ultimasIdas(envios);
  const foiDeNovo = (i) => idas.get(i.cadastro_id)?.envio.numero > envio.numero;
  return envio.itens.filter((i) => i.cadastro_id && i.boas > 0 && !foiDeNovo(i));
}
export const semLaudoNovo = (envio, envios) => faltam(ganhamLaudo(envio, envios));

/** "Luva isolante classe 2, S-100": várias têm o mesmo nome. */
export const qualDelas = ({ nome, serie }) => [nome, serie].filter(Boolean).join(", ");

/**
 * O nome do campo da data que vale para várias, ou null. As que já têm o laudo novo ficam com a data delas: o laboratório
 * pode devolver em duas vezes. Quando todas já têm, a data é para corrigir todas.
 */
export function dataDeVarias(itens) {
  const sem = faltam(itens).length;
  if ((sem || itens.length) < 2) return null;
  return `Vencimento igual para ${sem && sem < itens.length ? "as que faltam" : "todas"}`;
}

/**
 * O que está nos campos de cada linha: o que a pessoa escreveu nela, ou a data de `todas`, ou o que já estava gravado.
 * `escritos`: { id: { numero, vence } }, só o que ela mudou.
 */
export function laudosEscritos(itens, escritos, todas) {
  const falta = faltam(itens).length > 0;
  return itens.map(({ id, laudo_numero, laudo_vence }) => ({
    id,
    numero: laudo_numero ?? "",
    vence: (falta && laudo_vence) || todas || laudo_vence || "",
    ...escritos[id],
  }));
}

const mudou = (item, { numero, vence }) =>
  numero.trim() !== (item.laudo_numero ?? "") || vence !== (item.laudo_vence ?? "");
const juntos = (itens, campos) => itens.map((item, i) => ({ item, campo: campos[i] }));

/** Só as que mudaram, como o cam_manutencao_laudos espera. */
export const laudosParaGravar = (itens, campos) =>
  juntos(itens, campos)
    .filter(({ item, campo }) => campo.vence && mudou(item, campo))
    .map(({ campo }) => ({ ...campo, numero: campo.numero.trim() || null }));

/** O vencimento do laudo novo que o banco aceita: depois do dia em que saiu, até dez anos. */
export const diasDoLaudo = ({ saiu_em }) => ({
  min: somarDias(saiu_em, 1),
  max: somarDias(saiu_em, 3650),
});

/** A frase do que falta para gravar, ou null. */
export function conferirLaudos(envio, itens, campos) {
  const mudadas = juntos(itens, campos).filter(({ item, campo }) => mudou(item, campo));
  if (!mudadas.length)
    return faltam(itens).length ? "Escreva o vencimento do laudo novo." : "Nada mudou ainda.";
  const semData = mudadas.find(({ campo }) => !campo.vence);
  if (semData) return `Escreva o vencimento: ${qualDelas(semData.item)}.`;
  const { min, max } = diasDoLaudo(envio);
  const torta = mudadas.find(({ campo }) => campo.vence < min || campo.vence > max);
  return torta ? `Confira o vencimento: ${qualDelas(torta.item)}.` : null;
}

/** O que se grava, dito antes e depois. `laudos`: os de laudosParaGravar. */
export function resumoDosLaudos(laudos) {
  const sem = laudos.filter((l) => !l.numero).length;
  return [
    `Laudo novo no cadastro de ${contadas(laudos.length)}.`,
    sem > 0 && `${sem} ${sem === 1 ? "fica" : "ficam"} sem o número do laudo.`,
  ]
    .filter(Boolean)
    .join(" ");
}

/** Reservas de material (pages/Estoque.jsx). O banco só aceita Ativa, Utilizada e Cancelada. */
import { vazioENulo } from "./campos-vazios";
import { hojeLocalISO } from "./data-calendario";
import { numeroBr } from "./numero-br";

const SITUACOES = ["Ativa", "Utilizada", "Cancelada"];
const obraEMaterial = (r) => `${r.projeto_nome ?? ""} ${r.material_descricao ?? ""}`;

/**
 * Uma linha por reserva, com os itens dela. Continua ativa enquanto faltar a baixa de um item, e é utilizada se algum
 * saiu do estoque, mesmo com o resto cancelado.
 */
export function agruparReservas(reservas) {
  const grupos = new Map();
  for (const r of reservas) {
    const id = r.grupo_id || r.id;
    const grupo = grupos.get(id) ?? { ...r, grupo_id: id, itens: [] };
    grupo.itens.push(r);
    grupos.set(id, grupo);
  }
  for (const grupo of grupos.values()) {
    grupo.status = SITUACOES.find((situacao) => grupo.itens.some((r) => r.status === situacao));
    grupo.itens.sort((a, b) =>
      obraEMaterial(a).localeCompare(obraEMaterial(b), "pt-BR", { numeric: true })
    );
  }
  return [...grupos.values()];
}

const semRepetir = (grupo, campo) => [...new Set(grupo.itens.map((r) => r[campo]).filter(Boolean))];
export const projetosDaReserva = (grupo) => semRepetir(grupo, "projeto_nome");
export const materiaisDaReserva = (grupo) => semRepetir(grupo, "material_descricao");

export const itensAtivos = (grupo) => grupo.itens.filter((r) => r.status === "Ativa");

/** O item que já teve baixa saiu do estoque: fica no histórico como está. */
export const cancelarReserva = (sigo, grupo) =>
  Promise.all(
    itensAtivos(grupo).map((r) =>
      sigo.entities.ReservaMaterial.update(r.id, { status: "Cancelada" })
    )
  );

/** Um a mais que o maior número já usado. Contar as linhas pulava números e podia repetir um antigo. */
export function proximoNumeroDaReserva(reservas) {
  const usados = reservas.map((r) => Number(/^RES-(\d+)$/.exec(r.numero)?.[1] ?? 0));
  return `RES-${String(Math.max(0, ...usados) + 1).padStart(4, "0")}`;
}

/** A quantidade tem três casas no banco. Em milésimos a conta é exata: 3 × 0,1 cabe em 0,3. */
const milesimos = (quantidade) => Math.round((numeroBr(quantidade) ?? 0) * 1000);
/** "1.200,5 M" */
export const comUnidade = (quantidade, unidade) =>
  `${(quantidade || 0).toLocaleString("pt-BR", { maximumFractionDigits: 3 })} ${unidade || ""}`.trim();

/**
 * Quanto falta comprar de cada linha do orçamento (`quantidade_original`), tirando o que já está separado para as obras
 * dela. O mesmo material pode estar em mais de uma linha: a reserva é descontada uma vez só.
 */
export function descontarReservas(linhas, reservas) {
  const separado = new Map();
  for (const r of reservas)
    if (r.material_id)
      separado.set(
        r.material_id,
        (separado.get(r.material_id) ?? 0) + milesimos(r.quantidade_reservada)
      );
  return linhas.map((linha) => {
    const precisa = Math.max(0, milesimos(linha.quantidade_original));
    const resta = separado.get(linha.material_id) ?? 0;
    const daReserva = Math.min(precisa, resta);
    if (daReserva === 0)
      return {
        ...linha,
        qtd_reservada: 0,
        quantidade: Math.max(0, linha.quantidade_original || 0),
      };
    separado.set(linha.material_id, resta - daReserva);
    return {
      ...linha,
      qtd_reservada: daReserva / 1000,
      quantidade: (precisa - daReserva) / 1000,
    };
  });
}

/** O que cabe em cada projeto dividindo o disponível por igual. Material contado em inteiros não é partido. */
export function quantidadePorProjeto(disponivel, projetos) {
  const passo = Number.isInteger(disponivel) ? 1000 : 1;
  return (Math.floor(milesimos(disponivel) / Math.max(projetos, 1) / passo) * passo) / 1000;
}

function motivoDaRecusa({ projetos, itens, data_necessidade }, saldosAtuais, hoje) {
  if (projetos.length === 0) return "Escolha ao menos um projeto.";
  if (itens.length === 0) return "Escolha o material.";
  for (const { saldo, quantidade } of itens) {
    const material = saldo.material_descricao || saldo.material_codigo || "um dos materiais";
    const atual = saldosAtuais.find((s) => s.id === saldo.id);
    const existe = milesimos(atual?.quantidade_disponivel);
    if (existe <= 0) return `Não há mais saldo de ${material} para reservar.`;
    const soHa = `Só há ${comUnidade(existe / 1000, saldo.unidade)} de ${material}`;
    const pedida = milesimos(quantidade);
    if (pedida <= 0)
      return quantidadePorProjeto(existe / 1000, projetos.length) > 0
        ? `Informe a quantidade de ${material}.`
        : `${soHa} para os ${projetos.length} projetos. Informe quanto vai para cada um ou escolha menos projetos.`;
    if (pedida * projetos.length <= existe) continue;
    return projetos.length === 1
      ? `${soHa} para reservar.`
      : `${soHa}: não dá para reservar ${comUnidade(pedida / 1000, saldo.unidade)} em cada um dos ${projetos.length} projetos.`;
  }
  if (data_necessidade && data_necessidade < hoje) return "A data de necessidade já passou.";
  return null;
}

/**
 * Grava uma reserva: os mesmos materiais, na mesma quantidade, em cada projeto. `itens` é `[{ saldo, quantidade }]`,
 * com a linha de `estoque_saldo` da tela. O saldo é relido na hora, porque outra pessoa pode ter reservado com a janela
 * aberta. Vai tudo em uma gravação só: ou grava a reserva inteira, ou nada.
 *
 * Devolve `{ numero }` ou, se não dá para reservar, `{ recusa }` com a frase para a pessoa.
 */
export async function criarReserva(
  sigo,
  { projetos, itens, empresa_id, ...dados },
  hoje = hojeLocalISO()
) {
  const { EstoqueSaldo, ReservaMaterial } = sigo.entities;
  const [saldos, reservas] = await Promise.all([
    EstoqueSaldo.filter({ empresa_id }),
    ReservaMaterial.filter({ empresa_id }),
  ]);
  const recusa = motivoDaRecusa({ projetos, itens, ...dados }, saldos, hoje);
  if (recusa) return { recusa };

  const numero = proximoNumeroDaReserva(reservas);
  const grupo_id = crypto.randomUUID(); // a coluna é uuid, igual em todas as linhas da reserva
  const linhas = projetos.flatMap((projeto) =>
    itens.map(({ saldo, quantidade }) =>
      vazioENulo({
        ...dados,
        empresa_id,
        numero,
        grupo_id,
        material_id: saldo.material_id,
        material_codigo: saldo.material_codigo,
        material_descricao: saldo.material_descricao,
        almoxarifado_id: saldo.almoxarifado_id,
        almoxarifado_nome: saldo.almoxarifado_nome,
        projeto_id: projeto.id,
        projeto_nome: projeto.nome,
        quantidade_reservada: milesimos(quantidade) / 1000,
        unidade: saldo.unidade,
        data_reserva: hoje,
        status: "Ativa",
      })
    )
  );
  try {
    await ReservaMaterial.bulkCreate(linhas);
  } catch (erro) {
    // sem código não houve resposta: pode ter gravado, e repetir reservaria duas vezes
    if (erro.code) throw erro;
    return {
      recusa:
        "A internet falhou e não deu para saber se gravou. Atualize a página e confira antes de tentar de novo.",
    };
  }
  return { numero };
}

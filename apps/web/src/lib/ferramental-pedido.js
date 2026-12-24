/** O pedido de entrega: o que a função ou o caminhão pede, e a peça do estoque que serve a cada item. */
import { normalizarTexto } from "@/lib/busca";
import { unidades } from "@/lib/ferramental-peca";
import { estaVencido } from "@/lib/financeiro-utils";
import { safeParseJSON } from "@/lib/json-utils";

const nomeDe = ({ descricao }) => normalizarTexto(descricao).trim();
export const mesmoNome = (a, b) => nomeDe(a) === nomeDe(b);

/** Luva e manga isolantes: cada mão é uma peça, com o seu número de série, e as duas vão juntas. */
const vaiAosPares = (item) =>
  /^(luva.*(isolante|borracha|couro)|manga.*(isolante|borracha))/.test(nomeDe(item));

/** Uma lista da função (`modelo_ferramentas` ou `modelo_epi`), no formato dos itens do pedido. */
export const lerModelo = (lista) =>
  safeParseJSON(lista, [])
    .map((linha) => ({
      ...linha,
      descricao: linha.ferramenta || linha.item || linha.descricao || "",
      quantidade: Number(linha.quantidade) || 1,
    }))
    .filter(nomeDe);

/** O que a função pede, sem repetir o que está nas duas listas. */
export function itensDaFuncao(funcao) {
  const itens = [
    ...lerModelo(funcao?.modelo_ferramentas).map((linha) => ({ ...linha, tipo: "Ferramenta" })),
    ...lerModelo(funcao?.modelo_epi).map((linha) => ({ ...linha, tipo: "EPI" })),
  ].map(({ descricao, tipo, quantidade }) => ({ descricao, tipo, quantidade }));
  return itens
    .filter((item, i) => itens.findIndex((outro) => mesmoNome(outro, item)) === i)
    .map((item) =>
      vaiAosPares(item) ? { ...item, quantidade: Math.max(2, item.quantidade) } : item
    );
}

/** Tira do pedido o que já está com a pessoa ou no caminhão: conta pelo nome, não pela peça. */
export function oQueFalta(itens, jaTem) {
  const sobra = new Map();
  for (const tem of jaTem)
    sobra.set(nomeDe(tem), (sobra.get(nomeDe(tem)) ?? 0) + (tem.quantidade ?? unidades(tem)));
  return itens.flatMap((item) => {
    const tem = sobra.get(nomeDe(item)) ?? 0;
    sobra.set(nomeDe(item), Math.max(0, tem - item.quantidade));
    return tem < item.quantidade ? [{ ...item, quantidade: item.quantidade - tem }] : [];
  });
}

/** O pedido antigo guardava o C.A. do EPI no campo do laudo. */
export const caDoItem = (item) => item.ca ?? (item.tipo === "EPI" ? item.numero_laudo : "") ?? "";

/**
 * Os números são da peça. Do pedido valem os que quem pediu corrigiu na peça marcada, ou todos, se não há peça. O pedido
 * antigo (sem o campo `ca`) guardava os números do dia, e a peça pode ter trocado de laudo depois.
 */
function numerosDe(item, peca) {
  const corrigiu = item.ca !== undefined && item.ferramenta_id === peca?.id;
  const doPedido = (peca ? corrigiu : !item.ferramenta_id) ? item : {};
  return {
    ca: (peca ? doPedido.ca || peca.ca : caDoItem(doPedido)) || "",
    numero_serie: doPedido.numero_serie || peca?.numero_serie || "",
    numero_laudo: doPedido.numero_laudo || peca?.numero_laudo || "",
  };
}

const POR_ENTREGAR = { quantidade_entregue: 0 };
export const porEntregar = (linhas) => linhas.map((linha) => ({ ...linha, ...POR_ENTREGAR }));
export const jaSaiu = (item) => item.quantidade_entregue > 0;

/** Os itens do pedido gravado. O antigo "Desfazer" só apagava a data: sem ela, o item marcado como entregue não saiu. */
export const itensDoPedido = (pedido) =>
  safeParseJSON(pedido.itens, []).map(({ conferido, item: nomeAntigo, ...item }) => {
    const data_entrega = item.data_entrega ?? pedido.data_entrega;
    const responsavel_entrega = item.responsavel_entrega ?? pedido.responsavel_entrega_nome;
    return {
      ...item,
      descricao: item.descricao || nomeAntigo || "",
      quantidade: item.quantidade ?? 1,
      ...(jaSaiu(item) && data_entrega ? { data_entrega, responsavel_entrega } : POR_ENTREGAR),
    };
  });

/**
 * A peça de cada item, pelo estoque de agora: a marcada no pedido, se ainda está livre, ou outra com o mesmo nome e o
 * laudo em dia. Cada linha que volta já saiu, sai de uma peça só, ou ficou sem peça para quem entrega escolher.
 */
export function separarPecas(itens, livres) {
  const estoque = livres.map((peca) => ({ peca, nome: nomeDe(peca), saldo: unidades(peca) }));
  const linhas = itens.map((item) => ({
    item,
    nome: nomeDe(item),
    falta: Math.max(0, item.quantidade - (item.quantidade_entregue ?? 0)),
    partes: [],
  }));
  const separar = (serve) => {
    for (const linha of linhas)
      for (const lote of estoque) {
        const quantidade = serve(linha, lote) ? Math.min(linha.falta, lote.saldo) : 0;
        if (quantidade < 1) continue;
        lote.saldo -= quantidade;
        linha.falta -= quantidade;
        linha.partes.push({ peca: lote.peca, quantidade });
      }
  };
  // a marcada vem antes: outra linha com o mesmo nome não fica com ela
  separar(({ item }, { peca }) => item.ferramenta_id === peca.id);
  separar(
    (linha, { peca, nome }) => linha.nome === nome && !estaVencido(peca.data_vencimento_laudo)
  );

  return linhas.flatMap(({ item, falta, partes }) => {
    if (falta > 0) partes.push({ quantidade: falta });
    const { data_entrega, responsavel_entrega, ...pedido } = item;
    return [
      ...(jaSaiu(item) ? [{ ...item, quantidade: item.quantidade_entregue }] : []),
      ...partes.map(({ peca, quantidade }) => ({
        ...pedido,
        ...POR_ENTREGAR,
        ...numerosDe(item, peca),
        tipo: peca?.tipo ?? item.tipo,
        ferramenta_id: peca?.id ?? null,
        quantidade,
      })),
    ];
  });
}

/** A lista de quem pede: o que tem peça livre já vem marcado; o que não tem fica à parte, para a pessoa decidir. */
export const montarPedido = (pede, jaTem, livres) =>
  separarPecas(oQueFalta(pede, jaTem), livres)
    .map((linha) => ({
      ...linha,
      selecionado: !!linha.ferramenta_id,
      aParte: !linha.ferramenta_id,
    }))
    .sort((a, b) => a.descricao.localeCompare(b.descricao, "pt-BR"));

/** O que foi marcado, só com os campos do pedido. Dos números, só os que não são os que a peça já tem. */
export const itensMarcados = (linhas, pecas) =>
  linhas
    .filter((linha) => linha.selecionado)
    .map(({ descricao, tipo, quantidade, ferramenta_id, ...linha }) => {
      const peca = pecas.find(({ id }) => id === ferramenta_id);
      const corrigido = (campo) => (linha[campo] === (peca?.[campo] ?? "") ? "" : linha[campo]);
      return {
        descricao: descricao.trim(),
        tipo,
        quantidade,
        ca: corrigido("ca"),
        numero_serie: corrigido("numero_serie"),
        numero_laudo: corrigido("numero_laudo"),
        ferramenta_id,
      };
    });

export function tipoDoPedido(itens) {
  const epis = itens.filter(({ tipo }) => tipo === "EPI").length;
  if (epis === 0) return "Ferramentas";
  return epis === itens.length ? "EPIs" : "Ferramentas e EPIs";
}

/** Depois que o almoxarife começa a entregar, quem pediu não mexe mais na lista. O cancelado pode voltar para a fila. */
export const aindaPodeMudar = (pedido) =>
  ["Pendente", "Cancelada"].includes(pedido?.status) && !itensDoPedido(pedido).some(jaSaiu);

/** O tamanho do pedido em palavras; se só uma parte saiu, quanto. Uma linha dividida na entrega é um item só. */
export function resumoDoPedido(pedido) {
  const itens = itensDoPedido(pedido);
  const soma = (campo) => itens.reduce((total, item) => total + Number(item[campo] || 0), 0);
  const [pedidas, sairam] = [soma("quantidade"), soma("quantidade_entregue")];
  const nomes = new Set(itens.map(nomeDe)).size;
  const tamanho = `${nomes} ${nomes === 1 ? "item" : "itens"}`;
  return sairam > 0 && sairam < pedidas ? `${tamanho} • saíram ${sairam} de ${pedidas}` : tamanho;
}

export const perguntaDeCancelar = (pedido, quem) =>
  itensDoPedido(pedido).some(jaSaiu)
    ? `Parte deste pedido já saiu e continua com ${quem}. Cancelar o que falta?`
    : `Cancelar a solicitação de ${quem}?`;

/** Alguém escolheu outra peça para a linha. Se ela não dá para tudo, o resto continua noutra linha, sem peça. */
export const trocarPeca = ({ ca, numero_serie, numero_laudo, ...linha }, peca) =>
  separarPecas([{ ...linha, ...POR_ENTREGAR, ferramenta_id: peca.id }], [peca]);

/** As peças livres com o que ainda sobra delas depois do que estas linhas pegaram. */
export function sobras(livres, linhas) {
  const usadas = new Map();
  for (const { ferramenta_id, quantidade } of linhas)
    usadas.set(ferramenta_id, (usadas.get(ferramenta_id) ?? 0) + quantidade);
  return livres
    .map((peca) => ({ ...peca, quantidade_estoque: unidades(peca) - (usadas.get(peca.id) ?? 0) }))
    .filter((peca) => peca.quantidade_estoque > 0);
}

/** Os últimos pedidos e, por mais antigos que sejam, todos os que ainda esperam entrega. */
export async function lerPedidos({ EntregaFerramental }, empresa_id, quantos) {
  const [ultimos, esperando] = await Promise.all([
    EntregaFerramental.filter({ empresa_id }, "-created_date", quantos),
    EntregaFerramental.filter({ empresa_id, status: "Pendente" }, "-created_date"),
  ]);
  return [...ultimos, ...esperando.filter(({ id }) => !ultimos.some((outro) => outro.id === id))];
}

/** A linha que saiu agora, com `quando` (dia e quem entregou), e o que dela ainda falta sair. */
export function entregar(linha, quando) {
  const { quantidade, quantidade_entregue } = linha;
  const resto = quantidade - quantidade_entregue;
  return {
    saiu: { ...linha, quantidade: quantidade_entregue, ...quando },
    falta: resto > 0 ? [{ ...linha, ...POR_ENTREGAR, quantidade: resto }] : [],
  };
}

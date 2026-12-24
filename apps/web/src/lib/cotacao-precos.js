/**
 * Comparação de preços da cotação (compras/ComparacaoPrecos.jsx): ler, gravar e aprovar os preços por item.
 *
 * O item vai em `cotacao_resposta.item_id`, a coluna que o portal do fornecedor grava. A tabela não tem
 * `cotacao_item_id`: a tela usava esse nome, o banco recusava, e nenhum preço digitado gravava.
 */
import { detectarSeparadorCSV, parseCSV } from "./csv";
import { criarFilaGravacao } from "./fila-gravacao";
import { pedidosDaCotacao } from "./pedido-da-cotacao";
import { conferirSolicitacaoAprovada } from "./solicitacao-status";

/** Célula da tabela: item da cotação × fornecedor da cotação (`cotacao_fornecedor.id`, não o do cadastro). */
export const chaveDoPreco = (itemId, cotacaoFornecedorId) => `${itemId}_${cotacaoFornecedorId}`;

/**
 * Preço digitado ou da planilha, com as 4 casas do banco: "12,5", "R$ 1.234,56", "12.50" e "1.234" (mil
 * duzentos e trinta e quatro). O que não é preço → null.
 */
export function lerPreco(texto) {
  let t = String(texto ?? "").replace(/R\$|\s/gi, "");
  if (/^([1-9]\d{0,2}(\.\d{3})+(,\d*)?|\d*,\d*)$/.test(t))
    t = t.replace(/\./g, "").replace(",", ".");
  else if (!/^\d+(\.\d+)?$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? Math.round(n * 1e4) / 1e4 : null;
}

export const mostrarPreco = (valor) =>
  valor > 0
    ? valor.toLocaleString("pt-BR", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 4,
        useGrouping: false,
      })
    : "";

/** { [chaveDoPreco]: valor } das respostas gravadas. */
export function precosDasRespostas(respostas) {
  const precos = {};
  for (const r of respostas)
    precos[chaveDoPreco(r.item_id, r.cotacao_fornecedor_id)] ??= Number(r.valor_unitario) || 0;
  return precos;
}

export const aguardaRespostas = (cotacao) =>
  ["Enviada aos Fornecedores", "Aguardando Respostas"].includes(cotacao?.status);

/** `cotacao` lida do banco na hora: com a da lista, que pode estar velha, desfazia a aprovação de outra pessoa. */
async function receberRespostas(sigo, cotacao) {
  if (aguardaRespostas(cotacao))
    await sigo.entities.Cotacao.update(cotacao.id, { status: "Respostas Recebidas" });
}

export const marcarRespostasRecebidas = async (sigo, cotacaoId) =>
  receberRespostas(sigo, await sigo.entities.Cotacao.get(cotacaoId));

async function gravarPreco(sigo, { empresaId, cotacaoId, item, fornecedor, valor }) {
  const { Cotacao, CotacaoResposta } = sigo.entities;
  const [cotacao, [existente]] = await Promise.all([
    Cotacao.get(cotacaoId),
    CotacaoResposta.filter({
      cotacao_id: cotacaoId,
      item_id: item.id,
      cotacao_fornecedor_id: fornecedor.id,
    }),
  ]);
  const preco = { valor_unitario: valor, valor_total: valor * (item.quantidade || 1) };
  if (existente) await CotacaoResposta.update(existente.id, preco);
  else
    await CotacaoResposta.create({
      empresa_id: empresaId,
      cotacao_id: cotacaoId,
      item_id: item.id,
      cotacao_fornecedor_id: fornecedor.id,
      fornecedor_id: fornecedor.fornecedor_id,
      item_descricao: item.descricao,
      ...preco,
      prazo_entrega_dias: 0,
    });
  await receberRespostas(sigo, cotacao);
}

/**
 * Uma gravação por vez: sair do campo e clicar em "Salvar Tudo" gravam a mesma célula quase juntos, e as duas
 * gravações, sem achar a linha uma da outra, criariam a resposta repetida.
 */
export const filaDePrecos = (sigo) =>
  criarFilaGravacao({
    gravar: (_chave, dados) => gravarPreco(sigo, dados),
    aoFalhar: (_chave, erro) => console.error("Erro ao gravar preço:", erro),
  });

/** Planilha para preencher (CSV): código, descrição, quantidade, unidade e uma coluna de preço por fornecedor. */
export const modeloDePrecos = (itens, fornecedores) =>
  [
    ["Código", "Descrição", "Quantidade", "Unidade", ...fornecedores.map((f) => f.fornecedor_nome)],
    ...itens.map((i) => [
      i.material_codigo,
      i.descricao,
      i.quantidade,
      i.unidade,
      ...fornecedores.map(() => ""),
    ]),
  ]
    .map((linha) => linha.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(";"))
    .join("\n");

const semEspacoSobrando = (texto) =>
  String(texto ?? "")
    .replace(/\s+/g, " ")
    .trim();

/** Tira da lista e devolve o primeiro com esse nome: os de nome repetido casam na ordem em que aparecem. */
function retirar(lista, campo, nome) {
  const i = lista.findIndex((x) => semEspacoSobrando(x[campo]) === semEspacoSobrando(nome));
  return i < 0 ? null : lista.splice(i, 1)[0];
}

/** Preços do modelo preenchido. Conta como erro o que não dá para ler ou não é desta cotação. */
export function lerPlanilhaDePrecos(texto, itens, fornecedores) {
  const [cabecalho = [], ...linhas] = parseCSV(texto, detectarSeparadorCSV(texto.split("\n")[0]));
  const semLinha = [...itens];
  const semColuna = [...fornecedores];
  const donos = cabecalho.slice(4).map((nome) => retirar(semColuna, "fornecedor_nome", nome));
  const precos = [];
  let erros = 0;
  for (const [, descricao, , , ...digitados] of linhas) {
    if (!descricao && !digitados.some(Boolean)) continue; // linha em branco
    const item = retirar(semLinha, "descricao", descricao);
    if (!item) {
      erros++;
      continue;
    }
    digitados.forEach((digitado, coluna) => {
      if (!digitado) return;
      const fornecedor = donos[coluna];
      const valor = lerPreco(digitado);
      if (!fornecedor || valor === null) erros++;
      else precos.push({ item, fornecedor, valor });
    });
  }
  return { precos, erros };
}

/** Quem já foi aprovado em cada item: { [item.id]: cotacao_fornecedor_id }. */
export const escolhasGravadas = (respostas) =>
  Object.fromEntries(
    respostas.filter((r) => r.aprovado).map((r) => [r.item_id, r.cotacao_fornecedor_id])
  );

/**
 * Vencedor de cada item: o que a pessoa escolheu, enquanto tiver preço; sem escolha, o mais barato. Item sem preço
 * nenhum fica fora.
 */
export function vencedoresPorItem({ itens, fornecedores, precos, escolhas }) {
  const vencedores = {};
  for (const { id } of itens) {
    const preco = (f) => precos[chaveDoPreco(id, f.id)];
    const comPreco = fornecedores.filter((f) => preco(f) > 0);
    const vencedor =
      comPreco.find((f) => f.id === escolhas[id]) ??
      comPreco.sort((a, b) => preco(a) - preco(b))[0];
    if (vencedor) vencedores[id] = vencedor.id;
  }
  return vencedores;
}

/** O que a pessoa confere antes de aprovar: quem ganhou, quanto custa e o que ficou de fora. */
export function resumoDaAprovacao({ itens, fornecedores, precos, selecionados }) {
  const vencedores = fornecedores.filter((f) => itens.some((i) => selecionados[i.id] === f.id));
  const total = itens
    .filter((i) => selecionados[i.id])
    .map((i) => precos[chaveDoPreco(i.id, selecionados[i.id])] * (i.quantidade || 1))
    .reduce((soma, valor) => soma + valor, 0);
  return {
    total,
    vencedores,
    nomes: vencedores
      .map((f) => f.fornecedor_nome)
      .filter(Boolean)
      .join(", "),
    semPreco: itens.filter((i) => !selecionados[i.id]).map((i) => i.descricao),
  };
}

/**
 * Aprova a resposta escolhida de cada item. Confere tudo ANTES de gravar: a solicitação ainda está aprovada, a
 * cotação não virou pedido e o preço da tela é o que está no banco (pode não ter gravado, ou o fornecedor pode ter
 * mudado pelo portal). Devolve `{ ok: true }` ou `{ ok: false, mensagem }`.
 */
export async function aprovarPorItem(sigo, escolha) {
  const { Cotacao, CotacaoResposta, PedidoCompra, SolicitacaoCompra } = sigo.entities;
  const { cotacao, itens, precos, selecionados } = escolha;
  if (cotacao.solicitacao_id) {
    const conferencia = await conferirSolicitacaoAprovada(sigo, cotacao.solicitacao_id);
    if (!conferencia.ok) return conferencia;
  }

  const [respostas, pedidos] = await Promise.all([
    CotacaoResposta.filter({ cotacao_id: cotacao.id }),
    PedidoCompra.filter({ cotacao_id: cotacao.id }),
  ]);
  const [pedido] = pedidosDaCotacao(pedidos, cotacao.id);
  if (pedido)
    return {
      ok: false,
      mensagem: `Esta cotação já virou pedido de compra (${pedido.numero}): a aprovação não muda mais.`,
    };
  const escolhidas = new Set();
  const diferentes = [];
  for (const item of itens) {
    const id = selecionados[item.id];
    if (!id) continue;
    const resposta = respostas.find((r) => r.item_id === item.id && r.cotacao_fornecedor_id === id);
    if (resposta && Number(resposta.valor_unitario) === precos[chaveDoPreco(item.id, id)])
      escolhidas.add(resposta.id);
    else diferentes.push(item.descricao);
  }
  if (diferentes.length)
    return {
      ok: false,
      mensagem:
        `O preço destes itens não foi gravado ou mudou depois que você abriu a tela: ${diferentes.join(", ")}. ` +
        "A tela vai mostrar os preços gravados. Confira e aprove de novo.",
    };

  for (const r of respostas) {
    const aprovado = escolhidas.has(r.id);
    if (aprovado !== Boolean(r.aprovado)) await CotacaoResposta.update(r.id, { aprovado });
  }
  const { total, nomes, vencedores } = resumoDaAprovacao(escolha);
  await Cotacao.update(cotacao.id, {
    status: "Aprovada",
    // o portal mostra o nome e o valor ao fornecedor que estiver aqui: na compra dividida ele veria os concorrentes
    fornecedor_vencedor_id: (vencedores.length === 1 && vencedores[0].fornecedor_id) || null,
    fornecedor_vencedor_nome: nomes,
    valor_aprovado: total,
  });
  if (cotacao.solicitacao_id)
    await SolicitacaoCompra.update(cotacao.solicitacao_id, { status: "Cotação Aprovada" });
  return { ok: true };
}

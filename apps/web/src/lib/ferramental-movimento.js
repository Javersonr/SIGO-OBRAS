/**
 * A movimentação de ferramenta num lugar só. Cada função lê o banco na hora, monta a lista do que gravar e manda a
 * lista inteira de uma vez: ou entra tudo, ou nada (`ferramental_gravar`, migração 0201).
 */
import { supabase } from "@/api/sigoClient";
import { vazioENulo } from "@/lib/campos-vazios";
import { diaCalendario, hojeLocalISO } from "@/lib/data-calendario";
import { normalizarTexto } from "@/lib/busca";
import { cadastroDe, daParaUsar, efeitoNaPeca, estaLivre, unidades } from "@/lib/ferramental-peca";
import { safeParseJSON } from "@/lib/json-utils";

export const ENTREGAS = ["Entrega para Funcionário", "Empréstimo"];

/** Uma recusa que a pessoa consegue resolver: a tela mostra o texto como está. */
export class Recusa extends Error {}

export const porQueNaoGravou = (erro) =>
  erro instanceof Recusa
    ? erro.message
    : "Não deu para gravar. Confira a internet e tente de novo.";

/**
 * Cada item: `{ tabela, dados }` inclui; com `id`, altera a linha. Com `antes`, só altera se a linha ainda estiver como
 * foi lida.
 */
export async function gravar(lista) {
  const { error } = await supabase.rpc("ferramental_gravar", { p_lista: lista });
  if (error?.code === "PT409")
    throw new Recusa(
      "Outra pessoa acabou de mexer nisto. Nada foi gravado: feche, abra de novo e confira."
    );
  // sem código não houve resposta: pode ter gravado, e repetir lançaria duas vezes
  if (error && !error.code)
    throw new Recusa(
      "A internet falhou e não deu para saber se gravou. Atualize a página e confira antes de tentar de novo."
    );
  if (error) throw error;
}

/** Se alguém entregou ou mudou o pedido enquanto a lista estava aberta, não cancela. */
export const cancelarPedido = ({ id, updated_at }) =>
  gravar([
    {
      tabela: "entrega_ferramental",
      id,
      antes: { updated_at },
      dados: { status: "Cancelada" },
    },
  ]);

const registro = (peca, dados) => ({
  tabela: "movimentacao_ferramenta",
  dados: vazioENulo({
    ...dados,
    empresa_id: peca.empresa_id,
    ferramenta_id: peca.id,
    ferramenta_codigo: peca.codigo,
    ferramenta_descricao: peca.descricao,
    status: "Realizada",
  }),
});

/** Um pedido só para todas as peças que foram juntas para a manutenção. */
const pedidoDeManutencao = (pecas, dados) => ({
  tabela: "manutencao_ferramenta",
  dados: vazioENulo({
    empresa_id: pecas[0].empresa_id,
    ferramenta_id: pecas[0].id,
    ferramenta_codigo: pecas[0].codigo,
    ferramenta_descricao: pecas.length === 1 ? pecas[0].descricao : `${pecas.length} ferramentas`,
    ferramentas: pecas.map(({ id, codigo, descricao, numero_serie }) => ({
      ferramenta_id: id,
      codigo,
      descricao,
      numero_serie,
    })),
    tipo_manutencao: "Corretiva",
    status: "Agendada",
    data_prevista: dados.data_movimentacao,
    descricao: dados.motivo_manutencao || "Registrado via Movimentação",
    observacoes: dados.observacoes,
  }),
});

/** O almoxarifado cadastrado: é para lá que a peça vai quando ninguém diz outro lugar. */
export async function almoxarifadoDe({ Almoxarifado }, empresa_id) {
  const [primeiro] = await Almoxarifado.filter({ empresa_id, ativo: true }, "nome", 1);
  return primeiro?.nome || "Almoxarifado";
}

/**
 * O que gravar para uma ou mais movimentações, e a peça que sai em cada uma. Sem `quantidade`, vai a linha inteira; de
 * um lote sai só o pedido, como outra peça, com código próprio e o mesmo cadastro. `lidas`: o cadastro da empresa, se
 * a tela acabou de ler.
 */
export async function planejar(entidades, empresa_id, movimentos, lidas) {
  const [cadastro, abertas, almoxarifado] = await Promise.all([
    lidas ?? entidades.Ferramenta.filter({ empresa_id }),
    entidades.MovimentacaoFerramenta.filter({
      empresa_id,
      tipo_movimentacao: { $in: ENTREGAS },
      data_devolucao: null,
    }),
    almoxarifadoDe(entidades, empresa_id),
  ]);
  const estoque = new Map(cadastro.map((peca) => [peca.id, peca]));
  const lista = [];

  const pecas = movimentos.map(({ ferramenta_id, ...dados }) => {
    const linha = estoque.get(ferramenta_id);
    if (!linha) throw new Recusa("Uma destas ferramentas saiu do cadastro. Confira a lista.");
    const tem = unidades(linha);
    const { quantidade = tem, tipo_movimentacao: tipo } = dados;
    if (quantidade > tem) throw new Recusa(`${linha.descricao}: só tem ${tem}.`);

    const entrega = ENTREGAS.includes(tipo);
    const destino = {
      Devolução: dados.destino || almoxarifado,
      "Movimentação para Caminhão": dados.caminhao_placa,
      Manutenção: "Em Manutenção",
      "Baixa para Sucata": "Baixado",
    }[tipo];
    if (tipo === "Devolução" && linha.localizacao === destino && estaLivre(linha, []))
      throw new Recusa(`${linha.descricao} (${linha.codigo}) já está em ${destino}.`);
    const efeito = efeitoNaPeca(tipo, { ...dados, destino });
    const antes = {
      status: linha.status,
      funcionario_id: linha.funcionario_id,
      quantidade_estoque: linha.quantidade_estoque,
      localizacao: linha.localizacao,
    };
    let peca = linha;
    if (quantidade < tem) {
      const resto = { quantidade_estoque: linha.quantidade_estoque - quantidade };
      const codigo = proximoCodigo([...estoque.values()], linha.tipo, linha.descricao);
      peca = {
        ...linha,
        id: crypto.randomUUID(),
        codigo,
        qrcode_data: codigo,
        quantidade_estoque: quantidade,
      };
      lista.push(
        { tabela: "ferramenta", id: linha.id, antes, dados: resto },
        { tabela: "ferramenta", dados: { ...cadastroDe(peca), id: peca.id, ...efeito } }
      );
      estoque.set(linha.id, { ...linha, ...resto });
    } else {
      lista.push({ tabela: "ferramenta", id: linha.id, antes, dados: efeito });
    }
    estoque.set(peca.id, { ...peca, ...efeito });

    // saiu da mão de alguém: a entrega que estava aberta fecha
    if (linha.funcionario_id && "funcionario_id" in efeito)
      for (const aberta of abertas.filter((a) => a.ferramenta_id === peca.id))
        lista.push({
          tabela: "movimentacao_ferramenta",
          id: aberta.id,
          dados: { data_devolucao: dados.data_movimentacao },
        });

    // fora da entrega, o registro é de quem estava com a peça
    const { funcionario_id, funcionario_nome } = entrega ? dados : linha;
    lista.push(
      registro(peca, {
        ...dados,
        quantidade,
        funcionario_id,
        funcionario_nome,
        origem: linha.funcionario_nome || linha.localizacao,
        destino: entrega ? funcionario_nome : destino,
      })
    );
    return peca;
  });

  const paradas = pecas.filter((_, i) => movimentos[i].tipo_movimentacao === "Manutenção");
  if (paradas.length) lista.push(pedidoDeManutencao(paradas, movimentos[0]));
  return { lista, pecas };
}

/** Por que a peça não pode fazer este movimento. `vista`: a peça como a tela mostrava; `peca`: como está agora. */
function impedimento(tipo, vista, peca) {
  const mudou = ["status", "funcionario_id", "localizacao"].some(
    (campo) => (vista[campo] || null) !== (peca[campo] || null)
  );
  if (mudou) return "mudou depois que esta tela abriu. Atualize a página e confira.";
  if (peca.status === "Em Manutenção" && tipo !== "Baixa para Sucata")
    return "está em manutenção. Quando voltar, conclua o pedido na aba Manutenção.";
  if ([...ENTREGAS, "Movimentação para Caminhão"].includes(tipo) && !daParaUsar(peca))
    return `está como ${peca.status} no cadastro.`;
  return null;
}

/** Cada movimento traz a `peca` como a tela mostrava: se ela mudou nesse meio, não grava. */
export async function movimentar(entidades, empresa_id, movimentos) {
  const cadastro = await entidades.Ferramenta.filter({ empresa_id });
  const pedidos = movimentos.map(({ peca: vista, ...dados }) => {
    const peca = cadastro.find(({ id }) => id === vista.id);
    const motivo = peca && impedimento(dados.tipo_movimentacao, vista, peca);
    if (motivo) throw new Recusa(`${peca.descricao} (${peca.codigo}) ${motivo}`);
    return { ...dados, ferramenta_id: vista.id };
  });
  const { lista, pecas } = await planejar(entidades, empresa_id, pedidos, cadastro);
  // devolver não conserta: a danificada volta para o almoxarifado, mas não fica livre para entregar
  pecas.forEach(({ id, status }, i) => {
    if (pedidos[i].tipo_movimentacao === "Devolução" && !daParaUsar({ status }))
      lista.push({ tabela: "ferramenta", id, dados: { status } });
  });
  await gravar(lista);
}

/** Uma peça nova e um registro para cada unidade que entrou, com o cadastro da que já existe. */
export async function darEntrada(entidades, empresa_id, entradas) {
  const [cadastro, almoxarifado] = await Promise.all([
    entidades.Ferramenta.filter({ empresa_id }),
    almoxarifadoDe(entidades, empresa_id),
  ]);
  const lista = [];
  for (const { ferramenta_id, quantidade, marca, valor_unitario, ...dados } of entradas) {
    const localizacao = dados.destino || almoxarifado;
    const igual = cadastro.find((peca) => peca.id === ferramenta_id);
    if (!igual) throw new Recusa("Uma destas ferramentas saiu do cadastro. Confira a lista.");
    const { descricao, tipo } = igual;
    // o modelo e o C.A. são do fabricante: em outra marca, ficam para a pessoa preencher
    const outraMarca = marca && normalizarTexto(marca) !== normalizarTexto(igual.marca);
    const { modelo, ca } = outraMarca ? { modelo: null, ca: null } : igual;
    for (let i = 0; i < quantidade; i++) {
      const codigo = proximoCodigo(cadastro, tipo, descricao);
      const peca = {
        id: crypto.randomUUID(),
        empresa_id,
        codigo,
        qrcode_data: codigo,
        descricao,
        tipo,
        marca: marca || igual.marca,
        modelo,
        ca,
        status: "Disponível",
        localizacao,
        valor_unitario: valor_unitario || igual.valor_unitario || 0,
        quantidade_estoque: 1,
        observacoes: dados.observacoes || null,
        ativo: true,
      };
      cadastro.push(peca);
      lista.push(
        { tabela: "ferramenta", dados: peca },
        registro(peca, {
          ...dados,
          tipo_movimentacao: "Entrada Estoque",
          quantidade: 1,
          origem: "Compra",
          destino: localizacao,
        })
      );
    }
  }
  await gravar(lista);
}

const emAberto = ({ status }) => status === "Agendada" || status === "Em Andamento";

/** Os ids de todas as peças que estão nestes pedidos de manutenção. */
export const pecasDos = (pedidos) =>
  pedidos.flatMap(({ ferramenta_id, ferramentas }) => [
    ferramenta_id,
    ...safeParseJSON(ferramentas, []).map((peca) => peca.ferramenta_id),
  ]);

/**
 * Muda o pedido de manutenção; `extras` são os outros registros do mesmo pedido, que acompanham a situação. Quando ele
 * termina, a peça volta para quem estava com ela, ou para o estoque, a não ser que outro pedido aberto ainda a prenda.
 */
export async function mudarManutencao(entidades, [pedido, ...extras], dados) {
  const { status, proxima_manutencao_prevista } = dados;
  const pedidos = [pedido, ...extras];
  // a peça já voltou: reabrir deixaria a que está em conserto livre para entregar
  if (!emAberto(pedido) && emAberto(dados))
    throw new Recusa(
      "Este pedido já terminou. Se a ferramenta voltou para o conserto, use Nova Movimentação."
    );
  const terminou = emAberto(pedido) && !emAberto(dados);
  const feita = terminou && status === "Concluída";
  // sem dizer quando foi feita, foi hoje
  const data_manutencao = dados.data_manutencao || hojeLocalISO();
  const lista = [
    {
      tabela: "manutencao_ferramenta",
      id: pedido.id,
      antes: { status: pedido.status },
      dados: vazioENulo(feita ? { ...dados, data_manutencao } : dados),
    },
    ...extras.map((extra) => ({
      tabela: "manutencao_ferramenta",
      id: extra.id,
      antes: { status: extra.status },
      dados: { status },
    })),
  ];
  if (terminou) {
    const { empresa_id } = pedido;
    const [cadastro, manutencoes] = await Promise.all([
      entidades.Ferramenta.filter({ empresa_id }),
      entidades.ManutencaoFerramenta.filter({ empresa_id }),
    ]);
    const daqui = new Set(pecasDos(pedidos));
    const presas = new Set(
      pecasDos(
        manutencoes.filter(
          (outro) =>
            !pedidos.some(({ id }) => id === outro.id) &&
            // a preventiva marcada para outro dia não prende a peça
            (outro.status === "Em Andamento" ||
              (outro.status === "Agendada" && outro.tipo_manutencao !== "Preventiva"))
        )
      )
    );
    const marcou = pedido.tipo_manutencao === "Preventiva" && diaCalendario(pedido.data_prevista);
    for (const peca of cadastro.filter((p) => daqui.has(p.id))) {
      const { id, status: situacao, funcionario_id } = peca;
      const mudancas = [
        situacao === "Em Manutenção" &&
          !presas.has(id) && { status: funcionario_id ? "Em Uso" : "Disponível" },
        feita && { ultima_manutencao: data_manutencao },
        // por último e sozinha: a data da última manutenção faz o banco calcular outra próxima
        feita && proxima_manutencao_prevista && { proxima_manutencao: proxima_manutencao_prevista },
        // reprovada: a data que este pedido marcou na peça para de cobrar
        !feita &&
          marcou &&
          marcou === diaCalendario(peca.proxima_manutencao) && { proxima_manutencao: null },
      ];
      lista.push(
        ...mudancas.filter(Boolean).map((mudanca) => ({ tabela: "ferramenta", id, dados: mudanca }))
      );
    }
  }
  await gravar(lista);
}

/** O próximo código: FER-007-3 depois de FER-007-2, ou um número novo para ferramenta que ainda não existe. */
export function proximoCodigo(lista, tipo, descricao) {
  const maior = (inicio) =>
    Math.max(
      0,
      ...lista
        .filter((f) => f.codigo?.startsWith(inicio))
        .map((f) => parseInt(f.codigo.slice(inicio.length)) || 0)
    );
  const nome = descricao.toLowerCase();
  const igual = lista.find((f) => f.codigo && f.descricao?.toLowerCase() === nome);
  if (igual) {
    const base = `${igual.codigo.split("-").slice(0, 2).join("-")}-`;
    return base + (maior(base) + 1);
  }
  const prefixo = tipo === "EPI" ? "EPI-" : "FER-";
  return `${prefixo}${String(maior(prefixo) + 1).padStart(3, "0")}-1`;
}

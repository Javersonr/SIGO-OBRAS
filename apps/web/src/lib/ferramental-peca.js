/**
 * O que as telas do Ferramental gravam na peça. A tabela `ferramenta` não guarda o código do caminhão: quem diz em que
 * caminhão a peça está é a placa, em `localizacao`.
 */
import { normalizarTexto } from "@/lib/busca";

export function estaNoCaminhao(peca, caminhao) {
  const placa = normalizarTexto(caminhao?.placa);
  return placa !== "" && normalizarTexto(peca.localizacao).includes(placa);
}

/** O lugar é um caminhão, mesmo o que já saiu do cadastro ou teve a placa corrigida nele. */
export const lugarComPlaca = (lugar) => /\b[a-z]{3}[- ]?\d[a-z\d]\d{2}\b/i.test(lugar);

/** Livre para entregar: disponível, sem dono e fora de caminhão. */
export const estaLivre = (peca, caminhoes) =>
  peca.status === "Disponível" &&
  !peca.funcionario_id &&
  !lugarComPlaca(peca.localizacao) &&
  !caminhoes.some((caminhao) => estaNoCaminhao(peca, caminhao));

/** Não está no conserto, danificada, inativa nem na sucata. */
export const daParaUsar = ({ status }) => status === "Disponível" || status === "Em Uso";

/** Quantas a linha tem. Zero no cadastro, mas com a peça ali na mão, conta como uma. */
export const unidades = (peca) => Math.max(1, peca.quantidade_estoque ?? 1);

export const somarUnidades = (pecas) => pecas.reduce((soma, peca) => soma + unidades(peca), 0);

export const somarValor = (pecas) =>
  pecas.reduce((soma, peca) => soma + (peca.valor_unitario || 0) * unidades(peca), 0);

/** Os itens do pedido que ficam sem peça: a que estava marcada já saiu, ou não dá para todos. */
export function semPeca(itens, livres) {
  const restam = new Map(livres.map((peca) => [peca.id, unidades(peca)]));
  return itens.filter(({ ferramenta_id, quantidade }) => {
    const resta = restam.get(ferramenta_id) ?? 0;
    if (resta < quantidade) return true;
    restam.set(ferramenta_id, resta - quantidade);
    return false;
  });
}

/** O cadastro sem o que é só daquela linha: serve para copiar uma peça e para separar um lote. */
export const cadastroDe = ({
  id,
  created_at,
  created_date,
  updated_at,
  updated_date,
  created_by,
  ...cadastro
}) => cadastro;

const SEM_DONO = { funcionario_id: null, funcionario_nome: null };

/** O que muda na peça depois da movimentação. Nulo: não muda nada. */
export function efeitoNaPeca(tipo, { funcionario_id, funcionario_nome, destino }) {
  switch (tipo) {
    case "Entrega para Funcionário":
    case "Empréstimo":
      return { status: "Em Uso", funcionario_id, funcionario_nome, localizacao: funcionario_nome };
    case "Devolução":
      return { status: "Disponível", ...SEM_DONO, localizacao: destino || "Almoxarifado" };
    case "Movimentação para Caminhão":
      return { status: "Em Uso", ...SEM_DONO, localizacao: destino };
    case "Manutenção":
      return { status: "Em Manutenção" };
    case "Baixa para Sucata":
      return { status: "Sucata", ...SEM_DONO, localizacao: destino };
    default:
      return null;
  }
}

/** O aviso de que o código já é de outra peça. O leitor de etiqueta não separa maiúscula de minúscula. */
export const codigoRepetido = (cadastro, codigo) => {
  const dona = cadastro.find((peca) => peca.codigo?.toLowerCase() === codigo.toLowerCase());
  return dona && `O código ${dona.codigo} já é de "${dona.descricao}". Escolha outro.`;
};

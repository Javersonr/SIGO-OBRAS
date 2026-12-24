// O que o funcionário declara ao assinar a ficha de EPI. Mora num lugar só: a ficha sai em três telas, e a prévia da
// função mostra a mesma.
import { formatarCpfCnpj } from "./ler-documento";

const PARA_ESCREVER = "____________________";
const ouLinha = (valor) => String(valor ?? "").trim() || PARA_ESCREVER;

/** O começo da declaração, sem o ponto final. `empresa`: a que está em uso. */
export function recebimentoDeEPI(empresa) {
  const nome = ouLinha(empresa?.razao_social?.trim() || empresa?.nome);
  const cnpj = ouLinha(formatarCpfCnpj(empresa?.cnpj));
  return (
    `Recebo da Empresa ${nome}, CNPJ nº ${cnpj}, para meu uso obrigatório os EPI's (equipamentos de proteção ` +
    "individual) constantes nesta ficha, os quais me obrigo a utilizar corretamente durante o tempo em que " +
    "permanecerem ao meu dispor"
  );
}

export const declaracaoDeEPI = (empresa) =>
  `${recebimentoDeEPI(empresa)}, observando as medidas gerais de disciplina e uso que integram a NR-06 - ` +
  "Equipamento de Proteção Individual - EPI's da portaria nº 3.214 de 08/junho/1978. Declaro saber também que " +
  "terei que devolvê-los no ato do meu desligamento da empresa.";

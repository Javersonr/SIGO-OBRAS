/**
 * Alíquotas do Lucro Presumido por atividade, conferidas em 28/12/2026.
 *
 * Só entra aqui número que está na lei federal e vale para qualquer empresa do regime. ISS, ICMS,
 * FAP e opção pela desoneração dependem do município, do estado ou do contador: ficam em AVISOS.
 *
 * O início da CBS mudou de 01/01 para 01/03/2027 por decisão do STF (ADIs 8.053 e 8.071,
 * 21/12/2026), que ainda depende do Plenário. Por isso tudo que vira nessa data é "provisoria".
 */
export const CONFERIDA_EM = "2026-12-28";
export const INICIO_CBS = "2027-03-01";
const FIM_PIS_COFINS = "2027-02-28";

export const ATIVIDADES = [
  { id: "servicos", nome: "Prestação de serviços em geral", irpj: 32, csll: 32, reducao: 0 },
  {
    id: "obra_material",
    nome: "Obra ou instalação elétrica com todos os materiais",
    irpj: 8,
    csll: 12,
    reducao: 50,
    conferirCbs: "A redução vale para serviço de construção (item 7.02 ou 7.05 da nota)",
  },
  {
    id: "obra_mao_de_obra",
    nome: "Obra ou instalação só com mão de obra ou parte do material",
    irpj: 32,
    csll: 32,
    reducao: 50,
    conferirCbs: "A redução vale para serviço de construção (item 7.02 ou 7.05 da nota)",
  },
  {
    id: "manutencao",
    nome: "Manutenção elétrica e de iluminação",
    irpj: 32,
    csll: 32,
    reducao: 0,
    conferirCbs: "Se a nota sair no item 7.05 pode haver redução de 50%; no 14.01 ou 14.06, não",
    irrf: 1,
  },
  { id: "industria", nome: "Indústria de luminárias", irpj: 8, csll: 12, reducao: 0, ipi: 9.75 },
  { id: "transporte_cargas", nome: "Transporte de cargas", irpj: 8, csll: 12, reducao: 0 },
  {
    id: "transporte_passageiros",
    nome: "Transporte de passageiros por fretamento",
    irpj: 16,
    csll: 12,
    reducao: 0,
  },
  { id: "locacao_imoveis", nome: "Locação de imóveis próprios", irpj: 32, csll: 32, reducao: 70 },
  {
    id: "locacao_bens",
    nome: "Locação de veículos e máquinas",
    irpj: 32,
    csll: 32,
    reducao: 0,
  },
  {
    id: "mao_de_obra",
    nome: "Locação ou cessão de mão de obra",
    irpj: 32,
    csll: 32,
    reducao: 0,
    irrf: 1,
  },
];

const quatro = (n) => Math.round(n * 10000) / 10000;

/** Linhas de uma atividade. `aliquota` é sempre o percentual sobre a receita. */
function linhasDaAtividade(a) {
  const linhas = [];
  const por = (imposto, faixa, aliquota, data_inicio, data_fim, situacao_legal, base_legal, obs) =>
    linhas.push({
      chave_tabela: `${a.id}:${imposto}:${faixa}:${data_inicio}`,
      atividade: a.id,
      imposto,
      aliquota: quatro(aliquota),
      data_inicio,
      data_fim,
      regime_aplicavel: "Lucro Presumido",
      situacao_legal,
      base_legal,
      observacoes: obs,
    });

  const excedente =
    "Só sobre a parte da receita acima de R$ 5 milhões no ano (R$ 1,25 milhão por trimestre)";
  por(
    "IRPJ",
    "normal",
    (a.irpj * 15) / 100,
    "2026-01-01",
    null,
    "confirmada",
    "Lei 9.249/1995, arts. 3º e 15",
    `15% sobre lucro presumido de ${a.irpj}% da receita. Há mais 10% sobre o lucro acima de R$ 60 mil no trimestre`
  );
  por(
    "IRPJ",
    "excedente",
    (a.irpj * 1.1 * 15) / 100,
    "2026-01-01",
    "2026-12-31",
    "confirmada",
    "LC 224/2025, art. 4º",
    `${excedente}: presunção com acréscimo de 10%`
  );
  por(
    "IRPJ",
    "excedente",
    (a.irpj * 1.2 * 15) / 100,
    "2027-01-01",
    null,
    "confirmada",
    "LC 224/2025, art. 4º, alterada pela LC 239/2026",
    `${excedente}: presunção com acréscimo de 20%`
  );
  por(
    "CSLL",
    "normal",
    (a.csll * 9) / 100,
    "2026-01-01",
    null,
    "confirmada",
    "Lei 7.689/1988, art. 3º; Lei 9.249/1995, art. 20",
    `9% sobre lucro presumido de ${a.csll}% da receita`
  );
  por(
    "CSLL",
    "excedente",
    (a.csll * 1.1 * 9) / 100,
    "2026-04-01",
    "2027-02-28",
    "confirmada",
    "LC 224/2025, art. 4º",
    `${excedente}: presunção com acréscimo de 10%`
  );
  por(
    "CSLL",
    "excedente",
    (a.csll * 1.2 * 9) / 100,
    "2027-03-01",
    null,
    "conferir",
    "LC 224/2025, art. 4º, alterada pela LC 239/2026",
    `${excedente}: presunção com acréscimo de 20%. A Receita ainda não disse como dividir o 1º trimestre de 2027`
  );

  por(
    "PIS",
    "normal",
    0.65,
    "2026-01-01",
    FIM_PIS_COFINS,
    "provisoria",
    "Lei 9.718/1998; STF, ADIs 8.053 e 8.071",
    "Acaba quando a CBS começar"
  );
  por(
    "COFINS",
    "normal",
    3,
    "2026-01-01",
    FIM_PIS_COFINS,
    "provisoria",
    "Lei 9.718/1998, art. 8º; STF, ADIs 8.053 e 8.071",
    "Acaba quando a CBS começar"
  );

  const sobra = (100 - a.reducao) / 100;
  const reducao = a.reducao ? `Com redução de ${a.reducao}%. ` : "";
  const situacao = a.conferirCbs ? "conferir" : "provisoria";
  const extra = a.conferirCbs ? ` ${a.conferirCbs}.` : "";
  const artigo = a.reducao ? "LC 214/2025, arts. 261, 344 e 347" : "LC 214/2025, arts. 344 e 347";
  por(
    "CBS",
    "normal",
    10.4 * sobra,
    INICIO_CBS,
    "2027-12-31",
    situacao,
    `${artigo}; Resolução do Senado 61/2026`,
    `${reducao}Dá direito a descontar o imposto das compras.${extra} A alíquota de 2028 ainda não foi fixada`
  );
  por(
    "IBS",
    "normal",
    0.1 * sobra,
    INICIO_CBS,
    "2028-12-31",
    situacao,
    artigo,
    `${reducao}Metade do estado e metade do município.${extra}`
  );

  if (a.ipi) {
    por(
      "IPI",
      "normal",
      a.ipi,
      "2026-01-01",
      FIM_PIS_COFINS,
      "conferir",
      "TIPI, posição 9405",
      "Luminária de LED. Luminária que não é LED (9405.19.90) paga 15%. A partir de março de 2027, a lista preliminar da Receita mantém 9,75% para luminária pública com refletor metálico: confirme o NCM de cada produto"
    );
  }
  if (a.irrf) {
    por(
      "IRRF",
      "normal",
      a.irrf,
      "2026-01-01",
      null,
      "conferir",
      "Retenção na fonte pelo cliente",
      "Descontado pelo cliente quando é empresa privada. Órgão público usa outra tabela"
    );
  }
  return linhas;
}

/** O que falta gravar para estas atividades, sem repetir o que já foi preenchido. */
export function aliquotasDaLei(atividades, jaGravadas = []) {
  const tem = new Set(jaGravadas.map((l) => l.chave_tabela).filter(Boolean));
  return ATIVIDADES.filter((a) => atividades.includes(a.id))
    .flatMap(linhasDaAtividade)
    .filter((l) => !tem.has(l.chave_tabela));
}

export const nomeDaAtividade = (id) => ATIVIDADES.find((a) => a.id === id)?.nome || id;

const OBRA = ["obra_material", "obra_mao_de_obra", "manutencao"];

/** Benefícios e exceções: `para` vazio = todas as atividades. */
export const BENEFICIOS = [
  {
    para: ["obra_material"],
    titulo: "Lucro presumido de 8% e 12%, em vez de 32%",
    condicao:
      "O contrato precisa ser de empreitada total, com todos os materiais incorporados à obra e provados em nota. Não vale para manutenção nem para concessão ou PPP.",
    base: "Soluções de Consulta Cosit 52/2022, 80/2025 e 199/2026",
  },
  {
    para: OBRA,
    titulo: "Pedir reequilíbrio dos contratos públicos em andamento",
    condicao:
      "O pedido é feito com o contrato em vigor e antes da prorrogação, com cálculo da carga real. O órgão tem 90 dias para decidir. Ele também pode baixar o preço se a carga cair.",
    base: "LC 214/2025, arts. 373 a 377",
  },
  {
    para: OBRA,
    titulo: "CBS e IBS com redução de 50% na construção",
    condicao:
      "Depende do item da nota: 7.02 e 7.05 têm a redução; 14.01 e 14.06, não. Defina o item de cada contrato antes de março de 2027.",
    base: "LC 214/2025, art. 261",
  },
  {
    para: [],
    titulo: "CBS menor na venda para prefeitura, estado e União",
    condicao:
      "Redutor de 39,7% em 2027 para administração direta, autarquias e fundações. Não vale para estatais. Falta ato oficial dizendo se soma com a redução da atividade.",
    base: "LC 214/2025, art. 472; Resolução do Senado 61/2026",
  },
  {
    para: ["industria"],
    titulo: "Crédito de 9,25% de CBS sobre o estoque",
    condicao:
      "Para quem estava no PIS e COFINS cumulativos. Exige inventário; a lei fala no estoque de 01/01/2027 e nenhum ato mudou essa data. Faça a contagem em 31/12/2026.",
    base: "LC 214/2025, art. 381",
  },
  {
    para: ["locacao_imoveis"],
    titulo: "Contrato antigo de aluguel pode pagar 3,65% no total",
    condicao:
      "Só contrato de prazo determinado assinado até 16/01/2025 e registrado no prazo. Em 2027 é pior que a regra normal (3,15%) e não dá crédito: faça a conta antes da primeira nota.",
    base: "LC 214/2025, art. 487",
  },
  {
    para: ["locacao_bens"],
    titulo: "Locação sem operador não paga ISS",
    condicao: "Se for com motorista ou operador, a regra não protege.",
    base: "Súmula Vinculante 31 do STF",
  },
  {
    para: ["transporte_cargas"],
    titulo: "Desconto de 20% do ICMS do frete",
    condicao:
      "É opção, vale para toda a empresa e impede usar outros créditos. Confirme no estado.",
    base: "Convênio ICMS 106/1996",
  },
  {
    para: [...OBRA, "transporte_cargas"],
    titulo: "Desoneração da folha",
    condicao:
      "Em 2027 a parte sobre a receita é 1,8% na construção e 0,6% no transporte de cargas, mais 15% sobre a folha. Vale para CNAE enquadrado; a opção é feita no pagamento de janeiro e não volta atrás no ano. Acaba em 2028.",
    base: "Lei 12.546/2011; Lei 14.973/2024",
  },
  {
    para: [...OBRA, "mao_de_obra"],
    titulo: "INSS retido de 11% sobre base menor",
    condicao:
      "Só se o material ou equipamento estiver no contrato e separado na nota. Sem isso, a retenção é sobre a nota inteira. Empreitada total não tem retenção.",
    base: "Lei 8.212/1991, art. 31; IN RFB 2.110/2022",
  },
];

export const AVISOS = [
  "ISS: cada município tem a sua alíquota, de 2% a 5%. Cadastre na aba ISS Municípios.",
  "ICMS: depende do estado e do produto. Cadastre na aba Regras NCM.",
  "Folha: 20% de INSS da empresa, mais RAT de 1% a 3% conforme o CNAE e a contribuição a terceiros. Confirme com o contador.",
  "O início da CBS em 01/03/2027 vem de decisão do STF que ainda depende do Plenário. A data pode mudar.",
];

export const beneficiosDas = (atividades) =>
  BENEFICIOS.filter((b) => b.para.length === 0 || b.para.some((p) => atividades.includes(p)));

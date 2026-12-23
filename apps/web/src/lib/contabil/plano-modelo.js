// Modelo de plano de contas para construtora / prestadora de serviços de obra.
// Ponto de partida: a empresa troca pelo plano do contador quando tiver.
// "funcao" marca as contas de apoio que o motor procura (ver partidas.js).

const S = "sintetica";
const A = "analitica";

// [codigo, nome, natureza, tipo, funcao?]
const LINHAS = [
  ["1", "ATIVO", "ativo", S],
  ["1.1", "Ativo Circulante", "ativo", S],
  ["1.1.1", "Disponibilidades", "ativo", S],
  ["1.1.1.01", "Caixa", "ativo", A],
  ["1.1.1.02", "Bancos conta movimento", "ativo", A],
  ["1.1.1.03", "Aplicações financeiras", "ativo", A],
  ["1.1.1.04", "Fundo fixo", "ativo", A],
  ["1.1.1.99", "Disponibilidades a classificar", "ativo", A, "disponivel_a_classificar"],
  ["1.1.2", "Créditos", "ativo", S],
  ["1.1.2.01", "Clientes a receber", "ativo", A, "clientes"],
  ["1.1.2.02", "Medições a faturar", "ativo", A],
  ["1.1.2.03", "Adiantamentos a fornecedores", "ativo", A],
  ["1.1.2.04", "Adiantamentos a empregados", "ativo", A],
  ["1.1.2.90", "Pagamentos pendentes de documentação", "ativo", A, "pendente_documentacao"],
  ["1.1.3", "Tributos a recuperar", "ativo", S],
  ["1.1.3.01", "INSS retido a compensar", "ativo", A, "inss_retido"],
  ["1.1.3.02", "IRRF retido a compensar", "ativo", A],
  ["1.1.3.03", "ISS retido a compensar", "ativo", A],
  ["1.1.3.04", "PIS, COFINS e CSLL retidos a compensar", "ativo", A],
  ["1.1.4", "Estoques", "ativo", S],
  ["1.1.4.01", "Materiais de obra", "ativo", A],
  ["1.2", "Ativo Não Circulante", "ativo", S],
  ["1.2.1", "Imobilizado", "ativo", S],
  ["1.2.1.01", "Veículos", "ativo", A],
  ["1.2.1.02", "Máquinas e equipamentos", "ativo", A],
  ["1.2.1.03", "Ferramentas", "ativo", A],
  ["1.2.1.04", "Móveis e utensílios", "ativo", A],
  ["1.2.1.05", "Computadores e periféricos", "ativo", A],
  ["1.2.1.90", "(-) Depreciação acumulada", "ativo", A],
  ["1.2.2", "Investimentos", "ativo", S],
  ["1.2.2.01", "Participações e outros investimentos", "ativo", A],

  ["2", "PASSIVO", "passivo", S],
  ["2.1", "Passivo Circulante", "passivo", S],
  ["2.1.1", "Fornecedores", "passivo", S],
  ["2.1.1.01", "Fornecedores a pagar", "passivo", A, "fornecedores"],
  ["2.1.2", "Obrigações trabalhistas", "passivo", S],
  ["2.1.2.01", "Salários a pagar", "passivo", A],
  ["2.1.2.02", "INSS a recolher", "passivo", A],
  ["2.1.2.03", "FGTS a recolher", "passivo", A],
  ["2.1.2.04", "Provisão de férias e 13º", "passivo", A],
  ["2.1.3", "Obrigações tributárias", "passivo", S],
  ["2.1.3.01", "PIS a recolher", "passivo", A],
  ["2.1.3.02", "COFINS a recolher", "passivo", A],
  ["2.1.3.03", "IRPJ a recolher", "passivo", A],
  ["2.1.3.04", "CSLL a recolher", "passivo", A],
  ["2.1.3.05", "ISS a recolher", "passivo", A],
  ["2.1.3.06", "Tributos retidos a recolher", "passivo", A],
  ["2.1.4", "Empréstimos e financiamentos", "passivo", S],
  ["2.1.4.01", "Empréstimos bancários", "passivo", A],
  ["2.1.5", "Outras obrigações", "passivo", S],
  ["2.1.5.01", "Adiantamentos de clientes", "passivo", A],
  ["2.1.5.02", "Lucros a distribuir", "passivo", A],
  ["2.1.5.90", "Recebimentos a identificar", "passivo", A, "recebimento_a_identificar"],
  ["2.2", "Passivo Não Circulante", "passivo", S],
  ["2.2.1", "Obrigações de longo prazo", "passivo", S],
  ["2.2.1.01", "Parcelamentos de tributos", "passivo", A],
  ["2.2.1.02", "Empréstimos de longo prazo", "passivo", A],

  ["3", "PATRIMÔNIO LÍQUIDO", "patrimonio_liquido", S],
  ["3.1", "Capital e reservas", "patrimonio_liquido", S],
  ["3.1.1.01", "Capital social", "patrimonio_liquido", A],
  ["3.1.1.02", "Reservas de lucros", "patrimonio_liquido", A],
  ["3.1.1.03", "Lucros ou prejuízos acumulados", "patrimonio_liquido", A],

  ["4", "RECEITAS", "receita", S],
  ["4.1", "Receita operacional", "receita", S],
  ["4.1.1.01", "Receita de obras com fornecimento de material", "receita", A],
  ["4.1.1.02", "Receita de serviços (só mão de obra)", "receita", A],
  ["4.1.1.03", "Receita de venda de materiais", "receita", A],
  ["4.2", "Outras receitas", "receita", S],
  ["4.2.1.01", "Receitas financeiras", "receita", A],
  ["4.2.1.02", "Outras receitas", "receita", A],
  ["4.9", "Receitas a classificar", "receita", S],
  ["4.9.9.99", "Receitas a classificar", "receita", A, "receita_a_classificar"],

  ["5", "CUSTOS E DESPESAS", "despesa", S],
  ["5.1", "Custos das obras", "despesa", S],
  ["5.1.1.01", "Materiais aplicados", "despesa", A],
  ["5.1.1.02", "Mão de obra direta", "despesa", A],
  ["5.1.1.03", "Encargos sobre mão de obra direta", "despesa", A],
  ["5.1.1.04", "Serviços de terceiros e subempreiteiros", "despesa", A],
  ["5.1.1.05", "Locação de máquinas e equipamentos", "despesa", A],
  ["5.1.1.06", "Combustíveis e manutenção de veículos", "despesa", A],
  ["5.1.1.07", "Viagens, hospedagem e alimentação em obra", "despesa", A],
  ["5.1.1.08", "EPI e segurança do trabalho", "despesa", A],
  ["5.2", "Despesas administrativas", "despesa", S],
  ["5.2.1.01", "Salários administrativos", "despesa", A],
  ["5.2.1.02", "Encargos administrativos", "despesa", A],
  ["5.2.1.03", "Pró-labore", "despesa", A],
  ["5.2.1.04", "Aluguel e condomínio", "despesa", A],
  ["5.2.1.05", "Energia, água, telefone e internet", "despesa", A],
  ["5.2.1.06", "Contabilidade, jurídico e consultorias", "despesa", A],
  ["5.2.1.07", "Sistemas e assinaturas", "despesa", A],
  ["5.2.1.08", "Material de escritório e consumo", "despesa", A],
  ["5.2.1.09", "Depreciação", "despesa", A],
  ["5.3", "Despesas tributárias", "despesa", S],
  ["5.3.1.01", "PIS e COFINS sobre faturamento", "despesa", A],
  ["5.3.1.02", "ISS sobre serviços", "despesa", A, "iss_retido"],
  ["5.3.1.03", "IRPJ e CSLL", "despesa", A],
  ["5.3.1.04", "Taxas, licenças e outros tributos", "despesa", A],
  ["5.4", "Despesas financeiras", "despesa", S],
  ["5.4.1.01", "Tarifas bancárias", "despesa", A],
  ["5.4.1.02", "Juros e multas", "despesa", A],
  ["5.9", "Despesas a classificar", "despesa", S],
  ["5.9.9.99", "Despesas a classificar", "despesa", A, "despesa_a_classificar"],
];

// Contas que só o sistema usa: ficam zeradas quando está tudo conferido.
// (Fornecedores e Clientes também têm função, mas são contas normais do balanço.)
export const CONTAS_TRANSITORIAS = [
  "pendente_documentacao",
  "despesa_a_classificar",
  "receita_a_classificar",
  "disponivel_a_classificar",
  "recebimento_a_identificar",
];
export const FUNCOES_OBRIGATORIAS = [...CONTAS_TRANSITORIAS, "fornecedores", "clientes"];

// A conta-pai é a de maior prefixo de código que exista na lista.
export function codigoDoPai(codigo, codigos) {
  const partes = String(codigo).split(".");
  for (let n = partes.length - 1; n >= 1; n--) {
    const candidato = partes.slice(0, n).join(".");
    if (codigos.has(candidato)) return candidato;
  }
  return null;
}

export function planoModeloConstrutora() {
  const codigos = new Set(LINHAS.map((l) => l[0]));
  return LINHAS.map(([codigo, nome, natureza, tipo, funcao]) => ({
    codigo,
    nome,
    natureza,
    tipo,
    funcao: funcao ?? null,
    codigo_pai: codigoDoPai(codigo, codigos),
  }));
}

// Confere um plano (modelo ou importado) antes de gravar.
export function validarPlano(contas) {
  const erros = [];
  const codigos = new Map();
  for (const c of contas) {
    if (!c.codigo || !c.nome) erros.push("Conta sem código ou sem nome");
    if (codigos.has(c.codigo)) erros.push(`Código repetido: ${c.codigo}`);
    codigos.set(c.codigo, c);
  }
  for (const c of contas) {
    const pai = c.codigo_pai ? codigos.get(c.codigo_pai) : null;
    if (c.codigo_pai && !pai) erros.push(`Conta ${c.codigo}: conta-pai ${c.codigo_pai} não existe`);
    if (pai && pai.tipo !== "sintetica")
      erros.push(`Conta ${c.codigo}: a conta-pai ${pai.codigo} precisa ser sintética`);
    if (pai && pai.natureza !== c.natureza)
      erros.push(`Conta ${c.codigo}: natureza diferente da conta-pai ${pai.codigo}`);
  }
  for (const funcao of CONTAS_TRANSITORIAS) {
    const achadas = contas.filter((c) => c.funcao === funcao);
    if (achadas.length !== 1)
      erros.push(`O plano precisa de exatamente uma conta de apoio "${funcao}"`);
    else if (achadas[0].tipo !== "analitica")
      erros.push(`Conta de apoio "${funcao}" precisa ser analítica`);
  }
  return erros;
}

// O que falta num plano já cadastrado. Plano que nasceu do modelo recebe todas as
// contas novas do modelo; plano do contador recebe só as contas transitórias, e
// Fornecedores/Clientes a pessoa aponta na tela (o contador já tem as dele).
export function contasQueFaltam(contas) {
  const modelo = planoModeloConstrutora();
  const porCodigo = new Map((contas || []).map((c) => [c.codigo, c]));
  const funcoes = new Set((contas || []).map((c) => c.funcao).filter(Boolean));
  const iguais = modelo.filter((m) => porCodigo.get(m.codigo)?.nome === m.nome).length;
  const veioDoModelo = iguais >= modelo.length * 0.6;

  const faltam = modelo.filter((m) => {
    const atual = porCodigo.get(m.codigo);
    const faltaFuncao = m.funcao && !funcoes.has(m.funcao);
    if (veioDoModelo) return !atual || (faltaFuncao && atual.nome === m.nome);
    return !atual && faltaFuncao && CONTAS_TRANSITORIAS.includes(m.funcao);
  });
  const disponiveis = new Set(faltam.map((c) => c.codigo));
  const lista = faltam.map((c) => {
    const pai = porCodigo.get(c.codigo_pai);
    const paiServe =
      disponiveis.has(c.codigo_pai) || (pai?.tipo === "sintetica" && pai.natureza === c.natureza);
    return {
      ...c,
      funcao: funcoes.has(c.funcao) ? null : c.funcao,
      codigo_pai: paiServe ? c.codigo_pai : null,
    };
  });

  // transitória cujo código o contador já usa em outra conta: ganha código próprio
  const incluidas = new Set(lista.map((c) => c.funcao));
  let n = 1;
  for (const m of modelo) {
    if (!CONTAS_TRANSITORIAS.includes(m.funcao)) continue;
    if (funcoes.has(m.funcao) || incluidas.has(m.funcao)) continue;
    while (porCodigo.has(`9.99.${String(n).padStart(2, "0")}`)) n++;
    lista.push({ ...m, codigo: `9.99.${String(n++).padStart(2, "0")}`, codigo_pai: null });
  }
  return lista;
}

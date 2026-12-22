// Balancete, DRE e balanço a partir das partidas.
// Cada partida chega com a data do lançamento: { conta_id, natureza, valor, data, centro_custo_id }.

import { centavos, reais } from "./dinheiro";

export const NATUREZAS = {
  ativo: "Ativo",
  passivo: "Passivo",
  patrimonio_liquido: "Patrimônio Líquido",
  receita: "Receita",
  despesa: "Despesa",
};

// Ativo e despesa aumentam a débito; as demais, a crédito.
export function naturezaDevedora(natureza) {
  return natureza === "ativo" || natureza === "despesa";
}

function porCodigo(a, b) {
  return String(a.codigo).localeCompare(String(b.codigo), "pt-BR", { numeric: true });
}

function nivelDe(conta, porId) {
  let nivel = 1;
  let atual = conta;
  const vistos = new Set();
  while (atual?.conta_pai_id && porId.has(atual.conta_pai_id) && !vistos.has(atual.id)) {
    vistos.add(atual.id);
    atual = porId.get(atual.conta_pai_id);
    nivel++;
  }
  return nivel;
}

// Saldos são guardados com sinal "devedor": débito soma, crédito subtrai.
// Sobe cada movimento para todas as contas-pai (sintéticas).
function acumular(contas, partidas, filtro) {
  const porId = new Map(contas.map((c) => [c.id, c]));
  const acum = new Map(contas.map((c) => [c.id, { anterior: 0, debitos: 0, creditos: 0 }]));

  for (const p of partidas || []) {
    const classe = filtro(p);
    if (!classe) continue;
    const v = centavos(p.valor);
    let conta = porId.get(p.conta_id);
    const vistos = new Set();
    while (conta && !vistos.has(conta.id)) {
      vistos.add(conta.id);
      const a = acum.get(conta.id);
      if (classe === "anterior") a.anterior += p.natureza === "D" ? v : -v;
      else if (p.natureza === "D") a.debitos += v;
      else a.creditos += v;
      conta = conta.conta_pai_id ? porId.get(conta.conta_pai_id) : null;
    }
  }
  return { porId, acum };
}

function apresentar(conta, saldoDevedor) {
  // Saldo "natural" positivo; invertido aparece negativo (ex.: banco estourado).
  return reais(naturezaDevedora(conta.natureza) ? saldoDevedor : -saldoDevedor);
}

export function balancete(contas, partidas, { inicio, fim }) {
  const { porId, acum } = acumular(contas, partidas, (p) => {
    const d = String(p.data).slice(0, 10);
    if (d > fim) return null;
    return d < inicio ? "anterior" : "periodo";
  });

  return [...contas]
    .sort(porCodigo)
    .map((conta) => {
      const a = acum.get(conta.id);
      const final = a.anterior + a.debitos - a.creditos;
      return {
        conta_id: conta.id,
        codigo: conta.codigo,
        nome: conta.nome,
        natureza: conta.natureza,
        tipo: conta.tipo,
        nivel: nivelDe(conta, porId),
        saldo_anterior: apresentar(conta, a.anterior),
        debitos: reais(a.debitos),
        creditos: reais(a.creditos),
        saldo_final: apresentar(conta, final),
      };
    })
    .filter(
      (l) => l.saldo_anterior !== 0 || l.debitos !== 0 || l.creditos !== 0 || l.saldo_final !== 0
    );
}

// Total de débitos e créditos das contas analíticas: tem de ser igual.
export function conferirBalancete(linhas) {
  let debitos = 0;
  let creditos = 0;
  for (const l of linhas) {
    if (l.tipo !== "analitica") continue;
    debitos += centavos(l.debitos);
    creditos += centavos(l.creditos);
  }
  return { debitos: reais(debitos), creditos: reais(creditos), confere: debitos === creditos };
}

export function dre(contas, partidas, { inicio, fim, centroCustoId = null, projetoId = null }) {
  const { porId, acum } = acumular(contas, partidas, (p) => {
    const d = String(p.data).slice(0, 10);
    if (d < inicio || d > fim) return null;
    if (centroCustoId && p.centro_custo_id !== centroCustoId) return null;
    if (projetoId && p.projeto_id !== projetoId) return null;
    return "periodo";
  });

  const grupo = (natureza) =>
    [...contas]
      .filter((c) => c.natureza === natureza)
      .sort(porCodigo)
      .map((conta) => {
        const a = acum.get(conta.id);
        return {
          conta_id: conta.id,
          codigo: conta.codigo,
          nome: conta.nome,
          tipo: conta.tipo,
          nivel: nivelDe(conta, porId),
          valor: apresentar(conta, a.debitos - a.creditos),
        };
      })
      .filter((l) => l.valor !== 0);

  const total = (linhas) =>
    linhas.filter((l) => l.tipo === "analitica").reduce((s, l) => s + centavos(l.valor), 0);

  const receitas = grupo("receita");
  const despesas = grupo("despesa");
  const totalReceitas = total(receitas);
  const totalDespesas = total(despesas);
  return {
    receitas,
    despesas,
    total_receitas: reais(totalReceitas),
    total_despesas: reais(totalDespesas),
    resultado: reais(totalReceitas - totalDespesas),
  };
}

// Balanço na data: ativo = passivo + patrimônio líquido + resultado ainda não
// transferido (receitas - despesas acumuladas até a data).
export function balanco(contas, partidas, { ate }) {
  const { porId, acum } = acumular(contas, partidas, (p) =>
    String(p.data).slice(0, 10) <= ate ? "periodo" : null
  );

  const grupo = (natureza) =>
    [...contas]
      .filter((c) => c.natureza === natureza)
      .sort(porCodigo)
      .map((conta) => {
        const a = acum.get(conta.id);
        return {
          conta_id: conta.id,
          codigo: conta.codigo,
          nome: conta.nome,
          tipo: conta.tipo,
          nivel: nivelDe(conta, porId),
          saldo: apresentar(conta, a.debitos - a.creditos),
        };
      })
      .filter((l) => l.saldo !== 0);

  const total = (linhas) =>
    linhas.filter((l) => l.tipo === "analitica").reduce((s, l) => s + centavos(l.saldo), 0);

  const ativo = grupo("ativo");
  const passivo = grupo("passivo");
  const patrimonioLiquido = grupo("patrimonio_liquido");
  const resultado = total(grupo("receita")) - total(grupo("despesa"));
  const totalAtivo = total(ativo);
  const totalPassivo = total(passivo);
  const totalPL = total(patrimonioLiquido);

  return {
    ativo,
    passivo,
    patrimonioLiquido,
    total_ativo: reais(totalAtivo),
    total_passivo: reais(totalPassivo),
    total_patrimonio_liquido: reais(totalPL),
    resultado: reais(resultado),
    confere: totalAtivo === totalPassivo + totalPL + resultado,
  };
}

// Razão de uma conta: movimento em ordem de data com saldo corrido.
export function razao(conta, partidas, { inicio, fim }) {
  let saldo = 0;
  const linhas = [];
  const ordenadas = [...(partidas || [])]
    .filter((p) => p.conta_id === conta.id && String(p.data).slice(0, 10) <= fim)
    .sort((a, b) => String(a.data).localeCompare(String(b.data)));
  for (const p of ordenadas) {
    const v = p.natureza === "D" ? centavos(p.valor) : -centavos(p.valor);
    if (String(p.data).slice(0, 10) < inicio) {
      saldo += v;
      continue;
    }
    saldo += v;
    linhas.push({ ...p, saldo: apresentar(conta, saldo) });
  }
  const anterior =
    saldo - linhas.reduce((s, l) => s + (l.natureza === "D" ? 1 : -1) * centavos(l.valor), 0);
  return {
    saldo_anterior: apresentar(conta, anterior),
    linhas,
    saldo_final: apresentar(conta, saldo),
  };
}

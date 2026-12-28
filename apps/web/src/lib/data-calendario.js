/**
 * Datas de CALENDÁRIO (sem hora): dia do diário, vencimento, admissão, prazo.
 *
 * `new Date("2026-12-21")` é lido como meia-noite UTC; no fuso do Brasil isso ainda é 20/12 às 21h, e a tela
 * mostrava o dia anterior (e o dia da semana, o mês e o "vencido" errados). Aqui a data sem hora vira MEIO-DIA
 * do próprio dia no fuso do aparelho.
 *
 * Também conta como data sem hora a meia-noite UTC exata ("2026-12-21T00:00:00+00:00"): é como uma coluna
 * `timestamptz` devolve o que veio de um <input type="date"> (ex.: `cotacao.data_limite`). Instantes com hora
 * (`created_at`, assinaturas) passam sem mudança.
 *
 * Para o dia de hoje use `hojeLocalISO` (nunca `toISOString().slice(0, 10)`, que é o dia em UTC).
 *
 * Para DD/MM/AAAA na tela use `formatarDataBR`, e para "já venceu?" use `estaVencido`, ambos de
 * `components/financeiro/utils.jsx`. Puro (sem DOM, sem sigoClient).
 */
const SEM_HORA = /^(\d{4})-(\d{2})-(\d{2})(?:[T ]00:00(?::00(?:\.0+)?)?(?:Z|[+-]00(?::?00)?))?$/;
const MS_POR_DIA = 24 * 60 * 60 * 1000;

/** Texto do banco, `Date` ou número → `Date` novo no dia certo; vazio ou inválido → null. */
export function lerData(valor) {
  if (valor === null || valor === undefined || valor === "") return null;
  const m = SEM_HORA.exec(String(valor));
  const data = m ? new Date(+m[1], +m[2] - 1, +m[3], 12) : new Date(valor);
  return Number.isNaN(data.getTime()) ? null : data;
}

/** O valor traz uma hora de verdade? (data sem hora não tem o que mostrar em "às HH:MM") */
export function temHora(valor) {
  return lerData(valor) !== null && !SEM_HORA.test(String(valor));
}

/** "AAAA-MM-DD" do valor no calendário do aparelho; vazio ou inválido → "". */
export function diaCalendario(valor) {
  const d = lerData(valor);
  if (!d) return "";
  const dois = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${dois(d.getMonth() + 1)}-${dois(d.getDate())}`;
}

/**
 * Hoje em "AAAA-MM-DD" no calendário do aparelho. `new Date().toISOString().slice(0, 10)` é o dia em UTC: das 21h
 * à meia-noite no Brasil ele já é o dia seguinte, e o formulário aberto à noite gravava a data de amanhã.
 */
export const hojeLocalISO = () => diaCalendario(new Date());

/** "AAAA-MM-DD" N dias depois (ou antes, se negativo) da data; sem data → "". */
export function somarDias(valor, dias) {
  const d = lerData(valor);
  if (!d) return "";
  d.setDate(d.getDate() + dias);
  return diaCalendario(d);
}

/** `toLocaleDateString("pt-BR", opcoes)` no dia certo: mês por extenso, dia da semana etc. */
export function dataPorExtenso(valor, opcoes) {
  const d = lerData(valor);
  return d ? d.toLocaleDateString("pt-BR", opcoes) : "-";
}

/** "segunda-feira" */
export const diaDaSemana = (valor) => dataPorExtenso(valor, { weekday: "long" });

/** Dias corridos de hoje até a data: 0 = hoje, negativo = já passou, null = sem data. */
export function diasAte(valor, hoje = new Date()) {
  const d = lerData(valor);
  if (!d) return null;
  const dia = (x) => Date.UTC(x.getFullYear(), x.getMonth(), x.getDate());
  return Math.round((dia(d) - dia(hoje)) / MS_POR_DIA);
}

/**
 * Está entre as datas de um filtro (valores de <input type="date">), com o primeiro e o último dia INTEIROS?
 * Com `new Date(fim)` o filtro "até 21/12" parava em 20/12. Lado vazio não limita.
 */
export function noPeriodo(valor, inicio, fim) {
  if (!inicio && !fim) return true;
  const dia = diaCalendario(valor);
  return !!dia && !(inicio && dia < inicio) && !(fim && dia > fim);
}

/**
 * Os seis meses dos gráficos do Painel, do mais antigo ao atual: [{ label: "jul.", mes: "2026-07" }, ...]. Recuar
 * o mês a partir do dia 31 pula os meses curtos (31/12 menos um mês cai em 01/12): aqui se parte do dia 1º.
 */
export const ultimosSeisMeses = (hoje = new Date()) =>
  [5, 4, 3, 2, 1, 0].map((atras) => {
    const dia1 = new Date(hoje.getFullYear(), hoje.getMonth() - atras, 1);
    return {
      label: dia1.toLocaleString("pt-BR", { month: "short" }),
      mes: diaCalendario(dia1).slice(0, 7),
    };
  });

/** Idade em anos completos; sem data de nascimento → 0. */
export function idadeEmAnos(nascimento, hoje = new Date()) {
  const nasc = lerData(nascimento);
  if (!nasc) return 0;
  const m = hoje.getMonth() - nasc.getMonth();
  const aindaNaoFez = m < 0 || (m === 0 && hoje.getDate() < nasc.getDate());
  return hoje.getFullYear() - nasc.getFullYear() - (aindaNaoFez ? 1 : 0);
}

import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  dataPorExtenso,
  diaCalendario,
  diaDaSemana,
  diasAte,
  hojeLocalISO,
  idadeEmAnos,
  lerData,
  noPeriodo,
  somarDias,
  temHora,
  ultimosSeisMeses,
} from "./data-calendario";

// O defeito só aparece em fuso a oeste de Greenwich, e o CI roda em UTC: o fuso é fixado aqui.
const fusoOriginal = process.env.TZ;
beforeAll(() => {
  process.env.TZ = "America/Sao_Paulo";
});
afterAll(() => {
  if (fusoOriginal === undefined) delete process.env.TZ;
  else process.env.TZ = fusoOriginal;
});

const MEIA_NOITE_UTC = "2026-12-21T00:00:00+00:00"; // <input type="date"> gravado em timestamptz

describe("fuso do teste", () => {
  it("reproduz o defeito: new Date de uma data sem hora cai no dia anterior", () => {
    expect(new Date("2026-12-21").getDate()).toBe(20);
  });
});

describe("lerData", () => {
  it("data sem hora fica no próprio dia, mês e ano", () => {
    const d = lerData("2026-12-01");
    expect([d.getFullYear(), d.getMonth() + 1, d.getDate()]).toEqual([2026, 12, 1]);
    expect(lerData("2027-01-01").getFullYear()).toBe(2027);
  });

  it("meia-noite UTC exata é data sem hora guardada em coluna timestamptz", () => {
    for (const valor of [MEIA_NOITE_UTC, "2026-12-21T00:00:00Z", "2026-12-21 00:00:00.000+00"]) {
      expect(lerData(valor).getDate(), valor).toBe(21);
    }
  });

  it("instante com hora não muda: 02h30 UTC é 23h30 do dia anterior no Brasil", () => {
    const iso = "2026-12-21T02:30:00.123+00:00";
    expect(lerData(iso).getTime()).toBe(new Date(iso).getTime());
    expect(lerData(iso).getDate()).toBe(20);
  });

  it("vazio ou inválido devolve null; Date passa direto", () => {
    for (const valor of [null, undefined, "", "sem data", new Date(NaN)]) {
      expect(lerData(valor), String(valor)).toBe(null);
    }
    const d = new Date(2026, 11, 21, 8);
    expect(lerData(d).getTime()).toBe(d.getTime());
  });

  it("mudar o resultado não altera o Date recebido", () => {
    const d = new Date(2026, 11, 21, 8);
    lerData(d).setFullYear(2030);
    expect(d.getFullYear()).toBe(2026);
  });
});

describe("diaCalendario", () => {
  it("devolve AAAA-MM-DD no calendário do aparelho", () => {
    expect(diaCalendario("2026-12-21")).toBe("2026-12-21");
    expect(diaCalendario(MEIA_NOITE_UTC)).toBe("2026-12-21");
    expect(diaCalendario("2026-12-21T02:30:00+00:00")).toBe("2026-12-20");
    expect(diaCalendario(null)).toBe("");
  });
});

describe("hojeLocalISO", () => {
  afterEach(() => vi.useRealTimers());

  it("à noite continua sendo hoje: das 21h à meia-noite o dia em UTC já é o seguinte", () => {
    vi.useFakeTimers();
    for (const [agora, dia] of [
      [new Date(2026, 11, 21, 0, 5), "2026-12-21"],
      [new Date(2026, 11, 21, 20, 59), "2026-12-21"],
      [new Date(2026, 11, 21, 22, 0), "2026-12-21"],
      [new Date(2026, 11, 31, 23, 59), "2026-12-31"], // em UTC já seria outro ano
    ]) {
      vi.setSystemTime(agora);
      expect(hojeLocalISO()).toBe(dia);
    }
    expect(new Date().toISOString().slice(0, 10)).toBe("2027-01-01"); // o defeito
  });
});

describe("temHora", () => {
  it("só é verdadeiro para instante de verdade", () => {
    expect(temHora("2026-12-21T15:10:00+00:00")).toBe(true);
    expect(temHora("2026-12-21")).toBe(false);
    expect(temHora(MEIA_NOITE_UTC)).toBe(false);
    expect(temHora(null)).toBe(false);
  });
});

describe("dataPorExtenso e diaDaSemana", () => {
  it("dia da semana é o da data gravada (21/12/2026 é segunda-feira)", () => {
    expect(diaDaSemana("2026-12-21")).toBe("segunda-feira");
    expect(diaDaSemana("2026-12-20")).toBe("domingo");
    expect(diaDaSemana(MEIA_NOITE_UTC)).toBe("segunda-feira");
  });

  it("mês por extenso não volta para o mês anterior no dia 1º", () => {
    const mes = { month: "long", year: "numeric" };
    expect(dataPorExtenso("2026-12-01", mes)).toBe("dezembro de 2026");
    expect(dataPorExtenso("2027-01-01", mes)).toBe("janeiro de 2027");
  });

  it("data completa com dia da semana", () => {
    expect(
      dataPorExtenso("2026-12-21", {
        weekday: "long",
        year: "numeric",
        month: "long",
        day: "numeric",
      })
    ).toBe("segunda-feira, 21 de dezembro de 2026");
  });

  it("vazio ou inválido vira traço, sem 'Invalid Date'", () => {
    expect(dataPorExtenso(null)).toBe("-");
    expect(dataPorExtenso("sem data")).toBe("-");
    expect(diaDaSemana("")).toBe("-");
  });
});

describe("diasAte", () => {
  const manha = new Date(2026, 11, 21, 8);
  const noite = new Date(2026, 11, 21, 23, 30); // já é dia 22 em UTC

  it("conta dias de calendário, a qualquer hora do dia", () => {
    for (const agora of [manha, noite]) {
      expect(diasAte("2026-12-21", agora)).toBe(0);
      expect(diasAte("2026-12-22", agora)).toBe(1);
      expect(diasAte("2026-12-20", agora)).toBe(-1);
      expect(diasAte("2027-01-20", agora)).toBe(30);
      expect(diasAte(MEIA_NOITE_UTC, agora)).toBe(0);
    }
  });

  it("sem data devolve null (não é zero dias)", () => {
    expect(diasAte(null, manha)).toBe(null);
    expect(diasAte("", manha)).toBe(null);
  });
});

describe("ultimosSeisMeses", () => {
  it("no dia 31 nenhum mês se repete nem some", () => {
    expect(ultimosSeisMeses(new Date(2026, 11, 31, 10)).map((m) => m.mes)).toEqual([
      "2026-07",
      "2026-08",
      "2026-09",
      "2026-10",
      "2026-11",
      "2026-12",
    ]);
  });

  it("atravessa o ano e traz o nome do mês para o gráfico", () => {
    const meses = ultimosSeisMeses(new Date(2027, 0, 5, 10));
    expect(meses[0]).toEqual({ label: "ago.", mes: "2026-08" });
    expect(meses.at(-1)).toEqual({ label: "jan.", mes: "2027-01" });
  });
});

describe("somarDias", () => {
  it("anda dias de calendário a partir da data gravada, sem perder um dia no fuso do Brasil", () => {
    expect(somarDias("2026-12-21", 3)).toBe("2026-12-24");
    expect(somarDias("2026-12-30", 2)).toBe("2027-01-01");
    expect(somarDias("2026-03-01", -1)).toBe("2026-02-28");
    expect(somarDias(MEIA_NOITE_UTC, 1)).toBe("2026-12-22");
    expect(somarDias("", 3)).toBe("");
  });
});

describe("noPeriodo", () => {
  it("inclui o primeiro e o último dia inteiros, no calendário do aparelho", () => {
    const noDia21 = ["2026-12-21T03:00:00+00:00", "2026-12-22T02:59:59+00:00", "2026-12-21"];
    for (const valor of noDia21)
      expect(noPeriodo(valor, "2026-12-21", "2026-12-21"), valor).toBe(true);
    expect(noPeriodo("2026-12-21T02:59:59+00:00", "2026-12-21", "")).toBe(false); // 23h59 de 20/12
    expect(noPeriodo("2026-12-22T03:00:00+00:00", "", "2026-12-21")).toBe(false); // 0h de 22/12
  });

  it("lado vazio não limita; registro sem data só passa sem filtro", () => {
    expect(noPeriodo("2026-12-21", "", "")).toBe(true);
    expect(noPeriodo(null, "", "")).toBe(true);
    expect(noPeriodo(null, "2026-12-21", "")).toBe(false);
    expect(noPeriodo(null, "", "2026-12-21")).toBe(false);
  });
});

describe("idadeEmAnos", () => {
  it("faz aniversário no próprio dia, não na véspera", () => {
    expect(idadeEmAnos("2019-12-21", new Date(2026, 11, 20, 12))).toBe(6);
    expect(idadeEmAnos("2019-12-21", new Date(2026, 11, 21, 0, 5))).toBe(7);
    expect(idadeEmAnos("", new Date(2026, 11, 21))).toBe(0);
  });
});

/**
 * Trava contra a volta do defeito: `new Date(coluna de data)` formatado, comparado com agora ou guardado para
 * ler dia/mês. Só passam os campos com hora de verdade (timestamptz) e o que já tem hora ou fuso explícito.
 */
describe("nenhuma tela lê data sem hora com new Date()", () => {
  const CAMPOS_COM_HORA = [
    "created_at",
    "created_date",
    "updated_at",
    "updated_date",
    "timestamp",
    "confirmada_em",
    "data_captura",
    "data_decisao",
    "data_execucao",
    "data_hora_assinatura",
    "data_resposta",
    "data_upload",
    "dataCriacao",
    "ultima_mensagem_data",
    "ultima_notificacao",
    "ultima_sincronizacao",
    "ultimo_uso",
    "ultimoSync",
  ];
  const raiz = fileURLToPath(new URL("..", import.meta.url));
  const arquivos = readdirSync(raiz, { recursive: true })
    .map((f) => String(f).replace(/\\/g, "/"))
    .filter((f) => /^(components|pages)\/.*\.jsx?$/.test(f) && !/\.test\./.test(f));

  // expressão de campo: diario.data, filtros.dataInicio, mov.data_movimentacao || mov.created_date...
  const CAMPO = String.raw`new Date\(\s*([\w$.?]+(?:\s*\|\|\s*[\w$.?]+)*)\s*\)`;
  const PADROES = [
    new RegExp(CAMPO + String.raw`\s*\.toLocale(?:Date|Time)?String\(([^)]*)`, "g"),
    new RegExp(String.raw`\bformat\(\s*` + CAMPO, "g"),
    new RegExp(CAMPO + String.raw`\s*[<>]=?\s*(?:new Date\(\)|hoje|agora|em\d+)`, "g"),
    new RegExp(CAMPO + String.raw`\s*-\s*(?:new Date\(\)|hoje|agora)`, "g"),
    // guardado para ler dia/mês: só campo de objeto (cópia de um Date já pronto não conta)
    new RegExp(
      String.raw`(?:const|let) \w+ = new Date\(\s*((?:\w+\??\.)+\w+(?:\s*\|\|\s*[\w$.?]+)*)\s*\)`,
      "g"
    ),
    /new Date\((\w+\.mes) \+ "-01"\)/g,
  ];
  const PARECE_DATA =
    /(data|dataAso|venc|validade|valido|proxim|ultim|aso_|competencia|\.mes$|^val$)/i;

  // Colunas timestamptz: o valor já vem com hora, e somar outra dá "Invalid Date" (erro no `format`).
  // `data_inspecao` é timestamptz em duas tabelas e date em outras duas: `formatarDataBR` lê as duas formas.
  const COLUNAS_TIMESTAMPTZ = [
    ...CAMPOS_COM_HORA,
    "data_solicitacao",
    "data_entrega",
    "data_inspecao",
    "data_conclusao",
    "dataConclusao",
    "data_movimentacao",
    "data_movimento",
    "data_limite",
  ];
  const linhaDe = (fonte, indice) => fonte.slice(0, indice).split("\n").length;

  it("ninguém soma hora a uma coluna que já tem hora", () => {
    const achados = [];
    for (const arquivo of arquivos) {
      const fonte = readFileSync(raiz + arquivo, "utf8");
      for (const m of fonte.matchAll(/\+\s*["'`]T\d\d:/g)) {
        // o que vem logo antes do "+": campo, ou (campo || outro campo)
        const antes = /[\w$.?|\s]+\)?\s*$/.exec(fonte.slice(Math.max(0, m.index - 120), m.index));
        const campos = (antes?.[0].match(/[\w$]+(?=\s*(?:\||\)|$))/g) || []).filter((c) =>
          COLUNAS_TIMESTAMPTZ.includes(c)
        );
        if (campos.length) achados.push(`${arquivo}:${linhaDe(fonte, m.index)} ${campos}`);
      }
    }
    expect(achados).toEqual([]);
  });

  it('data apagada vai como null: o banco recusa "" em coluna de data', () => {
    const vazia = /entities\.\w+\.(?:update|create)\([^;]*?\bdata_\w+: ""/g;
    const achados = [];
    for (const arquivo of arquivos) {
      const fonte = readFileSync(raiz + arquivo, "utf8");
      for (const m of fonte.matchAll(vazia)) achados.push(`${arquivo}:${linhaDe(fonte, m.index)}`);
    }
    expect(achados).toEqual([]);
  });

  it("ninguém corta toISOString() para achar o dia: isso é o dia em UTC, amanhã depois das 21h", () => {
    const achados = [];
    for (const arquivo of arquivos) {
      const fonte = readFileSync(raiz + arquivo, "utf8");
      for (const m of fonte.matchAll(/(\w+|\))\s*\.toISOString\(\)\s*\.(?:split|slice|substr)/g)) {
        // parseData recebe Date de planilha, que já vem em UTC
        if (arquivo === "components/financeiro/utils.jsx" && m[1] === "dataStr") continue;
        achados.push(`${arquivo}:${linhaDe(fonte, m.index)}`);
      }
    }
    expect(achados).toEqual([]);
  });

  it("a busca pelo padrão só encontra campos com hora", () => {
    expect(arquivos.length).toBeGreaterThan(300);
    const achados = [];
    for (const arquivo of arquivos) {
      const fonte = readFileSync(raiz + arquivo, "utf8");
      for (const padrao of PADROES) {
        for (const m of fonte.matchAll(padrao)) {
          if (/timeZone/.test(m[2] || "")) continue;
          const campos = m[1].split("||").map((c) => c.trim());
          const suspeito = campos.some(
            (c) => PARECE_DATA.test(c) && !CAMPOS_COM_HORA.includes(c.split(".").pop())
          );
          if (!suspeito) continue;
          achados.push(`${arquivo}:${linhaDe(fonte, m.index)} ${m[0].replace(/\s+/g, " ")}`);
        }
      }
    }
    expect(achados).toEqual([]);
  });
});

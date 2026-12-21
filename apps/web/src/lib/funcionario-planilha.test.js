import { describe, it, expect } from "vitest";
import * as XLSX from "xlsx";
import {
  COLUNAS,
  dataDaPlanilha,
  lerArquivoDeFuncionarios,
  lerLinhaDaPlanilha,
  lerPlanilhaDeFuncionarios,
  mapearColunas,
} from "./funcionario-planilha";

const CABECALHO_DO_MODELO = COLUNAS.map((c) => c.label);
const posicao = (key) => COLUNAS.findIndex((c) => c.key === key);

describe("mapearColunas", () => {
  it("com o cabeçalho do modelo, cada campo lê a própria coluna", () => {
    const mapa = mapearColunas(CABECALHO_DO_MODELO);
    for (const col of COLUNAS) {
      expect([col.key, mapa[col.key]]).toEqual([col.key, posicao(col.key)]);
    }
  });

  it("o caso real: a UF não lê a coluna do estado civil", () => {
    const mapa = mapearColunas(CABECALHO_DO_MODELO);
    expect(mapa.estado).toBe(posicao("estado"));
    expect(mapa.estado_civil).toBe(posicao("estado_civil"));
    expect(mapa.estado).not.toBe(mapa.estado_civil);
  });

  it("colunas fora de ordem são achadas pelo nome", () => {
    const invertido = [...CABECALHO_DO_MODELO].reverse();
    const mapa = mapearColunas(invertido);
    for (const col of COLUNAS) {
      expect([col.key, mapa[col.key]]).toEqual([col.key, COLUNAS.length - 1 - posicao(col.key)]);
    }
  });

  it("aceita o nome sem o parêntese, sem o asterisco, em maiúsculas e o nome do campo", () => {
    const mapa = mapearColunas([
      "CPF",
      "nome_completo",
      "Data de Admissão",
      "ESTADO CIVIL",
      "Estado",
    ]);
    expect(mapa.cpf).toBe(0);
    expect(mapa.nome_completo).toBe(1);
    expect(mapa.data_admissao).toBe(2);
    expect(mapa.estado_civil).toBe(3);
    expect(mapa.estado).toBe(4);
  });

  it("começo do nome: a coluna vai para o campo de nome mais comprido que cabe nela", () => {
    const mapa = mapearColunas(["CPF do funcionário", "Email pessoal", "Estado Civil:", "UF"]);
    expect(mapa.cpf).toBe(0);
    expect(mapa.email).toBe(1);
    expect(mapa.estado_civil).toBe(2); // e não a UF, que também começa com "estado"
    expect(mapa.estado).toBeUndefined();
    expect(mapa.nome_completo).toBeUndefined(); // a posição 0 já é do CPF
  });

  it("cabeçalho desconhecido cai na posição do modelo, e nenhuma coluna é lida por dois campos", () => {
    const mapa = mapearColunas(["Funcionário", "Documento", "Entrada"]);
    expect(mapa.nome_completo).toBe(0);
    expect(mapa.cpf).toBe(1);
    expect(mapa.data_admissao).toBe(2);
    expect(mapa.funcao_nome).toBeUndefined();

    const usadas = Object.values(mapearColunas(CABECALHO_DO_MODELO));
    expect(new Set(usadas).size).toBe(usadas.length);
  });
});

describe("dataDaPlanilha", () => {
  const celulaDeData = { celulaDeData: true };

  it("o caso real: data digitada no Excel é célula de data com número de série", () => {
    expect(dataDaPlanilha(45306, celulaDeData)).toBe("2024-01-15");
    expect(dataDaPlanilha(45306.75, celulaDeData)).toBe("2024-01-15"); // com hora
    expect(dataDaPlanilha(32994, celulaDeData)).toBe("1990-05-01");
    expect(dataDaPlanilha(45350, celulaDeData)).toBe("2024-02-28");
    expect(dataDaPlanilha(45351, celulaDeData)).toBe("2024-02-29");
  });

  it("pasta de trabalho no sistema de datas 1904 conta os dias de outro começo", () => {
    expect(dataDaPlanilha(43844, { celulaDeData: true, sistema1904: true })).toBe("2024-01-15");
  });

  it("número que não está em célula de data não vira data", () => {
    for (const v of [1985, 2024, 10190, 45306, 0, 5]) {
      expect([v, dataDaPlanilha(v)]).toEqual([v, null]);
    }
    for (const v of ["1985", "45306", "010190", "15012024"]) {
      expect([v, dataDaPlanilha(v)]).toEqual([v, null]);
      expect([v, dataDaPlanilha(v, celulaDeData)]).toEqual([v, null]); // texto nunca é série
    }
    expect(dataDaPlanilha(5, celulaDeData)).toBeNull(); // fora da faixa de datas reais
    expect(dataDaPlanilha(9999999, celulaDeData)).toBeNull();
    expect(dataDaPlanilha(NaN, celulaDeData)).toBeNull();
  });

  it("aceita dia/mês/ano e ano-mês-dia escritos como texto", () => {
    expect(dataDaPlanilha("15/01/2024")).toBe("2024-01-15");
    expect(dataDaPlanilha(" 5/1/2024 ")).toBe("2024-01-05");
    expect(dataDaPlanilha("15-01-2024")).toBe("2024-01-15");
    expect(dataDaPlanilha("15.01.2024")).toBe("2024-01-15");
    expect(dataDaPlanilha("2024-01-15")).toBe("2024-01-15");
    expect(dataDaPlanilha("2024-01-15T00:00:00.000Z")).toBe("2024-01-15");
    expect(dataDaPlanilha("2024-01-15 00:00:00")).toBe("2024-01-15");
    expect(dataDaPlanilha("29/02/2024")).toBe("2024-02-29"); // bissexto existe
  });

  it("texto que não é data não vira data", () => {
    for (const v of ["31/02/2024", "2024-02-30", "15/13/2024", "15/01/24", "abc", "", null]) {
      expect([v, dataDaPlanilha(v)]).toEqual([v, null]);
    }
  });
});

describe("lerLinhaDaPlanilha", () => {
  const mapa = mapearColunas(CABECALHO_DO_MODELO);
  const linhaCom = (valores) => {
    const row = COLUNAS.map(() => "");
    for (const [key, v] of Object.entries(valores)) row[posicao(key)] = v;
    return row;
  };

  it("monta o registro: célula vazia fica de fora, data e lista saem como o banco aceita", () => {
    const r = lerLinhaDaPlanilha(
      linhaCom({
        nome_completo: "  Fulano de Tal ",
        cpf: 12345678900,
        data_admissao: 45306,
        data_nascimento: "10/05/1990",
        estado_civil: "casado",
        estado: "MG",
        grau_instrucao: "ensino médio completo",
      }),
      mapa,
      2,
      { celulaDeData: (indice) => indice === posicao("data_admissao") }
    );
    expect(r.erros).toEqual([]);
    expect(r.linha).toEqual({
      nome_completo: "Fulano de Tal",
      cpf: "12345678900",
      data_admissao: "2024-01-15",
      data_nascimento: "1990-05-10",
      estado_civil: "Casado",
      estado: "MG",
      grau_instrucao: "Ensino Médio Completo",
    });
  });

  it("erros da prévia: obrigatórios, data que não é data e valor fora da lista", () => {
    const r = lerLinhaDaPlanilha(
      linhaCom({
        aso_vencimento: "mês que vem",
        data_nascimento: 1985, // só o ano, em célula comum
        raca_cor: "Morena",
        email: "a@b.c",
      }),
      mapa,
      9
    );
    expect(r.erros).toEqual([
      "Linha 9: Nome Completo é obrigatório.",
      "Linha 9: CPF é obrigatório.",
      'Linha 9: ASO Vencimento "mês que vem" não é uma data válida. Use DD/MM/AAAA.',
      'Linha 9: Data de Nascimento "1985" não é uma data válida. Use DD/MM/AAAA.',
      'Linha 9: Raça/cor "Morena" não está na lista. Use: Indígena, Branca, Negra, Amarela, Parda ou Outros.',
    ]);
  });
});

describe("lerArquivoDeFuncionarios: arquivo de verdade, lido como a janela lê", () => {
  // grava e lê de novo, para as células chegarem como chegam de um arquivo do Excel
  const abrir = (linhas, { primeiraCelula = "A1", sistema1904 = false } = {}) => {
    const ws = XLSX.utils.aoa_to_sheet([CABECALHO_DO_MODELO], { origin: primeiraCelula });
    const inicio = XLSX.utils.decode_cell(primeiraCelula);
    let ultima = inicio.r;
    linhas.forEach((celulas, i) => {
      for (const [key, cel] of Object.entries(celulas)) {
        const r = inicio.r + 1 + i;
        ws[XLSX.utils.encode_cell({ r, c: inicio.c + posicao(key) })] =
          typeof cel === "object" ? cel : { t: typeof cel === "number" ? "n" : "s", v: cel };
        ultima = Math.max(ultima, r);
      }
    });
    ws["!ref"] = XLSX.utils.encode_range({
      s: inicio,
      e: { r: ultima, c: inicio.c + COLUNAS.length - 1 },
    });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Funcionários");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Estado civil"]]), "Opções");
    if (sistema1904) wb.Workbook = { WBProps: { date1904: true } };
    return XLSX.write(wb, { type: "array", bookType: "xlsx" });
  };
  const dataDoExcel = (serie) => ({ t: "n", v: serie, z: "dd/mm/yyyy" });

  it("data digitada no Excel, UF na coluna certa e lista ajustada", () => {
    const r = lerArquivoDeFuncionarios(
      abrir([
        {
          nome_completo: "Fulano de Tal",
          cpf: "000.000.000-00",
          data_admissao: dataDoExcel(45306),
          estado_civil: "CASADO",
          estado: "MG",
        },
      ])
    );
    expect(r.erros).toEqual([]);
    expect(r.linhas).toEqual([
      {
        linha: 2,
        nome_completo: "Fulano de Tal",
        cpf: "000.000.000-00",
        data_admissao: "2024-01-15",
        estado_civil: "Casado",
        estado: "MG",
      },
    ]);
  });

  it("número comum em campo de data é erro, e a linha em branco não muda a numeração", () => {
    const r = lerArquivoDeFuncionarios(
      abrir([
        { nome_completo: "Um", cpf: "1", data_nascimento: dataDoExcel(32994) },
        {},
        { nome_completo: "Dois", cpf: "2", data_nascimento: 1985 },
      ])
    );
    expect(r.linhas.map((l) => [l.linha, l.nome_completo, l.data_nascimento])).toEqual([
      [2, "Um", "1990-05-01"],
      [4, "Dois", "1985"],
    ]);
    expect(r.erros).toEqual([
      'Linha 4: Data de Nascimento "1985" não é uma data válida. Use DD/MM/AAAA.',
    ]);
  });

  it("planilha que não começa em A1 e pasta no sistema de datas 1904", () => {
    const r = lerArquivoDeFuncionarios(
      abrir([{ nome_completo: "Três", cpf: "3", data_admissao: dataDoExcel(43844) }], {
        primeiraCelula: "B3",
        sistema1904: true,
      })
    );
    expect(r.erros).toEqual([]);
    expect(r.linhas).toEqual([
      { linha: 4, nome_completo: "Três", cpf: "3", data_admissao: "2024-01-15" },
    ]);
  });

  it("planilha vazia ou só com o cabeçalho", () => {
    const vazia = { linhas: [], erros: ["Planilha vazia ou sem dados além do cabeçalho."] };
    expect(lerArquivoDeFuncionarios(abrir([]))).toEqual(vazia);
    expect(lerPlanilhaDeFuncionarios({ SheetNames: [], Sheets: {} })).toEqual(vazia);
  });

  it("arquivo que é texto por dentro (CSV ou HTML salvo como .xls): a data não é adivinhada", () => {
    const esperado = [
      { linha: 2, nome_completo: "Um", cpf: "01234567890", data_admissao: "2024-01-05" },
      { linha: 3, nome_completo: "Dois", cpf: "2", data_admissao: "2024-01-15" },
    ];
    const csv =
      "Nome Completo *,CPF *,Data de Admissão (AAAA-MM-DD)\n" +
      "Um,01234567890,05/01/2024\nDois,2,2024-01-15\n";
    const html =
      "<html><body><table>" +
      "<tr><td>Nome Completo *</td><td>CPF *</td><td>Data de Admissão (AAAA-MM-DD)</td></tr>" +
      "<tr><td>Um</td><td>01234567890</td><td>05/01/2024</td></tr>" +
      "<tr><td>Dois</td><td>2</td><td>2024-01-15</td></tr>" +
      "</table></body></html>";
    for (const texto of [csv, html]) {
      const r = lerArquivoDeFuncionarios(new TextEncoder().encode(texto));
      expect(r.erros).toEqual([]);
      expect(r.linhas).toEqual(esperado);
    }
  });
});

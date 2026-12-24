import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { describe, expect, it } from "vitest";
import { folhaDoGuia } from "./guia-folha";

const oficiais = JSON.parse(
  readFileSync(
    new URL("../../../../../supabase/tests/campo/guias-oficiais.json", import.meta.url),
    "utf8"
  )
);

const cabecalho = (extra) => ({
  empresa: {
    razao_social: "Empresa Exemplo Ltda",
    cnpj: "11222333000181",
    endereco: "Avenida do Teste",
    numero: "100",
    complemento: "Galpão 2",
    bairro: "Centro",
    cidade: "Cidade Exemplo",
    estado: "MG",
  },
  caminhao: { placa: "AAA-1A11", ano: 2019, marca: "Marca X", modelo: "Modelo Y", locado: false },
  munck: { fabricante: "Guindastes Z", ano: 2018, serie: "G-001", capacidade: 12.5 },
  cesto: null,
  escada: { fabricante: "Escadas W", ano: 2020, serie: "E-002" },
  cabine: null,
  ...extra,
});
const guia = (extra) => ({
  id: "g1",
  caminhao: "Caminhão 1",
  mes: "2026-12-01",
  terminado: true,
  versao: 1,
  norma: "ET-VCTE-0832, revisão L",
  anexos: [10, 16],
  cabecalho: cabecalho(),
  por: "Pedro Operador",
  tecnico: "Téo Técnico",
  inicio: "2026-12-12T07:05:00-03:00",
  fim: "2026-12-12T07:42:00-03:00",
  itens: oficiais.map((o) => ({
    ...o,
    resposta: "conforme",
    origem: "pessoa",
    observacao: null,
    problema: null,
  })),
  ...extra,
});
/** A linha do item 1 do Anexo 10, com a resposta e o que mais se quer provar. */
const linha = (extra) =>
  folhaDoGuia(guia({ itens: [{ ...guia().itens[0], ...extra }] }), 10).linhas[0];
const problema = (extra) => ({
  id: "p1",
  titulo: "Soldas",
  texto: "Trinca",
  conserto: null,
  ...extra,
});
const rotulos = (folha) => folha.cabecalho.map((l) => l.map((c) => c.rotulo.replace("\n", " ")));
const valor = (folha, rotulo) =>
  folha.cabecalho.flat().find((c) => c.rotulo.replace("\n", " ").startsWith(rotulo)).valor;

describe("os itens da folha", () => {
  it.each([
    [10, 69],
    [16, 34],
  ])("o Anexo %i traz os %i itens dele, com o texto oficial e na ordem", (anexo, quantos) => {
    const { linhas } = folhaDoGuia(guia({ itens: [...guia().itens].reverse() }), anexo);
    expect(linhas).toHaveLength(quantos);
    expect(linhas.map((l) => l.item)).toEqual(
      oficiais.filter((o) => o.anexo === anexo).map((o) => o.texto)
    );
  });

  it("cada resposta vai para a coluna dela, e o item sem resposta fica em branco", () => {
    for (const resposta of ["conforme", "nao_conforme", "nao_se_aplica"])
      expect(linha({ resposta }).coluna).toBe(resposta);
    expect(linha({ resposta: "sem_resposta" })).toMatchObject({ coluna: null, observacao: "" });
  });

  it("caminhão sem munck só tem o Anexo 16, e pedir o 10 diz por quê", () => {
    const semMunck = guia({
      anexos: [16],
      cabecalho: cabecalho({ munck: null }),
      itens: guia().itens.filter((i) => i.anexo === 16),
    });
    expect(folhaDoGuia(semMunck, 16).linhas).toHaveLength(34);
    expect(() => folhaDoGuia(semMunck, 10)).toThrow(
      "Este guia não tem o Anexo 10: foi feito sem o munck na ficha."
    );
  });
});

describe("as observações", () => {
  it("levam o texto do laudo ou da data", () => {
    const texto = "Laudo de 10/03/2026, vale até 10/03/2027";
    expect(linha({ origem: "laudo", observacao: texto }).observacao).toBe(texto);
  });

  it("levam o defeito e, depois do conserto, a data, sem tirar o Não Conforme", () => {
    const ruim = { resposta: "nao_conforme", observacao: "Faz barulho" };
    expect(linha({ ...ruim, problema: problema() }).observacao).toBe("Faz barulho\nTrinca");
    const conserto = { dia: "2026-12-12", feito: "Trocou a peça" };
    expect(linha({ ...ruim, problema: problema({ conserto }) })).toMatchObject({
      coluna: "nao_conforme",
      observacao: "Faz barulho\nTrinca\nConsertado em 12/12/2026",
    });
  });

  it.each([
    ["Trinca na solda", "Trinca na solda"],
    ["Trinca na solda", "Soldas do munck: Trinca na solda"],
    ["Soldas do munck: Trinca na solda", "trinca na solda"],
    [null, "Trinca na solda"],
    ["Trinca na solda", null],
  ])("não dizem a mesma coisa duas vezes: %s e %s", (observacao, texto) => {
    const dito = linha({ resposta: "nao_conforme", observacao, problema: problema({ texto }) });
    expect(dito.observacao).not.toContain("\n");
    expect(dito.observacao).toMatch(/trinca na solda/i);
  });
});

describe("os campos do alto", () => {
  const comuns = [
    ["Empresa Avaliada:", "Data:"],
    ["Alameda / Avenida / Rodovia-KM / Rua:", "Número:", "Complemento:"],
  ];
  const veiculo = ["Placa Veículo:", "Ano Veículo:", "Marca Veículo:", "Modelo Veículo:"];

  it("são os da folha original, linha a linha", () => {
    const [anexo10, anexo16] = [10, 16].map((anexo) => rotulos(folhaDoGuia(guia(), anexo)));
    expect(anexo10).toEqual([
      ...comuns,
      ["Bairro:", "", "", "Cidade:", "UF:"],
      [...veiculo, expect.stringMatching(/^Veículo.*SIM Locado:.*NÃO$/)],
      [
        "Fabricante Guindauto:",
        "Ano Fabricação Guindauto:",
        "Capacidade (toneladas):",
        "Número Série Guindauto:",
      ],
    ]);
    expect(anexo16).toEqual([
      ...comuns,
      ["Bairro:", "Cidade:", "UF:"],
      [...veiculo, expect.stringMatching(/^Veículo.*SIM Locado:.*NÃO$/)],
      ...["Escada Veícular:", "Cabine Auxiliar:"].map((nome) => [
        `Fabricante ${nome}`,
        `Ano Fabricação ${nome}`,
        `Número Série ${nome}`,
      ]),
    ]);
  });

  it("enchem a largura da folha: 7 colunas em toda linha", () => {
    for (const anexo of [10, 16])
      for (const campos of folhaDoGuia(guia(), anexo).cabecalho)
        expect(campos.reduce((soma, c) => soma + c.colunas, 0)).toBe(7);
  });

  it("levam o que ficou guardado no guia", () => {
    const comCabine = guia({ cabecalho: cabecalho({ cabine: { fabricante: "Cabines V" } }) });
    const [anexo10, anexo16] = [10, 16].map((anexo) =>
      folhaDoGuia(comCabine, anexo).cabecalho.map((l) => l.map((c) => c.valor).join("|"))
    );
    const inicio = [
      "Empresa Exemplo Ltda\nCNPJ 11.222.333/0001-81|12/12/2026",
      "Avenida do Teste|100|Galpão 2",
    ];
    expect(anexo10).toEqual([
      ...inicio,
      "Centro|||Cidade Exemplo|MG",
      "AAA-1A11|2019|Marca X|Modelo Y|",
      "Guindastes Z|2018|12,5|G-001",
    ]);
    expect(anexo16).toEqual([
      ...inicio,
      "Centro|Cidade Exemplo|MG",
      "AAA-1A11|2019|Marca X|Modelo Y|",
      "Escadas W|2020|E-002",
      "Cabines V||",
    ]);
  });

  it.each([
    [12, "12"],
    [6.75, "6,75"],
    ["12 t", "12 t"],
    [null, ""],
  ])("a capacidade %s sai como %j", (capacidade, escrita) => {
    const folha = folhaDoGuia(guia({ cabecalho: cabecalho({ munck: { capacidade } }) }), 10);
    expect(valor(folha, "Capacidade")).toBe(escrita);
  });

  it("marcam SIM ou NÃO no veículo locado, e nada quando ninguém disse", () => {
    const locado = (sim) => {
      const caminhao = { ...cabecalho().caminhao, locado: sim };
      return rotulos(folhaDoGuia(guia({ cabecalho: cabecalho({ caminhao }) }), 16))[3][4];
    };
    expect(locado(true)).toMatch(/\( X \) SIM .*\( +\) NÃO/);
    expect(locado(false)).toMatch(/\( +\) SIM .*\( X \) NÃO/);
    expect(locado(null)).not.toContain("X");
  });

  it("a data é a do dia em que o guia acabou, em Brasília; sem acabar, a do começo", () => {
    const virada = guia({ inicio: "2026-12-30T12:00:00+00:00", fim: "2027-01-01T02:30:00+00:00" });
    expect(valor(folhaDoGuia(virada, 16), "Data")).toBe("31/12/2026");
    expect(valor(folhaDoGuia({ ...virada, fim: null }, 16), "Data")).toBe("30/12/2026");
  });

  it.each([
    ["sem cabeçalho", null],
    ["com as partes nulas", { empresa: null, caminhao: null, munck: null, escada: null }],
    [
      "com os campos nulos",
      { empresa: { razao_social: null }, caminhao: { placa: null }, munck: {} },
    ],
  ])("campo sem dado sai em branco: guia %s", (_, vazio) => {
    for (const anexo of [10, 16]) {
      const folha = folhaDoGuia(guia({ cabecalho: vazio }), anexo);
      const escritos = folha.cabecalho.flatMap((campos) => campos.map((c) => c.valor));
      expect(escritos.filter((v) => v !== "")).toEqual(["12/12/2026"]);
      expect(JSON.stringify(folha)).not.toMatch(/null|undefined|NaN|—/);
    }
  });
});

describe("o pé e o nome do arquivo", () => {
  it("dizem quem preencheu, quando, com que técnico, a norma e a versão", () => {
    expect(folhaDoGuia(guia(), 10).pe).toEqual([
      "Placa AAA-1A11 · Preenchido por Pedro Operador em 12/12/2026 às 7:42 · Técnico de segurança: Téo Técnico",
      "ET-VCTE-0832, revisão L · Versão 1",
    ]);
  });

  it("guia não terminado diz isso, e sem técnico não inventa um", () => {
    const [quem] = folhaDoGuia(guia({ terminado: false, fim: null, tecnico: null }), 16).pe;
    expect(quem).toBe(
      "Guia não terminado · Placa AAA-1A11 · Preenchido por Pedro Operador em 12/12/2026 às 7:05"
    );
  });

  it("o arquivo leva o anexo, a placa e o mês", () => {
    expect(folhaDoGuia(guia(), 10).arquivo).toBe("anexo-10-AAA1A11-2026-12.pdf");
    expect(folhaDoGuia(guia({ cabecalho: null, mes: "2026-12" }), 16).arquivo).toBe(
      "anexo-16-caminhao-2026-12.pdf"
    );
  });
});

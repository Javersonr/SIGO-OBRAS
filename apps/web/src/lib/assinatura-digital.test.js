import { describe, expect, it } from "vitest";
import {
  ALTURA_CARIMBO,
  assinaturasMarcadas,
  LARGURA_MINIMA_CARIMBO,
  LARGURA_CARIMBO,
  linhasDaJanela,
  localizarAssinaturas,
  normalizarTexto,
  pedidoDeAssinatura,
  podeAssinarDigital,
  retanguloDoCarimbo,
  seloDaValidade,
  trechosDaPagina,
  validarArquivoCertificado,
} from "./assinatura-digital";

const A4 = { x0: 0, y0: 0, largura: 595.28, altura: 841.89 };
const item = (texto, x, y, largura, altura = 10) => ({ texto, x, y, largura, altura });

/** Página parecida com a declaração do SIGO: nome no parágrafo e no bloco de assinatura. */
function declaracao(numero = 1) {
  return {
    numero,
    ...A4,
    itens: [
      item("DECLARAÇÃO DE QUE NÃO EMPREGA MENOR", 150, 700, 300, 13),
      item(
        "Empresa Teste, por intermédio de sua representante legal, Fulana de Tal Teste,",
        71,
        650,
        450,
        11
      ),
      item(
        "inscrita no CPF sob o nº 123.456.789-09, DECLARA, sob as penas da lei,",
        71,
        635,
        430,
        11
      ),
      item("Cidade/MG, 15 de dezembro de 2026.", 71, 560, 200, 11),
      item("FULANA DE TAL TESTE", 245, 442, 105, 10),
      item("Sócia-administradora", 250, 428, 95, 10),
      item("CPF: 123.456.789-09", 252, 414, 92, 10),
    ],
  };
}

const FULANA = { id: "c1", titular_nome: "Fulana de Tal Teste", titular_cpf: "123.456.789-09" };

describe("normalizarTexto", () => {
  it("tira acento, põe em maiúsculas e junta espaços", () => {
    expect(normalizarTexto("  Conceição   da  Silva, ")).toBe("CONCEICAO DA SILVA");
  });
});

describe("trechosDaPagina", () => {
  it("junta pedaços da mesma linha e separa blocos lado a lado", () => {
    const t = trechosDaPagina([
      item("JOSÉ", 60, 300, 25),
      item("ENGENHEIRO", 88, 300, 60),
      item("MARIA", 360, 300, 30),
      item("SÓCIA", 394, 300, 32),
      item("linha de baixo", 60, 286, 70),
    ]);
    expect(t.map((x) => x.texto)).toEqual(["JOSÉ ENGENHEIRO", "MARIA SÓCIA", "linha de baixo"]);
    expect(t[0]).toMatchObject({ x0: 60, x1: 148, y: 300 });
  });

  it("letra a letra (sem espaço entre os pedaços) vira palavra", () => {
    const t = trechosDaPagina([
      item("A", 10, 100, 7),
      item("N", 17, 100, 7),
      item("A", 24, 100, 7),
    ]);
    expect(t[0].texto).toBe("ANA");
  });

  it("ignora texto vazio e coordenada inválida", () => {
    expect(trechosDaPagina([item("  ", 1, 1, 1), { texto: "x", x: NaN, y: 1 }])).toEqual([]);
  });
});

describe("retanguloDoCarimbo", () => {
  it("centraliza e mantém dentro da página", () => {
    expect(retanguloDoCarimbo(297.5, 458, A4)).toEqual([202.5, 458, 392.5, 502]);
    expect(retanguloDoCarimbo(10, 830, A4)).toEqual([4, 793.89, 194, 837.89]);
  });
});

describe("localizarAssinaturas", () => {
  it("acha o nome no bloco (e não no parágrafo) e põe o carimbo acima dele", () => {
    const r = localizarAssinaturas([declaracao()], [FULANA]);
    expect(r.c1.por).toBe("nome");
    expect(r.c1.pagina).toBe(1);
    const [x1, y1, x2, y2] = r.c1.rect;
    expect((x1 + x2) / 2).toBeCloseTo(297.5, 1);
    expect(y1).toBeCloseTo(458, 1);
    expect(x2 - x1).toBe(LARGURA_CARIMBO);
    expect(y2 - y1).toBe(ALTURA_CARIMBO);
  });

  it("vale o último bloco do documento", () => {
    const r = localizarAssinaturas([declaracao(1), declaracao(2)], [FULANA]);
    expect(r.c1.pagina).toBe(2);
  });

  it("nome em parágrafo longo não conta; sem bloco nem CPF, não acha", () => {
    const pagina = {
      numero: 1,
      ...A4,
      itens: [
        item(
          "por intermédio de sua representante legal, Fulana de Tal Teste, DECLARA",
          71,
          650,
          450
        ),
      ],
    };
    expect(localizarAssinaturas([pagina], [FULANA]).c1).toBeNull();
  });

  it("sem o nome no bloco, acha pelo CPF e sobe duas linhas", () => {
    const pagina = {
      numero: 1,
      ...A4,
      itens: [item("F. DE TAL", 270, 442, 50), item("CPF: 123.456.789-09", 252, 414, 92)],
    };
    const r = localizarAssinaturas([pagina], [FULANA]);
    expect(r.c1.por).toBe("cpf");
    expect(r.c1.rect[1]).toBeCloseTo(414 + 46, 1);
  });

  it("dois assinantes lado a lado: cada um no seu bloco", () => {
    const pagina = {
      numero: 1,
      ...A4,
      itens: [item("CICLANO ENGENHEIRO", 80, 300, 110), item("FULANA DE TAL TESTE", 380, 300, 105)],
    };
    const r = localizarAssinaturas(
      [pagina],
      [FULANA, { id: "c2", titular_nome: "Ciclano Engenheiro" }]
    );
    expect((r.c2.rect[0] + r.c2.rect[2]) / 2).toBeCloseTo(135, 0);
    expect((r.c1.rect[0] + r.c1.rect[2]) / 2).toBeCloseTo(432.5, 0);
  });

  it("três blocos lado a lado: os carimbos estreitam e não se cobrem", () => {
    const pagina = {
      numero: 1,
      ...A4,
      itens: [
        item("ANA PRIMEIRA", 95, 300, 75),
        item("BIA SEGUNDA", 262, 300, 70),
        item("CIDA TERCEIRA", 425, 300, 80),
      ],
    };
    const r = localizarAssinaturas(
      [pagina],
      [
        { id: "a", titular_nome: "Ana Primeira" },
        { id: "b", titular_nome: "Bia Segunda" },
        { id: "c", titular_nome: "Cida Terceira" },
      ]
    );
    const rs = ["a", "b", "c"].map((k) => r[k].rect);
    const cruza = (x, y) => x[0] < y[2] && y[0] < x[2] && x[1] < y[3] && y[1] < x[3];
    expect(cruza(rs[0], rs[1]) || cruza(rs[1], rs[2]) || cruza(rs[0], rs[2])).toBe(false);
    for (const x of rs) {
      expect(x[2] - x[0]).toBeGreaterThanOrEqual(LARGURA_MINIMA_CARIMBO);
      expect(x[2] - x[0]).toBeLessThan(LARGURA_CARIMBO);
    }
    expect(Object.keys(r.a)).toEqual(["pagina", "rect", "por"]);
  });

  it("um bloco só: carimbo na largura cheia", () => {
    const r = localizarAssinaturas([declaracao()], [FULANA]);
    expect(r.c1.rect[2] - r.c1.rect[0]).toBe(LARGURA_CARIMBO);
  });

  it("aceita cargo curto junto do nome na mesma linha", () => {
    const pagina = {
      numero: 1,
      ...A4,
      itens: [item("Fulana de Tal Teste - Sócia", 200, 300, 150)],
    };
    expect(localizarAssinaturas([pagina], [FULANA]).c1?.por).toBe("nome");
  });
});

describe("podeAssinarDigital", () => {
  it("PDF guardado no SIGO sim; link, Excel e URL de fora não", () => {
    expect(podeAssinarDigital({ nome: "Declaração.pdf", url: "anexos-oportunidade/e/x.pdf" })).toBe(
      true
    );
    expect(
      podeAssinarDigital({ nome: "doc", url: "anexos-oportunidade/e/x", tipo: "application/pdf" })
    ).toBe(true);
    expect(
      podeAssinarDigital({ nome: "Pasta", url: "https://drive.google.com/x.pdf", tipo: "link" })
    ).toBe(false);
    expect(podeAssinarDigital({ nome: "edital.pdf", url: "https://site.gov.br/edital.pdf" })).toBe(
      false
    );
    expect(podeAssinarDigital({ nome: "planilha.xlsx", url: "anexos-oportunidade/e/p.xlsx" })).toBe(
      false
    );
    expect(podeAssinarDigital(null)).toBe(false);
  });
});

describe("linhasDaJanela e pedidoDeAssinatura", () => {
  const certs = [
    { id: "a", posso_usar: true, situacao: "valido" },
    { id: "b", posso_usar: true, situacao: "vence_logo" },
    { id: "c", posso_usar: false, situacao: "valido" },
    { id: "d", posso_usar: true, situacao: "vencido" },
  ];
  const achados = { a: { pagina: 2, rect: [1, 2, 3, 4], por: "nome" }, b: null, c: null, d: null };

  it("estados e marcação inicial", () => {
    const l = linhasDaJanela(certs, achados);
    expect(l.map((x) => x.estado)).toEqual(["achado", "nao_achado", "sem_autorizacao", "vencido"]);
    expect(l.map((x) => x.marcadoInicial)).toEqual([true, false, false, false]);
  });

  it("marcadas só as que podem assinar; o não achado vai sem posição", () => {
    const l = linhasDaJanela(certs, achados);
    expect(assinaturasMarcadas(l, new Set(["a", "b", "c", "d"]))).toEqual([
      { certificado_id: "a", pagina: 2, rect: [1, 2, 3, 4] },
      { certificado_id: "b", pagina: null, rect: null },
    ]);
  });

  it("pedido de UMA assinatura com o hash do PDF lido", () => {
    expect(pedidoDeAssinatura("arq", "ab", { certificado_id: "a", pagina: 2, rect: null })).toEqual(
      {
        acao: "assinar",
        arquivo_id: "arq",
        sha256: "ab",
        assinaturas: [{ certificado_id: "a", pagina: 2, rect: null }],
      }
    );
  });

  it("dois certificados no mesmo bloco: só o primeiro vem marcado", () => {
    const mesmo = { pagina: 1, rect: [10, 10, 200, 54], por: "nome" };
    const l = linhasDaJanela(
      [
        { id: "cpf", posso_usar: true, situacao: "valido" },
        { id: "cnpj", posso_usar: true, situacao: "valido" },
      ],
      { cpf: mesmo, cnpj: { ...mesmo } }
    );
    expect(l.map((x) => [x.estado, x.marcadoInicial])).toEqual([
      ["achado", true],
      ["achado", false],
    ]);
  });
});

describe("seloDaValidade", () => {
  it("vencido, vence logo e válido", () => {
    expect(seloDaValidade({ situacao: "vencido", valido_ate: "2026-01-10T12:00:00Z" })).toEqual({
      texto: "vencido em 10/01/2026",
      cor: "red",
    });
    expect(seloDaValidade({ situacao: "vence_logo", dias_para_vencer: 1 }).texto).toBe(
      "vence em 1 dia"
    );
    expect(seloDaValidade({ situacao: "vence_logo", dias_para_vencer: 0 }).texto).toBe(
      "vence hoje"
    );
    expect(seloDaValidade({ situacao: "valido", valido_ate: "2027-03-31T12:00:00Z" })).toEqual({
      texto: "válido até 31/03/2027",
      cor: "green",
    });
  });
});

describe("validarArquivoCertificado", () => {
  it("só .pfx/.p12 de até 100 KB", () => {
    expect(validarArquivoCertificado({ name: "cert.pfx", size: 5000 }).ok).toBe(true);
    expect(validarArquivoCertificado({ name: "cert.P12", size: 5000 }).ok).toBe(true);
    expect(validarArquivoCertificado({ name: "cert.cer", size: 5000 }).ok).toBe(false);
    expect(validarArquivoCertificado({ name: "cert.pfx", size: 0 }).ok).toBe(false);
    expect(validarArquivoCertificado({ name: "cert.pfx", size: 200 * 1024 }).ok).toBe(false);
    expect(validarArquivoCertificado(null).ok).toBe(false);
  });
});

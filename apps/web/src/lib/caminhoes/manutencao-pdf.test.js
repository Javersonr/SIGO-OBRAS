import { beforeEach, describe, expect, it, vi } from "vitest";
import { MSG_SEM_BIBLIOTECA_PDF } from "@/lib/certificado-ead-falhas";
import { logoParaPdf } from "@/lib/pdf-empresa";
import { baixarEnvio, baixarPendencias } from "./manutencao-pdf";

vi.mock("@/lib/pdf-empresa", () => ({ logoParaPdf: vi.fn() }));
// Anota onde caiu cada texto e cada risco, em mm; quem faz o papel continua sendo o jsPDF de verdade, sem gravar no disco.
const pdf = vi.hoisted(() => ({}));
vi.mock("jspdf", async (original) => {
  const real = await original();
  function JsPdfAnotado(...args) {
    const doc = new real.jsPDF(...args);
    const { text, line } = doc;
    const pagina = () => doc.getCurrentPageInfo().pageNumber;
    doc.text = (texto, x, y, opcoes = {}) => {
      const letra = doc.getFontSize() * 0.3528;
      const passo = letra * (opcoes.lineHeightFactor ?? 1.15);
      [texto].flat().forEach((linha, i) => {
        const largura = doc.getTextWidth(linha);
        const de = x - (opcoes.align === "right" ? largura : 0);
        const [alto, base] = [y + i * passo - letra * 0.72, y + i * passo + letra * 0.21];
        if (linha)
          pdf.textos.push({ texto: linha, pagina: pagina(), de, ate: de + largura, alto, base });
      });
      return text.call(doc, texto, x, y, opcoes);
    };
    doc.line = (x, y, ate, base, ...resto) => {
      pdf.riscos.push({ texto: "risco", pagina: pagina(), de: x, ate, alto: y, base });
      return line.call(doc, x, y, ate, base, ...resto);
    };
    doc.addImage = (...imagem) => {
      if (pdf.recusa) throw new Error("formato que o PDF não aceita");
      pdf.logos.push(imagem);
    };
    doc.save = (nome) => {
      pdf.arquivo = nome;
    };
    pdf.doc = doc;
    return doc;
  }
  return { ...real, jsPDF: JsPdfAnotado };
});
await import("jspdf"); // carregar demora: fica fora do tempo do primeiro teste

const empresa = {
  nome: "Exemplo",
  razao_social: "Empresa Exemplo Ltda",
  cnpj: "11222333000181",
  telefone: "1140001234",
};
const item = (extra) => ({
  id: "i1",
  pendencia_id: "f1",
  nome: "Lençol isolante",
  caminhao: "Caminhão 1",
  quantidade: 1,
  motivo: "Laudo vencido",
  serie: "0000512",
  vence: "02/01/2027",
  fora: 1,
  situacao: "fora",
  ...extra,
});
const itens = (n, extra) =>
  Array.from({ length: n }, (_, i) => item({ nome: `Ferramenta ${i + 1}`, ...extra }));
const envio = (extra) => ({
  numero: 3,
  tipo: "laboratorio",
  caminhao_id: null,
  caminhao: null,
  fornecedor: "Laboratório Exemplo",
  fornecedor_telefone: "11988880000",
  fornecedor_cnpj: "44555666000199",
  saiu_em: "2026-12-28",
  volta_prevista: "2027-01-10",
  observacao: null,
  por: "Fulana do Escritório",
  aberto: true,
  cancelado_em: null,
  itens: [item()],
  ...extra,
});

const naPagina = (n) => pdf.textos.filter((t) => t.pagina === n).map((t) => t.texto);
const escrito = () => pdf.textos.map((t) => t.texto);
const achar = (texto) => pdf.textos.find((t) => t.texto === texto);
const paginas = () => pdf.doc.getNumberOfPages();
/** O que foi escrito na linha do campo, embaixo do rótulo dele. */
const noCampo = (rotulo) => {
  const { de, base } = achar(rotulo);
  const risco = pdf.riscos.find((r) => Math.abs(r.de - de) < 0.1 && r.alto > base);
  const valor = pdf.textos.filter(
    (t) => Math.abs(t.de - de) < 0.1 && t.alto > base && t.base <= risco.alto
  );
  for (const { ate } of valor) expect(ate).toBeLessThanOrEqual(risco.ate + 0.1);
  return valor.map((t) => t.texto).join(" ");
};
/** Nada fora da margem, nada por cima de outro texto, nenhum risco atravessando uma palavra. */
const conferirFolhas = () => {
  const junta = (a, b) =>
    a.pagina === b.pagina &&
    a.de < b.ate - 0.05 &&
    b.de < a.ate - 0.05 &&
    a.alto < b.base - 0.05 &&
    b.alto < a.base - 0.05;
  const fora = pdf.textos.filter((t) => t.de < 13.9 || t.ate > 196.1 || t.alto < 9 || t.base > 288);
  const tudo = [...pdf.textos, ...pdf.riscos];
  const juntos = pdf.textos.flatMap((a, i) =>
    tudo.slice(i + 1).flatMap((b) => (junta(a, b) ? [`${a.texto} × ${b.texto}`] : []))
  );
  expect(fora).toEqual([]);
  expect(juntos).toEqual([]);
  expect(escrito().join("\n")).not.toMatch(/null|undefined|false|true|NaN|—/);
};

const COLUNAS = {
  laboratorio: [
    "Nº",
    "Ferramenta",
    "Quantas",
    "Nº de série no cadastro",
    "Vence em",
    "Conferido",
    "Observação",
  ],
  conserto: ["Nº", "Ferramenta", "Quantas", "Motivo", "Nº de série", "Conferido", "Observação"],
  oficina: ["Nº", "O que fazer", "Por quê", "O que foi feito e peças", "Valor", "Feito"],
};
/** Os textos seguidos, a partir do primeiro "Nº". */
const colunasDe = (textos, quantas) => {
  const comeco = textos.indexOf("Nº");
  return textos.slice(comeco, comeco + quantas);
};

beforeEach(() => {
  Object.assign(pdf, { doc: null, arquivo: null, textos: [], riscos: [], logos: [] });
  pdf.recusa = false;
  logoParaPdf.mockReset().mockResolvedValue(null);
});

describe("a lista do envio", () => {
  it("laboratório: a empresa e o número no alto, o fornecedor já escrito e as colunas do modelo", async () => {
    await baixarEnvio(envio(), empresa);
    const { pageSize } = pdf.doc.internal;
    expect([pageSize.getWidth(), pageSize.getHeight()].map(Math.round)).toEqual([210, 297]);
    expect(pdf.arquivo).toBe("envio-3-laboratorio.pdf");
    expect(escrito()).toEqual(
      expect.arrayContaining([
        "Empresa Exemplo Ltda",
        "CNPJ 11.222.333/0001-81 · (11) 4000-1234",
        "Envio nº 3",
        "Ferramentas enviadas para o laboratório",
        "Caminhão 1",
        "Página 1 de 1",
      ])
    );
    expect(noCampo("Laboratório")).toBe("Laboratório Exemplo");
    expect(noCampo("Telefone")).toBe("(11) 98888-0000");
    expect(noCampo("CNPJ")).toBe("44.555.666/0001-99");
    expect(noCampo("Entregue em")).toBe("28/12/2026");
    expect(noCampo("Volta prevista")).toBe("10/01/2027");
    expect(noCampo("Placa ou nota de quem levou")).toBe("");
    expect(colunasDe(escrito(), 11)).toEqual([
      ...COLUNAS.laboratorio,
      ...["1", "Lençol isolante", "1", "0000512"],
    ]);
    // quem mandou é nome de pessoa: não vai para fora
    expect(escrito().join(" ")).not.toContain("Fulana");
    conferirFolhas();
  });

  it("laboratório, pela lista de vencimentos: a Observação leva o número do laudo antigo, uma vez só", async () => {
    const daLista = (serie, motivo) =>
      item({ pendencia_id: null, cadastro_id: "k1", serie, motivo, aviso: undefined });
    const itens = [
      daLista("S-1", "Laudo 90180"),
      daLista("Laudo 90181", "Laudo 90181"), // sem número de série: já está na coluna ao lado
      daLista(null, null),
      item({ serie: "S-2", motivo: "Laudo vencido", aviso: "No cadastro são 4." }),
    ];
    await baixarEnvio(envio({ itens }), empresa);
    expect(escrito().filter((t) => /^(Laudo|No cadastro)/.test(t))).toEqual([
      "Laudo 90180",
      "Laudo 90181",
      "No cadastro são 4.",
    ]);
    conferirFolhas();
  });

  it("o que não tem fica com a linha em branco, para escrever", async () => {
    const vazio = { fornecedor_telefone: null, fornecedor_cnpj: "", volta_prevista: null };
    const semNumero = item({ serie: null, vence: null });
    await baixarEnvio(envio({ ...vazio, itens: [semNumero] }), { nome: "Exemplo" });
    for (const rotulo of ["Telefone", "CNPJ", "Volta prevista"]) expect(noCampo(rotulo)).toBe("");
    expect(escrito()).toContain("Exemplo");
    conferirFolhas();
  });

  it("CNPJ com letra sai como foi escrito, em maiúscula: o do fornecedor e o da empresa", async () => {
    // com 3 letras sobram 11 algarismos, e ele saía com os pontos de um CPF
    await baixarEnvio(envio({ fornecedor_cnpj: "44.abc.666/0001-99" }), {
      ...empresa,
      cnpj: "11.XYZ.333/0001-81",
    });
    expect(noCampo("CNPJ")).toBe("44.ABC.666/0001-99");
    expect(escrito()).toContain("CNPJ 11.XYZ.333/0001-81 · (11) 4000-1234");
    conferirFolhas();
  });

  it("a lista de 19 cabe numa folha só, com o total, as assinaturas e a volta", async () => {
    const quantas = [1, 3, 3, 3, 3, 1, 2, 1, 2, 1, 1, 1, 1, 1, 1, 10, 1, 1, 1];
    const serie = "0000512, 00000517, 0000529, 0000581";
    const lista = quantas.map((quantidade, i) =>
      item({ nome: `Ferramenta ${i + 1}`, quantidade, serie: quantidade === 3 ? serie : "0346" })
    );
    await baixarEnvio(envio({ itens: lista }), empresa);
    expect(paginas()).toBe(1);
    const fim = escrito().slice(escrito().indexOf("Total: 19 ferramentas, 38 peças"));
    expect(fim).toEqual([
      "Total: 19 ferramentas, 38 peças",
      "Quem recebe confere a quantidade e o número de cada linha e escreve em Observação o que for diferente.",
      ...["Entregue por", "Nome", "CPF ou RG", "Assinatura e data"],
      ...["Recebido e conferido por", "Nome", "CPF ou RG", "Assinatura e data"],
      ...["Na volta", "Voltou em", "Quantas peças", "Conferido por"],
      "Página 1 de 1",
    ]);
    conferirFolhas();
  });

  it("falta pouco para caber: aperta as linhas em vez de abrir outra folha só com a assinatura", async () => {
    await baixarEnvio(envio({ itens: itens(24) }), empresa);
    expect(paginas()).toBe(1);
    conferirFolhas();
    const nove = Array.from({ length: 9 }, (_, i) => item({ nome: `Defeito ${i + 1}` }));
    await baixarEnvio(envio({ tipo: "oficina", caminhao: "Caminhão 1", itens: nove }), empresa);
    expect(paginas()).toBe(1);
  });

  it("número de série não encolhe: quebra, no tamanho dos outros, e é igual para todos", async () => {
    const serie = "0000512, 0000529, 0000033";
    await baixarEnvio(envio({ itens: [item({ serie, quantidade: 3 }), item()] }), empresa);
    const [comeco, fim, outra] = pdf.textos.filter((t) => /^0000512|^0000033/.test(t.texto));
    expect([comeco.texto, fim.texto, outra.texto]).toEqual([
      "0000512, 0000529,",
      "0000033",
      "0000512",
    ]);
    const altura = ({ alto, base }) => base - alto;
    expect(altura(comeco)).toBeCloseTo(altura(outra));
  });

  it("nome comprido do fornecedor e o da empresa vão inteiros, em duas linhas", async () => {
    const fornecedor =
      "Indústria e Comércio de Equipamentos de Segurança e Ensaios Elétricos do Brasil Ltda";
    const razao_social =
      "Empresa Exemplo de Engenharia, Construções, Iluminação Pública e Serviços Elétricos de Baixa Tensão Ltda";
    logoParaPdf.mockResolvedValue({ dataUrl: "data:image/png;base64,AAAA", w: 800, h: 200 });
    await baixarEnvio(envio({ fornecedor }), { ...empresa, razao_social });
    expect(noCampo("Laboratório")).toBe(fornecedor);
    expect(escrito().join(" ")).toContain(razao_social);
    conferirFolhas();
  });

  it.each([20, 25, 30, 31, 32, 33, 60, 300])(
    "%i ferramentas: o alto e as colunas em cada folha, e a assinatura junto do total",
    async (n) => {
      await baixarEnvio(envio({ itens: itens(n) }), empresa);
      const total = paginas();
      for (let pagina = 1; pagina <= total; pagina++) {
        const textos = naPagina(pagina);
        expect(textos).toEqual(
          expect.arrayContaining([
            "Empresa Exemplo Ltda",
            "Envio nº 3",
            "Ferramentas enviadas para o laboratório",
            `Página ${pagina} de ${total}`,
          ])
        );
        expect(textos.join(" ")).toContain("Laboratório Exemplo");
        expect(colunasDe(textos, 7)).toEqual(COLUNAS.laboratorio);
      }
      const nomes = escrito().filter((t) => /^Ferramenta \d+$/.test(t));
      expect(nomes).toEqual(itens(n).map((i) => i.nome));
      const ultima = naPagina(total);
      expect(ultima.filter((t) => /^Ferramenta \d+$/.test(t)).length).toBeGreaterThanOrEqual(3);
      expect(ultima).toEqual(
        expect.arrayContaining([
          `Total: ${n} ferramentas, ${n} peças`,
          "Entregue por",
          "Conferido por",
        ])
      );
      conferirFolhas();
    }
  );

  it("de mais de um caminhão, o nome vai em cima das dele, e de novo na folha seguinte", async () => {
    const dois = [...itens(40), item({ nome: "Escada", caminhao: "Caminhão 2" })];
    await baixarEnvio(envio({ itens: [...dois, item({ caminhao: null })] }), empresa);
    expect(escrito()).toContain("De 2 caminhões");
    const donos = escrito().filter((t) => /^(Caminhão \d|Outras)$/.test(t));
    expect(donos).toEqual(["Caminhão 1", "Caminhão 1", "Caminhão 2", "Outras"]);
    conferirFolhas();
  });

  it("conserto: o motivo entra no lugar da validade", async () => {
    const quebrada = item({ nome: "Serrote de poda", motivo: "Quebrou o cabo", serie: "77" });
    await baixarEnvio(envio({ tipo: "conserto", itens: [quebrada] }), empresa);
    expect(pdf.arquivo).toBe("envio-3-conserto.pdf");
    expect(escrito()).toContain("Ferramentas enviadas para conserto");
    expect(noCampo("Fornecedor")).toBe("Laboratório Exemplo");
    expect(colunasDe(escrito(), 12)).toEqual([
      ...COLUNAS.conserto,
      ...["1", "Serrote de poda", "1", "Quebrou o cabo", "77"],
    ]);
    conferirFolhas();
  });

  it("oficina: consertar, com três linhas em branco, e depois as revisões e os laudos", async () => {
    const lista = [
      item({ nome: "Laudo do munck", motivo: "Falta o laudo" }),
      item({ nome: "Cintos de segurança", motivo: "Está faltando" }),
      item({ nome: "Freio duro", motivo: "Freio duro" }),
      item({ nome: "Troca de óleo e filtros", motivo: "Falta a troca" }),
    ];
    const oficina = { tipo: "oficina", caminhao: "Caminhão 1", caminhao_id: "c1", itens: lista };
    await baixarEnvio(envio({ ...oficina, observacao: "Buscar na sexta" }), empresa, {
      apelido: "Caminhão 1",
      placa: "AAA-1A11",
      km_atual: 123456,
    });
    expect(pdf.arquivo).toBe("envio-3-oficina.pdf");
    expect(escrito()).toContain("Caminhão 1, placa AAA-1A11, KM 123.456");
    expect(noCampo("Oficina")).toBe("Laboratório Exemplo");
    expect(noCampo("Entrou em")).toBe("28/12/2026");
    for (const rotulo of ["Valor combinado", "KM na entrada"]) expect(noCampo(rotulo)).toBe("");
    const comeco = escrito().indexOf("Consertar");
    expect(escrito().slice(comeco)).toEqual([
      "Consertar",
      ...COLUNAS.oficina,
      ...["1", "Cintos de segurança", "Está faltando", "2", "Freio duro", "3", "4", "5"],
      "Revisões e laudos",
      ...COLUNAS.oficina,
      ...["6", "Laudo do munck", "Falta o laudo", "7", "Troca de óleo e filtros", "Falta a troca"],
      "Observação: Buscar na sexta",
      "As linhas em branco são para o que a oficina achar a mais. Antes de fazer, avise e combine o valor.",
      ...["Entregue por", "Nome", "CPF ou RG", "Assinatura e data"],
      ...["Recebido e conferido por", "Nome", "CPF ou RG", "Assinatura e data"],
      ...["Na volta", "Voltou em", "KM", "Conferido por"],
      "Página 1 de 1",
    ]);
    conferirFolhas();
  });

  it("oficina: sem defeito, as linhas em branco vão nas revisões; o apelido que já diz a placa basta", async () => {
    const lista = [item({ nome: "Revisão do caminhão", motivo: "Falta a revisão" })];
    const dela = envio({ tipo: "oficina", caminhao: "AAA-1A11 · 15.180", itens: lista });
    await baixarEnvio(dela, empresa, { apelido: "AAA-1A11 · 15.180", placa: "AAA-1A11" });
    expect(escrito()).toContain("Caminhão AAA-1A11 · 15.180");
    expect(escrito()).not.toContain("Consertar");
    expect(escrito().filter((t) => /^[1-4]$/.test(t))).toEqual(["1", "2", "3", "4"]);
    pdf.textos = [];
    await baixarEnvio(dela, empresa);
    expect(escrito()).toContain("Caminhão AAA-1A11 · 15.180");
  });

  it.each(["laboratorio", "conserto", "oficina"])(
    "%s: o maior texto que o banco guarda, emoji e palavra sem espaço não saem da casa",
    async (tipo) => {
      const maior = (comeco, resto) => (comeco + resto.repeat(100)).slice(0, 500);
      const comprida = item({
        nome: "Conjunto de aterramento temporário para rede de baixa tensão com grampos",
        quantidade: 999,
        serie: maior("SN-2026-0000000000000000000000001, ", "0000010, "),
        motivo: maior(`Quebrou 🔧 ${"x".repeat(70)} `, "o cabo, a trava e a catraca, "),
      });
      const dela = envio({
        tipo,
        caminhao: "Caminhão com um apelido comprido",
        fornecedor: `Indústria e Comércio ${"de Equipamentos de Segurança ".repeat(4)}Ltda`,
        fornecedor_telefone: "(11) 4000-1234 / (11) 4000-5678 ramal 9",
        observacao: maior("", "Ligar antes de entregar e pedir o laudo novo de cada uma. "),
        itens: [comprida, item(), item(), comprida, comprida, comprida],
      });
      const nome = `Empresa ${"Exemplo de Engenharia e Construções ".repeat(3)}Ltda`;
      await baixarEnvio(dela, { ...empresa, razao_social: nome });
      expect(paginas()).toBeGreaterThan(1);
      if (tipo !== "laboratorio") expect(escrito().join(" ")).toContain("Quebrou ?");
      conferirFolhas();
    }
  );

  it("o cancelado diz que foi cancelado: o papel antigo não pode valer", async () => {
    await baixarEnvio(envio({ aberto: false, cancelado_em: "2026-12-28T10:00:00Z" }), empresa);
    expect(escrito()).toContain("Envio nº 3, cancelado");
  });

  it("a logo entra na proporção dela, em todas as folhas; a que o PDF recusa não impede o papel", async () => {
    logoParaPdf.mockResolvedValue({ dataUrl: "data:image/png;base64,AAAA", w: 800, h: 100 });
    await baixarEnvio(envio({ itens: itens(40) }), empresa);
    expect(logoParaPdf).toHaveBeenCalledWith(empresa);
    expect(pdf.logos).toHaveLength(paginas());
    const [, , x, y, largura, altura] = pdf.logos[0];
    expect(largura / altura).toBeCloseTo(8);
    expect(achar("Empresa Exemplo Ltda").de).toBeGreaterThan(x + largura);
    expect(achar("Ferramentas enviadas para o laboratório").alto).toBeGreaterThan(y + altura);
    conferirFolhas();
    pdf.textos = [];
    pdf.recusa = true;
    await baixarEnvio(envio(), empresa);
    expect(achar("Empresa Exemplo Ltda").de).toBe(14);
  });
});

describe("a lista de tudo do caminhão", () => {
  const caminhao = { id: "c1", apelido: "Caminhão 1", placa: "AAA-1A11", km_atual: 1200 };
  const problema = (extra) => ({
    id: "p1",
    caminhao_id: "c1",
    origem: "checklist",
    titulo: "Cintos de segurança",
    texto: "Está faltando",
    situacao: "decidir",
    parado: null,
    ...extra,
  });
  const ferramenta = (extra) => ({
    id: "f1",
    caminhao_id: "c1",
    de: "caminhao",
    ferramenta: "Aterramento com sela",
    quem: null,
    tipo: "quebrada",
    faltam: null,
    texto: "Venceu",
    quantidade: 1,
    ...extra,
  });
  const irregular = {
    hoje: "2026-12-28",
    problemas: [
      problema(),
      problema({ origem: "documento", titulo: "Laudo do munck", texto: "Falta o laudo" }),
      problema({ caminhao_id: "c2", titulo: "Buzina" }),
    ],
    ferramentas: [
      ferramenta({ quantidade: 3 }),
      ferramenta({ id: "f2", ferramenta: "Serrote de poda", texto: "Quebrou", quem: "Beltrano" }),
      ferramenta({ id: "f3", ferramenta: "Cones", tipo: "falta", texto: null, faltam: 3 }),
      ferramenta({ id: "f4", ferramenta: "Lençol isolante", tipo: "manutencao" }),
      ferramenta({ id: "f5", ferramenta: "De outro", caminhao_id: "c2" }),
    ],
  };
  irregular.ferramentas[2].quantidade = 20;
  const oficina = (extra) =>
    envio({
      tipo: "oficina",
      caminhao_id: "c1",
      fornecedor: "Oficina Exemplo",
      volta_prevista: null,
      itens: [item({ pendencia_id: null, problema_id: "p1" })],
      ...extra,
    });
  const envios = [
    envio({ itens: [item({ pendencia_id: "f4", fora: 7 }), item({ pendencia_id: "f5" })] }),
    oficina({ numero: 4 }),
    oficina({ numero: 5, aberto: false }),
    oficina({ numero: 6, caminhao_id: "c2" }),
  ];

  it("cada parte com o que é dela, do que está no caminhão ao que está fora", async () => {
    await baixarPendencias(caminhao, { irregular, envios, empresa });
    expect(pdf.arquivo).toBe("pendencias-caminhao-1-2026-12-28.pdf");
    expect(escrito()).toEqual([
      ...["28/12/2026", "Empresa Exemplo Ltda", "CNPJ 11.222.333/0001-81 · (11) 4000-1234"],
      ...["Pendências do caminhão", "Caminhão 1, placa AAA-1A11, KM 1.200"],
      "No caminhão (1)",
      ...["Nº", "Defeito", "O que disseram", "Situação", "Feito"],
      ...["1", "Cintos de segurança", "Está faltando", "Pode esperar"],
      "Laudos e datas (1)",
      ...["Nº", "Qual", "Como está", "Situação", "Feito"],
      ...["2", "Laudo do munck", "Falta o laudo", "Pode esperar"],
      "Ferramentas com laudo vencido (1)",
      ...["Nº", "Ferramenta", "Quantas", "O que disseram", "Feito"],
      ...["3", "Aterramento com sela", "3", "Venceu"],
      "Ferramentas quebradas ou para manutenção (1)",
      ...["Nº", "Ferramenta", "Quantas", "O que disseram", "Feito"],
      ...["4", "Serrote de poda", "1", "Quebrou. É de Beltrano."],
      "Ferramentas que faltam (1)",
      ...["Nº", "Ferramenta", "Faltam", "O que disseram", "Feito"],
      ...["5", "Cones", "3 de 20"],
      "Na manutenção (2)",
      ...["Nº", "O que", "Quantas", "Com quem", "Quando volta"],
      ...["6", "Lençol isolante", "7", "Laboratório Exemplo, envio 3", "Volta em 10/01/2027"],
      ...["7", "O caminhão", "Oficina Exemplo, envio 4", "Sem dia para voltar"],
      "Página 1 de 1",
    ]);
    conferirFolhas();
  });

  it("a que foi pela lista de vencimentos também está na manutenção, mesmo sem ninguém ter marcado", async () => {
    const daLista = (id, extra) =>
      item({ id, pendencia_id: null, cadastro_id: id, nome: `Luva ${id}`, caminhao: "Caminhão 1", ...extra }); // prettier-ignore
    const itens = [
      daLista("k1"),
      daLista("k2", { caminhao: "Caminhão 2" }),
      daLista("k3", { situacao: "voltou", fora: 0, boas: 1 }),
      daLista("k4", { caminhao: null, com: "Beltrano" }),
    ];
    await baixarPendencias(caminhao, { irregular, envios: [envio({ itens })], empresa });
    expect(escrito()).toContain("Na manutenção (1)");
    expect(escrito().filter((t) => t.startsWith("Luva"))).toEqual(["Luva k1"]);
    conferirFolhas();
  });

  it("com várias iguais, o que falta das outras entra em O que disseram", async () => {
    const cones = { id: "f6", ferramenta: "Cones", tipo: "manutencao", quantidade: 20 };
    const so = (extra) => ({
      irregular: { ...irregular, problemas: [], ferramentas: [ferramenta({ ...cones, ...extra })] },
      empresa,
    });
    await baixarPendencias(caminhao, so({ texto: "Cabo frouxo", faltam: 3 }));
    expect(escrito()).toEqual(
      expect.arrayContaining([
        "Ferramentas quebradas ou para manutenção (1)",
        ...["Cones", "20", "Cabo frouxo. Das outras, faltam 3"],
      ])
    );
    pdf.textos = [];
    await baixarPendencias(caminhao, so({ texto: null, faltam: 1, quem: "Beltrano" }));
    expect(escrito()).toContain("Das outras, falta 1. É de Beltrano.");
    conferirFolhas();
  });

  it("a parte vazia não aparece; sem nada, diz que não tem", async () => {
    const so = (extra) => ({
      irregular: { ...irregular, problemas: [], ferramentas: [], ...extra },
    });
    const { ferramentas } = irregular;
    await baixarPendencias(caminhao, { ...so({ ferramentas: [ferramentas[2]] }), empresa });
    expect(escrito().filter((t) => /\(\d+\)$/.test(t))).toEqual(["Ferramentas que faltam (1)"]);
    pdf.textos = [];
    await baixarPendencias(caminhao, { ...so(), envios: [], empresa });
    expect(escrito()).toContain("Nenhuma pendência.");
  });

  it("em mais de uma folha, o título da parte e as colunas se repetem", async () => {
    const muitas = Array.from({ length: 70 }, (_, i) =>
      ferramenta({ id: `x${i}`, ferramenta: `Ferramenta ${i + 1}`, tipo: "falta", faltam: 1 })
    );
    const lista = { ...irregular, ferramentas: [...irregular.ferramentas, ...muitas] };
    await baixarPendencias(caminhao, { irregular: lista, envios, empresa });
    expect(paginas()).toBe(3);
    for (const pagina of [2, 3]) {
      const textos = naPagina(pagina);
      expect(textos).toContain("Ferramentas que faltam (71)");
      expect(colunasDe(textos, 3)).toEqual(["Nº", "Ferramenta", "Faltam"]);
    }
    conferirFolhas();
  });
});

// tira a biblioteca do ar: tem de ser o último
it("se o gerador de PDF não carregar, o erro diz isso", async () => {
  vi.resetModules();
  vi.doMock("jspdf", () => {
    throw new Error("Failed to fetch dynamically imported module");
  });
  const { baixarEnvio: semBiblioteca } = await import("./manutencao-pdf");
  await expect(semBiblioteca(envio(), empresa)).rejects.toThrow(MSG_SEM_BIBLIOTECA_PDF);
});

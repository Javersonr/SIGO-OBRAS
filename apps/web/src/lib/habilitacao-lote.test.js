import { describe, it, expect } from "vitest";
import {
  LIMITE_ARQUIVOS_LOTE,
  LIMITE_BYTES_LOTE,
  alvoDaNovaVersao,
  avisosDaLinha,
  datasDoNome,
  datasDoTexto,
  errosDaLinha,
  filtrarArquivosDoLote,
  sugestaoDoArquivo,
  tipoPeloTexto,
} from "./habilitacao-lote";

const tipoDoNome = (nomeArquivo) => sugestaoDoArquivo({ nomeArquivo }).tipo;

describe("tipo pelo nome do arquivo", () => {
  it.each([
    ["7- CND Federal - 30-04-2026 VAL 27-10-2026.pdf", "cnd_federal"],
    ["8- CND Estadual - 28-09-2026.pdf", "cnd_estadual"],
    ["9- CND Municipal -28-09-2026.pdf", "cnd_municipal"],
    ["12- CR FGTS - 28-09-2026.pdf", "crf_fgts"],
    ["11- CND Trabalhista - 28-09-2026.pdf", "cndt_trabalhista"],
    ["10- Certidão Negativa de Falência - 28-09-2026.pdf", "certidao_falencia"],
    ["13- Certidão Simplificada da Junta Comercial - 01-10-2026.pdf", "certidao_junta"],
    ["15- Certidão de Registro CREA-MG Empresa - Validade 31-03-2027.pdf", "certidao_crea_pj"],
    ["23- SICAF CRC 28-09-2026.pdf", "sicaf"],
    ["CERTIDÃO DE REGISTRO DE PESSOA JURÍDICA - Empresa.pdf", "certidao_crea_pj"],
    ["CERTIDÃO DE REGISTRO PROFISSIONAL E QUITAÇÃO - Fulano.pdf", "certidao_crea_pj"],
    ["1-  ALTERAÇÃO CONTRATUAL.pdf", "contrato_social"],
    ["Contrato Social Empresa.pdf", "contrato_social"],
    ["4- Cartão CNPJ - 28-09-2026.pdf", "cartao_cnpj"],
    ["5- Comprovante de Inscrição Estadual - 28-09-2026.pdf", "inscricao_estadual"],
    ["6- Alvará Municipal - Validade 23-04-2030.pdf", "alvara"],
    ["BALANCO PATRIMONIAL 2024 - SPED_COMPLETO.pdf", "balanco_dre"],
    ["DEMONSTRAÇÃO DE RESULTADO DO EXERCÍCIO 2023.pdf", "balanco_dre"],
    ["Procuração Fulano - Validade 31.12.2026.pdf", "procuracao"],
    ["19- CNH-e Fulano - Validade 11-10-2034.png", "documento_representante"],
    ["2- Consulta QSA - 28-09-2026.pdf", "outro"],
    ["Certidão de Casamento.pdf", "outro"],
  ])("%s → %s", (nome, tipo) => {
    expect(tipoDoNome(nome)).toBe(tipo);
  });

  it("underline no nome conta como espaço", () => {
    expect(tipoDoNome("CND_Federal_2026.pdf")).toBe("cnd_federal");
  });
});

describe("tipo pelo texto do PDF (quando o nome não decide)", () => {
  it.each([
    [
      "MINISTÉRIO DA FAZENDA CERTIDÃO NEGATIVA DE DÉBITOS RELATIVOS AOS TRIBUTOS FEDERAIS E À DÍVIDA ATIVA DA UNIÃO",
      "cnd_federal",
    ],
    ["CERTIFICADO DE REGULARIDADE DO FGTS - CRF", "crf_fgts"],
    [
      "PODER JUDICIÁRIO JUSTIÇA DO TRABALHO CERTIDÃO NEGATIVA DE DÉBITOS TRABALHISTAS",
      "cndt_trabalhista",
    ],
    ["CERTIDÃO JUDICIAL CÍVEL FALÊNCIA, CONCORDATA E RECUPERAÇÃO JUDICIAL", "certidao_falencia"],
    ["CERTIDÃO DE DÉBITOS TRIBUTÁRIOS SECRETARIA DE ESTADO DE FAZENDA", "cnd_estadual"],
    ["Sistema de Cadastramento Unificado de Fornecedores - SICAF Situação do Fornecedor", "sicaf"],
    ["texto sem nada reconhecível", null],
    ["", null],
  ])("%s", (texto, tipo) => {
    expect(tipoPeloTexto(texto)).toBe(tipo);
  });

  it("nome genérico + texto da certidão → tipo pelo texto", () => {
    const s = sugestaoDoArquivo({
      nomeArquivo: "documento (3).pdf",
      texto: "CERTIDÃO NEGATIVA DE DÉBITOS TRABALHISTAS Validade: 27/03/2027",
    });
    expect(s.tipo).toBe("cndt_trabalhista");
    expect(s.tipoDe).toBe("texto");
  });

  it("o nome vence o texto quando decide", () => {
    const s = sugestaoDoArquivo({
      nomeArquivo: "23- SICAF Situação.pdf",
      texto: "Receita Federal FGTS Trabalhista",
    });
    expect(s.tipo).toBe("sicaf");
    expect(s.tipoDe).toBe("nome");
  });
});

describe("datas no texto do PDF", () => {
  it("Validade: dd/mm/aaaa", () => {
    expect(datasDoTexto("Expedição: 28/09/2026, às 15:20:07 Validade: 27/03/2027")).toEqual({
      emissao: "2026-09-28",
      validade: "2027-03-27",
    });
  });
  it("Válida até", () => {
    expect(
      datasDoTexto(
        "Emitida às 10:13:45 do dia 30/04/2026 <hora e data de Brasília>. Válida até 27/10/2026."
      )
    ).toEqual({ emissao: "2026-04-30", validade: "2026-10-27" });
  });
  it("intervalo: vale a última data", () => {
    expect(
      datasDoTexto("Validade: 13/09/2026 a 12/10/2026 Certificação Número: 123").validade
    ).toBe("2026-10-12");
  });
  it("SICAF: vencimento do cadastro vence as validades das certidões listadas", () => {
    const t =
      "Receita Federal Validade: 27/10/2026 FGTS Validade: 12/10/2026 Vencimento do Cadastro: 18/06/2027";
    expect(datasDoTexto(t).validade).toBe("2027-06-18");
  });
  it("validade com 'validade' em minúscula e texto no meio", () => {
    expect(
      datasDoTexto("Esta certidão tem validade 27/12/2026 e deve ser conferida").validade
    ).toBe("2026-12-27");
  });
  it("'Emitido em' e 'Data de emissão'", () => {
    expect(datasDoTexto("Emitido em: 28/09/2026 18:15").emissao).toBe("2026-09-28");
    expect(datasDoTexto("Data de emissão 01/10/2026").emissao).toBe("2026-10-01");
  });
  it("data inexistente é ignorada", () => {
    expect(datasDoTexto("Validade: 31/02/2027")).toEqual({ emissao: "", validade: "" });
  });
  it("texto sem datas", () => {
    expect(datasDoTexto("")).toEqual({ emissao: "", validade: "" });
    expect(datasDoTexto(null)).toEqual({ emissao: "", validade: "" });
  });
});

describe("datas no nome do arquivo", () => {
  it.each([
    ["7- CND Federal - 30-04-2026 VAL 27-10-2026", "2026-04-30", "2026-10-27"],
    ["12- CR FGTS - 28-09-2026", "2026-09-28", ""],
    ["Procuração Fulano - Validade 31.12.2024", "", "2024-12-31"],
    ["Certidao registro CREA-SP Empresa - Val 31-12-26 (1)", "", "2026-12-31"],
    ["6- Alvará Municipal - Validade 23-04-2030", "", "2030-04-23"],
    ["1-  ALTERAÇÃO CONTRATUAL", "", ""],
    ["BALANCO PATRIMONIAL 2024 - SPED (4)", "", ""],
  ])("%s", (nome, emissao, validade) => {
    expect(datasDoNome(nome)).toEqual({ emissao, validade });
  });
});

describe("sugestaoDoArquivo", () => {
  it("o texto vence o nome nas datas; o nome completa o que faltar", () => {
    const s = sugestaoDoArquivo({
      nomeArquivo: "7- CND Federal - 30-04-2026 VAL 27-10-2026.pdf",
      texto: "Válida até 28/10/2026.",
    });
    expect(s).toEqual({
      nome: "7- CND Federal - 30-04-2026 VAL 27-10-2026",
      tipo: "cnd_federal",
      tipoDe: "nome",
      emissao: "2026-04-30",
      validade: "2026-10-28",
    });
  });
  it("emissão depois da validade é descartada", () => {
    const s = sugestaoDoArquivo({
      nomeArquivo: "CND Federal.pdf",
      texto: "Emitida em 10/11/2026 Validade: 01/11/2026",
    });
    expect(s.emissao).toBe("");
    expect(s.validade).toBe("2026-11-01");
  });
  it("nome vazio vira 'Documento' e nome longo é cortado em 200", () => {
    expect(sugestaoDoArquivo({ nomeArquivo: ".pdf" }).nome).toBe("Documento");
    expect(sugestaoDoArquivo({ nomeArquivo: "x".repeat(250) + ".pdf" }).nome).toHaveLength(200);
  });
});

const docs = [
  { id: "d1", tipo: "cnd_federal", nome: "CND Federal antiga", ativo: true },
  { id: "d2", tipo: "cnd_estadual", nome: "CND Estadual", ativo: true },
  { id: "d3", tipo: "crf_fgts", nome: "FGTS 1", ativo: true },
  { id: "d4", tipo: "crf_fgts", nome: "FGTS 2", ativo: true },
  { id: "d5", tipo: "cndt_trabalhista", nome: "CNDT velha", ativo: false },
];
const linha = (chave, tipo, extra = {}) => ({
  chave,
  tipo,
  nome: `Arquivo ${chave}`,
  emissao: "",
  validade: "",
  ...extra,
});

describe("alvoDaNovaVersao", () => {
  it("tipo único com 1 ativo → a primeira linha do tipo substitui o ativo", () => {
    const linhas = [linha("a", "cnd_federal"), linha("b", "cnd_federal")];
    expect(alvoDaNovaVersao(linhas[0], linhas, docs)).toBe("d1");
    expect(alvoDaNovaVersao(linhas[1], linhas, docs)).toBe(null);
  });
  it("tipo único com 2 ativos → nada (não dá para adivinhar)", () => {
    const linhas = [linha("a", "crf_fgts")];
    expect(alvoDaNovaVersao(linhas[0], linhas, docs)).toBe(null);
  });
  it("tipo não único → nada", () => {
    const linhas = [linha("a", "cnd_estadual")];
    expect(alvoDaNovaVersao(linhas[0], linhas, docs)).toBe(null);
  });
  it("só documento inativo do tipo → nada", () => {
    const linhas = [linha("a", "cndt_trabalhista")];
    expect(alvoDaNovaVersao(linhas[0], linhas, docs)).toBe(null);
  });
});

describe("avisosDaLinha e errosDaLinha", () => {
  const hoje = "2026-12-15";
  it("Outro, certidão sem validade, vencido, nome repetido e tipo único repetido", () => {
    const linhas = [
      linha("a", "outro"),
      linha("b", "cnd_estadual"),
      linha("c", "cnd_municipal", { validade: "2026-12-01" }),
      linha("d", "contrato_social", { nome: "cnd estadual " }),
      linha("e", "cnd_federal", { validade: "2027-01-10" }),
      linha("f", "cnd_federal", { validade: "2027-01-10" }),
    ];
    expect(avisosDaLinha(linhas[0], linhas, docs, hoje)).toEqual([
      "Tipo não reconhecido: escolha o tipo",
    ]);
    expect(avisosDaLinha(linhas[1], linhas, docs, hoje)).toEqual(["Certidão sem validade"]);
    expect(avisosDaLinha(linhas[2], linhas, docs, hoje)).toEqual(["Já chega vencido"]);
    expect(avisosDaLinha(linhas[3], linhas, docs, hoje)).toEqual([
      "Já existe um documento em vigor com este nome",
    ]);
    expect(avisosDaLinha(linhas[4], linhas, docs, hoje)).toEqual([]);
    expect(avisosDaLinha(linhas[5], linhas, docs, hoje)).toEqual([
      "Há mais de um arquivo deste tipo no lote",
    ]);
  });
  it("errosDaLinha usa as regras do 'Novo documento' (sem exigir o arquivo, que sobe na gravação)", () => {
    expect(errosDaLinha(linha("a", "cnd_federal"))).toEqual([]);
    expect(errosDaLinha(linha("a", "tipo_que_nao_existe"))).toEqual([
      "Escolha o tipo do documento",
    ]);
    expect(errosDaLinha(linha("a", "cnd_federal", { nome: "  " }))).toEqual([
      "Informe o nome do documento",
    ]);
    expect(
      errosDaLinha(linha("a", "cnd_federal", { emissao: "2026-11-10", validade: "2026-11-01" }))
    ).toEqual(["A validade não pode ser anterior à emissão"]);
  });
});

describe("filtrarArquivosDoLote", () => {
  const arq = (name, type = "application/pdf", size = 1000) => ({ name, type, size });
  it("aceita PDF, JPG e PNG até 50 MB e recusa o resto com o motivo", () => {
    const r = filtrarArquivosDoLote(
      [
        arq("a.pdf"),
        arq("b.png", "image/png"),
        arq("c.docx", "application/msword"),
        arq("d.pdf", "application/pdf", LIMITE_BYTES_LOTE + 1),
        arq("e.pdf", "application/pdf", 0),
      ],
      0
    );
    expect(r.aceitos.map((a) => a.name)).toEqual(["a.pdf", "b.png"]);
    expect(r.recusados).toEqual([
      { nome: "c.docx", motivo: "não é PDF, JPG ou PNG" },
      { nome: "d.pdf", motivo: "passa de 50 MB" },
      { nome: "e.pdf", motivo: "está vazio" },
    ]);
  });
  it("respeita o limite de 60 por lote, contando os que já estão na lista", () => {
    const muitos = Array.from({ length: 10 }, (_, i) => arq(`${i}.pdf`));
    const r = filtrarArquivosDoLote(muitos, LIMITE_ARQUIVOS_LOTE - 3);
    expect(r.aceitos).toHaveLength(3);
    expect(r.recusados).toHaveLength(7);
    expect(r.recusados[0].motivo).toBe(
      `passa do limite de ${LIMITE_ARQUIVOS_LOTE} arquivos por vez`
    );
  });
  it("PDF com tipo vazio do navegador é aceito pela extensão", () => {
    expect(filtrarArquivosDoLote([arq("x.PDF", "")], 0).aceitos).toHaveLength(1);
  });
});

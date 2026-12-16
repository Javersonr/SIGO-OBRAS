import { describe, it, expect } from "vitest";
import {
  alvoDaSubstituicao,
  datasDeSubstituicao,
  formComLeitura,
  linhaComLeitura,
  maisAntigaQueAtual,
  mesmoOrgao,
} from "./habilitacao-leitura-ia";

const docs = [
  { id: "fgts", tipo: "crf_fgts", nome: "CRF do FGTS", validade: "2027-01-05" },
  {
    id: "mun-a",
    tipo: "cnd_municipal",
    nome: "CND Municipal",
    orgao_emissor: "Prefeitura de Cidade Alta",
    validade: "2027-01-10",
  },
  { id: "mun-b", tipo: "cnd_municipal", nome: "CND Municipal de Vila Nova", validade: null },
  { id: "est-mg", tipo: "cnd_estadual", nome: "CND Estadual", orgao_emissor: "SEF/MG" },
  { id: "est-sp", tipo: "cnd_estadual", nome: "CND Estadual São Paulo" },
  { id: "velho", tipo: "crf_fgts", nome: "CRF antigo", ativo: false },
  { id: "contrato", tipo: "contrato_social", nome: "Contrato social" },
];
const l = (campos) => ({ chave: campos.chave || "a", marcada: true, ...campos });

describe("alvoDaSubstituicao", () => {
  it("tipo único: o único em vigor (o fora de vigor não conta)", () => {
    expect(alvoDaSubstituicao(l({ tipo: "crf_fgts" }), [], docs).id).toBe("fgts");
  });

  it("CND Municipal: só a do mesmo município", () => {
    expect(
      alvoDaSubstituicao(l({ tipo: "cnd_municipal", municipio: "Cidade Alta" }), [], docs).id
    ).toBe("mun-a");
    expect(
      alvoDaSubstituicao(l({ tipo: "cnd_municipal", municipio: "Vila Nova" }), [], docs).id
    ).toBe("mun-b");
    const outra = alvoDaSubstituicao(l({ tipo: "cnd_municipal", municipio: "Outra" }), [], docs);
    expect(outra).toMatchObject({ id: null, candidatos: [] });
  });

  it("CND Estadual pela UF (sigla ou nome do estado)", () => {
    expect(alvoDaSubstituicao(l({ tipo: "cnd_estadual", uf: "MG" }), [], docs).id).toBe("est-mg");
    expect(alvoDaSubstituicao(l({ tipo: "cnd_estadual", uf: "sp" }), [], docs).id).toBe("est-sp");
  });

  it("dois do mesmo órgão: a pessoa escolhe; a escolha vence", () => {
    const dois = [...docs, { id: "mun-a2", tipo: "cnd_municipal", nome: "CND Cidade Alta 2" }];
    const r = alvoDaSubstituicao(l({ tipo: "cnd_municipal", municipio: "cidade alta" }), [], dois);
    expect(r.id).toBeNull();
    expect(r.candidatos.map((d) => d.id)).toEqual(["mun-a", "mun-a2"]);
    const escolhida = l({
      tipo: "cnd_municipal",
      municipio: "cidade alta",
      substituiEscolhido: "mun-a2",
    });
    expect(alvoDaSubstituicao(escolhida, [], dois).id).toBe("mun-a2");
    const nenhum = l({ tipo: "cnd_municipal", municipio: "cidade alta", substituiEscolhido: "" });
    expect(alvoDaSubstituicao(nenhum, [], dois).id).toBeNull();
  });

  it("tipos sem regra de órgão não substituem sozinhos", () => {
    expect(alvoDaSubstituicao(l({ tipo: "contrato_social" }), [], docs).id).toBeNull();
  });

  it("duas linhas para o mesmo alvo: só a primeira (desmarcada não conta)", () => {
    const a = l({ chave: "a", tipo: "crf_fgts" });
    const b = l({ chave: "b", tipo: "crf_fgts" });
    expect(alvoDaSubstituicao(a, [a, b], docs).id).toBe("fgts");
    expect(alvoDaSubstituicao(b, [a, b], docs)).toMatchObject({ id: null, repetido: true });
    const aDesmarcada = { ...a, marcada: false };
    expect(alvoDaSubstituicao(b, [aDesmarcada, b], docs).id).toBe("fgts");
  });
});

describe("mesmo órgão: só o nome inteiro conta", () => {
  const est = (campos) => ({ tipo: "cnd_estadual", ...campos });
  const mun = (municipio) => ({ tipo: "cnd_municipal", municipio });

  it("UF: Mato Grosso não casa com Mato Grosso do Sul; documento com duas UFs não casa", () => {
    const ms = {
      orgao_emissor: "Secretaria de Fazenda de Mato Grosso do Sul",
      nome: "CND Estadual",
    };
    expect(mesmoOrgao(est({ uf: "MT" }), ms)).toBe(false);
    expect(mesmoOrgao(est({ uf: "MS" }), ms)).toBe(true);
    expect(mesmoOrgao(est({ uf: "MT" }), { nome: "CND Estadual - Mato Grosso" })).toBe(true);
    expect(mesmoOrgao(est({ uf: "MG" }), { nome: "CND MG e SP" })).toBe(false);
  });

  it("Pará só pela sigla: a palavra 'para' não é o estado", () => {
    const crea = { tipo: "certidao_crea_pj", uf: "PA" };
    expect(mesmoOrgao(crea, { nome: "Certidão CREA-MG para licitação" })).toBe(false);
    expect(mesmoOrgao(crea, { nome: "Certidão CREA-PA" })).toBe(true);
  });

  it("município: Campos não casa com Campos Altos, Alegre não casa com Porto Alegre", () => {
    expect(
      mesmoOrgao(mun("Campos"), { orgao_emissor: "Prefeitura Municipal de Campos Altos" })
    ).toBe(false);
    expect(mesmoOrgao(mun("Alegre"), { orgao_emissor: "Prefeitura de Porto Alegre" })).toBe(false);
    expect(mesmoOrgao(mun("Campos Altos"), { nome: "CND Municipal Campos Altos/MG" })).toBe(true);
    expect(mesmoOrgao(mun("Campos"), { nome: "CND Prefeitura de Campos - RJ" })).toBe(true);
    expect(mesmoOrgao(mun("Araxá"), { nome: "CND Municipal de Araxá 2026" })).toBe(true);
  });

  it("nenhum do mesmo órgão: os em vigor do tipo viram opções, nada escolhido", () => {
    const r = alvoDaSubstituicao(l({ tipo: "cnd_municipal", municipio: "Outra" }), [], docs);
    expect(r.id).toBeNull();
    expect(r.opcoes.map((d) => d.id)).toEqual(["mun-a", "mun-b"]);
  });

  it("linha anterior que não vai substituir não segura a seguinte", () => {
    const a = l({ chave: "a", tipo: "crf_fgts", novaVersao: false });
    const b = l({ chave: "b", tipo: "crf_fgts" });
    expect(alvoDaSubstituicao(b, [a, b], docs).id).toBe("fgts");
  });
});

describe("mesmoOrgao e maisAntigaQueAtual", () => {
  it("compara órgão sem acento quando não há município/UF", () => {
    expect(
      mesmoOrgao(
        { tipo: "sicaf", orgao_emissor: "Ministério da Gestão" },
        { orgao_emissor: "MINISTERIO DA GESTAO" }
      )
    ).toBe(true);
    expect(mesmoOrgao({ tipo: "sicaf" }, { orgao_emissor: "x" })).toBe(false);
  });
  it("mais antiga = validade menor que a do documento em vigor", () => {
    expect(maisAntigaQueAtual({ validade: "2026-12-01" }, { validade: "2027-01-10" })).toBe(true);
    expect(maisAntigaQueAtual({ validade: "2027-02-01" }, { validade: "2027-01-10" })).toBe(false);
    expect(maisAntigaQueAtual({ validade: "" }, { validade: "2027-01-10" })).toBe(false);
  });
});

describe("linhaComLeitura e formComLeitura", () => {
  it("a IA vale por cima da leitura local quando tem o dado", () => {
    const local = {
      chave: "a",
      tipo: "cnd_federal",
      tipoDe: "nome",
      nome: "arquivo",
      emissao: "",
      validade: "",
    };
    const r = linhaComLeitura(local, {
      tipo: "outro",
      nome: "Documento",
      numero: "123",
      orgao_emissor: "Receita Federal",
      emissao: "2026-12-01",
      validade: "2027-05-30",
      uf: null,
      municipio: null,
    });
    expect(r).toMatchObject({
      tipo: "cnd_federal",
      tipoDe: "nome",
      nome: "arquivo",
      numero: "123",
      orgao_emissor: "Receita Federal",
      emissao: "2026-12-01",
      validade: "2027-05-30",
    });
    expect(linhaComLeitura(local, { tipo: "crf_fgts", nome: "CRF do FGTS" })).toMatchObject({
      tipo: "crf_fgts",
      tipoDe: "ia",
      nome: "CRF do FGTS",
    });
  });

  it("formulário: só os vazios; nome do arquivo conta como vazio; tipo só no novo", () => {
    const lido = {
      tipo: "cndt_trabalhista",
      nome: "CNDT",
      numero: "9",
      emissao: "2026-12-01",
      validade: "2027-06-01",
    };
    const novo = formComLeitura(
      { tipo: "", nome: "scan001", numero: "", orgao_emissor: "", emissao: "", validade: "" },
      lido,
      { novo: true, nomeDoArquivo: "scan001" }
    );
    expect(novo.form).toMatchObject({ tipo: "cndt_trabalhista", nome: "CNDT", numero: "9" });
    const edit = formComLeitura(
      { tipo: "crf_fgts", nome: "Meu nome", numero: "1", emissao: "", validade: "" },
      lido
    );
    expect(edit.form).toMatchObject({
      tipo: "crf_fgts",
      nome: "Meu nome",
      numero: "1",
      validade: "2027-06-01",
    });
    expect(edit.preenchidos).toEqual(["emissao", "validade"]);
  });
});

describe("datasDeSubstituicao", () => {
  it("cada versão sai de vigor no dia em que a seguinte foi cadastrada (fuso de Brasília)", () => {
    const doc = { id: "v3", created_at: "2026-12-16T02:30:00Z" }; // 15/12 23h30 em Brasília
    const versoes = [
      { id: "v2", created_at: "2026-06-01T12:00:00Z" },
      { id: "v1", created_at: "2026-01-01T12:00:00Z" },
    ];
    expect(datasDeSubstituicao(doc, versoes)).toEqual(["2026-12-15", "2026-06-01"]);
    expect(datasDeSubstituicao({}, [{ id: "x" }])).toEqual([null]);
  });
});

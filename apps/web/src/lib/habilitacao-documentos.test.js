import { describe, it, expect } from "vitest";
import {
  GRUPOS_DOCUMENTO,
  TIPOS_DOCUMENTO,
  mensagemDeErroAoSalvar,
  pacoteDoMes,
  rotuloDoTipo,
  situacaoDaValidade,
  substituidoPadrao,
  validarDocumento,
  versoesAnteriores,
  separarPorValidade,
} from "./habilitacao-documentos";

const HOJE = "2026-10-13";
const doc = (id, tipo, extra = {}) => ({ id, tipo, nome: `Doc ${id}`, ativo: true, ...extra });

describe("pacoteDoMes", () => {
  it("separa vencidos e os que vencem em até 30 dias, só entre os ativos com validade", () => {
    const docs = [
      doc("a", "crf_fgts", { validade: "2026-10-28" }),
      doc("b", "cnd_federal", { validade: "2026-10-01" }),
      doc("c", "cndt_trabalhista", { validade: "2026-11-12" }),
      doc("d", "cnd_estadual", { validade: "2026-11-13" }),
      doc("e", "balanco_dre"),
      doc("f", "cnd_federal", { validade: "2026-01-01", ativo: false }),
      doc("g", "alvara", { validade: "2026-10-13" }),
    ];
    const p = pacoteDoMes(docs, HOJE);
    expect(p.vencidos.map((d) => d.id)).toEqual(["b"]);
    expect(p.vencem.map((d) => d.id)).toEqual(["g", "a", "c"]);
  });
});

describe("substituidoPadrao", () => {
  it("tipo único com um ativo → sugere esse; senão null", () => {
    const docs = [
      doc("a", "crf_fgts"),
      doc("b", "balanco_dre"),
      doc("c", "cnd_federal"),
      doc("d", "cnd_federal", { ativo: false }),
      doc("e", "alvara"),
      doc("f", "alvara"),
    ];
    expect(substituidoPadrao("crf_fgts", docs)).toBe("a");
    expect(substituidoPadrao("cnd_federal", docs)).toBe("c");
    expect(substituidoPadrao("balanco_dre", docs)).toBe(null);
    expect(substituidoPadrao("alvara", docs)).toBe(null);
    expect(substituidoPadrao("cartao_cnpj", docs)).toBe(null);
  });
});

describe("versoesAnteriores", () => {
  it("segue substitui_id da mais nova para a mais antiga e para em ciclo", () => {
    const v1 = doc("v1", "crf_fgts", { ativo: false });
    const v2 = doc("v2", "crf_fgts", { ativo: false, substitui_id: "v1" });
    const v3 = doc("v3", "crf_fgts", { substitui_id: "v2" });
    expect(versoesAnteriores(v3, [v1, v2, v3]).map((d) => d.id)).toEqual(["v2", "v1"]);
    expect(versoesAnteriores(v1, [v1, v2, v3])).toEqual([]);
    const x = doc("x", "outro", { substitui_id: "y" });
    const y = doc("y", "outro", { substitui_id: "x" });
    expect(versoesAnteriores(x, [x, y]).map((d) => d.id)).toEqual(["y"]);
  });
  it("ignora entradas vazias na lista", () => {
    const v1 = doc("v1", "crf_fgts", { ativo: false });
    const v2 = doc("v2", "crf_fgts", { ativo: false, substitui_id: "v1" });
    const v3 = doc("v3", "crf_fgts", { substitui_id: "v2" });
    expect(versoesAnteriores(v3, [null, v1, undefined, v2, v3]).map((d) => d.id)).toEqual([
      "v2",
      "v1",
    ]);
  });
});

describe("validarDocumento", () => {
  const base = {
    tipo: "crf_fgts",
    nome: "  CRF de outubro ",
    arquivo_ref: "habilitacao/00000000-0000-4000-8000-000000000001/2026/10/u-crf.pdf",
    numero: " 2026101 ",
    orgao_emissor: "",
    emissao: "2026-09-28",
    validade: "2026-10-27",
    observacao: "",
  };
  it("aceita e devolve os dados aparados, com vazio → null", () => {
    expect(validarDocumento(base)).toEqual({
      ok: true,
      erros: [],
      dados: {
        tipo: "crf_fgts",
        nome: "CRF de outubro",
        arquivo_ref: base.arquivo_ref,
        numero: "2026101",
        orgao_emissor: null,
        emissao: "2026-09-28",
        validade: "2026-10-27",
        observacao: null,
      },
    });
  });
  it("lista os erros", () => {
    const r = validarDocumento({
      ...base,
      tipo: "x",
      nome: " ",
      arquivo_ref: "",
      emissao: "2026-10-28",
      validade: "2026-10-27",
    });
    expect(r.ok).toBe(false);
    expect(r.erros).toEqual([
      "Escolha o tipo do documento",
      "Informe o nome do documento",
      "Anexe o arquivo (PDF ou imagem)",
      "A validade não pode ser anterior à emissão",
    ]);
  });
  it("data fora do formato", () => {
    expect(validarDocumento({ ...base, validade: "27/10/2026" }).erros).toEqual([
      "Validade: use uma data válida",
    ]);
    expect(validarDocumento({ ...base, emissao: "2026-02-30" }).erros).toEqual([
      "Emissão: use uma data válida",
    ]);
  });
  // diasAte aceita timestamp e sufixo; o formulário só aceita a data inteira AAAA-MM-DD
  it("validade em timestamp é recusada", () => {
    expect(validarDocumento({ ...base, validade: "2026-10-27T12:00:00Z" }).erros).toEqual([
      "Validade: use uma data válida",
    ]);
  });
  it("emissão em timestamp é recusada", () => {
    expect(validarDocumento({ ...base, emissao: "2026-09-28T00:00:00Z" }).erros).toEqual([
      "Emissão: use uma data válida",
    ]);
  });
  it("validade com sufixo depois da data é recusada", () => {
    expect(validarDocumento({ ...base, validade: "2026-10-27x" }).erros).toEqual([
      "Validade: use uma data válida",
    ]);
  });
  it("nome: 200 caracteres passa, 201 não", () => {
    expect(validarDocumento({ ...base, nome: "n".repeat(200) }).ok).toBe(true);
    const r = validarDocumento({ ...base, nome: "n".repeat(201) });
    expect(r.ok).toBe(false);
    expect(r.erros).toEqual(["Nome: use até 200 caracteres"]);
  });
  it("validade igual à emissão é aceita", () => {
    const r = validarDocumento({ ...base, emissao: "2026-10-27", validade: "2026-10-27" });
    expect(r.ok).toBe(true);
    expect(r.erros).toEqual([]);
  });
  it("sem formulário (null) devolve os três erros obrigatórios, sem lançar", () => {
    const r = validarDocumento(null);
    expect(r.ok).toBe(false);
    expect(r.erros).toEqual([
      "Escolha o tipo do documento",
      "Informe o nome do documento",
      "Anexe o arquivo (PDF ou imagem)",
    ]);
  });
});

describe("GRUPOS_DOCUMENTO", () => {
  it("lista os três blocos na ordem da tela e cobre o grupo de todo tipo", () => {
    expect(GRUPOS_DOCUMENTO).toEqual([
      { id: "certidao", titulo: "Certidões" },
      { id: "documento", titulo: "Documentos da empresa" },
      { id: "outro", titulo: "Outros" },
    ]);
    const ids = GRUPOS_DOCUMENTO.map((g) => g.id);
    for (const t of TIPOS_DOCUMENTO) expect(ids).toContain(t.grupo);
  });
});

describe("mensagemDeErroAoSalvar (recusas do banco, 0159)", () => {
  const erro = (message) => ({ message });
  it("segunda versão viva do mesmo documento (23505)", () => {
    expect(
      mensagemDeErroAoSalvar(
        erro(
          'duplicate key value violates unique constraint "acervo_documento_substitui_uidx" (code 23505)'
        )
      )
    ).toBe("Este documento já tem uma versão nova. Atualize a página e confira a lista.");
  });
  it("documento substituído fora de vigor (23514)", () => {
    expect(
      mensagemDeErroAoSalvar(
        erro("O documento substituído não está em vigor (já foi substituído ou excluído)")
      )
    ).toBe("O documento escolhido para substituir não está mais em vigor. Atualize a página.");
  });
  it("versão nova de outro tipo (23514)", () => {
    expect(
      mensagemDeErroAoSalvar(
        erro("A versão nova tem de ser do mesmo tipo do documento substituído")
      )
    ).toBe("A versão nova tem de ser do mesmo tipo do documento substituído.");
  });
  it("permissão: RLS ou permission denied", () => {
    const esperado =
      "Você não tem permissão para gravar na biblioteca (Oportunidades → Lista → editar).";
    expect(
      mensagemDeErroAoSalvar(
        erro('new row violates row-level security policy for table "acervo_documento"')
      )
    ).toBe(esperado);
    expect(mensagemDeErroAoSalvar(erro("permission denied for table acervo_documento"))).toBe(
      esperado
    );
  });
  it("qualquer outra: 'Erro ao salvar' com a mensagem quando houver", () => {
    expect(mensagemDeErroAoSalvar(erro("falha de rede"))).toBe("Erro ao salvar: falha de rede");
    expect(mensagemDeErroAoSalvar(new Error("boom"))).toBe("Erro ao salvar: boom");
    expect(mensagemDeErroAoSalvar({})).toBe("Erro ao salvar");
    expect(mensagemDeErroAoSalvar(null)).toBe("Erro ao salvar");
    expect(mensagemDeErroAoSalvar(undefined)).toBe("Erro ao salvar");
  });
});

describe("rótulo e situação (mesmas regras do servidor)", () => {
  it("rotuloDoTipo e situacaoDaValidade", () => {
    expect(rotuloDoTipo("cnd_federal")).toBe("CND Federal (Receita/PGFN)");
    expect(situacaoDaValidade("2026-10-12", HOJE)).toEqual({ situacao: "vencido", dias: -1 });
  });
});

describe("separarPorValidade", () => {
  const docs = [
    { id: "ok", ativo: true, validade: "2027-03-04" },
    { id: "logo", ativo: true, validade: "2026-12-20" },
    { id: "hoje", ativo: true, validade: "2026-12-17" },
    { id: "sem", ativo: true, validade: null },
    { id: "v1", ativo: true, validade: "2024-03-31" },
    { id: "v2", ativo: true, validade: "2025-09-23" },
    { id: "hist", ativo: false, validade: "2026-10-28" },
    null,
  ];

  it("na lista ficam os sem validade e os que ainda valem (inclusive o que vence hoje)", () => {
    const { validos } = separarPorValidade(docs, "2026-12-17");
    expect(validos.map((d) => d.id)).toEqual(["ok", "logo", "hoje", "sem"]);
  });

  it("os vencidos vão para o histórico, do mais recente para o mais antigo; inativos ficam de fora", () => {
    const { vencidos } = separarPorValidade(docs, "2026-12-17");
    expect(vencidos.map((d) => d.id)).toEqual(["v2", "v1"]);
  });
});

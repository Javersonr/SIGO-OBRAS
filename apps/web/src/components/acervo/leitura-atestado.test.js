import { describe, it, expect } from "vitest";
import { paraForm, quantParaForm } from "./documento-form";
import {
  aplicarLeituraAtestado,
  catJaNoAcervo,
  numeroCat,
  profissionalDoQuadro,
} from "./leitura-atestado";

const lido = {
  tipo: "atestado",
  numero: null,
  conselho: "CREA-MG",
  art_numero: "MG2025000001",
  contratante: "Prefeitura Municipal de Exemplo",
  contratante_cnpj: "11222333000181",
  contrato: "12/2025",
  valor: 1500.5,
  data_inicio: "2025-01-10",
  data_fim: "2025-05-10",
  objeto: "Iluminação pública",
  cidade: "Exemplo",
  uf: "MG",
  situacao: "em_andamento",
  com_execucao: true,
  atividades: ["execucao"],
  profissional_nome: "Fulano de Tal",
  profissional_registro: "MG-123456/D",
  empresa_executora: null,
  cobre_arts: ["A1", "A2"],
  codigos_crea: [{ codigo: "11.9", descricao: "IP", quantidade: 10, unidade: "un" }],
  quantitativos: [
    {
      categoria: "poste",
      descricao: "Poste 9 m",
      quantidade: 12,
      unidade: "un",
      especificacao: null,
      na_atividade_tecnica: true,
      observacao: "síntese",
    },
  ],
};
const quadro = [
  { id: "p1", nome: "Fulano de Tal", registro: "MG-123456/D" },
  { id: "p2", nome: "Beltrano", registro: "SP-999" },
];

describe("aplicarLeituraAtestado", () => {
  it("documento novo: preenche tudo, troca tipo/situação e liga o profissional", () => {
    const r = aplicarLeituraAtestado(paraForm(null), [], lido, quadro, { novo: true });
    expect(r.form.tipo).toBe("atestado");
    expect(r.form.situacao).toBe("em_andamento");
    expect(r.form.contratante_cnpj).toBe("11.222.333/0001-81");
    expect(r.form.valor).toBe(1500.5);
    expect(r.form.com_execucao).toBe("sim");
    expect(r.form.cobre_arts).toBe("A1\nA2");
    expect(r.form.codigos_crea).toHaveLength(1);
    expect(r.form.profissional_id).toBe("p1");
    expect(r.form.profissional_nome).toBe("Fulano de Tal");
    expect(r.linhas).toHaveLength(1);
    expect(r.linhas[0].sintese).toBe(true);
    expect(r.conflito).toBeNull();
    expect(r.preenchidos).toContain("quantitativos");
  });

  it("documento já cadastrado: só os vazios; tipo fica; quantitativos pedem confirmação", () => {
    const form = { ...paraForm({ tipo: "cat", contratante: "Já digitado", numero: "1/2020" }) };
    const linhas = [
      quantParaForm({ categoria: "outro", descricao: "linha antiga", quantidade: 1 }),
    ];
    const r = aplicarLeituraAtestado(form, linhas, lido, quadro);
    expect(r.form.tipo).toBe("cat");
    expect(r.form.situacao).toBe("concluida");
    expect(r.form.contratante).toBe("Já digitado");
    expect(r.form.numero).toBe("1/2020");
    expect(r.form.objeto).toBe("Iluminação pública");
    expect(r.linhas).toBe(linhas);
    expect(r.conflito).toEqual({ atuais: 1, lidos: 1 });
    expect(r.linhasLidas).toHaveLength(1);
    expect(r.preenchidos).not.toContain("contratante");
  });

  it("profissional fora do quadro: só o nome", () => {
    const r = aplicarLeituraAtestado(
      paraForm(null),
      [],
      { ...lido, profissional_nome: "Ciclano", profissional_registro: null },
      quadro,
      { novo: true }
    );
    expect(r.form.profissional_id).toBe("");
    expect(r.form.profissional_nome).toBe("Ciclano");
  });

  it("leitura vazia não muda nada", () => {
    const form = paraForm(null);
    const r = aplicarLeituraAtestado(form, [], {}, quadro, { novo: true });
    expect(r.preenchidos).toEqual([]);
    expect(r.form).toEqual(form);
  });
});

describe("profissionalDoQuadro", () => {
  it("registro primeiro, depois nome; ambíguo → null", () => {
    expect(profissionalDoQuadro(quadro, "Outro Nome", "123456")?.id).toBe("p1");
    expect(profissionalDoQuadro(quadro, "BELTRANO", null)?.id).toBe("p2");
    expect(
      profissionalDoQuadro([...quadro, { id: "p3", nome: "Beltrano" }], "Beltrano", null)
    ).toBeNull();
    expect(
      profissionalDoQuadro([{ ...quadro[0], ativo: false }], "Fulano de Tal", null)
    ).toBeNull();
  });
});

describe("CAT repetida", () => {
  it("compara o nº só com dígitos e barra, ignorando o próprio documento", () => {
    expect(numeroCat("CAT nº 3.239.747/2025")).toBe("3239747/2025");
    expect(numeroCat("s/n")).toBeNull();
    const acervo = [{ id: "a", numero: "3239747/2025" }];
    expect(catJaNoAcervo("CAT 3.239.747/2025", acervo)?.id).toBe("a");
    expect(catJaNoAcervo("3239747/2025", acervo, "a")).toBeNull();
    expect(catJaNoAcervo(null, acervo)).toBeNull();
  });
});

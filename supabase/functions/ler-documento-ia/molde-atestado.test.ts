import { test } from "node:test";
import assert from "node:assert/strict";
import {
  faltasAtestado,
  normalizarAtestado,
  promptAtestado,
  SCHEMA_ATESTADO,
} from "./molde-atestado.ts";

const base = {
  tipo: "cat",
  numero: "CAT nº 1234567/2025",
  conselho: "CREA-MG",
  art_numero: "MG20250000001",
  contratante: "Prefeitura Municipal de Exemplo",
  contratante_cnpj: "11.222.333/0001-81",
  contrato: "012/2025",
  valor: 125000.5,
  data_inicio: "2025-02-10",
  data_fim: "10/06/2025",
  objeto: "Manutenção da iluminação pública",
  cidade: "Exemplo",
  uf: "Minas Gerais",
  situacao: "concluida",
  com_execucao: true,
  atividades: ["execucao", "Projeto", "voar"],
  profissional_nome: "Fulano de Tal",
  profissional_registro: "MG-000000/D",
  empresa_executora: null,
  cobre_arts: ["A1", "A1", " "],
  codigos_crea: [
    { codigo: "11.9.12.1", descricao: "Iluminação pública", quantidade: 300, unidade: "un" },
    { codigo: null, descricao: null, quantidade: null, unidade: null },
  ],
  quantitativos: [
    {
      categoria: "luminaria_ip",
      descricao: "Luminária LED 100 W",
      quantidade: 120,
      unidade: null,
      especificacao: "100 W",
      na_atividade_tecnica: true,
      sintese: false,
    },
    {
      categoria: "luminaria_ip",
      descricao: "Luminária LED 150 W",
      quantidade: 180,
      unidade: "un",
      especificacao: "150 W",
      na_atividade_tecnica: true,
      sintese: false,
    },
    {
      categoria: "postes de aço",
      descricao: "Poste de aço 9 m",
      quantidade: "12",
      unidade: "un",
      especificacao: null,
      na_atividade_tecnica: false,
      sintese: true,
    },
    {
      categoria: "poste",
      descricao: "  ",
      quantidade: 1,
      unidade: "un",
      especificacao: null,
      na_atividade_tecnica: false,
      sintese: false,
    },
  ],
  avisos: ["Página 3 ilegível"],
};

test("normaliza a CAT lida: datas, UF, CNPJ, listas e quantitativos", () => {
  const { resultado: a, avisos } = normalizarAtestado(base);
  assert.equal(a.tipo, "cat");
  assert.equal(a.numero, "CAT nº 1234567/2025");
  assert.equal(a.contratante_cnpj, "11222333000181");
  assert.equal(a.valor, 125000.5);
  assert.equal(a.data_inicio, "2025-02-10");
  assert.equal(a.data_fim, "2025-06-10");
  assert.equal(a.uf, "MG");
  assert.deepEqual(a.atividades, ["execucao", "projeto"]);
  assert.deepEqual(a.cobre_arts, ["A1"]);
  assert.equal(a.codigos_crea.length, 1);
  assert.equal(a.profissional_registro, "MG-000000/D");
  // 3 linhas com descrição; a sem descrição sai com aviso
  assert.equal(a.quantitativos.length, 3);
  assert.ok(avisos.some((x) => x.includes("sem descrição")));
  // unidade vazia cai na da categoria
  assert.equal(a.quantitativos[0].unidade, "un");
  // categoria fora da lista vira "outro" com aviso
  assert.equal(a.quantitativos[2].categoria, "outro");
  assert.ok(avisos.some((x) => x.includes("fora da lista")));
  // uma síntese por categoria: a de maior quantidade quando nenhuma marcada
  const sint = a.quantitativos.filter((q) => q.observacao === "síntese");
  assert.deepEqual(
    sint.map((q) => q.descricao),
    ["Luminária LED 150 W", "Poste de aço 9 m"]
  );
  assert.equal(a.quantitativos[2].quantidade, 12);
  // aviso da própria IA chega
  assert.ok(avisos.includes("Página 3 ilegível"));
  assert.deepEqual(faltasAtestado(a), []);
});

test("dado ruim vira vazio com aviso, nunca erro", () => {
  const { resultado: a, avisos } = normalizarAtestado({
    tipo: "laudo",
    contratante_cnpj: "123",
    uf: "Atlântida",
    data_inicio: "31/02/2025",
    data_fim: "2024-01-01",
    valor: -5,
    situacao: "Em andamento",
    com_execucao: "talvez",
    quantitativos: "não é lista",
  });
  assert.equal(a.tipo, "cat");
  assert.equal(a.contratante_cnpj, null);
  assert.equal(a.uf, null);
  assert.equal(a.data_inicio, null);
  assert.equal(a.data_fim, "2024-01-01");
  assert.equal(a.valor, null);
  assert.equal(a.situacao, "em_andamento");
  assert.equal(a.com_execucao, null);
  assert.deepEqual(a.quantitativos, []);
  for (const trecho of ["Tipo", "CNPJ", "UF", "Início"]) {
    assert.ok(
      avisos.some((x) => x.includes(trecho)),
      `aviso de ${trecho}`
    );
  }
});

test("resposta que não é objeto não quebra", () => {
  const { resultado, avisos } = normalizarAtestado(null);
  assert.equal(resultado.tipo, "cat");
  assert.deepEqual(avisos, []);
  assert.deepEqual(faltasAtestado(resultado), ["o contratante", "o objeto", "o nº do documento"]);
});

test("atestado sem CAT não precisa de nº; no máximo 200 quantitativos", () => {
  const muitos = Array.from({ length: 205 }, (_, i) => ({
    categoria: "poste",
    descricao: `Poste ${i}`,
    quantidade: i,
    unidade: "un",
    especificacao: null,
    na_atividade_tecnica: false,
    sintese: false,
  }));
  const { resultado, avisos } = normalizarAtestado({
    tipo: "atestado",
    contratante: "X",
    objeto: "Y",
    quantitativos: muitos,
  });
  assert.equal(resultado.quantitativos.length, 200);
  assert.ok(avisos.some((x) => x.includes("mais de 200")));
  assert.deepEqual(faltasAtestado(resultado), []);
});

test("schema estrito: todo campo obrigatório e objetos fechados", () => {
  const s = SCHEMA_ATESTADO as {
    required: string[];
    properties: Record<string, unknown>;
    additionalProperties: boolean;
  };
  assert.equal(s.additionalProperties, false);
  assert.deepEqual([...s.required].sort(), Object.keys(s.properties).sort());
  assert.ok(promptAtestado().includes("luminaria_ip"));
});

// node --test supabase/functions/agente-despesas/casamento.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  avaliarDuplicidade,
  casarFornecedor,
  casarProjeto,
  chaveDiferenteDoCadastro,
  dataBrasilia,
  decidirNotaSozinha,
  nomesParecidos,
  escolherDespesaPorValor,
  escolherDocumento,
  formatarReais,
  tipoDoDocumento,
  type CandidataNota,
  type FornecedorCad,
  type LancamentoHistorico,
} from "./casamento.ts";
import { formatarCnpjTeste, gerarCnpj, gerarCpf } from "../_shared/financeiro/teste-ajudantes.ts";

const CNPJ = gerarCnpj("112223330001");
const CNPJ_EMPRESA = gerarCnpj("999888770001");
const CPF = gerarCpf("123456789");
const AGORA = new Date("2026-12-01T15:00:00Z");

const forn = (id: string, extra: Partial<FornecedorCad> = {}): FornecedorCad => ({
  id,
  nome: "Fornecedor " + id,
  cnpj: null,
  dados_bancarios: null,
  ...extra,
});

test("fornecedor pelo CNPJ com pontuação no cadastro", () => {
  const r = casarFornecedor(CNPJ, [], [forn("a", { cnpj: formatarCnpjTeste(CNPJ) }), forn("b")]);
  assert.equal(r.fornecedor?.id, "a");
  assert.equal(r.porDocumento, true);
});

test("fornecedor pela chave em dados_bancarios (regra de rótulo)", () => {
  const r = casarFornecedor(
    null,
    ["pix@exemplo.com.br"],
    [forn("a", { dados_bancarios: "Banco X, PIX pix@exemplo.com.br" })]
  );
  assert.equal(r.fornecedor?.id, "a");
  assert.equal(r.porDocumento, false);
  const cpf = casarFornecedor(
    null,
    [CPF],
    [
      forn("a", {
        dados_bancarios: `PIX: ${CPF.slice(0, 3)}.${CPF.slice(3, 6)}.${CPF.slice(6, 9)}-${CPF.slice(9)}`,
      }),
    ]
  );
  assert.equal(cpf.fornecedor?.id, "a");
});

test("dois fornecedores com o mesmo CNPJ: nenhum, com aviso; dois pela chave também", () => {
  const dois = casarFornecedor(CNPJ, [], [forn("a", { cnpj: CNPJ }), forn("b", { cnpj: CNPJ })]);
  assert.equal(dois.fornecedor, null);
  assert.deepEqual(dois.avisos, ["fornecedor_cadastro_ambiguo"]);
  const chave = casarFornecedor(
    null,
    ["x@exemplo.com.br"],
    [
      forn("a", { dados_bancarios: "x@exemplo.com.br" }),
      forn("b", { dados_bancarios: "x@exemplo.com.br" }),
    ]
  );
  assert.deepEqual(chave.avisos, ["fornecedor_cadastro_ambiguo"]);
});

test("documento: CNPJ da própria empresa é ignorado; dois distintos é ambíguo; nunca casa pelo nome", () => {
  assert.deepEqual(escolherDocumento([CNPJ_EMPRESA, CNPJ], CNPJ_EMPRESA), {
    documento: CNPJ,
    ambiguo: false,
  });
  assert.deepEqual(escolherDocumento([CNPJ, CPF], CNPJ_EMPRESA), {
    documento: null,
    ambiguo: true,
  });
  assert.deepEqual(escolherDocumento([CNPJ, CNPJ], null), { documento: CNPJ, ambiguo: false });
  const r = casarFornecedor(null, [], [forn("a", { nome: "Fornecedor Exemplo" })]);
  assert.equal(r.fornecedor, null);
});

test("chave diferente do cadastro: só casado pelo documento, com chave cadastrada", () => {
  const f = forn("a", { cnpj: CNPJ, dados_bancarios: "pix: pix@exemplo.com.br" });
  assert.equal(chaveDiferenteDoCadastro(f, true, ["outra@exemplo.com.br"]), true);
  assert.equal(chaveDiferenteDoCadastro(f, true, ["pix@exemplo.com.br"]), false);
  assert.equal(chaveDiferenteDoCadastro(f, false, ["outra@exemplo.com.br"]), false);
  assert.equal(
    chaveDiferenteDoCadastro(forn("b", { cnpj: CNPJ }), true, ["outra@exemplo.com.br"]),
    false
  );
  assert.equal(chaveDiferenteDoCadastro(f, true, []), false);
});

const projetos = [
  { id: "p1", nome: "Praça Central", titulo: "Reforma da Praça", numero_contrato: "023/2026" },
  { id: "p2", nome: "Escola Municipal", titulo: null, numero_contrato: "045/2026" },
];

test("projeto por nome, título, número de contrato e projeto_citado", () => {
  assert.equal(casarProjeto(projetos, "areia para a praça central", []).projeto?.id, "p1");
  assert.equal(casarProjeto(projetos, "material reforma da praca", []).projeto?.id, "p1");
  assert.equal(casarProjeto(projetos, "contrato 045/2026 areia", []).projeto?.id, "p2");
  assert.equal(casarProjeto(projetos, "areia", ["escola municipal"]).projeto?.id, "p2");
  assert.equal(casarProjeto(projetos, null, ["Escola"]).projeto?.id, "p2"); // citado com 4+ caracteres dentro do nome
});

test("projeto ambíguo e palavras inteiras; sem casamento fica em branco", () => {
  const amb = casarProjeto(projetos, "praça central e escola municipal", []);
  assert.equal(amb.projeto, null);
  assert.deepEqual(amb.ambiguos, ["Praça Central", "Escola Municipal"]);
  assert.equal(casarProjeto(projetos, "subpraça centralizada", []).projeto, null);
  assert.equal(casarProjeto(projetos, "nada a ver", []).projeto, null);
  assert.equal(casarProjeto([], "praça central", []).projeto, null);
});

const lanc = (extra: Partial<LancamentoHistorico> = {}): LancamentoHistorico => ({
  transacao_id: "t1",
  lote_id: "lote-antigo",
  criado_em: "2026-11-28T12:00:00Z",
  valor: 150,
  descricao: "Areia",
  arquivos_sha256: [],
  linha_digitavel: null,
  copia_e_cola_sha256: null,
  chaves_pix: [],
  remetente_hash: null,
  mesmo_grupo: true,
  ...extra,
});
const base = {
  valor: 150,
  arquivos_sha256: [],
  linha_digitavel: null,
  copia_e_cola_sha256: null,
  chave_nfe: null,
  chaves_pix: [],
};
const ctx = { agora: AGORA, loteId: "lote-novo", remetenteHash: null };

test("duplicidade pelo documento: SHA-256, linha e copia e cola; texto com descrição só se do mesmo grupo", () => {
  const h = {
    lancamentos: [
      lanc({ arquivos_sha256: ["aa"], linha_digitavel: "123", copia_e_cola_sha256: "cc" }),
    ],
    despesas: [],
  };
  for (const d of [
    { ...base, arquivos_sha256: ["aa"] },
    { ...base, linha_digitavel: "123" },
    { ...base, copia_e_cola_sha256: "cc" },
  ]) {
    const [a] = avaliarDuplicidade(d, h, ctx);
    assert.equal(a.codigo, "possivel_duplicada_documento");
    assert.equal(a.no_grupo, true);
    assert.equal(
      a.texto,
      "Possível duplicada: o mesmo documento já está na despesa de R$ 150,00, lançada em 28/11/2026 (Areia)."
    );
  }
  const lancada = {
    lancamentos: [],
    despesas: [
      {
        transacao_id: "t9",
        valor: 99,
        data: "2026-11-20",
        descricao: "Lançada à mão",
        chave_nfe: "9".repeat(44),
        observacoes: null,
        fornecedor_dados_bancarios: null,
        mesmo_grupo: false,
      },
    ],
  };
  const [b] = avaliarDuplicidade({ ...base, chave_nfe: "9".repeat(44) }, lancada, ctx);
  assert.equal(
    b.texto,
    "Possível duplicada: o mesmo documento já está na despesa de R$ 99,00, lançada em 20/11/2026."
  );
  assert.equal(b.detalhe, "Lançada à mão");
  assert.deepEqual(
    avaliarDuplicidade(
      { ...base, arquivos_sha256: ["aa"] },
      {
        lancamentos: [lanc({ arquivos_sha256: ["aa"], criado_em: "2026-04-01T00:00:00Z" })],
        despesas: [],
      },
      ctx
    ),
    []
  );
});

test("duplicidade por valor e chave: lançamento em 7 dias, despesa viva pelo bloco de observações e pelo cadastro", () => {
  const d = { ...base, chaves_pix: ["pix@exemplo.com.br"] };
  const [a] = avaliarDuplicidade(
    d,
    { lancamentos: [lanc({ chaves_pix: ["pix@exemplo.com.br"] })], despesas: [] },
    ctx
  );
  assert.equal(a.codigo, "possivel_duplicada_valor_chave");
  assert.equal(
    a.texto,
    "Possível duplicada: já há despesa de R$ 150,00 para a mesma chave PIX, lançada em 28/11/2026 (Areia)."
  );
  assert.deepEqual(
    avaliarDuplicidade(
      d,
      {
        lancamentos: [
          lanc({ chaves_pix: ["pix@exemplo.com.br"], criado_em: "2026-11-20T00:00:00Z" }),
        ],
        despesas: [],
      },
      ctx
    ),
    []
  );
  assert.deepEqual(
    avaliarDuplicidade(
      d,
      { lancamentos: [lanc({ chaves_pix: ["pix@exemplo.com.br"], valor: 151 })], despesas: [] },
      ctx
    ),
    []
  );
  const obs =
    "livre\n\n=== Dados para pagamento (copiados do pedido, sem alteração) ===\nChave PIX (e-mail): pix@exemplo.com.br\n=== Texto original do pedido ===\nx\n=== Fim do pedido ===";
  const viva = {
    transacao_id: "t2",
    valor: 150,
    data: "2026-11-27",
    descricao: "Antiga",
    chave_nfe: null,
    observacoes: obs,
    fornecedor_dados_bancarios: null,
    mesmo_grupo: false,
  };
  assert.equal(
    avaliarDuplicidade(d, { lancamentos: [], despesas: [viva] }, ctx)[0].codigo,
    "possivel_duplicada_valor_chave"
  );
  const viva2 = {
    ...viva,
    observacoes: null,
    fornecedor_dados_bancarios: "PIX pix@exemplo.com.br",
  };
  assert.equal(
    avaliarDuplicidade(d, { lancamentos: [], despesas: [viva2] }, ctx)[0].codigo,
    "possivel_duplicada_valor_chave"
  );
  assert.deepEqual(
    avaliarDuplicidade(d, { lancamentos: [], despesas: [{ ...viva2, data: "2026-11-01" }] }, ctx),
    []
  );
});

test("duplicidade pela mesma pessoa e valor em 48 h; valor 0 nunca", () => {
  const h = {
    lancamentos: [lanc({ remetente_hash: "rr", criado_em: "2026-12-01T10:00:00Z" })],
    despesas: [],
  };
  const [a] = avaliarDuplicidade(base, h, { ...ctx, remetenteHash: "rr" });
  assert.equal(a.codigo, "possivel_duplicada_mesmo_remetente");
  assert.equal(a.no_grupo, true);
  assert.deepEqual(avaliarDuplicidade(base, h, { ...ctx, remetenteHash: "outro" }), []);
  assert.deepEqual(
    avaliarDuplicidade({ ...base, valor: 0 }, h, { ...ctx, remetenteHash: "rr" }),
    []
  );
});

test("não se acusa contra lançamentos do próprio lote (retomada)", () => {
  const h = {
    lancamentos: [
      lanc({
        lote_id: "lote-novo",
        arquivos_sha256: ["aa"],
        remetente_hash: "rr",
        criado_em: "2026-12-01T14:00:00Z",
      }),
    ],
    despesas: [],
  };
  assert.deepEqual(
    avaliarDuplicidade({ ...base, arquivos_sha256: ["aa"] }, h, { ...ctx, remetenteHash: "rr" }),
    []
  );
});

const cand = (id: string, extra: Partial<CandidataNota> = {}): CandidataNota => ({
  transacao_id: id,
  descricao: "d",
  fornecedor_nome: null,
  projeto_nome: null,
  valor: 100,
  status: "em_aberto",
  data: "2026-11-30",
  data_vencimento: null,
  mesmo_documento: true,
  mesmo_valor: true,
  tem_nota: false,
  ...extra,
});

test("D6(b): exatas_total 1 anexa; 2 ou mais aguarda (inclusive com uma só no corte); 0 nota vira despesa, recibo aguarda", () => {
  assert.deepEqual(
    decidirNotaSozinha("nota_fiscal", {
      exatas_total: 1,
      candidatas: [cand("a"), cand("b", { mesmo_valor: false })],
    }),
    { acao: "anexar", transacao_id: "a" }
  );
  const dois = decidirNotaSozinha("recibo", {
    exatas_total: 2,
    candidatas: [cand("a"), cand("b", { mesmo_valor: false })],
  });
  assert.deepEqual(dois, { acao: "aguardando", candidatas: [cand("a")] });
  assert.deepEqual(
    decidirNotaSozinha("nota_fiscal", {
      exatas_total: 0,
      candidatas: [cand("c", { mesmo_documento: false })],
    }),
    { acao: "criar_despesa" }
  );
  const rec = decidirNotaSozinha("recibo", {
    exatas_total: 0,
    candidatas: [cand("c", { mesmo_documento: false })],
  });
  assert.equal(rec.acao, "aguardando");
  assert.equal(rec.acao === "aguardando" && rec.candidatas.length, 1);
  assert.deepEqual(decidirNotaSozinha("recibo", { exatas_total: 0, candidatas: [] }), {
    acao: "aguardando",
    candidatas: [],
  });
});

test("D6(a): a despesa com o mesmo valor (até R$ 0,10), se for exatamente uma", () => {
  assert.equal(escolherDespesaPorValor([100, 200], 200.05), 1);
  assert.equal(escolherDespesaPorValor([100, 100.05], 100), null);
  assert.equal(escolherDespesaPorValor([100, 200], 300), null);
  assert.equal(escolherDespesaPorValor([100], null), null);
});

test("tipo do documento: nfe, nfce, nfse, cupom ou chave de NF-e é nota fiscal; o resto é recibo", () => {
  for (const tipo of ["nfe", "nfce", "nfse", "cupom"] as const)
    assert.equal(tipoDoDocumento({ tipo, chave: null }), "nota_fiscal");
  assert.equal(tipoDoDocumento({ tipo: "outro", chave: "1".repeat(44) }), "nota_fiscal");
  assert.equal(tipoDoDocumento({ tipo: "recibo", chave: null }), "recibo");
  assert.equal(tipoDoDocumento({ tipo: "outro", chave: null }), "recibo");
});

test("datas e dinheiro: Brasília às 23:30 é o mesmo dia; formato brasileiro", () => {
  assert.equal(dataBrasilia("2026-12-02T02:30:00Z"), "2026-12-01");
  assert.equal(dataBrasilia("2026-12-01T03:00:00Z"), "2026-12-01");
  assert.equal(formatarReais(1250), "1.250,00");
  assert.equal(formatarReais(0.5), "0,50");
  assert.equal(formatarReais(1234567.8), "1.234.567,80");
});

test("projeto pelo núcleo do nome: 'PM Vereda Exemplar - TO', 'Prefeitura de Exemplópolis', 'Administrativo'", () => {
  const ps = [
    { id: "p1", nome: "PM Vereda Exemplar - TO", titulo: null, numero_contrato: null },
    { id: "p2", nome: "Prefeitura de Exemplópolis", titulo: null, numero_contrato: null },
    { id: "p3", nome: "Administrativo", titulo: null, numero_contrato: null },
    {
      id: "p4",
      nome: "ADMINISTRADORA EXEMPLO DE IMÓVEIS LTDA",
      titulo: null,
      numero_contrato: null,
    },
  ];
  assert.equal(casarProjeto(ps, "Refletora Vereda Exemplar", []).projeto?.id, "p1");
  assert.equal(
    casarProjeto(ps, "Pintura Eletrostática, Projeto Exemplópolis", []).projeto?.id,
    "p2"
  );
  assert.equal(casarProjeto(ps, "Manutenção caminhão", ["Projeto Exemplópolis"]).projeto?.id, "p2");
  assert.equal(casarProjeto(ps, "Hotel Exemplo\nProjeto Administração", []).projeto?.id, "p3");
  // só uma parte do núcleo não casa
  assert.equal(casarProjeto(ps, "Vereda Serena", []).projeto, null);
  assert.equal(casarProjeto(ps, "Pagar o pedreiro", []).projeto, null);
});

test("revisão 08/12 (5ª): projeto pelo núcleo só com as palavras juntas; uma palavra só com pista de obra; o exato manda", () => {
  const ps = [
    { id: "q1", nome: "PM Gervásio Exemplo - RR", titulo: null, numero_contrato: null },
    { id: "q2", nome: "PM Exemplino - RR", titulo: null, numero_contrato: null },
    { id: "q3", nome: "PM Tijolo Novo - AC", titulo: null, numero_contrato: null },
    { id: "q4", nome: "PM Joaquimburgo - AP", titulo: null, numero_contrato: null },
    { id: "q5", nome: "PM Vila Exemplo - TO", titulo: null, numero_contrato: "901/2099" },
    { id: "q6", nome: "Prefeitura de Vila Exemplo", titulo: null, numero_contrato: "902/2098" },
  ];
  assert.equal(
    casarProjeto(ps, "Pagar o Gervásio R$ 450,00, conforme o exemplo", []).projeto,
    null
  );
  assert.equal(casarProjeto(ps, "Pagar diária do Exemplino R$ 150,00", []).projeto, null);
  assert.equal(casarProjeto(ps, "Tijolo baiano 9 furos novo 1000 un", []).projeto, null);
  assert.equal(casarProjeto(ps, "Pagar diária do Joaquim R$ 150,00", []).projeto, null);
  assert.equal(casarProjeto(ps, "Material para a obra de Exemplino", []).projeto?.id, "q2");
  assert.equal(casarProjeto(ps, "Combustível Tijolo Novo", []).projeto?.id, "q3");
  assert.equal(
    casarProjeto(ps, "Vila Exemplo contrato 901/2099: diária R$ 150,00", []).projeto?.id,
    "q5"
  );
});

test("nota que chega depois: anexa pelo nome só à despesa do mesmo valor, sem nota e SEM CPF/CNPJ conhecido", () => {
  const semDoc = cand("a", {
    mesmo_documento: false,
    fornecedor_nome: "Pecas Exemplo",
    tem_documento: false,
  });
  assert.deepEqual(
    decidirNotaSozinha(
      "nota_fiscal",
      { exatas_total: 0, candidatas: [semDoc] },
      "PECAS EXEMPLO & ACESSORIOS LTDA"
    ),
    { acao: "anexar", transacao_id: "a" }
  );
  // a despesa é de um fornecedor com outro CNPJ: nunca é "a mesma compra"
  assert.deepEqual(
    decidirNotaSozinha(
      "nota_fiscal",
      { exatas_total: 0, candidatas: [{ ...semDoc, tem_documento: true }] },
      "PECAS EXEMPLO & ACESSORIOS LTDA"
    ),
    { acao: "criar_despesa" }
  );
  // resposta antiga, sem a coluna: não anexa por nome
  const { tem_documento: _x, ...semColuna } = semDoc;
  assert.deepEqual(
    decidirNotaSozinha(
      "nota_fiscal",
      { exatas_total: 0, candidatas: [semColuna] },
      "PECAS EXEMPLO LTDA"
    ),
    { acao: "criar_despesa" }
  );
  // duas iguais: aguarda
  const duas = decidirNotaSozinha(
    "nota_fiscal",
    { exatas_total: 0, candidatas: [semDoc, { ...semDoc, transacao_id: "b" }] },
    "PECAS EXEMPLO LTDA"
  );
  assert.equal(duas.acao, "aguardando");
});

test("nomes parecidos: o nome curto de uma palavra só casa com a marca (1ª palavra, fora do ramo)", () => {
  assert.equal(nomesParecidos("Pecas Exemplo", "PECAS EXEMPLO & ACESSORIOS LTDA"), true);
  assert.equal(nomesParecidos("Posto", "Auto Posto Primavera"), false);
  assert.equal(nomesParecidos("Joao", "Supermercado Sao Joao Ltda"), false);
  assert.equal(nomesParecidos("Exemplar", "EXEMPLAR LTDA"), true);
  // a marca de uma palavra casa com a razão social que começa por ela
  assert.equal(nomesParecidos("Exemplar", "EXEMPLAR SEGUROS GERAIS S.A."), true);
  assert.equal(nomesParecidos("Papelaria", "PAPELARIA EXEMPLO COMERCIO LTDA"), true);
  assert.equal(nomesParecidos("Mercado", "MERCADO EXEMPLO LTDA"), false, "palavra de ramo");
  assert.equal(nomesParecidos("Exemplar", null), false);
});

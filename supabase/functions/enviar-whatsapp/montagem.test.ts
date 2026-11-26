// Roda com Node 23.6+ (type stripping):  node --test supabase/functions/enviar-whatsapp/montagem.test.ts
//
// Do pedido à mensagem (Lote 3, E3), contra um banco de mentira que aplica os filtros de verdade (eq, in, is):
// o telefone e os campos do texto vêm do banco da EMPRESA DA SESSÃO, registro de outra empresa responde igual a
// registro que não existe, e nada do corpo vira texto livre ou link. Dados sintéticos.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MENSAGEM_NAO_ENCONTRADO,
  montarPedido,
  resumoDoErroDoEnvio,
  type PayloadDoToken,
} from "./montagem.ts";
import { interpretarPedido, type PedidoPorModelo } from "./pedido.ts";
import { montarMensagem } from "./modelos.ts";

const E = "00000000-0000-4000-8000-0000000000e1"; // empresa da sessão
const OUTRA = "00000000-0000-4000-8000-0000000000e2";
const F = "00000000-0000-4000-8000-000000000001";
const F_OUTRA = "00000000-0000-4000-8000-000000000002";
const F_APAGADO = "00000000-0000-4000-8000-000000000003";
const F_SEM_FONE = "00000000-0000-4000-8000-000000000004";
const F_FONE_RUIM = "00000000-0000-4000-8000-000000000005";
const F_SEM_ACESSO = "00000000-0000-4000-8000-000000000006";
const F_INATIVO = "00000000-0000-4000-8000-000000000007";
const F_ATIVO_NULO = "00000000-0000-4000-8000-000000000008";
const F_VINC_OFF = "00000000-0000-4000-8000-000000000009";
const F_VINC_NULO = "00000000-0000-4000-8000-00000000000a";
const CRED = "00000000-0000-4000-8000-0000000000c1";
const CURSO = "00000000-0000-4000-8000-0000000000a1";
const CURSO_APAGADO = "00000000-0000-4000-8000-0000000000a2";
const M1 = "00000000-0000-4000-8000-000000000011";
const M2 = "00000000-0000-4000-8000-000000000012";
const M_OUTRO_FUNC = "00000000-0000-4000-8000-000000000013";
const M_OUTRA_EMPRESA = "00000000-0000-4000-8000-000000000014";
const D = "00000000-0000-4000-8000-000000000021";
const D_PENDENTE = "00000000-0000-4000-8000-000000000022";
const D_OUTRO = "00000000-0000-4000-8000-000000000023";
const FORN = "00000000-0000-4000-8000-0000000000f1";
const FORN_OUTRO = "00000000-0000-4000-8000-0000000000f2";
const FORN_OUTRA_EMPRESA = "00000000-0000-4000-8000-0000000000f3";
const REC = "00000000-0000-4000-8000-000000000031";
const REC_ANTIGO = "00000000-0000-4000-8000-000000000032";
const TX = "00000000-0000-4000-8000-000000000041";
const AGORA = Date.parse("2026-11-25T12:00:00Z");
const PORTAL = "https://www.sigoobras.com.br/PortalFuncionario";

type Linha = Record<string, unknown>;

/** Banco de mentira: `from().select().eq().in().is()` com `maybeSingle()` ou `await` da lista. */
function bancoDeMentira(tabelas: Record<string, Linha[]>, { falhar = "" } = {}) {
  const lidas: string[] = [];
  return {
    lidas,
    from(tabela: string) {
      const filtros: [string, string, unknown][] = [];
      const linhas = () =>
        (tabelas[tabela] ?? []).filter((r) =>
          filtros.every(([op, c, v]) =>
            op === "eq"
              ? r[c] === v
              : op === "in"
                ? (v as unknown[]).includes(r[c])
                : (r[c] ?? null) === v
          )
        );
      const resposta = () => {
        lidas.push(tabela);
        return falhar === tabela
          ? { data: null, error: { message: "fora do ar" } }
          : { data: linhas(), error: null };
      };
      const q = {
        select: () => q,
        eq: (c: string, v: unknown) => (filtros.push(["eq", c, v]), q),
        in: (c: string, v: unknown[]) => (filtros.push(["in", c, v]), q),
        is: (c: string, v: unknown) => (filtros.push(["is", c, v]), q),
        maybeSingle: () => {
          const r = resposta();
          return Promise.resolve({ data: r.data ? (r.data[0] ?? null) : null, error: r.error });
        },
        then: (ok: (v: unknown) => unknown, erro?: (e: unknown) => unknown) =>
          Promise.resolve(resposta()).then(ok, erro),
      };
      return q;
    },
  };
}

function tabelas(): Record<string, Linha[]> {
  const func = (id: string, extra: Linha = {}) => ({
    id,
    empresa_id: E,
    cpf: "52998224725",
    ativo: true,
    deleted_at: null,
    nome_completo: "Fulano de Tal",
    data_admissao: null,
    telefone: "(11) 99999-0000",
    ...extra,
  });
  return {
    funcionario: [
      func(F),
      func(F_OUTRA, { empresa_id: OUTRA }),
      func(F_APAGADO, { deleted_at: "2026-01-01T00:00:00Z" }),
      func(F_SEM_FONE, { telefone: null }),
      func(F_FONE_RUIM, { telefone: "(11) 89999-0000" }),
      func(F_SEM_ACESSO),
      func(F_INATIVO, { ativo: false }),
      func(F_ATIVO_NULO, { ativo: null }),
      func(F_VINC_OFF),
      func(F_VINC_NULO),
    ],
    funcionario_portal_acesso: [
      {
        funcionario_id: F,
        empresa_id: E,
        credencial_id: CRED,
        ativo: true,
        sessao_versao: 1,
        provisoria_hash: HASH,
        provisoria_criada_em: "2026-11-24T12:00:00Z",
        provisoria_expira_em: "2026-12-01T12:00:00Z",
        geracao_liberada: null,
        confirmado_em: null,
        ultimo_acesso: null,
      },
      ...[
        [F_VINC_OFF, false],
        [F_VINC_NULO, null],
      ].map(([funcionario_id, ativo]) => ({
        funcionario_id,
        empresa_id: E,
        credencial_id: CRED,
        ativo,
        sessao_versao: 1,
        provisoria_hash: HASH,
        provisoria_criada_em: "2026-11-24T12:00:00Z",
        provisoria_expira_em: "2026-12-01T12:00:00Z",
        geracao_liberada: null,
        confirmado_em: null,
        ultimo_acesso: null,
      })),
    ],
    portal_credencial: [
      {
        id: CRED,
        usuario: "52998224725",
        tipo: "cpf",
        senha_hash: null,
        senha_geracao: 0,
        senha_origem_empresa_id: null,
        sessao_versao: 1,
        tentativas: 0,
        bloqueado_ate: null,
      },
    ],
    treinamento_curso: [
      { id: CURSO, empresa_id: E, nome: "NR-10 Básico", deleted_at: null },
      { id: CURSO_APAGADO, empresa_id: E, nome: "Antigo", deleted_at: "2026-01-01T00:00:00Z" },
    ],
    treinamento_matricula: [
      { id: M1, empresa_id: E, funcionario_id: F, curso_id: CURSO, deleted_at: null },
      { id: M2, empresa_id: E, funcionario_id: F, curso_id: CURSO_APAGADO, deleted_at: null },
      {
        id: M_OUTRO_FUNC,
        empresa_id: E,
        funcionario_id: F_SEM_ACESSO,
        curso_id: CURSO,
        deleted_at: null,
      },
      {
        id: M_OUTRA_EMPRESA,
        empresa_id: OUTRA,
        funcionario_id: F,
        curso_id: CURSO,
        deleted_at: null,
      },
    ],
    treinamento_duvida: [
      {
        id: D,
        empresa_id: E,
        funcionario_id: F,
        curso_id: CURSO,
        resposta: "Sim.",
        deleted_at: null,
      },
      {
        id: D_PENDENTE,
        empresa_id: E,
        funcionario_id: F,
        curso_id: CURSO,
        resposta: null,
        deleted_at: null,
      },
      {
        id: D_OUTRO,
        empresa_id: E,
        funcionario_id: F_SEM_ACESSO,
        curso_id: CURSO,
        resposta: "Sim.",
        deleted_at: null,
      },
    ],
    fornecedor: [
      { id: FORN, empresa_id: E, telefone: "11 3333-0000", deleted_at: null },
      { id: FORN_OUTRO, empresa_id: E, telefone: "11 3333-0001", deleted_at: null },
      { id: FORN_OUTRA_EMPRESA, empresa_id: OUTRA, telefone: "11 3333-0002", deleted_at: null },
    ],
    recibo_pagamento: [
      {
        id: REC,
        empresa_id: E,
        fornecedor_id: FORN,
        transacao_id: TX,
        codigo: "AB12-CD34",
        dados: {
          empresa: { nome: "Empresa Teste" },
          pagamento: { valor: 10, data_pagamento: "2026-11-20", descricao: "Brita" },
        },
        deleted_at: null,
      },
      {
        id: REC_ANTIGO,
        empresa_id: E,
        fornecedor_id: null,
        transacao_id: TX,
        codigo: "ZZ99",
        dados: {},
        deleted_at: null,
      },
    ],
    transacao_financeira: [{ id: TX, empresa_id: E, fornecedor_id: FORN_OUTRO }],
  };
}

const TOKEN = "cGF5bG9hZA.YXNzaW5hdHVyYQ";
// "hash" de mentira: o comparador injetado aceita só a senha cujo hash é "h:" + senha (o index usa bcrypt)
const SENHA = "ABCD2345";
const HASH = "h:" + SENHA;
const comparadas: string[] = [];
const tokens: Record<string, PayloadDoToken> = {
  [TOKEN]: { scope: "recibo_fornecedor", empresa_id: E, recibo_id: REC },
  "outro.recibo": { scope: "recibo_fornecedor", empresa_id: E, recibo_id: REC_ANTIGO },
  "outra.empresa": { scope: "recibo_fornecedor", empresa_id: OUTRA, recibo_id: REC },
  "fornecedor.portal": { scope: "fornecedor", empresa_id: E, recibo_id: REC },
};
const amb = (extra = {}) => ({
  empresaId: E,
  origem: null,
  agora: AGORA,
  verificarToken: async (t: string) => tokens[t] ?? null,
  compararSenha: async (senha: string, hash: string) => {
    comparadas.push(senha);
    return hash === "h:" + senha;
  },
  ...extra,
});

function pedido(body: Record<string, unknown>): PedidoPorModelo {
  const r = interpretarPedido(body, { aceitarFormatoAntigo: false });
  assert.ok(r.ok, JSON.stringify(r));
  return (r as { pedido: PedidoPorModelo }).pedido;
}
// deno-lint-ignore no-explicit-any
async function montar(body: Record<string, unknown>, extra = {}, banco?: any) {
  return await montarPedido(banco ?? bancoDeMentira(tabelas()), amb(extra), pedido(body));
}
// deno-lint-ignore no-explicit-any
const recusa = (r: any, status: number, codigo: string) => {
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.equal(r.status, status, JSON.stringify(r));
  assert.equal(r.codigo, codigo, JSON.stringify(r));
};

// ------------------------------------------------------------------------------------ destinatário

test("funcionário de OUTRA empresa, apagado ou inexistente: o mesmo 404", async () => {
  for (const id of [F_OUTRA, F_APAGADO, "00000000-0000-4000-8000-000000000099"]) {
    const r = await montar({ tipo: "treinamento_aviso", funcionario_id: id });
    recusa(r, 404, "NAO_ENCONTRADO");
    assert.equal((r as { mensagem: string }).mensagem, MENSAGEM_NAO_ENCONTRADO);
  }
});

test("o telefone é o do cadastro; sem telefone ou inválido = 400 SEM_TELEFONE", async () => {
  const r = await montar({ tipo: "treinamento_aviso", funcionario_id: F });
  assert.equal(r.ok && r.numero, "5511999990000");
  recusa(
    await montar({ tipo: "treinamento_aviso", funcionario_id: F_SEM_FONE }),
    400,
    "SEM_TELEFONE"
  );
  recusa(
    await montar({ tipo: "treinamento_aviso", funcionario_id: F_FONE_RUIM }),
    400,
    "SEM_TELEFONE"
  );
});

test("o link sai do endereço oficial; o Origin só escolhe o de desenvolvimento", async () => {
  const oficial = await montar(
    { tipo: "treinamento_aviso", funcionario_id: F },
    {
      origem: "https://golpe.exemplo.test",
    }
  );
  assert.ok(oficial.ok && oficial.texto.includes(PORTAL));
  assert.ok(oficial.ok && !oficial.texto.includes("golpe"));
  const dev = await montar(
    { tipo: "treinamento_aviso", funcionario_id: F },
    {
      origem: "http://localhost:5173",
    }
  );
  assert.ok(dev.ok && dev.texto.includes("http://localhost:5173/PortalFuncionario"));
});

test("erro de leitura lança (vira 500), nunca vira 'não encontrado'", async () => {
  await assert.rejects(
    montar(
      { tipo: "treinamento_aviso", funcionario_id: F },
      {},
      bancoDeMentira(tabelas(), { falhar: "funcionario" })
    ),
    /funcionário: fora do ar/
  );
});

// ---------------------------------------------------------------------------------- credenciais

test("portal_credenciais: o usuário vem do banco, só a senha vem do pedido", async () => {
  const r = await montar({
    tipo: "portal_credenciais",
    funcionario_id: F,
    dados: { senha: "ABCD2345" },
  });
  assert.ok(r.ok);
  assert.equal(
    r.texto,
    montarMensagem("portal_credenciais", {
      nome: "Fulano de Tal",
      usuario: "52998224725",
      senha: "ABCD2345",
      urlPortal: PORTAL,
    })
  );
  recusa(
    await montar({
      tipo: "portal_credenciais",
      funcionario_id: F_SEM_ACESSO,
      dados: { senha: "ABCD2345" },
    }),
    409,
    "SEM_ACESSO"
  );
});

test("treinamento_aviso/entrega_ciencia: credenciais só quando veio a senha", async () => {
  const sem = await montar({ tipo: "entrega_ciencia", funcionario_id: F_SEM_ACESSO });
  assert.ok(sem.ok);
  assert.equal(
    sem.texto,
    montarMensagem("entrega_ciencia", { urlPortal: PORTAL, credenciais: null })
  );
  const com = await montar({
    tipo: "treinamento_aviso",
    funcionario_id: F,
    dados: { senha: SENHA },
  });
  assert.ok(com.ok);
  assert.equal(
    com.texto,
    montarMensagem("treinamento_aviso", {
      urlPortal: PORTAL,
      credenciais: { usuario: "52998224725", senha: SENHA },
    })
  );
  recusa(
    await montar({
      tipo: "treinamento_aviso",
      funcionario_id: F_SEM_ACESSO,
      dados: { senha: SENHA },
    }),
    409,
    "SEM_ACESSO"
  );
});

// ------------------------------------------------------------------------------------- atrasados

test("treinamento_atrasado: cursos pelo banco, prazo do pedido, frase do primeiro acesso pelo status", async () => {
  const r = await montar({
    tipo: "treinamento_atrasado",
    funcionario_id: F,
    dados: {
      itens: [
        { matricula_id: M2, limite: "2026-09-01" },
        { matricula_id: M1.toUpperCase(), limite: "2026-10-01" },
      ],
    },
  });
  assert.ok(r.ok);
  assert.equal(
    r.texto,
    montarMensagem("treinamento_atrasado", {
      nome: "Fulano de Tal",
      itens: [
        { cursoNome: "(curso removido)", limite: "2026-09-01" },
        { cursoNome: "NR-10 Básico", limite: "2026-10-01" },
      ],
      urlPortal: PORTAL,
      // o vínculo tem provisória pendente e no prazo: "aguardando_provisoria"
      primeiroAcessoPendente: true,
    })
  );
  // provisória vencida (não está mais "aguardando"): a frase comum
  const comum = await montar(
    {
      tipo: "treinamento_atrasado",
      funcionario_id: F,
      dados: { itens: [{ matricula_id: M1, limite: "2026-10-01" }] },
    },
    { agora: Date.parse("2026-12-05T00:00:00Z") }
  );
  assert.ok(
    comum.ok && comum.texto.endsWith("a sua senha. Se não conseguir entrar, fale com o RH.")
  );
});

test("treinamento_atrasado: sem vínculo ou com vínculo não ativo = 409 SEM_ACESSO (a tela deixa de fora)", async () => {
  recusa(
    await montar({
      tipo: "treinamento_atrasado",
      funcionario_id: F_SEM_ACESSO,
      dados: { itens: [{ matricula_id: M_OUTRO_FUNC, limite: "2026-10-01" }] },
    }),
    409,
    "SEM_ACESSO"
  );
});

// ---------------------------------------------------------------- reforços pós-revisão

test("senha provisória: só a que bate com o hash guardado e ainda vale; o resto, a mesma recusa", async () => {
  const errada = await montar({
    tipo: "portal_credenciais",
    funcionario_id: F,
    dados: { senha: "ZZZZ9999" },
  });
  recusa(errada, 400, "CREDENCIAIS_INVALIDAS");
  const vencida = await montar(
    { tipo: "portal_credenciais", funcionario_id: F, dados: { senha: SENHA } },
    { agora: Date.parse("2026-12-05T00:00:00Z") }
  );
  recusa(vencida, 400, "CREDENCIAIS_INVALIDAS");
  // a mensagem não diz qual parte falhou
  assert.equal(
    (errada as { mensagem: string }).mensagem,
    (vencida as { mensagem: string }).mensagem
  );
  assert.doesNotMatch((errada as { mensagem: string }).mensagem, /hash|venc|expir|errad/i);
  // também nos avisos que levam credenciais
  for (const tipo of ["treinamento_aviso", "entrega_ciencia"]) {
    recusa(
      await montar({ tipo, funcionario_id: F, dados: { senha: "ZZZZ9999" } }),
      400,
      "CREDENCIAIS_INVALIDAS"
    );
  }
  // e a comparação de verdade foi feita (não só o formato)
  comparadas.length = 0;
  assert.ok(
    (await montar({ tipo: "portal_credenciais", funcionario_id: F, dados: { senha: SENHA } })).ok
  );
  assert.deepEqual(comparadas, [SENHA]);
});

test("vínculo não ativo (falso ou nulo: critério estrito) não recebe credenciais: 409 SEM_ACESSO", async () => {
  for (const id of [F_VINC_OFF, F_VINC_NULO]) {
    recusa(
      await montar({ tipo: "portal_credenciais", funcionario_id: id, dados: { senha: SENHA } }),
      409,
      "SEM_ACESSO"
    );
    recusa(
      await montar({ tipo: "treinamento_aviso", funcionario_id: id, dados: { senha: SENHA } }),
      409,
      "SEM_ACESSO"
    );
  }
});

test("ex-funcionário (ativo = false) é 'não encontrado'; ativo nulo de cadastro antigo segue como a tela", async () => {
  recusa(
    await montar({ tipo: "treinamento_aviso", funcionario_id: F_INATIVO }),
    404,
    "NAO_ENCONTRADO"
  );
  assert.ok((await montar({ tipo: "treinamento_aviso", funcionario_id: F_ATIVO_NULO })).ok);
});

test("resumoDoErroDoEnvio: só o código, nunca o corpo da Evolution", () => {
  const corpo =
    'Evolution 400: {"text":"Senha provisória: ABCD2345 https://x/ReciboPagamento?token=a.b"}';
  assert.equal(resumoDoErroDoEnvio(corpo), "Evolution 400");
  assert.equal(
    resumoDoErroDoEnvio("Evolution: tempo esgotado (sem resposta em 12 s)"),
    "Evolution: tempo esgotado"
  );
  assert.equal(resumoDoErroDoEnvio("fetch failed: ABCD2345"), "falha no envio");
  assert.equal(resumoDoErroDoEnvio(undefined), "falha no envio");
});

test("treinamento_atrasado: matrícula de outro funcionário ou de outra empresa = 404", async () => {
  for (const m of [M_OUTRO_FUNC, M_OUTRA_EMPRESA, "00000000-0000-4000-8000-000000000099"]) {
    recusa(
      await montar({
        tipo: "treinamento_atrasado",
        funcionario_id: F,
        dados: {
          itens: [
            { matricula_id: M1, limite: "2026-10-01" },
            { matricula_id: m, limite: "2026-10-01" },
          ],
        },
      }),
      404,
      "NAO_ENCONTRADO"
    );
  }
});

// ---------------------------------------------------------------------------------------- dúvida

test("duvida_respondida: a dúvida é do funcionário, desta empresa e já tem resposta", async () => {
  const r = await montar({ tipo: "duvida_respondida", funcionario_id: F, dados: { duvida_id: D } });
  assert.ok(r.ok);
  assert.equal(
    r.texto,
    montarMensagem("duvida_respondida", { cursoNome: "NR-10 Básico", urlPortal: PORTAL })
  );
  // dúvida de outro funcionário (mandaria o aviso ao telefone errado) e dúvida sem resposta
  recusa(
    await montar({ tipo: "duvida_respondida", funcionario_id: F, dados: { duvida_id: D_OUTRO } }),
    404,
    "NAO_ENCONTRADO"
  );
  recusa(
    await montar({
      tipo: "duvida_respondida",
      funcionario_id: F,
      dados: { duvida_id: D_PENDENTE },
    }),
    404,
    "NAO_ENCONTRADO"
  );
});

// ---------------------------------------------------------------------------------------- recibo

test("recibo_quitacao: texto do recibo congelado e link com o token conferido", async () => {
  const r = await montar({
    tipo: "recibo_quitacao",
    fornecedor_id: FORN,
    dados: { recibo_id: REC, token: TOKEN },
  });
  assert.ok(r.ok);
  assert.equal(r.numero, "551133330000");
  assert.equal(
    r.texto,
    montarMensagem("recibo_quitacao", {
      recibo: {
        codigo: "AB12-CD34",
        dados: {
          empresa: { nome: "Empresa Teste" },
          pagamento: { valor: 10, data_pagamento: "2026-11-20", descricao: "Brita" },
        },
      },
      url: `https://www.sigoobras.com.br/ReciboPagamento?token=${TOKEN}`,
    })
  );
});

test("recibo_quitacao: token de outro recibo, de outra empresa, de outro escopo ou inválido = 400", async () => {
  for (const token of ["outro.recibo", "outra.empresa", "fornecedor.portal", "nao.assinado"]) {
    recusa(
      await montar({
        tipo: "recibo_quitacao",
        fornecedor_id: FORN,
        dados: { recibo_id: REC, token },
      }),
      400,
      "DADOS_INVALIDOS"
    );
  }
});

test("recibo_quitacao: só para o fornecedor do recibo (ou da despesa, no recibo antigo), desta empresa", async () => {
  // outro fornecedor da mesma empresa e fornecedor de outra empresa
  recusa(
    await montar({
      tipo: "recibo_quitacao",
      fornecedor_id: FORN_OUTRO,
      dados: { recibo_id: REC, token: TOKEN },
    }),
    404,
    "NAO_ENCONTRADO"
  );
  recusa(
    await montar({
      tipo: "recibo_quitacao",
      fornecedor_id: FORN_OUTRA_EMPRESA,
      dados: { recibo_id: REC, token: TOKEN },
    }),
    404,
    "NAO_ENCONTRADO"
  );
  // recibo sem fornecedor gravado: vale o fornecedor da despesa
  const antigo = await montar({
    tipo: "recibo_quitacao",
    fornecedor_id: FORN_OUTRO,
    dados: { recibo_id: REC_ANTIGO, token: "outro.recibo" },
  });
  assert.ok(antigo.ok && antigo.numero === "551133330001");
  // sessão de OUTRA empresa com token de outra: nada de ler o recibo de E
  const r = await montar(
    {
      tipo: "recibo_quitacao",
      fornecedor_id: FORN,
      dados: { recibo_id: REC, token: "outra.empresa" },
    },
    { empresaId: OUTRA }
  );
  recusa(r, 404, "NAO_ENCONTRADO");
});

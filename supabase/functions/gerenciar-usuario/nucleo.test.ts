// Roda com Node 23.6+ (type stripping):
//   node --test supabase/functions/gerenciar-usuario/nucleo.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { criarBanco } from "./banco.ts";
import { gerenciarUsuario, type Banco } from "./nucleo.ts";
import { Recusa, type Conta, type Vinculo } from "./regras.ts";

const A = "aaaaaaaa-0000-4000-8000-000000000000";
const B = "bbbbbbbb-0000-4000-8000-000000000000";
const OBRA = "cccccccc-0000-4000-8000-000000000000";
const SENHA = "Obra2026x";

/** Banco em memória. `passos` guarda a ordem das escritas; `falhar` faz a operação lançar. */
function cenario(dados: { contas?: Partial<Conta>[]; vinculos?: Partial<Vinculo>[] } = {}) {
  let n = 0;
  const contas = (dados.contas ?? []).map((c) => ({
    id: `c${++n}`,
    nome_completo: null,
    empresa_id: A,
    is_super_admin: false,
    ativo: true,
    auth_user_id: null,
    ...c,
  })) as (Conta & Record<string, unknown>)[];
  const vinculos = [
    { usuario_email: "chefe@exemplo.com", nome_completo: "Chefe", perfil: "Admin" },
    ...(dados.vinculos ?? []),
  ].map((v) => ({
    id: `v${++n}`,
    empresa_id: A,
    perfil: "Gestor",
    is_owner: false,
    ativo: true,
    updated_at: "2026-01-01T00:00:00Z",
    nome_completo: null,
    telefone: null,
    permissoes: {},
    projeto_id: null,
    projeto_nome: null,
    ...v,
  })) as Vinculo[];
  const auditoria: Record<string, unknown>[] = [];
  const passos: string[] = [];
  const falhar: Partial<Record<keyof Banco, Error>> = {};
  const passo = (nome: keyof Banco) => {
    if (falhar[nome]) throw falhar[nome];
    passos.push(nome);
  };
  const banco: Banco = {
    contas: async (emails) => contas.filter((c) => emails.includes(c.email)),
    vinculos: async (email) => vinculos.filter((v) => v.usuario_email === email),
    vinculosDaEmpresa: async (id) => vinculos.filter((v) => v.ativo && v.empresa_id === id),
    projeto: async (empresaId, id) =>
      empresaId === A && id === OBRA ? { id, nome: "Obra Modelo" } : null,
    async criarConta(campos) {
      passo("criarConta");
      contas.push({ id: `c${++n}`, is_super_admin: false, auth_user_id: null, ...campos } as never);
      return `c${n}`;
    },
    async alterarConta(id, campos) {
      passo("alterarConta");
      Object.assign(contas.find((c) => c.id === id) as object, campos);
    },
    async apagarConta(id) {
      passo("apagarConta");
      contas.splice(
        contas.findIndex((c) => c.id === id),
        1
      );
    },
    async criarVinculo(campos) {
      passo("criarVinculo");
      vinculos.push({ id: `v${++n}`, is_owner: false, ...campos } as never);
      return `v${n}`;
    },
    async alterarVinculo(id, campos) {
      passo("alterarVinculo");
      Object.assign(vinculos.find((v) => v.id === id) as object, campos);
    },
    async auditar(linha) {
      if (falhar.auditar) throw falhar.auditar;
      auditoria.push(linha);
    },
    hashSenha: async (senha) => `hash(${senha})`,
    async derrubarAcessos() {
      passo("derrubarAcessos");
    },
  };
  const chamar = (pedido: Record<string, unknown>, sessao = {}) =>
    // deno-lint-ignore no-explicit-any
    gerenciarUsuario(
      banco,
      { email: "chefe@exemplo.com", superAdmin: false, empresaId: A, ...sessao },
      pedido
    ) as Promise<any>;
  const vinculoDe = (email: string, empresa = A) =>
    vinculos.find((v) => v.usuario_email === email && v.empresa_id === empresa && v.ativo);
  return { contas, vinculos, auditoria, passos, falhar, chamar, vinculoDe };
}

const nova = {
  acao: "criar",
  email: "Ana@Exemplo.com",
  nome_completo: "Ana Lima",
  telefone: "(34) 90000-0000",
  perfil: "Gestor",
  permissoes: { Compras: { Pedidos: { visualizar: true } } },
  senha: SENHA,
};
const recusa = (codigo: string, texto?: RegExp) => (e: unknown) =>
  e instanceof Recusa && e.codigo === codigo && (!texto || texto.test(e.message));

test("administrador comum cadastra: conta com senha provisória, vínculo e auditoria sem a senha", async () => {
  const c = cenario();
  const r = await c.chamar(nova);
  const conta = c.contas[0];
  assert.equal(conta.email, "ana@exemplo.com");
  assert.equal(conta.nome_completo, "Ana Lima");
  assert.equal(conta.empresa_id, A);
  assert.equal(conta.senha_hash, `hash(${SENHA})`);
  assert.equal(conta.senha_provisoria, true);
  assert.equal("is_super_admin" in conta && conta.is_super_admin, false);
  const v = c.vinculoDe("ana@exemplo.com");
  assert.equal(v?.perfil, "Gestor");
  assert.equal(v?.telefone, "(34) 90000-0000");
  assert.deepEqual(v?.permissoes, { Compras: { Pedidos: { visualizar: true } } });
  assert.match(r.mensagem, /já pode entrar.*senha nova/);
  assert.deepEqual(
    c.auditoria.map((l) => l.status),
    ["iniciado", "sucesso"]
  );
  assert.equal(c.auditoria[0].usuario_email, "chefe@exemplo.com");
  assert.doesNotMatch(JSON.stringify(c.auditoria), new RegExp(SENHA));
});

test("Admin Holding também cadastra; quem não administra a empresa não faz nada", async () => {
  const c = cenario({
    vinculos: [
      { usuario_email: "grupo@exemplo.com", perfil: "Admin Holding" },
      { usuario_email: "gestor@exemplo.com", perfil: "Gestor" },
      { usuario_email: "vizinho@exemplo.com", perfil: "Admin", empresa_id: B },
    ],
  });
  await c.chamar(nova, { email: "grupo@exemplo.com" });
  assert.ok(c.vinculoDe("ana@exemplo.com"));
  for (const email of ["gestor@exemplo.com", "vizinho@exemplo.com", "ninguem@exemplo.com"]) {
    for (const acao of ["listar", "criar", "atualizar", "remover"]) {
      const pedido = { ...nova, email: "x@exemplo.com", vinculo_id: c.vinculos[0].id, acao };
      await assert.rejects(
        c.chamar(pedido, { email }),
        recusa("SEM_PERMISSAO"),
        `${email} ${acao}`
      );
    }
  }
});

test("a empresa é a da sessão; só o super admin escolhe outra", async () => {
  const c = cenario();
  await assert.rejects(c.chamar({ ...nova, empresa_id: B }), recusa("OUTRA_EMPRESA_ABERTA"));
  await assert.rejects(c.chamar(nova, { empresaId: null }), recusa("SEM_EMPRESA"));
  await c.chamar({ ...nova, empresa_id: B }, { superAdmin: true });
  assert.ok(c.vinculoDe("ana@exemplo.com", B));
});

test("duas pessoas com o mesmo e-mail: recusado sem gravar nada", async () => {
  const c = cenario({
    contas: [{ email: "ana@exemplo.com", nome_completo: "Ana Lima" }],
    vinculos: [{ usuario_email: "ana@exemplo.com", nome_completo: "Ana Lima" }],
  });
  await assert.rejects(
    c.chamar({ ...nova, nome_completo: "Bruno Reis", confirmar: true }),
    recusa("JA_CADASTRADO", /já é de Ana Lima/)
  );
  assert.deepEqual(c.passos, []);
});

test("e-mail de quem saiu: pergunta; confirmado, a senha e as sessões antigas caem antes do acesso", async () => {
  const c = cenario({
    contas: [
      { email: "ana@exemplo.com", nome_completo: "Ana Lima", senha_hash: "antiga" } as never,
    ],
    vinculos: [{ usuario_email: "ana@exemplo.com", nome_completo: "Ana Lima", ativo: false }],
  });
  const pedido = { ...nova, nome_completo: "Bruno Reis" };
  await assert.rejects(c.chamar(pedido), recusa("CONFIRMAR", /era de Ana Lima/));
  assert.deepEqual(c.passos, []);
  await c.chamar({ ...pedido, confirmar: true });
  assert.deepEqual(c.passos, ["alterarConta", "derrubarAcessos", "criarVinculo"]);
  assert.equal(c.contas.length, 1);
  assert.equal(c.contas[0].nome_completo, "Bruno Reis");
  assert.equal(c.contas[0].senha_hash, `hash(${SENHA})`);
  // o cadastro antigo fica como estava, para o histórico
  assert.equal(c.vinculos.find((v) => !v.ativo)?.nome_completo, "Ana Lima");
  assert.equal(c.vinculoDe("ana@exemplo.com")?.nome_completo, "Bruno Reis");
});

test("se as sessões antigas não caem, o acesso não é liberado", async () => {
  const c = cenario({
    contas: [{ email: "ana@exemplo.com", nome_completo: "Ana Lima" }],
    vinculos: [{ usuario_email: "ana@exemplo.com", nome_completo: "Ana Lima", ativo: false }],
  });
  c.falhar.derrubarAcessos = new Error("auth fora do ar");
  await assert.rejects(c.chamar(nova), /auth fora do ar/);
  assert.equal(c.vinculoDe("ana@exemplo.com"), undefined);
});

test("e-mail em uso em outra empresa: só vincula; senha, nome da conta e telefone não mudam", async () => {
  const c = cenario({
    contas: [{ email: "ana@exemplo.com", nome_completo: "Ana Lima", empresa_id: B }],
    vinculos: [{ usuario_email: "ana@exemplo.com", nome_completo: "Ana Lima", empresa_id: B }],
  });
  await assert.rejects(c.chamar(nova), recusa("CONFIRMAR"));
  assert.deepEqual(c.passos, []);
  const r = await c.chamar({ ...nova, confirmar: true });
  assert.deepEqual(c.passos, ["criarVinculo"]);
  assert.equal(c.contas[0].senha_hash, undefined);
  assert.equal(c.vinculoDe("ana@exemplo.com")?.telefone, null);
  assert.match(r.mensagem, /senha que já usa.*não foi usada.*telefone não foi gravado/);
});

test("falha ao gravar o vínculo desfaz a conta e registra o erro", async () => {
  const c = cenario();
  c.falhar.criarVinculo = new Error("banco fora do ar");
  await assert.rejects(c.chamar(nova), /banco fora do ar/);
  assert.equal(c.contas.length, 0);
  assert.deepEqual(
    c.auditoria.map((l) => l.status),
    ["iniciado", "erro"]
  );
});

test("sem auditoria nada muda", async () => {
  const c = cenario();
  c.falhar.auditar = new Error("sem trilha");
  await assert.rejects(c.chamar(nova), /sem trilha/);
  assert.deepEqual(c.passos, []);
});

test("a trava do banco (dois cadastros no mesmo instante) vira recado", async () => {
  const c = cenario();
  c.falhar.criarConta = Object.assign(new Error("duplicate key"), { code: "23505" });
  await assert.rejects(c.chamar(nova), recusa("JA_CADASTRADO", /acabou de ser cadastrado/));
});

test("Cliente precisa de um projeto da empresa e não leva permissões", async () => {
  const c = cenario();
  const cliente = { ...nova, perfil: "Cliente" };
  await assert.rejects(c.chamar(cliente), recusa("PROJETO_OBRIGATORIO"));
  await assert.rejects(c.chamar({ ...cliente, projeto_id: B }), recusa("PROJETO_OBRIGATORIO"));
  await c.chamar({ ...cliente, projeto_id: OBRA });
  const v = c.vinculoDe("ana@exemplo.com");
  assert.equal(v?.projeto_nome, "Obra Modelo");
  assert.deepEqual(v?.permissoes, {});
});

test("lista: só os ativos da empresa, com a situação do acesso", async () => {
  const c = cenario({
    contas: [{ email: "ana@exemplo.com" }, { email: "chefe@exemplo.com" }],
    vinculos: [
      { usuario_email: "ana@exemplo.com", nome_completo: "Ana Lima" },
      { usuario_email: "bia@exemplo.com", nome_completo: "Bia Reis" },
      { usuario_email: "saiu@exemplo.com", nome_completo: "Saiu", ativo: false },
      { usuario_email: "outra@exemplo.com", nome_completo: "Outra", empresa_id: B },
    ],
  });
  const { usuarios } = await c.chamar({ acao: "listar" });
  assert.deepEqual(
    usuarios.map((u: { nome_completo: string; acesso: string }) => [u.nome_completo, u.acesso]),
    [
      ["Ana Lima", "ok"],
      ["Bia Reis", "sem_senha"],
      ["Chefe", "ok"],
    ]
  );
});

/** Ana já cadastrada na empresa A, com conta. */
const comAna = (vinculo: Partial<Vinculo> = {}, conta: Partial<Conta> = {}) => {
  const c = cenario({
    contas: [{ email: "ana@exemplo.com", nome_completo: "Ana Lima", ...conta }],
    vinculos: [
      { usuario_email: "ana@exemplo.com", nome_completo: "Ana Lima", telefone: "111", ...vinculo },
    ],
  });
  const { email: _email, senha: _senha, ...resto } = nova;
  const pedido = { ...resto, acao: "atualizar", vinculo_id: c.vinculos[1].id };
  return { ...c, pedido };
};

test("alterar: grava perfil, permissões e telefone, e acerta o nome da conta", async () => {
  // a conta ficou com o nome de quem usava o e-mail antes
  const c = comAna({}, { nome_completo: "Caio Melo" });
  await c.chamar({ ...c.pedido, perfil: "Compras" });
  const v = c.vinculoDe("ana@exemplo.com");
  assert.equal(v?.perfil, "Compras");
  assert.equal(v?.telefone, "(34) 90000-0000");
  assert.equal(c.contas[0].nome_completo, "Ana Lima");
  assert.equal(c.auditoria[0].status, "iniciado");
  assert.equal((c.auditoria[0].dados_anteriores as Vinculo).perfil, "Gestor");
});

test("alterar: trocar o nome para o de outra pessoa pergunta antes", async () => {
  const c = comAna();
  const pedido = { ...c.pedido, nome_completo: "Bruno Reis" };
  await assert.rejects(c.chamar(pedido), recusa("CONFIRMAR", /Ana Lima para Bruno Reis/));
  assert.deepEqual(c.passos, []);
  await c.chamar({ ...pedido, confirmar: true });
  assert.equal(c.vinculoDe("ana@exemplo.com")?.nome_completo, "Bruno Reis");
});

test("alterar: telefone de quem entra em outra empresa não muda por aqui, o resto sim", async () => {
  const c = comAna();
  c.vinculos.push({ ...c.vinculos[1], id: "vb", empresa_id: B });
  const r = await c.chamar({ ...c.pedido, nome_completo: "Ana Souza Lima", perfil: "Compras" });
  const v = c.vinculoDe("ana@exemplo.com");
  assert.equal(v?.telefone, "111");
  assert.equal(v?.perfil, "Compras");
  assert.equal(c.contas[0].nome_completo, "Ana Lima");
  assert.match(r.mensagem, /telefone não foi gravado/);
});

test("alterar: quem nunca teve conta ganha a senha; quem já tem usa a redefinição", async () => {
  const c = comAna();
  await assert.rejects(c.chamar({ ...c.pedido, senha: SENHA }), recusa("JA_TEM_SENHA"));
  c.contas.splice(0);
  await assert.rejects(c.chamar({ ...c.pedido, senha: "fraca" }), recusa("SENHA_FRACA"));
  await c.chamar({ ...c.pedido, senha: SENHA });
  assert.equal(c.contas[0].email, "ana@exemplo.com");
  assert.equal(c.contas[0].senha_provisoria, true);
});

test("alterar: ninguém muda o próprio perfil; dono e super admin são protegidos", async () => {
  const c = comAna();
  const proprio = { ...c.pedido, vinculo_id: c.vinculos[0].id, nome_completo: "Chefe" };
  await assert.rejects(c.chamar(proprio), recusa("PROPRIO_PERFIL"));
  await c.chamar({ ...proprio, perfil: "Admin" });
  const dono = comAna({ is_owner: true });
  await assert.rejects(dono.chamar(dono.pedido), recusa("PROTEGIDO"));
  const master = comAna({}, { is_super_admin: true });
  await assert.rejects(master.chamar(master.pedido), recusa("PROTEGIDO"));
  await master.chamar(master.pedido, { superAdmin: true });
});

test("remover: tira o acesso e mantém o cadastro; não vale para si mesmo nem para outra empresa", async () => {
  const c = comAna();
  const id = c.vinculos[1].id;
  await assert.rejects(
    c.chamar({ acao: "remover", vinculo_id: c.vinculos[0].id }),
    recusa("PROPRIO_ACESSO")
  );
  c.vinculos.push({ ...c.vinculos[1], id: "vb", empresa_id: B });
  await assert.rejects(c.chamar({ acao: "remover", vinculo_id: "vb" }), recusa("NAO_ENCONTRADO"));
  await c.chamar({ acao: "remover", vinculo_id: id });
  assert.equal(c.vinculos[1].ativo, false);
  assert.equal(c.contas.length, 1);
  await assert.rejects(c.chamar({ acao: "remover", vinculo_id: id }), recusa("NAO_ENCONTRADO"));
});

test("banco: IP que o Postgres recusa não derruba a auditoria", async () => {
  const gravadas: Record<string, unknown>[] = [];
  const db = {
    from: () => ({
      insert: async (linha: Record<string, unknown>) => {
        if (linha.endereco_ip) return { data: null, error: { message: "inet inválido" } };
        gravadas.push(linha);
        return { data: null, error: null };
      },
    }),
  };
  const opcoes = { hashSenha: async (s: string) => s, ip: "não é ip", userAgent: "teste" };
  await criarBanco(db, opcoes).auditar({ status: "iniciado" });
  assert.deepEqual(gravadas, [{ status: "iniciado", user_agent: "teste", endereco_ip: null }]);
});

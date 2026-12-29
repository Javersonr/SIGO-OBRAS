// Roda com Node 23.6+ (type stripping):
//   node --test supabase/functions/gerenciar-usuario/nucleo.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { criarBanco } from "./banco.ts";
import { gerenciarUsuario, type Banco } from "./nucleo.ts";
import { Recusa, mesmoEmail, type Conta, type Vinculo } from "./regras.ts";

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
    grupo_id: null,
    ...v,
  })) as Vinculo[];
  const auditoria: Record<string, unknown>[] = [];
  const passos: string[] = [];
  /** quem assina com o certificado digital de cada empresa: "empresa e-mail" */
  const assinantes = new Set<string>();
  /** gestor ou substituto dos caminhões de cada empresa: "empresa e-mail" */
  const gestores = new Set<string>();
  const consumos: string[] = [];
  /** e-mails que outra função está alterando neste instante */
  const ocupados = new Set<string>();
  const falhar: Partial<Record<keyof Banco, Error>> = {};
  /** o que outra pessoa faz no instante em que a operação começa */
  const enquanto: Partial<Record<keyof Banco, () => void>> = {};
  const passo = (nome: keyof Banco) => {
    if (falhar[nome]) throw falhar[nome];
    passos.push(nome);
    enquanto[nome]?.();
  };
  const banco: Banco = {
    // cópias, como numa leitura de verdade: a gravação seguinte não muda o que já foi lido
    contas: async (emails) =>
      contas.filter((c) => emails.some((e) => mesmoEmail(e, c.email))).map((c) => ({ ...c })),
    vinculos: async (email) =>
      vinculos.filter((v) => mesmoEmail(v.usuario_email, email)).map((v) => ({ ...v })),
    vinculosDaEmpresa: async (id) =>
      vinculos.filter((v) => v.empresa_id === id).map((v) => ({ ...v })),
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
      const updated_at = new Date(Date.UTC(2026, 1, 1, 0, 0, ++n)).toISOString();
      Object.assign(vinculos.find((v) => v.id === id) as object, campos, { updated_at });
    },
    async tirarDasAssinaturas(empresaId, email) {
      passo("tirarDasAssinaturas");
      return Number(assinantes.delete(`${empresaId} ${email}`));
    },
    async tirarDosCaminhoes(empresaId, email) {
      passo("tirarDosCaminhoes");
      return Number(gestores.delete(`${empresaId} ${email}`));
    },
    async umPorVez(email, fazer) {
      if (ocupados.has(email)) return null;
      ocupados.add(email);
      try {
        return await fazer();
      } finally {
        ocupados.delete(email);
      }
    },
    async dentroDoLimite(escopo, chave, max) {
      consumos.push(`${escopo} ${chave}`);
      return consumos.filter((c) => c === `${escopo} ${chave}`).length <= max;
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
  return {
    contas,
    vinculos,
    auditoria,
    passos,
    assinantes,
    gestores,
    consumos,
    ocupados,
    falhar,
    enquanto,
    chamar,
    vinculoDe,
  };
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
  await assert.rejects(
    c.chamar({ ...nova, empresa_id: B }),
    recusa("OUTRA_EMPRESA_ABERTA", /Trocar Empresa/)
  );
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
    recusa("JA_CADASTRADO", /já está no cadastro de Ana Lima/)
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
  c.assinantes.add(`${A} ana@exemplo.com`);
  c.gestores.add(`${A} ana@exemplo.com`);
  const r = await c.chamar({ ...pedido, confirmar: true });
  assert.deepEqual(c.passos, [
    "tirarDasAssinaturas",
    "tirarDosCaminhoes",
    "alterarConta",
    "derrubarAcessos",
    "criarVinculo",
    // e de novo: um login com a senha antiga que estava no meio do caminho
    "derrubarAcessos",
  ]);
  assert.equal(c.assinantes.size, 0, "não herda a assinatura digital de quem saiu");
  assert.equal(c.gestores.size, 0, "não vira gestor dos caminhões no lugar de quem saiu");
  assert.match(
    r.mensagem,
    /Não passou de uma pessoa para a outra: a autorização .*certificado digital e o papel de gestor ou substituto dos caminhões\. .*escolha Bruno Reis de novo/
  );
  assert.equal(c.contas.length, 1);
  assert.equal(c.contas[0].nome_completo, "Bruno Reis");
  assert.equal(c.contas[0].senha_hash, `hash(${SENHA})`);
  // o cadastro antigo fica como estava, para o histórico
  assert.equal(c.vinculos.find((v) => !v.ativo)?.nome_completo, "Ana Lima");
  assert.equal(c.vinculoDe("ana@exemplo.com")?.nome_completo, "Bruno Reis");
});

test("a mesma pessoa cadastrada de novo volta ao cadastro dela, sem o que ele concedia", async () => {
  const c = cenario({
    contas: [{ email: "ana@exemplo.com", nome_completo: "Ana Lima" }],
    vinculos: [
      {
        id: "de-antes",
        usuario_email: "ana@exemplo.com",
        nome_completo: "Ana Lima",
        perfil: "Admin",
        is_owner: true,
        telefone: "(34) 97777-0000",
        ativo: false,
      },
    ],
  });
  c.assinantes.add(`${A} ana@exemplo.com`);
  const { id, mensagem } = await c.chamar({ ...nova, telefone: "" });
  // as oportunidades dela apontam para o id do cadastro
  assert.equal(id, "de-antes");
  assert.deepEqual(c.passos, [
    "alterarConta",
    "derrubarAcessos",
    "alterarVinculo",
    "derrubarAcessos",
  ]);
  const v = c.vinculoDe("ana@exemplo.com");
  assert.equal(v?.perfil, "Gestor");
  assert.equal(v?.is_owner, false, "não volta como dona da empresa");
  assert.equal(v?.telefone, "(34) 97777-0000", "campo em branco não apaga o telefone de antes");
  assert.doesNotMatch(mensagem, /dono/);
  assert.equal(c.assinantes.size, 1, "é a mesma pessoa: continua autorizada a assinar");
  // o e-mail passou por outra pessoa no meio do caminho: a autorização pode ser dela
  Object.assign(c.vinculos[1], { ativo: false, updated_at: "2026-01-02T00:00:00Z" });
  c.vinculos.push({
    ...c.vinculos[1],
    id: "da-bia",
    nome_completo: "Bia Reis",
    updated_at: "2026-01-03T00:00:00Z",
  });
  assert.equal((await c.chamar({ ...nova, confirmar: true })).id, "de-antes");
  assert.equal(c.assinantes.size, 0);
});

test("só o super admin devolve à empresa o dono que foi removido", async () => {
  const c = cenario({
    contas: [{ email: "ana@exemplo.com", nome_completo: "Ana Lima" }],
    vinculos: [
      {
        usuario_email: "ana@exemplo.com",
        nome_completo: "Ana Lima",
        is_owner: true,
        ativo: false,
      },
    ],
  });
  const r = await c.chamar({ ...nova, perfil: "Admin" }, { superAdmin: true });
  assert.equal(c.vinculoDe("ana@exemplo.com")?.is_owner, true);
  assert.match(r.mensagem, /Voltou como dono da conta desta empresa/);
});

test("só o super admin devolve o grupo de empresas, e só no perfil de antes", async () => {
  const volta = async (perfil: string, superAdmin: boolean) => {
    const c = cenario({
      contas: [{ email: "ana@exemplo.com", nome_completo: "Ana Lima" }],
      vinculos: [
        {
          usuario_email: "ana@exemplo.com",
          nome_completo: "Ana Lima",
          perfil: "Admin Holding",
          grupo_id: "grupo-1",
          ativo: false,
        },
      ],
    });
    await c.chamar({ ...nova, perfil }, { superAdmin });
    return c.vinculoDe("ana@exemplo.com")?.grupo_id;
  };
  // sem o grupo, o Admin Holding devolvido não veria mais as outras empresas
  assert.equal(await volta("Admin Holding", true), "grupo-1");
  assert.equal(await volta("Gestor", true), null);
  assert.equal(await volta("Gestor", false), null);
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

test("um e-mail, uma alteração por vez; tirar o acesso nunca espera", async () => {
  const c = cenario({
    contas: [{ email: "ana@exemplo.com", nome_completo: "Ana Lima" }],
    vinculos: [{ usuario_email: "ana@exemplo.com", nome_completo: "Ana Lima" }],
  });
  const { id: vinculo_id, updated_at: versao } = c.vinculos[1];
  c.ocupados.add("ana@exemplo.com").add("bia@exemplo.com");
  const ocupado = recusa("OCUPADO", /neste instante.*de novo/);
  await assert.rejects(c.chamar({ ...nova, acao: "atualizar", vinculo_id, versao }), ocupado);
  await assert.rejects(c.chamar({ ...nova, email: "Bia@exemplo.com" }), ocupado);
  assert.deepEqual(c.passos, []);
  await c.chamar({ acao: "remover", vinculo_id });
  assert.deepEqual(c.passos, ["alterarVinculo"]);
});

/** Ana entra na empresa B, onde a conta dela nasceu. */
const anaNaB = (extra: Partial<Vinculo> = {}) =>
  cenario({
    contas: [{ email: "ana@exemplo.com", nome_completo: "Ana Lima", empresa_id: B }],
    vinculos: [
      {
        usuario_email: "ana@exemplo.com",
        nome_completo: "Ana Lima",
        empresa_id: B,
        telefone: "(11) 91111-1111",
        ...extra,
      },
    ],
  });

test("e-mail em uso em outra empresa: o administrador daqui não liga a pessoa, nem confirmando", async () => {
  const c = anaNaB();
  await assert.rejects(c.chamar({ ...nova, confirmar: true }), recusa("OUTRA_EMPRESA"));
  assert.deepEqual(c.passos, []);
});

test("quem administra as duas empresas liga a pessoa: a senha e o telefone novos valem nas duas", async () => {
  const c = anaNaB();
  const master = { superAdmin: true };
  // quem administra a B pode ter posto ali o próprio telefone, que recupera a senha: ele não pode valer aqui
  await assert.rejects(
    c.chamar({ ...nova, telefone: "" }, master),
    recusa("TELEFONE_OBRIGATORIO", /telefone.*DDD/)
  );
  await assert.rejects(
    c.chamar({ ...nova, telefone: "9999-0000" }, master),
    recusa("TELEFONE_INVALIDO", /DDD/)
  );
  await assert.rejects(c.chamar(nova, master), recusa("CONFIRMAR", /Ana Lima, em outra empresa/));
  assert.deepEqual(c.passos, []);
  const r = await c.chamar({ ...nova, confirmar: true }, master);
  assert.deepEqual(c.passos, [
    "alterarConta",
    "derrubarAcessos",
    "alterarVinculo",
    "criarVinculo",
    "derrubarAcessos",
  ]);
  assert.equal(c.contas[0].senha_hash, `hash(${SENHA})`);
  assert.equal(c.vinculoDe("ana@exemplo.com")?.telefone, "(34) 90000-0000");
  assert.equal(c.vinculoDe("ana@exemplo.com", B)?.telefone, "(34) 90000-0000");
  assert.match(r.mensagem, /senha que você definiu.*senha e o telefone passaram a valer em todas/);
});

test("quem ainda está com a sessão antiga aberta não desfaz o telefone novo", async () => {
  const c = anaNaB({ telefone: "(11) 90000-0009" });
  // até a sessão cair, ela ainda grava em Meu Perfil
  c.enquanto.derrubarAcessos = () => {
    (c.vinculoDe("ana@exemplo.com", B) as Vinculo).telefone = "(11) 90000-0009";
    delete c.enquanto.derrubarAcessos;
  };
  await c.chamar({ ...nova, confirmar: true }, { superAdmin: true });
  assert.equal(c.vinculoDe("ana@exemplo.com", B)?.telefone, "(34) 90000-0000");
});

test("super admin ganha cadastro na empresa e continua com a senha dele", async () => {
  const c = cenario({
    contas: [{ email: "ana@exemplo.com", nome_completo: "Ana Lima", is_super_admin: true }],
  });
  const r = await c.chamar({ ...nova, senha: "" }, { superAdmin: true });
  assert.deepEqual(c.passos, ["criarVinculo"]);
  assert.equal(c.contas[0].senha_hash, undefined);
  assert.match(r.mensagem, /senha que já usa.*não foi usada/);
});

test("conta que ninguém usa mais, nascida em outra empresa: passa para esta com senha nova", async () => {
  const c = anaNaB({ ativo: false });
  await c.chamar(nova);
  assert.deepEqual(c.passos, [
    "alterarConta",
    "derrubarAcessos",
    "criarVinculo",
    "derrubarAcessos",
  ]);
  assert.equal(c.contas[0].senha_hash, `hash(${SENHA})`);
  assert.equal(
    c.contas[0].empresa_id,
    A,
    "quem redefine a senha dela agora é o administrador daqui"
  );
  assert.equal(c.vinculoDe("ana@exemplo.com")?.telefone, "(34) 90000-0000");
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
  // a Administração SaaS mostra também quem foi removido, no fim
  const tudo = (await c.chamar({ acao: "listar", removidos: true })).usuarios;
  assert.equal(tudo.length, 4);
  assert.deepEqual([tudo[3].nome_completo, tudo[3].removido], ["Saiu", true]);
  assert.equal(tudo[0].removido, false);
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
  const { id: vinculo_id, updated_at: versao } = c.vinculos[1];
  return { ...c, pedido: { ...resto, acao: "atualizar", vinculo_id, versao } };
};

test("alterar: com a lista velha, recusa em vez de devolver o perfil que outro tirou", async () => {
  const c = comAna({ perfil: "Admin" });
  await c.chamar(c.pedido);
  assert.equal(c.vinculoDe("ana@exemplo.com")?.perfil, "Gestor");
  // a janela aberta antes ainda mostra Admin
  const velho = { ...c.pedido, perfil: "Admin", telefone: "(34) 98888-0000" };
  await assert.rejects(c.chamar(velho), recusa("MUDOU", /abra o usuário de novo/));
  await assert.rejects(c.chamar({ ...velho, versao: undefined }), recusa("MUDOU"));
  assert.equal(c.vinculoDe("ana@exemplo.com")?.perfil, "Gestor");
});

test("alterar: grava perfil, permissões e telefone, e acerta o nome da conta", async () => {
  // a conta ficou com o nome de quem usava o e-mail antes: quem salva precisa saber
  const c = comAna({}, { nome_completo: "Caio Melo" });
  const pedido = { ...c.pedido, perfil: "Compras" };
  await assert.rejects(
    c.chamar(pedido),
    recusa("CONFIRMAR", /login deste e-mail ainda está no nome de Caio Melo/)
  );
  assert.deepEqual(c.passos, []);
  await c.chamar({ ...pedido, confirmar: true });
  // o código que já saiu para o telefone antigo é anulado DEPOIS de o telefone mudar
  assert.deepEqual(c.passos, ["alterarVinculo", "alterarConta"]);
  assert.equal(c.contas[0].reset_token, null);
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
  assert.match(r.mensagem, /telefone não foi gravado.*em Meu Perfil/);
});

test("alterar: quem só entra no portal do cliente não tem Meu Perfil: o recado manda ao suporte", async () => {
  const c = comAna({ perfil: "Cliente", projeto_id: OBRA });
  c.vinculos.push({ ...c.vinculos[1], id: "vb", empresa_id: B });
  const mensagem = async () => {
    const versao = c.vinculos[1].updated_at;
    const pedido = { ...c.pedido, perfil: "Cliente", projeto_id: OBRA, versao };
    return (await c.chamar(pedido)).mensagem;
  };
  assert.match(await mensagem(), /telefone não foi gravado.*Peça a troca ao suporte do SIGO/);
  // na outra empresa ela usa o sistema: troca lá, em Meu Perfil
  c.vinculos[2].perfil = "Gestor";
  assert.match(await mensagem(), /em Meu Perfil/);
});

test("alterar: o telefone novo vale em todos os cadastros da pessoa", async () => {
  const c = comAna();
  c.vinculos.push(
    { ...c.vinculos[1], id: "vb", empresa_id: B },
    { ...c.vinculos[1], id: "antigo", empresa_id: B, ativo: false }
  );
  await c.chamar(c.pedido, { superAdmin: true });
  assert.equal(c.vinculoDe("ana@exemplo.com")?.telefone, "(34) 90000-0000");
  assert.equal(c.vinculoDe("ana@exemplo.com", B)?.telefone, "(34) 90000-0000");
  assert.equal(c.vinculos.find((v) => v.id === "antigo")?.telefone, "111", "histórico não muda");
  assert.equal(c.vinculoDe("ana@exemplo.com", B)?.perfil, "Gestor", "só o telefone");
});

test("alterar: telefone que não recebe o código da senha é recusado; o que não mudou não atrapalha", async () => {
  const c = comAna();
  await assert.rejects(
    c.chamar({ ...c.pedido, telefone: "9999-0000" }),
    recusa("TELEFONE_INVALIDO", /DDD/)
  );
  assert.deepEqual(c.passos, []);
  // o telefone antigo não tem DDD, e quem abriu a janela só quer mudar o perfil
  await c.chamar({ ...c.pedido, telefone: "111", perfil: "Compras" });
  assert.equal(c.vinculoDe("ana@exemplo.com")?.perfil, "Compras");
});

test("alterar: salvar um cadastro não desvia o código da senha para o telefone dele", async () => {
  const c = comAna({ telefone: "(34) 98888-0001" });
  c.vinculos.push({
    ...c.vinculos[1],
    id: "vb",
    empresa_id: B,
    telefone: "(34) 98888-0002",
    updated_at: "2026-01-05T00:00:00Z",
  });
  await c.chamar({ ...c.pedido, telefone: "(34) 98888-0001", perfil: "Compras" });
  assert.deepEqual(c.passos, ["alterarVinculo", "alterarVinculo"]);
  const daB = c.vinculoDe("ana@exemplo.com", B);
  assert.equal(daB?.telefone, "(34) 98888-0002");
  assert.ok(
    String(daB?.updated_at) > String(c.vinculoDe("ana@exemplo.com")?.updated_at),
    "o da empresa B continua sendo o último mexido"
  );
});

test("alterar: e-mail antigo com maiúscula ou espaço é recusado, com o que fazer", async () => {
  for (const usuario_email of ["Ana@Exemplo.com", " ana@exemplo.com"]) {
    const c = comAna({ usuario_email });
    await assert.rejects(
      c.chamar({ ...c.pedido, senha: SENHA }),
      recusa("EMAIL_FORA_DO_PADRAO", /Remova este usuário e cadastre de novo/)
    );
    assert.deepEqual(c.passos, []);
  }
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
  const { id: vinculo_id, updated_at: versao } = c.vinculos[0];
  const proprio = { ...c.pedido, vinculo_id, versao, nome_completo: "Chefe" };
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

test("remover: avisa quando o administrador não vai conseguir devolver o acesso sozinho", async () => {
  const remover = async (outra: Partial<Vinculo>, sessao = {}) => {
    const c = comAna();
    c.vinculos.push({ ...c.vinculos[1], id: "vb", empresa_id: B, ...outra });
    const r = await c.chamar({ acao: "remover", vinculo_id: c.vinculos[1].id }, sessao);
    assert.deepEqual(c.passos, ["alterarVinculo"]);
    return r.mensagem;
  };
  assert.match(await remover({}), /não tem mais acesso.*Se foi engano, peça ao suporte/);
  assert.doesNotMatch(await remover({}, { superAdmin: true }), /engano/);
  assert.doesNotMatch(await remover({ ativo: false }), /engano/);
});

test("remover: o suporte fica sabendo que tirou o dono da conta", async () => {
  const c = comAna({ is_owner: true });
  const pedido = { acao: "remover", vinculo_id: c.vinculos[1].id };
  const r = await c.chamar(pedido, { superAdmin: true });
  assert.match(r.mensagem, /Era o dono da conta: com outro e-mail, não volta como dono\.$/);
});

test("limite por hora é da empresa, e quem não a administra não gasta o dela", async () => {
  const c = cenario({
    vinculos: [
      { usuario_email: "gestor@exemplo.com", perfil: "Gestor" },
      { usuario_email: "chefe2@exemplo.com", perfil: "Admin" },
    ],
  });
  const invalido = { acao: "criar", email: "x" };
  await assert.rejects(
    c.chamar(invalido, { email: "gestor@exemplo.com" }),
    recusa("SEM_PERMISSAO")
  );
  await c.chamar({ acao: "listar" });
  assert.deepEqual(c.consumos, []);
  for (let i = 0; i < 60; i++) await assert.rejects(c.chamar(invalido), recusa("EMAIL_INVALIDO"));
  await assert.rejects(
    c.chamar(invalido, { email: "chefe2@exemplo.com" }),
    recusa("LIMITE", /até uma hora/)
  );
  // cadastrar muito não impede de tirar um acesso
  await c.chamar({ acao: "remover", vinculo_id: c.vinculos[1].id });
});

test("mudar o perfil derruba as sessões da pessoa em todas as empresas dela: tem limite por pessoa", async () => {
  const c = comAna();
  const alterar = () => c.chamar({ ...c.pedido, versao: c.vinculos[1].updated_at });
  for (let i = 0; i < 30; i++) await alterar();
  await assert.rejects(alterar(), recusa("LIMITE"));
  await c.chamar({ acao: "remover", vinculo_id: c.vinculos[1].id });
});

test("banco: acha o e-mail gravado com maiúscula ou espaço, e não confunde com outro parecido", async () => {
  const gravados = ["ana@exemplo.com", " Ana@Exemplo.com ", "joana@exemplo.com"];
  const filtros: unknown[] = [];
  const db = {
    from: () => ({
      select: () => ({
        ilike: (coluna: string, valor: string) => {
          filtros.push([coluna, valor]);
          return {
            is: async () => ({
              data: gravados.map((usuario_email) => ({ usuario_email })),
              error: null,
            }),
          };
        },
      }),
    }),
  };
  const opcoes = { hashSenha: async (s: string) => s, ip: null, userAgent: null };
  const achados = await criarBanco(db, opcoes).vinculos("ana@exemplo.com");
  assert.deepEqual(
    achados.map((v) => v.usuario_email),
    ["ana@exemplo.com", " Ana@Exemplo.com "]
  );
  assert.deepEqual(filtros, [["usuario_email", "%ana@exemplo.com%"]]);
});

test("banco: quem sai deixa de assinar com os certificados da empresa, com registro", async () => {
  const gravadas: [string, string, unknown][] = [];
  const certificados = [
    { id: "c1", titular_nome: "T1", titular_email: "ana@exemplo.com", autorizados: null },
    {
      id: "c2",
      titular_nome: "T2",
      titular_email: "bia@exemplo.com",
      autorizados: ["bia@exemplo.com"],
    },
    {
      id: "c3",
      titular_nome: "T3",
      titular_email: null,
      autorizados: ["bia@exemplo.com", "Ana@exemplo.com"],
    },
  ];
  const filtros: unknown[] = [];
  const db = {
    from: (tabela: string) => ({
      select: () => ({
        eq: (c: string, v: string) => {
          filtros.push([tabela, c, v]);
          return { is: async () => ({ data: certificados, error: null }) };
        },
      }),
      update: (campos: Record<string, unknown>) => ({
        eq: (_c: string, id: string) => ({
          select: () => ({
            single: async () => {
              const { updated_at: _quando, ...resto } = campos;
              gravadas.push([tabela, id, resto]);
              return { data: { id }, error: null };
            },
          }),
        }),
      }),
      insert: (linha: Record<string, unknown>) => ({
        select: () => ({
          single: async () => {
            gravadas.push([tabela, String(linha.certificado_id), linha.usuario_email]);
            return { data: { id: "r" }, error: null };
          },
        }),
      }),
    }),
  };
  const opcoes = { hashSenha: async (s: string) => s, ip: null, userAgent: null };
  const banco = criarBanco(db, opcoes);
  assert.equal(await banco.tirarDasAssinaturas(A, "ana@exemplo.com", "chefe@exemplo.com"), 2);
  assert.deepEqual(filtros, [["certificado_assinatura", "empresa_id", A]]);
  assert.deepEqual(gravadas, [
    ["certificado_assinatura", "c1", { titular_email: null, autorizados: [] }],
    ["assinatura_digital_registro", "c1", "chefe@exemplo.com"],
    ["certificado_assinatura", "c3", { titular_email: null, autorizados: ["bia@exemplo.com"] }],
    ["assinatura_digital_registro", "c3", "chefe@exemplo.com"],
  ]);
});

test("banco: o papel nos caminhões sai só deste e-mail, nesta empresa e do que está valendo", async () => {
  const filtros: unknown[] = [];
  const consulta = {
    eq(coluna: string, valor: unknown) {
      filtros.push([coluna, valor]);
      return consulta;
    },
    select: async () => ({ data: [{ id: "g1" }], error: null }),
  };
  const db = {
    from: (tabela: string) => ({
      update: (campos: unknown) => (filtros.push([tabela, campos]), consulta),
    }),
  };
  const opcoes = { hashSenha: async (s: string) => s, ip: null, userAgent: null };
  const quantos = await criarBanco(db, opcoes).tirarDosCaminhoes(A, "Ana@exemplo.com", "chefe");
  assert.equal(quantos, 1);
  assert.deepEqual(filtros, [
    ["cam_pessoa", { ativo: false, marcado_por: "chefe" }],
    ["empresa_id", A],
    ["usuario_email", "ana@exemplo.com"],
    ["ativo", true],
  ]);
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

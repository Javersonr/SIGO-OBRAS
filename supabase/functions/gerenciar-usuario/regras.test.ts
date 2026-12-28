// Roda com Node 23.6+ (type stripping):
//   node --test supabase/functions/gerenciar-usuario/regras.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  Recusa,
  administraEmpresa,
  cadastroDeAntes,
  conferirPerfil,
  emailObrigatorio,
  limparPermissoes,
  linhaDaLista,
  mesmaPessoa,
  motivoProtegido,
  perguntaDaTrocaDeNome,
  planejarCadastro,
  podeDefinirCredencial,
  removidosDaqui,
  senhaObrigatoria,
  type Chamador,
  type Conta,
  type Vinculo,
} from "./regras.ts";

const conta = (c: Partial<Conta> = {}): Conta => ({
  id: "conta-1",
  email: "ana@exemplo.com",
  nome_completo: "Ana Lima",
  empresa_id: "A",
  is_super_admin: false,
  ativo: true,
  auth_user_id: null,
  ...c,
});
const vinculo = (v: Partial<Vinculo> = {}): Vinculo => ({
  id: "vinculo-1",
  usuario_email: "ana@exemplo.com",
  empresa_id: "A",
  perfil: "Gestor",
  is_owner: false,
  ativo: true,
  updated_at: "2026-01-01T00:00:00Z",
  nome_completo: "Ana Lima",
  telefone: null,
  permissoes: {},
  projeto_id: null,
  projeto_nome: null,
  ...v,
});
const chamador = (vinculos: Partial<Vinculo>[], superAdmin = false): Chamador => ({
  email: "chefe@exemplo.com",
  superAdmin,
  vinculos: vinculos.map((v) => vinculo({ usuario_email: "chefe@exemplo.com", ...v })),
});
const adminDaA = chamador([{ perfil: "Admin" }]);
const superAdmin = chamador([], true);

const recusa = (codigo: string, texto?: RegExp) => (e: unknown) =>
  e instanceof Recusa && e.codigo === codigo && (!texto || texto.test(e.message));

test("e-mail vira minúsculo, sem espaços nas pontas; curinga e formato errado são recusados", () => {
  assert.equal(emailObrigatorio("  Ana.Lima@Exemplo.com.BR "), "ana.lima@exemplo.com.br");
  for (const ruim of [
    "",
    null,
    "ana",
    "ana@exemplo",
    "a*@exemplo.com",
    "%@exemplo.com",
    "a b@c.d",
  ]) {
    assert.throws(() => emailObrigatorio(ruim), recusa("EMAIL_INVALIDO"), String(ruim));
  }
});

test("mesma pessoa: ignora acento, maiúscula, ligação e sobrenome a mais; primeiro nome tem de bater", () => {
  const iguais = [
    ["José da Silva", "JOSE SILVA"],
    ["Ana Lima", "Ana Souza Lima"],
    ["Ana", "Ana Souza Lima"],
    ["", "Ana Lima"],
    [null, "Ana Lima"],
  ];
  const diferentes = [
    ["Ana Lima", "Bruno Reis"],
    ["João Silva", "João Souza"],
    ["Ana Lima", "Lima Ana Souza"],
  ];
  for (const [a, b] of iguais) assert.equal(mesmaPessoa(a, b), true, `${a} × ${b}`);
  for (const [a, b] of diferentes) {
    assert.equal(mesmaPessoa(a, b), false, `${a} × ${b}`);
    assert.equal(mesmaPessoa(b, a), false, `${b} × ${a}`);
  }
});

test("senha: obrigatória, política única e sem os espaços das pontas", () => {
  assert.equal(senhaObrigatoria("  Obra2026x "), "Obra2026x");
  assert.throws(() => senhaObrigatoria("   "), recusa("SENHA_OBRIGATORIA"));
  assert.throws(() => senhaObrigatoria(undefined), recusa("SENHA_OBRIGATORIA"));
  assert.throws(() => senhaObrigatoria("abc123"), recusa("SENHA_FRACA", /8 caracteres/));
});

test("permissões: fica só o que concede acesso, em objeto ou em texto", () => {
  const tela = {
    Compras: { Pedidos: { visualizar: true, criar: false }, Cotações: {} },
    Estoque: { Materiais: true },
    Financeiro: { Despesas: { visualizar: "sim" } },
    Projetos: "tudo",
  };
  const limpo = { Compras: { Pedidos: { visualizar: true } }, Estoque: { Materiais: true } };
  assert.deepEqual(limparPermissoes(tela), limpo);
  assert.deepEqual(limparPermissoes(JSON.stringify(tela)), limpo);
  assert.deepEqual(limparPermissoes(null), {});
  assert.deepEqual(limparPermissoes(JSON.parse('{"__proto__":{"a":true}}')), {});
});

test("administra a empresa: Admin, Admin Holding e super admin; só no vínculo ativo dela", () => {
  assert.equal(administraEmpresa(adminDaA, "A"), true);
  assert.equal(administraEmpresa(chamador([{ perfil: "Admin Holding" }]), "A"), true);
  assert.equal(administraEmpresa(superAdmin, "A"), true);
  assert.equal(administraEmpresa(adminDaA, "B"), false);
  assert.equal(administraEmpresa(chamador([{ perfil: "Gestor" }]), "A"), false);
  assert.equal(administraEmpresa(chamador([{ perfil: "Admin", ativo: false }]), "A"), false);
});

test("credencial: só quem administra todas as empresas em que a pessoa entra", () => {
  const pode = (c: Chamador, dela: Conta | null, vinculos: Vinculo[]) =>
    podeDefinirCredencial({ chamador: c, email: "ana@exemplo.com", conta: dela, vinculos });
  const adminDasDuas = chamador([
    { perfil: "Admin" },
    { id: "v2", empresa_id: "B", perfil: "Admin" },
  ]);
  const holding = chamador([{ perfil: "Admin Holding" }]);
  const emB = vinculo({ id: "vb", empresa_id: "B" });
  assert.equal(pode(adminDaA, conta(), [vinculo()]), true);
  assert.equal(pode(adminDaA, null, []), true, "e-mail novo");
  assert.equal(pode(adminDaA, conta(), [vinculo(), emB]), false, "também entra na B");
  assert.equal(pode(adminDaA, conta(), [vinculo(), { ...emB, ativo: false }]), true, "saiu da B");
  assert.equal(pode(adminDaA, null, [emB]), false, "liberada na B, sem senha ainda");
  assert.equal(pode(adminDaA, conta({ empresa_id: "B" }), []), true, "não entra em lugar nenhum");
  assert.equal(pode(adminDasDuas, conta(), [vinculo(), emB]), true);
  assert.equal(pode(adminDaA, conta(), [vinculo({ is_owner: true })]), false, "dona da empresa");
  assert.equal(pode(adminDaA, conta(), [vinculo({ perfil: "Admin Holding" })]), false, "Holding");
  assert.equal(pode(holding, conta(), [vinculo({ perfil: "Admin Holding" })]), true);
  assert.equal(pode(holding, conta(), [vinculo()]), true);
  assert.equal(pode(adminDaA, conta({ is_super_admin: true }), []), false);
  assert.equal(pode(superAdmin, conta({ is_super_admin: true }), [emB]), true);
  assert.equal(pode(chamador([{ perfil: "Gestor" }]), conta(), [vinculo()]), false);
  const saiu = chamador([{ perfil: "Admin", ativo: false }]);
  assert.equal(pode(saiu, conta(), [vinculo()]), false, "administrava e saiu");
});

test("protegido: dono, Admin Holding e super admin não são alterados pelo administrador comum", () => {
  const dono = chamador([{ perfil: "Admin", is_owner: true }]);
  const holding = chamador([{ perfil: "Admin Holding" }]);
  assert.equal(motivoProtegido(adminDaA, vinculo(), conta()), null);
  assert.match(String(motivoProtegido(adminDaA, vinculo({ is_owner: true }), conta())), /dono/);
  assert.equal(motivoProtegido(dono, vinculo({ is_owner: true }), conta()), null);
  assert.ok(motivoProtegido(dono, vinculo(), conta({ is_super_admin: true })));
  assert.ok(motivoProtegido(adminDaA, vinculo({ perfil: "Admin Holding" }), conta()));
  assert.equal(motivoProtegido(holding, vinculo({ perfil: "Admin Holding" }), conta()), null);
  assert.equal(
    motivoProtegido(superAdmin, vinculo({ is_owner: true }), conta({ is_super_admin: true })),
    null
  );
});

test("perfil: o administrador concede os da empresa; Admin Holding só o super admin concede", () => {
  assert.equal(conferirPerfil("Admin", adminDaA, null), "Admin");
  assert.equal(conferirPerfil("Admin Holding", superAdmin, null), "Admin Holding");
  assert.equal(conferirPerfil("Admin Holding", adminDaA, "Admin Holding"), "Admin Holding");
  assert.throws(() => conferirPerfil("Admin Holding", adminDaA, null), recusa("PERFIL_RESTRITO"));
  assert.throws(() => conferirPerfil("Chefe", superAdmin, null), recusa("PERFIL_INVALIDO"));
  assert.throws(() => conferirPerfil(undefined, superAdmin, null), recusa("PERFIL_INVALIDO"));
});

const planejar = (nome: string, dela: Conta | null, vinculos: Vinculo[], c: Chamador = adminDaA) =>
  planejarCadastro({
    chamador: c,
    empresaId: "A",
    email: "ana@exemplo.com",
    nome,
    conta: dela,
    vinculos,
  });

test("cadastro: e-mail novo cria a conta", () => {
  assert.deepEqual(planejar("Ana Lima", null, []), { conta: "criar", pergunta: null });
});

test("cadastro: e-mail já ativo na empresa é recusado, e o recado depende de quem é", () => {
  const ativo = [vinculo()];
  assert.throws(
    () => planejar("Bruno Reis", conta(), ativo),
    recusa("JA_CADASTRADO", /já é de Ana Lima nesta empresa.*próprio e-mail/)
  );
  assert.throws(
    () => planejar("Ana Lima", conta(), ativo),
    recusa("JA_CADASTRADO", /Ana Lima já está cadastrado/)
  );
  assert.throws(() => planejar("Ana Lima", null, ativo), recusa("JA_CADASTRADO", /sem senha/));
  // nem o super admin põe duas pessoas no mesmo e-mail
  assert.throws(() => planejar("Bruno Reis", conta(), ativo, superAdmin), recusa("JA_CADASTRADO"));
});

test("cadastro: e-mail de quem saiu passa para outra pessoa só com senha nova e confirmação", () => {
  const saiu = [vinculo({ ativo: false })];
  const outra = planejar("Bruno Reis", conta(), saiu);
  assert.equal(outra.conta, "redefinir");
  assert.match(
    String(outra.pergunta),
    /era de Ana Lima.*passa para Bruno Reis.*conversas, os avisos e as obras e contas.*só de Bruno Reis\.$/
  );
  // a mesma pessoa voltando: senha nova, sem pergunta
  assert.deepEqual(planejar("Ana Lima", conta(), saiu), { conta: "redefinir", pergunta: null });
  // o nome vale o do último uso, não o que ficou velho na conta
  const depois = [
    vinculo({ ativo: false, updated_at: "2026-05-01T00:00:00Z", nome_completo: "Caio" }),
  ];
  assert.match(String(planejar("Bruno Reis", conta(), depois).pergunta), /era de Caio/);
});

test("cadastro: o e-mail só muda de pessoa depois que o acesso antigo venceu", () => {
  const plano = (nome: string, agora: string, empresa_id = "A") =>
    planejarCadastro({
      chamador: adminDaA,
      empresaId: "A",
      email: "ana@exemplo.com",
      nome,
      conta: conta(),
      vinculos: [vinculo({ ativo: false, updated_at: "2026-12-28T13:00:30Z", empresa_id })],
      agora: Date.parse(agora),
    });
  // o token de quem saiu ainda vale: a aba esquecida aberta viraria a pessoa nova
  assert.throws(
    () => plano("Bruno Reis", "2026-12-28T14:01:59Z"),
    recusa("AGUARDE", /Ana Lima foi retirado.*Bruno Reis depois das 11:02/)
  );
  assert.match(String(plano("Bruno Reis", "2026-12-28T14:02:00Z").pergunta), /era de Ana Lima/);
  // a mesma pessoa voltando não espera, e quem saiu de OUTRA empresa tem token só de lá
  assert.equal(plano("Ana Lima", "2026-12-28T13:01:00Z").pergunta, null);
  assert.equal(plano("Bruno Reis", "2026-12-28T13:01:00Z", "B").pergunta, null);
});

test("cadastro de antes: só o da mesma pessoa, com nome, volta a valer", () => {
  const vinculos = [
    vinculo({ id: "velho", ativo: false, updated_at: "2026-01-01T00:00:00Z" }),
    vinculo({ id: "novo", ativo: false, updated_at: "2026-05-01T00:00:00Z" }),
    vinculo({ id: "outra", ativo: false, empresa_id: "B" }),
    vinculo({ id: "ativo" }),
  ];
  const removidos = removidosDaqui(vinculos, "A");
  assert.deepEqual(
    removidos.map((v) => v.id),
    ["novo", "velho"]
  );
  assert.equal(cadastroDeAntes(removidos, "Ana Souza Lima")?.id, "novo");
  assert.equal(cadastroDeAntes(removidos, "Bruno Reis"), null);
  assert.equal(cadastroDeAntes([vinculo({ nome_completo: " " })], "Ana Lima"), null);
});

test("cadastro: só o primeiro nome igual, ou cadastro sem nome, não prova que é a pessoa de antes", () => {
  const maria = vinculo({ ativo: false, nome_completo: "Maria" });
  assert.match(
    String(planejar("Maria Souza", conta(), [maria]).pergunta),
    /era de Maria,.*passa para Maria Souza.*escreva o nome como estava antes: Maria\.$/
  );
  assert.equal(cadastroDeAntes([maria], "Maria Souza"), null);
  // com o nome como estava, é ela: volta direto ao cadastro
  assert.equal(planejar("MARIA", conta(), [maria]).pergunta, null);
  assert.equal(cadastroDeAntes([maria], "maria")?.id, maria.id);
  const semNome = vinculo({ ativo: false, nome_completo: " " });
  assert.match(
    String(planejar("Maria Souza", conta(), [semNome]).pergunta),
    /era de outra pessoa,/
  );
});

test("cadastro: e-mail em uso em outra empresa, só quem administra as duas liga a pessoa", () => {
  const emB = [vinculo({ empresa_id: "B" })];
  const dela = conta({ empresa_id: "B" });
  // o administrador de uma empresa não alcança quem é de outra, nem fica sabendo quem é
  for (const nome of ["Ana Lima", "Bruno Reis"]) {
    assert.throws(
      () => planejar(nome, dela, emB),
      (e) => recusa("OUTRA_EMPRESA", /fora desta empresa/)(e) && !/Ana/.test((e as Error).message),
      nome
    );
  }
  assert.deepEqual(planejar("Ana Lima", dela, emB, superAdmin), {
    conta: "manter",
    pergunta: null,
  });
  const outra = planejar("Bruno Reis", dela, emB, superAdmin);
  assert.equal(outra.conta, "manter");
  assert.match(String(outra.pergunta), /por Ana Lima.*senha que já usa.*cancele/);
});

test("cadastro: conta que ninguém usa mais, criada em outra empresa, ganha a senha nova", () => {
  // a senha antiga pode ser conhecida por quem criou a conta lá: aproveitá-la abriria esta empresa para ele
  const plano = { conta: "redefinir", pergunta: null };
  assert.deepEqual(planejar("Ana Lima", conta({ empresa_id: "B" }), []), plano);
  // de quem era o e-mail na outra empresa não é da conta desta
  const saiuDaB = [vinculo({ empresa_id: "B", ativo: false })];
  assert.deepEqual(planejar("Bruno Reis", conta({ empresa_id: "B" }), saiuDaB), plano);
});

test("cadastro: super admin, pessoa de outra empresa e pessoa sem senha lá têm a mesma recusa", () => {
  const emB = [vinculo({ empresa_id: "B" })];
  const mensagens = [
    () => planejar("Ana Lima", conta({ is_super_admin: true }), []),
    () => planejar("Ana Lima", conta({ empresa_id: "B" }), emB),
    () => planejar("Ana Lima", null, emB),
  ].map((f) => {
    try {
      return f();
    } catch (e) {
      assert.ok(recusa("OUTRA_EMPRESA")(e), String(e));
      return (e as Error).message;
    }
  });
  assert.equal(new Set(mensagens).size, 1);
  // a senha de um super admin nunca é trocada pelo cadastro
  const master = planejar("Ana Lima", conta({ is_super_admin: true }), [], superAdmin);
  assert.equal(master.conta, "manter");
});

test("cadastro: conta desativada só o super admin reativa, com senha nova e confirmação", () => {
  const parada = conta({ ativo: false });
  assert.throws(() => planejar("Ana Lima", parada, []), recusa("CONTA_DESATIVADA"));
  const plano = planejar("Ana Lima", parada, [], superAdmin);
  assert.equal(plano.conta, "redefinir");
  assert.match(String(plano.pergunta), /desativada.*volta a funcionar/);
  // reativar um super admin por aqui devolveria a ele o SIGO inteiro
  assert.throws(
    () => planejar("Ana Lima", conta({ ativo: false, is_super_admin: true }), [], superAdmin),
    recusa("CONTA_DESATIVADA")
  );
});

test("trocar o nome para o de outra pessoa pergunta antes", () => {
  assert.equal(perguntaDaTrocaDeNome("Ana Lima", "Ana Souza Lima"), null);
  assert.match(
    String(perguntaDaTrocaDeNome("Ana Lima", "Bruno Reis")),
    /de Ana Lima para Bruno Reis.*login e a senha continuam/
  );
});

test("linha da lista: situação do acesso e motivo de não poder alterar", () => {
  const acesso = (c: Conta | null) => linhaDaLista(adminDaA, vinculo(), c).acesso;
  assert.equal(acesso(conta()), "ok");
  assert.equal(acesso(null), "sem_senha");
  assert.equal(acesso(conta({ ativo: false })), "desativado");
  const linha = linhaDaLista(
    adminDaA,
    vinculo({ permissoes: '{"Compras":{"Pedidos":true}}' }),
    conta()
  );
  assert.deepEqual(linha.permissoes, { Compras: { Pedidos: true } });
  assert.equal(linha.protegido, null);
  assert.ok(linhaDaLista(adminDaA, vinculo({ is_owner: true }), conta()).protegido);
});

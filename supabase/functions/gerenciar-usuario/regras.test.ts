// Roda com Node 23.6+ (type stripping):
//   node --test supabase/functions/gerenciar-usuario/regras.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  Recusa,
  administraEmpresa,
  conferirPerfil,
  emailObrigatorio,
  limparPermissoes,
  linhaDaLista,
  mesmaPessoa,
  motivoProtegido,
  perguntaDaTrocaDeNome,
  planejarCadastro,
  podeDefinirCredencial,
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

test("credencial: só quem administra a origem da conta e todas as empresas em que a pessoa entra", () => {
  const pode = (c: Chamador, dela: Conta | null, vinculos: Vinculo[]) =>
    podeDefinirCredencial({ chamador: c, email: "ana@exemplo.com", conta: dela, vinculos });
  const adminDasDuas = chamador([
    { perfil: "Admin" },
    { id: "v2", empresa_id: "B", perfil: "Admin" },
  ]);
  const emB = vinculo({ id: "vb", empresa_id: "B" });
  assert.equal(pode(adminDaA, conta(), [vinculo()]), true);
  assert.equal(pode(adminDaA, null, []), true, "e-mail novo");
  assert.equal(pode(adminDaA, conta(), [vinculo(), emB]), false, "também entra na B");
  assert.equal(pode(adminDaA, null, [emB]), false, "liberada na B, sem senha ainda");
  assert.equal(pode(adminDaA, conta({ empresa_id: "B" }), []), false, "conta de origem na B");
  assert.equal(pode(adminDaA, conta({ empresa_id: null }), []), false, "conta sem origem");
  assert.equal(pode(adminDasDuas, conta(), [vinculo(), emB]), true);
  assert.equal(pode(adminDaA, conta(), [vinculo({ is_owner: true })]), false, "dona da empresa");
  assert.equal(pode(adminDaA, conta({ is_super_admin: true }), []), false);
  assert.equal(pode(superAdmin, conta({ is_super_admin: true }), [emB]), true);
  assert.equal(pode(chamador([{ perfil: "Admin Holding" }]), conta(), [vinculo()]), true);
  assert.equal(pode(chamador([{ perfil: "Gestor" }]), conta(), []), false);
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
  assert.deepEqual(planejar("Ana Lima", null, []), {
    conta: "criar",
    controla: true,
    pergunta: null,
  });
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
    /era de Ana Lima.*passa para Bruno Reis.*senha antiga deixa/
  );
  // a mesma pessoa voltando: senha nova, sem pergunta
  assert.deepEqual(planejar("Ana Lima", conta(), saiu), {
    conta: "redefinir",
    controla: true,
    pergunta: null,
  });
  // o nome vale o do último uso, não o que ficou velho na conta
  const depois = [
    vinculo({ ativo: false, updated_at: "2026-05-01T00:00:00Z", nome_completo: "Caio" }),
  ];
  assert.match(String(planejar("Bruno Reis", conta(), depois).pergunta), /era de Caio/);
});

test("cadastro: e-mail em uso em outra empresa só vincula, sem dizer de quem é", () => {
  const emB = [vinculo({ empresa_id: "B" })];
  const mesma = planejar("Ana Lima", conta({ empresa_id: "B" }), emB);
  assert.equal(mesma.conta, "manter");
  assert.equal(mesma.controla, false);
  // o nome bate, mas quem criou a conta lá pode conhecer a senha: o administrador confirma com a pessoa
  assert.match(String(mesma.pergunta), /em outra empresa.*Confirme com a pessoa/);
  // quem administra as duas empresas não precisa confirmar
  assert.equal(planejar("Ana Lima", conta({ empresa_id: "B" }), emB, superAdmin).pergunta, null);
  const outra = planejar("Bruno Reis", conta({ empresa_id: "B" }), emB);
  assert.equal(outra.conta, "manter");
  assert.match(String(outra.pergunta), /com outro nome/);
  assert.doesNotMatch(String(outra.pergunta), /Ana/);
  // quem administra a outra empresa já conhece a pessoa: vê o nome
  assert.match(
    String(planejar("Bruno Reis", conta({ empresa_id: "B" }), emB, superAdmin).pergunta),
    /por Ana Lima/
  );
});

test("cadastro: conta de outra empresa, sem uso, não tem a senha trocada por quem não a controla", () => {
  const plano = planejar("Ana Lima", conta({ empresa_id: "B" }), []);
  assert.equal(plano.conta, "manter");
  assert.equal(plano.controla, false);
  assert.match(String(plano.pergunta), /Confirme com a pessoa/);
});

test("cadastro: recusas de conta desativada, super admin e pessoa liberada em outra empresa", () => {
  assert.throws(
    () => planejar("Ana Lima", conta({ ativo: false }), []),
    recusa("CONTA_DESATIVADA")
  );
  assert.throws(
    () => planejar("Ana Lima", conta({ is_super_admin: true }), []),
    recusa("PROTEGIDO")
  );
  // conta de super admin em uso mesmo sem vínculo: a senha dela nunca é trocada pelo cadastro
  assert.equal(
    planejar("Ana Lima", conta({ is_super_admin: true }), [], superAdmin).conta,
    "manter"
  );
  assert.throws(
    () => planejar("Ana Lima", null, [vinculo({ empresa_id: "B" })]),
    recusa("OUTRA_EMPRESA")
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

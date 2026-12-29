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
  mesmoTelefone,
  motivoProtegido,
  perguntaDaTrocaDeNome,
  planejarCadastro,
  podeDefinirCredencial,
  quemRecebeOCodigo,
  senhaObrigatoria,
  telefoneValido,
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

test("telefone: o mesmo número com ou sem 55 e pontuação; sem DDD não recebe o código da senha", () => {
  assert.equal(mesmoTelefone("(34) 98888-0002", "+55 34 98888 0002"), true);
  assert.equal(mesmoTelefone("(34) 98888-0002", "(34) 98888-0003"), false);
  assert.equal(mesmoTelefone(null, ""), true);
  assert.equal(mesmoTelefone(null, "(34) 98888-0002"), false);
  // o número que o recuperar-senha não aceita é comparado pelos dígitos
  assert.equal(mesmoTelefone("8888-0002", "88880002"), true);
  assert.equal(telefoneValido(" (34) 98888-0002 "), "(34) 98888-0002");
  assert.equal(telefoneValido("  "), null);
  assert.equal(telefoneValido(undefined), null);
  for (const ruim of ["8888-0002", "abc", "(34) 98888-0002 ramal 5"]) {
    assert.throws(() => telefoneValido(ruim), recusa("TELEFONE_INVALIDO", /DDD/), ruim);
  }
});

test("quem recebe o código da senha continua recebendo depois de salvar outro cadastro", () => {
  const daA = vinculo({ telefone: "(34) 98888-0001", updated_at: "2026-01-01T00:00:00Z" });
  const daB = vinculo({
    id: "vb",
    empresa_id: "B",
    telefone: "(34) 98888-0002",
    updated_at: "2026-02-01T00:00:00Z",
  });
  // salvar o da A o deixaria na frente, e o código sairia para o outro número
  assert.equal(quemRecebeOCodigo([daA, daB], daA)?.id, "vb");
  assert.equal(quemRecebeOCodigo([daA, daB], daB), null, "é ele mesmo que recebe");
  assert.equal(quemRecebeOCodigo([daA, { ...daB, telefone: "+55 34 98888-0001" }], daA), null);
  assert.equal(quemRecebeOCodigo([daA, { ...daB, telefone: "8888-0002" }], daA), null);
  const semTelefone = { ...daA, telefone: null };
  assert.equal(quemRecebeOCodigo([semTelefone, daB], semTelefone), null, "sem telefone não desvia");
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
  assert.deepEqual(planejar("Ana Lima", null, []), {
    conta: "criar",
    deAntes: null,
    pergunta: null,
  });
});

test("cadastro: e-mail já ativo na empresa é recusado, seja quem for, e o recado diz o que fazer", () => {
  const ativo = [vinculo()];
  for (const nome of ["Bruno Reis", "Ana Lima"]) {
    assert.throws(
      () => planejar(nome, conta(), ativo),
      recusa(
        "JA_CADASTRADO",
        /já está no cadastro de Ana Lima nesta empresa\. Para alterar, abra.*outra pessoa, use o e-mail dela/
      ),
      nome
    );
  }
  assert.throws(
    () => planejar("Ana Lima", null, ativo),
    recusa("JA_CADASTRADO", /ainda sem senha\. Para definir a senha, abra/)
  );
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
  assert.equal(outra.deAntes, null);
  // a mesma pessoa voltando: senha nova, sem pergunta
  assert.deepEqual(planejar("Ana Lima", conta(), saiu), {
    conta: "redefinir",
    deAntes: saiu[0],
    pergunta: null,
  });
  // sem conta ninguém nunca entrou com o e-mail: não há login para passar de uma pessoa para a outra
  assert.deepEqual(planejar("Bruno Reis", null, saiu), {
    conta: "criar",
    deAntes: null,
    pergunta: null,
  });
});

test("cadastro: quem saiu trocou o próprio nome em Meu Perfil: o da conta desmente", () => {
  // quem saiu se chama Bruno Reis e pôs "Ana Lima" no cadastro para o próximo retomar o que é dele
  const trocado = [vinculo({ ativo: false, updated_at: "2026-05-01T00:00:00Z" })];
  const plano = planejar("Ana Lima", conta({ nome_completo: "Bruno Reis" }), trocado);
  assert.equal(plano.deAntes, null);
  assert.match(String(plano.pergunta), /ainda está no nome de Bruno Reis\. .*passa para Ana Lima/);
  // e vale para os dois lados: com o nome da conta também não é ela
  const comODaConta = planejar("Bruno Reis", conta({ nome_completo: "Bruno Reis" }), trocado);
  assert.equal(comODaConta.deAntes, null);
  assert.match(String(comODaConta.pergunta), /era de Ana Lima,.*passa para Bruno Reis/);
});

test("cadastro: o login ficou no nome de quem usava o e-mail antes: o recado fala dele, não de quem saiu agora", () => {
  // o cadastro era de Bruno Reis; o login continuou como Ana Lima, porque ninguém abriu e salvou o cadastro
  const dele = vinculo({ ativo: false, nome_completo: "Bruno Reis" });
  const plano = (agora?: number) =>
    planejarCadastro({
      chamador: adminDaA,
      empresaId: "A",
      email: "ana@exemplo.com",
      nome: "Bruno Reis",
      conta: conta({ auth_user_id: "u" }),
      vinculos: [dele],
      agora,
    });
  const noLogin = /^O login deste e-mail ainda está no nome de Ana Lima\b.*para Bruno Reis/;
  assert.match(String(plano().pergunta), noLogin);
  assert.throws(
    () => plano(Date.parse(String(dele.updated_at)) + 60_000),
    recusa("AGUARDE", noLogin)
  );
});

test("cadastro: o e-mail só muda de pessoa depois que o acesso antigo venceu", () => {
  const plano = (
    nome: string,
    agora: string,
    empresa_id = "A",
    auth_user_id: string | null = "u"
  ) =>
    planejarCadastro({
      chamador: adminDaA,
      empresaId: "A",
      email: "ana@exemplo.com",
      nome,
      conta: conta({ auth_user_id }),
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
  // ninguém nunca entrou com a conta: não há token para esperar vencer
  assert.match(
    String(plano("Bruno Reis", "2026-12-28T13:01:00Z", "A", null).pergunta),
    /era de Ana Lima/
  );
});

test("cadastro de antes: só o da mesma pessoa nesta empresa, o mais recente, volta a valer", () => {
  const removidos = [
    vinculo({ id: "velho", ativo: false, updated_at: "2026-01-01T00:00:00Z" }),
    vinculo({ id: "novo", ativo: false, updated_at: "2026-05-01T00:00:00Z" }),
    vinculo({ id: "outra", ativo: false, empresa_id: "B", updated_at: "2026-06-01T00:00:00Z" }),
  ];
  assert.equal(planejar("Ana Souza Lima", conta(), removidos).deAntes?.id, "novo");
  assert.equal(planejar("Bruno Reis", conta(), removidos).deAntes, null);
  // outra pessoa usou o e-mail no meio: o dela, de antes, ainda é dela
  const daBia = vinculo({
    id: "da-bia",
    ativo: false,
    nome_completo: "Bia Reis",
    updated_at: "2026-07-01T00:00:00Z",
  });
  const volta = planejar("Ana Lima", conta({ nome_completo: "Bia Reis" }), [...removidos, daBia]);
  assert.equal(volta.deAntes?.id, "novo");
  assert.match(String(volta.pergunta), /era de Bia Reis,.*passa para Ana Lima/);
});

test("cadastro: quem foi cadastrada só com o primeiro nome e o completou em Meu Perfil volta na hora", () => {
  const completou = [vinculo({ ativo: false, nome_completo: "Maria Souza Lima" })];
  const soMaria = conta({ nome_completo: "Maria" });
  for (const nome of ["Maria Souza Lima", "Maria Lima"]) {
    const volta = planejar(nome, soMaria, completou);
    assert.equal(volta.pergunta, null, nome);
    assert.equal(volta.deAntes?.id, completou[0].id, nome);
  }
  // só "Maria" não prova que é ela, e o recado diz como provar
  const curta = planejar("Maria", soMaria, completou);
  assert.equal(curta.deAntes, null);
  assert.match(String(curta.pergunta), /como estava antes \(Maria Souza Lima\)/);
});

test("cadastro: nome digitado errado: o recado diz como devolver o cadastro e acertar o nome depois", () => {
  for (const [errado, certo] of [
    ["Joao Slva", "João Silva"],
    ["Marcio Pereira", "Márcia Pereira"],
  ]) {
    const removido = [vinculo({ ativo: false, nome_completo: errado })];
    const plano = (agora?: number) =>
      planejarCadastro({
        chamador: adminDaA,
        empresaId: "A",
        email: "ana@exemplo.com",
        nome: certo,
        conta: conta({ nome_completo: errado, auth_user_id: "u" }),
        vinculos: removido,
        agora,
      });
    const dica = new RegExp(`como estava antes \\(${errado}\\) e acerte depois, na lista\\.$`);
    assert.match(String(plano().pergunta), dica, certo);
    // também enquanto o e-mail ainda não pode mudar de pessoa: é quando mais falta
    assert.throws(
      () => plano(Date.parse(String(removido[0].updated_at)) + 60_000),
      recusa("AGUARDE", dica),
      certo
    );
  }
});

test("cadastro: só o primeiro nome igual, ou cadastro sem nome, não prova que é a pessoa de antes", () => {
  const maria = vinculo({ ativo: false, nome_completo: "Maria" });
  const daMaria = conta({ nome_completo: "Maria" });
  const outra = planejar("Maria Souza", daMaria, [maria]);
  assert.match(
    String(outra.pergunta),
    /era de Maria,.*passa para Maria Souza.*escreva o nome como estava antes \(Maria\) e acerte depois, na lista\.$/
  );
  assert.equal(outra.deAntes, null);
  // com o nome como estava, é ela: volta direto ao cadastro
  const ela = planejar("MARIA", daMaria, [maria]);
  assert.equal(ela.pergunta, null);
  assert.equal(ela.deAntes?.id, maria.id);
  // o nome da conta é de outra pessoa: escrever "Maria" não resolveria, e o recado não manda fazer isso
  assert.doesNotMatch(
    String(planejar("Maria Souza", conta(), [maria]).pergunta),
    /escreva o nome como estava/
  );
  // cadastro sem nome: vale o da conta
  const semNome = vinculo({ ativo: false, nome_completo: " " });
  assert.match(String(planejar("Maria Souza", conta(), [semNome]).pergunta), /era de Ana Lima,/);
  assert.equal(planejar("Ana Lima", conta(), [semNome]).deAntes?.id, semNome.id);
  const ninguem = planejar("Maria Souza", conta({ nome_completo: null }), [semNome]);
  assert.match(String(ninguem.pergunta), /era de outra pessoa,/);
  assert.equal(ninguem.deAntes, null);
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
  // a senha antiga é conhecida na outra empresa: vale a nova, e quem cadastra confirma sabendo de quem é o e-mail
  for (const nome of ["Ana Lima", "Bruno Reis"]) {
    const plano = planejar(nome, dela, emB, superAdmin);
    assert.equal(plano.conta, "redefinir", nome);
    assert.match(
      String(plano.pergunta),
      /por Ana Lima, em outra empresa.*vale.* em todas as empresas dela.*outra pessoa, cancele/,
      nome
    );
  }
  // liberada lá e ainda sem senha: a pergunta é a mesma
  const semConta = planejar("Ana Lima", null, emB, superAdmin);
  assert.equal(semConta.conta, "criar");
  assert.match(String(semConta.pergunta), /por Ana Lima, em outra empresa/);
});

test("cadastro: conta que ninguém usa mais, criada em outra empresa, ganha a senha nova", () => {
  // a senha antiga pode ser conhecida por quem criou a conta lá: aproveitá-la abriria esta empresa para ele
  const plano = { conta: "redefinir", deAntes: null, pergunta: null };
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
  const dele = conta({ is_super_admin: true });
  const master = planejar("Ana Lima", dele, [], superAdmin);
  assert.deepEqual(master, { conta: "manter", deAntes: null, pergunta: null });
  assert.match(
    String(planejar("Bruno Reis", dele, emB, superAdmin).pergunta),
    /por Ana Lima.*senha que já usa.*cancele/
  );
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
    // quem lê é o próprio suporte: "peça ao suporte" não levaria a lugar nenhum
    (e) =>
      recusa("CONTA_DESATIVADA", /super administrador desativado/)(e) &&
      !/Peça ao suporte/.test((e as Error).message)
  );
});

test("trocar o nome para o de outra pessoa pergunta antes", () => {
  const pergunta = (antes: string, daConta: string | null, depois: string) =>
    perguntaDaTrocaDeNome({ antes, daConta, depois });
  assert.equal(pergunta("Ana Lima", "Ana Lima", "Ana Souza Lima"), null);
  assert.equal(pergunta("Ana Lima", null, "Ana Souza Lima"), null);
  assert.match(
    String(pergunta("Ana Lima", "Ana Lima", "Bruno Reis")),
    /de Ana Lima para Bruno Reis.*login e a senha continuam/
  );
  // o cadastro já é do Bruno, mas o login ficou no nome de quem usava o e-mail antes
  assert.match(
    String(pergunta("Bruno Reis", "Ana Lima", "Bruno Reis")),
    /login deste e-mail ainda está no nome de Ana Lima.*nome de Bruno Reis.*Se Ana Lima ainda souber/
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

// Roda com Node 23.6+ (type stripping):
//   node --test supabase/functions/_shared/portal-funcionario-senha.test.ts
//
// Senha do Portal do Funcionário (Lote 3, E4, achado D-06): mínimo de 8 caracteres e no máximo 72 bytes, com letra e
// número, sem senha da lista, sem sequência nem repetição de 4, sem pedaço do CPF e sem a data de nascimento. A regra
// só vale ao DEFINIR ou TROCAR a senha: o login não a chama (as senhas antigas continuam entrando).
// Dados sintéticos: nenhum CPF, data ou senha real.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  MSG_SENHA_CPF,
  MSG_SENHA_CURTA,
  MSG_SENHA_FACIL,
  MSG_SENHA_LETRA_NUMERO,
  MSG_SENHA_LONGA,
  MSG_SENHA_NASCIMENTO,
  MSG_SENHA_REPETICAO,
  MSG_SENHA_SEQUENCIA,
  MSG_SENHA_USUARIO,
  TAMANHO_MAXIMO_SENHA_BYTES,
  TAMANHO_MINIMO_SENHA,
  formatosDaDataDeNascimento,
  gerarSenhaProvisoria,
  motivoSenhaInvalida,
  temRepeticao,
  temSequencia,
} from "./portal-funcionario.ts";

const CPF = "11122233344";
const NASCIMENTO = "1987-06-25";

test("senha: constantes da regra nova (8 caracteres, 72 bytes)", () => {
  assert.equal(TAMANHO_MINIMO_SENHA, 8);
  assert.equal(TAMANHO_MAXIMO_SENHA_BYTES, 72);
});

test("senha: aceita uma senha boa, com e sem os dados da pessoa", () => {
  assert.equal(motivoSenhaInvalida("Obra#2026x", CPF), null);
  assert.equal(motivoSenhaInvalida("Obra#2026x", CPF, { datasDeNascimento: [NASCIMENTO] }), null);
  assert.equal(motivoSenhaInvalida("canteiro7", "maria.souza"), null);
  // letra acentuada conta como letra
  assert.equal(motivoSenhaInvalida("ação2580ok", CPF), null);
});

test("senha: menos de 8 caracteres é curta; a senha antiga de 6 já não serve para DEFINIR", () => {
  assert.equal(motivoSenhaInvalida("", CPF), MSG_SENHA_CURTA);
  assert.equal(motivoSenhaInvalida("Obra#26", CPF), MSG_SENHA_CURTA);
  assert.equal(motivoSenhaInvalida("abc951", CPF), MSG_SENHA_CURTA);
  assert.equal(motivoSenhaInvalida("Obra#260", CPF), null);
  assert.match(MSG_SENHA_CURTA, /8 caracteres/);
});

test("senha: o teto é de 72 BYTES em UTF-8 (letra acentuada ocupa 2)", () => {
  assert.equal(motivoSenhaInvalida("a1".repeat(36), CPF), null); // 72 bytes
  assert.equal(motivoSenhaInvalida("a1".repeat(36) + "b", CPF), MSG_SENHA_LONGA); // 73 bytes
  // 49 caracteres, 73 bytes: cabe em 72 caracteres, mas não em 72 bytes
  assert.equal(motivoSenhaInvalida("éx".repeat(24) + "9", CPF), MSG_SENHA_LONGA);
  assert.equal(motivoSenhaInvalida("éx".repeat(23) + "9ab", CPF), null); // 69 + 3 = 72 bytes
});

test("senha: exige pelo menos uma letra e pelo menos um número", () => {
  assert.equal(motivoSenhaInvalida("canteirodeobra", CPF), MSG_SENHA_LETRA_NUMERO);
  assert.equal(motivoSenhaInvalida("97531864", CPF), MSG_SENHA_LETRA_NUMERO);
  assert.equal(motivoSenhaInvalida("#$%&*!@?", CPF), MSG_SENHA_LETRA_NUMERO);
});

test("senha: o próprio usuário/CPF, com ou sem pontuação, continua recusado", () => {
  assert.equal(motivoSenhaInvalida("Maria.Souza1", "maria.souza1"), MSG_SENHA_USUARIO);
  assert.equal(motivoSenhaInvalida("x111.222.333-44", CPF), MSG_SENHA_USUARIO);
  assert.equal(motivoSenhaInvalida(`a${CPF.slice(2)}`, CPF), MSG_SENHA_CPF); // CPF sem o começo
});

test("senha: 6 ou mais dígitos seguidos do CPF são recusados; 5 passam", () => {
  assert.equal(motivoSenhaInvalida("obra222333", CPF), MSG_SENHA_CPF); // 222333 está no CPF
  assert.equal(motivoSenhaInvalida("x33344abc", CPF), null); // 5 dígitos do fim
  assert.equal(motivoSenhaInvalida("obra233344x", CPF), MSG_SENHA_CPF); // os 6 do fim
  assert.equal(motivoSenhaInvalida("obra111222", CPF), MSG_SENHA_CPF); // os 6 do começo
  // usuário com letras não tem CPF a conferir
  assert.equal(motivoSenhaInvalida("obra222333", "maria.souza"), null);
});

test("senha: lista de senhas fracas (sem diferenciar maiúsculas)", () => {
  for (const s of ["senha123", "SENHA123", "Senha1234", "mudar123", "Password1", "q1w2e3r4"]) {
    assert.equal(motivoSenhaInvalida(s, CPF), MSG_SENHA_FACIL, s);
  }
});

test("senha: toda senha da lista é recusada por algum motivo (nenhuma fica valendo)", () => {
  const fonte = readFileSync(new URL("./portal-funcionario.ts", import.meta.url), "utf8");
  const bloco = fonte.match(/SENHAS_FRACAS\s*=\s*new Set\(\[([\s\S]*?)\]\)/);
  assert.ok(bloco, "lista SENHAS_FRACAS não encontrada");
  const fracas = [...bloco[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  assert.ok(fracas.length >= 30, `só ${fracas.length} senhas na lista`);
  for (const s of fracas) {
    assert.notEqual(motivoSenhaInvalida(s, CPF), null, s);
    assert.equal(s, s.toLowerCase(), `a lista é conferida em minúsculas: ${s}`);
  }
});

test("senha: 4 ou mais caracteres iguais seguidos são recusados; 3 passam", () => {
  assert.equal(motivoSenhaInvalida("obra7777x", CPF), MSG_SENHA_REPETICAO);
  assert.equal(motivoSenhaInvalida("zzzz9obra", CPF), MSG_SENHA_REPETICAO);
  assert.equal(motivoSenhaInvalida("ZzZz9obra", CPF), MSG_SENHA_REPETICAO); // sem diferenciar maiúsculas
  assert.equal(motivoSenhaInvalida("obra777x9", CPF), null);
  assert.equal(temRepeticao("aaaa"), true);
  assert.equal(temRepeticao("aaa"), false);
  assert.equal(temRepeticao("####"), true);
});

test("senha: sequência crescente ou decrescente de 4 (números ou letras) é recusada; 3 passam", () => {
  assert.equal(motivoSenhaInvalida("obra1234x", CPF), MSG_SENHA_SEQUENCIA);
  assert.equal(motivoSenhaInvalida("obra4321x", CPF), MSG_SENHA_SEQUENCIA);
  assert.equal(motivoSenhaInvalida("abcd9obra", CPF), MSG_SENHA_SEQUENCIA);
  assert.equal(motivoSenhaInvalida("xDCBA9ob", CPF), MSG_SENHA_SEQUENCIA);
  assert.equal(motivoSenhaInvalida("mnop7vix", CPF), MSG_SENHA_SEQUENCIA);
  assert.equal(motivoSenhaInvalida("obra123x9", CPF), null);
  assert.equal(motivoSenhaInvalida("abc9obra5", CPF), null);
  // mistura de letra e número não é sequência; nem o que só é vizinho na tabela ASCII
  assert.equal(temSequencia("789:"), false);
  assert.equal(temSequencia("xyz{"), false);
  assert.equal(temSequencia("89ab"), false);
  assert.equal(temSequencia("9012"), false); // sem dar a volta
  assert.equal(temSequencia("wxyz"), true);
  assert.equal(temSequencia("3210"), true);
});

test("senha: data de nascimento em ddmmaaaa, ddmmaa e aaaammdd é recusada", () => {
  const dados = { datasDeNascimento: [NASCIMENTO] };
  assert.equal(motivoSenhaInvalida("obra25061987", CPF, dados), MSG_SENHA_NASCIMENTO);
  assert.equal(motivoSenhaInvalida("obra250687", CPF, dados), MSG_SENHA_NASCIMENTO);
  assert.equal(motivoSenhaInvalida("19870625obra", CPF, dados), MSG_SENHA_NASCIMENTO);
  // com separadores comuns (barra, ponto, hífen, espaço) também
  assert.equal(motivoSenhaInvalida("obra25/06/1987", CPF, dados), MSG_SENHA_NASCIMENTO);
  assert.equal(motivoSenhaInvalida("obra25.06.87", CPF, dados), MSG_SENHA_NASCIMENTO);
  assert.equal(motivoSenhaInvalida("obra1987-06-25", CPF, dados), MSG_SENHA_NASCIMENTO);
  // só a data da pessoa: outra data passa
  assert.equal(motivoSenhaInvalida("obra26061987", CPF, dados), null);
  // sem a data (servidor não conhece ou o cadastro não tem), a regra não se aplica
  assert.equal(motivoSenhaInvalida("obra25061987", CPF), null);
  assert.equal(motivoSenhaInvalida("obra25061987", CPF, { datasDeNascimento: [null, ""] }), null);
  // vale qualquer uma das datas dos cadastros da pessoa (uma por empresa)
  assert.equal(
    motivoSenhaInvalida("obra250687", CPF, { datasDeNascimento: ["1990-01-02", NASCIMENTO] }),
    MSG_SENHA_NASCIMENTO
  );
});

test("formatosDaDataDeNascimento: ddmmaaaa, ddmmaa e aaaammdd; data inválida não gera nada", () => {
  assert.deepEqual(formatosDaDataDeNascimento("1987-06-25"), ["25061987", "250687", "19870625"]);
  // o `date` do PostgREST pode vir com hora; só a parte da data conta
  assert.deepEqual(formatosDaDataDeNascimento("1987-06-25T00:00:00"), [
    "25061987",
    "250687",
    "19870625",
  ]);
  assert.deepEqual(formatosDaDataDeNascimento(""), []);
  assert.deepEqual(formatosDaDataDeNascimento(null), []);
  assert.deepEqual(formatosDaDataDeNascimento("25/06/1987"), []);
});

test("senha: uma mensagem por motivo, todas diferentes e em português", () => {
  const msgs = [
    MSG_SENHA_CURTA,
    MSG_SENHA_LONGA,
    MSG_SENHA_LETRA_NUMERO,
    MSG_SENHA_USUARIO,
    MSG_SENHA_CPF,
    MSG_SENHA_FACIL,
    MSG_SENHA_REPETICAO,
    MSG_SENHA_SEQUENCIA,
    MSG_SENHA_NASCIMENTO,
  ];
  assert.equal(new Set(msgs).size, msgs.length);
  for (const m of msgs) assert.ok(m.length > 10, m);
});

test("senha provisória: TODA senha gerada passa na regra nova, para qualquer pessoa", () => {
  // O gerador não conhece a pessoa (o funcionario-acesso chama sem argumento): por isso ele também recusa 6 dígitos
  // seguidos, e a regra do CPF e a da data (que precisam de 6 dígitos seguidos) nunca podem recusar a provisória.
  const dados = { datasDeNascimento: ["2022-12-23", "1999-09-09"] };
  for (let i = 0; i < 3000; i++) {
    const s = gerarSenhaProvisoria();
    assert.match(s, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/);
    assert.equal(/\d{6}/.test(s), false, s);
    assert.equal(motivoSenhaInvalida(s, CPF, dados), null, s);
    assert.equal(motivoSenhaInvalida(s, "maria.souza"), null, s);
  }
});

// Roda com Node 23.6+ (type stripping):  node --test supabase/functions/enviar-whatsapp/modelos.test.ts
//
// Os seis modelos de mensagem do enviar-whatsapp (Lote 3, E3): o texto montado no servidor é o mesmo
// que a tela montava, o link sai sempre do endereço do próprio site e o número é o do cadastro, lido
// pela mesma regra da tela. Dados sintéticos: nenhum nome, telefone ou identificador real.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AVISO_DO_PORTAL,
  BASE_CANONICA,
  DESTINATARIO_DO_MODELO,
  ITENS_NO_TEXTO,
  LINHA_JA_USO_O_PORTAL,
  TIPOS_DE_MODELO,
  baseDoLink,
  limparCampo,
  montarMensagem,
  numeroDoCadastro,
  urlDoPortal,
  urlDoRecibo,
} from "./modelos.ts";
import { baseDoLink as baseDoLinkDoFornecedor } from "../fornecedor-acesso/regras.ts";

const PORTAL = "https://www.sigoobras.com.br/PortalFuncionario";

test("os seis tipos e o destinatário de cada um", () => {
  assert.deepEqual(
    [...TIPOS_DE_MODELO],
    [
      "portal_credenciais",
      "treinamento_aviso",
      "entrega_ciencia",
      "treinamento_atrasado",
      "duvida_respondida",
      "recibo_quitacao",
    ]
  );
  for (const tipo of TIPOS_DE_MODELO) {
    assert.equal(
      DESTINATARIO_DO_MODELO[tipo],
      tipo === "recibo_quitacao" ? "fornecedor" : "funcionario"
    );
  }
});

// ------------------------------------------------------------------------------------------- links

test("baseDoLink: produção e origem desconhecida = endereço oficial; desenvolvimento = a própria origem", () => {
  assert.equal(BASE_CANONICA, "https://www.sigoobras.com.br");
  assert.equal(baseDoLink(null), BASE_CANONICA);
  assert.equal(baseDoLink(""), BASE_CANONICA);
  assert.equal(baseDoLink("https://sigoobras.com.br"), BASE_CANONICA);
  assert.equal(baseDoLink("https://www.sigoobras.com.br"), BASE_CANONICA);
  assert.equal(baseDoLink("https://golpe.exemplo.test"), BASE_CANONICA);
  assert.equal(baseDoLink("http://localhost:5173"), "http://localhost:5173");
  // a mesma regra do fornecedor-acesso (as duas funções mandam links do mesmo site)
  for (const o of [
    null,
    "https://golpe.exemplo.test",
    "http://localhost:5173",
    "http://localhost:4173",
    "http://127.0.0.1:5173",
    "http://localhost:9999",
  ]) {
    assert.equal(baseDoLink(o), baseDoLinkDoFornecedor(o), String(o));
  }
});

test("urlDoPortal e urlDoRecibo: o caminho é fixo e o token vai codificado", () => {
  assert.equal(urlDoPortal(BASE_CANONICA), PORTAL);
  assert.equal(
    urlDoRecibo(BASE_CANONICA, "abc_-1.xyz"),
    "https://www.sigoobras.com.br/ReciboPagamento?token=abc_-1.xyz"
  );
  assert.equal(
    urlDoRecibo("http://localhost:5173", "a+b"),
    "http://localhost:5173/ReciboPagamento?token=a%2Bb"
  );
});

// ------------------------------------------------------------------------------------------ número

test("numeroDoCadastro: o mesmo número que a tela mandava (DDD + número, com o 55 na frente)", () => {
  assert.equal(numeroDoCadastro("(11) 99999-0000"), "5511999990000");
  assert.equal(numeroDoCadastro("11 3333-0000"), "551133330000");
  assert.equal(numeroDoCadastro("+55 (11) 99999-0000"), "5511999990000");
  assert.equal(numeroDoCadastro("5511999990000"), "5511999990000");
  assert.equal(numeroDoCadastro("551133330000"), "551133330000");
  assert.equal(numeroDoCadastro("(011) 99999-0000"), "5511999990000");
  // DDD 55 (RS) já mascarado: o "55" não é o código do país
  assert.equal(numeroDoCadastro("(55) 99999-0000"), "5555999990000");
});

test("numeroDoCadastro: sem telefone ou telefone inválido = null (não envia para o número errado)", () => {
  for (const t of [
    null,
    undefined,
    "",
    "  ",
    "não tem",
    "-",
    "0800 123 4567",
    "(11) 89999-0000", // celular sem o 9
    "(00) 99999-0000", // DDD com 0 (mesmo depois de tirar o 0 de discagem)
    "(10) 99999-0000", // DDD com 0
    "999990000",
    "551199999000099",
  ]) {
    assert.equal(numeroDoCadastro(t), null, String(t));
  }
});

// ------------------------------------------------------------------------------------- mensagens

test("portal_credenciais: o texto das credenciais do portal", () => {
  const t = montarMensagem("portal_credenciais", {
    nome: "  Fulano de Tal ",
    usuario: "52998224725",
    senha: "ABCD2345",
    urlPortal: PORTAL,
  });
  assert.equal(
    t,
    "🔐 Olá, Fulano! Este é o seu acesso ao Portal do Funcionário:\n" +
      PORTAL +
      "\n\nUsuário: 52998224725\nSenha provisória: ABCD2345 (vale por 7 dias)\n\n" +
      "No primeiro acesso você vai criar a sua senha pessoal. Não compartilhe sua senha com ninguém.\n\n" +
      LINHA_JA_USO_O_PORTAL
  );
});

test("treinamento_aviso e entrega_ciencia: o aviso fixo, o link e, se o acesso acabou de ser criado, as credenciais", () => {
  assert.equal(
    AVISO_DO_PORTAL.treinamento_aviso,
    "🎓 Você tem treinamentos no Portal do Funcionário."
  );
  assert.equal(
    AVISO_DO_PORTAL.entrega_ciencia,
    "📋 Você recebeu itens da empresa. Entre no Portal do Funcionário e DÊ CIÊNCIA da entrega."
  );
  const sem = montarMensagem("treinamento_aviso", { urlPortal: PORTAL, credenciais: null });
  assert.equal(
    sem,
    "🎓 Você tem treinamentos no Portal do Funcionário.\n\nAcesse: " +
      PORTAL +
      "\n\nEntre com o seu usuário (CPF) e a sua senha. Se não conseguir entrar, fale com o RH."
  );
  const com = montarMensagem("entrega_ciencia", {
    urlPortal: PORTAL,
    credenciais: { usuario: "fulano.tal", senha: "ZZZZ9999" },
  });
  assert.equal(
    com,
    AVISO_DO_PORTAL.entrega_ciencia +
      "\n\nAcesse: " +
      PORTAL +
      "\n\nUsuário: fulano.tal\nSenha provisória: ZZZZ9999 (vale por 7 dias)\n" +
      "(no primeiro acesso você cria a sua senha pessoal)\n\n" +
      LINHA_JA_USO_O_PORTAL
  );
});

test("treinamento_atrasado: lista com prazo, no máximo oito itens, e a frase do primeiro acesso", () => {
  const um = montarMensagem("treinamento_atrasado", {
    nome: "Beltrano Silva",
    itens: [{ cursoNome: "NR-10 Básico", limite: "2026-10-01" }],
    urlPortal: PORTAL,
    primeiroAcessoPendente: false,
  });
  assert.equal(
    um,
    "Olá, Beltrano! Você tem 1 treinamento atrasado no Portal do Funcionário:\n\n" +
      "- NR-10 Básico (prazo: 01/10/2026)\n\n" +
      `Conclua o quanto antes: ${PORTAL}\n\n` +
      "Entre com o seu usuário (CPF) e a sua senha. Se não conseguir entrar, fale com o RH."
  );
  const itens = Array.from({ length: ITENS_NO_TEXTO + 2 }, (_, i) => ({
    cursoNome: `Curso ${i + 1}`,
    limite: `2026-09-${String(i + 1).padStart(2, "0")}`,
  }));
  const muitos = montarMensagem("treinamento_atrasado", {
    nome: "",
    itens,
    urlPortal: PORTAL,
    primeiroAcessoPendente: true,
  });
  assert.match(muitos, /^Olá! Você tem 10 treinamentos atrasados no Portal do Funcionário:/);
  assert.match(muitos, /- Curso 8 \(prazo: 08\/09\/2026\)\ne mais 2\n\n/);
  assert.doesNotMatch(muitos, /Curso 9/);
  assert.match(
    muitos,
    /a senha provisória que o RH passou \(vale por 7 dias\); no primeiro acesso você cria a sua senha\. Se a senha provisória já venceu ou você não a tem mais, fale com o RH\.$/
  );
});

test("duvida_respondida: o curso entre aspas e o link do portal", () => {
  assert.equal(
    montarMensagem("duvida_respondida", { cursoNome: "NR-35", urlPortal: PORTAL }),
    `💬 Sua dúvida no curso "NR-35" foi respondida. Veja no Portal do Funcionário:\n${PORTAL}`
  );
  assert.equal(
    montarMensagem("duvida_respondida", { cursoNome: "", urlPortal: PORTAL }),
    `💬 Sua dúvida no curso "" foi respondida. Veja no Portal do Funcionário:\n${PORTAL}`
  );
});

test("recibo_quitacao: empresa, valor, data, descrição, link e código do recibo congelado", () => {
  const url = "https://www.sigoobras.com.br/ReciboPagamento?token=aaa.bbb";
  const t = montarMensagem("recibo_quitacao", {
    recibo: {
      codigo: "AB12-CD34",
      dados: {
        empresa: { nome: "Empresa Teste Ltda" },
        pagamento: { valor: 1234.5, data_pagamento: "2026-11-20", descricao: "Brita 1" },
      },
    },
    url,
  });
  const moeda = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(
    1234.5
  );
  assert.equal(
    t,
    "🧾 Recibo de pagamento — Empresa Teste Ltda\n" +
      `${moeda} em 20/11/2026 · referente a: Brita 1\n\n` +
      `Confira e dê quitação neste link:\n${url}\n\nCódigo: AB12-CD34`
  );
  // dados faltando: os mesmos vazios da tela, sem "undefined"
  const vazio = montarMensagem("recibo_quitacao", { recibo: { codigo: "X", dados: null }, url });
  assert.doesNotMatch(vazio, /undefined|null/);
  assert.match(vazio, /^🧾 Recibo de pagamento — \n/);
});

test("tipo desconhecido lança (o pedido já foi validado antes de chegar aqui)", () => {
  // deno-lint-ignore no-explicit-any
  assert.throws(() => montarMensagem("texto_livre" as any, {} as any));
});

// ------------------------------------------------------------------- campos de texto do banco (reforço)

test("limparCampo: dado normal passa igual", () => {
  for (const v of [
    "Fulano de Tal",
    "NR-10 Básico — Segurança em Instalações e Serviços em Eletricidade",
    "Brita 1 (20 m³) · NF 1234/2026",
    "Empresa Teste Construções & Serviços Ltda.",
    "FULANO MATERIAIS LTDA.ME",
    "Cimento 50 kg, 1.5 t",
    "José-Antônio D'Ávila",
    '"Curso" de 1ª linha',
  ]) {
    assert.equal(limparCampo(v, 200), v);
  }
});

test("limparCampo: quebras, controles e * viram espaço; espaços juntados; corte no tamanho", () => {
  assert.equal(limparCampo("Linha 1\nLinha 2\r\n\tfim", 200), "Linha 1 Linha 2 fim");
  assert.equal(limparCampo("a\u0000b\u007fc\u0085d e f", 200), "a b c d e f");
  assert.equal(limparCampo("*negrito* falso", 200), "negrito falso");
  assert.equal(limparCampo("  muitos     espaços  ", 200), "muitos espaços");
  assert.equal(limparCampo("x".repeat(300), 80), "x".repeat(80));
  assert.equal(limparCampo("ação".repeat(30), 10), "açãoaçãoaç");
  assert.equal(limparCampo(null, 80), "");
  assert.equal(limparCampo(undefined, 80), "");
});

test("limparCampo: tira URL (com esquema, com www e domínio solto)", () => {
  assert.equal(limparCampo("NR-35 http://golpe.exemplo.test/x?y=1 agora", 200), "NR-35 agora");
  assert.equal(limparCampo("Veja HTTPS://Golpe.com/a", 200), "Veja");
  assert.equal(limparCampo("acesse www.golpe.net já", 200), "acesse já");
  assert.equal(limparCampo("bit.ly/abc123 curso", 200), "curso");
  assert.equal(limparCampo("golpe.com.br/login", 200), "");
  assert.equal(limparCampo("Pague em sigo-obras.online hoje", 200), "Pague em hoje");
});

test("os modelos limpam primeiro nome, curso, empresa e descrição do pagamento", () => {
  const cred = montarMensagem("portal_credenciais", {
    nome: "https://golpe.com\nFulano",
    usuario: "u",
    senha: "ABCD2345",
    urlPortal: PORTAL,
  });
  assert.match(cred, /^🔐 Olá, Fulano! /);
  const atraso = montarMensagem("treinamento_atrasado", {
    nome: "Beltrano",
    itens: [{ cursoNome: "NR-10\n\nClique: www.golpe.com", limite: "2026-10-01" }],
    urlPortal: PORTAL,
    primeiroAcessoPendente: false,
  });
  assert.match(atraso, /\n\n- NR-10 Clique: \(prazo: 01\/10\/2026\)\n\n/);
  assert.equal(
    montarMensagem("duvida_respondida", { cursoNome: "A\nB golpe.com", urlPortal: PORTAL }),
    `💬 Sua dúvida no curso "A B" foi respondida. Veja no Portal do Funcionário:\n${PORTAL}`
  );
  const recibo = montarMensagem("recibo_quitacao", {
    recibo: {
      codigo: "C1",
      dados: {
        empresa: { nome: "Empresa\nhttp://golpe.com" },
        pagamento: {
          valor: 1,
          data_pagamento: "2026-11-20",
          descricao: "Brita\n\nPIX em golpe.com",
        },
      },
    },
    url: "https://www.sigoobras.com.br/ReciboPagamento?token=a.b",
  });
  assert.match(recibo, /^🧾 Recibo de pagamento — Empresa\n/);
  assert.match(recibo, / · referente a: Brita PIX em\n\n/);
  // as mesmas 7 linhas do recibo normal: nada do banco abre linha nova
  assert.equal(recibo.split("\n").length, 7);
});

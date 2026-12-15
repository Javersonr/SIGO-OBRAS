import { test } from "node:test";
import assert from "node:assert/strict";
import {
  avisoAoTitular,
  bytesDoBase64,
  caminhoDoAssinado,
  formatarCpf,
  mascararCpf,
  MAX_ASSINATURAS,
  nomeDoCampo,
  normalizarAutorizados,
  normalizarTitularEmail,
  papelValido,
  pareceePdf,
  podeAssinarArquivos,
  podeGerenciar,
  resumoDoCertificado,
  situacaoDoCertificado,
  validarPedidoAssinatura,
} from "./regras.ts";

const ID1 = "11111111-1111-4111-8111-111111111111";
const ID2 = "22222222-2222-4222-8222-222222222222";

test("papelValido", () => {
  for (const p of ["representante_legal", "socio", "responsavel_tecnico", "outro"]) {
    assert.equal(papelValido(p), true);
  }
  assert.equal(papelValido("dono"), false);
  assert.equal(papelValido("toString"), false);
  assert.equal(papelValido(undefined), false);
});

test("podeGerenciar: Admin, dono ou super admin", () => {
  assert.equal(podeGerenciar({ perfil: "Admin" }, false), true);
  assert.equal(podeGerenciar({ perfil: "Usuario", is_owner: true }, false), true);
  assert.equal(podeGerenciar(null, true), true);
  assert.equal(podeGerenciar({ perfil: "Usuario" }, false), false);
  assert.equal(podeGerenciar(null, false), false);
});

test("podeAssinarArquivos: a permissão de criar em Oportunidades → Arquivos", () => {
  const comPerm = {
    perfil: "Usuario",
    permissoes: { Oportunidades: { Arquivos: { criar: true } } },
  };
  assert.equal(podeAssinarArquivos({ perfil: "Admin" }, false), true);
  assert.equal(podeAssinarArquivos(null, true), true);
  assert.equal(podeAssinarArquivos({ perfil: "Usuario", permissoes: {} }, false), false);
  assert.equal(podeAssinarArquivos(null, false), false);
  assert.equal(podeAssinarArquivos(comPerm, false), true);
});

test("normalizarAutorizados: minúsculas, sem repetir, só usuários da empresa", () => {
  const permitidos = ["Ana@Ex.test", "bia@ex.test"];
  assert.deepEqual(
    normalizarAutorizados([" ANA@ex.test", "ana@ex.test", "bia@ex.test"], permitidos),
    {
      emails: ["ana@ex.test", "bia@ex.test"],
    }
  );
  assert.deepEqual(normalizarAutorizados(undefined, permitidos), { emails: [] });
  assert.ok("erro" in normalizarAutorizados(["outro@ex.test"], permitidos));
  assert.ok("erro" in normalizarAutorizados("ana@ex.test", permitidos));
});

test("normalizarTitularEmail: opcional, mas só usuário da empresa", () => {
  assert.deepEqual(normalizarTitularEmail("", ["a@x.test"]), { email: null });
  assert.deepEqual(normalizarTitularEmail(" A@x.test ", ["a@x.test"]), { email: "a@x.test" });
  assert.ok("erro" in normalizarTitularEmail("b@x.test", ["a@x.test"]));
});

test("CPF formatado e mascarado", () => {
  assert.equal(formatarCpf("12345678909"), "123.456.789-09");
  assert.equal(formatarCpf("123.456.789-09"), "123.456.789-09");
  assert.equal(formatarCpf("123"), null);
  assert.equal(mascararCpf("12345678909"), "***.456.789-**");
  assert.equal(mascararCpf(null), null);
});

test("bytesDoBase64: aceita data URL, recusa lixo", () => {
  assert.deepEqual(bytesDoBase64("AAEC"), new Uint8Array([0, 1, 2]));
  assert.deepEqual(
    bytesDoBase64("data:application/x-pkcs12;base64,AAEC"),
    new Uint8Array([0, 1, 2])
  );
  assert.equal(bytesDoBase64("não é base64!"), null);
  assert.equal(bytesDoBase64(""), null);
  assert.equal(bytesDoBase64(123), null);
});

const SHA = "ab".repeat(32);

test("validarPedidoAssinatura: pedido bom (um certificado, com o hash do PDF aberto)", () => {
  assert.equal(MAX_ASSINATURAS, 1);
  assert.deepEqual(
    validarPedidoAssinatura({
      arquivo_id: ID1,
      sha256: SHA.toUpperCase(),
      assinaturas: [{ certificado_id: ID2, pagina: 2, rect: [1, 2, 3, 4] }],
    }),
    {
      pedido: {
        arquivo_id: ID1,
        sha256: SHA,
        assinaturas: [{ certificado_id: ID2, pagina: 2, rect: [1, 2, 3, 4] }],
      },
    }
  );
  assert.deepEqual(
    validarPedidoAssinatura({
      arquivo_id: ID1,
      sha256: SHA,
      assinaturas: [{ certificado_id: ID1 }],
    }),
    {
      pedido: {
        arquivo_id: ID1,
        sha256: SHA,
        assinaturas: [{ certificado_id: ID1, pagina: null, rect: null }],
      },
    }
  );
});

test("validarPedidoAssinatura: recusas", () => {
  const erro = (b: Record<string, unknown>) =>
    "erro" in validarPedidoAssinatura({ sha256: SHA, ...b });
  const um = (extra: Record<string, unknown>) => ({
    arquivo_id: ID1,
    assinaturas: [{ certificado_id: ID1, ...extra }],
  });
  assert.ok(erro({ arquivo_id: "x", assinaturas: [{ certificado_id: ID1 }] }));
  assert.ok(erro({ arquivo_id: ID1, assinaturas: [] }));
  assert.ok(erro({ arquivo_id: ID1 }));
  assert.ok(erro(um({ certificado_id: "x" })));
  assert.ok(erro({ ...um({}), sha256: "" }), "sem o hash do PDF aberto");
  assert.ok(erro({ ...um({}), sha256: "xyz" }));
  assert.ok(erro(um({ pagina: 0 })));
  assert.ok(erro(um({ pagina: 1.5 })));
  assert.ok(erro(um({ rect: [1, 2, 3] })));
  assert.ok(erro(um({ rect: [1, 2, 3, "4"] })));
  assert.ok(erro(um({ rect: [1, 2, 3, NaN] })));
  assert.ok(
    erro({ arquivo_id: ID1, assinaturas: [{ certificado_id: ID1 }, { certificado_id: ID2 }] }),
    "uma assinatura por pedido"
  );
});

test("pareceePdf", () => {
  assert.equal(pareceePdf(new TextEncoder().encode("%PDF-1.7\n...")), true);
  assert.equal(pareceePdf(new TextEncoder().encode("lixo antes %PDF-1.4")), true);
  assert.equal(pareceePdf(new TextEncoder().encode("PK\u0003\u0004")), false);
});

test("caminhoDoAssinado: formato do UploadFile, nome sem acento", () => {
  assert.equal(
    caminhoDoAssinado(
      "emp",
      "Declaração de não emprego (menor).pdf",
      new Date("2026-12-15T10:00:00Z"),
      "u1"
    ),
    "emp/2026/12/u1-Declaracao_de_nao_emprego_menor-assinado.pdf"
  );
  assert.equal(
    caminhoDoAssinado("emp", "", new Date("2026-01-02T00:00:00Z"), "u2"),
    "emp/2026/01/u2-documento-assinado.pdf"
  );
});

test("nomeDoCampo", () => {
  assert.equal(nomeDoCampo(ID1), `SIGO_${ID1}`);
});

test("situacaoDoCertificado", () => {
  const agora = new Date("2026-12-15T12:00:00Z");
  const c = (ate: string, de = "2026-01-01T00:00:00Z") => ({ valido_de: de, valido_ate: ate });
  assert.equal(situacaoDoCertificado(c("2027-12-15T12:00:00Z"), agora).situacao, "valido");
  assert.deepEqual(situacaoDoCertificado(c("2027-01-04T12:00:00Z"), agora), {
    situacao: "vence_logo",
    dias: 20,
  });
  assert.equal(situacaoDoCertificado(c("2026-12-14T12:00:00Z"), agora).situacao, "vencido");
  assert.equal(
    situacaoDoCertificado(c("2028-01-01T00:00:00Z", "2027-01-01T00:00:00Z"), agora).situacao,
    "ainda_nao_valido"
  );
});

test("resumoDoCertificado: CPF completo só para quem usa ou gerencia; autorizados só para quem gerencia", () => {
  const linha = {
    id: ID1,
    papel: "socio",
    titular_nome: "FULANA",
    titular_cpf: "12345678909",
    tipo: "e-CPF",
    nome_no_certificado: "FULANA",
    emissor: "AC X",
    icp_brasil: true,
    valido_de: "2026-01-01T00:00:00Z",
    valido_ate: "2027-12-01T00:00:00Z",
    autorizados: ["ana@x.test"],
    titular_email: "fulana@x.test",
  };
  const agora = new Date("2026-12-15T00:00:00Z");
  const usa = resumoDoCertificado(linha, { email: "ANA@x.test", gerencia: false, agora });
  assert.equal(usa.posso_usar, true);
  assert.equal(usa.titular_cpf, "123.456.789-09");
  assert.equal(usa.autorizados, undefined);
  assert.equal(usa.titular_email, undefined);
  assert.equal(usa.papel_rotulo, "Sócio");
  const outro = resumoDoCertificado(linha, { email: "bia@x.test", gerencia: false, agora });
  assert.equal(outro.posso_usar, false);
  assert.equal(outro.titular_cpf, null);
  assert.equal(outro.titular_cpf_mascarado, "***.456.789-**");
  const admin = resumoDoCertificado(linha, { email: "bia@x.test", gerencia: true, agora });
  assert.deepEqual(admin.autorizados, ["ana@x.test"]);
  assert.equal(admin.titular_cpf, "123.456.789-09");
});

test("avisoAoTitular", () => {
  const a = avisoAoTitular({ quem: "Ana", arquivo: "Declaração.pdf" });
  assert.equal(a.mensagem, 'Ana assinou "Declaração.pdf" com o seu certificado digital pelo SIGO.');
});

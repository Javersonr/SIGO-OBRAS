// Roda com Node 23.6+ (type stripping):  node --test supabase/functions/_shared/acesso-interno.test.ts
//
// Os casos espelham os da Parte 1 de tools/smoke-lote3-guarda.sql (guarda da 0182): a regra
// do servidor e a do banco têm de dar a MESMA resposta para o mesmo cadastro.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  avaliarAcessoInterno,
  motivoSemAcessoInterno,
  precisaDoVinculo,
} from "./acesso-interno.ts";

// Dados sintéticos.
const EMPRESA_1 = "00000000-0000-4000-8000-000000000001";
const EMPRESA_2 = "00000000-0000-4000-8000-000000000002";
const EMAIL = "fulano@exemplo.test";

const usuario = (extra: Record<string, unknown> = {}) => ({
  email: EMAIL,
  ativo: true,
  deleted_at: null,
  is_super_admin: false,
  ...extra,
});
const vinculo = (extra: Record<string, unknown> = {}) => ({
  usuario_email: EMAIL,
  empresa_id: EMPRESA_1,
  perfil: "Admin",
  ativo: true,
  deleted_at: null,
  ...extra,
});
const sessao = (extra: Record<string, unknown> = {}) => ({
  usuario: usuario(),
  vinculos: [vinculo()],
  empresaId: EMPRESA_1 as string | null,
  superAdminNoToken: false,
  ...extra,
});

// 1a. passam ---------------------------------------------------------------------------------
test("sem empresa e sem super admin no token: passa (a RLS já devolve vazio)", () => {
  assert.equal(
    motivoSemAcessoInterno(sessao({ empresaId: null, usuario: null, vinculos: [] })),
    null
  );
});

test("vínculo ativo na empresa da sessão: passa", () => {
  assert.equal(motivoSemAcessoInterno(sessao()), null);
});

test("e-mail do vínculo com caixa diferente: passa", () => {
  assert.equal(
    motivoSemAcessoInterno(
      sessao({
        usuario: usuario({ email: "Fulano@Exemplo.Test" }),
        vinculos: [vinculo({ usuario_email: "FULANO@EXEMPLO.TEST" })],
      })
    ),
    null
  );
});

test("super admin real sem vínculo: passa", () => {
  assert.equal(
    motivoSemAcessoInterno(
      sessao({
        usuario: usuario({ is_super_admin: true }),
        vinculos: [],
        empresaId: EMPRESA_2,
        superAdminNoToken: true,
      })
    ),
    null
  );
});

test("super admin real sem empresa no token: passa", () => {
  assert.equal(
    motivoSemAcessoInterno(
      sessao({
        usuario: usuario({ is_super_admin: true }),
        vinculos: [],
        empresaId: null,
        superAdminNoToken: true,
      })
    ),
    null
  );
});

test("vale se ALGUM vínculo da empresa for de acesso (duplicata: o unique caiu na 0023)", () => {
  assert.equal(
    motivoSemAcessoInterno(sessao({ vinculos: [vinculo({ ativo: false }), vinculo()] })),
    null
  );
});

// 1b. recusam --------------------------------------------------------------------------------
test("vínculo ativo = false: SEM_VINCULO", () => {
  assert.equal(
    motivoSemAcessoInterno(sessao({ vinculos: [vinculo({ ativo: false })] })),
    "SEM_VINCULO"
  );
});

test("vínculo ativo NULO (critério estrito): SEM_VINCULO", () => {
  assert.equal(
    motivoSemAcessoInterno(sessao({ vinculos: [vinculo({ ativo: null })] })),
    "SEM_VINCULO"
  );
  assert.equal(
    motivoSemAcessoInterno(sessao({ vinculos: [vinculo({ ativo: "true" })] })),
    "SEM_VINCULO"
  );
});

test("vínculo apagado: SEM_VINCULO", () => {
  assert.equal(
    motivoSemAcessoInterno(sessao({ vinculos: [vinculo({ deleted_at: "2026-11-01T00:00:00Z" })] })),
    "SEM_VINCULO"
  );
});

test("perfil Cliente: SEM_VINCULO", () => {
  assert.equal(
    motivoSemAcessoInterno(sessao({ vinculos: [vinculo({ perfil: "Cliente" })] })),
    "SEM_VINCULO"
  );
});

test("perfil nulo (no SQL, null <> 'Cliente' não é verdadeiro): SEM_VINCULO", () => {
  assert.equal(
    motivoSemAcessoInterno(sessao({ vinculos: [vinculo({ perfil: null })] })),
    "SEM_VINCULO"
  );
});

test("vínculo só em outra empresa: SEM_VINCULO", () => {
  assert.equal(
    motivoSemAcessoInterno(sessao({ vinculos: [vinculo({ empresa_id: EMPRESA_2 })] })),
    "SEM_VINCULO"
  );
  assert.equal(motivoSemAcessoInterno(sessao({ vinculos: [] })), "SEM_VINCULO");
});

test("vínculo de OUTRO e-mail (ex.: curinga do ilike) não vale: SEM_VINCULO", () => {
  assert.equal(
    motivoSemAcessoInterno(
      sessao({
        usuario: usuario({ email: "a_b@exemplo.test" }),
        vinculos: [vinculo({ usuario_email: "axb@exemplo.test" })],
      })
    ),
    "SEM_VINCULO"
  );
});

test("usuario_custom inativo (false ou nulo): USUARIO_INATIVO", () => {
  assert.equal(
    motivoSemAcessoInterno(sessao({ usuario: usuario({ ativo: false }) })),
    "USUARIO_INATIVO"
  );
  assert.equal(
    motivoSemAcessoInterno(sessao({ usuario: usuario({ ativo: null }) })),
    "USUARIO_INATIVO"
  );
});

test("usuario_custom apagado: USUARIO_INATIVO", () => {
  assert.equal(
    motivoSemAcessoInterno(sessao({ usuario: usuario({ deleted_at: "2026-11-01T00:00:00Z" }) })),
    "USUARIO_INATIVO"
  );
});

test("usuário desconhecido com empresa (ou e-mail de cadastro ligado a OUTRA conta): USUARIO_INATIVO", () => {
  // usuarioCustomDoCaller devolve null nos dois casos
  assert.equal(motivoSemAcessoInterno(sessao({ usuario: null })), "USUARIO_INATIVO");
});

test("super admin só no token: SUPER_ADMIN_REVOGADO (mesmo com vínculo ativo)", () => {
  assert.equal(motivoSemAcessoInterno(sessao({ superAdminNoToken: true })), "SUPER_ADMIN_REVOGADO");
});

test("super admin no token e cadastro inativo: USUARIO_INATIVO vem primeiro", () => {
  assert.equal(
    motivoSemAcessoInterno(
      sessao({ usuario: usuario({ is_super_admin: true, ativo: false }), superAdminNoToken: true })
    ),
    "USUARIO_INATIVO"
  );
});

test("super admin na tabela sem a claim no token segue a regra do vínculo", () => {
  assert.equal(
    motivoSemAcessoInterno(sessao({ usuario: usuario({ is_super_admin: true }), vinculos: [] })),
    "SEM_VINCULO"
  );
});

// precisaDoVinculo ---------------------------------------------------------------------------
test("precisaDoVinculo: só com empresa no token e sem a claim de super admin", () => {
  assert.equal(precisaDoVinculo({ empresaId: EMPRESA_1, superAdminNoToken: false }), true);
  assert.equal(precisaDoVinculo({ empresaId: EMPRESA_1, superAdminNoToken: true }), false);
  assert.equal(precisaDoVinculo({ empresaId: null, superAdminNoToken: false }), false);
  assert.equal(precisaDoVinculo({ empresaId: "", superAdminNoToken: false }), false);
});

// 1c. várias linhas candidatas (0182 revista: o unique do e-mail caiu na 0023) ----------------
test("recriado: a linha antiga apagada não conta; a nova viva dá o acesso", () => {
  const r = avaliarAcessoInterno(
    sessao({
      usuario: undefined,
      usuarios: [usuario({ deleted_at: "2026-11-01T00:00:00Z" }), usuario({ email: EMAIL })],
    })
  );
  assert.equal(r.motivo, null);
  assert.equal(r.usuario?.deleted_at, null);
});

test("super admin com duplicata viva não-super: passa e devolve a linha super", () => {
  const r = avaliarAcessoInterno(
    sessao({
      usuario: undefined,
      usuarios: [usuario({ is_super_admin: true }), usuario({ is_super_admin: false })],
      vinculos: [],
      empresaId: EMPRESA_2,
      superAdminNoToken: true,
    })
  );
  assert.equal(r.motivo, null);
  assert.equal(r.usuario?.is_super_admin, true);
});

test("super só em linha apagada: SUPER_ADMIN_REVOGADO", () => {
  assert.equal(
    motivoSemAcessoInterno(
      sessao({
        usuario: undefined,
        usuarios: [
          usuario({ is_super_admin: true, deleted_at: "2026-11-01T00:00:00Z" }),
          usuario({ is_super_admin: false }),
        ],
        vinculos: [],
        superAdminNoToken: true,
      })
    ),
    "SUPER_ADMIN_REVOGADO"
  );
});

test("todas as linhas vivas desativadas: USUARIO_INATIVO", () => {
  assert.equal(
    motivoSemAcessoInterno(
      sessao({
        usuario: undefined,
        usuarios: [usuario({ ativo: false }), usuario({ ativo: false, is_super_admin: true })],
        superAdminNoToken: true,
      })
    ),
    "USUARIO_INATIVO"
  );
});

test("vínculo conta só para o e-mail de uma linha VIVA e ATIVA", () => {
  const outro = "beltrano@exemplo.test";
  assert.equal(
    motivoSemAcessoInterno(
      sessao({
        usuario: undefined,
        usuarios: [usuario({ email: outro, ativo: false }), usuario()],
        vinculos: [vinculo({ usuario_email: outro })],
      })
    ),
    "SEM_VINCULO"
  );
  const r = avaliarAcessoInterno(
    sessao({
      usuario: undefined,
      usuarios: [usuario({ email: outro }), usuario()],
      vinculos: [vinculo()],
    })
  );
  assert.equal(r.motivo, null);
  assert.equal(r.usuario?.email, EMAIL);
});

test("sem empresa e sem super: passa e devolve a primeira linha viva e ativa", () => {
  const r = avaliarAcessoInterno(
    sessao({
      empresaId: null,
      usuario: undefined,
      usuarios: [usuario({ ativo: false }), usuario()],
    })
  );
  assert.equal(r.motivo, null);
  assert.equal(r.usuario?.ativo, true);
});

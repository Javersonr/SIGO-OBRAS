/**
 * O `Banco` do gerenciar-usuario sobre o supabase-js (service role: ignora a RLS, então toda consulta de empresa leva
 * o filtro dela). Sem import de URL: roda no Node.
 */
import { revogarConectorDoUsuario } from "../_shared/conector/revogar.ts";
import { consumirTentativa } from "../_shared/limite-tentativas.ts";
import { revogarSessoesAuth } from "../_shared/sessoes-auth.ts";
import { comTravaDoEmail } from "../_shared/trava-email.ts";
import type { Banco } from "./nucleo.ts";
import { mesmoEmail, type Conta, type Vinculo } from "./regras.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

const COLUNAS_CONTA = "id, email, nome_completo, empresa_id, is_super_admin, ativo, auth_user_id";
const COLUNAS_VINCULO =
  "id, usuario_email, empresa_id, perfil, is_owner, ativo, updated_at, nome_completo, telefone, " +
  "permissoes, projeto_id, projeto_nome, grupo_id";

interface Certificado {
  id: string;
  titular_nome: string;
  titular_email: string | null;
  autorizados: string[] | null;
}

/** O erro do supabase-js é um objeto solto: vira Error, com o código do Postgres. */
function conferir<T>(
  tabela: string,
  r: { data: T; error: { message: string; code?: string } | null }
): T {
  if (r.error)
    throw Object.assign(new Error(`${tabela}: ${r.error.message}`), { code: r.error.code });
  return r.data;
}

export function criarBanco(
  db: Db,
  opcoes: {
    hashSenha: (senha: string) => Promise<string>;
    ip: string | null;
    userAgent: string | null;
  }
): Banco {
  const inserir = async (tabela: string, campos: Record<string, unknown>): Promise<string> =>
    conferir<{ id: string }>(tabela, await db.from(tabela).insert(campos).select("id").single()).id;
  const alterar = async (tabela: string, id: string, campos: Record<string, unknown>) => {
    conferir(tabela, await db.from(tabela).update(campos).eq("id", id).select("id").single());
  };

  return {
    async contas(emails) {
      const minusculos = [...new Set(emails.map((e) => e.trim().toLowerCase()))];
      if (!minusculos.length) return [];
      const r = await db
        .from("usuario_custom")
        .select(COLUNAS_CONTA)
        .in("email", minusculos)
        .is("deleted_at", null)
        .order("created_at");
      return conferir<Conta[]>("usuario_custom", r);
    },
    async vinculos(email) {
      const r = await db
        .from("usuario_empresa")
        .select(COLUNAS_VINCULO)
        .ilike("usuario_email", `%${email}%`)
        .is("deleted_at", null);
      // o ilike acha também o gravado com maiúscula ou espaço; a igualdade é conferida aqui
      return conferir<Vinculo[]>("usuario_empresa", r).filter((v) =>
        mesmoEmail(v.usuario_email, email)
      );
    },
    async vinculosDaEmpresa(empresaId) {
      const r = await db
        .from("usuario_empresa")
        .select(COLUNAS_VINCULO)
        .eq("empresa_id", empresaId)
        .is("deleted_at", null);
      return conferir<Vinculo[]>("usuario_empresa", r);
    },
    async projeto(empresaId, id) {
      const r = await db
        .from("projeto")
        .select("id, nome")
        .eq("id", id)
        .eq("empresa_id", empresaId)
        .is("deleted_at", null)
        .maybeSingle();
      return conferir<{ id: string; nome: string } | null>("projeto", r);
    },
    criarConta: (campos) => inserir("usuario_custom", campos),
    alterarConta: (id, campos) => alterar("usuario_custom", id, campos),
    // exclusão lógica, como em toda a base: a conta marcada não entra e não ocupa o e-mail
    apagarConta: (id) =>
      alterar("usuario_custom", id, { ativo: false, deleted_at: new Date().toISOString() }),
    criarVinculo: (campos) => inserir("usuario_empresa", campos),
    alterarVinculo: (id, campos) => alterar("usuario_empresa", id, campos),
    async tirarDasAssinaturas(empresaId, email, porQuem) {
      const r = await db
        .from("certificado_assinatura")
        .select("id, titular_nome, titular_email, autorizados")
        .eq("empresa_id", empresaId)
        .is("deleted_at", null);
      let quantos = 0;
      for (const c of conferir<Certificado[]>("certificado_assinatura", r)) {
        const antes = c.autorizados ?? [];
        const autorizados = antes.filter((a) => !mesmoEmail(a, email));
        const titular = mesmoEmail(c.titular_email, email);
        if (autorizados.length === antes.length && !titular) continue;
        await alterar("certificado_assinatura", c.id, {
          autorizados,
          titular_email: titular ? null : c.titular_email,
          updated_at: new Date().toISOString(),
        });
        await inserir("assinatura_digital_registro", {
          empresa_id: empresaId,
          evento: "autorizados",
          certificado_id: c.id,
          titular_nome: c.titular_nome,
          usuario_email: porQuem,
          detalhes: {
            antes: antes.length,
            depois: autorizados.length,
            motivo: "o e-mail passou para outra pessoa",
          },
        });
        quantos++;
      }
      return quantos;
    },
    async tirarDosCaminhoes(empresaId, email, porQuem) {
      const r = await db
        .from("cam_pessoa")
        .update({ ativo: false, marcado_por: porQuem })
        .eq("empresa_id", empresaId)
        .eq("usuario_email", email.toLowerCase())
        .eq("ativo", true)
        .select("id");
      return conferir<{ id: string }[]>("cam_pessoa", r).length;
    },
    umPorVez: (email, fazer) => comTravaDoEmail(db, email, fazer),
    async dentroDoLimite(escopo, chave, max) {
      const limites = [{ tipo: "conta" as const, valor: chave, max }];
      return (await consumirTentativa(db, escopo, 3600, limites)).permitido;
    },
    async auditar(linha) {
      const completa = { ...linha, user_agent: opcoes.userAgent, endereco_ip: opcoes.ip };
      const { error } = await db.from("audit_log").insert(completa);
      // IP que o banco não aceita (coluna inet) não pode derrubar o cadastro: grava sem ele
      if (error) {
        conferir(
          "audit_log",
          await db.from("audit_log").insert({ ...completa, endereco_ip: null })
        );
      }
    },
    hashSenha: opcoes.hashSenha,
    async derrubarAcessos(conta) {
      await revogarSessoesAuth(db, { email: conta.email, authUserId: conta.auth_user_id });
      await revogarConectorDoUsuario(db, conta.id, "senha_redefinida_admin");
    },
  };
}

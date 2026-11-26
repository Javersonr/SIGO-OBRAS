/**
 * acesso-interno — o usuário interno do SIGO ainda tem acesso à empresa da sessão?
 *
 * Espelho, nas Edge Functions, de `public.sigo_acesso_do_chamador()` (migração
 * 0182, Lote 3, C-02): a guarda do banco recusa a Data API de quem foi
 * desativado, virou "Cliente" ou perdeu o super admin, e as funções que
 * identificam o usuário pelo JWT têm de dar a MESMA resposta — senão quem cai no
 * site seguiria usando as funções com o token antigo (até ~1 h).
 *
 * Mesmas regras e mesmos nomes de motivo do SQL:
 *   - sem empresa e sem super admin no token → passa (a RLS já devolve vazio);
 *   - cadastro (usuario_custom) ausente, inativo ou apagado → USUARIO_INATIVO;
 *   - token diz super admin → só passa se a tabela ainda diz (com ou sem
 *     vínculo); senão SUPER_ADMIN_REVOGADO;
 *   - senão, precisa de um vínculo da empresa da sessão com o e-mail do
 *     cadastro (em minúsculas), `ativo === true` (ESTRITO: nulo não é ativo),
 *     não apagado e perfil diferente de "Cliente" (perfil nulo também não
 *     serve: no SQL `null <> 'Cliente'` não é verdadeiro) → senão SEM_VINCULO.
 *
 * Recebe as linhas de usuario_custom candidatas do token (escolhidas como em
 * `usuarioCustomDoCaller` e na 0182: as ligadas à conta; sem nenhuma, as do
 * e-mail sem conta ligada) ou UMA linha já escolhida, e os vínculos dessa
 * empresa como lista: vale se ALGUMA linha viva e ativa e ALGUM vínculo
 * servirem, como os `exists` do SQL (o e-mail não é único desde a 0023). O
 * e-mail é comparado aqui, e não só na consulta, porque `_` e `%` são curingas
 * no `ilike`.
 *
 * Sem I/O: roda no Node para teste.
 */

export type MotivoSemAcesso = "USUARIO_INATIVO" | "SUPER_ADMIN_REVOGADO" | "SEM_VINCULO";

export interface UsuarioInterno {
  email?: string | null;
  ativo?: unknown;
  deleted_at?: unknown;
  is_super_admin?: unknown;
}

export interface VinculoInterno {
  usuario_email?: string | null;
  empresa_id?: string | null;
  perfil?: unknown;
  ativo?: unknown;
  deleted_at?: unknown;
}

const minusculo = (v: unknown) => String(v ?? "").toLowerCase();

/** O vínculo só precisa ser lido quando o token tem empresa e não diz super admin. */
export function precisaDoVinculo(p: {
  empresaId: string | null | undefined;
  superAdminNoToken: boolean;
}): boolean {
  return !!p.empresaId && p.superAdminNoToken !== true;
}

type Entrada = {
  /** UMA linha já escolhida (compatível) ... */
  usuario?: UsuarioInterno | null;
  /** ... ou as linhas candidatas do token (ver usuario-request). */
  usuarios?: (UsuarioInterno | null | undefined)[] | null;
  vinculos: VinculoInterno[] | null | undefined;
  empresaId: string | null | undefined;
  superAdminNoToken: boolean;
};

const vivo = (u: UsuarioInterno | null | undefined): u is UsuarioInterno =>
  !!u && u.ativo === true && (u.deleted_at === null || u.deleted_at === undefined);

/**
 * Decide o acesso e diz QUAL linha o deu (é dela o e-mail e o super admin que
 * a função devolve). Com várias linhas candidatas vale o que o SQL faz: o
 * acesso, o super admin e o vínculo valem se ALGUMA linha viva (não apagada) e
 * ativa os tiver; linha apagada nunca concede. Sem empresa e sem super admin no
 * token não há o que conferir: devolve a primeira linha viva e ativa (ou null).
 */
export function avaliarAcessoInterno(p: Entrada): {
  motivo: MotivoSemAcesso | null;
  usuario: UsuarioInterno | null;
} {
  const linhas = Array.isArray(p.usuarios) ? p.usuarios : p.usuario ? [p.usuario] : [];
  const vivas = linhas.filter(vivo);
  const superNoToken = p.superAdminNoToken === true;
  if (!p.empresaId && !superNoToken) return { motivo: null, usuario: vivas[0] ?? null };

  if (!vivas.length) return { motivo: "USUARIO_INATIVO", usuario: null };

  if (superNoToken) {
    const s = vivas.find((u) => u.is_super_admin === true);
    return s ? { motivo: null, usuario: s } : { motivo: "SUPER_ADMIN_REVOGADO", usuario: null };
  }

  const empresa = minusculo(p.empresaId);
  const comVinculo = vivas.find((u) => {
    const email = minusculo(u.email);
    return (
      !!email &&
      (p.vinculos ?? []).some(
        (v) =>
          !!v &&
          minusculo(v.usuario_email) === email &&
          minusculo(v.empresa_id) === empresa &&
          v.ativo === true &&
          (v.deleted_at === null || v.deleted_at === undefined) &&
          typeof v.perfil === "string" &&
          v.perfil !== "Cliente"
      )
    );
  });
  return comVinculo
    ? { motivo: null, usuario: comVinculo }
    : { motivo: "SEM_VINCULO", usuario: null };
}

/** null = pode seguir; senão o motivo (os mesmos nomes da 0182). */
export function motivoSemAcessoInterno(p: Entrada): MotivoSemAcesso | null {
  return avaliarAcessoInterno(p).motivo;
}

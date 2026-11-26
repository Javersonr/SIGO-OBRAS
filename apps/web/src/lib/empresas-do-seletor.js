/**
 * empresas-do-seletor — empresas que os seletores do Layout oferecem: o
 * "Minhas Empresas" e o seletor de empresa do grupo (E2A-M1).
 *
 * Só as empresas em que o usuário tem vínculo ATIVO (`ativo === true`) com
 * perfil interno: vínculo "Cliente" fica de fora, porque o servidor passou a
 * recusar a troca para ela (Lote 3; o cliente entra pelo portal, sem a sessão
 * da empresa inteira). É o mesmo critério da guarda do banco (0182).
 */
export function empresasDoSeletor(empresas, vinculos) {
  const permitidas = new Set(
    (vinculos ?? [])
      .filter(
        (v) => v && v.ativo === true && typeof v.perfil === "string" && v.perfil !== "Cliente"
      )
      .map((v) => v.empresa_id)
  );
  return (empresas ?? []).filter((e) => e && permitidas.has(e.id));
}

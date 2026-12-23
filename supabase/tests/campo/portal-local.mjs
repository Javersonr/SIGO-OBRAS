// A função portal-campo de verdade (nucleo.ts), ligada ao banco de teste no lugar do Supabase.
import { consumirTentativa, liberarTentativas } from "../../functions/_shared/limite-tentativas.ts";
import { lerPedido, tratar } from "../../functions/portal-campo/nucleo.ts";

/** Uma conversa por vez com o PGlite: o papel e a identidade valem para a conexão inteira. */
export function vezes() {
  let ultima = Promise.resolve();
  return (fazer) => {
    const minha = ultima.then(fazer, fazer);
    ultima = minha.catch(() => {});
    return minha;
  };
}

/** Chama pelo nome dos parâmetros, como o PostgREST. claims null = service_role. */
export async function chamar(db, claims, nome, args = {}) {
  const nomes = Object.keys(args);
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [
    JSON.stringify(claims ?? { role: "service_role" }),
  ]);
  await db.query(`set role ${claims ? "authenticated" : "service_role"}`);
  try {
    const marcas = nomes.map((n, i) => `${n} => $${i + 1}`).join(", ");
    const r = await db.query(
      `select public.${nome}(${marcas}) as r`,
      nomes.map((n) => args[n]) // o PGlite converte pelo tipo do parâmetro: jsonb, text[]
    );
    return { data: r.rows[0].r, error: null };
  } catch (e) {
    return { data: null, error: { code: e.code, message: e.message } };
  } finally {
    await db.query("reset role");
    await db.query(`select set_config('request.jwt.claims', '', false)`);
  }
}

/**
 * Serve no lugar do fetch da página: recebe (endereço, opções), devolve Response.
 * `guardados`: Map caminho -> { bytes, mime }, no lugar do Storage; `endereco(ref)`: onde baixar o arquivo.
 * `comLimite`: conta as tentativas no banco, como de verdade. Os outros testes ficam sem limite.
 */
export function portalLocal(
  db,
  {
    naVez = vezes(),
    guardados = new Map(),
    endereco: baixarDe = (ref) => `/arquivo?ref=${encodeURIComponent(ref)}`,
    lerFoto = async () => null,
    comLimite = false,
    avisos = [],
  } = {}
) {
  const admin = { rpc: (nome, args) => naVez(() => chamar(db, null, nome, args)) };
  return async (endereco, opcoes) => {
    const pedido = await lerPedido(new Request(endereco, opcoes));
    const depois = [];
    const r =
      "status" in pedido
        ? pedido
        : await tratar(pedido, {
            rpc: admin.rpc,
            guardar: async (caminho, bytes, mime) => {
              guardados.set(`campo-arquivos/${caminho}`, { bytes, mime });
              return { ok: true };
            },
            assinar: async (empresaId, refs) =>
              new Map(
                refs
                  .filter((r) => guardados.has(r) && r.split("/")[1] === empresaId)
                  .map((r) => [r, baixarDe(r)])
              ),
            tentativa: async (escopo, janelaSeg, limites, falharFechado) =>
              comLimite
                ? consumirTentativa(admin, escopo, janelaSeg, limites, { falharFechado })
                : { permitido: true, chaves: {} },
            liberar: (consumo) => liberarTentativas(admin, consumo),
            lerFoto,
            depois: (tarefa) => depois.push(tarefa),
            agora: () => new Date(),
            aviso: (m) => avisos.push(m),
          });
    await Promise.allSettled(depois);
    return Response.json(r.corpo, { status: r.status });
  };
}

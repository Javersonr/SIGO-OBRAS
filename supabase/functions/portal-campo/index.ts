/**
 * portal-campo — a página do campo (/campo): o checklist do caminhão no celular de quem não tem
 * usuário do SIGO.
 *
 * Sem JWT (verify_jwt = false em config.toml): a porta é o segredo do celular, conferido pelo resumo
 * em cam_aparelho. Aqui só se liga o banco, o Storage, o limitador e a IA; a regra está no nucleo.ts.
 * O log nunca leva nome, CPF, telefone, segredo nem o corpo do pedido.
 */
import { json, withCors } from "../_shared/cors.ts";
import { chamarIA } from "../_shared/ia.ts";
import { consumirTentativa, liberarTentativas } from "../_shared/limite-tentativas.ts";
import { assinarDaEmpresa } from "../_shared/storage-assinar.ts";
import { createAdminClient } from "../_shared/supabase-admin.ts";
import { lerFoto } from "./leitura.ts";
import { foraDoAr, lerPedido, tratar, type Resposta } from "./nucleo.ts";

// Edge Runtime (Supabase): segue o trabalho depois da resposta. Sem ele, espera-se aqui.
declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

const aviso = (mensagem: string) => console.warn(`[portal-campo] ${mensagem}`);

async function responder(req: Request): Promise<Resposta> {
  const pedido = await lerPedido(req);
  if ("status" in pedido) return pedido;

  const admin = createAdminClient();
  const esperar: Promise<unknown>[] = [];
  const resposta = await tratar(pedido, {
    rpc: async (nome, args) => await admin.rpc(nome, args),
    guardar: async (caminho, bytes, mime) => {
      const { error } = await admin.storage
        .from("campo-arquivos")
        .upload(caminho, bytes, { contentType: mime, upsert: true });
      return { ok: !error };
    },
    assinar: (empresaId, refs) => assinarDaEmpresa(admin, refs, empresaId, 600),
    tentativa: (escopo, janelaSeg, limites, falharFechado) =>
      consumirTentativa(admin, escopo, janelaSeg, limites, { falharFechado }),
    liberar: (consumo) => liberarTentativas(admin, consumo),
    lerFoto: (p) => lerFoto(admin, chamarIA, p),
    depois: (tarefa) => {
      if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(tarefa);
      else esperar.push(tarefa);
    },
    agora: () => new Date(),
    aviso,
  });
  await Promise.allSettled(esperar);
  return resposta;
}

Deno.serve(
  withCors(async (req) => {
    let r: Resposta;
    try {
      r = await responder(req);
    } catch (e) {
      aviso(`falhou (${(e as Error)?.name ?? "erro"})`);
      r = foraDoAr();
    }
    return json(r.corpo, r.status);
  })
);

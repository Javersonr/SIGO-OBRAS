// Roda com Node 23.6+ (type stripping):  node --test supabase/functions/_shared/trava-email.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { comTravaDoEmail } from "./trava-email.ts";

/** Banco falso com o contador atômico da 0112. */
function banco() {
  const contagem = new Map<string, number>();
  const estado = { foraDoAr: false };
  const db = {
    async rpc(nome: string, a: Record<string, never>) {
      if (estado.foraDoAr) return { data: null, error: { message: "fora do ar" } };
      if (nome === "auth_rate_limit_liberar") {
        for (const c of a.p_zerar as string[]) contagem.delete(c);
        return { data: null, error: null };
      }
      const [chave] = a.p_chaves as string[];
      contagem.set(chave, (contagem.get(chave) ?? 0) + 1);
      return { data: contagem.get(chave)! <= (a.p_limites as number[])[0], error: null };
    },
  };
  return { db, contagem, estado };
}

test("a segunda alteração do mesmo e-mail nem começa; a de outro e-mail segue", async () => {
  const { db, contagem } = banco();
  let soltar = () => {};
  const primeira = comTravaDoEmail(db, "ana@exemplo.com", async () => {
    await new Promise<void>((r) => (soltar = r));
    return "primeira";
  });
  await new Promise((r) => setTimeout(r));
  let comecou = false;
  const segunda = await comTravaDoEmail(db, " Ana@Exemplo.com ", async () => (comecou = true));
  assert.equal(segunda, null);
  assert.equal(comecou, false);
  assert.equal(await comTravaDoEmail(db, "bia@exemplo.com", async () => "bia"), "bia");
  soltar();
  assert.equal(await primeira, "primeira");
  assert.equal(contagem.size, 0, "ninguém ficou preso");
  assert.equal(await comTravaDoEmail(db, "ana@exemplo.com", async () => "de novo"), "de novo");
});

test("a trava solta também quando a alteração falha", async () => {
  const { db } = banco();
  const falha = async () => {
    throw new Error("banco fora do ar");
  };
  await assert.rejects(comTravaDoEmail(db, "ana@exemplo.com", falha), /banco fora do ar/);
  assert.equal(await comTravaDoEmail(db, "ana@exemplo.com", async () => 1), 1);
});

test("sem o contador não há trava: nada é alterado", async () => {
  const { db, estado } = banco();
  estado.foraDoAr = true;
  let comecou = false;
  assert.equal(await comTravaDoEmail(db, "ana@exemplo.com", async () => (comecou = true)), null);
  assert.equal(comecou, false);
});

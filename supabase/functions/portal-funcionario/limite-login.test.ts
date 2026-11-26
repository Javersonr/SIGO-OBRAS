// Roda com Node 23.6+ (type stripping):
//   node --test supabase/functions/portal-funcionario/limite-login.test.ts
//
// Limite de tentativas do login do portal (Lote 3, E4, achado D-05): IP 30, par (CPF + rede) 8 e conta (CPF) 50 com
// "devolver" no acerto, numa janela de 15 minutos. Quem erra a senha de outra pessoa tranca o próprio par (e a própria
// rede), não a pessoa. Dados sintéticos.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  JANELA_LOGIN_SEG,
  MAX_LOGIN_POR_CONTA,
  MAX_LOGIN_POR_IP,
  MAX_LOGIN_POR_PAR,
  limitesDoLogin,
} from "./limite-login.ts";
import { consumirTentativa, liberarTentativas } from "../_shared/limite-tentativas.ts";

const CPF = "11122233344";

test("limitesDoLogin: os valores do brief (15 min; IP 30, par 8, conta 50 que devolve no acerto)", () => {
  assert.equal(JANELA_LOGIN_SEG, 15 * 60);
  assert.equal(MAX_LOGIN_POR_IP, 30);
  assert.equal(MAX_LOGIN_POR_PAR, 8);
  assert.equal(MAX_LOGIN_POR_CONTA, 50);
  assert.deepEqual(limitesDoLogin("203.0.113.7", CPF), [
    { tipo: "ip", valor: "203.0.113.7", max: 30 },
    { tipo: "par", valor: CPF, max: 8 },
    { tipo: "conta", valor: CPF, max: 50, aoAcertar: "devolver" },
  ]);
});

/**
 * Banco falso do limitador com o MESMO contrato da RPC da 0112: soma 1 em TODAS as chaves recebidas, mesmo quando
 * nega, e nega se algum contador passou do seu teto.
 */
function limitadorFalso() {
  const contas = new Map<string, number>();
  return {
    contas,
    rpc: async (nome: string, a: Record<string, unknown>) => {
      if (nome === "auth_rate_limit_consumir") {
        const chaves = a.p_chaves as string[];
        const limites = a.p_limites as number[];
        let passa = true;
        chaves.forEach((c, i) => {
          const n = (contas.get(c) ?? 0) + 1;
          contas.set(c, n);
          if (n > limites[i]) passa = false;
        });
        return { data: passa, error: null };
      }
      if (nome === "auth_rate_limit_liberar") {
        for (const c of a.p_devolver as string[])
          contas.set(c, Math.max((contas.get(c) ?? 0) - 1, 0));
        for (const c of a.p_zerar as string[]) contas.set(c, 0);
        return { data: null, error: null };
      }
      throw new Error(nome);
    },
  };
}

const tentar = (admin: unknown, ip: string) =>
  consumirTentativa(admin, "funcionario-login", JANELA_LOGIN_SEG, limitesDoLogin(ip, CPF));

test("um terceiro que sabe o CPF tranca só o próprio par: a pessoa, de outra rede, continua entrando", async () => {
  const admin = limitadorFalso();
  for (let i = 0; i < MAX_LOGIN_POR_PAR; i++)
    assert.equal((await tentar(admin, "198.51.100.9")).permitido, true);
  // o terceiro parou no par dele
  assert.equal((await tentar(admin, "198.51.100.9")).permitido, false);
  // a dona do CPF, de casa, entra
  const dela = await tentar(admin, "203.0.113.7");
  assert.equal(dela.permitido, true);
  await liberarTentativas(admin, dela);
});

test("de UM endereço só, nem 200 tentativas trancam o CPF: a dona, de outra rede, entra", async () => {
  // depende do consumo em duas fases de `consumirTentativa` com "par" (o pedido barrado no par não soma na conta)
  const admin = limitadorFalso();
  for (let i = 0; i < 200; i++) await tentar(admin, "198.51.100.9");
  const dela = await tentar(admin, "203.0.113.7");
  assert.equal(dela.permitido, true);
});

test("acerto: o par zera, a conta só devolve a tentativa (quem erra de muitas redes não ganha o teto de volta)", async () => {
  const admin = limitadorFalso();
  for (let i = 0; i < 5; i++) await tentar(admin, "198.51.100.9");
  const dela = await tentar(admin, "203.0.113.7");
  await liberarTentativas(admin, dela);
  assert.equal(admin.contas.get(dela.chaves.par!), 0);
  assert.equal(admin.contas.get(dela.chaves.conta!), 5); // 6 consumidas, 1 devolvida
  assert.equal(admin.contas.get(dela.chaves.ip!), 0); // ip devolve (padrão)
});

test("resíduo assumido: com muitas redes diferentes, o teto da conta (50) ainda tranca o CPF na janela", async () => {
  const admin = limitadorFalso();
  for (let rede = 0; rede < MAX_LOGIN_POR_CONTA / MAX_LOGIN_POR_PAR + 1; rede++) {
    for (let i = 0; i < MAX_LOGIN_POR_PAR; i++) await tentar(admin, `198.51.100.${rede}`);
  }
  assert.equal((await tentar(admin, "203.0.113.7")).permitido, false);
});

test("o login do index.ts usa limitesDoLogin e responde o mesmo 429 LIMITE de antes", () => {
  const fonte = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  assert.match(
    fonte,
    /consumirTentativa\(\s*supabase,\s*"funcionario-login",\s*JANELA_LOGIN_SEG,\s*limitesDoLogin\(ipDaRequisicao\(req\), usuario\)\s*\)/
  );
  // a resposta do limite que o site lê não muda
  assert.match(fonte, /fail\(MSG_MUITAS_TENTATIVAS, 429, \{ codigo: "LIMITE" \}\)/);
});

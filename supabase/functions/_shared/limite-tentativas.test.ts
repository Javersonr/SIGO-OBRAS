// Roda com Node 23.6+ (type stripping):  node --test supabase/functions/_shared/limite-tentativas.test.ts
// ou com Deno:                           deno test supabase/functions/_shared/limite-tentativas.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  chaveLimite,
  consumirTentativa,
  ipBrutoDaRequisicao,
  ipDaRequisicao,
  liberarTentativas,
  normalizarIp,
} from "./limite-tentativas.ts";

const req = (headers: Record<string, string>) =>
  new Request("https://x.supabase.co/functions/v1/f", { method: "POST", headers });

test("IP: vale a entrada mais à direita do X-Forwarded-For (a da esquerda é forjável)", () => {
  assert.equal(ipDaRequisicao(req({ "x-forwarded-for": "9.9.9.9, 200.1.2.3" })), "200.1.2.3");
  assert.equal(ipDaRequisicao(req({ "x-forwarded-for": "200.1.2.3" })), "200.1.2.3");
  assert.equal(ipDaRequisicao(req({ "x-forwarded-for": " 1.1.1.1 ,  " })), "1.1.1.1");
});

test("IP: cai para x-real-ip e ignora cf-connecting-ip (header do cliente no *.supabase.co)", () => {
  assert.equal(ipDaRequisicao(req({ "x-real-ip": "200.1.2.3" })), "200.1.2.3");
  assert.equal(ipDaRequisicao(req({ "cf-connecting-ip": "9.9.9.9" })), null);
  assert.equal(ipDaRequisicao(req({})), null);
});

test("IP bruto: entrada mais à direita do X-Forwarded-For, sem normalizar nada", () => {
  assert.equal(
    ipBrutoDaRequisicao(req({ "x-forwarded-for": "198.51.100.7, 203.0.113.9" })),
    "203.0.113.9"
  );
  assert.equal(ipBrutoDaRequisicao(req({ "x-forwarded-for": " 203.0.113.9 ,  " })), "203.0.113.9");
  assert.equal(
    ipBrutoDaRequisicao(req({ "x-forwarded-for": "198.51.100.7, 2001:db8:abcd:12::1" })),
    "2001:db8:abcd:12::1"
  );
});

test("IP bruto: cai para x-real-ip, ignora cf-connecting-ip e sem cabeçalho é null", () => {
  assert.equal(ipBrutoDaRequisicao(req({ "x-real-ip": " 203.0.113.9 " })), "203.0.113.9");
  assert.equal(
    ipBrutoDaRequisicao(req({ "x-forwarded-for": "", "x-real-ip": "203.0.113.9" })),
    "203.0.113.9"
  );
  assert.equal(ipBrutoDaRequisicao(req({ "cf-connecting-ip": "198.51.100.7" })), null);
  assert.equal(ipBrutoDaRequisicao(req({})), null);
});

test("IP bruto: x-real-ip enorme é cortado em 64 caracteres (a evidência não vira lixo ilimitado)", () => {
  const longo = "9".repeat(500);
  const r = ipBrutoDaRequisicao(req({ "x-real-ip": longo }));
  assert.equal(r?.length, 64);
  assert.equal(r, longo.slice(0, 64));
  // o IPv6 mais longo em texto (45 caracteres, com IPv4 embutido) passa inteiro
  const ipv6 = "0000:0000:0000:0000:0000:ffff:255.255.255.255";
  assert.equal(ipBrutoDaRequisicao(req({ "x-real-ip": ipv6 })), ipv6);
  // a entrada do X-Forwarded-For vem do gateway, mas também não passa de 64
  assert.equal(
    ipBrutoDaRequisicao(req({ "x-forwarded-for": "198.51.100.7, " + longo }))?.length,
    64
  );
  // o corte não mexe no IP normal
  assert.equal(ipBrutoDaRequisicao(req({ "x-real-ip": "203.0.113.9" })), "203.0.113.9");
});

test("IP do limitador = IP bruto normalizado (IPv6 vira /64 só aqui)", () => {
  const r = req({ "x-forwarded-for": "198.51.100.7, 2001:db8:abcd:12:1111:2222:3333:4444" });
  assert.equal(ipBrutoDaRequisicao(r), "2001:db8:abcd:12:1111:2222:3333:4444");
  assert.equal(ipDaRequisicao(r), "2001:db8:abcd:12::/64");
});

test("normalizarIp: IPv4 com porta e IPv4 mapeado em IPv6", () => {
  assert.equal(normalizarIp("200.1.2.3:443"), "200.1.2.3");
  assert.equal(normalizarIp("::ffff:200.1.2.3"), "200.1.2.3");
});

test("normalizarIp: IPv6 vira o prefixo /64 (girar o sufixo não escapa do limite)", () => {
  const a = normalizarIp("2804:14c:5b80:8f00:1111:2222:3333:4444");
  const b = normalizarIp("2804:14c:5b80:8f00::abcd");
  assert.equal(a, "2804:14c:5b80:8f00::/64");
  assert.equal(b, a);
  assert.equal(normalizarIp("[2804:0014:5b80:0000::1]:8080"), "2804:14:5b80:0::/64");
  assert.equal(normalizarIp("::1"), "0:0:0:0::/64");
  assert.equal(normalizarIp("fe80::1%eth0"), "fe80:0:0:0::/64");
});

test("chaveLimite: SHA-256 hex, sem o valor em claro, insensível a caixa/espaços", async () => {
  const k = await chaveLimite("login", "conta", " Fulano@Empresa.com ");
  assert.match(k, /^[a-f0-9]{64}$/);
  assert.ok(!k.includes("fulano"));
  assert.equal(k, await chaveLimite("login", "conta", "fulano@empresa.com"));
  assert.notEqual(k, await chaveLimite("recuperar", "conta", "fulano@empresa.com"));
  assert.notEqual(k, await chaveLimite("login", "ip", "fulano@empresa.com"));
});

function fakeAdmin(resposta: { data?: unknown; error?: { message: string } | null }) {
  const chamadas: { fn: string; args: Record<string, unknown> }[] = [];
  return {
    chamadas,
    rpc: async (fn: string, args: Record<string, unknown>) => {
      chamadas.push({ fn, args });
      return { data: resposta.data ?? null, error: resposta.error ?? null };
    },
  };
}

test("consumirTentativa: manda as chaves na ordem (ip, conta) e respeita o veredito", async () => {
  const admin = fakeAdmin({ data: false });
  const r = await consumirTentativa(admin, "login", 900, [
    { tipo: "ip", valor: "200.1.2.3", max: 30 },
    { tipo: "conta", valor: "a@b.com", max: 8 },
  ]);
  assert.equal(r.permitido, false);
  assert.equal(admin.chamadas[0].fn, "auth_rate_limit_consumir");
  assert.deepEqual(admin.chamadas[0].args.p_limites, [30, 8]);
  assert.deepEqual(admin.chamadas[0].args.p_chaves, [r.chaves.ip, r.chaves.conta]);
  assert.equal(admin.chamadas[0].args.p_janela_seg, 900);
});

test("consumirTentativa: sem IP limita só a conta; sem nada não chama o banco", async () => {
  const admin = fakeAdmin({ data: true });
  const r = await consumirTentativa(admin, "login", 900, [
    { tipo: "ip", valor: null, max: 30 },
    { tipo: "conta", valor: "a@b.com", max: 8 },
  ]);
  assert.equal(r.permitido, true);
  assert.equal(r.chaves.ip, undefined);
  assert.deepEqual(admin.chamadas[0].args.p_limites, [8]);

  const vazio = fakeAdmin({ data: false });
  assert.equal((await consumirTentativa(vazio, "x", 60, [])).permitido, true);
  assert.equal(vazio.chamadas.length, 0);
});

test("consumirTentativa: limitador com erro não tranca o login", async () => {
  const admin = fakeAdmin({ error: { message: "function does not exist" } });
  const erroOriginal = console.error;
  console.error = () => {};
  try {
    const r = await consumirTentativa(admin, "login", 900, [
      { tipo: "conta", valor: "a@b.com", max: 8 },
    ]);
    assert.equal(r.permitido, true);
  } finally {
    console.error = erroOriginal;
  }
});

test("liberarTentativas: devolve a do IP e zera a da conta", async () => {
  const admin = fakeAdmin({});
  await liberarTentativas(admin, { permitido: true, chaves: { ip: "k-ip", conta: "k-conta" } });
  assert.deepEqual(admin.chamadas[0], {
    fn: "auth_rate_limit_liberar",
    args: { p_devolver: ["k-ip"], p_zerar: ["k-conta"] },
  });
  const nada = fakeAdmin({});
  await liberarTentativas(nada, { permitido: true, chaves: {} });
  assert.equal(nada.chamadas.length, 0);
});

// ------------------------------------------------------------ par conta + rede (C-05)
test("par: chave = conta + o MESMO IP do limite 'ip'; outra rede = outro balde", async () => {
  const consumir = async (ip: string | null) => {
    const admin = fakeAdmin({ data: true });
    const r = await consumirTentativa(admin, "login", 900, [
      { tipo: "ip", valor: ip, max: 30 },
      { tipo: "par", valor: "Fulano@Exemplo.test", max: 8 },
      { tipo: "conta", valor: "fulano@exemplo.test", max: 50 },
    ]);
    return { r, admin };
  };
  const a = await consumir("200.1.2.3");
  assert.equal(a.r.chaves.par, await chaveLimite("login", "par", `fulano@exemplo.test|200.1.2.3`));
  assert.notEqual(a.r.chaves.par, a.r.chaves.conta);
  assert.notEqual(a.r.chaves.par, a.r.chaves.ip);
  assert.deepEqual(a.admin.chamadas[0].args.p_limites, [30, 8, 50]);
  assert.deepEqual(a.admin.chamadas[0].args.p_chaves, [
    a.r.chaves.ip,
    a.r.chaves.par,
    a.r.chaves.conta,
  ]);

  const b = await consumir("198.51.100.7");
  assert.notEqual(b.r.chaves.par, a.r.chaves.par);
  assert.equal(b.r.chaves.conta, a.r.chaves.conta); // o teto geral da conta é um só
});

test("par: IP do mesmo /64 cai no mesmo balde (usa o IP já normalizado do limite 'ip')", async () => {
  const chavePar = async (bruto: string) => {
    const admin = fakeAdmin({ data: true });
    const r = await consumirTentativa(admin, "login", 900, [
      { tipo: "ip", valor: ipDaRequisicao(req({ "x-forwarded-for": bruto })), max: 30 },
      { tipo: "par", valor: "a@exemplo.test", max: 8 },
    ]);
    return r.chaves.par;
  };
  assert.equal(
    await chavePar("2001:db8:abcd:12:1111:2222:3333:4444"),
    await chavePar("2001:db8:abcd:12::9")
  );
});

test("par: IP desconhecido usa o marcador fixo 'sem-ip' (um balde só: lado seguro)", async () => {
  const admin = fakeAdmin({ data: true });
  const r = await consumirTentativa(admin, "login", 900, [
    { tipo: "ip", valor: null, max: 30 },
    { tipo: "par", valor: "a@exemplo.test", max: 8 },
  ]);
  assert.equal(r.chaves.ip, undefined);
  assert.equal(r.chaves.par, await chaveLimite("login", "par", "a@exemplo.test|sem-ip"));
  assert.deepEqual(admin.chamadas[0].args.p_limites, [8]);

  // sem limite de IP na lista: também 'sem-ip'
  const so = fakeAdmin({ data: true });
  const r2 = await consumirTentativa(so, "login", 900, [
    { tipo: "par", valor: "a@exemplo.test", max: 8 },
  ]);
  assert.equal(r2.chaves.par, r.chaves.par);
});

test("par: sem conta não limita por par", async () => {
  const admin = fakeAdmin({ data: true });
  const r = await consumirTentativa(admin, "login", 900, [
    { tipo: "ip", valor: "200.1.2.3", max: 30 },
    { tipo: "par", valor: "", max: 8 },
  ]);
  assert.equal(r.chaves.par, undefined);
  assert.deepEqual(admin.chamadas[0].args.p_limites, [30]);
});

test("aoAcertar: padrão por tipo — ip devolve, conta e par zeram", async () => {
  const admin = fakeAdmin({});
  await liberarTentativas(admin, {
    permitido: true,
    chaves: { ip: "k-ip", par: "k-par", conta: "k-conta" },
  });
  assert.deepEqual(admin.chamadas[0].args, {
    p_devolver: ["k-ip"],
    p_zerar: ["k-par", "k-conta"],
  });
});

test("aoAcertar: o limite escolhe devolver, zerar ou manter, e o consumo carrega a escolha", async () => {
  const consumidor = fakeAdmin({ data: true });
  const c = await consumirTentativa(consumidor, "login", 900, [
    { tipo: "ip", valor: "200.1.2.3", max: 30, aoAcertar: "manter" },
    { tipo: "par", valor: "a@exemplo.test", max: 8 },
    { tipo: "conta", valor: "a@exemplo.test", max: 50, aoAcertar: "devolver" },
  ]);
  const admin = fakeAdmin({});
  await liberarTentativas(admin, c);
  assert.deepEqual(admin.chamadas[0].args, {
    p_devolver: [c.chaves.conta],
    p_zerar: [c.chaves.par],
  });

  // tudo "manter" = nada a liberar, nem chama o banco
  const nada = fakeAdmin({});
  await liberarTentativas(nada, {
    permitido: true,
    chaves: { conta: "k" },
    aoAcertar: { conta: "manter" },
  });
  assert.equal(nada.chamadas.length, 0);
});

test("consumirTentativa: com falharFechado, limitador com erro NEGA (conector do Claude)", async () => {
  const admin = fakeAdmin({ error: { message: "fora do ar" } });
  const erroOriginal = console.error;
  console.error = () => {};
  try {
    const r = await consumirTentativa(
      admin,
      "mcp:empresa_atual",
      3600,
      [{ tipo: "conta", valor: "u1", max: 60 }],
      {
        falharFechado: true,
      }
    );
    assert.equal(r.permitido, false);
  } finally {
    console.error = erroOriginal;
  }
});

test("consumirTentativa: falharFechado + erro → indisponivel (não é 'muitas tentativas')", async () => {
  const admin = fakeAdmin({ error: { message: "fora do ar" } });
  const erroOriginal = console.error;
  console.error = () => {};
  try {
    const r = await consumirTentativa(
      admin,
      "mcp-oauth:token",
      3600,
      [{ tipo: "ip", valor: "200.1.2.3", max: 3000 }],
      { falharFechado: true }
    );
    assert.equal(r.permitido, false);
    assert.equal(r.indisponivel, true);
    assert.match(r.chaves.ip ?? "", /^[a-f0-9]{64}$/);
  } finally {
    console.error = erroOriginal;
  }
});

test("consumirTentativa: limite estourado de verdade NÃO é indisponivel", async () => {
  const admin = fakeAdmin({ data: false });
  const r = await consumirTentativa(
    admin,
    "mcp-oauth:token",
    3600,
    [{ tipo: "ip", valor: "200.1.2.3", max: 3000 }],
    { falharFechado: true }
  );
  assert.equal(r.permitido, false);
  assert.ok(!r.indisponivel);
});

test("consumirTentativa: sem falharFechado, erro segue liberando e sem indisponivel (login)", async () => {
  const admin = fakeAdmin({ error: { message: "fora do ar" } });
  const erroOriginal = console.error;
  console.error = () => {};
  try {
    const r = await consumirTentativa(admin, "login", 900, [
      { tipo: "conta", valor: "a@b.com", max: 8 },
    ]);
    assert.equal(r.permitido, true);
    assert.ok(!r.indisponivel);
  } finally {
    console.error = erroOriginal;
  }
});

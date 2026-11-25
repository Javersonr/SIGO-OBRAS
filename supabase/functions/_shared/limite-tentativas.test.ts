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
  // duas fases: ip + par primeiro, a conta depois
  assert.deepEqual(a.admin.chamadas[0].args.p_limites, [30, 8]);
  assert.deepEqual(a.admin.chamadas[0].args.p_chaves, [a.r.chaves.ip, a.r.chaves.par]);
  assert.deepEqual(a.admin.chamadas[1].args.p_limites, [50]);
  assert.deepEqual(a.admin.chamadas[1].args.p_chaves, [a.r.chaves.conta]);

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

// ------------------------------------------------------------ duas fases com "par" (revisão E1)
/**
 * RPC simulada que se comporta como a real (0112): soma 1 em TODAS as chaves recebidas, mesmo
 * quando nega, e nega se alguma passou do seu teto. Janela única (o teste inteiro cabe nela).
 */
function rpcComoAReal() {
  const contagem = new Map<string, number>();
  const chamadas: string[][] = [];
  return {
    contagem,
    chamadas,
    rpc: async (fn: string, args: Record<string, unknown>) => {
      if (fn !== "auth_rate_limit_consumir") return { data: null, error: null };
      const chaves = args.p_chaves as string[];
      const limites = args.p_limites as number[];
      chamadas.push(chaves);
      let ok = true;
      chaves.forEach((k, i) => {
        const n = (contagem.get(k) ?? 0) + 1;
        contagem.set(k, n);
        if (n > limites[i]) ok = false;
      });
      return { data: ok, error: null };
    },
  };
}

const tentarLogin = (admin: unknown, ip: string, email = "vitima@exemplo.test") =>
  consumirTentativa(admin, "login", 900, [
    { tipo: "ip", valor: ip, max: 30 },
    { tipo: "par", valor: email, max: 8 },
    { tipo: "conta", valor: email, max: 50, aoAcertar: "devolver" },
  ]);

test("duas fases: 60 erros de UM IP não trancam o mesmo e-mail vindo de outro IP", async () => {
  const admin = rpcComoAReal();
  let negadas = 0;
  for (let i = 0; i < 60; i++) if (!(await tentarLogin(admin, "203.0.113.9")).permitido) negadas++;
  assert.equal(negadas, 52); // as 8 primeiras passam pelo par; o resto é barrado
  const daVitima = await tentarLogin(admin, "198.51.100.7");
  assert.equal(daVitima.permitido, true);
  // a conta só contou o que passou pelo freio fino: 8 do atacante + 1 da vítima
  assert.equal(admin.contagem.get(daVitima.chaves.conta!), 9);
});

test("duas fases: cada IP soma no máximo o max do par na conta; só vários endereços trancam", async () => {
  const admin = rpcComoAReal();
  const chaveConta = await chaveLimite("login", "conta", "vitima@exemplo.test");
  // 6 endereços × 20 erros: cada um contribui com 8 → 48, ainda abaixo do teto 50
  for (let e = 1; e <= 6; e++) {
    for (let i = 0; i < 20; i++) await tentarLogin(admin, `203.0.113.${e}`);
    assert.equal(admin.contagem.get(chaveConta), 8 * e);
  }
  assert.equal((await tentarLogin(admin, "198.51.100.7")).permitido, true); // 49
  // o 7º endereço passa do teto da conta (7 × 8 = 56 > 50)
  for (let i = 0; i < 8; i++) await tentarLogin(admin, "203.0.113.7");
  assert.equal((await tentarLogin(admin, "198.51.100.8")).permitido, false);
});

test("duas fases: recuperação (par 3, conta 8) — um IP não tranca; três endereços sim", async () => {
  const admin = rpcComoAReal();
  const pedir = (ip: string) =>
    consumirTentativa(admin, "recuperar-senha", 3600, [
      { tipo: "ip", valor: ip, max: 10 },
      { tipo: "par", valor: "vitima@exemplo.test", max: 3 },
      { tipo: "conta", valor: "vitima@exemplo.test", max: 8 },
    ]);
  for (let i = 0; i < 10; i++) await pedir("203.0.113.1");
  assert.equal((await pedir("198.51.100.7")).permitido, true); // conta em 4
  // segundo IP da vítima: já gastou 1; mais 2 do par → conta em 6; um terceiro endereço passa de 8
  for (let i = 0; i < 2; i++) await pedir("198.51.100.7");
  for (let i = 0; i < 3; i++) await pedir("203.0.113.2");
  assert.equal((await pedir("192.0.2.50")).permitido, false);
});

test("duas fases: barrado na fase 1 não chama a fase 2; chaves trazem as duas fases", async () => {
  const admin = rpcComoAReal();
  for (let i = 0; i < 8; i++) await tentarLogin(admin, "203.0.113.9");
  const antes = admin.chamadas.length;
  const r = await tentarLogin(admin, "203.0.113.9");
  assert.equal(r.permitido, false);
  assert.equal(admin.chamadas.length, antes + 1);
  assert.deepEqual(admin.chamadas.at(-1), [r.chaves.ip, r.chaves.par]);
  assert.ok(r.chaves.conta);
  // permitido: duas chamadas, a segunda só com a conta
  const ok = await tentarLogin(admin, "198.51.100.7");
  assert.deepEqual(admin.chamadas.slice(-2), [[ok.chaves.ip, ok.chaves.par], [ok.chaves.conta]]);
});

test("sem 'par' na lista: uma chamada só, como antes", async () => {
  const admin = rpcComoAReal();
  const r = await consumirTentativa(admin, "login", 900, [
    { tipo: "ip", valor: "203.0.113.9", max: 30 },
    { tipo: "conta", valor: "a@exemplo.test", max: 8 },
  ]);
  assert.equal(r.permitido, true);
  assert.deepEqual(admin.chamadas, [[r.chaves.ip, r.chaves.conta]]);
});

test("duas fases: falharFechado vale nas duas fases; sem ele, erro libera", async () => {
  const erroNa = (fase: number) => {
    let n = 0;
    return {
      rpc: async () => {
        n++;
        return n === fase
          ? { data: null, error: { message: "fora do ar" } }
          : { data: true, error: null };
      },
    };
  };
  const original = console.error;
  console.error = () => {};
  try {
    for (const fase of [1, 2]) {
      const fechado = await consumirTentativa(
        erroNa(fase),
        "x",
        900,
        [
          { tipo: "par", valor: "a@exemplo.test", max: 8 },
          { tipo: "conta", valor: "a@exemplo.test", max: 50 },
        ],
        { falharFechado: true }
      );
      assert.equal(fechado.permitido, false, `fase ${fase}`);
      assert.equal(fechado.indisponivel, true, `fase ${fase}`);
      const aberto = await consumirTentativa(erroNa(fase), "x", 900, [
        { tipo: "par", valor: "a@exemplo.test", max: 8 },
        { tipo: "conta", valor: "a@exemplo.test", max: 50 },
      ]);
      assert.equal(aberto.permitido, true, `fase ${fase}`);
      assert.ok(!aberto.indisponivel);
    }
  } finally {
    console.error = original;
  }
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

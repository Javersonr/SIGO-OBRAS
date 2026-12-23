// Receita SIMULADA neste computador, com o mesmo comportamento medido na real: TLS 1.2 que só pede o
// certificado do cliente depois de receber o pedido. Certificados criados na hora, sem valor.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { constants, X509Certificate } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import https from "node:https";
import type { AddressInfo } from "node:net";
import type { TLSSocket } from "node:tls";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { criarServidor } from "../../../../tools/dfe-repasse/servidor.mjs";
import { montarEnvelope } from "./dfe.ts";
import { consultarPeloRepasse, repasseConfigurado } from "./repasse.ts";

const TOKEN = "t".repeat(40);
const pasta = mkdtempSync(join(tmpdir(), "dfe-"));
const gerar = (nome: string) => {
  const cfg = join(pasta, "o.cnf");
  execFileSync(
    "openssl",
    // prettier-ignore
    ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-config", cfg,
     "-keyout", join(pasta, `${nome}.key`), "-out", join(pasta, `${nome}.crt`)],
    { stdio: "ignore" }
  );
  return {
    cert: readFileSync(join(pasta, `${nome}.crt`), "utf8"),
    key: readFileSync(join(pasta, `${nome}.key`), "utf8"),
  };
};

let cliente: { cert: string; key: string };
let receita: https.Server;
let repasse: ReturnType<typeof criarServidor>;
let url = "";
let modo = "normal";
const recebido: { corpo: string; digital: string; acao: string }[] = [];
const log: string[] = [];

const ouvir = (s: { listen: (p: number, h: string, f: () => void) => unknown }) =>
  new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok));

before(async () => {
  writeFileSync(
    join(pasta, "o.cnf"),
    "[req]\ndistinguished_name=d\nx509_extensions=v\nprompt=no\n[d]\nCN=localhost\n[v]\nsubjectAltName=DNS:localhost\n"
  );
  const servidor = gerar("servidor");
  cliente = gerar("cliente");
  receita = https.createServer(
    {
      ...servidor,
      maxVersion: "TLSv1.2",
      rejectUnauthorized: false,
      // sem isto a renegociação retoma a sessão e nem chega a pedir o certificado
      secureOptions: constants.SSL_OP_NO_SESSION_RESUMPTION_ON_RENEGOTIATION,
    },
    (req, res) => {
      if (modo === "muda") return; // nunca responde
      let corpo = "";
      req.on("data", (p) => (corpo += p));
      req.on("end", () => {
        const s = req.socket as TLSSocket;
        s.renegotiate({ requestCert: true, rejectUnauthorized: false }, (erro) => {
          const cert = erro ? null : s.getPeerCertificate();
          if (!cert?.fingerprint256) return res.writeHead(403).end();
          recebido.push({
            corpo,
            digital: cert.fingerprint256,
            acao: String(req.headers["content-type"]),
          });
          res.writeHead(200).end("<ok>ção</ok>");
        });
      });
    }
  );
  await ouvir(receita);
  repasse = criarServidor({
    token: TOKEN,
    tempoMs: 1500,
    registrar: (t: string) => log.push(t),
    destino: {
      host: "127.0.0.1",
      servername: "localhost",
      port: (receita.address() as AddressInfo).port,
      path: "/x",
      ca: servidor.cert,
    } as never,
  });
  await ouvir(repasse);
  url = `http://127.0.0.1:${(repasse.address() as AddressInfo).port}/dfe/consultar`;
});

after(() => {
  receita?.closeAllConnections();
  receita?.close();
  repasse?.close();
  rmSync(pasta, { recursive: true, force: true });
});

const envelope = montarEnvelope({ cnpj: "11222333000181", cUF: "31", ultNSU: "0" });
const pedido = () => ({ envelope, certificado: cliente.cert, chave: cliente.key });
const postar = (corpo: string, token = TOKEN) =>
  fetch(url, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: corpo });

test("entrega o certificado quando a Receita pede no meio da conexão", async () => {
  assert.equal(await consultarPeloRepasse({ url, token: TOKEN }, pedido()), "<ok>ção</ok>");
  assert.equal(recebido[0].digital, new X509Certificate(cliente.cert).fingerprint256);
  assert.equal(recebido[0].corpo, envelope);
  assert.match(recebido[0].acao, /nfeDistDFeInteresse/);
});

test("certificado de uma consulta não sobra para a seguinte", async () => {
  const antes = recebido.length;
  const outro = gerar("outro");
  await Promise.all([
    consultarPeloRepasse({ url, token: TOKEN }, pedido()),
    consultarPeloRepasse(
      { url, token: TOKEN },
      { envelope, certificado: outro.cert, chave: outro.key }
    ),
  ]);
  assert.deepEqual(
    recebido
      .slice(antes)
      .map((r) => r.digital)
      .sort(),
    [cliente.cert, outro.cert].map((c) => new X509Certificate(c).fingerprint256).sort()
  );
});

test("recusa quem não tem a senha e pedido malformado, sem falar com a Receita", async () => {
  const antes = recebido.length;
  await assert.rejects(
    consultarPeloRepasse({ url, token: "x".repeat(40) }, pedido()),
    /recusou a senha/
  );
  assert.equal((await postar("{}")).status, 400);
  assert.equal((await postar("não é json")).status, 400);
  assert.equal(
    (await postar(JSON.stringify({ ...pedido(), envelope: "<outraCoisa/>" }))).status,
    400
  );
  assert.equal((await fetch(url.replace("/consultar", "/outro"))).status, 404);
  assert.equal(recebido.length, antes);
});

test("demora da Receita vira aviso, e o serviço continua de pé", async () => {
  modo = "muda";
  await assert.rejects(consultarPeloRepasse({ url, token: TOKEN }, pedido()), /demorou demais/);
  modo = "normal";
  assert.equal(await consultarPeloRepasse({ url, token: TOKEN }, pedido()), "<ok>ção</ok>");
});

test("certificado recusado e repasse fora do ar têm motivo próprio", async () => {
  const falso = (status: number) =>
    (async () =>
      new Response("", { headers: { "X-Receita-Status": String(status) } })) as typeof fetch;
  const r = { url, token: TOKEN };
  await assert.rejects(consultarPeloRepasse(r, pedido(), falso(403)), /não aceitou o certificado/);
  await assert.rejects(consultarPeloRepasse(r, pedido(), falso(500)), /respondeu 500/);
  await assert.rejects(
    consultarPeloRepasse({ url: "http://127.0.0.1:1/", token: TOKEN }, pedido()),
    /fora do ar/
  );
});

test("o log não guarda chave, certificado nem CNPJ", () => {
  assert.ok(log.length >= 2);
  for (const linha of log) assert.match(linha, /^(receita|falha) [A-Z0-9_]+ em \d+ ms$/);
});

test("só vale repasse https com senha longa", () => {
  const cfg = (u?: string, t?: string) =>
    repasseConfigurado((n) => (n === "DFE_REPASSE_URL" ? u : t));
  assert.deepEqual(cfg("https://a/dfe", TOKEN), { url: "https://a/dfe", token: TOKEN });
  assert.equal(cfg("http://a/dfe", TOKEN), null);
  assert.equal(cfg("https://a/dfe", "curta"), null);
  assert.equal(cfg(), null);
  assert.throws(() => criarServidor({ token: "curta" }), /DFE_REPASSE_TOKEN/);
});

/**
 * Repasse da consulta de notas (NFeDistribuicaoDFe) para a Receita.
 *
 * Por que existe: a Receita pede o certificado do cliente por RENEGOCIAÇÃO do TLS 1.2, depois de
 * receber o pedido. O TLS das edge functions (Deno/rustls) não renegocia; o do Node (OpenSSL), sim.
 *
 * O que ele faz: recebe da função dfe-consultar o envelope, o certificado e a chave, consulta UM
 * endereço fixo da Receita e devolve a resposta. Não grava nada, não escreve em log certificado,
 * chave, senha, CNPJ nem nota, e só atende em 127.0.0.1 (o nginx fica na frente, com HTTPS).
 *
 * Variáveis: DFE_REPASSE_TOKEN (obrigatória, 32+ caracteres) e DFE_REPASSE_PORTA (padrão 8791).
 */
import http from "node:http";
import https from "node:https";
import { createHash, timingSafeEqual } from "node:crypto";
import { fileURLToPath } from "node:url";

const RECEITA = {
  host: "www1.nfe.fazenda.gov.br",
  port: 443,
  path: "/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx",
};
const ACAO = "http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe/nfeDistDFeInteresse";
const MAX_PEDIDO = 64 * 1024;
const MAX_RESPOSTA = 20 * 1024 * 1024;
const MAX_SIMULTANEAS = 4;

const resumo = (t) => createHash("sha256").update(String(t)).digest();
const PEM_CERT = /^-----BEGIN CERTIFICATE-----[\s\S]+-----END CERTIFICATE-----\s*$/;
const PEM_CHAVE = /^-----BEGIN (RSA )?PRIVATE KEY-----[\s\S]+-----END (RSA )?PRIVATE KEY-----\s*$/;

function lerCorpo(stream, limite) {
  return new Promise((ok, falhou) => {
    const partes = [];
    let total = 0;
    stream.on("data", (p) => {
      total += p.length;
      if (total > limite) {
        falhou(Object.assign(new Error("grande demais"), { code: "GRANDE_DEMAIS" }));
        stream.destroy();
        return;
      }
      partes.push(p);
    });
    stream.on("end", () => ok(Buffer.concat(partes)));
    stream.on("error", falhou);
    stream.on("aborted", () =>
      falhou(Object.assign(new Error("interrompida"), { code: "INTERROMPIDA" }))
    );
  });
}

function consultarReceita({ envelope, certificado, chave }, destino, tempoMs) {
  return new Promise((ok, falhou) => {
    const corpo = Buffer.from(envelope, "utf8");
    const req = https.request(
      {
        ...destino,
        method: "POST",
        cert: certificado,
        key: chave,
        maxVersion: "TLSv1.2", // a renegociação não existe no TLS 1.3
        agent: false, // uma conexão por consulta: nunca reaproveita o certificado de outra empresa
        headers: {
          "Content-Type": `application/soap+xml; charset=utf-8; action="${ACAO}"`,
          "Content-Length": corpo.length,
          Connection: "close",
        },
      },
      (res) =>
        lerCorpo(res, MAX_RESPOSTA)
          .then((b) => ok({ status: res.statusCode, corpo: b }))
          .catch(falhou)
          .finally(() => clearTimeout(relogio))
    );
    const relogio = setTimeout(
      () => req.destroy(Object.assign(new Error("tempo esgotado"), { code: "TEMPO_ESGOTADO" })),
      tempoMs
    );
    req.on("error", (e) => {
      clearTimeout(relogio);
      falhou(e);
    });
    req.end(corpo);
  });
}

/** `destino` e `tempoMs` só mudam nos testes; em produção valem os fixos daqui de cima. */
export function criarServidor({
  token,
  destino = RECEITA,
  tempoMs = 45_000,
  registrar = console.log,
}) {
  if (String(token ?? "").length < 32) {
    throw new Error("DFE_REPASSE_TOKEN ausente ou curto (mínimo de 32 caracteres)");
  }
  const esperado = resumo(`Bearer ${token}`);
  let emAndamento = 0;

  return http.createServer({ requestTimeout: 15_000, headersTimeout: 10_000 }, async (req, res) => {
    const responder = (status, erro) => {
      res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ erro }));
    };
    if (req.url !== "/dfe/consultar") return responder(404, "NAO_ENCONTRADO");
    if (!timingSafeEqual(resumo(req.headers.authorization ?? ""), esperado)) {
      return responder(401, "NAO_AUTORIZADO");
    }
    if (req.method !== "POST") return responder(405, "METODO");
    if (emAndamento >= MAX_SIMULTANEAS) return responder(429, "OCUPADO");

    emAndamento++;
    const inicio = Date.now();
    try {
      let pedido;
      try {
        pedido = JSON.parse((await lerCorpo(req, MAX_PEDIDO)).toString("utf8"));
      } catch {
        return responder(400, "PEDIDO_INVALIDO");
      }
      const { envelope, certificado, chave } = pedido ?? {};
      if (
        typeof envelope !== "string" ||
        !envelope.includes("<nfeDistDFeInteresse ") ||
        !PEM_CERT.test(certificado) ||
        !PEM_CHAVE.test(chave)
      ) {
        return responder(400, "PEDIDO_INVALIDO");
      }
      const r = await consultarReceita({ envelope, certificado, chave }, destino, tempoMs);
      registrar(`receita ${r.status} em ${Date.now() - inicio} ms`);
      res.writeHead(200, {
        "Content-Type": "application/xml; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Receita-Status": String(r.status),
      });
      res.end(r.corpo);
    } catch (e) {
      // só o código: a mensagem do OpenSSL poderia citar o conteúdo recebido
      const codigo = String(e?.code ?? "FALHA").slice(0, 60);
      registrar(`falha ${codigo} em ${Date.now() - inicio} ms`);
      responder(502, codigo);
    } finally {
      emAndamento--;
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const porta = Number(process.env.DFE_REPASSE_PORTA || 8791);
  criarServidor({ token: process.env.DFE_REPASSE_TOKEN }).listen(porta, "127.0.0.1", () =>
    console.log(`repasse da Receita em 127.0.0.1:${porta}`)
  );
}

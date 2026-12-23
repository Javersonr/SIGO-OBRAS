// Só dados inventados (CNPJs e chaves de exemplo). Nenhuma chamada à Receita.
import { test } from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import {
  codigoDaUf,
  descompactar,
  esperarAte,
  lerDocumento,
  lerResposta,
  limiteDeLotes,
  montarEnvelope,
  nsu15,
  podeConsultarAgora,
  proximoPasso,
} from "./dfe.ts";

const CHAVE = "31260311222333000181550010000012341000012345";
const zip = (xml: string) => gzipSync(Buffer.from(xml, "utf8")).toString("base64");

const RES_NFE =
  '<resNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01">' +
  `<chNFe>${CHAVE}</chNFe><CNPJ>11222333000181</CNPJ><xNome>LOJA &amp; CIA LTDA</xNome><IE>123456</IE>` +
  "<dhEmi>2026-03-10T23:30:00-03:00</dhEmi><tpNF>1</tpNF><vNF>1234.56</vNF>" +
  "<cSitNFe>1</cSitNFe></resNFe>";

const resposta = (cStat: string, ult: string, max: string, docs = "") =>
  '<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body>' +
  '<nfeDistDFeInteresseResponse xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe">' +
  '<nfeDistDFeInteresseResult><retDistDFeInt xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01">' +
  `<tpAmb>1</tpAmb><cStat>${cStat}</cStat><xMotivo>Motivo de teste</xMotivo>` +
  `<ultNSU>${ult}</ultNSU><maxNSU>${max}</maxNSU>${docs}` +
  "</retDistDFeInt></nfeDistDFeInteresseResult></nfeDistDFeInteresseResponse></soap:Body></soap:Envelope>";

test("UF por sigla ou por nome", () => {
  assert.equal(codigoDaUf("MG"), "31");
  assert.equal(codigoDaUf("go"), "52");
  assert.equal(codigoDaUf("São Paulo"), "35");
  assert.equal(codigoDaUf(""), null);
  assert.equal(codigoDaUf("Atlântida"), null);
});

test("envelope leva CNPJ só com dígitos e NSU com 15 casas", () => {
  const xml = montarEnvelope({ cnpj: "11.222.333/0001-81", cUF: "31", ultNSU: "42" });
  assert.match(xml, /<CNPJ>11222333000181<\/CNPJ>/);
  assert.match(xml, /<ultNSU>000000000000042<\/ultNSU>/);
  assert.match(xml, /<cUFAutor>31<\/cUFAutor>/);
  assert.match(xml, /<tpAmb>1<\/tpAmb>/);
  assert.throws(() => montarEnvelope({ cnpj: "123", cUF: "31", ultNSU: "0" }), /CNPJ/);
  assert.throws(() => montarEnvelope({ cnpj: "11222333000181", cUF: "MG", ultNSU: "0" }), /UF/);
  assert.equal(nsu15("7"), "000000000000007");
});

test("lê a resposta com documentos e descompacta", async () => {
  const xml = resposta(
    "138",
    "000000000000050",
    "000000000000120",
    `<loteDistDFeInt><docZip NSU="000000000000049" schema="resNFe_v1.01.xsd">${zip(RES_NFE)}</docZip>` +
      `<docZip NSU="000000000000050" schema="resEvento_v1.01.xsd">${zip("<resEvento><chNFe>" + CHAVE + "</chNFe><tpEvento>110111</tpEvento></resEvento>")}</docZip></loteDistDFeInt>`
  );
  const r = lerResposta(xml);
  assert.equal(r.cStat, "138");
  assert.equal(r.ultNSU, "000000000000050");
  assert.equal(r.documentos.length, 2);
  assert.equal(proximoPasso(r), "continuar");

  const nota = lerDocumento(r.documentos[0].schema, await descompactar(r.documentos[0].conteudo));
  assert.deepEqual(nota, {
    tipo: "nota",
    chave: CHAVE,
    emit_cnpj: "11222333000181",
    emit_nome: "LOJA & CIA LTDA",
    emit_ie: "123456",
    valor_total: 1234.56,
    data_emissao: "2026-03-10", // a data do documento, sem virar o dia pelo fuso
    cancelada: false,
    completa: false,
    serie: "1",
    numero: "1234",
  });

  const evento = lerDocumento(r.documentos[1].schema, await descompactar(r.documentos[1].conteudo));
  assert.deepEqual(evento, {
    tipo: "evento",
    chave: CHAVE,
    tpEvento: "110111",
    cancelamento: true,
  });
});

test("nota cancelada no resumo e XML completo (procNFe)", () => {
  const cancelada = lerDocumento("resNFe_v1.01.xsd", RES_NFE.replace("<cSitNFe>1", "<cSitNFe>3"));
  assert.equal(cancelada?.tipo === "nota" && cancelada.cancelada, true);

  const proc =
    `<nfeProc><NFe><infNFe versao="4.00" Id="NFe${CHAVE}"><ide><dhEmi>2026-03-11T08:00:00-03:00</dhEmi></ide>` +
    "<emit><CNPJ>11222333000181</CNPJ><xNome>LOJA LTDA</xNome><IE>123</IE></emit>" +
    "<dest><CNPJ>99888777000166</CNPJ><xNome>EMPRESA TESTE</xNome></dest>" +
    "<total><ICMSTot><vProd>90.00</vProd><vNF>100.00</vNF></ICMSTot></total></infNFe></NFe></nfeProc>";
  const nota = lerDocumento("procNFe_v4.00.xsd", proc);
  assert.equal(nota?.tipo, "nota");
  if (nota?.tipo === "nota") {
    assert.equal(nota.emit_cnpj, "11222333000181"); // o emitente, não o destinatário
    assert.equal(nota.valor_total, 100);
    assert.equal(nota.completa, true);
    assert.equal(nota.data_emissao, "2026-03-11");
  }
  assert.equal(lerDocumento("outroSchema_v1.00.xsd", "<x/>"), null);
});

test("quando esperar: sem documento novo, fim da fila e consumo indevido", () => {
  assert.equal(
    proximoPasso(lerResposta(resposta("137", "000000000000050", "000000000000050"))),
    "esperar"
  );
  assert.equal(
    proximoPasso(lerResposta(resposta("138", "000000000000120", "000000000000120"))),
    "esperar"
  );
  assert.equal(
    proximoPasso(lerResposta(resposta("656", "000000000000050", "000000000000050"))),
    "esperar"
  );
  assert.equal(proximoPasso(lerResposta(resposta("215", "0", "0"))), "erro");
  assert.throws(() => lerResposta("<html>erro</html>"), /situação/);
});

test("trava de uma hora entre consultas", () => {
  const agora = new Date("2026-12-21T12:00:00Z");
  assert.equal(podeConsultarAgora(null, agora), true);
  assert.equal(podeConsultarAgora("2026-12-21T12:30:00Z", agora), false);
  assert.equal(podeConsultarAgora("2026-12-21T11:59:00Z", agora), true);
  assert.equal(esperarAte(agora), "2026-12-21T13:00:00.000Z");
});

test("limite de lotes: pedido da tela sem passar do máximo", () => {
  assert.deepEqual([undefined, "x", 0, -1, 2, 99].map(limiteDeLotes), [20, 20, 20, 20, 2, 20]);
});

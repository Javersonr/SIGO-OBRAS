import { test } from "node:test";
import assert from "node:assert/strict";
import { ajustarRetangulo, assinarPdf, retanguloPadrao, type Assinante } from "./assinar.ts";
import { abrirPfx } from "./certificado.ts";
import {
  ErroPdf,
  prepararAssinatura,
  secaoDeReferencias,
  ultimoStartxref,
} from "./pdf-incremental.ts";
import { forge, NOME_TESTE, pfxDeTeste, pfxECpf } from "./testes/certificados-teste.ts";
import {
  campoAssinado,
  conferirUltimaSecao,
  messageDigestDoCms,
  pdfDeTeste,
  pdfLib,
  sha256Hex,
} from "./testes/pdf-teste.ts";

const libs = { forge, pdfLib };
const AGORA = new Date("2026-12-15T17:30:12Z"); // 14:30:12 em Brasília
const latin1 = new TextDecoder("latin1");

function assinante(extra: Partial<Assinante> = {}): Assinante {
  const { bytes, senha } = pfxECpf();
  return {
    nomeCampo: "SIGO_cert-a",
    pagina: 2,
    rect: [200, 300, 390, 340],
    certificado: abrirPfx(bytes, senha, forge),
    ...extra,
  };
}

function segundoAssinante(): Assinante {
  const { bytes, senha } = pfxDeTeste({ cn: "CICLANO ENGENHEIRO TESTE:98765432100", serie: "77" });
  return {
    nomeCampo: "SIGO_cert-b",
    pagina: 2,
    rect: [50, 300, 240, 340],
    certificado: abrirPfx(bytes, senha, forge),
  };
}

/** `ultima`: a assinatura mais recente cobre o arquivo inteiro; as anteriores, a revisão delas. */
async function conferirAssinatura(bytes: Uint8Array, nome: string, ultima = true) {
  const c = await campoAssinado(bytes, nome);
  assert.ok(c, `campo ${nome} não encontrado`);
  const [a, b, d, e] = c.br;
  assert.equal(a, 0);
  if (ultima) assert.equal(d + e, bytes.length, "o ByteRange vai até o fim do arquivo");
  else assert.ok(d + e < bytes.length, "a anterior cobre só a revisão dela");
  assert.equal(String.fromCharCode(bytes[b]), "<");
  assert.equal(String.fromCharCode(bytes[d - 1]), ">");
  const hash = sha256Hex(bytes.subarray(0, b), bytes.subarray(d, d + e));
  assert.equal(messageDigestDoCms(c.contents), hash, "o CMS assina exatamente o ByteRange");
  return c;
}

for (const fluxo of [false, true]) {
  const tipo = fluxo ? "fluxo XRef" : "tabela clássica";

  test(`${tipo}: acrescenta sem mudar os bytes originais e a seção nova é legível`, async () => {
    const original = await pdfDeTeste({ fluxo });
    const prevOriginal = ultimoStartxref(original);
    assert.equal(secaoDeReferencias(original, prevOriginal).classica, !fluxo);
    const { bytes, assinados } = await assinarPdf(original, [assinante()], libs, AGORA);
    assert.deepEqual(assinados, ["SIGO_cert-a"]);
    assert.deepEqual(bytes.subarray(0, original.length), original);
    const secao = conferirUltimaSecao(bytes);
    assert.equal(secao.prev, prevOriginal);
    assert.equal(secaoDeReferencias(bytes, ultimoStartxref(bytes)).classica, !fluxo);
    await conferirAssinatura(bytes, "SIGO_cert-a");
  });

  test(`${tipo}: segunda assinatura preserva a primeira byte a byte`, async () => {
    const original = await pdfDeTeste({ fluxo });
    const um = (await assinarPdf(original, [assinante()], libs, AGORA)).bytes;
    const dois = (await assinarPdf(um, [segundoAssinante()], libs, AGORA)).bytes;
    assert.deepEqual(dois.subarray(0, um.length), um);
    conferirUltimaSecao(dois);
    await conferirAssinatura(dois, "SIGO_cert-a", false);
    await conferirAssinatura(dois, "SIGO_cert-b");
  });
}

test("dicionário /Sig: PAdES (ETSI.CAdES.detached), hora de Brasília e nome do titular", async () => {
  const { bytes } = await assinarPdf(await pdfDeTeste(), [assinante()], libs, AGORA);
  const c = await conferirAssinatura(bytes, "SIGO_cert-a");
  const { PDFName } = pdfLib;
  assert.equal(c.sig.get(PDFName.of("Filter"))!.toString(), "/Adobe.PPKLite");
  assert.equal(c.sig.get(PDFName.of("SubFilter"))!.toString(), "/ETSI.CAdES.detached");
  assert.equal(c.sig.get(PDFName.of("M"))!.toString(), "(D:20261215143012-03'00')");
  assert.equal((c.sig.get(PDFName.of("Name")) as pdfLib.PDFHexString).decodeText(), NOME_TESTE);
});

test("widget na página pedida, no retângulo pedido, impresso e travado, com o carimbo", async () => {
  const { bytes } = await assinarPdf(await pdfDeTeste(), [assinante()], libs, AGORA);
  const c = await conferirAssinatura(bytes, "SIGO_cert-a");
  const { PDFName, PDFArray } = pdfLib;
  assert.deepEqual(c.rect, [200, 300, 390, 340]);
  assert.equal(c.widget.get(PDFName.of("F"))!.toString(), "132");
  const pagina2 = c.doc.getPage(1);
  const annots = c.doc.context.lookup(pagina2.node.get(PDFName.of("Annots"))) as pdfLib.PDFArray;
  assert.ok(annots instanceof PDFArray && annots.size() === 1);
  const annots1 = c.doc.context.lookup(c.doc.getPage(0).node.get(PDFName.of("Annots")));
  assert.ok(!annots1 || (annots1 as pdfLib.PDFArray).size() === 0, "página 1 intacta");
  assert.equal(c.acro.get(PDFName.of("SigFlags"))!.toString(), "3");
  const texto = latin1.decode(bytes);
  assert.ok(texto.includes(`(${NOME_TESTE}) Tj`), "nome no carimbo");
  assert.ok(texto.includes("(Data: 15/12/2026 14:30:12-0300) Tj"));
  assert.ok(texto.includes("(Verifique em https://validar.iti.gov.br) Tj"));
});

test("PDF com formulário (AcroForm indireto): mantém o campo que já existia", async () => {
  const original = await pdfDeTeste({ comCampo: true });
  const { bytes } = await assinarPdf(original, [assinante({ pagina: 1 })], libs, AGORA);
  conferirUltimaSecao(bytes);
  const c = await conferirAssinatura(bytes, "SIGO_cert-a");
  const { PDFName } = pdfLib;
  const campos = c.doc.context.lookup(c.acro.get(PDFName.of("Fields"))) as pdfLib.PDFArray;
  assert.equal(campos.size(), 2);
  const annots = c.doc.context.lookup(
    c.doc.getPage(0).node.get(PDFName.of("Annots"))
  ) as pdfLib.PDFArray;
  assert.equal(annots.size(), 2, "a caixa de texto continua na página");
});

test("dois certificados de uma vez: os dois assinam, em sequência", async () => {
  const { bytes, assinados } = await assinarPdf(
    await pdfDeTeste(),
    [segundoAssinante(), assinante()],
    libs,
    AGORA
  );
  assert.deepEqual(assinados, ["SIGO_cert-b", "SIGO_cert-a"]);
  await conferirAssinatura(bytes, "SIGO_cert-b", false);
  await conferirAssinatura(bytes, "SIGO_cert-a");
});

test("o mesmo certificado não assina duas vezes o mesmo arquivo", async () => {
  const um = (await assinarPdf(await pdfDeTeste(), [assinante()], libs, AGORA)).bytes;
  const r = await assinarPdf(um, [assinante()], libs, AGORA);
  assert.deepEqual(r.pulados, ["SIGO_cert-a"]);
  assert.deepEqual(r.bytes, um);
});

test("sem página: a última; sem retângulo: canto inferior direito", async () => {
  const { bytes } = await assinarPdf(
    await pdfDeTeste({ paginas: 3 }),
    [assinante({ pagina: null, rect: null })],
    libs,
    AGORA
  );
  const c = await conferirAssinatura(bytes, "SIGO_cert-a");
  const pagina3 = c.doc.getPage(2);
  assert.ok(pagina3.node.get(pdfLib.PDFName.of("Annots")));
  assert.deepEqual(
    c.rect.map((n) => Math.round(n)),
    [369, 42, 559, 86]
  );
});

test("PDF terminado sem quebra de linha também recebe a seção numa linha própria", async () => {
  const original = await pdfDeTeste();
  let fim = original.length;
  while ([0x0a, 0x0d].includes(original[fim - 1])) fim--;
  const semQuebra = original.slice(0, fim);
  const { bytes } = await assinarPdf(semQuebra, [assinante()], libs, AGORA);
  conferirUltimaSecao(bytes);
  await conferirAssinatura(bytes, "SIGO_cert-a");
});

test("página que não existe: PAGINA_INEXISTENTE", async () => {
  await assert.rejects(
    assinarPdf(await pdfDeTeste({ paginas: 1 }), [assinante({ pagina: 5 })], libs, AGORA),
    (e: unknown) => e instanceof ErroPdf && e.codigo === "PAGINA_INEXISTENTE"
  );
});

test("PDF com senha (cifrado): PDF_CIFRADO", async () => {
  const original = await pdfDeTeste();
  const texto = latin1.decode(original).replace("trailer\n<<", "trailer\n<<\n/Encrypt 1 0 R");
  const cifrado = new Uint8Array([...texto].map((c) => c.charCodeAt(0)));
  await assert.rejects(
    assinarPdf(cifrado, [assinante()], libs, AGORA),
    (e: unknown) => e instanceof ErroPdf && e.codigo === "PDF_CIFRADO"
  );
});

test("PDF certificado com DocMDP P=1: PDF_CERTIFICADO", async () => {
  const doc = await pdfLib.PDFDocument.load(await pdfDeTeste());
  const ctx = doc.context;
  const sig = ctx.obj({
    Type: "Sig",
    Reference: [ctx.obj({ TransformMethod: "DocMDP", TransformParams: ctx.obj({ P: 1 }) })],
  });
  doc.catalog.set(pdfLib.PDFName.of("Perms"), ctx.obj({ DocMDP: ctx.register(sig) }));
  const travado = await doc.save({ useObjectStreams: false });
  await assert.rejects(
    prepararAssinatura(
      travado,
      {
        pagina: 1,
        rect: [0, 0, 10, 10],
        nomeCampo: "x",
        nomeAssinante: "x",
        dataPdf: "D:2026",
        aparencia: { largura: 10, altura: 10, conteudo: "" },
      },
      pdfLib
    ),
    (e: unknown) => e instanceof ErroPdf && e.codigo === "PDF_CERTIFICADO"
  );
});

test("arquivo que não é PDF: PDF_INVALIDO", async () => {
  await assert.rejects(
    assinarPdf(new TextEncoder().encode("não sou pdf"), [assinante()], libs, AGORA),
    (e: unknown) => e instanceof ErroPdf
  );
});

test("ajustarRetangulo mantém o carimbo dentro da página", () => {
  const mb = { x: 0, y: 0, width: 595, height: 842 };
  assert.deepEqual(ajustarRetangulo([500, 820, 690, 860], mb), [401, 798, 591, 838]);
  assert.deepEqual(ajustarRetangulo([-50, -10, 140, 30], mb), [4, 4, 194, 44]);
  assert.deepEqual(ajustarRetangulo([390, 340, 200, 300], mb), [200, 300, 390, 340]);
  const pequena = { x: 0, y: 0, width: 100, height: 30 };
  assert.deepEqual(ajustarRetangulo([0, 0, 190, 40], pequena), [4, 4, 96, 26]);
});

test("retanguloPadrao respeita a origem da página (MediaBox deslocada)", () => {
  assert.deepEqual(retanguloPadrao({ x: 10, y: 20, width: 595, height: 842 }), [379, 62, 569, 106]);
});

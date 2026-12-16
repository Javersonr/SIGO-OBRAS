import { test } from "node:test";
import assert from "node:assert/strict";
import { novoMedidor } from "../_shared/ia-uso.ts";
import type { OpcoesIA, RespostaIA } from "../_shared/ia-tipos.ts";
import {
  ARQUIVO_GRANDE_DEMAIS,
  conferirPedido,
  lerComMolde,
  MOLDES,
  podeLer,
  type RefValidada,
} from "./regras.ts";

const EMPRESA = "00000000-0000-4000-8000-000000000001";
const OUTRA = "00000000-0000-4000-8000-000000000002";
const usuario = { empresa_id: EMPRESA, is_super_admin: false };
const ref = (bucket: string, empresa = EMPRESA, nome = "abc.pdf"): RefValidada => ({
  bucket,
  path: `${empresa}/${nome}`,
  empresaId: empresa,
});

test("conferirPedido: molde, empresa, bucket e formato", () => {
  const ok = conferirPedido(
    { molde: "atestado", file_ref: `certificados/${EMPRESA}/abc.pdf` },
    usuario,
    ref("certificados")
  );
  assert.equal(ok.ok, true);
  assert.equal(ok.ok && ok.molde.acao, "ler_documento_atestado");

  const r = (body: unknown, rv: RefValidada | null, u = usuario) => conferirPedido(body, u, rv);
  assert.deepEqual(
    [
      r({ molde: "nota" }, ref("certificados")),
      r({ molde: "toString" }, ref("certificados")),
      r({ molde: "atestado" }, null),
      r({ molde: "atestado" }, ref("certificados", OUTRA)),
      r({ molde: "atestado" }, ref("habilitacao")),
      r({ molde: "certidao" }, ref("certificados")),
      r({ molde: "certidao" }, ref("habilitacao", EMPRESA, "planilha.xlsx")),
      r({ molde: "certidao" }, ref("habilitacao", EMPRESA, "sem-extensao")),
    ].map((p) => (p.ok ? 200 : p.status)),
    [400, 400, 403, 403, 403, 403, 400, 400]
  );
  // super admin lê de qualquer empresa
  assert.equal(
    r({ molde: "certidao" }, ref("habilitacao", OUTRA, "x.JPG"), {
      empresa_id: EMPRESA,
      is_super_admin: true,
    }).ok,
    true
  );
});

test("podeLer: quem edita Oportunidades → Lista, Admin, dono e super admin", () => {
  const v = (permissoes: unknown, perfil = "Usuario", is_owner = false) =>
    ({ perfil, is_owner, permissoes }) as never;
  assert.equal(podeLer(v({ Oportunidades: { Lista: { editar: true } } }), false), true);
  assert.equal(podeLer(v({ Oportunidades: { Lista: { ver: true } } }), false), false);
  assert.equal(podeLer(v({}, "Admin"), false), true);
  assert.equal(podeLer(v({}, "Usuario", true), false), true);
  assert.equal(podeLer(null, false), false);
  assert.equal(podeLer(null, true), true);
});

type Resp = RespostaIA;
const okIA = (resultado: unknown, modelo = "m"): Resp => ({
  ok: true,
  resultado,
  modelo,
  provedor: "gemini",
  usage: { input_tokens: 10, output_tokens: 5 },
  ms: 1,
});
function falsoChamar(respostas: Resp[]) {
  const pedidos: OpcoesIA[] = [];
  const chamar = async (o: OpcoesIA) => {
    pedidos.push(o);
    return respostas.shift() ?? { ok: false, erro: "acabou" };
  };
  return { chamar, pedidos };
}

const BOA = { tipo: "crf_fgts", nome: null, validade: "2027-01-10" };
const FRACA = { tipo: "outro" };

test("lerComMolde: leitura boa no padrão não chama o forte", async () => {
  const { chamar, pedidos } = falsoChamar([okIA(BOA)]);
  const m = novoMedidor();
  const r = await lerComMolde(chamar, MOLDES.certidao, "habilitacao/x/a.pdf", m);
  assert.equal(r.ok, true);
  assert.equal(r.ok && r.fraco, false);
  assert.equal(pedidos.length, 1);
  assert.equal(pedidos[0].nivel, "padrao");
  assert.deepEqual(pedidos[0].fileRefs, ["habilitacao/x/a.pdf"]);
  assert.equal(pedidos[0].maxOutputTokens, 4_000);
  assert.equal(m.chamadas, 1);
});

test("lerComMolde: fraca no padrão → forte; fica com a boa", async () => {
  const { chamar, pedidos } = falsoChamar([okIA(FRACA, "p"), okIA(BOA, "f")]);
  const r = await lerComMolde(chamar, MOLDES.certidao, "habilitacao/x/a.pdf");
  assert.deepEqual(
    pedidos.map((p) => p.nivel),
    ["padrao", "forte"]
  );
  assert.equal(r.ok && r.modelo, "f");
  assert.equal(r.ok && r.fraco, false);
});

test("lerComMolde: as duas fracas → aviso de leitura incompleta", async () => {
  const { chamar } = falsoChamar([okIA(FRACA), { ok: false, erro: "timeout" }]);
  const r = await lerComMolde(chamar, MOLDES.certidao, "habilitacao/x/a.pdf");
  assert.equal(r.ok, true);
  assert.equal(r.ok && r.fraco, true);
  assert.ok(r.ok && r.avisos[0].startsWith("Leitura incompleta"));
});

test("lerComMolde: sem chave para na hora; erro nos dois níveis = falha", async () => {
  const semChave = falsoChamar([{ ok: false, erro: "IA_NAO_CONFIGURADA", motivo: "config" }]);
  const r1 = await lerComMolde(semChave.chamar, MOLDES.atestado, "certificados/x/a.pdf");
  assert.deepEqual(r1, { ok: false, erro: "IA_NAO_CONFIGURADA", detalhe: "IA_NAO_CONFIGURADA" });
  assert.equal(semChave.pedidos.length, 1);

  const erros = falsoChamar([
    { ok: false, erro: "timeout" },
    { ok: false, erro: "http 500" },
  ]);
  const r2 = await lerComMolde(erros.chamar, MOLDES.atestado, "certificados/x/a.pdf");
  assert.deepEqual(r2, { ok: false, erro: "IA_FALHOU", detalhe: "http 500" });
  assert.equal(erros.pedidos[0].maxOutputTokens, 24_000);
});

test("lerComMolde: arquivo grande demais não é baixado de novo no nível forte", async () => {
  const grande = falsoChamar([
    { ok: false, erro: "arquivo certificados/x/a.pdf acima de 15MB" },
    okIA(BOA),
  ]);
  const r = await lerComMolde(grande.chamar, MOLDES.certidao, "habilitacao/x/a.pdf");
  assert.equal(r.ok, false);
  assert.equal(grande.pedidos.length, 1);
  assert.ok(!r.ok && ARQUIVO_GRANDE_DEMAIS.test(r.detalhe));
});

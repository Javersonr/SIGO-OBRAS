// node --test supabase/functions/_shared/conector/limpeza-envio.test.ts
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import {
  FOLGA_DEPOIS_DE_VENCER_MS,
  LINKS_POR_LIMPEZA,
  limparEnviosVencidos,
  limparPartesVencidas,
} from "./limpeza-envio.ts";
import { VALIDADE_LINK_MS } from "./envio-regras.ts";
import { criarFakeAdmin, type ChamadaFake } from "./testes/fake-admin.ts";

const E = "00000000-0000-4000-8000-000000000001";
const OUTRA = "00000000-0000-4000-8000-000000000002";
const L1 = "00000000-0000-4000-8000-000000000031";
const L2 = "00000000-0000-4000-8000-000000000032";
const AGORA = new Date("2026-12-22T12:00:00Z");
const BUCKET = "anexos-oportunidade";
const caminho = (n: string) => `${E}/2026/12/${n}.pdf`;
const ref = (n: string) => `${BUCKET}/${caminho(n)}`;
const arquivo = (indice: number, c: string) => ({
  indice,
  nome: `${indice}.pdf`,
  tipo: "pdf",
  categoria: null,
  pasta: null,
  caminho: c,
});
const vencido = (id: string, nomes: string[], extra: Record<string, unknown> = {}) => ({
  id,
  empresa_id: E,
  bucket: BUCKET,
  arquivos: nomes.map((n, i) => arquivo(i + 1, caminho(n))),
  registrados: [],
  usado_em: null,
  ...extra,
});

function montar(
  links: unknown[],
  p: { emUso?: string[]; noAtestado?: string[]; falhaNaLeitura?: boolean } = {}
) {
  const pedidos = (c: ChamadaFake) =>
    (c.filtros.find((f) => f.metodo === "in")?.args[1] ?? []) as string[];
  const fake = criarFakeAdmin(
    (c) => {
      if (c.tabela === "mcp_link_envio") {
        return c.op === "update" ? { data: [{ id: "x" }] } : { data: links };
      }
      if (c.tabela === "arquivo_oportunidade") {
        if (p.falhaNaLeitura) return { error: { message: "banco fora" } };
        return { data: pedidos(c).flatMap((r) => (p.emUso?.includes(r) ? [{ url: r }] : [])) };
      }
      if (c.tabela === "acervo_atestado") {
        return {
          data: pedidos(c).flatMap((r) => (p.noAtestado?.includes(r) ? [{ arquivo_ref: r }] : [])),
        };
      }
      return undefined;
    },
    (c) => (c.metodo === "remove" ? { data: c.args[0] } : undefined)
  );
  const marcados = () =>
    fake.chamadas
      .filter((c) => c.tabela === "mcp_link_envio" && c.op === "update")
      .map((c) => [c.filtros.find((f) => f.args[0] === "id")?.args[1], c.payload]);
  return { ...fake, marcados };
}

test("apaga só o que não foi registrado nem está em uso, e marca o link", async () => {
  const m = montar(
    [
      vencido(L1, ["solto", "registrado", "na-lixeira", "do-atestado"], {
        registrados: [{ indice: 2, ref: ref("registrado") }],
      }),
    ],
    { emUso: [ref("na-lixeira")], noAtestado: [ref("do-atestado")] }
  );
  for (const n of ["solto", "registrado", "na-lixeira", "do-atestado"]) {
    m.objetos.set(ref(n), new Uint8Array([1]));
  }
  const r = await limparEnviosVencidos(m.admin, m.storage, AGORA);
  assert.deepEqual(r, { links: 1, arquivos: 1, falhas: 0 });
  assert.deepEqual(
    [...m.objetos.keys()],
    [ref("registrado"), ref("na-lixeira"), ref("do-atestado")]
  );
  assert.deepEqual(m.marcados(), [[L1, { arquivos_limpos_em: AGORA.toISOString() }]]);
  // quem está na lixeira também segura o arquivo: a busca não filtra as excluídas
  for (const t of ["arquivo_oportunidade", "acervo_atestado"]) {
    const c = m.chamadas.find((x) => x.tabela === t)!;
    assert.deepEqual(
      c.filtros.map((f) => f.args[0]),
      ["empresa_id", t === "acervo_atestado" ? "arquivo_ref" : "url"]
    );
    assert.equal(c.filtros[0].args[1], E);
  }
});

test("só olha link vencido há mais tempo do que a URL de upload vale, e ainda não limpo", async () => {
  assert.ok(FOLGA_DEPOIS_DE_VENCER_MS > VALIDADE_LINK_MS);
  const m = montar([]);
  assert.deepEqual(await limparEnviosVencidos(m.admin, m.storage, AGORA), {
    links: 0,
    arquivos: 0,
    falhas: 0,
  });
  const [c] = m.chamadas;
  assert.deepEqual(
    c.filtros.map((f) => [f.metodo, ...f.args]),
    [
      ["is", "arquivos_limpos_em", null],
      ["lt", "expira_em", "2026-12-22T09:00:00.000Z"],
      ["order", "expira_em", { ascending: true }],
      ["limit", LINKS_POR_LIMPEZA],
    ]
  );
  assert.equal(m.chamadasStorage.length, 0);
});

test("não deu para conferir se está em uso: não apaga nem marca, fica para a próxima", async () => {
  const erro = mock.method(console, "error", () => {});
  const m = montar([vencido(L1, ["solto"])], { falhaNaLeitura: true });
  m.objetos.set(ref("solto"), new Uint8Array([1]));
  assert.deepEqual(await limparEnviosVencidos(m.admin, m.storage, AGORA), {
    links: 0,
    arquivos: 0,
    falhas: 1,
  });
  assert.equal(m.objetos.has(ref("solto")), true);
  assert.deepEqual(m.marcados(), []);
  erro.mock.restore();
});

test("link usado sem a lista do que entrou: não apaga, marca e avisa", async () => {
  const aviso = mock.method(console, "warn", () => {});
  const m = montar([vencido(L1, ["talvez-em-uso"], { usado_em: "2026-12-22T08:00:00Z" })]);
  m.objetos.set(ref("talvez-em-uso"), new Uint8Array([1]));
  const r = await limparEnviosVencidos(m.admin, m.storage, AGORA);
  assert.deepEqual(r, { links: 1, arquivos: 0, falhas: 0 });
  assert.equal(m.objetos.size, 1);
  assert.equal(m.marcados().length, 1);
  assert.equal(aviso.mock.callCount(), 1);
  aviso.mock.restore();
});

test("partes que nunca se completaram: apaga só o que tem o formato de parte", async () => {
  const parte = `${E}/conector-partes/${L1}/${"a".repeat(64)}-3/parte-001`;
  const fake = criarFakeAdmin((c) =>
    c.tabela === "conector_partes_vencidas" ? { data: [parte, caminho("edital")] } : undefined
  );
  fake.objetos.set(`${BUCKET}/${parte}`, new Uint8Array([1]));
  fake.objetos.set(ref("edital"), new Uint8Array([1]));
  assert.equal(await limparPartesVencidas(fake.admin, fake.storage), 1);
  assert.deepEqual([...fake.objetos.keys()], [ref("edital")]);

  const vazio = criarFakeAdmin(() => ({ data: [] }));
  assert.equal(await limparPartesVencidas(vazio.admin, vazio.storage), 0);
  assert.equal(vazio.chamadasStorage.length, 0);
});

test("caminho fora da pasta da empresa do link: não apaga; os outros links seguem", async () => {
  const erro = mock.method(console, "error", () => {});
  const alheio = `${OUTRA}/2026/12/a.pdf`;
  const m = montar([vencido(L1, [], { arquivos: [arquivo(1, alheio)] }), vencido(L2, ["solto"])]);
  m.objetos.set(`${BUCKET}/${alheio}`, new Uint8Array([1]));
  m.objetos.set(ref("solto"), new Uint8Array([1]));
  const r = await limparEnviosVencidos(m.admin, m.storage, AGORA);
  assert.deepEqual(r, { links: 1, arquivos: 1, falhas: 1 });
  assert.deepEqual([...m.objetos.keys()], [`${BUCKET}/${alheio}`]);
  assert.deepEqual(
    m.marcados().map(([id]) => id),
    [L2]
  );
  erro.mock.restore();
});

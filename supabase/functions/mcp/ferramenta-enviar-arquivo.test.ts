// node --test supabase/functions/mcp/ferramenta-enviar-arquivo.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { ENVIAR_ARQUIVO } from "./ferramenta-enviar-arquivo.ts";
import type { DepsFerramenta } from "./registro.ts";
import { VALIDADE_LINK_MS } from "../_shared/conector/envio-regras.ts";
import { camadaDaEmpresa, storageDaEmpresa } from "../_shared/conector/camada-empresa.ts";
import { criarFakeAdmin, type ChamadaFake } from "../_shared/conector/testes/fake-admin.ts";

const E = "00000000-0000-4000-8000-000000000001";
const OP = "00000000-0000-4000-8000-000000000010";
const AT = "00000000-0000-4000-8000-000000000020";
const LINK = "00000000-0000-4000-8000-000000000030";
const AUT = "00000000-0000-4000-8000-0000000000a1";
const UC = "00000000-0000-4000-8000-0000000000b1";
const AGORA = new Date("2026-12-21T12:00:00Z");
const PDF = new TextEncoder().encode("%PDF-1.7 conteudo do edital");
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("base64url");

const ARGS = {
  oportunidade_id: OP,
  arquivo: {
    id: "file-1",
    name: "Edital.pdf",
    mimeType: "application/pdf",
    size: PDF.length,
    digest: { algorithm: "sha-256", value: sha(PDF) },
  },
  categoria: "edital",
};

/** Um banco pequeno: guarda o link criado na 1ª chamada e o devolve na 2ª. */
function cenario() {
  let link: Record<string, unknown> | null = null;
  // o list do Storage enxerga os objetos que "chegaram"
  const lista = (c: { bucket: string; metodo: string; args: unknown[] }) => {
    if (c.metodo !== "list") return undefined;
    const [pasta, { search }] = c.args as [string, { search: string }];
    const b = fake.objetos.get(`${c.bucket}/${pasta}/${search}`);
    return { data: b ? [{ name: search, metadata: { size: b.length } }] : [] };
  };
  const fake: ReturnType<typeof criarFakeAdmin> = criarFakeAdmin((c: ChamadaFake) => {
    if (c.tabela === "oportunidade") {
      const id = c.filtros.find((f) => f.args[0] === "id")?.args[1];
      return { data: id === OP ? { id: OP } : null };
    }
    if (c.tabela === "acervo_atestado") return { data: { id: AT } };
    if (c.tabela === "mcp_link_envio") {
      if (c.op === "insert") {
        link = {
          id: LINK,
          registrados: [],
          usado_em: null,
          usado_por: null,
          ...(c.payload as Record<string, unknown>[])[0],
        };
        return { data: [{ id: LINK }] };
      }
      if (c.op === "update") {
        const patch = c.payload as Record<string, unknown>;
        if (patch.usado_em && link?.usado_em) return { data: null }; // corrida perdida
        link = { ...link, ...patch };
        return { data: { id: LINK } };
      }
      const id = c.filtros.find((f) => f.args[0] === "id")?.args[1];
      return { data: id === LINK ? link : null };
    }
    if (c.tabela === "arquivo_oportunidade" && c.op === "insert") {
      const l = c.payload as Record<string, unknown>[];
      return { data: l.map((x, i) => ({ id: `arq-${i + 1}`, url: x.url })) };
    }
    return undefined;
  }, lista);
  const deps = (chamada: DepsFerramenta["chamada"], ctx: Record<string, unknown> = {}) =>
    ({
      ctx: {
        autorizacaoId: AUT,
        cliente: "Claude",
        usuario: { id: UC, email: "u@exemplo.test", nome: "Usuário Teste" },
        empresa: { id: E, nome: "Empresa Teste", cnpj: null, uf: "MG" },
        ...ctx,
      },
      db: camadaDaEmpresa(fake.admin, E),
      storage: storageDaEmpresa(fake.storage, E),
      fetchFn: (async (u: string) => {
        const m =
          /(anexos-oportunidade|certificados)\/[^?]+/.exec(decodeURIComponent(String(u)))?.[0] ??
          "";
        const b = fake.objetos.get(m);
        return b ? new Response(b.slice(0, 8), { status: 206 }) : new Response("", { status: 404 });
      }) as unknown as typeof fetch,
      agora: AGORA,
      chamada,
    }) as unknown as DepsFerramenta;
  const caminho = () => String((link!.arquivos as { caminho: string }[])[0].caminho);
  const chegou = (b: Uint8Array = PDF, bucket = "anexos-oportunidade") =>
    fake.objetos.set(`${bucket}/${caminho()}`, b);
  const mudar = (p: Record<string, unknown>) => (link = { ...link, ...p });
  return { fake, deps, chegou, mudar, link: () => link! };
}
const PRIMEIRA = { enviaArquivo: true, requestState: null };
const SEGUNDA = { enviaArquivo: true, requestState: LINK };
const gravou = (fake: { chamadas: ChamadaFake[] }) =>
  fake.chamadas.some((c) => c.tabela === "arquivo_oportunidade" && c.op === "insert");

test("1ª chamada: devolve o alvo no endereço público e não anexa nada", async () => {
  const { fake, deps } = cenario();
  const r = await ENVIAR_ARQUIVO.executar(ARGS, deps(PRIMEIRA));
  const p = r.resultado.pedidoDeEnvio!;
  assert.equal(p.requestState, LINK);
  assert.equal(p.uploads.length, 1);
  assert.equal(p.uploads[0].fileId, "file-1");
  assert.equal(p.uploads[0].credentials, "omit");
  assert.deepEqual(p.uploads[0].headers, { "Content-Type": "application/pdf" });
  assert.match(
    p.uploads[0].url,
    /^https:\/\/api\.sigoobras\.com\.br\/.*object\/upload\/sign\/anexos-oportunidade\//
  );
  assert.equal(gravou(fake), false);
});

test("o alvo do upload vence antes do estado", async () => {
  const c = cenario();
  await ENVIAR_ARQUIVO.executar(ARGS, c.deps(PRIMEIRA));
  const prazo = Date.parse(String(c.link().expira_em)) - AGORA.getTime();
  assert.ok(prazo > VALIDADE_LINK_MS && prazo <= VALIDADE_LINK_MS + 10 * 60_000, String(prazo));
});

test("duas cópias da 2ª chamada ao mesmo tempo: uma registra, a outra recebe estado inválido", async () => {
  const c = cenario();
  await ENVIAR_ARQUIVO.executar(ARGS, c.deps(PRIMEIRA));
  c.chegou();
  const rs = await Promise.all([1, 2].map(() => ENVIAR_ARQUIVO.executar(ARGS, c.deps(SEGUNDA))));
  assert.equal(rs.filter((r) => r.resultado.isError === false).length, 1);
  assert.equal(rs.filter((r) => r.resultado.erroProtocolo === "estado_invalido").length, 1);
  const gravacoes = c.fake.chamadas.filter(
    (x) => x.tabela === "arquivo_oportunidade" && x.op === "insert"
  );
  assert.equal(gravacoes.length, 1);
});

test("atestado: pede o PDF, confere e troca o arquivo do atestado", async () => {
  const c = cenario();
  const args = { atestado_id: AT, arquivo: { ...ARGS.arquivo, name: "CAT.pdf" } };
  const p = await ENVIAR_ARQUIVO.executar(args, c.deps(PRIMEIRA));
  assert.match(p.resultado.pedidoDeEnvio!.uploads[0].url, /object\/upload\/sign\/certificados\//);
  c.chegou(PDF, "certificados");
  const r = await ENVIAR_ARQUIVO.executar(args, c.deps(SEGUNDA));
  assert.equal(r.resultado.isError, false, JSON.stringify(r.resultado));
  const troca = c.fake.chamadas.find((x) => x.tabela === "acervo_atestado" && x.op === "update")!;
  assert.match(
    String((troca.payload as Record<string, unknown>).arquivo_ref),
    new RegExp(`^certificados/${E}/`)
  );
  assert.equal(gravou(c.fake), false);
});

test("2ª chamada: confere o arquivo e registra na oportunidade, uma vez só", async () => {
  const { fake, deps, chegou } = cenario();
  await ENVIAR_ARQUIVO.executar(ARGS, deps(PRIMEIRA));
  chegou();
  // a ordem dos campos pode mudar entre as chamadas
  const mesmos = { categoria: ARGS.categoria, arquivo: ARGS.arquivo, oportunidade_id: OP };
  const r = await ENVIAR_ARQUIVO.executar(mesmos, deps(SEGUNDA));
  assert.equal(r.resultado.isError, false, JSON.stringify(r.resultado));
  const s = r.resultado.structuredContent as Record<string, unknown>;
  assert.equal(s.arquivo_id, "arq-1");
  assert.equal(s.nome, "Edital.pdf");
  assert.match(String(s.proximo_passo), /Preparar para o Claude/);
  assert.equal(gravou(fake), true);
  const de_novo = await ENVIAR_ARQUIVO.executar(ARGS, deps(SEGUNDA));
  assert.equal(de_novo.resultado.erroProtocolo, "estado_invalido");
});

test("estado inválido: pedido diferente, outra conexão, outro usuário, vencido, link comum, inventado", async () => {
  const outro = { ...ARGS, categoria: "errata" };
  const casos: [string, (c: ReturnType<typeof cenario>) => Promise<{ resultado: unknown }>][] = [
    ["pedido", (c) => ENVIAR_ARQUIVO.executar(outro, c.deps(SEGUNDA))],
    ["conexão", (c) => ENVIAR_ARQUIVO.executar(ARGS, c.deps(SEGUNDA, { autorizacaoId: OP }))],
    [
      "usuário",
      (c) =>
        ENVIAR_ARQUIVO.executar(
          ARGS,
          c.deps(SEGUNDA, { usuario: { id: OP, email: "x@x.test", nome: "X" } })
        ),
    ],
    [
      "vencido",
      (c) => {
        c.mudar({ expira_em: "2026-12-21T11:00:00Z" });
        return ENVIAR_ARQUIVO.executar(ARGS, c.deps(SEGUNDA));
      },
    ],
    [
      "link comum",
      (c) => {
        c.mudar({ arquivos: [{ indice: 1, nome: "Edital.pdf", caminho: `${E}/2026/12/a.pdf` }] });
        return ENVIAR_ARQUIVO.executar(ARGS, c.deps(SEGUNDA));
      },
    ],
    [
      "inventado",
      (c) => ENVIAR_ARQUIVO.executar(ARGS, c.deps({ enviaArquivo: true, requestState: "xyz" })),
    ],
    [
      "vazio",
      (c) => ENVIAR_ARQUIVO.executar(ARGS, c.deps({ enviaArquivo: true, requestState: "" })),
    ],
  ];
  for (const [nome, rodar] of casos) {
    const c = cenario();
    await ENVIAR_ARQUIVO.executar(ARGS, c.deps(PRIMEIRA));
    c.chegou();
    const r = (await rodar(c)) as { resultado: { erroProtocolo?: string } };
    assert.equal(r.resultado.erroProtocolo, "estado_invalido", nome);
    assert.equal(gravou(c.fake), false, nome);
  }
});

test("arquivo que não chegou, com outro tamanho ou outro conteúdo: erro da ferramenta, nada anexado", async () => {
  const trocado = PDF.slice();
  trocado[trocado.length - 1] ^= 1;
  for (const [bytes, motivo] of [
    [null, "arquivo_nao_encontrado"],
    [PDF.slice(0, 10), "conteudo_divergente"],
    [trocado, "conteudo_divergente"],
  ] as const) {
    const c = cenario();
    await ENVIAR_ARQUIVO.executar(ARGS, c.deps(PRIMEIRA));
    if (bytes) c.chegou(bytes);
    const r = await ENVIAR_ARQUIVO.executar(ARGS, c.deps(SEGUNDA));
    assert.equal(r.resultado.isError, true);
    assert.equal((r.resultado.structuredContent as Record<string, unknown>).motivo, motivo);
    assert.equal(gravou(c.fake), false);
  }
});

test("app sem envio de arquivo → sem_envio, sem criar link; oportunidade de fora → não encontrada", async () => {
  const c = cenario();
  const r = await ENVIAR_ARQUIVO.executar(
    ARGS,
    c.deps({ enviaArquivo: false, requestState: null })
  );
  assert.equal(r.resultado.erroProtocolo, "sem_envio");
  assert.equal(c.fake.chamadas.length, 0);
  const fora = await ENVIAR_ARQUIVO.executar(
    { ...ARGS, oportunidade_id: "00000000-0000-4000-8000-000000000099" },
    c.deps(PRIMEIRA)
  );
  assert.equal(
    (fora.resultado.structuredContent as Record<string, unknown>).motivo,
    "nao_encontrado"
  );
});

test("a resposta não repete a URL assinada nem o estado", async () => {
  const c = cenario();
  await ENVIAR_ARQUIVO.executar(ARGS, c.deps(PRIMEIRA));
  c.chegou();
  const r = await ENVIAR_ARQUIVO.executar(ARGS, c.deps(SEGUNDA));
  assert.doesNotMatch(JSON.stringify(r.resultado), /token=|upload\/sign|0000000030/);
});

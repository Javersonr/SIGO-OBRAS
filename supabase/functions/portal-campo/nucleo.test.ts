// Roda com Node 23.6+ (type stripping):  node --test "supabase/functions/portal-campo/*.test.ts"
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  diferencaDoRelogio,
  lerPedido,
  MAX_ARQUIVO,
  MAX_CORPO,
  MAX_DESCARTE,
  MAX_FOTOS,
  MAX_JSON,
  MAX_REGISTRO,
  MAX_REGISTROS,
  tipoDoArquivo,
  tratar,
  type Deps,
  type LeituraDaIA,
  type Pedido,
  type Resposta,
  type TipoDeLeitura,
} from "./nucleo.ts";

// ─── Dados inventados ───────────────────────────────────────────────────────

const EMPRESA = "11111111-1111-4111-8111-111111111111";
const APARELHO = "22222222-2222-4222-8222-222222222222";
const PESSOA = { id: "33333333-3333-4333-8333-333333333333", nome: "Fulano de Teste" };
const CAMINHAO = "44444444-4444-4444-8444-444444444444";
const ARQUIVO = "abcdefab-cdef-4abc-8def-abcdefabcdef";
const FERRAMENTA = "66666666-6666-4666-8666-666666666666";
const FOTO_DELA = `inspecoes/${EMPRESA}/cones.jpg`;
const SEGREDO = "segredo-do-celular_0123456789-ABCDEFGHIJKL";
const LINK = "0123456789abcdef0123456789abcdef";
const CPF = "00000000000"; // de ninguém
const TELEFONE = "11900000000";
const AGORA = new Date("2026-12-23T10:00:00.000Z");

const sha = (dado: string | Uint8Array) => createHash("sha256").update(dado).digest("hex");
const bytesDe = (inicio: number[] | string, tamanho = 64) => {
  const b = new Uint8Array(tamanho);
  b.set(typeof inicio === "string" ? new TextEncoder().encode(inicio) : inicio);
  return b;
};
const JPEG = bytesDe([0xff, 0xd8, 0xff, 0xe0]);
const PNG = bytesDe([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const WEBM = bytesDe([0x1a, 0x45, 0xdf, 0xa3]);
const OGG = bytesDe("OggS");
const caixaMp4 = (marca: string) => bytesDe(`\0\0\0\x20ftyp${marca}`);
const MP4 = caixaMp4("isom");

// ─── A bancada ──────────────────────────────────────────────────────────────

type Args = Record<string, any>;

/** Erro que o banco devolve (supabase-js não lança). */
class Falha {
  code: string | undefined;
  message: string;
  constructor(code: string | undefined, message: string) {
    this.code = code;
    this.message = message;
  }
}

const SQL = readFileSync(
  new URL("../../migrations/0196_campo_checklist_caminhao.sql", import.meta.url),
  "utf8"
);
/** Nomes dos parâmetros da função, como estão na migração. */
function parametrosNoSql(funcao: string): string[] {
  const m = SQL.match(new RegExp(`create or replace function public\\.${funcao}\\(([^)]*)\\)`));
  assert.ok(m, `a 0196 não tem ${funcao}`);
  return m[1].split(",").map((p) => p.trim().split(/\s+/)[0]);
}

interface Opcoes {
  caiu?: "cancelado" | "vencido" | null;
  /** troca a resposta de uma função do banco */
  banco?: Record<string, (args: Args) => unknown>;
  /** o que o registro disse da foto */
  foto?: { ponto?: string; bytes?: Uint8Array };
  deps?: Partial<Deps>;
}

/** O que a IA de mentira lê. */
const LIDA: Record<TipoDeLeitura, LeituraDaIA> = {
  km: { numero: 45678, certeza: "alta", motivo: null, modelo: "ia-teste", ms: 9.6 },
  litros: { numero: 108.4, certeza: "media", motivo: null, modelo: "ia-teste", ms: 9.6 },
};

function montar({ caiu = null, banco = {}, foto = {}, deps = {} }: Opcoes = {}) {
  const chamadas: { nome: string; args: Args }[] = [];
  const guardados: { caminho: string; bytes: Uint8Array; mime: string }[] = [];
  const tentativas: { escopo: string; janela: number; limites: any[]; fechado: boolean }[] = [];
  const liberadas: unknown[] = []; // os escopos que receberam a tentativa de volta
  const leituras: Parameters<Deps["lerFoto"]>[0][] = [];
  const avisos: string[] = [];
  const tarefas: Promise<unknown>[] = [];
  const lidas = new Map<string, unknown>();
  const chegaram = new Set<string>();

  const respostas: Record<string, (args: Args) => unknown> = {
    cam_aparelho_ver: ({ p_resumo }) =>
      p_resumo === sha(SEGREDO)
        ? { id: APARELHO, empresa_id: EMPRESA, funcionario_id: PESSOA.id, caiu }
        : null,
    cam_aparelho_liberar: () => ({ ok: true, id: APARELHO, pessoa: PESSOA }),
    cam_aparelho_contato: () => null,
    cam_baixar: () => ({ hoje: "2026-12-23", pessoa: PESSOA, caminhoes: [] }),
    cam_receber: ({ p_registros }) => ({
      registros: p_registros.map((r: Args) => ({ id: r.id, ok: true })),
      avisos: { x: "avisado" },
      agora: AGORA.toISOString(),
      caminhoes: [{ id: CAMINHAO }],
    }),
    cam_situacao_caminhao: ({ p_caminhao_id }) => ({ id: p_caminhao_id }),
    cam_arquivo_ver: ({ p_arquivo_id }) =>
      p_arquivo_id === ARQUIVO
        ? {
            empresa_id: EMPRESA,
            ponto: foto.ponto ?? "km",
            sha256: sha(foto.bytes ?? JPEG),
            dia: "2026-11-30",
            chegou: chegaram.has(p_arquivo_id),
          }
        : null,
    cam_arquivo_chegou: ({ p_arquivo_id }) => {
      chegaram.add(p_arquivo_id);
      return null;
    },
    cam_leitura_ver: ({ p_sha256, p_tipo }) => lidas.get(`${p_tipo} ${p_sha256}`) ?? null,
    cam_leitura_gravar: ({ p_sha256, p_tipo, p_numero, p_certeza, p_motivo }) => {
      const leitura = { numero: p_numero, certeza: p_certeza, motivo: p_motivo };
      lidas.set(`${p_tipo} ${p_sha256}`, leitura);
      return null;
    },
    cam_ferramenta_fotos: ({ p_ids }) =>
      p_ids.includes(FERRAMENTA) ? [{ id: FERRAMENTA, ref: FOTO_DELA }] : [],
    ...banco,
  };

  const completas: Deps = {
    rpc: async (nome, args) => {
      chamadas.push({ nome, args });
      assert.deepEqual(Object.keys(args), parametrosNoSql(nome), `parâmetros de ${nome}`);
      const r = respostas[nome](args);
      return r instanceof Falha ? { data: null, error: r } : { data: r, error: null };
    },
    guardar: async (caminho, bytes, mime) => {
      guardados.push({ caminho, bytes, mime });
      return { ok: true };
    },
    assinar: async (_, refs) => new Map(refs.map((r) => [r, `https://arquivos.teste/${r}?x=1`])),
    tentativa: async (escopo, janela, limites, fechado) => {
      tentativas.push({ escopo, janela, limites, fechado });
      return { permitido: true, chaves: { conta: escopo } };
    },
    liberar: async ({ chaves }) => void liberadas.push(chaves.conta),
    lerFoto: async (p) => {
      leituras.push(p);
      return LIDA[p.tipo];
    },
    depois: (t) => void tarefas.push(t),
    agora: () => AGORA,
    aviso: (m) => void avisos.push(m),
    ...deps,
  };

  return {
    deps: completas,
    chamadas,
    guardados,
    tentativas,
    liberadas,
    leituras,
    avisos,
    nomes: () => chamadas.map((c) => c.nome),
    args: (nome: string) => chamadas.filter((c) => c.nome === nome).map((c) => c.args),
    /** faz o pedido e espera o que ficou para depois da resposta */
    async pedir(acao: string, mudanca: Partial<Pedido> = {}): Promise<Resposta> {
      const r = await tratar(pedido(acao, mudanca), completas);
      await Promise.all(tarefas.splice(0));
      return r;
    },
  };
}

const pedido = (acao: string, mudanca: Partial<Pedido> = {}): Pedido => ({
  acao,
  celular: SEGREDO,
  agora_aparelho: AGORA.toISOString(),
  versao: "2026.12.23",
  campos: {},
  arquivo: null,
  ip: "203.0.113.7",
  ...mudanca,
});

const registro = (n: number, dados: Args = {}) => ({
  id: `55555555-5555-4555-8555-${String(n).padStart(12, "0")}`,
  tipo: "checklist",
  dados,
});

const fotoPara = (tipo: unknown): Partial<Pedido> => ({ campos: { tipo }, arquivo: JPEG });

/** Um pedido bom de cada ação. */
const BONS: Record<string, Partial<Pedido>> = {
  entrar: { campos: { link: LINK, nome: "Fulano", cpf: CPF, descricao: "Aparelho de teste" } },
  baixar: {},
  enviar: { campos: { registros: [registro(1)] } },
  situacao: { campos: { caminhao_id: CAMINHAO } },
  arquivo: { campos: { id: ARQUIVO }, arquivo: JPEG },
  ler_foto: fotoPara("km"),
  fotos: { campos: { ids: [FERRAMENTA] } },
};

/** Confere a recusa e que ela traz uma frase para a pessoa. */
function recusou(r: Resposta, status: number, codigo: string, motivo?: string) {
  const { error, ...resto } = r.corpo;
  assert.equal(typeof error, "string");
  assert.deepEqual(
    { status: r.status, ...resto },
    { status, success: false, codigo, ...(motivo ? { motivo } : {}) }
  );
}

// ─── entrar ─────────────────────────────────────────────────────────────────

test("entrar: o link, o nome e o CPF vão ao banco; do segredo, só o resumo", async () => {
  const b = montar();
  const r = await b.pedir("entrar", BONS.entrar);
  assert.deepEqual(r, {
    status: 200,
    corpo: {
      success: true,
      pessoa: PESSOA,
      base: { hoje: "2026-12-23", pessoa: PESSOA, caminhoes: [] },
    },
  });
  assert.deepEqual(b.args("cam_aparelho_liberar"), [
    {
      p_dados: {
        link: LINK,
        nome: "Fulano",
        cpf: CPF,
        sou_eu: false,
        resumo: sha(SEGREDO),
        descricao: "Aparelho de teste",
        versao_pagina: "2026.12.23",
      },
    },
  ]);
  assert.deepEqual(b.nomes(), ["cam_aparelho_liberar", "cam_baixar", "cam_aparelho_contato"]);
  assert.ok(!JSON.stringify(b.chamadas).includes(SEGREDO));
});

test("entrar: cada recusa volta com o motivo, sem baixar nada", async () => {
  for (const motivo of ["nao_existe", "nao_achei", "desligado", "pessoa_inativa", "de_novo"]) {
    const b = montar({ banco: { cam_aparelho_liberar: () => ({ ok: false, motivo }) } });
    recusou(await b.pedir("entrar", BONS.entrar), 403, "ENTRADA", motivo);
    assert.deepEqual(b.nomes(), ["cam_aparelho_liberar"]);
  }
});

test("entrar: o nome que não é o do CPF volta com o primeiro nome; o SIM vai como sou_eu", async () => {
  const b = montar({
    banco: { cam_aparelho_liberar: () => ({ ok: false, motivo: "nome", nome: "José" }) },
  });
  const r = await b.pedir("entrar", BONS.entrar);
  assert.deepEqual([r.corpo.codigo, r.corpo.motivo, r.corpo.nome], ["ENTRADA", "nome", "José"]);
  for (const sou_eu of [true, "true", 1]) {
    await b.pedir("entrar", { campos: { ...BONS.entrar.campos, sou_eu } });
  }
  assert.deepEqual(
    b.args("cam_aparelho_liberar").map((a) => a.p_dados.sou_eu),
    [false, true, false, false]
  );
});

test("entrar: a recusa diz que o celular ainda vale em outra empresa, só quando é verdade", async () => {
  for (const outra of [true, false, undefined]) {
    const resposta = { ok: false, motivo: "nome", nome: "José", outra };
    const b = montar({ banco: { cam_aparelho_liberar: () => resposta } });
    const { error, ...corpo } = (await b.pedir("entrar", BONS.entrar)).corpo;
    assert.equal(typeof error, "string");
    assert.deepEqual(corpo, {
      success: false,
      codigo: "ENTRADA",
      motivo: "nome",
      nome: "José",
      ...(outra ? { outra } : {}),
    });
  }
});

test("entrar: por link, só conta quem errou o CPF ou o nome", async () => {
  const nao = (motivo: string) => ({ ok: false, motivo });
  for (const [resposta, conta] of [
    [nao("nao_achei"), true],
    [{ ...nao("nome"), nome: "José" }, true],
    [nao("nao_existe"), false],
    [nao("desligado"), false],
    [nao("pessoa_inativa"), false],
    [nao("de_novo"), false],
    [{ ok: true, id: APARELHO, pessoa: PESSOA }, false],
    [new Falha("57014", "fora do ar"), false],
  ] as const) {
    const b = montar({ banco: { cam_aparelho_liberar: () => resposta } });
    await b.pedir("entrar", BONS.entrar);
    assert.deepEqual(b.liberadas, conta ? [] : ["portal-campo-link"], JSON.stringify(resposta));
    assert.ok(!JSON.stringify(b.tentativas).includes(LINK));
  }
});

test("entrar: link com erros demais não vai ao banco; quem a internet barra não conta no link", async () => {
  for (const cheio of ["portal-campo-link", "portal-campo-entrar"]) {
    const vistos: string[] = [];
    const b = montar({
      deps: {
        tentativa: async (escopo) => {
          vistos.push(escopo);
          return { permitido: escopo !== cheio, chaves: { conta: escopo } };
        },
      },
    });
    recusou(await b.pedir("entrar", BONS.entrar), 429, "LIMITE");
    assert.equal(vistos.at(-1), cheio);
    assert.deepEqual([b.chamadas, b.liberadas], [[], []]);
  }
});

test("entrar: link ou segredo malfeito é recusado sem ir ao banco", async () => {
  const b = montar();
  for (const link of [undefined, 42, "", "curto", `${LINK.slice(1)}!`, LINK.toUpperCase()]) {
    const r = await b.pedir("entrar", { campos: { ...BONS.entrar.campos, link } });
    recusou(r, 403, "ENTRADA", "nao_existe");
  }
  for (const celular of ["", "a".repeat(31), `${"a".repeat(40)}=`, "a b".repeat(20)]) {
    const r = await b.pedir("entrar", { ...BONS.entrar, celular });
    recusou(r, 401, "CELULAR_CAIU", "desconhecido");
  }
  assert.deepEqual([b.chamadas, b.tentativas], [[], []]);
});

// ─── baixar, situacao ───────────────────────────────────────────────────────

test("baixar e situacao: a resposta do banco e o contato", async () => {
  const b = montar();
  assert.deepEqual((await b.pedir("baixar")).corpo, {
    success: true,
    base: { hoje: "2026-12-23", pessoa: PESSOA, caminhoes: [] },
  });
  assert.deepEqual((await b.pedir("situacao", BONS.situacao)).corpo, {
    success: true,
    caminhao: { id: CAMINHAO },
  });
  assert.deepEqual(b.args("cam_situacao_caminhao"), [
    { p_aparelho_id: APARELHO, p_caminhao_id: CAMINHAO },
  ]);
  assert.equal(b.args("cam_aparelho_contato").length, 2);
  recusou(await b.pedir("situacao", { campos: { caminhao_id: "1" } }), 400, "PEDIDO");
});

test("baixar: o celular que sumiu do banco no meio do pedido é desconhecido", async () => {
  const b = montar({ banco: { cam_baixar: () => null } });
  recusou(await b.pedir("baixar"), 401, "CELULAR_CAIU", "desconhecido");
  assert.equal(b.args("cam_aparelho_contato").length, 0);
});

// ─── enviar ─────────────────────────────────────────────────────────────────

test("enviar: os registros vão como vieram, na ordem, com a diferença do relógio", async () => {
  const b = montar();
  const registros = [registro(2), registro(1)];
  // celular 3 horas adiantado
  const agora_aparelho = "2026-12-23T13:00:00.000Z";
  const r = await b.pedir("enviar", { campos: { registros }, agora_aparelho });
  assert.deepEqual(r.corpo, {
    success: true,
    registros: registros.map(({ id }) => ({ id, ok: true })),
    agora: AGORA.toISOString(),
    caiu: null,
    avisos: { x: "avisado" },
    caminhoes: [{ id: CAMINHAO }],
  });
  assert.deepEqual(b.args("cam_receber"), [
    { p_aparelho_id: APARELHO, p_diferenca_s: -10800, p_registros: registros },
  ]);
  assert.deepEqual(b.args("cam_aparelho_contato"), [
    { p_id: APARELHO, p_diferenca_s: -10800, p_versao: "2026.12.23" },
  ]);
});

test("enviar: lote que não é lista, com registro demais ou grande demais não vai ao banco", async () => {
  const b = montar();
  for (const registros of [undefined, "[]", { 0: registro(1) }]) {
    recusou(await b.pedir("enviar", { campos: { registros } }), 400, "PEDIDO");
  }
  const cheio = Array.from({ length: MAX_REGISTROS }, (_, i) => registro(i));
  const gordo = registro(99, { texto: "á".repeat(MAX_REGISTRO / 2) }); // 2 bytes por letra
  for (const registros of [
    [...cheio, registro(98)],
    [registro(1), gordo],
  ]) {
    recusou(await b.pedir("enviar", { campos: { registros } }), 413, "TAMANHO");
  }
  assert.equal(b.args("cam_receber").length, 0);

  assert.equal((await b.pedir("enviar", { campos: { registros: cheio } })).status, 200);
});

test("enviar: celular apagado do banco no meio do pedido é desconhecido", async () => {
  const sumiu = () => new Falha("42501", "celular não encontrado");
  const b = montar({ banco: { cam_receber: sumiu } });
  recusou(await b.pedir("enviar", BONS.enviar), 401, "CELULAR_CAIU", "desconhecido");
  // o outro 42501 é falha nossa: dizer "caiu" faria o celular desistir do que guardou
  const semChave = montar({ banco: { cam_receber: () => new Falha("42501", "Acesso negado") } });
  recusou(await semChave.pedir("enviar", BONS.enviar), 503, "TENTE_DE_NOVO");
});

// ─── celular que não vale ───────────────────────────────────────────────────

test("celular desconhecido: 401 em toda ação; segredo malfeito nem vai ao banco", async () => {
  for (const acao of Object.keys(BONS).filter((a) => a !== "entrar")) {
    const b = montar();
    const outro = { ...BONS[acao], celular: "x".repeat(43) };
    recusou(await b.pedir(acao, outro), 401, "CELULAR_CAIU", "desconhecido");
    assert.deepEqual(b.args("cam_aparelho_ver"), [{ p_resumo: sha("x".repeat(43)) }]);

    const curto = { ...BONS[acao], celular: "x".repeat(31) };
    recusou(await b.pedir(acao, curto), 401, "CELULAR_CAIU", "desconhecido");
    assert.deepEqual(b.nomes(), ["cam_aparelho_ver"], acao);
  }
});

test("celular cancelado ou vencido: só entrega o que guardou, e nada volta para ele", async () => {
  for (const caiu of ["cancelado", "vencido"] as const) {
    for (const acao of ["baixar", "situacao", "ler_foto", "fotos"]) {
      const b = montar({ caiu });
      recusou(await b.pedir(acao, BONS[acao]), 401, "CELULAR_CAIU", caiu);
      assert.deepEqual(b.nomes(), ["cam_aparelho_ver"], acao);
    }

    const envio = montar({ caiu });
    const r = await envio.pedir("enviar", BONS.enviar);
    assert.deepEqual(
      [r.status, Object.keys(r.corpo)],
      [200, ["success", "registros", "agora", "caiu"]]
    );
    assert.equal(r.corpo.caiu, caiu);
    assert.equal(envio.args("cam_receber").length, 1);

    const foto = montar({ caiu });
    assert.deepEqual((await foto.pedir("arquivo", BONS.arquivo)).corpo, {
      success: true,
      ok: true,
      caiu,
    });
    assert.equal(foto.guardados.length, 1);
    for (const b of [envio, foto]) assert.equal(b.args("cam_aparelho_contato").length, 0);
  }
});

// ─── arquivo ────────────────────────────────────────────────────────────────

test("arquivo: guarda no caminho da empresa e só depois diz que chegou", async () => {
  const b = montar({ foto: { ponto: "frente" } });
  const ordem: string[] = [];
  const { rpc, guardar } = b.deps;
  b.deps.rpc = (nome, args) => (ordem.push(nome), rpc(nome, args));
  b.deps.guardar = (...a) => (ordem.push("guardar"), guardar(...a));

  const r = await b.pedir("arquivo", {
    campos: { id: ARQUIVO.toUpperCase() },
    arquivo: JPEG,
  });
  assert.deepEqual(r.corpo, { success: true, ok: true, caiu: null });
  const caminho = `${EMPRESA}/2026/11/${ARQUIVO}.jpg`; // o dia em que o registro chegou, não hoje
  assert.deepEqual(b.guardados, [{ caminho, bytes: JPEG, mime: "image/jpeg" }]);
  assert.deepEqual(b.args("cam_arquivo_ver"), [{ p_aparelho_id: APARELHO, p_arquivo_id: ARQUIVO }]);
  assert.deepEqual(b.args("cam_arquivo_chegou"), [
    {
      p_arquivo_id: ARQUIVO,
      p_ref: `campo-arquivos/${caminho}`,
      p_mime: "image/jpeg",
      p_tamanho: 64,
      p_sha256: sha(JPEG),
    },
  ]);
  assert.deepEqual(ordem, [
    "cam_aparelho_ver",
    "cam_arquivo_ver",
    "guardar",
    "cam_arquivo_chegou",
    "cam_aparelho_contato",
  ]);
  assert.equal(b.leituras.length, 0); // só a do painel e a do comprovante vão à IA
});

test("arquivo: o tipo sai do conteúdo, e o áudio nunca vai à IA", async () => {
  const casos: [Uint8Array, string, string][] = [
    [WEBM, "audio/webm", "webm"],
    [MP4, "audio/mp4", "mp4"],
    [OGG, "audio/ogg", "ogg"],
  ];
  for (const [bytes, mime, ext] of casos) {
    const b = montar({ foto: { bytes } }); // o registro disse "km", mas veio áudio
    const r = await b.pedir("arquivo", { campos: { id: ARQUIVO }, arquivo: bytes });
    assert.equal(r.status, 200);
    assert.deepEqual(b.guardados[0], {
      caminho: `${EMPRESA}/2026/11/${ARQUIVO}.${ext}`,
      bytes,
      mime,
    });
    assert.equal(b.leituras.length, 0);
  }
  for (const bytes of [PNG, bytesDe("%PDF-1.7"), bytesDe("<html>"), bytesDe([0xff, 0xd8])]) {
    const b = montar({ foto: { bytes } });
    const r = await b.pedir("arquivo", { campos: { id: ARQUIVO }, arquivo: bytes });
    recusou(r, 415, "TIPO");
    assert.equal(b.guardados.length, 0);
  }
});

test("tipoDoArquivo: a foto HEIC do iPhone não passa por áudio MP4", () => {
  for (const marca of ["heic", "heix", "hevc", "mif1", "msf1", "avif"]) {
    assert.equal(tipoDoArquivo(caixaMp4(marca)), null, marca);
  }
  for (const marca of ["isom", "iso5", "mp42", "M4A ", "dash"]) {
    assert.equal(tipoDoArquivo(caixaMp4(marca))?.mime, "audio/mp4", marca);
  }
  assert.equal(tipoDoArquivo(new Uint8Array()), null);
});

test("arquivo: recusas definitivas e o registro que ainda não chegou", async () => {
  const b = montar();
  const pedir = (id: unknown, arquivo: Uint8Array | null) =>
    b.pedir("arquivo", { campos: { id }, arquivo });

  recusou(await pedir("nao-e-uuid", JPEG), 400, "PEDIDO");
  recusou(await pedir(ARQUIVO, null), 400, "PEDIDO");
  recusou(await pedir(ARQUIVO, new Uint8Array()), 400, "PEDIDO");
  const grande = bytesDe([0xff, 0xd8, 0xff], MAX_ARQUIVO + 1);
  recusou(await pedir(ARQUIVO, grande), 413, "TAMANHO");
  assert.equal(b.args("cam_arquivo_ver").length, 0);

  const outra = bytesDe([0xff, 0xd8, 0xff, 0xe1]);
  recusou(await pedir(ARQUIVO, outra), 409, "RESUMO");
  recusou(await pedir(APARELHO, JPEG), 404, "ARQUIVO"); // id que nenhum registro citou
  assert.deepEqual([b.guardados, b.args("cam_arquivo_chegou")], [[], []]);
  assert.equal(b.args("cam_aparelho_contato").length, 0);

  // no teto exato, passa
  const justa = bytesDe([0xff, 0xd8, 0xff], MAX_ARQUIVO);
  const c = montar({ foto: { bytes: justa } });
  assert.equal((await c.pedir("arquivo", { campos: { id: ARQUIVO }, arquivo: justa })).status, 200);
});

test("arquivo: o registro que disse 'sem foto' não ganha foto depois", async () => {
  const semFoto = { ponto: "km", sha256: null, dia: "2026-11-30", chegou: false };
  const b = montar({ banco: { cam_arquivo_ver: () => semFoto } });
  recusou(await b.pedir("arquivo", BONS.arquivo), 409, "RESUMO");
  assert.equal(b.guardados.length, 0);
});

test("arquivo: repetido responde certo sem gravar nem ler de novo", async () => {
  const b = montar();
  const primeira = await b.pedir("arquivo", BONS.arquivo);
  assert.deepEqual([b.guardados.length, b.leituras.length], [1, 1]);
  const segunda = await b.pedir("arquivo", BONS.arquivo);
  assert.deepEqual(segunda, primeira);
  assert.deepEqual([b.guardados.length, b.leituras.length], [1, 1]);
  assert.equal(b.args("cam_arquivo_chegou").length, 1);
});

test("arquivo: Storage ou banco que falha no meio é tentar de novo, no mesmo caminho", async () => {
  let falhas = 0;
  const b = montar({
    foto: { ponto: "frente" },
    banco: { cam_arquivo_chegou: () => (falhas++ ? null : new Falha("57014", "demorou")) },
  });
  const { guardar } = b.deps;
  b.deps.guardar = async () => ({ ok: false });
  recusou(await b.pedir("arquivo", BONS.arquivo), 503, "TENTE_DE_NOVO");
  assert.equal(b.args("cam_arquivo_chegou").length, 0);

  b.deps.guardar = guardar;
  recusou(await b.pedir("arquivo", BONS.arquivo), 503, "TENTE_DE_NOVO");
  assert.equal((await b.pedir("arquivo", BONS.arquivo)).status, 200);
  assert.equal(b.guardados[0].caminho, b.guardados[1].caminho);
});

// ─── O número na foto ───────────────────────────────────────────────────────

/** O tipo no pedido e o ponto no registro. */
const TIPOS = [
  ["km", "km"],
  ["litros", "comprovante"],
] as const;

test("ler_foto: a mesma foto por ler_foto, de novo e por arquivo é lida uma vez só", async () => {
  for (const [tipo, ponto] of TIPOS) {
    const b = montar({ foto: { ponto } });
    const { modelo, ms, ...leitura } = LIDA[tipo];
    const lida = { success: true, ...leitura };
    assert.deepEqual((await b.pedir("ler_foto", fotoPara(tipo))).corpo, lida);
    assert.deepEqual((await b.pedir("ler_foto", fotoPara(tipo))).corpo, lida);
    await b.pedir("arquivo", BONS.arquivo);
    assert.deepEqual(b.leituras, [{ empresaId: EMPRESA, bytes: JPEG, tipo }]);
    assert.deepEqual(b.args("cam_leitura_gravar"), [
      {
        p_empresa_id: EMPRESA,
        p_sha256: sha(JPEG),
        p_tipo: tipo,
        p_numero: leitura.numero,
        p_certeza: leitura.certeza,
        p_motivo: null,
        p_modelo: "ia-teste",
        p_ms: 10,
      },
    ]);
  }
});

test("ler_foto: a KM já lida não volta como litros; as duas leituras gastam o mesmo limite", async () => {
  const b = montar();
  assert.equal((await b.pedir("ler_foto", fotoPara("km"))).corpo.numero, 45678);
  assert.equal((await b.pedir("ler_foto", fotoPara("litros"))).corpo.numero, 108.4);
  assert.deepEqual(
    b.tentativas.map((t) => t.escopo),
    ["portal-campo-ler_foto", "portal-campo-ler_foto"]
  );
});

test("arquivo: a foto do painel e a do comprovante são lidas depois da resposta", async () => {
  for (const [tipo, ponto] of TIPOS) {
    let responder = (_: LeituraDaIA) => {};
    const demora = new Promise<LeituraDaIA>((certo) => (responder = certo));
    const tarefas: Promise<unknown>[] = [];
    const b = montar({
      foto: { ponto },
      deps: { lerFoto: () => demora, depois: (t) => void tarefas.push(t) },
    });

    assert.equal((await b.pedir("arquivo", BONS.arquivo)).status, 200); // a IA ainda não respondeu
    assert.equal(b.args("cam_leitura_gravar").length, 0);
    assert.equal(tarefas.length, 2); // a leitura e o contato: fora do depois(), a função morre antes
    responder(LIDA[tipo]);
    await Promise.all(tarefas);
    assert.deepEqual(
      b.args("cam_leitura_gravar").map((a) => [a.p_tipo, a.p_numero]),
      [[tipo, LIDA[tipo].numero]]
    );
  }
});

test("ler_foto: sem cota, IA fora do ar ou exceção não vira erro, e nada fica gravado", async () => {
  const falhas: Deps["lerFoto"][] = [
    async () => null,
    async () => {
      throw new TypeError(`caiu com ${TELEFONE}`);
    },
    () => {
      throw new Error("nem começou");
    },
  ];
  for (const lerFoto of falhas) {
    const b = montar({ deps: { lerFoto } });
    assert.deepEqual(await b.pedir("ler_foto", BONS.ler_foto), {
      status: 200,
      corpo: { success: true, numero: null, certeza: null, motivo: "sem_leitura" },
    });
    assert.equal((await b.pedir("arquivo", BONS.arquivo)).status, 200);
    assert.equal(b.args("cam_leitura_gravar").length, 0); // na próxima vez, tenta ler
  }
});

/** O que a pessoa recebe, e o banco guarda, quando a IA diz isto. */
async function conferida(tipo: TipoDeLeitura, dita: Partial<LeituraDaIA>) {
  const b = montar({ deps: { lerFoto: async () => ({ ...LIDA[tipo], ...dita }) } });
  const { numero, certeza, motivo } = (await b.pedir("ler_foto", fotoPara(tipo))).corpo;
  const { p_numero, p_certeza, p_motivo } = b.args("cam_leitura_gravar")[0];
  assert.deepEqual([p_numero, p_certeza, p_motivo], [numero, certeza, motivo]);
  return [numero, certeza, motivo];
}

test("KM: só vale número inteiro de 1 a 3.000.000", async () => {
  for (const numero of [1, 3_000_000]) {
    assert.deepEqual(await conferida("km", { numero }), [numero, "alta", null]);
  }
  for (const numero of [0, -5, 3_000_001, 45678.5, NaN, Infinity]) {
    assert.deepEqual(await conferida("km", { numero }), [null, null, "fora_da_faixa"]);
  }
  const escura = await conferida("km", { numero: null, motivo: "escura" });
  assert.deepEqual(escura, [null, null, "escura"]);
});

test("litros: de 1 a 2.000, com duas casas", async () => {
  for (const [dito, numero] of [
    [1, 1],
    [108.4, 108.4],
    [123.456, 123.46],
    [2000.004, 2000],
  ]) {
    assert.deepEqual(await conferida("litros", { numero: dito }), [numero, "media", null]);
  }
  // 123456: a IA perdeu a vírgula de 123,456
  for (const numero of [0, -5, 0.99, 2000.01, 123456, NaN, Infinity]) {
    assert.deepEqual(await conferida("litros", { numero }), [null, null, "fora_da_faixa"]);
  }
  const semPapel = await conferida("litros", { numero: null, motivo: "sem_comprovante" });
  assert.deepEqual(semPapel, [null, null, "sem_comprovante"]);
});

test("ler_foto: banco que não guarda a leitura não tira o número da pessoa", async () => {
  const b = montar({ banco: { cam_leitura_gravar: () => new Falha("57014", "demorou") } });
  assert.equal((await b.pedir("ler_foto", BONS.ler_foto)).corpo.numero, 45678);
  assert.deepEqual(b.avisos, ["ler_foto: cam_leitura_gravar, 57014"]);
});

test("ler_foto: só KM ou litros, só foto, e até 2 MB", async () => {
  const b = montar();
  for (const tipo of [undefined, "", "KM", "comprovante", "constructor", 1, ["km"]]) {
    recusou(await b.pedir("ler_foto", fotoPara(tipo)), 400, "PEDIDO");
  }
  const campos = { tipo: "litros" };
  recusou(await b.pedir("ler_foto", { campos }), 400, "PEDIDO");
  for (const arquivo of [WEBM, PNG]) {
    recusou(await b.pedir("ler_foto", { campos, arquivo }), 415, "TIPO");
  }
  const grande = bytesDe([0xff, 0xd8, 0xff], MAX_ARQUIVO + 1);
  recusou(await b.pedir("ler_foto", { campos, arquivo: grande }), 413, "TAMANHO");
  assert.equal(b.leituras.length, 0);
});

// ─── Limites ────────────────────────────────────────────────────────────────

test("limites: entrada por internet e por link, o resto por celular; só a leitura falha fechada", async () => {
  const b = montar();
  for (const acao of ["entrar", "enviar", "arquivo", "fotos", "ler_foto"]) {
    await b.pedir(acao, BONS[acao]);
  }
  const vistos = b.tentativas.map(({ escopo, limites, fechado }) => [
    escopo,
    limites.map((l) => `${l.tipo} ${l.valor}`),
    fechado,
  ]);
  assert.deepEqual(vistos, [
    ["portal-campo-entrar", ["ip 203.0.113.7"], false],
    ["portal-campo-link", [`conta ${sha(LINK)}`], false],
    ["portal-campo-enviar", [`conta ${APARELHO}`], false],
    ["portal-campo-arquivo", [`conta ${APARELHO}`], false],
    ["portal-campo-ler_foto", [`conta ${APARELHO}`], true],
    ["portal-campo-fotos", [`conta ${APARELHO}`], false],
  ]);
  // a faxina de auth_rate_limit apaga janelas com mais de um dia
  for (const { janela, limites } of b.tentativas) {
    assert.ok(janela > 0 && janela <= 86_400 && limites[0].max > 0);
  }
});

test("limite estourado: 429 sem tocar em nada; a foto fica sem leitura, sem erro", async () => {
  const cheio = { deps: { tentativa: async () => ({ permitido: false, chaves: {} }) } };
  for (const [acao, funcao] of [
    ["entrar", "cam_aparelho_liberar"],
    ["enviar", "cam_receber"],
    ["arquivo", "cam_arquivo_chegou"],
    ["fotos", "cam_ferramenta_fotos"],
  ]) {
    const b = montar(cheio);
    recusou(await b.pedir(acao, BONS[acao]), 429, "LIMITE");
    assert.deepEqual([b.args(funcao), b.guardados], [[], []]);
  }
  const b = montar(cheio);
  const r = await b.pedir("ler_foto", BONS.ler_foto);
  assert.deepEqual([r.status, r.corpo.motivo, b.leituras], [200, "sem_leitura", []]);
});

test("limitador fora do ar: a pessoa trabalha; só a leitura por IA para", async () => {
  const caido = async () => {
    throw new Error("limitador caiu");
  };
  for (const acao of ["entrar", "enviar", "arquivo", "fotos"]) {
    const b = montar({ deps: { tentativa: caido } });
    assert.equal((await b.pedir(acao, BONS[acao])).status, 200, acao);
    assert.equal(b.leituras.length, 0);
  }
  const b = montar({ deps: { tentativa: caido } });
  const r = await b.pedir("ler_foto", BONS.ler_foto);
  assert.deepEqual([r.status, r.corpo.motivo, b.leituras], [200, "sem_leitura", []]);
});

// ─── As fotos cadastradas das ferramentas ───────────────────────────────────

test("fotos: endereço curto só do que o banco devolve; a que sumiu do Storage fica de fora", async () => {
  const outra = "77777777-7777-4777-8777-777777777777";
  const pedidos: unknown[] = [];
  const b = montar({
    banco: {
      cam_ferramenta_fotos: () => [
        { id: FERRAMENTA, ref: FOTO_DELA },
        { id: outra, ref: `inspecoes/${EMPRESA}/sumiu.jpg` },
      ],
    },
    deps: {
      assinar: async (empresa, refs) => {
        pedidos.push([empresa, refs.length]);
        return new Map([[FOTO_DELA, "https://arquivos.teste/cones"]]);
      },
    },
  });
  const r = await b.pedir("fotos", { campos: { ids: [FERRAMENTA, outra] } });
  assert.deepEqual(r.corpo, {
    success: true,
    fotos: [{ id: FERRAMENTA, url: "https://arquivos.teste/cones" }],
  });
  assert.deepEqual(pedidos, [[EMPRESA, 2]]);
  assert.deepEqual(b.args("cam_ferramenta_fotos"), [
    { p_aparelho_id: APARELHO, p_ids: [FERRAMENTA, outra] },
  ]);
});

test("fotos: lista que não é de ids ou longa demais não vai ao banco", async () => {
  for (const [ids, status, codigo] of [
    [undefined, 400, "PEDIDO"],
    [["x"], 400, "PEDIDO"],
    [Array(MAX_FOTOS + 1).fill(FERRAMENTA), 413, "TAMANHO"],
  ] as const) {
    const b = montar();
    recusou(await b.pedir("fotos", { campos: { ids } }), status, codigo);
    assert.equal(b.args("cam_ferramenta_fotos").length, 0);
  }
});

// ─── Banco fora do ar e log ─────────────────────────────────────────────────

const PRINCIPAIS: Record<string, string[]> = {
  entrar: ["cam_aparelho_liberar", "cam_baixar"],
  baixar: ["cam_aparelho_ver", "cam_baixar"],
  enviar: ["cam_aparelho_ver", "cam_receber"],
  situacao: ["cam_aparelho_ver", "cam_situacao_caminhao"],
  arquivo: ["cam_aparelho_ver", "cam_arquivo_ver", "cam_arquivo_chegou"],
  ler_foto: ["cam_aparelho_ver", "cam_leitura_ver"],
  fotos: ["cam_aparelho_ver", "cam_ferramenta_fotos"],
};
/** O que nunca pode sair daqui, nem para o celular nem para o log. */
const PESSOAIS = [PESSOA.nome, CPF, TELEFONE, SEGREDO, LINK, "texto da pessoa"];
const mensagemCrua = PESSOAIS.join(" ");

test("banco fora do ar em qualquer função: 503 com frase simples, sem a mensagem do banco", async () => {
  const erros: ((args: Args) => unknown)[] = [
    () => new Falha("57014", mensagemCrua),
    () => new Falha("P0001", mensagemCrua),
    () => new Falha(undefined, mensagemCrua), // sem rede: o supabase-js não dá código
    () => {
      throw new TypeError(mensagemCrua);
    },
  ];
  for (const [acao, funcoes] of Object.entries(PRINCIPAIS)) {
    for (const funcao of funcoes) {
      for (const erro of erros) {
        const b = montar({ banco: { [funcao]: erro } });
        const r = await b.pedir(acao, BONS[acao]);
        recusou(r, 503, "TENTE_DE_NOVO");
        const saiu = JSON.stringify([r, b.avisos]);
        for (const p of PESSOAIS) assert.ok(!saiu.includes(p), `${acao}, ${funcao}: ${p}`);
        assert.equal(b.avisos.length, 1);
        assert.ok(b.avisos[0].startsWith(`${acao}: `));
      }
    }
  }
});

test("contato que falha depois da resposta só vai para o log", async () => {
  const b = montar({ banco: { cam_aparelho_contato: () => new Falha("57014", mensagemCrua) } });
  assert.equal((await b.pedir("baixar")).status, 200);
  assert.deepEqual(b.avisos, ["contato: cam_aparelho_contato, 57014"]);
});

test("nada pessoal no aviso(), venha o erro de onde vier", async () => {
  const estoura = async () => {
    throw new Error(mensagemCrua);
  };
  const avisos: string[] = [];
  const dados = { campos: { registros: [registro(1, { texto: "texto da pessoa" })] } };
  for (const deps of [
    { guardar: estoura },
    { guardar: async () => ({ ok: false }) },
    { tentativa: estoura },
    { liberar: estoura },
    { lerFoto: estoura },
    { assinar: estoura },
  ]) {
    const b = montar({ deps });
    for (const acao of Object.keys(BONS)) {
      await b.pedir(acao, acao === "enviar" ? dados : BONS[acao]);
    }
    assert.ok(b.avisos.length > 0);
    avisos.push(...b.avisos);
  }
  for (const p of PESSOAIS) assert.ok(!avisos.join("\n").includes(p), p);
  assert.deepEqual(
    [...new Set(avisos)],
    [
      "arquivo: Error",
      "arquivo: o Storage não guardou",
      "entrar: limitador (Error)",
      "link: limitador (Error)",
      "enviar: limitador (Error)",
      "arquivo: limitador (Error)",
      "ler_foto: limitador (Error)",
      "fotos: limitador (Error)",
      "link: Error",
      "ler_foto: IA (Error)",
      "fotos: Error",
    ]
  );
});

test("ação que não existe não vai ao banco", async () => {
  const b = montar();
  for (const acao of ["", "apagar", "constructor", "__proto__"]) {
    recusou(await b.pedir(acao), 400, "PEDIDO");
  }
  assert.deepEqual([b.chamadas, b.avisos], [[], []]);
});

// ─── Relógio ────────────────────────────────────────────────────────────────

test("diferença do relógio: servidor menos celular, em segundos inteiros", () => {
  const casos: [string | null, number][] = [
    ["2026-12-23T10:00:00.000Z", 0],
    ["2026-12-23T13:00:00Z", -10800], // celular 3 horas adiantado
    ["2026-12-23T09:50:00Z", 600], // 10 minutos atrasado
    ["2026-12-23T07:00:00-03:00", 0], // o fuso conta
    ["2026-12-23T09:59:58.600Z", 1],
    ["1970-01-01T00:00:00Z", 1_798_020_000], // bateria acabou: o relógio voltou ao começo
    // não é data, não tem fuso ou não cabe no integer do banco: sem correção
    [null, 0],
    ["", 0],
    ["ontem", 0],
    ["2026-12-23", 0],
    ["2026-12-23T10:00:00", 0],
    ["2026-13-45T99:00:00Z", 0],
    ["0001-01-01T00:00:00Z", 0],
  ];
  for (const [aparelho, s] of casos)
    assert.equal(diferencaDoRelogio(AGORA, aparelho), s, `${aparelho}`);

  // é o que o _cam_corrigir espera: hora do celular + diferença = hora certa
  assert.match(SQL, /v := v \+ make_interval\(secs => p_diferenca_s\);/);
  const noCelular = Date.parse("2026-12-23T12:30:00Z"); // marcado às 9h30 de verdade
  const certa = noCelular + diferencaDoRelogio(AGORA, "2026-12-23T13:00:00Z") * 1000;
  assert.equal(new Date(certa).toISOString(), "2026-12-23T09:30:00.000Z");
});

// ─── Ler o pedido ───────────────────────────────────────────────────────────

const URL_TESTE = "http://localhost/portal-campo";
const comJson = (corpo: BodyInit, headers: Record<string, string> = {}) =>
  new Request(URL_TESTE, {
    method: "POST",
    body: corpo,
    headers: { "content-type": "application/json", ...headers },
  });
function comArquivo(campos: Record<string, string>, bytes: Uint8Array, nome = "arquivo") {
  const form = new FormData();
  for (const [k, v] of Object.entries(campos)) form.append(k, v);
  form.append("arquivo", new Blob([bytes as BlobPart], { type: "image/jpeg" }), nome);
  return new Request(URL_TESTE, { method: "POST", body: form });
}
async function pedidoDe(req: Request): Promise<Pedido> {
  const p = await lerPedido(req);
  assert.ok(!("status" in p), JSON.stringify(p));
  return p;
}
async function recusaDe(req: Request): Promise<Resposta> {
  const p = await lerPedido(req);
  assert.ok("status" in p, "era para recusar");
  return p;
}

test("lerPedido: JSON com os campos da ação separados e o IP do gateway", async () => {
  const corpo = {
    acao: "situacao",
    celular: SEGREDO,
    agora_aparelho: AGORA.toISOString(),
    versao: "2026.12.23",
    caminhao_id: CAMINHAO,
  };
  const ip = { "x-forwarded-for": "10.0.0.1, 203.0.113.7" };
  assert.deepEqual(
    await pedidoDe(comJson(JSON.stringify(corpo), ip)),
    pedido("situacao", { campos: { caminhao_id: CAMINHAO } })
  );
  // campo que falta ou de outro tipo não derruba: quem recusa é a ação
  assert.deepEqual(await pedidoDe(comJson('{"acao": 1, "celular": {}, "versao": 7}')), {
    acao: "",
    celular: "",
    agora_aparelho: null,
    versao: null,
    campos: {},
    arquivo: null,
    ip: null,
  });
});

test("lerPedido: multipart com o arquivo; um PNG chamado .jpg é recusado pelo conteúdo", async () => {
  const campos = { acao: "arquivo", celular: SEGREDO, id: ARQUIVO };
  const p = await pedidoDe(comArquivo(campos, JPEG));
  assert.deepEqual([p.acao, p.celular, p.campos], ["arquivo", SEGREDO, { id: ARQUIVO }]);
  assert.deepEqual(p.arquivo, JPEG);
  assert.equal((await tratar(p, montar().deps)).status, 200);

  const daFoto = { acao: "ler_foto", celular: SEGREDO, tipo: "litros" };
  const litros = await pedidoDe(comArquivo(daFoto, JPEG));
  assert.equal((await tratar(litros, montar().deps)).corpo.numero, 108.4);

  const png = await pedidoDe(comArquivo(campos, PNG, "painel.jpg"));
  recusou(await tratar(png, montar({ foto: { bytes: PNG } }).deps), 415, "TIPO");
});

test("lerPedido: recusa por tamanho só depois de receber tudo, senão a resposta não chega ao celular", async () => {
  const pedaco = new Uint8Array(64 * 1024);
  const casos: [string, number, boolean][] = [
    ["application/json", MAX_JSON + 1, true],
    ["Multipart/Form-Data; boundary=x", MAX_CORPO + 1, true],
    ["multipart/form-data; boundary=x", MAX_DESCARTE, true],
    ["multipart/form-data; boundary=x", MAX_DESCARTE + 1, false], // isto não é celular da equipe
  ];
  for (const [tipo, tamanho, ateOFim] of casos) {
    let falta = tamanho;
    const read = async () => {
      if (!falta) return { done: true };
      const value = pedaco.subarray(0, Math.min(falta, pedaco.length));
      falta -= value.length;
      return { done: false, value };
    };
    const req = {
      method: "POST",
      headers: new Headers({ "content-type": tipo, "content-length": String(tamanho) }),
      body: { getReader: () => ({ read }) },
    } as unknown as Request;
    recusou(await recusaDe(req), 413, "TAMANHO");
    assert.equal(falta, ateOFim ? 0 : tamanho, `${tipo} ${tamanho}`);
  }
});

const emFluxo = (tipo: string, body: ReadableStream) =>
  new Request(URL_TESTE, {
    method: "POST",
    body,
    headers: { "content-type": tipo },
    duplex: "half",
  } as RequestInit);

test("lerPedido: sem o cabeçalho, mede o que chegou", async () => {
  const semTamanho = (tipo: string, tamanho: number) =>
    emFluxo(tipo, new Blob([new Uint8Array(tamanho)]).stream());
  recusou(await recusaDe(semTamanho("application/json", MAX_JSON + 1)), 413, "TAMANHO");
  const multipart = "multipart/form-data; boundary=x";
  recusou(await recusaDe(semTamanho(multipart, MAX_CORPO + 1)), 413, "TAMANHO");
  // quem manda sem parar é cortado
  const pedaco = new Uint8Array(64 * 1024);
  let mandou = 0;
  const semFim = new ReadableStream({
    pull: (c) => (c.enqueue(pedaco), void (mandou += pedaco.length)),
  });
  recusou(await recusaDe(emFluxo("application/json", semFim)), 413, "TAMANHO");
  assert.ok(mandou <= MAX_DESCARTE + 4 * pedaco.length, `leu ${mandou}`);
  // a foto de 2 MB cabe, com os campos em volta
  const foto = bytesDe([0xff, 0xd8, 0xff], MAX_ARQUIVO);
  const campos = { acao: "ler_foto", tipo: "km" };
  assert.equal((await pedidoDe(comArquivo(campos, foto))).arquivo?.length, MAX_ARQUIVO);
});

test("lerPedido: o que não se entende é 400; a internet que cai no meio é tentar de novo", async () => {
  recusou(await recusaDe(new Request(URL_TESTE)), 405, "METODO");
  for (const corpo of ["", "{", "null", "não é json"]) {
    recusou(await recusaDe(comJson(corpo)), 400, "PEDIDO");
  }
  const quebrado = comJson("--x", { "content-type": "multipart/form-data; boundary=x" });
  recusou(await recusaDe(quebrado), 400, "PEDIDO");
  const caiu = new ReadableStream({ pull: (c) => c.error(new TypeError("caiu")) });
  recusou(await recusaDe(emFluxo("application/json", caiu)), 503, "TENTE_DE_NOVO");
});

test("lerPedido: tira o que o jsonb recusa, sem mexer no resto do texto", async () => {
  const texto = 'freio "ruim" 🚛 no ' + "\ud83d" + "pátio" + "\0" + "\udc00.";
  const p = await pedidoDe(comJson(JSON.stringify({ acao: "enviar", registros: [{ texto }] })));
  assert.deepEqual(p.campos, { registros: [{ texto: 'freio "ruim" 🚛 no pátio.' }] });
});

// node --test supabase/functions/mcp-oauth/envio-tela.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { acaoConcluirEnvio, acaoLinkEnvio, type UsuarioTela } from "./envio-tela.ts";
import { criarFakeAdmin, type ChamadaFake } from "../_shared/conector/testes/fake-admin.ts";

const E = "00000000-0000-4000-8000-000000000001";
const OP = "00000000-0000-4000-8000-000000000010";
const AT = "00000000-0000-4000-8000-000000000020";
const LINK = "00000000-0000-4000-8000-000000000030";
const UC = "00000000-0000-4000-8000-0000000000b1";
const OUTRO = "00000000-0000-4000-8000-0000000000b2";
const AUT = "00000000-0000-4000-8000-0000000000a1";
const AGORA = new Date("2026-10-08T12:00:00Z");
const C1 = `${E}/2026/10/u1-Edital.pdf`;
const C2 = `${E}/2026/10/u2-Proposta.xlsx`;

const uc: UsuarioTela = {
  id: UC,
  email: "u@exemplo.test",
  nome: "Usuário Teste",
  senhaProvisoria: false,
  senhaAlteradaEm: null,
};

const AUTORIZACAO = {
  id: AUT,
  usuario_email: "u@exemplo.test",
  criado_em: "2026-10-01T12:00:00Z",
  revogado_em: null,
};
const DONO = {
  id: UC,
  nome_completo: "Quem Gerou",
  email: "u@exemplo.test",
  ativo: true,
  deleted_at: null,
  senha_alterada_em: null,
};

const EDITOR = {
  id: "v1",
  perfil: "Usuario",
  ativo: true,
  permissoes: { Oportunidades: { Lista: { editar: true }, Arquivos: { criar: true } } },
};

const linkBase = (extra: Record<string, unknown> = {}) => ({
  id: LINK,
  empresa_id: E,
  autorizacao_id: AUT,
  usuario_custom_id: UC,
  alvo: "oportunidade",
  oportunidade_id: OP,
  atestado_id: null,
  bucket: "anexos-oportunidade",
  arquivos: [
    { indice: 1, nome: "Edital.pdf", tipo: "pdf", categoria: "edital", pasta: null, caminho: C1 },
    {
      indice: 2,
      nome: "Proposta.xlsx",
      tipo: "xlsx",
      categoria: null,
      pasta: "Envelope 01 – Proposta",
      caminho: C2,
    },
  ],
  registrados: [],
  expira_em: "2026-10-08T13:00:00Z",
  usado_em: null,
  usado_por: null,
  ...extra,
});

function montar(
  opcoes: {
    link?: Record<string, unknown> | null;
    vinculo?: Record<string, unknown> | null;
    autorizacao?: Record<string, unknown> | null;
    dono?: Record<string, unknown> | null;
    empresa?: Record<string, unknown>;
    noStorage?: string[];
  } = {}
) {
  const noStorage = new Set(opcoes.noStorage ?? []);
  return criarFakeAdmin(
    (c: ChamadaFake) => {
      if (c.tabela === "mcp_link_envio" && c.op === "select") {
        return { data: opcoes.link === undefined ? linkBase() : opcoes.link };
      }
      if (c.tabela === "usuario_empresa") {
        return { data: opcoes.vinculo === undefined ? EDITOR : opcoes.vinculo };
      }
      if (c.tabela === "conector_autorizacao")
        return { data: opcoes.autorizacao === undefined ? AUTORIZACAO : opcoes.autorizacao };
      if (c.tabela === "usuario_custom")
        return { data: opcoes.dono === undefined ? DONO : opcoes.dono };
      if (c.tabela === "empresa")
        return {
          data: {
            id: E,
            nome: "Empresa Teste",
            nome_fantasia: null,
            ativo: true,
            deleted_at: null,
            conector_claude: true,
            ...opcoes.empresa,
          },
        };
      if (c.tabela === "mcp_link_envio" && c.op === "update") return { data: { id: LINK } };
      if (c.tabela === "arquivo_oportunidade" && c.op === "insert") {
        const linhas = c.payload as Record<string, unknown>[];
        return { data: linhas.map((l, i) => ({ id: `arq-${i + 1}`, url: l.url })) };
      }
      if (c.tabela === "oportunidade")
        return { data: { id: OP, nome: "PE 012/2026 - Iluminação" } };
      if (c.tabela === "acervo_atestado")
        return { data: { id: AT, numero: "123/2024", objeto: "Obra" } };
      return undefined;
    },
    (c) => {
      if (c.metodo !== "list") return undefined;
      const [pasta, { search }] = c.args as [string, { search: string }];
      return {
        data: noStorage.has(`${pasta}/${search}`) ? [{ name: search, metadata: { size: 9 } }] : [],
      };
    }
  );
}

const corpo = async (r: Response) => ({ status: r.status, json: await r.json() });

test("link_envio: link inexistente → 404", async () => {
  const sem = montar({ link: null });
  assert.deepEqual(await corpo(await acaoLinkEnvio({ link_id: LINK }, uc, sem.admin, AGORA)), {
    status: 404,
    json: { success: false, error: "Link não encontrado" },
  });
  const invalido = montar();
  assert.equal((await acaoLinkEnvio({ link_id: "x" }, uc, invalido.admin, AGORA)).status, 404);
  assert.equal(invalido.chamadas.length, 0);
});

test("o estado de um envio direto não abre na página nem se conclui por ela → 404, nada gravado", async () => {
  const [a] = linkBase().arquivos;
  const direto = linkBase({
    arquivos: [{ ...a, envio_direto: { pedido: "p", tamanho: 9, sha256: "A".repeat(43) } }],
  });
  for (const acao of [
    (m: ReturnType<typeof montar>) => acaoLinkEnvio({ link_id: LINK }, uc, m.admin, AGORA),
    (m: ReturnType<typeof montar>) =>
      acaoConcluirEnvio({ link_id: LINK }, uc, m.admin, fetch, AGORA, async () => {}),
  ]) {
    const m = montar({ link: direto, noStorage: [C1] });
    assert.equal((await acao(m)).status, 404);
    assert.equal(
      m.chamadas.some((c) => c.op !== "select"),
      false
    );
    assert.equal(m.chamadasStorage.length, 0);
  }
});

test("link_envio: sessão de outro usuário no navegador não atrapalha (vale o dono do link)", async () => {
  const { admin } = montar();
  const r = await corpo(await acaoLinkEnvio({ link_id: LINK }, { ...uc, id: OUTRO }, admin, AGORA));
  assert.equal(r.status, 200);
  assert.equal(r.json.situacao, "pendente");
});

test("link_envio: sem vínculo ativo na empresa do link, ou sem a permissão do alvo → 403", async () => {
  const semVinculo = montar({ vinculo: null });
  const r1 = await corpo(await acaoLinkEnvio({ link_id: LINK }, uc, semVinculo.admin, AGORA));
  assert.equal(r1.status, 403);
  const vinc = semVinculo.chamadas.find((c) => c.tabela === "usuario_empresa")!;
  assert.deepEqual(
    vinc.filtros.filter((f) => f.metodo === "eq").map((f) => f.args),
    [
      ["usuario_email", "u@exemplo.test"],
      ["empresa_id", E],
      ["ativo", true],
    ]
  );
  const soArquivos = montar({
    link: linkBase({
      alvo: "atestado",
      oportunidade_id: null,
      atestado_id: AT,
      bucket: "certificados",
    }),
    vinculo: {
      perfil: "Usuario",
      ativo: true,
      permissoes: { Oportunidades: { Arquivos: { criar: true } } },
    },
  });
  assert.deepEqual(
    await corpo(await acaoLinkEnvio({ link_id: LINK }, uc, soArquivos.admin, AGORA)),
    {
      status: 403,
      json: {
        success: false,
        error: "Quem gerou este link não tem a permissão Oportunidades → Lista → editar no SIGO.",
        codigo: "sem_permissao",
      },
    }
  );
});

test("link_envio pendente: uma vaga por arquivo; token de upload só para o que falta", async () => {
  const { admin, chamadasStorage } = montar({ noStorage: [C1] });
  const { status, json } = await corpo(await acaoLinkEnvio({ link_id: LINK }, uc, admin, AGORA));
  assert.equal(status, 200);
  assert.deepEqual(
    { ...json, arquivos: undefined },
    {
      success: true,
      link_id: LINK,
      empresa: { id: E, nome: "Empresa Teste" },
      alvo: "oportunidade",
      alvo_nome: "PE 012/2026 - Iluminação",
      situacao: "pendente",
      expira_em: "2026-10-08T13:00:00Z",
      arquivos: undefined,
    }
  );
  assert.equal(json.arquivos[0].enviado, true);
  assert.equal(json.arquivos[0].upload, null);
  assert.deepEqual(json.arquivos[1], {
    indice: 2,
    nome: "Proposta.xlsx",
    tipo: "xlsx",
    categoria: null,
    pasta: "Envelope 01 – Proposta",
    enviado: false,
    upload: { bucket: "anexos-oportunidade", path: C2, token: json.arquivos[1].upload.token },
  });
  assert.deepEqual(
    chamadasStorage.filter((c) => c.metodo === "createSignedUploadUrl").map((c) => c.args[0]),
    [C2]
  );
});

test("link_envio usado: sem token; enviado vem dos registrados", async () => {
  const { admin, chamadasStorage } = montar({
    link: linkBase({
      usado_em: "2026-10-08T11:00:00Z",
      registrados: [{ indice: 1, nome: "Edital.pdf", arquivo_id: "a1", ref: "x", tamanho: 9 }],
    }),
  });
  const { json } = await corpo(await acaoLinkEnvio({ link_id: LINK }, uc, admin, AGORA));
  assert.equal(json.situacao, "usado");
  assert.deepEqual(
    json.arquivos.map((a: { enviado: boolean; upload: unknown }) => [a.enviado, a.upload]),
    [
      [true, null],
      [false, null],
    ]
  );
  assert.equal(chamadasStorage.length, 0);
});

test("concluir_envio: falta arquivo → 409 faltam_arquivos (o link segue pendente)", async () => {
  const { admin, chamadas } = montar();
  const { status, json } = await corpo(
    await acaoConcluirEnvio(
      { link_id: LINK },
      uc,
      admin,
      (async () => new Response(null)) as typeof fetch,
      AGORA
    )
  );
  assert.equal(status, 409);
  assert.equal(json.codigo, "faltam_arquivos");
  assert.equal(json.recusados.length, 2);
  assert.equal(chamadas.filter((c) => c.op === "update").length, 0);
});

// ─── O dono do link precisa ter acesso AGORA, com ou sem sessão ─────────────

const DONO_SEM_ACESSO: [string, Parameters<typeof montar>[0]][] = [
  [
    "conector desconectado",
    { autorizacao: { ...AUTORIZACAO, revogado_em: "2026-10-08T11:30:00Z" } },
  ],
  ["autorização apagada", { autorizacao: null }],
  ["senha trocada depois", { dono: { ...DONO, senha_alterada_em: "2026-10-08T11:30:00Z" } }],
  ["usuário desativado", { dono: { ...DONO, ativo: false } }],
  ["usuário excluído", { dono: { ...DONO, deleted_at: "2026-10-08T11:30:00Z" } }],
  ["e-mail do usuário mudou", { dono: { ...DONO, email: "novo@exemplo.test" } }],
  ["vínculo removido", { vinculo: null }],
  ["empresa sem o conector", { empresa: { conector_claude: false } }],
];

for (const [caso, opcoes] of DONO_SEM_ACESSO) {
  test(`dono sem acesso (${caso}): 403 nas duas ações, sem tocar no Storage nem gravar`, async () => {
    for (const sessao of [null, uc]) {
      const m = montar({ ...opcoes, noStorage: [C1, C2] });
      const abrir = await corpo(await acaoLinkEnvio({ link_id: LINK }, sessao, m.admin, AGORA));
      const concluir = await corpo(
        await acaoConcluirEnvio({ link_id: LINK }, sessao, m.admin, fetch, AGORA)
      );
      for (const r of [abrir, concluir]) {
        assert.equal(r.status, 403);
        assert.equal(r.json.codigo, "dono_sem_acesso");
        assert.match(r.json.error, /Peça um link novo/);
        // não revela a empresa, a oportunidade nem o motivo
        assert.doesNotMatch(JSON.stringify(r.json), /Empresa Teste|PE 012|Edital|desativ|senha/);
      }
      assert.equal(m.chamadasStorage.length, 0);
      assert.equal(m.chamadas.filter((c) => c.op !== "select").length, 0);
    }
  });
}

test("link_envio sem sessão: abre só com o link, conferindo quem o gerou", async () => {
  const { admin, chamadas } = montar();
  const { status, json } = await corpo(await acaoLinkEnvio({ link_id: LINK }, null, admin, AGORA));
  assert.equal(status, 200);
  assert.equal(json.situacao, "pendente");
  assert.equal(json.arquivos.length, 2);
  const aut = chamadas.find((c) => c.tabela === "conector_autorizacao")!;
  assert.deepEqual(aut.filtros.find((f) => f.metodo === "eq")!.args, ["id", AUT]);
  const dono = chamadas.find((c) => c.tabela === "usuario_custom")!;
  assert.deepEqual(dono.filtros.find((f) => f.metodo === "eq")!.args, ["id", UC]);
  // link inexistente continua 404, com ou sem sessão
  const sem = montar({ link: null });
  assert.equal((await acaoLinkEnvio({ link_id: LINK }, null, sem.admin, AGORA)).status, 404);
});

test("link_envio usado ou expirado sem a sessão do dono: só a situação, sem nomes", async () => {
  const usado = { usado_em: "2026-10-08T11:00:00Z" };
  const expirado = { expira_em: "2026-10-08T11:00:00Z" };
  for (const [extra, situacao] of [
    [usado, "usado"],
    [expirado, "expirado"],
  ] as const) {
    for (const sessao of [null, { ...uc, id: OUTRO }]) {
      const m = montar({ link: linkBase(extra) });
      const { status, json } = await corpo(
        await acaoLinkEnvio({ link_id: LINK }, sessao, m.admin, AGORA)
      );
      assert.equal(status, 200);
      assert.equal(json.situacao, situacao);
      assert.deepEqual(json.arquivos, []);
      assert.equal(json.alvo_nome, null);
      assert.deepEqual(json.empresa, { id: null, nome: "" });
    }
  }
});

const PDF_OK = (async () =>
  new Response(new TextEncoder().encode("%PDF-1.7"), { status: 206 })) as typeof fetch;

test("concluir_envio: grava em nome do dono, marca 'sem login' na nota e audita com e sem sessão", async () => {
  for (const [sessao, semLogin] of [
    [null, true],
    [{ ...uc, id: OUTRO, nome: "Outra Pessoa" }, true],
    [uc, false],
  ] as const) {
    const m = montar({
      link: linkBase({ arquivos: [linkBase().arquivos[0]] }),
      noStorage: [C1],
    });
    const auditadas: Record<string, unknown>[] = [];
    const r = await corpo(
      await acaoConcluirEnvio({ link_id: LINK }, sessao, m.admin, PDF_OK, AGORA, async (l) => {
        auditadas.push(l);
      })
    );
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const nota = m.chamadas.find(
      (c) => c.tabela === "oportunidade_atualizacao" && c.op === "insert"
    )!;
    const linha = (nota.payload as Record<string, unknown>[])[0];
    assert.equal(linha.usuario_nome, "Quem Gerou");
    assert.equal(
      linha.descricao,
      `Arquivos enviados pela página do conector${semLogin ? " (sem login)" : ""}: Edital.pdf`
    );
    assert.deepEqual(auditadas, [
      {
        empresa_id: E,
        usuario_email: "u@exemplo.test",
        autorizacao_id: AUT,
        cliente: "Página de envio",
        ferramenta: "concluir_envio",
        alvo: OP,
        motivo: semLogin ? "sem_login" : null,
      },
    ]);
  }
});

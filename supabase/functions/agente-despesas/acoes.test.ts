// node --test supabase/functions/agente-despesas/acoes.test.ts
// Ações sobre o banco falso em memória (teste-banco.ts), com a IA, a cota e o uso injetados. Dados inventados.
import { test } from "node:test";
import assert from "node:assert/strict";
import { executarAcao, type ConfigCanal } from "./acoes.ts";
import { camadaDoAgente } from "./camada.ts";
import { hashGrupo, validarEntrada } from "./contrato.ts";
import type { Acao } from "./acesso.ts";
import { criarBanco, rpcsDoAgente } from "./teste-banco.ts";
import {
  formatarCnpjTeste,
  gerarCnpj,
  LINHA_BANCARIA,
} from "../_shared/financeiro/teste-ajudantes.ts";

const EMPRESA = "00000000-0000-4000-8000-00000000000a";
const CONFIG = "00000000-0000-4000-8000-0000000000c1";
const GRUPO = "120363000000000001@g.us";
const AGORA = new Date("2026-12-01T13:10:00Z");
const CNPJ_EMPRESA = gerarCnpj("999888770001");
const CNPJ_FORN = gerarCnpj("112223330001");
const TEXTO_PIX = "PIX R$ 150,00 chave pix@exemplo.com.br areia obra exemplo";

const docVazio = {
  tipo: "outro",
  numero: null,
  chave: null,
  data_emissao: null,
  valor_total: null,
  emitente: { nome: null, documento: null, ie: null, endereco: null },
  destinatario: { nome: null, documento: null },
  vencimentos: [],
  forma_pagamento: null,
  descricao: null,
  itens: [],
  avisos: [],
  duvidosos: [],
};
const bruto = (classe: string, doc: Record<string, unknown> = {}) => ({
  classe,
  documento: { ...docVazio, ...doc },
  pagamento: { chaves_pix: [], linha_digitavel: null, copia_e_cola: null },
  projeto_citado: null,
  descricao_curta: null,
});
const BOLETO = bruto("documento_a_pagar", {
  tipo: "boleto",
  valor_total: 150,
  emitente: { nome: "Fornecedor Exemplo", documento: CNPJ_FORN, ie: null, endereco: null },
});
const NOTA = bruto("nota_ou_recibo", {
  tipo: "nfe",
  numero: "123",
  valor_total: 150,
  emitente: { nome: "Fornecedor Exemplo", documento: CNPJ_FORN, ie: null, endereco: null },
});
const RECIBO = bruto("nota_ou_recibo", {
  tipo: "recibo",
  valor_total: 300,
  emitente: { nome: "Prestador Exemplo", documento: CNPJ_FORN, ie: null, endereco: null },
});
const PEDIDO_TEXTO = bruto("pedido_em_texto", { valor_total: 150 });

const PDF = (n: number) => new TextEncoder().encode(`%PDF-1.4 arquivo inventado ${n}`);
async function sha(b: Uint8Array) {
  const d = await crypto.subtle.digest("SHA-256", b as unknown as ArrayBuffer);
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
const hex = (c: string) => c.repeat(64).slice(0, 64);

async function cenario(modo: "real" | "ensaio" = "real") {
  const b = criarBanco(() => AGORA);
  let candidatas: { exatas_total: number; candidatas: unknown[] } = {
    exatas_total: 0,
    candidatas: [],
  };
  rpcsDoAgente(b, { candidatas: () => candidatas });
  b.tabela("empresa").push({
    id: EMPRESA,
    nome: "Empresa Exemplo",
    cnpj: formatarCnpjTeste(CNPJ_EMPRESA),
    deleted_at: null,
  });
  const config: ConfigCanal = {
    id: CONFIG,
    empresa_id: EMPRESA,
    modo,
    grupos_hash: [await hashGrupo(GRUPO)],
    cota_leituras_dia: 60,
    valor_alerta: null,
    data_corte: "2026-01-01",
  };
  const ia = {
    chamadas: 0,
    falhar: false,
    arquivo: BOLETO as unknown,
    texto: PEDIDO_TEXTO as unknown,
    pedidos: [] as Array<Record<string, unknown>>,
  };
  const estado = { cota: true, usos: 0 };
  const exec = async (acao: Acao, corpo: Record<string, unknown> = {}) => {
    const v = validarEntrada(acao, { versao: 1, acao, ...corpo }, AGORA);
    assert.ok(v.ok, JSON.stringify(v));
    return executarAcao(acao, (v as { entrada: unknown }).entrada, {
      camada: camadaDoAgente(b.admin, EMPRESA),
      config,
      agora: AGORA,
      consumirCotaIA: async () => estado.cota,
      chamarIA: async (o) => {
        ia.chamadas++;
        ia.pedidos.push(o as unknown as Record<string, unknown>);
        if (ia.falhar) return { ok: false, erro: "falhou", ms: 1 } as never;
        const resultado = (o as { fileRefs?: string[] }).fileRefs ? ia.arquivo : ia.texto;
        return { ok: true, resultado, modelo: "m", provedor: "gemini", ms: 1 } as never;
      },
      registrarUso: async () => {
        estado.usos++;
      },
      validarRef: () => undefined,
    });
  };
  const msg = (id: string, extra: Record<string, unknown>) => ({
    id,
    enviada_em: "2026-12-01T13:05:10Z",
    tipo: "texto",
    texto: null,
    arquivo: null,
    recusa: null,
    ...extra,
  });
  const arquivo = async (id: string, n: number, extra: Record<string, unknown> = {}) =>
    msg(id, {
      tipo: "documento",
      enviada_em: "2026-12-01T13:05:40Z",
      arquivo: {
        nome: `doc${n}.pdf`,
        mime: "application/pdf",
        tamanho: PDF(n).length,
        sha256: await sha(PDF(n)),
      },
      ...extra,
    });
  const abrir = (chave: string, mensagens: unknown[]) =>
    exec("abrir_lote", {
      lote: {
        chave: hex(chave),
        grupo: GRUPO,
        remetente: { chave: hex("f"), nome: "Pessoa Exemplo" },
        mensagens,
      },
    });
  /** a ponte envia os bytes do item pela URL assinada */
  const enviar = (loteId: string, indice: number, bytes: Uint8Array) => {
    const i = b
      .tabela("agente_despesas_item")
      .find((x) => x.lote_id === loteId && x.indice === indice)!;
    b.objetos.set(i.arquivo_ref, bytes);
  };
  const ler = (loteId: string, indice: number) => exec("ler_item", { lote_id: loteId, indice });
  const concluir = (loteId: string, forcar = false) =>
    exec("concluir_lote", { lote_id: loteId, forcar });
  return {
    b,
    config,
    ia,
    estado,
    exec,
    msg,
    arquivo,
    abrir,
    enviar,
    ler,
    concluir,
    setCandidatas: (c: typeof candidatas) => (candidatas = c),
  };
}
// deno-lint-ignore no-explicit-any
const corpo = (r: { corpo: Record<string, unknown> }) => r.corpo as any;
const escritasFinanceiras = (b: ReturnType<typeof criarBanco>) =>
  b.chamadas.filter(
    (c) =>
      c.op !== "select" &&
      c.op !== "rpc" &&
      ["transacao_financeira", "transacao_anexo", "agente_despesas_lancamento"].includes(c.tabela)
  );

test("estado devolve o nome da empresa, a cota, o corte e os grupos", async () => {
  const s = await cenario("ensaio");
  const r = corpo(await s.exec("estado"));
  assert.equal(r.success, true);
  assert.equal(r.modo, "ensaio");
  assert.equal(r.empresa_nome, "Empresa Exemplo");
  assert.equal(r.cota_leituras_dia, 60);
  assert.equal(r.data_corte, "2026-01-01");
  assert.equal(r.grupos_cadastrados, 1);
  assert.deepEqual(r.grupos_hash, s.config.grupos_hash);
});

test("abrir_lote recusa grupo fora de grupos_hash", async () => {
  const s = await cenario();
  s.config.grupos_hash = [hex("0")];
  const r = await s.abrir("a", [s.msg("M1", { texto: TEXTO_PIX })]);
  assert.equal(r.status, 403);
  assert.equal(corpo(r).codigo, "grupo_nao_cadastrado");
});

test("abrir_lote monta texto, arquivo e áudio; repetir devolve o mesmo lote com URL nova", async () => {
  const s = await cenario();
  const msgs = [
    s.msg("M1", { texto: TEXTO_PIX }),
    await s.arquivo("M2", 1),
    s.msg("M3", { tipo: "audio", enviada_em: "2026-12-01T13:06:02Z" }),
  ];
  const r = corpo(await s.abrir("a", msgs));
  assert.equal(r.situacao, "aberto");
  assert.equal(r.conclusao, null);
  assert.deepEqual(
    r.itens.map((i: { indice: number; tipo: string; estado: string; motivo: string | null }) => [
      i.indice,
      i.tipo,
      i.estado,
      i.motivo,
    ]),
    [
      [0, "texto", "pendente", null],
      [1, "arquivo", "aguardando_envio", null],
      [2, "audio", "nao_lido", "audio"],
    ]
  );
  assert.equal(r.itens[1].envio.metodo, "PUT");
  assert.equal(r.itens[1].envio.content_type, "application/pdf");
  const item = s.b.tabela("agente_despesas_item").find((i) => i.indice === 1)!;
  assert.match(
    item.arquivo_ref,
    new RegExp(`^comprovantes/${EMPRESA}/agente-despesas/real/2026/12/${item.id}\\.pdf$`)
  );
  const lote = s.b.tabela("agente_despesas_lote")[0];
  assert.equal(lote.texto_original, TEXTO_PIX);
  assert.equal(lote.mensagens_hash.length, 3);
  const r2 = corpo(await s.abrir("a", msgs));
  assert.equal(r2.lote_id, r.lote_id);
  assert.ok(r2.itens[1].envio.url);
  assert.equal(s.b.tabela("agente_despesas_lote").length, 1);
});

test("abrir_lote: mensagem já processada, eco e conversa concluem na hora", async () => {
  const s = await cenario();
  await s.abrir("a", [s.msg("M1", { texto: TEXTO_PIX })]);
  const rep = corpo(await s.abrir("b", [s.msg("M1", { texto: TEXTO_PIX })]));
  assert.equal(rep.situacao, "concluido");
  assert.equal(rep.conclusao.resultado, "ignorada");
  assert.equal(rep.conclusao.motivo_ignorada, "repetida");
  assert.equal(rep.conclusao.avisos_lote[0].codigo, "mensagem_ja_processada");
  const eco = corpo(await s.abrir("c", [s.msg("M9", { texto: "[Agente de Despesas] Lançado." })]));
  assert.equal(eco.conclusao.motivo_ignorada, "eco");
  const conv = corpo(await s.abrir("d", [s.msg("M8", { texto: "bom dia, pessoal" })]));
  assert.equal(conv.conclusao.motivo_ignorada, "conversa");
  const linha = s.b.tabela("agente_despesas_lote").find((l) => l.id === conv.lote_id)!;
  assert.equal(linha.texto_original, null);
  assert.equal(linha.mensagens_hash.length, 1);
  assert.equal(s.ia.chamadas, 0);
});

test("abrir_lote: recusa da ponte e sexto arquivo viram recusado", async () => {
  const s = await cenario();
  const msgs = [];
  for (let n = 1; n <= 6; n++) msgs.push(await s.arquivo(`F${n}`, n));
  msgs.push(
    s.msg("F7", {
      tipo: "imagem",
      enviada_em: "2026-12-01T13:06:00Z",
      arquivo: { nome: "x.heic", mime: "image/heic", tamanho: 10, sha256: null },
      recusa: "formato",
    })
  );
  const r = corpo(await s.abrir("a", msgs));
  const estados = r.itens.map(
    (i: { estado: string; motivo: string | null }) => `${i.estado}:${i.motivo}`
  );
  assert.deepEqual(estados.slice(0, 5), Array(5).fill("aguardando_envio:null"));
  assert.equal(estados[5], "recusado:arquivos_demais");
  assert.equal(estados[6], "recusado:formato");
});

test("ler_item: não enviado, arquivo diferente, cota negada e leitura do texto", async () => {
  const s = await cenario();
  const r = corpo(
    await s.abrir("a", [s.msg("M1", { texto: TEXTO_PIX }), await s.arquivo("M2", 1)])
  );
  const naoEnviado = await s.ler(r.lote_id, 1);
  assert.equal(naoEnviado.status, 409);
  assert.equal(corpo(naoEnviado).codigo, "arquivo_nao_enviado");

  s.enviar(r.lote_id, 1, PDF(2));
  const dif = corpo(await s.ler(r.lote_id, 1));
  assert.equal(dif.estado, "recusado");
  assert.equal(dif.motivo, "arquivo_diferente");
  assert.equal(s.b.objetos.size, 0);

  s.estado.cota = false;
  const semCota = corpo(await s.ler(r.lote_id, 0));
  assert.deepEqual(
    [semCota.estado, semCota.motivo, semCota.tentar_de_novo],
    ["pendente", "cota_ia", true]
  );
  assert.equal(s.ia.chamadas, 0);
  const item0 = s.b.tabela("agente_despesas_item").find((i) => i.indice === 0)!;
  assert.equal(item0.ia_tentativas, 0);
  assert.ok(item0.leitura.deterministico, "a leitura determinística fica gravada");

  s.estado.cota = true;
  const lido = corpo(await s.ler(r.lote_id, 0));
  assert.deepEqual([lido.estado, lido.classe], ["lido", "pedido_em_texto"]);
  // a IA de texto recebe a data da mensagem (Brasília), para a data sem ano
  assert.ok(
    JSON.stringify(s.ia.pedidos[0].inputsExtras).includes(
      "Data da mensagem (horário de Brasília): 2026-12-01"
    )
  );
  const deNovo = corpo(await s.ler(r.lote_id, 0));
  assert.equal(deNovo.estado, "lido");
  assert.equal(s.ia.chamadas, 1, "item lido não é lido de novo");
});

async function loteLido(
  s: Awaited<ReturnType<typeof cenario>>,
  chave: string,
  msgs: unknown[],
  bytes: Uint8Array[]
) {
  const r = corpo(await s.abrir(chave, msgs));
  for (const it of r.itens) {
    if (it.estado === "aguardando_envio") s.enviar(r.lote_id, it.indice, bytes[it.indice - 1]);
  }
  for (const it of r.itens)
    if (["pendente", "aguardando_envio"].includes(it.estado)) await s.ler(r.lote_id, it.indice);
  return r.lote_id as string;
}

test("concluir_lote real: texto com PIX + boleto vira uma despesa em aberto com o boleto anexado", async () => {
  const s = await cenario("real");
  const id = await loteLido(
    s,
    "a",
    [s.msg("M1", { texto: TEXTO_PIX }), await s.arquivo("M2", 1)],
    [PDF(1)]
  );
  const r = await s.concluir(id);
  assert.equal(r.status, 200);
  const c = corpo(r);
  assert.equal(c.resultado, "lancada");
  assert.equal(c.despesas.length, 1);
  assert.ok(c.despesas[0].transacao_id);
  const tx = s.b.tabela("transacao_financeira")[0];
  assert.equal(tx.status, "em_aberto");
  assert.equal(tx.conta_id, null);
  const anexo = s.b.tabela("transacao_anexo")[0];
  assert.equal(anexo.tipo, "documento");
  assert.match(anexo.url, /agente-despesas\/real\//);
  assert.ok(s.b.objetos.has(anexo.url), "o boleto anexado continua no Storage");
  const lote = s.b.tabela("agente_despesas_lote")[0];
  assert.equal(lote.situacao, "concluido");
  assert.equal(lote.resultado, "lancada");
  // idempotente
  const r2 = corpo(await s.concluir(id));
  assert.deepEqual(r2, c);
  assert.equal(s.b.tabela("transacao_financeira").length, 1);
  assert.deepEqual(escritasFinanceiras(s.b), []);
});

test("concluir_lote com fornecedor cadastrado: casa pelo CNPJ e grava id e razão social", async () => {
  const s = await cenario("real");
  const forn = s.b.inserirLinha("fornecedor", {
    empresa_id: EMPRESA,
    nome_razao: "Fornecedor Exemplo Comércio Ltda",
    nome_fantasia: "Fornecedor Exemplo",
    cnpj: formatarCnpjTeste(CNPJ_FORN),
    dados_bancarios: null,
    deleted_at: null,
  });
  const id = await loteLido(
    s,
    "a",
    [s.msg("M1", { texto: TEXTO_PIX }), await s.arquivo("M2", 1)],
    [PDF(1)]
  );
  const r = await s.concluir(id);
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  const tx = s.b.tabela("transacao_financeira")[0];
  assert.equal(tx.fornecedor_id, forn.id);
  assert.equal(tx.fornecedor_nome, "Fornecedor Exemplo Comércio Ltda");
});

test("banco falso recusa coluna que não existe na tabela real (42703)", async () => {
  const b = criarBanco(() => AGORA);
  const r = await b.admin.from("fornecedor").select("id,nome");
  assert.equal(r.error?.code, "42703");
  const r2 = await b.admin.from("transacao_financeira").insert({ valor: 1, coluna_inventada: 2 });
  assert.equal(r2.error?.code, "42703");
  const r3 = await b.admin.from("projeto").select("id").eq("coluna_inventada", 1);
  assert.equal(r3.error?.code, "42703");
  assert.throws(() => b.inserirLinha("empresa", { nome_errado: "x" }), /42703/);
  const ok = await b.admin
    .from("fornecedor")
    .select("id,nome_razao,nome_fantasia,cnpj,dados_bancarios");
  assert.equal(ok.error, null);
});

test("Storage fora no download: ler_item e concluir_lote com forcar respondem 503 sem marcar o item", async () => {
  const s = await cenario("real");
  const r = corpo(
    await s.abrir("a", [s.msg("M1", { texto: TEXTO_PIX }), await s.arquivo("M2", 1)])
  );
  s.enviar(r.lote_id, 1, PDF(1));
  await s.ler(r.lote_id, 0);
  s.b.aoFalharStorage((c) => (c.metodo === "download" ? { message: "falha de rede" } : undefined));
  const l = await s.ler(r.lote_id, 1);
  assert.equal(l.status, 503);
  assert.equal(corpo(l).codigo, "indisponivel");
  const item = () => s.b.tabela("agente_despesas_item").find((i) => i.indice === 1)!;
  assert.equal(item().estado, "aguardando_envio");
  const c = await s.concluir(r.lote_id, true);
  assert.equal(c.status, 503);
  assert.equal(item().estado, "aguardando_envio", "o arquivo enviado não vira recusado/download");
  assert.equal(s.b.tabela("transacao_financeira").length, 0);
  s.b.aoFalharStorage(() => undefined);
  assert.equal(corpo(await s.ler(r.lote_id, 1)).estado, "lido");
  const fim = corpo(await s.concluir(r.lote_id));
  assert.equal(fim.resultado, "lancada");
  assert.equal(s.b.tabela("transacao_anexo").length, 1);
});

test("nota fiscal sozinha com texto que diz pago: a despesa da D15 leva texto_diz_pago", async () => {
  const s = await cenario("real");
  s.ia.texto = bruto("comprovante_pagamento", { valor_total: 150 });
  s.ia.arquivo = NOTA;
  const id = await loteLido(
    s,
    "a",
    [
      s.msg("M1", { texto: "Já paguei o PIX de R$ 150,00, segue a nota" }),
      await s.arquivo("M2", 1),
    ],
    [PDF(1)]
  );
  const c = corpo(await s.concluir(id));
  assert.equal(c.resultado, "lancada");
  assert.equal(c.despesas[0].origem, "nota_fiscal");
  assert.ok(
    c.despesas[0].avisos.some((a: { codigo: string }) => a.codigo === "texto_diz_pago"),
    JSON.stringify(c.despesas[0].avisos)
  );
});

test("concluir_lote no ensaio: calcula tudo, não grava despesa e apaga o arquivo depois da leitura", async () => {
  const s = await cenario("ensaio");
  const id = await loteLido(
    s,
    "a",
    [s.msg("M1", { texto: TEXTO_PIX }), await s.arquivo("M2", 1)],
    [PDF(1)]
  );
  const item = s.b.tabela("agente_despesas_item").find((i) => i.indice === 1)!;
  assert.equal(item.arquivo_ref, null);
  assert.equal(s.b.objetos.size, 0);
  const c = corpo(await s.concluir(id));
  assert.equal(c.modo, "ensaio");
  assert.equal(c.resultado, "lancada");
  assert.equal(c.despesas[0].transacao_id, null);
  assert.equal(s.b.tabela("transacao_financeira").length, 0);
  assert.equal(s.b.tabela("agente_despesas_lancamento").length, 0);
  assert.equal(s.b.tabela("agente_despesas_documento").length, 0);
  const rpcs = s.b.chamadas.filter((x) => x.op === "rpc").map((x) => x.tabela);
  assert.ok(!rpcs.includes("agente_despesas_lancar") && !rpcs.includes("agente_despesas_anexar"));
});

test("concluir_lote: itens pendentes, forcar com a IA fora e modo que mudou", async () => {
  const s = await cenario("real");
  const r = corpo(await s.abrir("a", [s.msg("M1", { texto: TEXTO_PIX })]));
  const pend = await s.concluir(r.lote_id);
  assert.equal(pend.status, 409);
  assert.equal(corpo(pend).codigo, "itens_pendentes");
  s.ia.falhar = true;
  const lida = corpo(await s.ler(r.lote_id, 0));
  assert.deepEqual(
    [lida.estado, lida.motivo, lida.tentar_de_novo],
    ["pendente", "ia_indisponivel", true]
  );
  s.config.modo = "ensaio";
  const mudou = await s.concluir(r.lote_id, true);
  assert.equal(corpo(mudou).codigo, "modo_mudou");
  s.config.modo = "real";
  const c = corpo(await s.concluir(r.lote_id, true));
  assert.equal(c.resultado, "lancada");
  assert.equal(c.despesas[0].valor, 150);
  assert.ok(c.despesas[0].avisos.some((a: { codigo: string }) => a.codigo === "ia_nao_leu"));
  assert.equal(s.b.tabela("agente_despesas_item")[0].estado, "nao_lido");
});

test("pedido + nota fiscal (D6a): a nota é anexada pela RPC, nunca em p_anexos", async () => {
  const s = await cenario("real");
  const r = corpo(
    await s.abrir("a", [s.msg("M1", { texto: TEXTO_PIX }), await s.arquivo("M2", 1)])
  );
  s.enviar(r.lote_id, 1, PDF(1));
  s.ia.arquivo = NOTA;
  await s.ler(r.lote_id, 0);
  await s.ler(r.lote_id, 1);
  const c = corpo(await s.concluir(r.lote_id));
  assert.equal(c.resultado, "lancada");
  assert.equal(c.documentos.length, 1);
  assert.equal(c.documentos[0].situacao, "anexado");
  assert.equal(c.documentos[0].despesa_indice, 0);
  assert.equal(c.documentos[0].transacao_id, c.despesas[0].transacao_id);
  const lancar = s.b.chamadas.find((x) => x.tabela === "agente_despesas_lancar")!;
  assert.deepEqual((lancar.payload as { p_anexos: unknown[] }).p_anexos, []);
  assert.equal(s.b.tabela("agente_despesas_documento")[0].situacao, "anexado");
});

test("nota fiscal sozinha: sem candidata vira despesa (D15); com uma exata é anexada", async () => {
  const s = await cenario("real");
  s.ia.arquivo = NOTA;
  const id = await loteLido(s, "a", [await s.arquivo("M2", 1)], [PDF(1)]);
  const c = corpo(await s.concluir(id));
  assert.equal(c.resultado, "lancada");
  assert.equal(c.despesas[0].origem, "nota_fiscal");
  assert.equal(c.documentos[0].situacao, "anexado");
  assert.equal(c.documentos[0].despesa_indice, 0);
  const cand = s.b.chamadas.find((x) => x.tabela === "agente_despesas_candidatas_nota")!;
  assert.equal((cand.payload as { p_lote_excluido: string }).p_lote_excluido, id);

  const outra = s.b.tabela("transacao_financeira")[0].id;
  s.setCandidatas({
    exatas_total: 1,
    candidatas: [
      {
        transacao_id: outra,
        descricao: "x",
        valor: 150,
        data: "2026-11-30",
        mesmo_documento: true,
        mesmo_valor: true,
        tem_nota: false,
      },
    ],
  });
  const id2 = await loteLido(s, "b", [await s.arquivo("M5", 3)], [PDF(3)]);
  const c2 = corpo(await s.concluir(id2));
  assert.equal(c2.resultado, "anexada");
  assert.equal(c2.documentos[0].transacao_id, outra);
  assert.equal(s.b.tabela("transacao_financeira").length, 1);
});

test("recibo sozinho sem candidata fica aguardando", async () => {
  const s = await cenario("real");
  s.ia.arquivo = RECIBO;
  const id = await loteLido(s, "a", [await s.arquivo("M2", 1)], [PDF(1)]);
  const c = corpo(await s.concluir(id));
  assert.equal(c.resultado, "aguardando");
  assert.equal(c.despesas.length, 0);
  assert.equal(c.documentos[0].situacao, "aguardando");
  assert.equal(s.b.tabela("agente_despesas_documento")[0].tipo, "recibo");
  assert.ok(s.b.objetos.size === 1, "o recibo aguardando fica no Storage");
});

test("retomada: queda entre gravar o documento e anexar; repetir anexa sem duplicar a despesa", async () => {
  const s = await cenario("real");
  s.ia.arquivo = NOTA;
  const id = await loteLido(s, "a", [await s.arquivo("M2", 1)], [PDF(1)]);
  let caiu = false;
  s.b.aoFalhar((c) => {
    if (c.tabela === "agente_despesas_anexar" && !caiu) {
      caiu = true;
      return { message: "connection reset", code: "08006" };
    }
    return undefined;
  });
  const r1 = await s.concluir(id);
  assert.equal(r1.status, 500);
  assert.equal(corpo(r1).codigo, undefined);
  assert.equal(s.b.tabela("agente_despesas_documento")[0].situacao, "aguardando");
  const c = corpo(await s.concluir(id));
  assert.equal(c.resultado, "lancada");
  assert.equal(c.documentos[0].situacao, "anexado");
  assert.equal(s.b.tabela("transacao_financeira").length, 1);
  assert.equal(s.b.tabela("agente_despesas_documento").length, 1);
  assert.ok(
    !c.despesas[0].avisos.some((a: { codigo: string }) => a.codigo.startsWith("possivel_duplicada"))
  );
});

test("registrar_edicao grava a data e devolve o que o lote lançou, sem mexer na despesa", async () => {
  const s = await cenario("real");
  const id = await loteLido(s, "a", [s.msg("M1", { texto: TEXTO_PIX })], []);
  await s.concluir(id);
  const antes = structuredClone(s.b.tabela("transacao_financeira"));
  const r = corpo(
    await s.exec("registrar_edicao", {
      grupo: GRUPO,
      mensagem_id: "M1",
      evento: "apagada",
      em: "2026-12-01T13:20:00Z",
    })
  );
  assert.equal(r.lote_id, id);
  assert.equal(r.havia_lancamento, true);
  assert.equal(r.despesas[0].valor, 150);
  assert.ok(s.b.tabela("agente_despesas_lote")[0].apagada_em);
  assert.deepEqual(s.b.tabela("transacao_financeira"), antes);
  const nada = corpo(
    await s.exec("registrar_edicao", {
      grupo: GRUPO,
      mensagem_id: "MX",
      evento: "editada",
      em: "2026-12-01T13:20:00Z",
    })
  );
  assert.deepEqual([nada.lote_id, nada.havia_lancamento], [null, false]);
});

test("limpeza encerra lote real abandonado e apaga o arquivo de ensaio que sobrou", async () => {
  const s = await cenario("real");
  const r = corpo(
    await s.abrir("a", [s.msg("M1", { texto: TEXTO_PIX }), await s.arquivo("M2", 1)])
  );
  s.enviar(r.lote_id, 1, PDF(1));
  const lote = s.b.tabela("agente_despesas_lote")[0];
  lote.created_at = "2026-11-20T10:00:00Z";
  const ensaioRef = `comprovantes/${EMPRESA}/agente-despesas/ensaio/item-x.pdf`;
  s.b.tabela("agente_despesas_item").push({
    id: "00000000-0000-4000-8000-0000000000e1",
    empresa_id: EMPRESA,
    lote_id: "outro",
    indice: 1,
    tipo: "arquivo",
    estado: "lido",
    arquivo_ref: ensaioRef,
  });
  s.b.objetos.set(ensaioRef, PDF(9));
  const c = corpo(await s.exec("limpeza"));
  assert.equal(c.lotes_encerrados, 1);
  assert.equal(c.arquivos_removidos, 2);
  assert.equal(lote.situacao, "concluido");
  assert.equal(lote.resultado, "nao_lido");
  assert.deepEqual(lote.resposta, { encerrado_pela_limpeza: true });
  assert.equal(s.b.objetos.size, 0);
  assert.equal(s.b.tabela("transacao_financeira").length, 0);
  const deNovo = corpo(await s.exec("limpeza"));
  assert.deepEqual([deNovo.lotes_encerrados, deNovo.arquivos_removidos], [0, 0]);
});

test("ações da próxima rodada respondem acao_desconhecida sem quebrar", async () => {
  const s = await cenario("real");
  const r = await s.exec("pendencias", {});
  assert.equal(r.status, 400);
  assert.equal(corpo(r).codigo, "acao_desconhecida");
});

// ------------------------------------------------------------------ fornecedor fora do cadastro (0186)

const CNPJ_LOJA = gerarCnpj("445556660001");
const TEXTO_LOJA = `PIX ${CNPJ_LOJA}\nR$ 150,00 areia`;
const PEDIDO_LOJA = {
  ...bruto("pedido_em_texto", {
    valor_total: 150,
    emitente: { nome: "Loja Exemplo Ltda", documento: CNPJ_LOJA, ie: null, endereco: null },
  }),
  descricao_curta: "Areia",
};

test("concluir_lote real: favorecido fora do cadastro vira fornecedor ligado à despesa, com criado_agora", async () => {
  const s = await cenario("real");
  s.ia.texto = PEDIDO_LOJA;
  const id = await loteLido(s, "a", [s.msg("M1", { texto: TEXTO_LOJA })], []);
  const r = await s.concluir(id);
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  const c = corpo(r);
  const forn = s.b.tabela("fornecedor");
  assert.equal(forn.length, 1);
  assert.equal(forn[0].empresa_id, EMPRESA);
  assert.equal(forn[0].nome_razao, "Loja Exemplo Ltda");
  assert.equal(forn[0].cnpj, CNPJ_LOJA);
  assert.equal(forn[0].tipo_pessoa, "PJ");
  assert.equal(forn[0].dados_bancarios, `PIX (CNPJ): ${CNPJ_LOJA}`);
  assert.equal(forn[0].ativo, true);
  assert.match(String(forn[0].observacoes), /^Cadastrado pelo agente de Despesas \(WhatsApp\) em /);
  const tx = s.b.tabela("transacao_financeira")[0];
  assert.equal(tx.fornecedor_id, forn[0].id);
  assert.equal(tx.fornecedor_nome, "Loja Exemplo Ltda");
  assert.equal("fornecedor_novo" in tx, false);
  const d = c.despesas[0];
  assert.deepEqual(d.fornecedor, {
    nome: "Loja Exemplo Ltda",
    cadastrado: true,
    criado_agora: true,
  });
  assert.equal(d.faltando.includes("fornecedor"), false);
  const lanc = s.b.tabela("agente_despesas_lancamento")[0];
  assert.equal((lanc.faltando as string[]).includes("fornecedor"), false);
  // a RPC recebeu o fornecedor a cadastrar dentro de p_despesa
  const chamada = s.b.chamadas.find(
    (x) => x.op === "rpc" && x.tabela === "agente_despesas_lancar"
  )!;
  assert.equal(
    (chamada.payload as { p_despesa: { fornecedor_novo: { documento: string } } }).p_despesa
      .fornecedor_novo.documento,
    CNPJ_LOJA
  );
  // idempotente: concluir de novo devolve o mesmo, sem outro fornecedor
  assert.deepEqual(corpo(await s.concluir(id)), c);
  assert.equal(s.b.tabela("fornecedor").length, 1);
  // um lote novo do mesmo favorecido casa com o cadastro: liga, não cria
  const id2 = await loteLido(s, "b", [s.msg("M9", { texto: TEXTO_LOJA })], []);
  const c2 = corpo(await s.concluir(id2));
  assert.equal(s.b.tabela("fornecedor").length, 1);
  assert.deepEqual(c2.despesas[0].fornecedor, {
    nome: "Loja Exemplo Ltda",
    cadastrado: true,
    criado_agora: false,
  });
});

test("concluir_lote real: duas despesas do mesmo favorecido novo no lote: um fornecedor só", async () => {
  const s = await cenario("real");
  s.ia.texto = bruto("pedido_em_texto", {});
  const id = await loteLido(
    s,
    "a",
    [
      s.msg("M1", { texto: "pagar os dois boletos" }),
      await s.arquivo("M2", 1),
      await s.arquivo("M3", 2),
    ],
    [PDF(1), PDF(2)]
  );
  const c = corpo(await s.concluir(id));
  assert.equal(c.despesas.length, 2);
  const forn = s.b.tabela("fornecedor");
  assert.equal(forn.length, 1);
  assert.equal(forn[0].cnpj, CNPJ_FORN);
  assert.equal(forn[0].dados_bancarios, null);
  for (const tx of s.b.tabela("transacao_financeira")) assert.equal(tx.fornecedor_id, forn[0].id);
  assert.deepEqual(
    c.despesas.map((d: { fornecedor: { criado_agora: boolean; cadastrado: boolean } }) => [
      d.fornecedor.cadastrado,
      d.fornecedor.criado_agora,
    ]),
    [
      [true, true],
      [true, false],
    ]
  );
});

test("concluir_lote no ensaio: o fornecedor fora do cadastro não é criado", async () => {
  const s = await cenario("ensaio");
  s.ia.texto = PEDIDO_LOJA;
  const id = await loteLido(s, "a", [s.msg("M1", { texto: TEXTO_LOJA })], []);
  const c = corpo(await s.concluir(id));
  assert.equal(s.b.tabela("fornecedor").length, 0);
  assert.deepEqual(c.despesas[0].fornecedor, {
    nome: "Loja Exemplo Ltda",
    cadastrado: false,
    criado_agora: false,
  });
  assert.ok(c.despesas[0].faltando.includes("fornecedor"));
});

// ------------------------------------------------------------------ grupo de fundo fixo (0188)

const CUPOM = bruto("nota_ou_recibo", {
  tipo: "cupom",
  numero: "77",
  data_emissao: "2026-11-30",
  valor_total: 45.9,
  emitente: { nome: "Restaurante Exemplo", documento: CNPJ_FORN, ie: null, endereco: null },
});
const CONTA_FF = "00000000-0000-4000-8000-0000000000f1";

async function cenarioFundoFixo(
  conta: Record<string, unknown> = {},
  modo: "real" | "ensaio" = "real"
) {
  const s = await cenario(modo);
  s.b.tabela("conta_financeira").push({
    id: CONTA_FF,
    empresa_id: EMPRESA,
    nome: "Fundo Fixo Exemplo",
    tipo: "Fundo Fixo",
    ativo: true,
    deleted_at: null,
    ...conta,
  });
  s.b.tabela("agente_despesas_fundo_fixo").push({
    config_id: CONFIG,
    empresa_id: EMPRESA,
    grupo_hash: await hashGrupo(GRUPO),
    conta_id: CONTA_FF,
  });
  s.ia.arquivo = CUPOM;
  return s;
}

test("fundo fixo: o cupom vira despesa paga na conta do fundo, pela RPC da 0188, com a nota anexada", async () => {
  const s = await cenarioFundoFixo();
  const id = await loteLido(s, "a", [await s.arquivo("M1", 1)], [PDF(1)]);
  const c = corpo(await s.concluir(id));
  assert.equal(c.resultado, "lancada");
  assert.equal(c.despesas.length, 1);
  assert.deepEqual(c.despesas[0].paga, {
    conta_nome: "Fundo Fixo Exemplo",
    data_pagamento: "2026-11-30",
  });
  const rpcs = s.b.chamadas.filter((x) => x.op === "rpc").map((x) => x.tabela);
  assert.ok(rpcs.includes("agente_despesas_lancar_paga"));
  assert.ok(!rpcs.includes("agente_despesas_lancar"), "nunca o lançamento em aberto");
  const pl = s.b.chamadas.find((x) => x.tabela === "agente_despesas_lancar_paga")!
    .payload as Record<string, any>;
  assert.deepEqual(pl.p_pagamento, {
    data_pagamento: "2026-11-30",
    forma_pagamento: null,
    com_prova: true,
  });
  assert.ok(String(pl.p_despesa.descricao).endsWith(" · Fundo Fixo Exemplo"));
  const [tx] = s.b.tabela("transacao_financeira");
  assert.equal(tx.status, "pago");
  assert.equal(tx.conta_id, CONTA_FF);
  assert.equal(tx.data_pagamento, "2026-11-30");
  // a nota foi para a despesa (D6(a)), sem perguntar candidatas
  assert.equal(c.documentos.length, 1);
  assert.equal(c.documentos[0].situacao, "anexado");
  assert.equal(c.documentos[0].transacao_id, tx.id);
  assert.ok(!rpcs.includes("agente_despesas_candidatas_nota"));
});

test("fundo fixo: grupo sem vínculo segue o caminho normal (em aberto); vínculo de outro canal não vale", async () => {
  const s = await cenario("real");
  s.b.tabela("agente_despesas_fundo_fixo").push({
    config_id: "00000000-0000-4000-8000-0000000000c2",
    empresa_id: EMPRESA,
    grupo_hash: await hashGrupo(GRUPO),
    conta_id: CONTA_FF,
  });
  const id = await loteLido(
    s,
    "a",
    [s.msg("M1", { texto: TEXTO_PIX }), await s.arquivo("M2", 1)],
    [PDF(1)]
  );
  const c = corpo(await s.concluir(id));
  assert.equal(c.despesas.length, 1);
  assert.equal(c.despesas[0].paga ?? null, null);
  const rpcs = s.b.chamadas.filter((x) => x.op === "rpc").map((x) => x.tabela);
  assert.ok(rpcs.includes("agente_despesas_lancar"));
  assert.ok(!rpcs.includes("agente_despesas_lancar_paga"));
  assert.equal(s.b.tabela("transacao_financeira")[0].status, "em_aberto");
});

test("fundo fixo: conta inativa — a RPC recusa e nada vira despesa em aberto no lugar", async () => {
  const s = await cenarioFundoFixo({ ativo: false });
  const id = await loteLido(s, "a", [await s.arquivo("M1", 1)], [PDF(1)]);
  const r = await s.concluir(id);
  assert.notEqual(r.status, 200);
  assert.equal(s.b.tabela("transacao_financeira").length, 0);
  const rpcs = s.b.chamadas.filter((x) => x.op === "rpc").map((x) => x.tabela);
  assert.ok(!rpcs.includes("agente_despesas_lancar"));
});

test("fundo fixo no ensaio: nada é gravado; a resposta mostra o gasto como ficaria", async () => {
  const s2 = await cenarioFundoFixo({}, "ensaio");
  const id = await loteLido(s2, "a", [await s2.arquivo("M1", 1)], [PDF(1)]);
  const c = corpo(await s2.concluir(id));
  assert.equal(c.despesas.length, 1);
  assert.equal(s2.b.tabela("transacao_financeira").length, 0);
  assert.equal(escritasFinanceiras(s2.b).length, 0);
  assert.equal(c.despesas[0].paga.conta_nome, "Fundo Fixo Exemplo");
  assert.ok(
    !s2.b.chamadas.some((x) => x.op === "rpc" && x.tabela.startsWith("agente_despesas_lancar"))
  );
});

// ------------------------------------------------------------------ arquivo retido no fundo fixo (0191, §7.15)

const NFE_LOJA = bruto("nota_ou_recibo", {
  tipo: "nfe",
  numero: "555",
  data_emissao: "2026-11-27",
  valor_total: 150,
  emitente: { nome: "Loja Exemplo", documento: CNPJ_LOJA, ie: null, endereco: null },
});
const BOLETO_LOJA = bruto("documento_a_pagar", {
  tipo: "boleto",
  data_emissao: "2026-11-28",
  valor_total: 150,
  emitente: { nome: "Loja Exemplo", documento: CNPJ_LOJA, ie: null, endereco: null },
});

/** lote só de arquivos, cada um com a sua leitura da IA (o item n é o arquivo n) */
async function loteDeArquivos(
  s: Awaited<ReturnType<typeof cenario>>,
  chave: string,
  leituras: unknown[]
) {
  const msgs = [];
  for (let n = 1; n <= leituras.length; n++) msgs.push(await s.arquivo(`M${n}`, n));
  const r = corpo(await s.abrir(chave, msgs));
  for (let n = 1; n <= leituras.length; n++) s.enviar(r.lote_id, n, PDF(n));
  for (let n = 1; n <= leituras.length; n++) {
    s.ia.arquivo = leituras[n - 1];
    await s.ler(r.lote_id, n);
  }
  return r.lote_id as string;
}

test("fundo fixo (0191): o boleto sem comprovante vai direto para aguardando, sem D6(b) nem candidatas; a nota retida guarda as do D6(a)", async () => {
  const s = await cenarioFundoFixo();
  const id = await loteDeArquivos(s, "a", [CUPOM, NFE_LOJA, BOLETO_LOJA]);
  const c = corpo(await s.concluir(id));
  assert.equal(c.resultado, "lancada");
  assert.equal(c.despesas.length, 1, "só o cupom sai pago");
  assert.ok(
    c.avisos_lote.some((a: { codigo: string }) => a.codigo === "fundo_fixo_sem_comprovante")
  );
  const doc = (i: number) => c.documentos.find((d: { indice: number }) => d.indice === i);
  // o cupom foi com o gasto (D6(a)), sem a marca
  assert.deepEqual(
    [doc(1).tipo, doc(1).situacao, doc(1).retido_fundo],
    ["nota_fiscal", "anexado", undefined]
  );
  const [tx] = s.b.tabela("transacao_financeira");
  // a nota e o boleto ficaram em Documentos do WhatsApp; a nota com o gasto do lote como candidata (D6(a), como antes
  // da 0191), o boleto sem candidata nenhuma
  for (const [i, tipo, candidatas] of [
    [2, "nota_fiscal", [{ transacao_id: tx.id, descricao: tx.descricao, valor: 45.9 }]],
    [3, "boleto", []],
  ] as const) {
    const linha = s.b.tabela("agente_despesas_documento").find((d) => d.indice === i)!;
    assert.deepEqual(
      [
        doc(i).tipo,
        doc(i).situacao,
        doc(i).retido_fundo,
        doc(i).candidatas,
        doc(i).despesa_indice,
        doc(i).transacao_id,
        doc(i).documento_id,
        doc(i).valor,
        doc(i).emitente_nome,
      ],
      [tipo, "aguardando", true, candidatas.length, null, null, linha.id, 150, "Loja Exemplo"]
    );
    assert.deepEqual(
      [linha.tipo, linha.situacao, linha.candidatas, linha.transacao_id, linha.emitente_documento],
      [tipo, "aguardando", candidatas, null, CNPJ_LOJA]
    );
    assert.ok(s.b.objetos.has(linha.arquivo_ref), `o arquivo ${i} fica no Storage`);
  }
  const boleto = s.b.tabela("agente_despesas_documento").find((d) => d.indice === 3)!;
  assert.deepEqual(
    [boleto.chave_nfe, boleto.data_emissao, boleto.arquivo_nome],
    [null, "2026-11-28", "doc3.pdf"]
  );
  const rpcs = s.b.chamadas.filter((x) => x.op === "rpc").map((x) => x.tabela);
  assert.ok(!rpcs.includes("agente_despesas_candidatas_nota"), "nunca o D6(b)");
  assert.equal(rpcs.filter((x) => x === "agente_despesas_anexar").length, 1, "só o cupom");
  // idempotente
  assert.deepEqual(corpo(await s.concluir(id)), c);
  assert.equal(s.b.tabela("agente_despesas_documento").length, 3);
});

test("fundo fixo (0191): só o boleto deixa o lote aguardando; a retomada depois de uma queda não grava de novo", async () => {
  const s = await cenarioFundoFixo();
  const id = await loteDeArquivos(s, "a", [BOLETO_LOJA]);
  let caiu = false;
  s.b.aoFalhar((c) => {
    if (c.tabela === "agente_despesas_lote" && c.op === "update" && !caiu) {
      caiu = true;
      return { message: "connection reset", code: "08006" };
    }
    return undefined;
  });
  const r1 = await s.concluir(id);
  assert.notEqual(r1.status, 200);
  assert.equal(s.b.tabela("agente_despesas_documento").length, 1, "gravado antes da queda");
  const c = corpo(await s.concluir(id));
  assert.equal(c.resultado, "aguardando");
  assert.equal(c.despesas.length, 0);
  const docs = s.b.tabela("agente_despesas_documento");
  assert.equal(docs.length, 1);
  assert.deepEqual(
    c.documentos.map((d: Record<string, unknown>) => [
      d.documento_id,
      d.tipo,
      d.situacao,
      d.retido_fundo,
      d.candidatas,
    ]),
    [[docs[0].id, "boleto", "aguardando", true, 0]]
  );
  assert.deepEqual([docs[0].tipo, docs[0].candidatas], ["boleto", []]);
  const rpcs = s.b.chamadas.filter((x) => x.op === "rpc").map((x) => x.tabela);
  assert.ok(
    !rpcs.some(
      (x) =>
        x === "agente_despesas_candidatas_nota" ||
        x === "agente_despesas_anexar" ||
        x.startsWith("agente_despesas_lancar")
    )
  );
  assert.ok(s.b.objetos.has(docs[0].arquivo_ref), "o boleto não sai do Storage");
  assert.equal(s.b.tabela("agente_despesas_lote")[0].resultado, "aguardando");
});

test("fundo fixo (0191): a nota em dúvida fica aguardando com o gasto do boleto pago como candidata (D6(a))", async () => {
  const s = await cenarioFundoFixo();
  const loja = { nome: "Loja Exemplo", documento: CNPJ_LOJA, ie: null, endereco: null };
  const nfe = bruto("nota_ou_recibo", {
    tipo: "nfe",
    numero: "91",
    data_emissao: "2026-11-10",
    valor_total: 900,
    emitente: loja,
  });
  const boleto = {
    ...bruto("documento_a_pagar", { tipo: "boleto", valor_total: 1250, emitente: loja }),
    pagamento: { chaves_pix: [], linha_digitavel: LINHA_BANCARIA, copia_e_cola: null },
  };
  const comp = bruto("comprovante_pagamento", {
    tipo: "comprovante_pix",
    data_emissao: "2026-11-30",
    valor_total: 1250,
    emitente: { nome: "Loja Exemplo", documento: null, ie: null, endereco: null },
  });
  const id = await loteDeArquivos(s, "a", [nfe, boleto, comp]);
  const c = corpo(await s.concluir(id));
  assert.equal(c.resultado, "lancada");
  assert.ok(c.avisos_lote.some((a: { codigo: string }) => a.codigo === "fundo_fixo_nota_duvida"));
  const txs = s.b.tabela("transacao_financeira");
  assert.deepEqual(
    txs.map((t) => t.valor),
    [1250]
  );
  const nota = c.documentos.find((d: { indice: number }) => d.indice === 1);
  assert.deepEqual(
    [nota.tipo, nota.situacao, nota.retido_fundo, nota.candidatas, nota.despesa_indice],
    ["nota_fiscal", "aguardando", true, 1, null]
  );
  // a tela do SIGO (0191) oferece primeiro as candidatas gravadas: o gasto de R$ 1.250,00 sobre o qual a pessoa decide
  const linha = s.b.tabela("agente_despesas_documento").find((d) => d.indice === 1)!;
  assert.deepEqual(
    [linha.situacao, linha.candidatas],
    ["aguardando", [{ transacao_id: txs[0].id, descricao: txs[0].descricao, valor: 1250 }]]
  );
  const rpcs = s.b.chamadas.filter((x) => x.op === "rpc").map((x) => x.tabela);
  assert.ok(!rpcs.includes("agente_despesas_candidatas_nota"), "nunca o D6(b)");
});

test("retomada: queda ao concluir um lote com o mesmo comprovante duas vezes; repetir conclui (T19 só depois de concluído)", async () => {
  const s = await cenarioFundoFixo();
  const comp = bruto("comprovante_pagamento", {
    tipo: "comprovante_pix",
    data_emissao: "2026-11-30",
    valor_total: 77.7,
    emitente: { nome: "Favorecido Exemplo", documento: null, ie: null, endereco: null },
  });
  // o item 3 é o mesmo arquivo do item 2 (mesmo SHA-256)
  const r = corpo(
    await s.abrir("a", [
      await s.arquivo("M1", 1),
      await s.arquivo("M2", 2),
      await s.arquivo("M3", 2),
    ])
  );
  s.enviar(r.lote_id, 1, PDF(1));
  s.enviar(r.lote_id, 2, PDF(2));
  s.enviar(r.lote_id, 3, PDF(2));
  for (const [n, leitura] of [
    [1, CUPOM],
    [2, comp],
    [3, comp],
  ] as const) {
    s.ia.arquivo = leitura;
    await s.ler(r.lote_id, n);
  }
  let caiu = false;
  s.b.aoFalhar((c) => {
    if (c.tabela === "agente_despesas_lote" && c.op === "update" && !caiu) {
      caiu = true;
      return { message: "connection reset", code: "08006" };
    }
    return undefined;
  });
  const r1 = await s.concluir(r.lote_id);
  assert.notEqual(r1.status, 200);
  const item = (n: number) =>
    s.b.tabela("agente_despesas_item").find((i) => i.lote_id === r.lote_id && i.indice === n)!;
  // o lote não concluiu: a leitura da cópia fica inteira para a retomada remontar o mesmo plano
  assert.equal(item(3).leitura.final.documento.valor_total, 77.7);
  const r2 = await s.concluir(r.lote_id);
  assert.equal(r2.status, 200, JSON.stringify(r2.corpo));
  const c = corpo(r2);
  assert.equal(c.resultado, "lancada");
  // só o cupom sai pago; o comprovante (sem par: há uma nota no lote) fica em Documentos do WhatsApp, uma vez só
  assert.deepEqual(
    s.b.tabela("transacao_financeira").map((t) => t.valor),
    [45.9]
  );
  assert.ok(
    c.avisos_lote.some((a: { codigo: string }) => a.codigo === "fundo_fixo_comprovante_sem_par")
  );
  const docs = s.b.tabela("agente_despesas_documento");
  assert.deepEqual(
    docs.map((d) => [d.indice, d.tipo, d.situacao]),
    [
      [1, "nota_fiscal", "anexado"],
      [2, "comprovante", "aguardando"],
    ]
  );
  assert.deepEqual(
    c.documentos.map((d: Record<string, unknown>) => [d.indice, d.documento_id, d.retido_fundo]),
    [
      [1, docs[0].id, undefined],
      [2, docs[1].id, true],
    ]
  );
  // concluído: a cópia do comprovante fica só com a classe (T19); o que virou documento fica inteiro
  assert.deepEqual(item(3).leitura, { final: { classe: "comprovante_pagamento" } });
  assert.equal(item(2).leitura.final.documento.valor_total, 77.7);
  assert.equal(s.b.tabela("agente_despesas_lote")[0].situacao, "concluido");
  assert.deepEqual(corpo(await s.concluir(r.lote_id)), c);
});

// ------------------------------------------------------------------ arquivo reenviado (0192, §7.16)

const RESOLVER = "agente_despesas_resolver_reenviados";
const chamadasResolver = (b: ReturnType<typeof criarBanco>) =>
  b.chamadas
    .filter((x) => x.op === "rpc" && x.tabela === RESOLVER)
    .map((x) => x.payload as { p_lote_id: string; p_shas: string[]; p_empresa_id: string });
const COMP_CUPOM = bruto("comprovante_pagamento", {
  tipo: "comprovante_pix",
  data_emissao: "2026-11-30",
  valor_total: 45.9,
  emitente: { nome: "Restaurante Exemplo", documento: null, ie: null, endereco: null },
});
const COMP_LOJA = bruto("comprovante_pagamento", {
  tipo: "comprovante_pix",
  data_emissao: "2026-11-30",
  valor_total: 150,
  emitente: { nome: "Loja Exemplo", documento: CNPJ_LOJA, ie: null, endereco: null },
});
const OUTRO_ARQ = bruto("outro", { tipo: "outro" });
/** a resposta sem os UUIDs (lote, despesa, documento), para comparar dois cenários iguais */
const semIds = (x: unknown) =>
  JSON.parse(
    JSON.stringify(x).replace(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g,
      "<id>"
    )
  );
const ordenados = (xs: string[]) => [...xs].sort();

test("0192: lote real chama a resolver_reenviados uma vez, com o sha do que guardou (anexo e documentos), nunca o do arquivo apagado", async () => {
  const s = await cenarioFundoFixo();
  // cupom + comprovante dele (um gasto: o cupom é documento anexado, o comprovante é anexo), boleto sem comprovante
  // (fica aguardando) e um "outro" (sai do Storage)
  const id = await loteDeArquivos(s, "a", [CUPOM, COMP_CUPOM, BOLETO_LOJA, OUTRO_ARQ]);
  const c = corpo(await s.concluir(id));
  assert.equal(c.resultado, "lancada");
  assert.equal(c.despesas.length, 1);
  const item = (n: number) =>
    s.b.tabela("agente_despesas_item").find((i) => i.lote_id === id && i.indice === n)!;
  assert.deepEqual(
    s.b.tabela("transacao_anexo").map((a) => a.url),
    [item(2).arquivo_ref, item(1).arquivo_ref]
  );
  assert.deepEqual(
    s.b.tabela("agente_despesas_documento").map((d) => [d.indice, d.situacao]),
    [
      [1, "anexado"],
      [3, "aguardando"],
    ]
  );
  assert.ok(!s.b.objetos.has(item(4).arquivo_ref), "o 'outro' saiu do Storage");
  const chamadas = chamadasResolver(s.b);
  assert.equal(chamadas.length, 1);
  assert.deepEqual([chamadas[0].p_lote_id, chamadas[0].p_empresa_id], [id, EMPRESA]);
  assert.deepEqual(
    ordenados(chamadas[0].p_shas),
    ordenados([await sha(PDF(1)), await sha(PDF(2)), await sha(PDF(3))])
  );
  assert.ok(!chamadas[0].p_shas.includes(await sha(PDF(4))));
  // depois dos documentos e antes de o lote concluir
  const ordem = (f: (x: (typeof s.b.chamadas)[number]) => boolean) => s.b.chamadas.findIndex(f);
  const iResolver = ordem((x) => x.tabela === RESOLVER);
  assert.ok(iResolver > ordem((x) => x.tabela === "agente_despesas_anexar"));
  assert.ok(
    iResolver <
      ordem(
        (x) =>
          x.tabela === "agente_despesas_lote" &&
          x.op === "update" &&
          (x.payload as Record<string, unknown>).situacao === "concluido"
      )
  );
  // a resposta não muda de forma
  assert.ok(!JSON.stringify(c).includes("reenviad"));

  // grupo de pagamentos (não fundo fixo): o boleto anexado à despesa em aberto e o recibo que ficou aguardando
  const n = await cenario("real");
  const idN = await loteLido(
    n,
    "a",
    [n.msg("M1", { texto: TEXTO_PIX }), await n.arquivo("M2", 1)],
    [PDF(1)]
  );
  assert.equal(corpo(await n.concluir(idN)).resultado, "lancada");
  n.ia.arquivo = RECIBO;
  const idR = await loteLido(n, "b", [await n.arquivo("M3", 2)], [PDF(2)]);
  assert.equal(corpo(await n.concluir(idR)).resultado, "aguardando");
  assert.deepEqual(
    chamadasResolver(n.b).map((x) => [x.p_lote_id, x.p_shas]),
    [
      [idN, [await sha(PDF(1))]],
      [idR, [await sha(PDF(2))]],
    ]
  );
});

test("0192: sem arquivo guardado (o único arquivo saiu do Storage, ou só texto) a resolver_reenviados não é chamada", async () => {
  const s = await cenario("real");
  s.ia.arquivo = COMP_LOJA;
  const id = await loteLido(s, "a", [await s.arquivo("M1", 1)], [PDF(1)]);
  const c = corpo(await s.concluir(id));
  assert.deepEqual([c.resultado, c.motivo_ignorada], ["ignorada", "comprovante"]);
  const ref = s.b.tabela("agente_despesas_item").find((i) => i.lote_id === id)!.arquivo_ref;
  assert.ok(!s.b.objetos.has(ref));
  const id2 = await loteLido(s, "b", [s.msg("M2", { texto: TEXTO_PIX })], []);
  assert.equal(corpo(await s.concluir(id2)).resultado, "lancada");
  // fundo fixo: só um arquivo que a IA não leu (sai do Storage)
  const f = await cenarioFundoFixo();
  const r = corpo(await f.abrir("a", [await f.arquivo("M1", 9)]));
  f.enviar(r.lote_id, 1, PDF(9));
  f.ia.falhar = true;
  await f.ler(r.lote_id, 1);
  const cf = corpo(await f.concluir(r.lote_id, true));
  assert.equal(cf.resultado, "nao_lido");
  assert.ok(cf.avisos_lote.some((a: { codigo: string }) => a.codigo === "fundo_fixo_nao_lido"));
  const refF = f.b.tabela("agente_despesas_item").find((i) => i.lote_id === r.lote_id)!.arquivo_ref;
  assert.ok(!f.b.objetos.has(refF));
  assert.deepEqual(chamadasResolver(s.b), []);
  assert.deepEqual(chamadasResolver(f.b), []);
});

test("0192: no ensaio a resolver_reenviados nunca é chamada", async () => {
  const s = await cenarioFundoFixo({}, "ensaio");
  const id = await loteDeArquivos(s, "a", [CUPOM, COMP_CUPOM, BOLETO_LOJA]);
  assert.equal(corpo(await s.concluir(id)).resultado, "lancada");
  const n = await cenario("ensaio");
  n.ia.arquivo = RECIBO;
  const idN = await loteLido(n, "a", [await n.arquivo("M1", 1)], [PDF(1)]);
  assert.equal(corpo(await n.concluir(idN)).resultado, "aguardando");
  assert.deepEqual(chamadasResolver(s.b), []);
  assert.deepEqual(chamadasResolver(n.b), []);
});

test("0192: a resolver_reenviados com erro não muda nada: 200, a mesma resposta, lote concluído, só o código no log", async () => {
  const montar = async (estragar?: (s: Awaited<ReturnType<typeof cenario>>) => void) => {
    const s = await cenarioFundoFixo();
    estragar?.(s);
    const id = await loteDeArquivos(s, "a", [CUPOM, COMP_CUPOM, BOLETO_LOJA]);
    return { s, id, r: await s.concluir(id) };
  };
  const certo = await montar();
  assert.equal(certo.r.status, 200);
  assert.equal(certo.r.log, undefined);
  assert.equal(chamadasResolver(certo.s.b).length, 1);
  const casos: Array<[(s: Awaited<ReturnType<typeof cenario>>) => void, string]> = [
    [
      (s) =>
        s.b.aoFalhar((x) =>
          x.tabela === RESOLVER
            ? { message: "agente_despesas:lote_nao_encontrado", code: "P0001" }
            : undefined
        ),
      "reenviados defeito lote_nao_encontrado P0001",
    ],
    [
      // a migração 0192 ainda não aplicada (ou com outra assinatura): o PostgREST não acha a função
      (s) =>
        s.b.aoFalhar((x) =>
          x.tabela === RESOLVER
            ? { message: "Could not find the function", code: "PGRST202" }
            : undefined
        ),
      "reenviados banco PGRST202",
    ],
    [
      (s) => {
        s.b.rpcs[RESOLVER] = () => {
          throw new TypeError("falha inventada");
        };
      },
      "reenviados TypeError",
    ],
  ];
  for (const [estragar, log] of casos) {
    const { s, id, r } = await montar(estragar);
    assert.equal(r.status, 200, log);
    assert.equal(r.log, log);
    assert.equal(chamadasResolver(s.b).length, 1);
    assert.deepEqual(semIds(r.corpo), semIds(certo.r.corpo));
    const lote = s.b.tabela("agente_despesas_lote").find((l) => l.id === id)!;
    assert.deepEqual([lote.situacao, lote.resultado], ["concluido", "lancada"]);
    assert.deepEqual(lote.resposta, r.corpo);
    assert.equal(s.b.tabela("transacao_financeira").length, 1);
    assert.deepEqual(
      s.b.tabela("agente_despesas_documento").map((d) => d.situacao),
      ["anexado", "aguardando"]
    );
    // concluído: a repetição devolve o guardado, sem chamar de novo
    assert.deepEqual(corpo(await s.concluir(id)), r.corpo);
    assert.equal(chamadasResolver(s.b).length, 1);
  }
});

test("0192: o boleto que ficou aguardando fecha quando o mesmo arquivo volta pago; a retomada depois de uma queda chama de novo sem efeito", async () => {
  const s = await cenarioFundoFixo();
  // lote antigo: o boleto sozinho fica em Documentos do WhatsApp
  const antigo = corpo(
    await s.abrir("a", [await s.arquivo("M1", 5, { enviada_em: "2026-12-01T12:00:00Z" })])
  );
  s.enviar(antigo.lote_id, 1, PDF(5));
  s.ia.arquivo = BOLETO_LOJA;
  await s.ler(antigo.lote_id, 1);
  assert.equal(corpo(await s.concluir(antigo.lote_id)).resultado, "aguardando");
  const docAntigo = () =>
    s.b.tabela("agente_despesas_documento").find((d) => d.lote_id === antigo.lote_id)!;
  assert.equal(docAntigo().situacao, "aguardando", "nenhum lote mais antigo: nada fecha");

  // lote novo: o mesmo boleto (os mesmos bytes) com o comprovante dele
  const novo = corpo(await s.abrir("b", [await s.arquivo("M2", 5), await s.arquivo("M3", 6)]));
  s.enviar(novo.lote_id, 1, PDF(5));
  s.enviar(novo.lote_id, 2, PDF(6));
  s.ia.arquivo = BOLETO_LOJA;
  await s.ler(novo.lote_id, 1);
  s.ia.arquivo = COMP_LOJA;
  await s.ler(novo.lote_id, 2);
  let caiu = false;
  s.b.aoFalhar((x) => {
    if (x.tabela === "agente_despesas_lote" && x.op === "update" && !caiu) {
      caiu = true;
      return { message: "connection reset", code: "08006" };
    }
    return undefined;
  });
  const r1 = await s.concluir(novo.lote_id);
  assert.notEqual(r1.status, 200);
  const shasNovo = ordenados([await sha(PDF(5)), await sha(PDF(6))]);
  assert.deepEqual(
    chamadasResolver(s.b).map((x) => [x.p_lote_id, ordenados(x.p_shas)]),
    [
      [antigo.lote_id, [await sha(PDF(5))]],
      [novo.lote_id, shasNovo],
    ]
  );
  const fechado = { ...docAntigo() };
  assert.deepEqual(
    [fechado.situacao, fechado.resolvido_por, fechado.motivo_descarte, fechado.transacao_id],
    [
      "descartado",
      "agente",
      "O mesmo arquivo foi reenviado no grupo: ficou o envio mais novo.",
      null,
    ]
  );

  // retomada: chama de novo (a RPC não acha mais nada) e conclui; a resposta não fala disso
  const r2 = await s.concluir(novo.lote_id);
  assert.equal(r2.status, 200, JSON.stringify(r2.corpo));
  assert.equal(r2.log, undefined);
  const c = corpo(r2);
  assert.equal(c.resultado, "lancada");
  assert.deepEqual(
    s.b.tabela("transacao_financeira").map((t) => t.valor),
    [150]
  );
  assert.deepEqual(c.documentos, [], "o boleto e o comprovante vão como anexos do gasto");
  assert.deepEqual(
    chamadasResolver(s.b).map((x) => [x.p_lote_id, ordenados(x.p_shas)]),
    [
      [antigo.lote_id, [await sha(PDF(5))]],
      [novo.lote_id, shasNovo],
      [novo.lote_id, shasNovo],
    ]
  );
  assert.deepEqual(docAntigo(), fechado, "a segunda chamada não mexe no que já fechou");
  assert.ok(s.b.objetos.has(docAntigo().arquivo_ref), "o arquivo antigo sai só pela limpeza");
});

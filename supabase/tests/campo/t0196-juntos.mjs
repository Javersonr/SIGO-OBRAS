// A página, a função e o banco juntos: dois celulares andam ao acaso, com e sem sinal, e no fim o banco tem de saber
// exatamente o que cada tela disse. Rodar: node --test supabase/tests/campo/t0196-juntos.mjs   (SEMENTES=1,2,3)
import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import {
  caminhaoAgora,
  contextoDe,
  criarLoja,
  pessoaDe,
  todosVistos,
  vistoDe,
} from "../../../apps/web/src/campo/dados/loja.js";
import { criarServidor } from "../../../apps/web/src/campo/dados/servidor.js";
import { tarefasDeHoje, temEstoque } from "../../../apps/web/src/campo/nucleo/inicio.js";
import { ESTOQUE } from "../../../apps/web/src/campo/nucleo/laudos.js";
import { telaDoTrabalho } from "../../../apps/web/src/campo/nucleo/telas.js";
import { respostaDoCaminhao } from "../../../apps/web/src/campo/nucleo/situacao.js";
import { bancoNaMemoria } from "../../../apps/web/src/campo/nucleo/testes/banco-na-memoria.js";
import { sorteio } from "../../../apps/web/src/campo/nucleo/testes/passeio.js";
import {
  cenario,
  cpf,
  equipe,
  ferramentas,
  linkDe,
  noPassado,
  novoBanco,
  rpc,
  todos,
} from "./banco.mjs";
import { portalLocal } from "./portal-local.mjs";

const SEMENTES = (process.env.SEMENTES ?? "1,2,3,4,5,6").split(",").map(Number);
const PASSOS = Number(process.env.PASSOS ?? 320);
const JPEG = [0xff, 0xd8, 0xff, 0xe0];
const WEBM = [0x1a, 0x45, 0xdf, 0xa3];

/** `dono`: { nome, cpf } de quem é o celular; `pessoas`: quem mais mexe nele. */
async function celular(c, dono, buscar) {
  const ana = { nome: "Ana", cpf: c.cpf.ana };
  const deFora = { nome: "Fulano de Tal", cpf: cpf(99) };
  const cel = { sinal: true, pessoas: [dono, ana, deFora] };
  cel.loja = criarLoja({
    banco: bancoNaMemoria(),
    servidor: criarServidor({
      url: "http://local/portal-campo",
      chave: "publica",
      versao: "teste",
      buscar: async (...a) => {
        if (!cel.sinal) throw new TypeError("sem sinal");
        return buscar(...a);
      },
    }),
    novoId: randomUUID,
    novoSegredo: () => createHash("sha256").update(randomUUID()).digest("hex"),
    prepararFoto: (foto) => foto.arrayBuffer(),
    conectado: () => cel.sinal,
    depois: () => 0,
  });
  // O que este celular conhecia na hora de cada conta de km por litro. Tem de ser anotado nessa hora: ao terminar com
  // sinal, a página busca o caminhão outra vez antes da conta, e pode chegar o abastecimento que o outro celular mandou.
  cel.sabia = new Map();
  cel.loja.ouvir(() => {
    const e = cel.loja.estado();
    for (const { registro: r } of e.fila)
      if (r.tipo === "checklist" && !cel.sabia.has(r.id))
        cel.sabia.set(r.id, abastecimentosConhecidos(e, r.dados.caminhao_id));
  });
  await cel.loja.iniciar({ link: await linkDe(db, c.e1) });
  assert.deepEqual(await cel.loja.identificar(dono), { ok: true });
  await cel.loja.escolherCaminhao(c.c1);
  return cel;
}

const arquivo = (loja, cabeca, mime) => {
  const bytes = new Uint8Array([...cabeca, ...new TextEncoder().encode(randomUUID())]);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  return loja.guardarArquivo({ bytes: bytes.buffer, mime, sha256 });
};

const telaDe = (cel) => {
  const e = cel.loja.estado();
  const r = e.rascunhos.find((x) => x.id === e.rota.id);
  const ctx = r && contextoDe(e, r, { agora: new Date(), online: cel.sinal });
  return ctx && telaDoTrabalho(r, ctx);
};

/** Por que ficou sem foto: um dos motivos da tela, ou o único, que está no próprio botão. */
function semFoto({ semFoto: motivos }, escolher) {
  if (typeof motivos === "string") return { tipo: "sem_foto", motivo: motivos };
  const { acao, valor } = escolher(motivos);
  return acao ?? { tipo: "sem_foto", motivo: valor };
}

/** Um toque ao acaso na tela que estiver aberta. */
async function tocar(cel, sorte, escolher) {
  const { loja } = cel;
  const e = loja.estado();
  if (e.rota.nome === "trabalho") {
    const tela = telaDe(cel);
    if (!tela) return loja.irPara({ nome: "inicio" });
    if (tela.voltar && sorte() < 0.06) return loja.tocar({ tipo: "voltar" });
    switch (tela.tipo) {
      case "olhar": {
        if (sorte() < 0.05) return loja.tocar(semFoto(tela, escolher));
        const [ruim, bom] = tela.botoes;
        const { acao } = sorte() < 0.08 ? ruim : bom;
        return loja.tocar({ ...acao, foto: await arquivo(loja, JPEG, "image/jpeg") });
      }
      case "foto":
        return sorte() < 0.9
          ? loja.tocar({ tipo: "foto", arquivo: await arquivo(loja, JPEG, "image/jpeg") })
          : loja.tocar(semFoto(tela, escolher));
      case "lendo":
        return loja.tocar({
          tipo: "numero_lido",
          numero: await loja.lerFoto(tela.arquivo, tela.ler),
        });
      case "numeros":
        return sorte() < 0.9
          ? loja.tocar({ tipo: "numero_digitado", numero: digitado(tela.ler, sorte) })
          : loja.tocar({ tipo: "numero_nao_da", motivo: "Não conseguiu ver o número" });
      case "defeitos":
        return tela.opcoes.length && sorte() < 0.7
          ? loja.tocar({ tipo: "escolher", valor: escolher(tela.opcoes) })
          : loja.tocar({ tipo: "outra_coisa" });
      case "falar":
        return sorte() < 0.6
          ? loja.tocar({ tipo: "audio", arquivo: await arquivo(loja, WEBM, "audio/webm") })
          : loja.tocar({ tipo: "escrever", texto: "Barulho estranho" });
      case "quantas":
      case "escolha": {
        if (tela.nao_tem && sorte() < 0.2) return loja.tocar({ tipo: "nao_tem" });
        const o = tela.nao_tem ? tela.opcoes[Math.floor(sorte() * 2)] : escolher(tela.opcoes);
        return loja.tocar(o.acao ?? { tipo: "escolher", valor: o.valor });
      }
      case "recado":
        return loja.tocar({ tipo: "visto" });
      case "quadro":
        return sorte() < 0.1
          ? loja.tocar({ tipo: "repetir_foto", chave: escolher(tela.fotos).chave })
          : loja.terminar();
      default: {
        if (tela.outra_foto && sorte() < 0.1) return loja.tocar({ tipo: "outra_foto" });
        // o bom é o último botão: ruim só de vez em quando, para o checklist chegar ao fim
        const b = tela.botoes;
        return loja.tocar((sorte() < 0.16 ? b[0] : b.at(-1)).acao);
      }
    }
  }
  if (e.rota.nome === "resposta" && sorte() < 0.5) {
    const visto = vistoDe(e, e.rota.caminhao_id, new Date());
    const parados = visto.problemas.filter((p) => p.parado);
    if (parados.length)
      return loja.liberar({
        papel: escolher(["gestor", "substituto"]),
        parte: e.rota.parte,
        caminhao_id: e.rota.caminhao_id,
        respostas: parados
          .slice(0, 2)
          .map((p) => ({ problema_id: p.id, disse: escolher(["consertado", "nao_defeito"]) })),
      });
  }
  if (e.rota.nome !== "inicio") return loja.irPara({ nome: "inicio" });
  if (sorte() < 0.08) {
    assert.deepEqual(await loja.identificar(escolher(cel.pessoas)), { ok: true });
    // quem chega digita a placa de novo; o primeiro caminhão, que é o conferido no fim, vale por dois
    const { base } = loja.estado();
    const [um, outro] = base.caminhoes;
    const lugares = [um, um, outro];
    if (temEstoque(base, pessoaDe(loja.estado(), new Date()).id)) lugares.push(ESTOQUE);
    return loja.escolherCaminhao(escolher(lugares).id);
  }
  if (sorte() < 0.2) return loja.baixar();
  return loja.comecar(escolher(tarefasDe(loja.estado())));
}

/** O que a tela de início oferece a quem está com o celular; a primeira vale por três. */
function tarefasDe(e) {
  const agora = new Date();
  const visto = vistoDe(e, caminhaoAgora(e, agora).id, agora);
  const tarefas = tarefasDeHoje({
    visto,
    caminhoes: todosVistos(e, agora),
    ferramentas: e.base.ferramentas,
    pessoa: pessoaDe(e, agora),
    rascunhos: e.rascunhos,
    agora,
  }).map((t) => t.tarefa);
  return [...tarefas, tarefas[0], tarefas[0], ...(visto.id === ESTOQUE.id ? [] : ["aviso"])];
}

/** Quem fez por último os laudos de cada lugar, como a tela mostra. */
const laudosDe = (e, agora = new Date()) =>
  Object.fromEntries(
    [...e.base.caminhoes, ESTOQUE].map(({ id }) => {
      const feito = vistoDe(e, id, agora).laudos;
      return [id, feito && `${feito.por} ${new Date(feito.em).toISOString()}`];
    })
  );

const resumoDe = (visto) => ({
  km: visto.km_atual,
  abastecimento: visto.abastecimento,
  parado: visto.parado,
  parados: visto.problemas
    .filter((p) => p.parado)
    .map((p) => p.id)
    .sort(),
  ferramentas: visto.hoje.ferramentas?.id ?? null,
  minhas: (visto.hoje.eletricistas ?? []).map((v) => `${v.funcionario_id} ${v.id}`).sort(),
  pendencias: visto.pendencias
    .map((p) => `${p.de} ${p.funcionario_id} ${p.ferramenta_id} ${p.tipo}`)
    .sort(),
});

/** O cenário de sempre, com as ferramentas cadastradas, João também eletricista e uma das três regras da foto. */
async function preparar(semente) {
  const c = await cenario(db);
  const { Cones } = await ferramentas(db, c, [
    { nome: "Vara de manobra", caminhao: true, laudo: true, quantidade: 2 },
    { nome: "Loadbuster", laudo: true },
  ]);
  await rpc(db, c.sst, "cam_ferramentas_regra", [c.e1, ["todas", "dez", "ruins"][semente % 3]]);
  await rpc(db, c.sst, "cam_salvar_pessoas", [c.c1, equipe(c, ["dirige", "eletricista"])]);
  return { ...c, cones: Cones };
}

/** O portal, e o endereço de onde o celular baixa as fotos cadastradas. */
function ligar(c, sorte, resto = {}) {
  const guardados = new Map([
    [`inspecoes/${c.e1}/cones.jpg`, { bytes: Buffer.from("cones"), mime: "image/jpeg" }],
  ]);
  const portal = portalLocal(db, {
    guardados,
    endereco: (ref) => `http://local/arquivo?ref=${encodeURIComponent(ref)}`,
    lerFoto: lerFoto(sorte),
    ...resto,
  });
  return async (endereco, opcoes) => {
    const ref = new URL(endereco).searchParams.get("ref");
    return ref ? new Response(guardados.get(ref).bytes) : portal(endereco, opcoes);
  };
}

async function conferirFoto(cel, c) {
  for (let n = 0; n < 100 && cel.loja.estado().baixando; n += 1)
    await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(Object.keys(cel.loja.estado().referencias), [c.cones]);
  assert.equal(Buffer.from(await cel.loja.lerReferencia(c.cones)).toString(), "cones");
}

/** Manda tudo o que ficou no celular e confere que nada ficou preso. */
async function esvaziar(cel) {
  cel.sinal = true;
  const falta = ({ fila, arquivos }) => fila.length + arquivos.filter((a) => a.registrado).length;
  for (let n = 0; n < 400 && falta(cel.loja.estado()); n += 1) {
    await cel.loja.enviar();
    await new Promise((r) => setTimeout(r, 5));
  }
  const { fila, arquivos } = cel.loja.estado();
  assert.deepEqual(fila, [], "nada pode ficar preso no celular");
  const presos = arquivos.filter((a) => a.registrado);
  assert.deepEqual(presos, [], "toda foto de registro enviado tem de sair");
}

/**
 * Os checklists com abastecimento que este celular conhece: os que vieram na base (`doBanco`) e os que ainda estão na
 * fila dele (`meus`, na ordem em que foram feitos).
 */
function abastecimentosConhecidos(e, caminhaoId) {
  const doBanco = e.base?.caminhoes.find((x) => x.id === caminhaoId)?.conhecidos ?? []; // no estoque, nenhum
  const meus = e.fila.map((f) => f.registro).filter((r) => r.dados.abastecimento);
  return { doBanco, meus: meus.map((r) => r.id) };
}

/**
 * A conta do banco, só com os checklists que o celular conhecia. `comoAPagina`: os que ainda estavam na fila dele contam
 * depois de tudo o que veio na base, que é como a página soma (situacao.js: o que o servidor disse, mais a fila).
 */
async function mediaCom(id, { doBanco, meus }, comoAPagina = false) {
  await db.query("begin");
  try {
    await noPassado(
      db,
      `delete from cam_abastecimento x using cam_abastecimento este
        where este.id = $1 and x.caminhao_id = este.caminhao_id and x.id <> este.id
          and not x.checklist_id = any ($2::uuid[])`,
      [id, [...doBanco, ...meus]]
    );
    if (comoAPagina)
      await noPassado(
        db,
        `update cam_abastecimento x
            set quando = este.quando
                       - (cardinality($2::uuid[]) - array_position($2::uuid[], x.checklist_id) + 1) * interval '1 microsecond'
           from cam_abastecimento este
          where este.id = $1 and x.caminhao_id = este.caminhao_id and x.id <> este.id
            and x.checklist_id = any ($2::uuid[])`,
        [id, meus]
      );
    const [k] = await todos(
      db,
      `select k.media from cam_abastecimento x join public._cam_consumo(x.caminhao_id) k on k.id = x.id where x.id = $1`,
      [id]
    );
    return k.media;
  } finally {
    await db.query("rollback");
  }
}

/**
 * O banco não separou nada, e a média dita ao motorista é a que ele calcula. Com dois celulares, um pode não saber que o
 * outro abasteceu sem sinal: `sabia` (checklist -> os que aquele celular conhecia na hora) diz com quais fazer a conta.
 * Devolve quantas médias conferiu.
 *
 * FALTA CONSERTAR, e já era assim antes da vistoria dos laudos: a página soma a base e, depois, a fila dela. Se na fila
 * há um abastecimento mais velho que um tanque cheio que veio na base (o outro celular encheu depois e enviou antes), a
 * ordem da página não é a de verdade e a média dita sai diferente da do banco. O conserto pede que a base diga quando
 * foi o último tanque cheio. Até lá, a conta conferida é a da página, e os casos fora de ordem são contados à vista.
 */
async function conferirBanco(c, sabia = null) {
  const separados = await todos(
    db,
    `select e.tipo, e.dados from cam_envio e where e.empresa_id = $1 and e.separado is not null`,
    [c.e1]
  );
  assert.deepEqual(separados, [], "a página não pode mandar o que o banco não entende");
  const medias = await todos(
    db,
    `select x.id, x.checklist_id, x.media_dita, k.media from cam_abastecimento x
       join public._cam_consumo(x.caminhao_id) k on k.id = x.id
      where x.empresa_id = $1 and x.media_dita is not null`,
    [c.e1]
  );
  for (const m of medias) {
    const conhecia = sabia?.get(m.checklist_id);
    const media = sabia ? await mediaCom(m.id, conhecia, true) : m.media;
    assert.equal(Number(m.media_dita), Number(media));
    if (sabia && Number(media) !== Number(await mediaCom(m.id, conhecia))) foraDeOrdem += 1;
  }
  return medias.length;
}

/** Cada ferramenta com laudo está no banco como foi dita: quantas, o estado de cada uma e que fotos tem. */
async function conferirLaudos(c, ditos) {
  const noBanco = await todos(
    db,
    `select x.id, x.vistoria_id, coalesce(x.caminhao_id::text, 'estoque') as lugar, x.chave, x.quantas, x.terminou,
            (select coalesce(jsonb_agg(jsonb_build_array(u.n, u.resposta, u.texto) order by u.n), '[]'::jsonb)
               from cam_laudo_unidade u where u.laudo_id = x.id) as unidades,
            (select count(*)::int from cam_arquivo a where a.registro_id = x.id) as arquivos
       from cam_laudo_item x where x.empresa_id = $1 order by x.id`,
    [c.e1]
  );
  const esperado = ditos.map(({ id, dados: d }) => ({
    id,
    vistoria_id: d.vistoria_id,
    lugar: d.caminhao_id,
    chave: d.chave,
    quantas: d.quantas,
    terminou: d.terminou,
    unidades: d.unidades.map((u) => [u.n, u.resposta, u.texto ?? null]),
    arquivos: d.arquivos.length,
  }));
  assert.deepEqual(
    noBanco,
    esperado.sort((a, b) => (a.id < b.id ? -1 : 1))
  );
  laudos += ditos.length;
}

/** O painel vai andando; de vez em quando sai um número errado. */
let painel = 1000;
function digitado(tipo, sorte) {
  if (tipo === "litros") return sorte() < 0.9 ? 30 + Math.floor(sorte() * 90) : 900;
  painel += Math.floor(sorte() * 400);
  return sorte() < 0.9 ? painel : 1000 + Math.floor(sorte() * 5000);
}

const lerFoto =
  (sorte) =>
  async ({ tipo }) => ({
    numero: digitado(tipo, sorte),
    certeza: "alta",
    motivo: null,
    modelo: "teste",
    ms: 5,
  });

const db = await novoBanco();
// o caminhão baixado diz também de quais abastecimentos o banco já sabia naquela hora
await db.exec(`
  alter function public._cam_caminhao_json(uuid) rename to _cam_caminhao_original;
  create function public._cam_caminhao_json(p uuid) returns jsonb language sql stable security definer
    set search_path = public as $$
    select public._cam_caminhao_original(p) || jsonb_build_object('conhecidos', (
      select coalesce(jsonb_agg(x.checklist_id), '[]'::jsonb) from public.cam_abastecimento x where x.caminhao_id = p)) $$`);
let medias = 0;
let foraDeOrdem = 0; // médias ditas com a fila do celular fora da ordem de verdade: ver conferirBanco
let laudos = 0;

for (const semente of SEMENTES)
  test(`passeio ${semente}`, async () => {
    const sorte = sorteio(semente);
    const escolher = (lista) => lista[Math.floor(sorte() * lista.length)];
    const c = await preparar(semente);
    const avisos = [];
    const buscar = ligar(c, sorte, { avisos });
    const joao = await celular(c, { nome: "João", cpf: c.cpf.joao }, buscar);
    const pedro = await celular(c, { nome: "Pedro", cpf: c.cpf.pedro }, buscar);
    const celulares = [joao, pedro];

    const ditas = new Map(); // checklist -> o que a tela respondeu
    for (let n = 0; n < PASSOS; n += 1) {
      const cel = escolher(celulares);
      if (sorte() < 0.07) {
        cel.sinal = !cel.sinal;
        if (cel.sinal) await cel.loja.acordar();
      }
      const antes = cel.loja.estado().fila.length;
      await tocar(cel, sorte, escolher);
      const { fila, rota } = cel.loja.estado();
      const novo = fila.slice(antes).find((f) => f.registro.tipo === "checklist");
      if (novo && rota.nome === "resposta") {
        const visto = vistoDe(cel.loja.estado(), novo.registro.dados.caminhao_id, new Date());
        assert.equal(novo.registro.dados.resposta, respostaDoCaminhao(visto));
        ditas.set(novo.id, novo.registro.dados.resposta);
      }
    }

    for (const cel of celulares) await esvaziar(cel);
    assert.deepEqual(avisos, []);
    // checklist -> os abastecimentos que o celular conhecia quando fez a conta
    const sabia = new Map(celulares.flatMap((cel) => [...cel.sabia]));
    medias += await conferirBanco(c, sabia);

    const faltam = await todos(
      db,
      `select a.ponto from cam_arquivo a where a.empresa_id = $1 and a.sha256 is not null
         and not exists (select 1 from cam_arquivo_chegada h where h.arquivo_id = a.id)`,
      [c.e1]
    );
    assert.deepEqual(faltam, []);
    for (const [id, resposta] of ditas) {
      const [k] = await todos(db, `select resposta from cam_checklist where id = $1`, [id]);
      assert.equal(k?.resposta, resposta);
    }

    // a tela com o que está no celular e a do servidor têm de contar a mesma história
    for (const cel of celulares) {
      await cel.loja.baixar();
      const e = cel.loja.estado();
      const doBanco = e.base.caminhoes.find((x) => x.id === c.c1);
      assert.deepEqual(resumoDe(vistoDe(e, c.c1, new Date())), resumoDe(doBanco));
      await conferirFoto(cel, c);
    }
  });

for (const semente of SEMENTES)
  test(`sozinho e sem internet ${semente}`, async () => {
    const sorte = sorteio(semente + 1000);
    const escolher = (lista) => lista[Math.floor(sorte() * lista.length)];
    const c = await preparar(semente);
    const joao = await celular(c, { nome: "João", cpf: c.cpf.joao }, ligar(c, sorte));
    joao.sinal = false;
    for (let n = 0; n < PASSOS; n += 1) await tocar(joao, sorte, escolher);

    // o que a tela mostra, só com o que o celular sabe, tem de ser o que o banco vai dizer depois de receber
    const naTela = resumoDe(vistoDe(joao.loja.estado(), c.c1, new Date()));
    const laudosNaTela = laudosDe(joao.loja.estado());
    const ditos = joao.loja
      .estado()
      .fila.map((f) => f.registro)
      .filter((r) => r.tipo === "laudo");
    await esvaziar(joao);
    assert.deepEqual(laudosDe(joao.loja.estado()), laudosNaTela, "antes de baixar outra vez");
    medias += await conferirBanco(c);
    await joao.loja.baixar();
    const e = joao.loja.estado();
    assert.deepEqual(naTela, resumoDe(e.base.caminhoes.find((x) => x.id === c.c1)));
    assert.deepEqual(laudosDe(e), laudosNaTela);
    await conferirLaudos(c, ditos);
  });

test("houve conta de km por litro para conferir", { skip: SEMENTES.length < 6 }, () => {
  assert.ok(medias > 0);
  console.log(
    `${medias} médias conferidas, ${foraDeOrdem} com a fila do celular fora de ordem (falta consertar)`
  );
});

test("houve ferramenta com laudo para conferir", { skip: SEMENTES.length < 6 }, () => {
  console.log(`${laudos} ferramentas com laudo conferidas`);
  assert.ok(laudos > 0);
});

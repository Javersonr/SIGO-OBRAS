// Tudo de mentira neste computador, para ver a página do campo e o escritório no navegador sem tocar na produção:
// o banco é o PGlite com as migrações reais, a função é a de verdade, as fotos ficam na memória e a "IA" chuta o número.
//   1. em apps/web: VITE_SUPABASE_URL=http://localhost:4180 VITE_SUPABASE_ANON_KEY=teste npx vite build --config vite.campo.config.js
//   2. node supabase/tests/campo/servidor.mjs   e abrir http://localhost:4180/teste
// Com outra porta, outra montagem e uma lista de ferramentas com fotos: ... servidor.mjs 4181 campo-novo pasta/lista.json
//   (a lista: [{ nome, caminhao, eletricista, quantidade, quantidade_eletricista, foto: "arquivo.jpg" }], fotos ao lado)
// O escritório: node supabase/tests/campo/escritorio/montar.mjs   e abrir http://localhost:4180/escritorio/
// As montagens ficam em apps/web/dist. Para deixar fora do repositório: --outDir na do campo, a pasta na do escritório, e
//   ... servidor.mjs 4181 C:/fora/campo "" C:/fora/escritorio
import { randomUUID } from "node:crypto";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { comPontos, linkDe, novoBanco, novoId, rpc, todos } from "./banco.mjs";
import {
  EMPRESA,
  empresaDeMentira,
  ferramentasEEnvios,
  laudosDasFerramentas,
  pecasDoFerramental,
  turmas,
} from "./escritorio/empresa.mjs";
import { chamar, portalLocal, vezes } from "./portal-local.mjs";

const MONTADA = "http://localhost:4180"; // o endereço que foi na montagem; em outra porta, troca ao servir
const PORTA = Number(process.argv[2] ?? 4180);
// http://127.0.0.1:4180/campo/?e=... abre como se fosse um iPhone
const FINGE_IPHONE = `<script>Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari" })</script>`;
const DIST = fileURLToPath(new URL("../../../apps/web/dist/", import.meta.url));
const PAGINAS = {
  "/campo/": path.resolve(DIST, process.argv[3] || "campo") + path.sep,
  "/escritorio/": path.resolve(DIST, process.argv[5] || "escritorio-teste") + path.sep,
};
const TIPOS = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".webmanifest": "application/manifest+json",
};

const db = await novoBanco();
const naVez = vezes();
const guardados = new Map();
const guardar = (ref, bytes, mime) => {
  guardados.set(ref, { bytes, mime });
  return ref;
};
const c = await empresaDeMentira(db, guardar);
const BALDES = ["inspecoes", "laudos"]; // para onde o escritório manda arquivo
await pecasDoFerramental(db, c); // o cadastro antigo de ferramentas, com o número e a validade do laudo
if (process.argv[4]) {
  const lista = JSON.parse(fs.readFileSync(process.argv[4], "utf8")).map(({ foto, ...f }) => {
    if (!foto) return f;
    const bytes = fs.readFileSync(path.join(path.dirname(process.argv[4]), foto));
    return { ...f, foto_ref: guardar(`inspecoes/${c.e1}/${foto}`, bytes, "image/jpeg") };
  });
  await rpc(db, c.sst, "cam_ferramentas_salvar", [c.e1, lista]);
} else {
  pecas.push(...(await ferramentasEEnvios(db, c, guardar)));
  await laudosDasFerramentas(db, c, guardar);
}
const avisos = [];
let semSinal = false; // /teste/sinal?fora=1 derruba tudo, até a página: só o que o celular guardou responde
const portal = portalLocal(db, {
  naVez,
  guardados,
  avisos,
  endereco: (ref) => `http://localhost:${PORTA}/arquivo?ref=${encodeURIComponent(ref)}`,
  lerFoto: async ({ tipo }) => {
    await new Promise((r) => setTimeout(r, 1200));
    const numero = tipo === "litros" ? 108.4 : 45012;
    return { numero, certeza: "alta", motivo: null, modelo: "de mentira", ms: 1200 };
  },
});
const CAMINHOES = [
  ["AAA1A11", "Caminhão 1", "Tem munck, cesto, escada e cabine da turma. Falta o guia do mês."],
  [
    "BBB2B22",
    "Caminhão 2",
    "Sem munck. O guia do mês já foi feito. A revisão venceu e muitas ferramentas estão ruins.",
  ],
  ["DDD3D33", "Caminhão 3", "Está parado: o licenciamento venceu, e foi o Sistema que viu."],
];
const QUALQUER = "Qualquer uma";
const TUDO = "Conferir o caminhão, ferramentas e guia do mês, em qualquer caminhão";
// [quem, nome, o que faz, o que vê no celular, placas]
const PESSOAS = [
  [
    "joao",
    "João Motorista",
    "Dirige os três caminhões. No 1, também é eletricista",
    "Conferir o caminhão, minhas ferramentas e guia do mês",
    QUALQUER,
  ],
  [
    "pedro",
    "Pedro Operador",
    "Opera o munck e é da turma",
    "Conferir o munck e guia do mês",
    "AAA1A11",
  ],
  [
    "ze",
    "Zé Encarregado",
    "Encarregado dos caminhões 1 e 3",
    "Conferir o caminhão e guia do mês",
    "AAA1A11 ou DDD3D33",
  ],
  ["ana", "Ana da Turma", "É da turma", "Só avisar defeito", "AAA1A11"],
  [
    "novato",
    "Novato",
    "Está na empresa, mas em nenhum caminhão",
    "Conferir o caminhão, conferir o munck e guia do mês",
    QUALQUER,
  ],
  ["tiago", "Tiago Campos", "Técnico de segurança", TUDO, QUALQUER],
  ["sonia", "Sônia Prado", "Supervisora", TUDO, QUALQUER],
  ["helena", "Helena Dias", "Engenheira", TUDO, QUALQUER],
  ["almir", "Almir Costa", "Almoxarife", "Só as ferramentas do caminhão", QUALQUER],
];

// quem quis testar com o próprio nome: fica só na memória deste servidor
const novos = [];
const seguro = (texto) => texto.replace(/[&<>"]/g, (x) => `&#${x.charCodeAt(0)};`);

/** Cadastra a pessoa como supervisora e a põe em todos os caminhões: vê tudo. Devolve o que há de errado. */
async function cadastrar(nome, documento) {
  if (nome.length < 2) return "Escreva o nome.";
  const [{ cpf }] = await todos(db, "select public._cam_cpf($1) as cpf", [documento]);
  if (!cpf) return "Esse CPF está errado. Confira os números.";
  if (Object.values(c.cpf).includes(cpf)) return "Esse CPF já é de uma pessoa de mentira.";
  let pessoa = novos.find((p) => p.cpf === cpf);
  if (pessoa) pessoa.nome = nome;
  else novos.push((pessoa = { id: novoId(), nome, cpf }));
  await db.query(
    `insert into public.funcionario (id, empresa_id, nome_completo, cpf) values ($1, $2, $3, $4)
     on conflict (id) do update set nome_completo = excluded.nome_completo`,
    [pessoa.id, c.e1, nome, cpf]
  );
  const papeis = ["dirige", "opera", "eletricista", "turma"];
  await turmas(
    db,
    c,
    novos.map((p) => ({ funcionario_id: p.id, papeis }))
  );
  const { equipe } = await rpc(db, c.sst, "cam_cadastro", [c.e1]);
  const outros = equipe.filter((p) => p.id !== pessoa.id);
  await rpc(db, c.sst, "cam_equipe_salvar", [
    c.e1,
    [...outros, { id: pessoa.id, papel: "supervisor" }].map(({ id, papel }) => ({
      funcionario_id: id,
      papel,
    })),
  ]);
  return null;
}

const corpo = async (req) => {
  const partes = [];
  for await (const p of req) partes.push(p);
  return Buffer.concat(partes);
};

async function estado() {
  const conta = (sql) => naVez(() => todos(db, sql, [c.e1]));
  return {
    envios: await conta(
      `select tipo, separado, erro, dados from cam_envio where empresa_id = $1 order by ordem desc limit 30`
    ),
    checklists: await conta(
      `select parte, terminado, resposta, km, feito_por_nome, sem_internet from cam_checklist where empresa_id = $1 order by ordem`
    ),
    vistorias: await conta(
      `select public._cam_vistoria_json(v.id) as vistoria from cam_vistoria v where v.empresa_id = $1 order by v.inicio`
    ),
    problemas: await conta(
      `select id, origem, item_chave, texto, para, visto_por_nome from cam_problema where empresa_id = $1 order by ordem`
    ),
    guias: await conta(
      `select id, mes, terminado, feito_por_nome, tecnico_nome, segundos, sem_internet from cam_guia
        where empresa_id = $1 order by ordem`
    ),
    documentos: await conta(
      `select tipo, dia, validade, proximo_km, arquivo_ref from cam_documento where empresa_id = $1 order by ordem`
    ),
    fila: await naVez(() =>
      todos(db, "select texto from habilitacao_lembrete_fila order by criado_em")
    ),
    fotos: [...guardados.keys()].length,
    avisos,
  };
}

// O banco nasce de novo a cada vez que o servidor sobe: o que o navegador guardou da vez anterior já não serve.
const COMECAR_LIMPO = `<script type="module">
  const link = document.querySelector(".abrir").href;
  if (localStorage.teste_link !== link) {
    for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister();
    for (const nome of await caches.keys()) if (nome.startsWith("sigo-campo")) await caches.delete(nome);
    for (const nome of ["sigo-campo", "sigo-checklist"]) indexedDB.deleteDatabase(nome);
    localStorage.teste_link = link;
  }
</script>`;

/** O que o dono vê primeiro: o link da equipe e quem ele pode fingir que é. */
async function paginaDeTeste(erro) {
  const link = `/campo/?e=${await naVez(() => linkDe(db, c.e1))}`;
  const linhas = [
    ...novos.map((p) => [seguro(p.nome), "O que você digitou", "Faz tudo", "Tudo", QUALQUER]),
    ...PESSOAS.map(([quem, nome, ...resto]) => [nome, comPontos(c.cpf[quem]), ...resto]),
  ].map(
    ([nome, cpf, faz, ve, placa]) =>
      `<tr><td>${nome}<td class="cpf">${cpf}<td>${faz}<td>${ve}<td>${placa}`
  );
  const caminhoes = CAMINHOES.map(
    ([placa, nome, tem]) => `<tr><td class="cpf">${placa}<td class="cpf">${nome}<td>${tem}`
  );
  return `<!doctype html><html lang="pt-BR"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1"><title>Teste do checklist e dos guias</title>
    <style>
      body { font: 18px/1.5 system-ui, sans-serif; max-width: 1000px; margin: 0 auto; padding: 20px; color: #1e293b }
      .abrir { display: block; padding: 20px; border-radius: 12px; background: #0f766e; color: #fff;
        font-size: 24px; font-weight: 700; text-align: center; text-decoration: none }
      .rola { overflow-x: auto } table { border-collapse: collapse; width: 100% }
      th, td { padding: 10px; border-bottom: 1px solid #cbd5e1; text-align: left } .cpf { white-space: nowrap }
      form { display: grid; gap: 10px; max-width: 420px } .erro { color: #b91c1c; font-weight: 700 }
      input, button { font: inherit; padding: 12px; border: 2px solid #94a3b8; border-radius: 10px; width: 100%; box-sizing: border-box }
      button { background: #0f172a; border-color: #0f172a; color: #fff; font-weight: 700 }
    </style>
    <h1>Teste do checklist e dos guias do mês</h1>
    <p>Tudo aqui é de mentira e fica só neste computador. Pode errar à vontade.</p>
    <a class="abrir" href="${link}">Abrir a página da equipe</a>
    <p>É o mesmo link para todos. Cada um digita o nome, o CPF e a placa.</p>
    <h2>Os caminhões da ${EMPRESA}</h2>
    <div class="rola"><table><tr><th>Placa<th>Caminhão<th>Como está${caminhoes.join("")}</table></div>
    <h2 id="eu">Quer testar com o seu nome?</h2>
    ${erro ? `<p class="erro">${erro}</p>` : ""}
    <form method="post" action="/teste/pessoa">
      <label>Nome <input name="nome" maxlength="80" autocomplete="off" required></label>
      <label>CPF <input name="cpf" maxlength="14" inputmode="numeric" autocomplete="off" required></label>
      <button>Cadastrar neste teste</button>
    </form>
    <p>Fica só neste computador e some quando o teste é desligado.</p>
    <h2>Pessoas que já estão cadastradas</h2>
    <div class="rola"><table><tr><th>Nome<th>CPF<th>O que faz<th>O que vê no celular<th>Placa${linhas.join("")}</table></div>
    <h2>O escritório</h2>
    <p><a href="/escritorio/?ver=guias">Guias, laudos e datas</a>, como a Rita, que lança e imprime.</p>
    <p><a href="/escritorio/?ver=laudos">Laudos das ferramentas</a>, como a Rita, que lê as etiquetas.</p>
    <p><a href="/escritorio/?quem=gestor&ver=irregular">O que está irregular</a>, como o Gil, o gestor, que decide.</p>
    <p><small><a href="/teste/estado">O que chegou no banco</a> (para quem programa)</small></p>${COMECAR_LIMPO}</html>`;
}

async function responder(req, res) {
  const url = new URL(req.url, `http://localhost:${PORTA}`);
  if (url.pathname === "/teste/sinal") {
    semSinal = url.searchParams.get("fora") === "1";
    return res.writeHead(200, { "content-type": "text/plain" }).end(semSinal ? "fora" : "voltou");
  }
  if (semSinal) return req.socket.destroy();
  res.setHeader("access-control-allow-origin", "*");
  res.setHeader("access-control-allow-headers", "*");
  if (req.method === "OPTIONS") return res.writeHead(204).end();
  const mandar = (dado, status = 200) =>
    res
      .writeHead(status, { "content-type": "application/json; charset=utf-8" })
      .end(JSON.stringify(dado, null, 1));

  if (url.pathname === "/functions/v1/portal-campo") {
    const r = await portal(url.href, {
      method: req.method,
      headers: { "content-type": req.headers["content-type"] ?? "" },
      body: await corpo(req),
    });
    return mandar(await r.json(), r.status);
  }
  // o escritório: { quem: "sst" | "gestor" | "sara" (a substituta) | "ver" | "nada" | "admin", nome, args }
  if (url.pathname === "/rpc") {
    const { quem, nome, args } = JSON.parse(await corpo(req));
    const sessao = quem === "sara" ? c.substituto : c[quem];
    return mandar(await naVez(() => chamar(db, sessao, nome, args)));
  }
  // as tabelas do site que a aba lê direto: { nome: "Fornecedor" | "Ferramenta" }
  if (url.pathname === "/entidade") {
    const { nome } = JSON.parse(await corpo(req));
    const tabela = nome === "Ferramenta" ? "ferramenta" : "fornecedor";
    // em jsonb a data vem como no site, "2027-01-10"
    const sql = `select to_jsonb(t) as linha from public.${tabela} t where empresa_id = $1 and deleted_at is null`;
    return mandar((await naVez(() => todos(db, sql, [c.e1]))).map(({ linha }) => linha));
  }
  // no lugar do UploadFile do site: { nome, mime, base64, bucket }
  if (url.pathname === "/arquivo" && req.method === "POST") {
    const { nome, mime, base64, bucket = "inspecoes" } = JSON.parse(await corpo(req));
    if (!BALDES.includes(bucket)) return mandar({ erro: `não tem o balde ${bucket}` }, 400);
    const ref = `${bucket}/${c.e1}/${randomUUID()}-${nome}`;
    return mandar({ ref: guardar(ref, Buffer.from(base64, "base64"), mime) });
  }
  if (url.pathname === "/arquivo") {
    const a = guardados.get(url.searchParams.get("ref"));
    if (!a) return res.writeHead(404).end();
    return res.writeHead(200, { "content-type": a.mime }).end(a.bytes);
  }
  if (url.pathname === "/teste/estado") return mandar(await estado());
  if (url.pathname === "/teste/ids")
    return mandar({
      empresa: EMPRESA,
      e1: c.e1,
      c1: c.c1,
      c2: c.c2,
      c3: c.c3,
      ...Object.fromEntries(PESSOAS.map(([q]) => [q, c[q]])),
    });
  const pagina = async (erro) =>
    res.writeHead(200, { "content-type": TIPOS[".html"] }).end(await paginaDeTeste(erro));
  if (url.pathname === "/teste/pessoa" && req.method === "POST") {
    const campos = new URLSearchParams((await corpo(req)).toString());
    const [nome, documento] = ["nome", "cpf"].map((x) => (campos.get(x) ?? "").trim());
    const erro = await naVez(() => cadastrar(nome, documento));
    return erro ? pagina(erro) : res.writeHead(303, { location: "/teste#eu" }).end();
  }
  if (url.pathname === "/teste") return pagina();

  if (url.pathname === "/") return res.writeHead(302, { location: "/teste" }).end();
  const [comeco, daPagina] =
    Object.entries(PAGINAS).find(([p]) => url.pathname.startsWith(p)) ?? [];
  if (!comeco) return res.writeHead(404).end("não tem");
  const nome = url.pathname.slice(comeco.length) || "index.html";
  const arquivo = path.join(daPagina, nome);
  if (!arquivo.startsWith(daPagina) || !fs.existsSync(arquivo))
    return res.writeHead(404).end("não tem");
  let dado = fs.readFileSync(arquivo);
  if (nome.endsWith(".js")) dado = dado.toString().replaceAll(MONTADA, `http://localhost:${PORTA}`);
  if (nome === "index.html" && req.headers.host.startsWith("127."))
    dado = dado.toString().replace("<head>", `<head>${FINGE_IPHONE}`);
  return res
    .writeHead(200, {
      "content-type": TIPOS[path.extname(arquivo)] ?? "application/octet-stream",
      "cache-control": "no-cache",
    })
    .end(dado);
}

http
  .createServer((req, res) =>
    responder(req, res).catch((e) => {
      console.error(e);
      if (!res.headersSent) res.writeHead(500);
      res.end(String(e.message));
    })
  )
  .listen(PORTA, () => console.log(`http://localhost:${PORTA}/teste`));

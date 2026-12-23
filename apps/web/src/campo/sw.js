// Guarda a página inteira no celular e, onde o navegador deixa, envia com a tela fechada.
import { abrirBanco } from "./dados/banco.js";
import { comTrava, enviarTudo } from "./dados/envio.js";
import { criarServidor } from "./dados/servidor.js";

const PREFIXO = "sigo-campo-";
const GUARDA = PREFIXO + __VERSAO__;
const INDEX = "/campo/index.html";

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches
      .open(GUARDA)
      .then((c) => c.addAll(__ARQUIVOS__.map((a) => new Request(a, { cache: "reload" }))))
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    (async () => {
      for (const nome of await caches.keys())
        if (nome.startsWith(PREFIXO) && nome !== GUARDA) await caches.delete(nome);
      await self.clients.claim();
    })()
  );
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  const daqui = url.origin === self.location.origin && url.pathname.startsWith("/campo/");
  if (e.request.method !== "GET" || !daqui) return;
  const pedido = e.request.mode === "navigate" ? INDEX : e.request;
  e.respondWith(
    caches
      .open(GUARDA)
      .then((c) => c.match(pedido, { ignoreSearch: true }))
      .then((guardado) => guardado ?? fetch(e.request))
  );
});

self.addEventListener("message", (e) => {
  if (e.data === "trocar") self.skipWaiting();
});

self.addEventListener("sync", (e) => {
  if (e.tag !== "enviar") return;
  e.waitUntil(
    (async () => {
      const banco = await abrirBanco();
      const servidor = criarServidor({ url: __FUNCAO__, chave: __CHAVE__, versao: __VERSAO__ });
      const saida = await comTrava(() => enviarTudo({ banco, servidor }));
      for (const c of await self.clients.matchAll()) c.postMessage("mudou");
      if (saida?.ok === false) throw new Error("ainda sem sinal"); // o navegador tenta de novo
    })()
  );
});

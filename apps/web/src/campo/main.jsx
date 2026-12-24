// A porta da página do campo. Não usa nada do SIGO grande: tem de abrir num celular simples, sem internet.
import React, { Component } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import "./campo.css";
import { abrirBanco } from "./dados/banco.js";
import { criarLoja } from "./dados/loja.js";
import { reduzirArquivo } from "./dados/foto.js";
import { criarServidor } from "./dados/servidor.js";
import { cuidarDaVersao } from "./dados/versao.js";
import { descreverAparelho, ehIphone, lerEndereco } from "./nucleo/entrada.js";

const noIcone =
  window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const iphone = ehIphone(navigator);

// No iPhone, sem manifest, o ícone guarda o endereço com o link. No Android, o manifest é que faz o ícone.
if (!iphone) {
  const manifest = document.createElement("link");
  manifest.rel = "manifest";
  manifest.href = "/campo/manifest.webmanifest";
  document.head.append(manifest);
}

const instalador = {
  pedido: null,
  ouvintes: new Set(),
  ouvir(f) {
    this.ouvintes.add(f);
    return () => this.ouvintes.delete(f);
  },
};
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  instalador.pedido = e;
  instalador.ouvintes.forEach((f) => f(e));
});

const segredo = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
};

/** Tela de socorro: o que foi respondido está guardado no celular, então abrir de novo resolve. */
class Socorro extends Component {
  state = { erro: false };
  static getDerivedStateFromError() {
    return { erro: true };
  }
  componentDidCatch(erro) {
    console.error(erro);
  }
  render() {
    if (!this.state.erro) return this.props.children;
    return <Aviso titulo="Algo deu errado" texto="O que você respondeu está guardado." />;
  }
}

const Aviso = ({ titulo, texto }) => (
  <main className="h-tela flex flex-col items-center justify-center gap-4 px-6 text-center">
    <h1 className="text-[30px] font-extrabold">{titulo}</h1>
    <p className="text-[20px]">{texto}</p>
    <button
      type="button"
      onClick={() => window.location.reload()}
      className="min-h-[72px] rounded-2xl bg-tinta px-8 text-[22px] font-extrabold text-white"
    >
      ABRIR DE NOVO
    </button>
  </main>
);

const raiz = createRoot(document.getElementById("raiz"));

async function abrir() {
  const endereco = lerEndereco(window.location.href);
  // O código do caminhão vale uma vez: recarregar a página não escolhe de novo. O link fica, por causa do ícone do iPhone.
  const limpo = new URL(window.location.href);
  limpo.searchParams.delete("c");
  window.history.replaceState(window.history.state, "", limpo);
  const banco = await abrirBanco();
  const loja = criarLoja({
    banco,
    servidor: criarServidor({
      url: `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/portal-campo`,
      chave: import.meta.env.VITE_SUPABASE_ANON_KEY,
      versao: __VERSAO__,
    }),
    novoId: () => crypto.randomUUID(),
    novoSegredo: segredo,
    prepararFoto: async (foto) => (await reduzirArquivo(foto, 640)).bytes,
    descricao: descreverAparelho(navigator),
  });
  raiz.render(
    <Socorro>
      <App loja={loja} instalador={instalador} iphoneFora={iphone && !noIcone} />
    </Socorro>
  );
  cuidarDaVersao(loja);
  await loja.iniciar(endereco);
  navigator.storage?.persist?.();
}

abrir().catch((erro) => {
  console.error(erro);
  raiz.render(
    <Aviso
      titulo="Não deu para abrir"
      texto={
        iphone
          ? "Abra pelo Safari, fora da navegação privada."
          : "Abra pelo Chrome, fora da janela anônima."
      }
    />
  );
});

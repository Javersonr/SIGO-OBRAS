import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import App from "./App.jsx";
import { Pagina } from "./pecas/base.jsx";
import { EnsinarIphone } from "./telas/Entrada.jsx";

const LINK = "0123456789abcdef0123456789abcdef";
const PRIMEIRA_VEZ = {
  pronto: true,
  rota: { nome: "inicio" },
  link: LINK,
  links_velhos: [],
  celular: null,
  base: null,
  quem: null,
  escolha: null,
  rascunhos: [],
  fila: [],
  arquivos: [],
};
const abrir = (estado, props) => {
  const loja = { ouvir: () => () => {}, estado: () => estado, irPara: () => {}, digitar: () => {} };
  return renderToStaticMarkup(<App loja={loja} {...props} />);
};

describe("abrir a página pelo link da equipe", () => {
  it("no iPhone, pelo link, já pergunta o nome, igual ao Android", () => {
    const iphone = abrir(PRIMEIRA_VEZ, { iphoneFora: true });
    expect(iphone).toContain("Qual é o seu nome?");
    expect(iphone).not.toContain("Adicionar à Tela de Início");
    expect(iphone).toBe(abrir(PRIMEIRA_VEZ, { iphoneFora: false }));
  });

  it("no iPhone, sem link, deixa ler o código com a câmera", () => {
    const tela = abrir({ ...PRIMEIRA_VEZ, link: null }, { iphoneFora: true });
    expect(tela).toContain("Toque no link que a empresa mandou");
    expect(tela).toContain("LER O CÓDIGO");
  });

  it("os três passos do ícone têm como voltar", () => {
    const tela = renderToStaticMarkup(
      <Pagina.Provider value={{ porVoltar: () => {} }}>
        <EnsinarIphone aoVoltar={() => {}} />
      </Pagina.Provider>
    );
    expect(tela).toContain("Adicionar à Tela de Início");
    expect(tela).toContain("VOLTAR");
  });
});

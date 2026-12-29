import { describe, expect, it } from "vitest";
import { escreverMencao, quemFoiMencionado, separarMencoes } from "./chat-mencoes";

const SILVA = { id: "1", usuario_email: "maria.silva@exemplo.com" };
const SOUZA = { id: "2", usuario_email: "maria.souza@exemplo.com" };
const CAIO = { id: "3", usuario_email: "Caio@exemplo.com" };
const PESSOAS = [SILVA, SOUZA, CAIO];

describe("quemFoiMencionado", () => {
  it("dois e-mails com o mesmo começo: avisa só quem foi escrito", () => {
    expect(quemFoiMencionado("@maria.souza o adiantamento saiu", PESSOAS)).toEqual([SOUZA]);
  });

  it("nome que serve a duas pessoas não avisa ninguém", () => {
    expect(quemFoiMencionado("@maria veja isto", PESSOAS)).toEqual([]);
  });

  it("só o começo vale quando é de uma pessoa só; maiúscula e pontuação do fim não atrapalham", () => {
    expect(quemFoiMencionado("Oi @maria.so, e você (@CAIO).", PESSOAS)).toEqual([SOUZA, CAIO]);
    expect(quemFoiMencionado("fale com @maria.silva.", PESSOAS)).toEqual([SILVA]);
  });

  it("o nome exato ganha de quem só começa igual", () => {
    const maria = { id: "4", usuario_email: "maria@exemplo.com" };
    expect(quemFoiMencionado("@maria veja", [SILVA, maria])).toEqual([maria]);
  });

  it("a mesma pessoa duas vezes recebe um aviso só", () => {
    expect(quemFoiMencionado("@caio @caio", PESSOAS)).toEqual([CAIO]);
  });

  it("endereço de e-mail no meio do texto não é menção", () => {
    expect(quemFoiMencionado("mande para compras@caio.com.br", PESSOAS)).toEqual([]);
    expect(quemFoiMencionado("@ caio", PESSOAS)).toEqual([]);
  });
});

describe("escreverMencao", () => {
  it("o que a sugestão escreve aponta sempre para a pessoa escolhida", () => {
    const a = { id: "5", usuario_email: "joao@obra.com" };
    const b = { id: "6", usuario_email: "joao@loja.com" };
    expect(escreverMencao(SOUZA, PESSOAS)).toBe("@maria.souza");
    expect(escreverMencao(b, [a, b])).toBe("@joao@loja.com");
    expect(quemFoiMencionado(`${escreverMencao(b, [a, b])} oi`, [a, b])).toEqual([b]);
  });
});

describe("separarMencoes", () => {
  it("destaca o nome inteiro e devolve o resto do texto como estava", () => {
    const texto = "Oi @maria.souza, veja com compras@loja.com.";
    const pedacos = separarMencoes(texto);
    expect(pedacos.filter((p) => p.mencao).map((p) => p.texto)).toEqual(["@maria.souza"]);
    expect(pedacos.map((p) => p.texto).join("")).toBe(texto);
  });

  it("sem menção, o texto vem inteiro", () => {
    expect(separarMencoes("bom dia")).toEqual([{ texto: "bom dia", mencao: false }]);
    expect(separarMencoes("")).toEqual([]);
  });
});

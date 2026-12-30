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

  it("sinal, emoji ou item de lista colado no nome não atrapalha", () => {
    for (const texto of ["@caio👍", "@caio…", "“@caio”", "[@caio]", "*@caio*", "-@caio", "1.@caio"])
      expect(quemFoiMencionado(texto, PESSOAS), texto).toEqual([CAIO]);
    expect(quemFoiMencionado("@caio/@maria.souza", PESSOAS)).toEqual([CAIO, SOUZA]);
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
  /** Escolhe a pessoa com o cursor onde está a barra. */
  const escolher = (comCursor, pessoa, pessoas = PESSOAS) => {
    const cursor = comCursor.indexOf("|");
    const texto = comCursor.replace("|", "");
    const inicio = texto.lastIndexOf("@", cursor - 1) + 1;
    return escreverMencao({ texto, inicio, cursor, pessoa, pessoas });
  };

  it("troca o que foi digitado pelo começo do e-mail", () => {
    expect(escolher("Oi @maria.so|", SOUZA)).toBe("Oi @maria.souza ");
    expect(escolher("@cai veja isso|", CAIO)).toBe("@Caio veja isso");
  });

  it("dois com o mesmo começo: escreve o e-mail inteiro, que aponta só para quem foi escolhido", () => {
    const a = { id: "5", usuario_email: "joao@obra.com" };
    const b = { id: "6", usuario_email: "joao@loja.com" };
    const texto = escolher("@jo|", b, [a, b]);
    expect(texto).toBe("@joao@loja.com ");
    expect(quemFoiMencionado(texto, [a, b])).toEqual([b]);
  });

  it("não engole o texto que já estava depois do @, nem a quebra de linha", () => {
    expect(escolher("@|O material chegou", CAIO)).toBe("@Caio O material chegou");
    expect(escolher("Oi @cai|\nO material chegou", CAIO)).toBe("Oi @Caio \nO material chegou");
  });

  it("separa do texto colado antes do @, senão não valeria como menção", () => {
    const texto = escolher("Bom dia@cai|", CAIO);
    expect(texto).toBe("Bom dia @Caio ");
    expect(quemFoiMencionado(texto, PESSOAS)).toEqual([CAIO]);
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

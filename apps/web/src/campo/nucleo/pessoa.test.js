import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import {
  caminhoesDaPlaca,
  cpfCerto,
  cpfTexto,
  equipeInteira,
  mesmoNome,
  reconhecer,
  sugestoes,
  teclasDaPlaca,
} from "./pessoa.js";
import { cpfDe, naEquipe } from "./testes/passeio.js";

const pessoa = (n, nome) => ({ id: `p${n}`, nome, cpf: cpfDe(n) });
const JOAO = pessoa(1, "João da Silva Souza");
const JOSE = pessoa(2, "José Souza");
const JOANA = pessoa(3, "Joana Lima");
const equipe = [JOAO, JOSE, JOANA].map((p) => naEquipe(p, "dirige"));
const semCpf = { ...naEquipe(pessoa(4, "Davi Reis"), "opera"), confere: null };
const codigoDe = async (id, cpf) =>
  createHash("sha256").update(`${id}:${cpf}`).digest("hex").slice(0, 4);
const quem = async (nome, cpf, lista = equipe) => {
  const { pessoa: ela, talvez } = await reconhecer({ nome, cpf }, lista, codigoDe);
  return [ela?.nome ?? null, talvez.map((p) => p.nome)];
};

describe("CPF", () => {
  it("aceita o que fecha a conta, com ou sem os pontos, e o que perdeu os zeros da frente", () => {
    expect(cpfCerto(JOAO.cpf)).toBe(JOAO.cpf);
    expect(cpfCerto(cpfTexto(JOAO.cpf))).toBe(JOAO.cpf);
    expect(cpfCerto(String(Number(cpfDe(12345678))))).toBe(cpfDe(12345678));
  });
  it.each([
    ["", null],
    [null, null],
    ["123", null],
    ["111.111.111-11", null],
    ["12345678900", null],
  ])("%s não vale", (texto) => {
    expect(cpfCerto(texto)).toBeNull();
  });
  it("escreve os pontos enquanto a pessoa digita", () => {
    expect(["1", "123", "1234", "1234567", "12345678901"].map(cpfTexto)).toEqual([
      "1",
      "123",
      "123.4",
      "123.456.7",
      "123.456.789-01",
    ]);
  });
});

describe("nome", () => {
  it.each([
    ["joao", true],
    ["JOÃO SOUZA", true],
    ["silva", true],
    ["Jo", false],
    ["da", false],
    ["Pedro", false],
    ["", false],
  ])("%s é o João da Silva Souza? %s", (digitado, esperado) => {
    expect(mesmoNome(digitado, JOAO.nome)).toBe(esperado);
  });
  it("mostra para tocar só quem combina com tudo o que foi escrito", () => {
    const nomes = (texto) => sugestoes(texto, equipe).map((p) => p.nome);
    expect(nomes("j")).toEqual([]);
    expect(nomes("jo")).toEqual([JOAO.nome, JOSE.nome, JOANA.nome]);
    expect(nomes("jo souza")).toEqual([JOAO.nome, JOSE.nome]);
    expect(nomes("joao lima")).toEqual([]);
  });
  it("quem está em dois caminhões aparece uma vez", () => {
    const caminhoes = [{ equipe }, { equipe: equipe.slice(1) }, {}];
    expect(equipeInteira(caminhoes).map((p) => p.nome)).toEqual(
      [JOANA, JOAO, JOSE].map((p) => p.nome)
    );
  });
});

describe("quem é", () => {
  it("o CPF e o nome batem: é ela", async () => {
    expect(await quem("joao", JOAO.cpf)).toEqual([JOAO.nome, []]);
  });
  it("o CPF é de um e o nome de outro: pergunta pelo dono do CPF", async () => {
    expect(await quem("maria", JOAO.cpf)).toEqual([null, [JOAO.nome]]);
  });
  it("o CPF não está na lista e o nome parece com o de alguém: pergunta", async () => {
    expect(await quem("souza", cpfDe(99))).toEqual([null, [JOAO.nome, JOSE.nome]]);
    expect(await quem("davi", cpfDe(4), [...equipe, semCpf])).toEqual([null, ["Davi Reis"]]);
  });
  it("ninguém parecido: segue como quem não está na lista", async () => {
    expect(await quem("Pedro", cpfDe(99))).toEqual([null, []]);
  });
});

describe("placa", () => {
  const antiga = { apelido: "Antigo", placa: "ABC-1234" };
  const nova = { apelido: "Novo", placa: "ABD1C34" };
  const semPlaca = { apelido: "Sem placa", placa: null };
  const achados = (texto) =>
    caminhoesDaPlaca(texto, [antiga, nova, semPlaca]).map((c) => c.apelido);
  it("acha a partir da terceira letra, e a placa antiga vale como a nova", () => {
    expect(achados("AB")).toEqual([]);
    expect(achados("ABC")).toEqual(["Antigo"]);
    expect(achados("ABC1C34")).toEqual(["Antigo"]);
    expect(achados("ABD1234")).toEqual(["Novo"]);
    expect(achados("ABC9")).toEqual([]);
  });
  it("só mostra as teclas que servem para a próxima letra ou número", () => {
    expect(teclasDaPlaca("AB")).toHaveLength(26);
    expect(teclasDaPlaca("ABC")).toHaveLength(10);
    expect(teclasDaPlaca("ABC1")).toHaveLength(20);
    expect(teclasDaPlaca("ABC1C")).toHaveLength(10);
  });
});

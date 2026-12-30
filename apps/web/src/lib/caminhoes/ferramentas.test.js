import { describe, expect, it, vi } from "vitest";
import {
  contadas,
  deQuem,
  emBlocos,
  excecoes,
  faltaNaFerramenta,
  gravarNaHora,
  guardaLaudo,
  nomeCurto,
  paraGravar,
  paraGravarPorEquipe,
  quaisAparecem,
  quantas,
  quantasDeCada,
  quantasNo,
  soOQueMudou,
  trazerDoSigo,
} from "./ferramentas";
import { FORA, NOMES } from "./ferramentas-nomes";

const ferramenta = (id, nome, resto) => ({
  id,
  nome,
  nome_lista: null,
  caminhao: false,
  eletricista: false,
  quantidade: 1,
  quantidade_eletricista: 1,
  foto_ref: null,
  ordem: 0,
  ativo: true,
  por_caminhao: {},
  ...resto,
});

describe("trazer do SIGO", () => {
  it("troca o texto da norma pelo nome curto, com ou sem acento", () => {
    expect(nomeCurto("DISPOSITIVO PARA IÇAMENTO DE POSTE DT e CC, com laudo")).toEqual({
      nome: "Içador de poste",
      n: null,
    });
    expect(nomeCurto("Cachimbo 13 mm")).toEqual({ nome: "Cachimbos 13, 17 e 19", n: 3 });
  });

  it("a que não está na tabela fica com o próprio nome, limpo e em 60 letras", () => {
    expect(nomeCurto("  furadeira  de impacto (OPCIONAL)").nome).toBe("Furadeira de impacto");
    expect(nomeCurto("x".repeat(90)).nome).toHaveLength(60);
  });

  it("roupa, capacete e linha vazia não entram", () => {
    for (const nome of ["Capacete classe B", "CALÇA antichama", "Botina de segurança", " ", null])
      expect(nomeCurto(nome)).toBeNull();
  });

  it("a tabela não tem chave que nunca é alcançada, nem nome que o banco recusa", () => {
    const chaves = NOMES.map(([chave]) => chave);
    const antes = (chave, i) => [...FORA, ...chaves.slice(0, i)].find((x) => chave.startsWith(x));
    expect(chaves.filter(antes)).toEqual([]);
    expect(NOMES.filter(([, nome]) => nome.length > 60)).toEqual([]);
  });

  it("junta a mesma ferramenta das duas listas, com a maior quantidade de cada uma", () => {
    const dados = {
      caminhoes: [
        { nome: "Cone de sinalização 75 cm", quantidade: 18 },
        { nome: "CONE DE SINALIZACAO", quantidade: 20 },
        { nome: "Talabarte duplo", quantidade: 1 },
      ],
      kits: [{ nome: "TALABARTE com absorvedor", quantidade: "2" }],
    };
    expect(trazerDoSigo(dados)).toEqual([
      {
        nome: "Cones",
        nome_lista: "Cone de sinalização 75 cm",
        caminhao: true,
        eletricista: false,
        quantidade: 20,
        quantidade_eletricista: 1,
      },
      {
        nome: "Talabarte",
        nome_lista: "Talabarte duplo",
        caminhao: true,
        eletricista: true,
        quantidade: 1,
        quantidade_eletricista: 2,
      },
    ]);
  });

  it("quantidade acima do limite do banco entra no limite, para não recusar a lista inteira", () => {
    const linha = { nome: "Luva de raspa", quantidade: 5000 };
    expect(trazerDoSigo({ caminhoes: [linha], kits: [linha] })).toMatchObject([
      { quantidade: 999, quantidade_eletricista: 99 },
    ]);
  });

  it("não traz de novo a que já está no cadastro, nem a que alguém tirou da lista", () => {
    const dados = { caminhoes: [{ nome: "Enxada" }, { nome: "Foice" }], kits: [] };
    const atuais = [ferramenta("1", "ENXADA"), ferramenta("2", "Foice", { ativo: false })];
    expect(trazerDoSigo(dados, atuais)).toEqual([]);
  });
});

describe("a lista", () => {
  const itens = [
    ferramenta("1", "Alicate universal", { eletricista: true, foto_ref: "inspecoes/e1/a.jpg" }),
    ferramenta("2", "Cones", { caminhao: true, quantidade: 20 }),
    ferramenta("3", "Cinto paraquedista", { caminhao: true, eletricista: true, quantidade: 2 }),
    ferramenta("4", "Lençol isolante"),
    ferramenta("5", "Foice", { ativo: false, caminhao: true }),
  ];

  it("cada filtro, e quantas são: a que saiu da lista só conta em Fora da lista", () => {
    const contagens = ["todas", "caminhao", "eletricista", "sem_foto", "sem_dono", "fora"];
    // sem foto não conta a sem dono: a falta do Cadastro diz o mesmo número (_cam_faltas, 0196)
    expect(contagens.map((filtro) => quantas(itens, filtro))).toEqual([4, 2, 2, 2, 1, 1]);
  });

  it("tem laudo é uma marca à parte: não diz de quem é, e vale sozinha ou com as outras", () => {
    const comLaudo = itens.map((f) => ({ ...f, laudo: f.id !== "2" }));
    expect(quantas(comLaudo, "laudo")).toBe(3);
    expect(quantas(itens, "laudo")).toBe(0); // banco sem a 0207
    expect(deQuem(comLaudo[0])).toBe("Do eletricista: 1 por pessoa. Tem laudo.");
    expect(deQuem(comLaudo[3])).toBe("Tem laudo.");
    expect(faltaNaFerramenta(comLaudo[3])).toBeNull();
  });

  it("a que só tem laudo não está sem dono: é a que só entra na vistoria dos laudos", () => {
    const lencol = (laudo) => itens.map((f) => (f.id === "4" ? { ...f, laudo } : f));
    expect(quantas(lencol(true), "sem_dono")).toBe(0);
    expect([...quaisAparecem(lencol(true), "sem_dono", "")]).toEqual([]);
    // sem nenhuma das três marcas, continua sem dono; e também no banco sem a 0207, que não traz a marca
    expect(quantas(lencol(false), "sem_dono")).toBe(1);
    expect([...quaisAparecem(itens, "sem_dono", "")]).toEqual(["4"]);
  });

  it("a lista diz se o banco guarda a marca de laudo: sem a 0207, a ferramenta nova não a oferece", () => {
    expect(guardaLaudo(itens)).toBe(false);
    expect(guardaLaudo(itens.map((f) => ({ ...f, laudo: false })))).toBe(true);
    expect(guardaLaudo([])).toBe(true); // a lista vazia não diz nada: vale o banco de agora
  });

  it("a busca não liga para acento e vale dentro do filtro", () => {
    expect([...quaisAparecem(itens, "todas", "LENCOL iso")]).toEqual(["4"]);
    expect([...quaisAparecem(itens, "caminhao", "ci")]).toEqual(["3"]);
    expect([...quaisAparecem(itens, "todas", "foice")]).toEqual([]);
    expect([...quaisAparecem(itens, "fora", "")]).toEqual(["5"]);
  });

  it("diz de quem é, com a quantidade de cada marca", () => {
    expect(deQuem(itens[2])).toBe("Do caminhão: 2 por caminhão. Do eletricista: 1 por pessoa.");
    expect(deQuem(itens[3])).toBe("Sem dono.");
    expect(quantasDeCada(itens[2])).toBe("2 por caminhão e 1 por pessoa");
    expect(quantasDeCada(itens[3])).toBe("");
    expect([contadas(1), contadas(12)]).toEqual(["1 ferramenta", "12 ferramentas"]);
  });

  it("zero na exceção é não tem; a igual aos outros e a de caminhão fora do checklist não aparecem", () => {
    const caminhoes = ["1", "2", "3", "4"].map((n) => ({ id: `c${n}`, apelido: `Caminhão ${n}` }));
    const f = { ...itens[1], por_caminhao: { c2: 0, c3: 12, c4: 20, c9: 5 } };
    expect(excecoes(f, caminhoes)).toBe("Caminhão 2: não tem. Caminhão 3: 12.");
    expect(excecoes(itens[1], caminhoes)).toBe("");
  });
});

describe("a quantidade de cada equipe", () => {
  const cones = ferramenta("1", "Cones", {
    quantidade: 20,
    por_caminhao: { c1: 12, c2: 0, c9: 5 },
  });
  const escada = ferramenta("2", "Escada");

  it("o caminhão tem a quantidade dele, ou a mesma dos outros", () => {
    expect(["c1", "c2", "c3"].map((id) => quantasNo(cones, id))).toEqual([12, 0, 20]);
  });

  it("vai só a ferramenta que mudou, com as exceções dos outros caminhões junto", () => {
    const mudadas = { 1: { c1: "15", c3: "0" } };
    expect(paraGravarPorEquipe([cones, escada], mudadas)).toEqual([
      { id: "1", por_caminhao: { c1: 15, c2: 0, c3: 0, c9: 5 } },
    ]);
  });

  it("igual aos outros, ou em branco, deixa de ser exceção", () => {
    expect(paraGravarPorEquipe([cones], { 1: { c1: "20", c2: "" } })).toEqual([
      { id: "1", por_caminhao: { c9: 5 } },
    ]);
  });

  it("o que voltou ao que era não é mudança", () => {
    const mudadas = { 1: { c1: "12", c2: "0", c3: "20" }, 2: { c1: "1" } };
    expect(paraGravarPorEquipe([cones, escada], mudadas)).toEqual([]);
    expect(paraGravarPorEquipe([cones, escada], {})).toEqual([]);
  });
});

describe("a folha de edição", () => {
  const form = ferramenta("1", " Cones ", { caminhao: true, quantidade: "20" });

  it("só grava com nome e com a quantidade do que está marcado", () => {
    expect(faltaNaFerramenta(form)).toBeNull();
    expect(faltaNaFerramenta({ ...form, nome: "  " })).toBe("Escreva o nome da ferramenta.");
    for (const quantidade of ["", "0"])
      expect(faltaNaFerramenta({ ...form, quantidade })).toBe(
        "Escreva a quantidade, de 1 para cima."
      );
    // a marca desligada esconde o campo: o que ficou nele não prende a pessoa
    expect(faltaNaFerramenta({ ...form, quantidade_eletricista: "" })).toBeNull();
  });

  it("manda números, e a exceção em branco sai sem levar as outras", () => {
    const editada = {
      ...form,
      quantidade_eletricista: "",
      por_caminhao: { c1: "", c2: "0", c9: 5 },
    };
    expect(paraGravar(editada)).toEqual({
      id: "1",
      nome: "Cones",
      caminhao: true,
      eletricista: false,
      quantidade: 20,
      quantidade_eletricista: 1,
      foto_ref: null,
      por_caminhao: { c2: 0, c9: 5 },
    });
  });

  it("ferramenta nova vai sem id", () => {
    expect("id" in paraGravar({ ...form, id: undefined })).toBe(false);
  });

  it("da que já existe vai só o que mudou: a foto que outra pessoa pôs não é apagada", () => {
    const f = ferramenta("1", "Cones", { quantidade: 20, por_caminhao: { c1: 3, c2: 0 } });
    expect(soOQueMudou({ ...f, nome: "Cones grandes" }, f)).toEqual({
      id: "1",
      nome: "Cones grandes",
    });
    expect(soOQueMudou({ ...f, quantidade: "20", por_caminhao: { c2: "0", c1: "3" } }, f)).toEqual({
      id: "1",
    });
    expect(soOQueMudou({ ...f, por_caminhao: { c1: "", c2: 0 } }, f)).toEqual({
      id: "1",
      por_caminhao: { c2: 0 },
    });
    expect(soOQueMudou({ ...f, laudo: true }, { ...f, laudo: false })).toEqual({
      id: "1",
      laudo: true,
    });
    const comFoto = { ...f, foto_ref: "inspecoes/e1/cones.jpg" };
    expect(soOQueMudou({ ...comFoto, foto_ref: null }, comFoto)).toEqual({
      id: "1",
      foto_ref: null,
    });
  });

  it("quantidade nova leva as exceções junto, para o banco tirar a que ficou igual", () => {
    const f = ferramenta("1", "Cones", { quantidade: 20, por_caminhao: { c1: 3 } });
    expect(soOQueMudou({ ...f, quantidade: "3" }, f)).toEqual({
      id: "1",
      quantidade: 3,
      por_caminhao: { c1: 3 },
    });
  });

  it("a nova vai inteira", () => {
    const nova = { ...form, id: undefined };
    expect(soOQueMudou(nova, nova)).toEqual(paraGravar(nova));
  });
});

describe("gravar", () => {
  it("em blocos do tamanho que o banco aceita", () => {
    const lista = Array.from({ length: 801 }, (_, i) => i);
    expect(emBlocos(lista).map((b) => b.length)).toEqual([400, 400, 1]);
    expect(emBlocos(lista).flat()).toEqual(lista);
    expect(emBlocos([])).toEqual([]);
  });

  const tela = () => {
    const t = { itens: [ferramenta("1", "Cones"), ferramenta("2", "Foice")] };
    t.trocar = (muda) => (t.itens = muda(t.itens));
    return t;
  };

  it("a marca muda na tela antes da resposta, e só o que mudou vai para o banco", async () => {
    const t = tela();
    const [cones, foice] = t.itens;
    const salvar = vi.fn(() => {
      expect(t.itens[0].caminhao).toBe(true);
      return Promise.resolve();
    });
    await gravarNaHora(cones, { caminhao: true }, t.trocar, salvar);
    expect(salvar.mock.calls).toEqual([[[{ id: "1", caminhao: true }]]]);
    expect(t.itens[0]).toEqual({ ...cones, caminhao: true });
    expect(t.itens[1]).toBe(foice); // a linha que não mudou não é redesenhada
  });

  it("se o banco recusar, volta só essa marca, e o erro segue para quem mostra", async () => {
    const t = tela();
    const [cones] = t.itens;
    const salvar = () => {
      t.trocar((itens) => itens.map((f) => ({ ...f, eletricista: true })));
      return Promise.reject(new Error("Você não tem permissão."));
    };
    await expect(gravarNaHora(cones, { caminhao: true }, t.trocar, salvar)).rejects.toThrow(
      "Você não tem permissão."
    );
    expect(t.itens[0]).toEqual({ ...cones, eletricista: true });
  });

  it("a lista que chegou de outra gravação no meio do caminho não apaga a marca", async () => {
    const t = tela();
    const antiga = t.itens;
    const salvar = async () => t.trocar(() => antiga);
    await gravarNaHora(antiga[0], { eletricista: true }, t.trocar, salvar);
    expect(t.itens[0].eletricista).toBe(true);
  });
});

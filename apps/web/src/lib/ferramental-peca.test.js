import { describe, expect, it } from "vitest";
import {
  codigoRepetido,
  daParaUsar,
  efeitoNaPeca,
  estaLivre,
  estaNoCaminhao,
  semPeca,
  somarUnidades,
  somarValor,
} from "./ferramental-peca";

describe("estaNoCaminhao", () => {
  const caminhao = { id: "c1", placa: "ABC1D23" };

  it("acha pela placa, do jeito que cada tela antiga escreveu", () => {
    expect(estaNoCaminhao({ localizacao: "ABC1D23" }, caminhao)).toBe(true);
    expect(estaNoCaminhao({ localizacao: "Caminhão - abc1d23" }, caminhao)).toBe(true);
  });

  it("não confunde com outro caminhão, almoxarifado ou peça sem local", () => {
    expect(estaNoCaminhao({ localizacao: "XYZ9K88" }, caminhao)).toBe(false);
    expect(estaNoCaminhao({ localizacao: "Almoxarifado" }, caminhao)).toBe(false);
    expect(estaNoCaminhao({ localizacao: null }, caminhao)).toBe(false);
  });

  it("caminhão sem placa não fica com o estoque inteiro", () => {
    expect(estaNoCaminhao({ localizacao: "Almoxarifado" }, { id: "c2", placa: "" })).toBe(false);
  });
});

describe("estaLivre", () => {
  const caminhoes = [{ id: "c1", placa: "ABC1D23" }];
  const peca = { status: "Disponível", funcionario_id: null, localizacao: "Almoxarifado" };

  it("só a que está disponível, sem dono e fora de caminhão", () => {
    expect(estaLivre(peca, caminhoes)).toBe(true);
    expect(estaLivre({ ...peca, status: "Em Manutenção" }, caminhoes)).toBe(false);
    expect(estaLivre({ ...peca, funcionario_id: "f1" }, caminhoes)).toBe(false);
    expect(estaLivre({ ...peca, localizacao: "ABC1D23" }, caminhoes)).toBe(false);
  });

  it("placa de caminhão que saiu do cadastro também prende a peça; nome de lugar, não", () => {
    for (const placa of ["XYZ9K88", "Caminhão - XYZ-9988", "xyz 9988"])
      expect(estaLivre({ ...peca, localizacao: placa }, [])).toBe(false);
    for (const lugar of ["Almoxarifado - 01 (JP)", "Sala 1023", "Prateleira A1", null])
      expect(estaLivre({ ...peca, localizacao: lugar }, [])).toBe(true);
  });
});

describe("daParaUsar", () => {
  it("só a disponível e a que está em uso", () => {
    const situacoes = ["Disponível", "Em Uso", "Em Manutenção", "Danificado", "Sucata", "Inativo"];
    expect(situacoes.filter((status) => daParaUsar({ status }))).toEqual(["Disponível", "Em Uso"]);
  });
});

describe("semPeca", () => {
  const pede = (descricao, ferramenta_id, quantidade = 1) => ({
    descricao,
    ferramenta_id,
    quantidade,
  });
  const nomes = (itens) => itens.map((item) => item.descricao);

  it("a peça que já saiu, ou que dois itens marcaram, só serve para um", () => {
    const livres = [{ id: "p1", quantidade_estoque: 1 }];
    const itens = [pede("Alicate", "p1"), pede("Alicate reserva", "p1"), pede("Talha", "p9")];
    expect(nomes(semPeca(itens, livres))).toEqual(["Alicate reserva", "Talha"]);
  });

  it("o lote serve a vários itens enquanto tiver saldo", () => {
    const livres = [{ id: "p7", quantidade_estoque: 3 }];
    const itens = [pede("Luva", "p7", 2), pede("Luva 2", "p7"), pede("Luva 3", "p7")];
    expect(nomes(semPeca(itens, livres))).toEqual(["Luva 3"]);
  });

  it("o que tem não dá para a quantidade pedida", () => {
    const livres = [{ id: "p1", quantidade_estoque: 1 }];
    expect(nomes(semPeca([pede("Alicate", "p1", 2), pede("Outro", "p1")], livres))).toEqual([
      "Alicate",
    ]);
  });

  it("peça com estoque zero no cadastro, mas que está ali, pode sair", () => {
    expect(semPeca([pede("Trena", "p5")], [{ id: "p5", quantidade_estoque: 0 }])).toEqual([]);
  });
});

describe("efeitoNaPeca", () => {
  const pessoa = { funcionario_id: "f1", funcionario_nome: "Maria" };

  it("entrega e empréstimo põem no nome da pessoa", () => {
    const naPessoa = { status: "Em Uso", ...pessoa, localizacao: "Maria" };
    expect(efeitoNaPeca("Entrega para Funcionário", pessoa)).toEqual(naPessoa);
    expect(efeitoNaPeca("Empréstimo", pessoa)).toEqual(naPessoa);
  });

  it("devolução tira do nome e volta para o estoque", () => {
    expect(efeitoNaPeca("Devolução", { ...pessoa, destino: "Almoxarifado 2" })).toEqual({
      status: "Disponível",
      funcionario_id: null,
      funcionario_nome: null,
      localizacao: "Almoxarifado 2",
    });
    expect(efeitoNaPeca("Devolução", {}).localizacao).toBe("Almoxarifado");
  });

  it("para o caminhão, o local é a placa e a peça sai do nome da pessoa", () => {
    expect(efeitoNaPeca("Movimentação para Caminhão", { destino: "ABC1D23" })).toEqual({
      status: "Em Uso",
      funcionario_id: null,
      funcionario_nome: null,
      localizacao: "ABC1D23",
    });
  });

  it("conserto não apaga onde a peça estava; sucata sai do nome e do caminhão", () => {
    expect(efeitoNaPeca("Manutenção", pessoa)).toEqual({ status: "Em Manutenção" });
    expect(efeitoNaPeca("Baixa para Sucata", { ...pessoa, destino: "Baixado" })).toEqual({
      status: "Sucata",
      funcionario_id: null,
      funcionario_nome: null,
      localizacao: "Baixado",
    });
  });

  it("entrada no estoque e tipo desconhecido não mudam a peça", () => {
    expect(efeitoNaPeca("Entrada Estoque", pessoa)).toBeNull();
    expect(efeitoNaPeca("", pessoa)).toBeNull();
  });
});

describe("somas", () => {
  it("contam as unidades do lote; peça sem quantidade ou sem valor não quebra a conta", () => {
    const pecas = [
      { quantidade_estoque: 25, valor_unitario: 10 },
      { quantidade_estoque: null, valor_unitario: null },
      { quantidade_estoque: 0, valor_unitario: 7 },
    ];
    expect(somarUnidades(pecas)).toBe(27);
    expect(somarValor(pecas)).toBe(257);
  });
});

describe("codigoRepetido", () => {
  const cadastro = [{ codigo: null }, { codigo: "EPI-001-1", descricao: "Luva" }];

  it("diz de quem é o código, com maiúscula ou minúscula", () => {
    expect(codigoRepetido(cadastro, "epi-001-1")).toBe(
      'O código EPI-001-1 já é de "Luva". Escolha outro.'
    );
  });

  it("código livre passa, e _ ou % valem só como eles mesmos", () => {
    expect(codigoRepetido(cadastro, "EPI-001-2")).toBeUndefined();
    expect(codigoRepetido(cadastro, "EPI_001%")).toBeUndefined();
  });
});

import { describe, expect, it } from "vitest";
import { bancoDeTeste } from "./banco-de-teste";
import {
  assinaturaDaEmpresa,
  camposDaEmpresa,
  registroDaAssinatura,
  registroDoBoleto,
  registroDoPagamento,
} from "./saas-registros";

const empresa = { id: "e1", nome: "Empresa Teste" };
const plano = { id: "pl1", nome: "Básico", valor_mensal: 150 };

describe("empresa", () => {
  it("cria e edita só com as colunas que a tabela tem", async () => {
    const { sigo, linhas } = bancoDeTeste({});
    const { id } = await sigo.entities.Empresa.create({
      ...camposDaEmpresa(),
      nome: "Empresa Teste",
      email: "contato@exemplo.com",
    });
    const [gravada] = await sigo.entities.Empresa.filter({ id });
    await sigo.entities.Empresa.update(id, {
      ...camposDaEmpresa(gravada),
      cnpj: "11.222.333/0001-81",
    });
    expect(linhas("empresa")).toMatchObject([
      { nome: "Empresa Teste", email: "contato@exemplo.com", cnpj: "11.222.333/0001-81" },
    ]);
  });
});

describe("assinatura", () => {
  it("grava com as datas em branco, que a tela não pede", async () => {
    const { sigo, linhas } = bancoDeTeste({});
    const form = {
      empresa_id: "e1",
      plano_id: "pl1",
      status: "Ativa",
      forma_pagamento: "Boleto",
      data_inicio: "",
      data_vencimento: "",
      observacoes: "",
    };
    await sigo.entities.Assinatura.create(registroDaAssinatura(form, empresa, plano));
    expect(linhas("assinatura")).toMatchObject([
      {
        empresa_nome: "Empresa Teste",
        plano_nome: "Básico",
        valor_mensal: 150,
        data_inicio: null,
        data_vencimento: null,
      },
    ]);
  });
});

describe("boleto", () => {
  const form = { empresa_id: "e1", valor: 120, data_vencimento: "2027-02-10", instrucoes: "" };

  it("novo vai com o nome da empresa e a situação Emitido", async () => {
    const { sigo, linhas } = bancoDeTeste({});
    await sigo.entities.BoletoBancario.create(registroDoBoleto(form, empresa));
    expect(linhas("boleto_bancario")).toMatchObject([
      { empresa_nome: "Empresa Teste", status: "Emitido", instrucoes: null },
    ]);
  });

  it("de empresa inativa, que a tela não lista, continua com o nome gravado", async () => {
    const boleto = {
      id: "b1",
      empresa_id: "e9",
      empresa_nome: "Empresa Antiga",
      valor: 100,
      data_vencimento: "2027-01-10",
      status: "Vencido",
    };
    const { sigo, linhas } = bancoDeTeste({ boleto_bancario: [boleto] });
    const dados = registroDoBoleto({ ...form, empresa_id: "e9" }, undefined, boleto);
    await sigo.entities.BoletoBancario.update("b1", dados);
    expect(linhas("boleto_bancario")).toMatchObject([
      { empresa_nome: "Empresa Antiga", status: "Vencido", valor: 120 },
    ]);
  });
});

describe("pagamento", () => {
  const form = {
    empresa_id: "e1",
    valor: 150,
    data_vencimento: "2027-01-10",
    status: "Pendente",
    forma_pagamento: "Boleto",
  };

  it("vai com a assinatura da empresa, que o banco exige", async () => {
    const { sigo, linhas } = bancoDeTeste({});
    await sigo.entities.Pagamento.create(registroDoPagamento(form, empresa, { id: "as1" }));
    expect(linhas("pagamento")).toMatchObject([
      { empresa_nome: "Empresa Teste", assinatura_id: "as1", data_vencimento: "2027-01-10" },
    ]);
  });

  it("escolhe a assinatura em vigor; se não houver, a suspensa ou a cancelada", () => {
    const as = (id, status, empresa_id = "e1") => ({ id, status, empresa_id });
    const escolher = (...lista) => assinaturaDaEmpresa(lista, "e1")?.id;
    expect(escolher(as("1", "Cancelada"), as("2", "Ativa"), as("3", "Trial"))).toBe("2");
    expect(escolher(as("1", "Cancelada"), as("2", "Suspensa"), as("3", "Trial"))).toBe("3");
    expect(escolher(as("1", "Cancelada"))).toBe("1");
    expect(escolher(as("1", "Ativa", "e2"))).toBeUndefined();
  });
});

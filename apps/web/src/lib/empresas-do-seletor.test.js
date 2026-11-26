import { describe, it, expect } from "vitest";
import { empresasDoSeletor } from "./empresas-do-seletor";

const A = { id: "e1", nome: "Empresa A" };
const B = { id: "e2", nome: "Empresa B" };
const C = { id: "e3", nome: "Empresa C" };

describe("empresasDoSeletor (Minhas Empresas)", () => {
  it("tira a empresa onde o vínculo é Cliente (o servidor recusa essa troca)", () => {
    const vinculos = [
      { empresa_id: "e1", perfil: "Admin", ativo: true },
      { empresa_id: "e2", perfil: "Cliente", ativo: true },
      { empresa_id: "e3", perfil: "Gestor", ativo: true },
    ];
    expect(empresasDoSeletor([A, B, C], vinculos)).toEqual([A, C]);
  });

  it("mantém a empresa se houver algum vínculo dela que não seja Cliente", () => {
    const vinculos = [
      { empresa_id: "e2", perfil: "Cliente", ativo: true },
      { empresa_id: "e2", perfil: "Compras", ativo: true },
    ];
    expect(empresasDoSeletor([B], vinculos)).toEqual([B]);
  });

  it("vínculo não ativo ou sem perfil não conta", () => {
    expect(empresasDoSeletor([A], [{ empresa_id: "e1", perfil: "Admin", ativo: false }])).toEqual(
      []
    );
    expect(empresasDoSeletor([A], [{ empresa_id: "e1", perfil: "Admin", ativo: null }])).toEqual(
      []
    );
    expect(empresasDoSeletor([A], [{ empresa_id: "e1", perfil: null, ativo: true }])).toEqual([]);
  });

  it("empresa sem vínculo não aparece; listas vazias ou nulas não quebram", () => {
    expect(empresasDoSeletor([A], [])).toEqual([]);
    expect(empresasDoSeletor(null, null)).toEqual([]);
    expect(
      empresasDoSeletor([A, null], [{ empresa_id: "e1", perfil: "Admin", ativo: true }])
    ).toEqual([A]);
  });
});

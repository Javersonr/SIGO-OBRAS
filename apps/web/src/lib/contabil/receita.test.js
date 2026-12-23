import { describe, it, expect } from "vitest";
import { esperarReceitaAte, explicarErroDaReceita, mensagemDaBusca } from "./receita";

describe("busca de notas na Receita", () => {
  it("só espera quando o horário liberado ainda não chegou", () => {
    const agora = new Date("2026-12-23T12:00:00Z");
    const c = (h) => ({ proxima_consulta_apos: h });
    expect(esperarReceitaAte(null, agora)).toBeNull();
    expect(esperarReceitaAte(c(null), agora)).toBeNull();
    expect(esperarReceitaAte(c("2026-12-23T11:59:00Z"), agora)).toBeNull();
    expect(esperarReceitaAte(c("2026-12-23T12:30:00Z"), agora)).toBe("2026-12-23T12:30:00Z");
  });

  it("diz o resultado e não confunde bloqueio com falta de nota", () => {
    expect(mensagemDaBusca({ notas_novas: 3, notas_canceladas: 1, situacao: "138 ok" })).toBe(
      "3 nota(s) nova(s) gravada(s), 1 cancelada(s)."
    );
    expect(mensagemDaBusca({ notas_novas: 0, situacao: "137 Nenhum documento" })).toBe(
      "Nenhuma nota nova."
    );
    expect(mensagemDaBusca({ notas_novas: 1000, ha_mais: true })).toContain("buscar de novo");
    expect(mensagemDaBusca({ notas_novas: 0, situacao: "656 Consumo Indevido" })).toContain(
      "bloqueou"
    );
  });

  it("explica função ausente e mantém os outros motivos", () => {
    const e = (m) => explicarErroDaReceita(new Error(m));
    expect(e("Failed to send a request to the Edge Function")).toContain("dfe-consultar");
    expect(e("Requested function was not found")).toContain("dfe-consultar");
    expect(e("Cadastre um certificado")).toBe("Cadastre um certificado");
  });
});

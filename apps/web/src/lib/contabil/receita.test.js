import { describe, it, expect, vi } from "vitest";
import {
  buscarTodasAsNotas,
  esperarReceitaAte,
  explicarErroDaReceita,
  mensagemDaBusca,
  mensagemDaConciliacao,
  percentualDaBusca,
} from "./receita";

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

describe("andamento da busca", () => {
  const parte = (ultimo, extra) => ({
    notas_novas: 10,
    ha_mais: true,
    primeiro_nsu: "000000000001000",
    ultimo_nsu: String(ultimo).padStart(15, "0"),
    max_nsu: "000000000001400",
    ...extra,
  });

  it("soma as partes e mostra o percentual da fila", async () => {
    const consultar = vi
      .fn()
      .mockResolvedValueOnce(parte(1100))
      .mockResolvedValueOnce(parte(1300, { primeiro_nsu: "000000000001101" }))
      .mockResolvedValueOnce(parte(1400, { ha_mais: false, notas_novas: 5, situacao: "138 ok" }));
    const passos = [];
    const r = await buscarTodasAsNotas(consultar, (a) => passos.push([a.notas, a.percentual]));
    expect(passos).toEqual([
      [10, 25],
      [20, 75],
      [25, 100],
    ]);
    expect(r).toMatchObject({ notas_novas: 25, ha_mais: false, situacao: "138 ok" });
  });

  it("para se a fila não anda ou se a função é a antiga, sem insistir", async () => {
    const parada = vi.fn().mockResolvedValue(parte(1100));
    await buscarTodasAsNotas(parada);
    expect(parada).toHaveBeenCalledTimes(2);
    const antiga = vi.fn().mockResolvedValue({ notas_novas: 3, ha_mais: true });
    const passos = [];
    expect((await buscarTodasAsNotas(antiga, (a) => passos.push(a.percentual))).ha_mais).toBe(true);
    expect(antiga).toHaveBeenCalledTimes(1);
    expect(passos).toEqual([null]);
  });

  it("falha no meio diz quantas já entraram", async () => {
    const consultar = vi
      .fn()
      .mockResolvedValueOnce(parte(1100))
      .mockRejectedValueOnce(new Error("caiu"));
    await expect(buscarTodasAsNotas(consultar)).rejects.toMatchObject({ notasGravadas: 10 });
  });

  it("sem documento novo a barra fecha em 100%", () => {
    expect(percentualDaBusca("5", { ultimo_nsu: "5", max_nsu: "5" })).toBe(100);
    expect(percentualDaBusca(null, { ultimo_nsu: "5", max_nsu: "5" })).toBeNull();
  });
});

describe("mensagemDaConciliacao", () => {
  it("fica vazia sem a migração 0205 e conta as falhas quando há", () => {
    expect(mensagemDaConciliacao(null)).toBe("");
    const c = { feitos: 3, falhas: [], revisar: 2, criar: 1 };
    expect(mensagemDaConciliacao(c)).toContain("3 ligada(s)");
    expect(mensagemDaConciliacao(c)).not.toContain("não puderam");
    expect(mensagemDaConciliacao({ ...c, falhas: ["x"] })).toContain("1 não puderam ser ligadas");
  });
});

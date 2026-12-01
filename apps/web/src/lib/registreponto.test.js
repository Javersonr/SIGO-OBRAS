import { describe, it, expect } from "vitest";
import { chaveRegistrePontoValida, resumoDaSincronizacao } from "./registreponto";

describe("chaveRegistrePontoValida", () => {
  it("aceita a chave no formato gerado pelo Registre Ponto, com espaço em volta", () => {
    const chave = "rps_" + "ab12".repeat(12);
    expect(chaveRegistrePontoValida(chave)).toBe(true);
    expect(chaveRegistrePontoValida(`  ${chave}\n`)).toBe(true);
  });

  it("recusa chave de outro tipo, incompleta ou vazia", () => {
    for (const ruim of [
      "",
      "   ",
      "rp_" + "a".repeat(48),
      "rps_curta",
      "rps_" + "G".repeat(48),
      null,
      undefined,
    ]) {
      expect(chaveRegistrePontoValida(ruim)).toBe(false);
    }
  });
});

describe("resumoDaSincronizacao", () => {
  it("fala a língua do RH e omite o que foi zero", () => {
    expect(
      resumoDaSincronizacao({
        enviados: 14,
        criados: 2,
        vinculados: 9,
        atualizados: 0,
        desativados: 1,
        reativados: 0,
        inalterados: 0,
        ignorados: 0,
        ambiguos: 1,
        erros: 1,
        sem_dados: 2,
        iguais: 30,
      })
    ).toEqual([
      "14 enviados",
      "2 fichas criadas no ponto",
      "9 ligados a fichas que já existiam",
      "1 desativado",
      "1 com fichas repetidas no ponto",
      "1 com erro",
      "2 com cadastro a corrigir no SIGO",
      "30 sem mudança",
    ]);
  });

  it("usa o singular e mostra os demais resultados", () => {
    expect(
      resumoDaSincronizacao({
        enviados: 1,
        criados: 1,
        vinculados: 1,
        atualizados: 1,
        reativados: 1,
        inalterados: 1,
        ignorados: 1,
        sem_dados: 1,
        iguais: 1,
      })
    ).toEqual([
      "1 enviado",
      "1 ficha criada no ponto",
      "1 ligado a ficha que já existia",
      "1 atualizado",
      "1 reativado",
      "1 já estava igual no ponto",
      "1 desligado sem ficha ativa no ponto",
      "1 com cadastro a corrigir no SIGO",
      "1 sem mudança",
    ]);
  });

  it("conta à parte quem tem status diferente nos dois sistemas", () => {
    expect(resumoDaSincronizacao({ enviados: 2, divergentes: 2 })).toEqual([
      "2 enviados",
      "2 com status diferente no ponto e no SIGO",
    ]);
    expect(resumoDaSincronizacao({ enviados: 1, divergentes: 1 })).toEqual([
      "1 enviado",
      "1 com status diferente no ponto e no SIGO",
    ]);
  });

  it("diz quando nada mudou e não quebra sem resultado", () => {
    expect(resumoDaSincronizacao({ enviados: 0, iguais: 12 })).toEqual([
      "nada mudou desde o último envio",
    ]);
    expect(resumoDaSincronizacao({ enviados: 0, iguais: 0, sem_dados: 3 })).toEqual([
      "3 com cadastro a corrigir no SIGO",
    ]);
    expect(resumoDaSincronizacao({})).toEqual(["nenhum funcionário para enviar"]);
    expect(resumoDaSincronizacao(null)).toEqual([]);
    expect(resumoDaSincronizacao("texto")).toEqual([]);
  });
});

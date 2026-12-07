import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { criarSalvamentoAutomatico } from "./salvamento-automatico";

describe("criarSalvamentoAutomatico", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("mudanças seguidas do mesmo registro viram uma gravação só, a última, 1 s depois", async () => {
    const gravar = vi.fn().mockResolvedValue();
    const s = criarSalvamentoAutomatico(gravar);
    s.agendar("f1", { aso: "1" });
    await vi.advanceTimersByTimeAsync(900);
    s.agendar("f1", { aso: "1", exames: "2" });
    await vi.advanceTimersByTimeAsync(900);
    expect(gravar).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(100);
    expect(gravar.mock.calls).toEqual([["f1", { aso: "1", exames: "2" }]]);
  });

  it("trocar de registro não perde o anexo pendente do anterior", async () => {
    const gravar = vi.fn().mockResolvedValue();
    const s = criarSalvamentoAutomatico(gravar);
    s.agendar("f1", { aso: "1" });
    s.agendar("f2", { aso: "2" });
    await vi.advanceTimersByTimeAsync(1000);
    expect(gravar.mock.calls).toEqual([
      ["f1", { aso: "1" }],
      ["f2", { aso: "2" }],
    ]);
  });

  it("concluir grava o pendente na hora e espera o que está em curso: nada chega depois do botão Atualizar", async () => {
    const ordem = [];
    const gravar = vi.fn(async (_id, dados) => {
      await new Promise((r) => setTimeout(r, 500));
      ordem.push(dados.aso);
    });
    const s = criarSalvamentoAutomatico(gravar);
    s.agendar("f1", { aso: "1" });
    await vi.advanceTimersByTimeAsync(1000); // "1" está em curso
    s.agendar("f1", { aso: "2" }); // "2" ainda pendente
    const fim = s.concluir().then(() => ordem.push("Atualizar"));
    await vi.advanceTimersByTimeAsync(1000);
    await fim;
    expect(ordem).toEqual(["1", "2", "Atualizar"]);
    await vi.advanceTimersByTimeAsync(5000);
    expect(gravar).toHaveBeenCalledTimes(2);
  });

  it("falha numa gravação é avisada e não trava a próxima nem o concluir", async () => {
    const aoFalhar = vi.fn();
    const gravar = vi.fn().mockRejectedValueOnce(new Error("sem rede")).mockResolvedValue();
    const s = criarSalvamentoAutomatico(gravar, { aoFalhar });
    s.agendar("f1", { aso: "1" });
    await s.concluir();
    expect(aoFalhar).toHaveBeenCalledTimes(1);
    s.agendar("f1", { aso: "2" });
    await s.concluir();
    expect(gravar).toHaveBeenLastCalledWith("f1", { aso: "2" });
  });

  it("concluir sem nada pendente não grava", async () => {
    const gravar = vi.fn();
    await criarSalvamentoAutomatico(gravar).concluir();
    expect(gravar).not.toHaveBeenCalled();
  });
});

describe("ficha do funcionário", () => {
  it("nenhum campo chama o salvamento automático sem dizer o que mudou", () => {
    // handleAutoSave() logo depois do setFuncionarioForm gravava o formulário de antes da última tecla
    const arquivos = [
      "../pages/SegurancaTrabalho.jsx",
      "../components/seguranca/RHTab.jsx",
      "../components/seguranca/TSTTab.jsx",
      "../components/seguranca/DocumentosAssinadosTST.jsx",
    ];
    for (const arquivo of arquivos) {
      const fonte = readFileSync(new URL(arquivo, import.meta.url), "utf8");
      expect(fonte, arquivo).not.toMatch(/handleAutoSave\(\s*\)/);
      // o estado ainda é o de antes da mudança: passar ele grava o valor velho
      expect(fonte, arquivo).not.toMatch(/handleAutoSave\(\s*funcionarioForm\s*\)/);
    }
  });

  it("o botão Atualizar espera o anexo que está sendo gravado sozinho", () => {
    const fonte = readFileSync(new URL("../pages/SegurancaTrabalho.jsx", import.meta.url), "utf8");
    const salvar = fonte.slice(fonte.indexOf("const handleSaveFuncionario"));
    const concluir = salvar.indexOf("await salvamentoAutomatico.concluir()");
    expect(concluir).toBeGreaterThan(-1);
    expect(concluir).toBeLessThan(
      salvar.indexOf("Funcionario.update(selectedFuncionario.id, data)")
    );
  });
});

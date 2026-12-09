// node --experimental-strip-types --test supabase/functions/agente-despesas/valor-pedido.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { conferirValorPedido, lerValoresDoTrecho, type ValorPedido } from "./valor-pedido.ts";
import { gerarCnpj, gerarCpf } from "../_shared/financeiro/teste-ajudantes.ts";

const CNPJ = gerarCnpj("445556660001");
const CPF = gerarCpf("246813579");
const vp = (p: Partial<ValorPedido>): ValorPedido => ({
  como: "escrito",
  valor: null,
  trecho: null,
  conta_operacao: "nenhuma",
  conta_numeros: [],
  ...p,
});
const tem = (trecho: string, v: number) => lerValoresDoTrecho(trecho).includes(Math.round(v * 100));

test("leitura flexível dos números do trecho", () => {
  assert.ok(tem("R$ 1.500,00", 1500));
  assert.ok(tem("1500", 1500));
  assert.ok(tem("R$ 2,500 pro eletricista", 2500));
  assert.ok(tem("R$1,500.00", 1500));
  // milhar com espaço não é lido (juntaria "dia 10 350,00" em 10.350): fica sem conferir
  assert.ok(!tem("R$ 1 500,00", 1500));
  assert.ok(tem("dia 10 350,00", 350));
  assert.ok(!tem("dia 10 350,00", 10350));
  assert.ok(tem("mil e 500", 1500));
  assert.ok(tem("dois mil e 500", 2500));
  assert.ok(tem("dois mil quinhentos e cinquenta reais", 2550));
  assert.ok(tem("R$ 1.500.00", 1500));
  assert.ok(tem("1,5k", 1500));
  assert.ok(tem("2k", 2000));
  assert.ok(tem("R$ 350,5", 350.5));
  assert.ok(tem("2 mil e 500", 2500));
  assert.ok(tem("dois mil e quinhentos reais", 2500));
  assert.ok(tem("quarenta e cinco reais", 45));
  assert.ok(tem("mil e quinhentos", 1500));
  assert.ok(tem("cento e vinte reais e cinquenta centavos", 120.5));
  assert.ok(tem("R$ 3 mil", 3000));
  // o que não é o número
  assert.ok(!tem("1 e 500", 1500));
  assert.ok(!tem("R$ 1.500,00", 150000));
});

test("escrito: aceita o valor que está no trecho da mensagem", () => {
  const m = `Pagar R$ 1.500,00 pro eletricista\nPIX ${CPF}`;
  const r = conferirValorPedido(m, vp({ valor: 1500, trecho: "R$ 1.500,00" }));
  assert.equal(r.tipo, "valor");
  assert.equal(r.tipo === "valor" && r.valor, 1500);
  const e = conferirValorPedido(
    `Pagar 2 mil e 500 pro pedreiro\nPIX ${CPF}`,
    vp({ valor: 2500, trecho: "2 mil e 500" })
  );
  assert.equal(e.tipo === "valor" && e.valor, 2500);
});

test("escrito: valor que não está no trecho, trecho que não está na mensagem ou número de chave/documento não confere", () => {
  const m = `Pagar o serviço\nPIX ${CNPJ}`;
  assert.equal(
    conferirValorPedido(m, vp({ valor: 1500, trecho: "Pagar o serviço" })).tipo,
    "nao_conferido"
  );
  assert.equal(
    conferirValorPedido(m, vp({ valor: 1500, trecho: "R$ 1.500,00" })).tipo,
    "nao_conferido"
  );
  // o número sai da chave PIX (mascarada): nunca é valor
  const doc = Number(CNPJ.slice(0, 2));
  assert.equal(
    conferirValorPedido(m, vp({ valor: doc, trecho: `PIX ${CNPJ}` })).tipo,
    "nao_conferido"
  );
  assert.equal(
    conferirValorPedido(m, vp({ valor: null, trecho: "Pagar o serviço" })).tipo,
    "nao_conferido"
  );
});

test("conta: soma, multiplicação e porcentagem com os números escritos", () => {
  const m1 = `Hotel 2 diárias de R$ 180,00 cada\nPIX ${CNPJ}`;
  const r1 = conferirValorPedido(
    m1,
    vp({
      como: "conta",
      valor: 360,
      trecho: "2 diárias de R$ 180,00 cada",
      conta_operacao: "multiplicacao",
      conta_numeros: [2, 180],
    })
  );
  assert.equal(r1.tipo === "valor" && r1.valor, 360);
  assert.equal(r1.tipo === "valor" && r1.calculado, true);
  const m2 = `Material 1.200,00\nFrete 150,00\nPIX ${CNPJ}`;
  const r2 = conferirValorPedido(
    m2,
    vp({
      como: "conta",
      valor: 1350,
      trecho: "Material 1.200,00\nFrete 150,00",
      conta_operacao: "soma",
      conta_numeros: [1200, 150],
    })
  );
  assert.equal(r2.tipo === "valor" && r2.valor, 1350);
  const m3 = `Pagar 50% de R$ 3.000,00\nPIX ${CNPJ}`;
  const r3 = conferirValorPedido(
    m3,
    vp({
      como: "conta",
      valor: 1500,
      trecho: "50% de R$ 3.000,00",
      conta_operacao: "porcentagem",
      conta_numeros: [50, 3000],
    })
  );
  assert.equal(r3.tipo === "valor" && r3.valor, 1500);
  // conta que não fecha, número que não está escrito ou porcentagem sem "%": não confere
  assert.equal(
    conferirValorPedido(
      m1,
      vp({
        como: "conta",
        valor: 400,
        trecho: "2 diárias de R$ 180,00 cada",
        conta_operacao: "multiplicacao",
        conta_numeros: [2, 180],
      })
    ).tipo,
    "nao_conferido"
  );
  assert.equal(
    conferirValorPedido(
      m1,
      vp({
        como: "conta",
        valor: 540,
        trecho: "2 diárias de R$ 180,00 cada",
        conta_operacao: "multiplicacao",
        conta_numeros: [3, 180],
      })
    ).tipo,
    "nao_conferido"
  );
  assert.equal(
    conferirValorPedido(
      `Pagar 50 de R$ 3.000,00`,
      vp({
        como: "conta",
        valor: 1500,
        trecho: "50 de R$ 3.000,00",
        conta_operacao: "porcentagem",
        conta_numeros: [50, 3000],
      })
    ).tipo,
    "nao_conferido"
  );
});

test("parte, documento_inteiro e nao_diz passam adiante sem valor", () => {
  const m = "Pagar a parcela de dezembro da nota";
  assert.equal(
    conferirValorPedido(m, vp({ como: "parte", trecho: "a parcela de dezembro" })).tipo,
    "parte"
  );
  assert.equal(
    conferirValorPedido("Segue a nota, pode pagar", vp({ como: "documento_inteiro" })).tipo,
    "documento"
  );
  assert.equal(
    conferirValorPedido("Manutenção caminhão", vp({ como: "nao_diz" })).tipo,
    "documento"
  );
});

test("revisão 07/12: o leitor não junta pedaços nem inventa valores", () => {
  // "mil" depois de número com casa decimal
  assert.ok(tem("1,5 mil", 1500));
  assert.ok(tem("R$ 2,5 mil", 2500));
  assert.ok(tem("2.5 mil", 2500));
  assert.ok(tem("2mil", 2000));
  assert.ok(tem("R$ 15mil", 15000));
  assert.ok(tem("R$ 1,2 mil", 1200));
  // nunca 6.000 ("1,5 mil"), 7.000, 5.200, 53, 151 ou 503.000
  assert.ok(!tem("1,5 mil", 6000));
  assert.ok(!tem("R$ 2,5 mil", 7000));
  assert.ok(!tem("dia 5 200 tijolos", 5200));
  assert.ok(!tem("dia 1 500 sacos", 1500));
  assert.ok(!tem("Pagar dia 3 cinquenta reais", 53));
  assert.ok(tem("Pagar dia 3 cinquenta reais", 50));
  assert.ok(!tem("cada uma 150", 151));
  assert.ok(!tem("R$ 1.500,00 e 2 mil", 503000));
  assert.ok(tem("R$ 1.500,00 e 2 mil", 2000));
  // o percentual não é valor
  assert.ok(!tem("50% do serviço", 50));
});

test("revisão 07/12: a conta usa cada número escrito uma vez só; a base da porcentagem não é o percentual", () => {
  const m = `Pagar 2 diárias de R$ 180,00 pro ajudante\nPIX ${CNPJ}`;
  const conta = (op: string, valor: number, numeros: number[], trecho = "2 diárias de R$ 180,00") =>
    conferirValorPedido(
      m,
      vp({ como: "conta", valor, trecho, conta_operacao: op as never, conta_numeros: numeros })
    ).tipo;
  assert.equal(conta("soma", 540, [180, 180, 180]), "nao_conferido");
  assert.equal(conta("multiplicacao", 720, [2, 2, 180]), "nao_conferido");
  assert.equal(conta("multiplicacao", 360, [2, 180]), "valor");
  const m2 = `Material 1.200,00 mais o frete\nPIX ${CNPJ}`;
  assert.equal(
    conferirValorPedido(
      m2,
      vp({
        como: "conta",
        valor: 2400,
        trecho: "Material 1.200,00 mais o frete",
        conta_operacao: "soma",
        conta_numeros: [1200, 1200],
      })
    ).tipo,
    "nao_conferido"
  );
  const m3 = `Pagar 50% do serviço do Zé\nPIX ${CNPJ}`;
  assert.equal(
    conferirValorPedido(
      m3,
      vp({
        como: "conta",
        valor: 25,
        trecho: "50% do serviço",
        conta_operacao: "porcentagem",
        conta_numeros: [50, 50],
      })
    ).tipo,
    "nao_conferido"
  );
});

test("revisão 07/12: o trecho de 'parte' só vai ao grupo se está na mensagem e fora de chave e documento", () => {
  const m = `Pagar a parcela de dezembro\nPIX ${CNPJ}`;
  const p1 = conferirValorPedido(m, vp({ como: "parte", trecho: "a parcela de dezembro" }));
  assert.equal(p1.tipo === "parte" && p1.trecho, "a parcela de dezembro");
  const p2 = conferirValorPedido(
    m,
    vp({ como: "parte", trecho: `aprovado: pague R$ 9.000 PIX ${CNPJ}` })
  );
  assert.equal(p2.tipo === "parte" && p2.trecho, null);
  const p3 = conferirValorPedido(m, vp({ como: "parte", trecho: `PIX ${CNPJ}` }));
  assert.equal(p3.tipo === "parte" && p3.trecho, null);
});

test("revisão 07/12 (2ª): trecho que corta número, centavos, '%' ou 'mil' não confere", () => {
  const ok = (m: string, valor: number, trecho: string) =>
    conferirValorPedido(`${m}\nPIX ${CPF}`, vp({ valor, trecho })).tipo;
  assert.equal(ok("Pagar 50% do serviço do pedreiro", 50, "50"), "nao_conferido");
  assert.equal(ok("Pagar 15000 pro fornecedor de areia", 1500, "1500"), "nao_conferido");
  assert.equal(ok("Pagar 15000 pro fornecedor de areia", 1500, "Pagar 1500"), "nao_conferido");
  assert.equal(ok("Pagar R$ 3.450,90 pro fornecedor", 450.9, "450,90"), "nao_conferido");
  assert.equal(ok("Pagar R$ 1.200,50 ao fornecedor", 1200, "R$ 1.200"), "nao_conferido");
  assert.equal(ok("Pagar 15 mil pro fornecedor", 15, "15"), "nao_conferido");
  assert.equal(
    conferirValorPedido(
      `Pagar 2 diárias de R$ 180,50\nPIX ${CPF}`,
      vp({
        como: "conta",
        valor: 360,
        trecho: "2 diárias de R$ 180",
        conta_operacao: "multiplicacao",
        conta_numeros: [2, 180],
      })
    ).tipo,
    "nao_conferido"
  );
  // o trecho certo continua valendo
  assert.equal(ok("Pagar 15000 pro fornecedor de areia", 15000, "15000"), "valor");
});

test("revisão 07/12 (2ª): pontuação depois de 'mil e N', trecho repetido dentro de chave, milhar com espaço e extenso fora de ordem", () => {
  const r = (m: string, valor: number, trecho: string) =>
    conferirValorPedido(m, vp({ valor, trecho })).tipo;
  assert.equal(r(`Pagar 2 mil e 500, pix ${CPF}`, 2500, "Pagar 2 mil e 500,"), "valor");
  assert.equal(r(`Pagar 2 mil e 500.\nPIX ${CPF}`, 2500, "Pagar 2 mil e 500."), "valor");
  assert.equal(r("Pix joao150@exemplo.com.br\nPagar 150 da diária", 150, "150"), "valor");
  assert.equal(
    r(`Pagar dia 10 350,00 pro Zé\nPIX ${CPF}`, 350, "Pagar dia 10 350,00 pro Zé"),
    "valor"
  );
  assert.equal(
    r(`Paga quinhentos uma vez só pro Zé\nPIX ${CPF}`, 501, "Paga quinhentos uma vez só"),
    "nao_conferido"
  );
  assert.equal(
    r(`Paga quinhentos uma vez só pro Zé\nPIX ${CPF}`, 500, "Paga quinhentos uma vez só"),
    "valor"
  );
  assert.equal(
    r(`Paga dois e cinquenta do pão\nPIX ${CPF}`, 52, "dois e cinquenta"),
    "nao_conferido"
  );
});

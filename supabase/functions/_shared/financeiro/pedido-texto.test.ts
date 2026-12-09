// node --test supabase/functions/_shared/financeiro/pedido-texto.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ancorarAno,
  ancorarDataDaIA,
  dataDaIAEhFracaoOuContagem,
  extrairDocumentos,
  extrairNomeFavorecido,
  extrairParcelas,
  extrairValores,
  extrairValoresDinheiro,
  extrairVencimento,
  lerPedidoTexto,
  palavrasDePressao,
} from "./pedido-texto.ts";
import {
  formatarCnpjTeste,
  formatarCpfTeste,
  gerarCnpj,
  gerarCpf,
  LINHA_BANCARIA,
  PIX_EXEMPLO,
} from "./teste-ajudantes.ts";

const CPF = gerarCpf("123456789");
const CNPJ = gerarCnpj("112223330001");

test("valores: cada linha da tabela do Anexo B.5", () => {
  assert.deepEqual(extrairValores("R$ 1.250,00"), [125000]);
  assert.deepEqual(extrairValores("R$1.250"), [125000]);
  assert.deepEqual(extrairValores("R$ 1250,5"), [125050]);
  assert.deepEqual(extrairValores("1.250 reais"), [125000]);
  assert.deepEqual(extrairValores("2 mil"), [200000]);
  assert.deepEqual(extrairValores("R$ 2,5 mil"), [250000]);
  assert.deepEqual(extrairValores("valor 1250"), [125000]);
  assert.deepEqual(extrairValores("valor: 1.250,00"), [125000]);
  assert.deepEqual(extrairValores("total 300"), [30000]);
  assert.deepEqual(extrairValores("pix de 80"), [8000]);
  assert.deepEqual(extrairValores("pagar 99,90"), [9990]);
  assert.deepEqual(extrairValores("no valor de 1250.50"), [125050]);
  assert.deepEqual(extrairValores("Valor = 45"), [4500]);
});

test("valores: recusas (número solto, quantidade, grande demais, zero)", () => {
  assert.deepEqual(extrairValores("1250"), []);
  assert.deepEqual(extrairValores("2 un e 3x"), []);
  assert.deepEqual(extrairValores("R$ 10.000.000,00"), []);
  assert.deepEqual(extrairValores("R$ 123456789,00"), []);
  assert.deepEqual(extrairValores("R$ 0,00"), []);
  assert.deepEqual(extrairValores("R$ 9.999.999,99"), [999999999]);
});

test("valores: sem repetir, na ordem; datas, horas, % e documentos mascarados", () => {
  assert.deepEqual(extrairValores("R$ 100,00 e depois 100 reais e R$ 50"), [10000, 5000]);
  assert.deepEqual(extrairValores("venc 10/12/2026 às 14:30, desconto 10%, valor 200"), [20000]);
  assert.deepEqual(extrairValores(`CPF ${formatarCpfTeste(CPF)} valor 200`), [20000]);
  assert.deepEqual(extrairValores(`PIX pix@exemplo.com.br R$ 75,5`), [7550]);
});

test("documentos: CPF e CNPJ com DV válido, só dígitos, na ordem, sem repetir", () => {
  const t = `CNPJ ${formatarCnpjTeste(CNPJ)} e CPF ${formatarCpfTeste(CPF)} de novo ${CPF} e 12345678900`;
  assert.deepEqual(extrairDocumentos(t), [CNPJ, CPF]);
  assert.deepEqual(extrairDocumentos("CPF 111.111.111-11"), []);
});

test("nome do favorecido: rótulo, limpeza e tamanho", () => {
  assert.equal(
    extrairNomeFavorecido("Favorecido: Fornecedor Exemplo Ltda"),
    "Fornecedor Exemplo Ltda"
  );
  assert.equal(extrairNomeFavorecido("Beneficiário - Maria Exemplo"), "Maria Exemplo");
  assert.equal(extrairNomeFavorecido("em nome de: Joao Exemplo"), "Joao Exemplo");
  assert.equal(
    extrairNomeFavorecido(
      `Titular: Fornecedor Exemplo, CPF ${formatarCpfTeste(CPF)}, PIX pix@exemplo.com.br`
    ),
    "Fornecedor Exemplo"
  );
  assert.equal(extrairNomeFavorecido("Nome: X"), null);
  assert.equal(extrairNomeFavorecido("sem rotulo nenhum"), null);
});

test("vencimento: rótulo, AA vira 20AA, inexistente recusada, sem ano não vale, duas distintas nenhuma", () => {
  assert.deepEqual(extrairVencimento("vencimento: 10/12/2026").data, "2026-12-10");
  assert.equal(extrairVencimento("vence 05/01/27").data, "2027-01-05");
  assert.equal(extrairVencimento("pagar até 15/02/2027").data, "2027-02-15");
  const inex = extrairVencimento("venc 31/02/2026");
  assert.equal(inex.data, null);
  assert.ok(inex.avisos.length > 0);
  assert.equal(extrairVencimento("vence 10/12").data, null);
  const duas = extrairVencimento("vence 10/12/2026 e até 15/12/2026");
  assert.equal(duas.data, null);
  assert.ok(duas.avisos.length > 0);
  assert.equal(extrairVencimento("vence 10/12/2026 e venc 10/12/2026").data, "2026-12-10");
  assert.equal(extrairVencimento("nasceu em 10/12/2026").data, null);
});

test("pressão e conta nova: cada expressão, citada como no texto", () => {
  for (const e of [
    "urgente",
    "urgência",
    "com urgência",
    "imediato",
    "imediatamente",
    "sem falta",
    "o quanto antes",
    "não pode atrasar",
    "último dia",
    "sigilo",
    "não comente",
    "não avise",
  ]) {
    assert.equal(palavrasDePressao(`pague ${e} por favor`).pressao, e, e);
  }
  for (const e of [
    "conta nova",
    "nova conta",
    "chave nova",
    "nova chave",
    "mudei a chave",
    "troquei a chave",
    "troquei de conta",
    "mudou a conta",
    "outra conta",
  ]) {
    assert.equal(palavrasDePressao(`atenção: ${e}!`).contaNova, e, e);
  }
  assert.equal(palavrasDePressao("URGENTE").pressao, "URGENTE");
  const nada = palavrasDePressao("pagamento normal da obra");
  assert.deepEqual([nada.pressao, nada.contaNova], [null, null]);
  assert.equal(palavrasDePressao("contaminado").contaNova, null);
});

test("pedido: PIX em texto com valor e favorecido", () => {
  const r = lerPedidoTexto(
    "PIX R$ 150,00 chave pix@exemplo.com.br areia obra exemplo\nFavorecido: Fornecedor Exemplo"
  );
  assert.equal(r.valor, 150);
  assert.equal(r.forma, "pix");
  assert.deepEqual(
    r.chaves.map((c) => c.chave),
    ["pix@exemplo.com.br"]
  );
  assert.equal(r.nome, "Fornecedor Exemplo");
  assert.equal(r.sinal, true);
  assert.deepEqual(r.avisos, []);
});

test("pedido: copia e cola e linha digitável válidos, valor do código vence o do texto", () => {
  const r = lerPedidoTexto(`pague ${PIX_EXEMPLO} valor 900`);
  assert.equal(r.valor, 1250);
  assert.ok(r.avisos.includes("valor_texto_diferente_codigo"));
  assert.equal(r.chaves[0].chave, "pix@exemplo.com.br");
  assert.equal(r.nome, "FORNECEDOR EXEMPLO");
  const b = lerPedidoTexto(`boleto ${LINHA_BANCARIA}`);
  assert.equal(b.valor, 1250);
  assert.equal(b.forma, "boleto");
  assert.equal(b.vencimento, "2026-12-10");
});

test("pedido: PIX e boleto juntos: sem forma, aviso, e valores diferentes dos dois códigos viram sem valor", () => {
  const r = lerPedidoTexto(`${PIX_EXEMPLO}\n${LINHA_BANCARIA}`);
  assert.equal(r.forma, null);
  assert.ok(r.avisos.includes("pix_e_boleto"));
  assert.equal(r.valor, 1250); // os dois valem 1250
  const pixOutro = PIX_EXEMPLO.replace("1250.00", "1300.00");
  assert.equal(lerPedidoTexto(pixOutro).avisos.includes("codigo_pix_invalido"), true); // CRC quebra
});

test("pedido: códigos inválidos geram aviso e nada deles é usado, mas contam como sinal", () => {
  const ruim = PIX_EXEMPLO.replace("FORNECEDOR", "FORNECEDQR");
  const r = lerPedidoTexto(ruim);
  assert.ok(r.avisos.includes("codigo_pix_invalido"));
  assert.equal(r.valor, null);
  assert.equal(r.chaves.length, 0);
  assert.equal(r.sinal, true);
  const l = lerPedidoTexto("00190.00009 01234.567897 01234.567898 5 16560000125000");
  assert.ok(l.avisos.includes("linha_digitavel_invalida"));
  assert.equal(l.sinal, true);
});

test("pedido: vários valores sem código = sem valor, com aviso; uma chave só = sem aviso", () => {
  const r = lerPedidoTexto("R$ 100 ou R$ 200 pix@exemplo.com.br");
  assert.equal(r.valor, null);
  assert.ok(r.avisos.includes("varios_valores"));
  const duas = lerPedidoTexto("R$ 100 pix@exemplo.com.br ou pix2@exemplo.com.br");
  assert.ok(duas.avisos.includes("varias_chaves"));
});

test("pedido: CNPJ da própria empresa é tirado antes de tudo", () => {
  const t = `PIX: ${formatarCnpjTeste(CNPJ)} valor 80`;
  assert.equal(lerPedidoTexto(t).chaves.length, 1);
  const r = lerPedidoTexto(t, { documentosIgnorados: [formatarCnpjTeste(CNPJ)] });
  assert.equal(r.chaves.length, 0);
  assert.equal(r.documentoFavorecido, null);
});

test("pedido: documento do favorecido: um distinto vale, dois é ambíguo", () => {
  const outro = gerarCpf("987654321");
  const um = lerPedidoTexto(`Favorecido: Fulano Exemplo CPF ${formatarCpfTeste(CPF)} valor 10`);
  assert.equal(um.documentoFavorecido, CPF);
  const dois = lerPedidoTexto(`CPF ${CPF} e CPF ${outro} valor 10`);
  assert.equal(dois.documentoFavorecido, null);
  assert.ok(dois.avisos.includes("documento_ambiguo"));
});

test("pedido: conversa sem sinal", () => {
  const r = lerPedidoTexto("bom dia pessoal, tudo bem? obra 2 amanhã às 8:00");
  assert.equal(r.sinal, false);
  assert.equal(r.valor, null);
  assert.equal(r.forma, null);
});

// ------------------------------------------------------------------ data sem ano e parcelas

test("data sem ano: primeira vez que o dia/mês acontece a partir de 60 dias antes da mensagem", () => {
  const ref = "2026-11-26";
  assert.equal(ancorarAno(27, 11, ref), "2026-11-27");
  assert.equal(ancorarAno(4, 12, ref), "2026-12-04");
  assert.equal(ancorarAno(5, 1, ref), "2027-01-05"); // virada de ano
  assert.equal(ancorarAno(20, 11, ref), "2026-11-20"); // passada há menos de 60 dias: mesmo ano
  assert.equal(ancorarAno(27, 9, ref), "2026-09-27"); // 60 dias antes, inclusive
  assert.equal(ancorarAno(26, 9, ref), "2027-09-26"); // passada há mais de 60 dias: ano seguinte
  assert.equal(ancorarAno(10, 9, ref), "2027-09-10");
  assert.equal(ancorarAno(31, 2, ref), null); // inexistente
  assert.equal(ancorarAno(31, 4, ref), null);
  assert.equal(ancorarAno(29, 2, ref), null); // 2027 não é bissexto
  assert.equal(ancorarAno(29, 2, "2027-12-15"), "2028-02-29");
  assert.equal(ancorarAno(29, 2, "2028-03-01"), "2028-02-29");
  assert.equal(ancorarAno(1, 1, "2026-12-31"), "2027-01-01");
  // começo de ano: o que passou há menos de 60 dias é do ano anterior
  assert.equal(ancorarAno(28, 12, "2027-01-05"), "2026-12-28");
  assert.equal(ancorarAno(0, 12, ref), null);
  assert.equal(ancorarAno(10, 13, ref), null);
});

test("vencimento com data de referência: rótulo sem ano é ancorado; sem referência continua sem valer", () => {
  const ref = { dataReferencia: "2026-11-26" };
  assert.equal(extrairVencimento("vence 10/12", ref).data, "2026-12-10");
  assert.equal(extrairVencimento("vencimento dia 05/01", ref).data, "2027-01-05");
  assert.equal(extrairVencimento("vence 10/12/2026", ref).data, "2026-12-10");
  assert.equal(extrairVencimento("vence 10/12 e venc 10/12/2026", ref).data, "2026-12-10");
  const inex = extrairVencimento("venc 31/02", ref);
  assert.equal(inex.data, null);
  assert.ok(inex.avisos.includes("leitor:data_inexistente"));
  assert.equal(extrairVencimento("vence 10/12").data, null);
});

// ------------------------------------------------------------------ parcelas no modo conservador

const CPF_FICTICIO = gerarCpf("246813579");
const REF = { dataReferencia: "2026-11-26" };
const CASO_PARCELADO = [
  CPF_FICTICIO,
  "Fulano de Tal Exemplo",
  "Mão de obra Conserto da F 9000, Projeto São Exemplo",
  "R$ 5170,00",
  "Pagar 2000,00 27/11",
  "Pagar o restante 5170,00 04/12",
].join("\n");

test("parcelas, caso típico 1: total sozinho na linha, parcela e restante; o resto do texto não entra", () => {
  const l = extrairParcelas(CASO_PARCELADO, REF);
  assert.equal(l.palavra, true);
  assert.deepEqual(l.parcelas, [
    { valor: 2000, data: "2026-11-27", restante: false, semAno: true },
    { valor: 5170, data: "2026-12-04", restante: true, semAno: true },
  ]);
  assert.deepEqual(l.total, { valor: 5170, estrito: true });
  assert.deepEqual(l.sobra, []);
  assert.equal(l.duvida, null);
  assert.equal(l.jaPago, null);
  assert.equal(l.variosPedidos, false);
  assert.deepEqual(l.valoresDinheiro, [5170, 2000]);
  // lerPedidoTexto leva a mesma leitura; o que já existia não muda
  const r = lerPedidoTexto(CASO_PARCELADO, REF);
  assert.deepEqual(r.parcelamento, l);
  assert.deepEqual(r.valoresTexto, [5170, 2000]);
  assert.ok(r.avisos.includes("varios_valores"));
  // sem a data de referência, data sem ano não vira parcela (a linha fica duvidosa)
  const sem = extrairParcelas(CASO_PARCELADO);
  assert.deepEqual(sem.parcelas, []);
  assert.ok(sem.duvida);
});

test("palavra de parcelamento: entrada, restante, saldo, resto, resta, parcela, 1ª, em 2x, duas vezes", () => {
  for (const t of [
    "entrada R$ 100,00",
    "o restante R$ 100,00",
    "saldo R$ 100,00",
    "o resto R$ 100,00",
    "resta R$ 100,00",
    "parcela de R$ 100,00",
    "1ª de R$ 100,00",
    "R$ 200,00 em 2x",
    "R$ 200,00 em duas vezes",
    "R$ 200,00 em 2 vezes",
  ])
    assert.equal(extrairParcelas(t, REF).palavra, true, t);
  for (const t of ["Pagar R$ 100,00 dia 27/11", "Diária 20/11 R$ 150,00", "PIX R$ 150,00"])
    assert.equal(extrairParcelas(t, REF).palavra, false, t);
});

test("valor de parcela só com formato de dinheiro: NF, pedido, F 9000, placa e quantidade nunca são valor", () => {
  for (const t of [
    "Entrada: pagar NF 1520 dia 27/11",
    "Restante: pagar pedido 4521 dia 04/12",
    "Entrada da F 9000 dia 27/11",
    "Restante do frete ABC1D23 dia 28/11",
    "Restante 2 diárias 04/12",
    "Pagar entrada 2.000 dia 27/11",
    "Pagar o restante 3170 04/12",
  ]) {
    const l = extrairParcelas(t, REF);
    assert.deepEqual(l.parcelas, [], t);
    assert.ok(l.duvida, `${t}: linha duvidosa`);
    assert.deepEqual(l.valoresDinheiro, [], t);
  }
  // os formatos de dinheiro: R$, vírgula com 2 casas, mil, reais
  const ok = extrairParcelas(
    "Entrada R$ 1.000 dia 27/11\nParcela 2.000,00 dia 04/12\nSaldo 3 mil dia 10/12\nResto 400 reais dia 15/12",
    REF
  );
  assert.deepEqual(
    ok.parcelas.map((p) => p.valor),
    [1000, 2000, 3000, 400]
  );
  assert.equal(ok.duvida, null);
});

test("data de parcela: com ano, dia de 2 dígitos ou depois de dia/em/até/vence; fração e contagem nunca", () => {
  const datas = (t: string) => extrairParcelas(t, REF).parcelas.map((p) => p.data);
  assert.deepEqual(datas("Entrada R$ 100,00 27/11"), ["2026-11-27"]);
  assert.deepEqual(datas("Entrada R$ 100,00 dia 4/12"), ["2026-12-04"]);
  assert.deepEqual(datas("Entrada R$ 100,00 em 4/12"), ["2026-12-04"]);
  assert.deepEqual(datas("Entrada R$ 100,00 até 4/12"), ["2026-12-04"]);
  assert.deepEqual(datas("Entrada R$ 100,00 vence 4/12"), ["2026-12-04"]);
  assert.deepEqual(datas("Entrada R$ 100,00 4/12/2026"), ["2026-12-04"]);
  assert.deepEqual(datas("Entrada R$ 100,00 dia 4 de dezembro"), ["2026-12-04"]);
  // 1 dígito sem a palavra antes: não é data (a linha fica duvidosa)
  assert.deepEqual(datas("Entrada R$ 100,00 4/12"), []);
  // fração de medida: nunca é data, nem a linha fica sem conferir por causa dela
  for (const t of [
    "Eletroduto 3/4 R$ 250,00",
    "Luva 1/2 R$ 40,00",
    "Bucha 3/8 R$ 10,00",
    "Curva 5/8 R$ 12,00",
    "Cabo 1/2 pol R$ 30,00",
  ]) {
    const l = extrairParcelas(t, REF);
    assert.deepEqual(l.parcelas, [], t);
    assert.equal(l.duvida, null, t);
  }
  // contagem de parcela: nunca é data
  for (const t of [
    "Parcela: 2/3 R$ 500,00",
    "Parc. 2/3 R$ 500,00",
    "Parcela nº 2/3 R$ 500,00",
    "Parcela 2 de 3 R$ 500,00",
    "Parcela 1/3 R$ 500,00 dia 10/12",
  ]) {
    const l = extrairParcelas(t, REF);
    assert.ok(
      l.parcelas.every((p) => p.data === "2026-12-10"),
      `${t}: ${JSON.stringify(l.parcelas)}`
    );
  }
  // "Parcela 27/11" é data (o dia não pode ser contagem) e torna data as outras "Parcela dd/mm" do texto
  assert.deepEqual(
    datas("Total R$ 5.170,00\nParcela 27/11 R$ 2.000,00\nParcela 04/12 R$ 3.170,00"),
    ["2026-11-27", "2026-12-04"]
  );
  // hoje e amanhã contam a partir da data da mensagem
  assert.deepEqual(datas("Entrada R$ 2.000,00 hoje\nRestante R$ 3.170,00 amanhã"), [
    "2026-11-26",
    "2026-11-27",
  ]);
});

test("linha que diz que já foi pago não é parcela a pagar", () => {
  for (const t of [
    "Total R$ 3.000,00\nEntrada R$ 1.000,00 paga dia 20/11\nRestante R$ 2.000,00 dia 27/11",
    "Entrada R$ 2.000 dia 20/11 (já paga)\nRestante R$ 3.170,00 dia 04/12",
    "Já paguei R$ 1.000 dia 20/11\nRestante R$ 2.000,00 dia 27/11",
    "Entrada R$ 1.000,00 quitada\nRestante R$ 2.000,00 dia 27/11",
  ]) {
    const l = extrairParcelas(t, REF);
    assert.ok(l.jaPago, t);
    assert.ok(
      l.parcelas.every((p) => p.restante),
      `${t}: só o restante é parcela a pagar`
    );
  }
  // "a ser pago" não é pago
  assert.equal(
    extrairParcelas("Valor a ser pago R$ 300,00\nEntrada R$ 100,00 dia 27/11", REF).jaPago,
    null
  );
});

test("restante com data e sem valor; total numa linha e o valor na seguinte", () => {
  const l = extrairParcelas("R$ 5.170,00\nPagar 2000,00 27/11\nPagar o restante 04/12", REF);
  assert.deepEqual(l.parcelas, [
    { valor: 2000, data: "2026-11-27", restante: false, semAno: true },
    { valor: null, data: "2026-12-04", restante: true, semAno: true },
  ]);
  assert.deepEqual(l.total, { valor: 5170, estrito: true });
  const t2 = extrairParcelas(
    "Total:\n5.170,00\nPagar 2.000,00 27/11\nPagar o restante 3.710,00 04/12",
    REF
  );
  assert.deepEqual(t2.total, { valor: 5170, estrito: true });
  assert.equal(t2.parcelas.length, 2);
  const t3 = extrairParcelas(
    "Total:\n5170\nEntrada R$ 2.000,00 27/11\nRestante R$ 3.170,00 04/12",
    REF
  );
  assert.deepEqual(t3.total, { valor: 5170, estrito: true });
});

test("total: linha só com o valor ou com 'total' é estrito; com descrição é solto; dois totais diferentes sobram", () => {
  const solto = extrairParcelas(
    "Material R$ 3.000\nEntrada R$ 1.000 dia 27/11\nRestante R$ 1.500 dia 04/12",
    REF
  );
  assert.deepEqual(solto.total, { valor: 3000, estrito: false });
  const doServico = extrairParcelas(
    "Total do serviço R$ 3.000,00\nEntrada R$ 1.000,00 dia 27/11",
    REF
  );
  assert.deepEqual(doServico.total, { valor: 3000, estrito: true });
  const dois = extrairParcelas(
    "Material R$ 3.000\nTotal R$ 4.500\nEntrada R$ 1.000 dia 27/11",
    REF
  );
  assert.equal(dois.total, null);
  assert.deepEqual(dois.sobra, [3000, 4500]);
  // total mal escrito ("5 mil e 170"): a linha fica duvidosa, nunca vira 4.000
  const mil = extrairParcelas(
    "Total 5 mil e 170\nEntrada 2 mil dia 27/11\nRestante 3.170 dia 04/12",
    REF
  );
  assert.equal(mil.total, null);
  assert.ok(mil.duvida);
  // valores soltos numa linha sem data sobram
  const itens = extrairParcelas("Areia R$ 150, frete R$ 30\nEntrada R$ 100,00 dia 27/11", REF);
  assert.deepEqual(itens.sobra, [150, 30]);
});

test("dois pedidos no lote: cada mensagem com o seu total", () => {
  const l = extrairParcelas(
    "Mão de obra do eletricista\nTotal R$ 1.500,00\nEntrada R$ 500,00 dia 27/11\nRestante R$ 1.000,00 dia 04/12\n\nFrete do caminhão\nTotal R$ 350,00\nEntrada R$ 350,00 dia 28/11",
    REF
  );
  assert.equal(l.variosPedidos, true);
  // o mesmo pedido em duas mensagens (o total numa, as parcelas na outra) é um pedido só
  const um = extrairParcelas(
    "Mão de obra\nR$ 5.170,00\n\nPagar 2000,00 27/11\nPagar o restante 3170,00 04/12",
    REF
  );
  assert.equal(um.variosPedidos, false);
});

test("data da IA lida do texto: o ano que não está escrito no texto é ancorado na mensagem", () => {
  const ref = "2026-11-26";
  assert.equal(ancorarDataDaIA("2023-11-27", "Pagar 2000,00 27/11", ref), "2026-11-27");
  assert.equal(ancorarDataDaIA("2023-12-04", "pagar dia 4/12", ref), "2026-12-04");
  assert.equal(ancorarDataDaIA("2026-01-05", "vence 05/01", ref), "2027-01-05");
  // outros jeitos de escrever a data sem ano
  assert.equal(ancorarDataDaIA("2023-11-27", "pagar dia 27", ref), "2026-11-27");
  assert.equal(ancorarDataDaIA("2023-11-27", "pode ser no dia 27.11", ref), "2026-11-27");
  assert.equal(ancorarDataDaIA("2023-11-27", "pode ser no dia 27-11", ref), "2026-11-27");
  assert.equal(ancorarDataDaIA("2023-11-27", "pode ser dia 27 de novembro", ref), "2026-11-27");
  assert.equal(ancorarDataDaIA("2023-11-27", "sem data nenhuma", ref), "2026-11-27");
  // ano escrito no texto: a data da IA fica como veio
  assert.equal(ancorarDataDaIA("2023-11-27", "vence 27/11/2023", ref), "2023-11-27");
  assert.equal(ancorarDataDaIA("2023-11-27", "vence 27/11/23", ref), "2023-11-27");
  assert.equal(ancorarDataDaIA("2023-11-27", "27 de novembro de 2023", ref), "2023-11-27");
  assert.equal(ancorarDataDaIA("data-ruim", "27/11", ref), "data-ruim");
  assert.equal(ancorarDataDaIA("2023-11-27", "27/11", "ref-ruim"), "2023-11-27");
});

test("data da IA que no texto só existe como fração ou contagem", () => {
  assert.equal(dataDaIAEhFracaoOuContagem("2027-04-03", "Eletroduto 3/4 R$ 250,00"), true);
  assert.equal(dataDaIAEhFracaoOuContagem("2027-03-02", "Parcela: 2/3 R$ 500,00"), true);
  assert.equal(dataDaIAEhFracaoOuContagem("2027-03-02", "Parc. 2/3 R$ 500,00 vence 2/3"), false);
  assert.equal(dataDaIAEhFracaoOuContagem("2026-11-27", "pagar dia 27/11"), false);
  assert.equal(dataDaIAEhFracaoOuContagem("2026-11-26", "pagar hoje"), false);
});

test("CNPJ com pontuação trocada é chave e documento, nunca valor (02/12)", () => {
  const p = (a: string, b: string, c: string, d: string) =>
    `${CNPJ.slice(0, 2)}${a}${CNPJ.slice(2, 5)}${b}${CNPJ.slice(5, 8)}${c}${CNPJ.slice(8, 12)}${d}${CNPJ.slice(12)}`;
  for (const doc of [
    p(".", "-", "/", "-"),
    p(".", ".", "-", "/"),
    p("-", "-", "-", "-"),
    p(".", "/", "/", "."),
  ]) {
    const r = lerPedidoTexto(`2.890,00 pix ${doc} Oficina Exemplo`, {});
    assert.deepEqual(r.valoresTexto, [], doc);
    assert.deepEqual(
      r.chaves.map((c) => c.normalizada),
      [CNPJ],
      doc
    );
    assert.deepEqual(extrairDocumentos(`pix ${doc}`), [CNPJ], doc);
  }
});

test("número colado em traço, barra ou outro grupo depois do rótulo nunca é valor (documento digitado errado)", () => {
  // DV que não confere: não vira chave, e também não pode virar valor
  assert.deepEqual(extrairValores("pix 12.345-678/0001-00 Fulano"), []);
  assert.deepEqual(extrairValores("pix 12.345/678 Fulano"), []);
  assert.deepEqual(extrairValores("pix 12 345 678/0001-00"), []);
  assert.deepEqual(extrairValores("total 12.345-6"), []);
  // o que é valor continua valor
  assert.deepEqual(extrairValores("pix 12.345,00 - Fulano"), [1234500]);
  assert.deepEqual(extrairValores("pix 350 - obra"), [35000]);
  assert.deepEqual(extrairValores("pix de 500 dia 10"), [50000]);
  assert.deepEqual(extrairValores("valor 1.250 Fulano"), [125000]);
});

test("revisão 07/12: valor com centavos continua valor mesmo colado em documento, traço ou outro número", () => {
  assert.deepEqual(extrairValores("pix 1.500,00 123.456.789-00 Fulano"), [150000]);
  assert.deepEqual(extrairValores("Valor 350,50 100 sacos de cimento"), [35050]);
  assert.deepEqual(extrairValores("valor 1.500,00 001 ag 1234 cc 567-8"), [150000]);
  assert.deepEqual(extrairValores("Total 980,00-1"), [98000]);
});

test("conferência 07/12: o rótulo 'pix' nunca pula a chave nem a linha para pegar uma quantidade; '1k' não é R$ 1,00", () => {
  assert.deepEqual(extrairValores("Chave PIX: pix@exemplo.com.br\n100 sacos de cimento"), []);
  assert.deepEqual(extrairValores("Material da obra\nPIX pix@exemplo.com.br\n3 diárias"), []);
  assert.deepEqual(
    extrairValores(`Pagar orçamento em anexo\nPIX ${CNPJ}\n2.000 tijolos baianos`),
    []
  );
  assert.deepEqual(extrairValores(`PIX ${CNPJ} 100 sacos`), []);
  assert.deepEqual(extrairValores("Pagar 1k pro pedreiro"), []);
  assert.deepEqual(extrairValores("pix 2k pro pedreiro"), []);
  assert.deepEqual(extrairValores("Valor 350,5 100 sacos de cimento"), [35050]);
  // o que já era valor continua
  assert.deepEqual(extrairValores("pix 350 - obra"), [35000]);
  assert.deepEqual(extrairValores("Valor: 1.250,00"), [125000]);
  assert.deepEqual(extrairValores("valor 2 mil"), [200000]);
});

test("valores em dinheiro (07/12): só R$, reais, mil ou centavos; medida, quantidade e número solto não", () => {
  assert.deepEqual(extrairValoresDinheiro("Pagar R$ 1.250,00"), [125000]);
  // sem R$ nem rótulo, número com centavos pode ser medida ("cabo 2,50"): só a IA, conferida, lê
  assert.deepEqual(extrairValoresDinheiro("Material 1.200,00\nFrete 150,00"), []);
  assert.deepEqual(extrairValoresDinheiro("Cabo 2,50 para a obra"), []);
  assert.deepEqual(extrairValoresDinheiro("Pagar 2000,00 27/11"), [200000]);
  assert.deepEqual(extrairValoresDinheiro("Valor: 1.250,00"), [125000]);
  // "2 mil e 500" não é "2 mil" (nem R$ 2)
  assert.deepEqual(extrairValoresDinheiro("Pagar 2 mil e 500 pro pedreiro"), []);
  assert.deepEqual(extrairValoresDinheiro("Pagar R$ 2 mil e 500 pro pedreiro"), []);
  assert.deepEqual(extrairValoresDinheiro("350 reais"), [35000]);
  // "N mil" sem R$ pode ser quantidade ("os 3 mil blocos"): não é dinheiro explícito
  assert.deepEqual(extrairValoresDinheiro("valor 2 mil"), []);
  assert.deepEqual(extrairValoresDinheiro("R$ 2 mil"), [200000]);
  // uma casa decimal pode ser medida ("cabo 2,5"): só a IA, conferida, lê "350,5"
  assert.deepEqual(extrairValoresDinheiro("Valor 350,5 100 sacos"), []);
  assert.deepEqual(extrairValoresDinheiro("Porta 0,80 x 2,10"), []);
  assert.deepEqual(extrairValoresDinheiro("Frete 3,5 toneladas"), []);
  assert.deepEqual(extrairValoresDinheiro("Pagar 3 diárias do ajudante"), []);
  assert.deepEqual(extrairValoresDinheiro("pix 350 - obra"), []);
  assert.deepEqual(extrairValoresDinheiro("Pagar 2.000 tijolos"), []);
  assert.deepEqual(extrairValoresDinheiro("cabo PP 3 x 2,5mm 100 metros"), []);
  assert.deepEqual(extrairValoresDinheiro("Área de 150,00 m²"), []);
  assert.deepEqual(extrairValoresDinheiro("R$ 2,5k pro pedreiro"), []);
  assert.deepEqual(extrairValoresDinheiro(`PIX ${CNPJ} 100,00`), []);
  assert.deepEqual(extrairValoresDinheiro("50% de R$ 3.000,00"), [300000]);
});

test("revisão 07/12 (3ª): 'Pagar 2k' sem chave ainda é sinal de pedido (vai à IA)", () => {
  assert.equal(lerPedidoTexto("Pagar 2k pro pedreiro amanhã").sinal, true);
  assert.equal(lerPedidoTexto("Pagar R$ 1 500,00 pro Zé").sinal, true);
  assert.equal(lerPedidoTexto("bom dia pessoal").sinal, false);
});

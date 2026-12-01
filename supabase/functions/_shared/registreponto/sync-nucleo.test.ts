// node --test supabase/functions/_shared/registreponto/sync-nucleo.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  INTERVALO_MINIMO_MINUTOS,
  RESERVA_VENCE_MINUTOS,
  linhasDeVinculo,
  podeComecarRodada,
  chaveValida,
  emLotes,
  enderecoValido,
  escolherEnvio,
  montarItem,
  podeRodarAgora,
  resumoDoItem,
  sincronizarEmpresa,
  type FuncionarioSigo,
  type RespostaHttp,
} from "./sync-nucleo.ts";

// Dados sintéticos: CPFs de exemplo com dígitos verificadores válidos, sem relação com pessoas reais.
const CHAVE = "rps_" + "ab12".repeat(12);
const URL = "https://ponto.exemplo.test/functions/v1/rh-sync";
const CNPJ = "11.111.111/0001-11";

const func = (n: number, extra: Partial<FuncionarioSigo> = {}): FuncionarioSigo => ({
  id: `00000000-0000-4000-8000-00000000000${n}`,
  nome_completo: ["Pessoa Um", "Pessoa Dois", "Pessoa Três"][n - 1],
  cpf: ["529.982.247-25", "11144477735", "123.456.789-09"][n - 1],
  numero_registro: `10${n}`,
  pis: null,
  funcao_nome: "Eletricista",
  data_admissao: "2026-03-02",
  ativo: true,
  deleted_at: null,
  ...extra,
});

/** Simula o Registre Ponto: guarda as chamadas e responde o que o teste mandar. */
function ponto(
  responder: (corpo: any, n: number) => RespostaHttp | Promise<RespostaHttp>,
  sonda: (corpo: any) => RespostaHttp | Promise<RespostaHttp> = () => ({
    status: 200,
    corpo: { recebidos: 0, divergentes: 0, itens: [] },
  })
) {
  const chamadas: { url: string; cabecalhos: Record<string, string>; corpo: any }[] = [];
  const sondas: { url: string; cabecalhos: Record<string, string>; corpo: any }[] = [];
  return {
    chamadas,
    sondas,
    deps: {
      postar: async (url: string, cabecalhos: Record<string, string>, corpo: any) => {
        if (corpo?.funcionarios?.length === 0) {
          sondas.push({ url, cabecalhos, corpo });
          return sonda(corpo);
        }
        chamadas.push({ url, cabecalhos, corpo });
        return responder(corpo, chamadas.length);
      },
    },
  };
}
const aceitaTudo = (corpo: any): RespostaHttp => ({
  status: 200,
  corpo: {
    recebidos: corpo.funcionarios.length,
    itens: corpo.funcionarios.map((f: any, i: number) => ({
      id_externo: f.id_externo,
      resultado: "criado",
      funcionario_id: `ponto-${f.id_externo.slice(-1)}-${i}`,
    })),
  },
});

test("montarItem leva só o que o ponto usa e trata desligado e apagado como inativo", () => {
  assert.deepEqual(
    montarItem(func(1, { nome_completo: "  Pessoa   Um ", pis: "123.45678.90-1" })),
    {
      item: {
        id_externo: func(1).id,
        cpf: "52998224725",
        nome: "Pessoa Um",
        matricula: "101",
        pis: "12345678901",
        cargo: "Eletricista",
        data_admissao: "2026-03-02",
        ativo: true,
      },
    }
  );
  // campo vazio não vai: o ponto não apaga o que já tem
  assert.deepEqual(
    montarItem(func(2, { numero_registro: " ", funcao_nome: null, data_admissao: null })),
    { item: { id_externo: func(2).id, cpf: "11144477735", nome: "Pessoa Dois", ativo: true } }
  );
  assert.equal((montarItem(func(1, { ativo: false })) as any).item.ativo, false);
  assert.equal(
    (montarItem(func(1, { deleted_at: "2026-11-01T10:00:00Z" })) as any).item.ativo,
    false
  );
  assert.equal((montarItem(func(1, { ativo: null })) as any).item.ativo, true);
});

test("cadastro sem CPF válido ou sem nome não é enviado e diz o motivo", () => {
  assert.match((montarItem(func(1, { cpf: "111.111.111-11" })) as any).motivo, /CPF/);
  assert.match((montarItem(func(1, { cpf: "52998224726" })) as any).motivo, /CPF/);
  assert.match((montarItem(func(1, { cpf: null })) as any).motivo, /CPF/);
  assert.match((montarItem(func(1, { nome_completo: "  " })) as any).motivo, /nome/i);
});

test("chave e endereço são conferidos antes de qualquer chamada", () => {
  assert.equal(chaveValida(CHAVE), true);
  for (const ruim of [
    "",
    "rp_" + "a".repeat(48),
    "rps_curta",
    CHAVE.toUpperCase(),
    CHAVE + " ",
    null,
    42,
  ]) {
    assert.equal(chaveValida(ruim), false);
  }
  assert.equal(enderecoValido(URL), true);
  for (const ruim of [
    "http://ponto.exemplo.test/functions/v1/rh-sync",
    URL + "?x=1",
    "https://ponto.exemplo.test/",
    "",
  ]) {
    assert.equal(enderecoValido(ruim), false);
  }
});

test("o resumo do que foi enviado não guarda dado pessoal e não muda com a ordem dos campos", async () => {
  const { item } = montarItem(func(1)) as any;
  const resumo = await resumoDoItem(item);
  assert.match(resumo, /^[0-9a-f]{64}$/);
  assert.equal(await resumoDoItem({ ...item }), resumo);
  assert.equal(await resumoDoItem({ ativo: item.ativo, nome: item.nome, ...item }), resumo);
  assert.notEqual(await resumoDoItem({ ...item, nome: "Pessoa Um da Silva" }), resumo);
});

test("escolherEnvio manda o que é novo, o que mudou e o que deu problema da última vez", async () => {
  const resumoDe = async (f: FuncionarioSigo) => resumoDoItem((montarItem(f) as any).item);
  const r = await escolherEnvio(
    [
      func(1),
      func(2, { nome_completo: "Pessoa Dois Atualizada" }),
      func(3),
      func(1, { id: "sem-cpf", cpf: "" }),
    ],
    [
      { funcionario_id: func(2).id, resumo: await resumoDe(func(2)), resultado: "vinculado" },
      { funcionario_id: func(3).id, resumo: await resumoDe(func(3)), resultado: "inalterado" },
    ]
  );
  assert.deepEqual(
    r.enviar.map((e) => e.item.id_externo),
    [func(1).id, func(2).id]
  );
  assert.equal(r.iguais, 1);
  assert.deepEqual(
    r.semDados.map((s) => s.funcionario_id),
    ["sem-cpf"]
  );

  for (const resultado of ["erro", "ambiguo"]) {
    const de_novo = await escolherEnvio(
      [func(3)],
      [{ funcionario_id: func(3).id, resumo: await resumoDe(func(3)), resultado }]
    );
    assert.equal(de_novo.enviar.length, 1, `${resultado} é tentado de novo`);
  }
  const ignorado = await escolherEnvio(
    [func(3, { ativo: false })],
    [
      {
        funcionario_id: func(3).id,
        resumo: await resumoDe(func(3, { ativo: false })),
        resultado: "ignorado",
      },
    ]
  );
  assert.equal(
    ignorado.enviar.length,
    0,
    "desligado que o ponto ignorou não é reenviado sem mudança"
  );
});

test("CPF repetido no SIGO não vira ficha repetida nem desativa a pessoa errada no ponto", async () => {
  const resumoDe = async (f: FuncionarioSigo) => resumoDoItem((montarItem(f) as any).item);
  const mesmoCpf = (id: string, extra: Partial<FuncionarioSigo> = {}) => func(1, { id, ...extra });

  // Dois cadastros ATIVOS com o mesmo CPF: nenhum sai; o RH resolve no SIGO.
  const doisAtivos = await escolherEnvio([mesmoCpf("a"), mesmoCpf("b"), func(2)], []);
  assert.deepEqual(
    doisAtivos.enviar.map((e) => e.funcionario_id),
    [func(2).id]
  );
  assert.deepEqual(
    doisAtivos.semDados.map((s) => s.funcionario_id),
    ["a", "b"]
  );
  assert.match(doisAtivos.semDados[0].motivo, /CPF repetido/);

  // Cadastro antigo desligado ou apagado, nunca enviado, ao lado de um ativo: só o ativo sai.
  const comAntigo = await escolherEnvio(
    [
      mesmoCpf("antigo", { ativo: false }),
      mesmoCpf("apagado", { deleted_at: "2026-01-01T00:00:00Z" }),
      mesmoCpf("atual"),
    ],
    []
  );
  assert.deepEqual(
    comAntigo.enviar.map((e) => e.funcionario_id),
    ["atual"]
  );
  assert.deepEqual(comAntigo.semDados, []);

  // O desligado que JÁ foi enviado precisa sair, para o ponto desativar a ficha dele.
  const antigoAtivo = mesmoCpf("antigo");
  const recontratado = await escolherEnvio(
    [mesmoCpf("antigo", { ativo: false }), mesmoCpf("atual")],
    [{ funcionario_id: "antigo", resumo: await resumoDe(antigoAtivo), resultado: "vinculado" }]
  );
  assert.deepEqual(
    recontratado.enviar.map((e) => [e.funcionario_id, e.item.ativo]),
    [
      ["atual", true],
      ["antigo", false],
    ]
  );

  // Só cadastros desligados com o CPF, nenhum enviado ainda: nenhum sai (o ponto não tem o que fazer com eles).
  const soDesligados = await escolherEnvio(
    [mesmoCpf("d1", { ativo: false }), mesmoCpf("d2", { ativo: false })],
    []
  );
  assert.deepEqual(soDesligados.enviar, []);
  assert.deepEqual(soDesligados.semDados, []);
});

test("os ativos saem antes dos desligados", async () => {
  const jaFoi = (n: number) => ({
    funcionario_id: func(n).id,
    resumo: "antigo",
    resultado: "vinculado",
    registreponto_id: `ponto-${n}`,
  });
  const r = await escolherEnvio(
    [func(1, { ativo: false }), func(2), func(3, { ativo: false })],
    [jaFoi(1), jaFoi(3)]
  );
  assert.deepEqual(
    r.enviar.map((e) => e.item.ativo),
    [true, false, false]
  );
});

test("desligado ou apagado que nunca foi ao ponto não sai nem vira aviso; o que já foi sai para ser desativado", async () => {
  const jaFoi = {
    funcionario_id: func(1).id,
    resumo: "antigo",
    resultado: "criado",
    registreponto_id: "ponto-1",
  };
  const r = await escolherEnvio(
    [
      func(1, { ativo: false }),
      func(2, { ativo: false }),
      func(3, { deleted_at: "2026-01-01T00:00:00Z" }),
      func(1, { id: "sem-cpf-desligado", cpf: "", ativo: false }),
      func(1, { id: "sem-cpf-apagado", cpf: "123", deleted_at: "2026-01-01T00:00:00Z" }),
      func(1, { id: "sem-nome-ativo", nome_completo: " " }),
    ],
    [jaFoi]
  );
  assert.deepEqual(
    r.enviar.map((e) => [e.funcionario_id, e.item.ativo]),
    [[func(1).id, false]]
  );
  assert.deepEqual(
    r.semDados.map((s) => s.funcionario_id),
    ["sem-nome-ativo"]
  );
});

test("desligado que já foi ao ponto e perdeu o CPF continua aparecendo como aviso", async () => {
  const r = await escolherEnvio(
    [func(2, { cpf: "", ativo: false })],
    [
      {
        funcionario_id: func(2).id,
        resumo: "antigo",
        resultado: "vinculado",
        registreponto_id: "ponto-2",
      },
    ]
  );
  assert.deepEqual(r.enviar, []);
  assert.deepEqual(
    r.semDados.map((s) => s.funcionario_id),
    [func(2).id]
  );
});

test("cadastro que já foi ao ponto continua 'já enviado' mesmo quando a última rodada só o marcou como aviso", async () => {
  // A foi ao ponto; depois o RH criou B com o mesmo CPF e uma rodada marcou os dois como aviso; agora o RH desativou A.
  const r = await escolherEnvio(
    [func(1, { id: "A", ativo: false }), func(1, { id: "B" })],
    [{ funcionario_id: "A", resumo: "", resultado: "sem_dados", registreponto_id: "ponto-A" }]
  );
  assert.deepEqual(
    r.enviar.map((e) => [e.funcionario_id, e.item.ativo]),
    [
      ["B", true],
      ["A", false],
    ]
  );
  // Já o aviso de quem nunca foi ao ponto não conta como envio anterior.
  const nunca = await escolherEnvio(
    [func(1, { id: "C", ativo: false })],
    [{ funcionario_id: "C", resumo: "", resultado: "sem_dados", registreponto_id: null }]
  );
  assert.deepEqual(nunca.enviar, []);
});

test("divergência de status é tentada de novo a cada rodada e contada à parte", async () => {
  const resumo = await resumoDoItem((montarItem(func(1)) as any).item);
  const r = await escolherEnvio(
    [func(1)],
    [{ funcionario_id: func(1).id, resumo, resultado: "divergente", registreponto_id: null }]
  );
  assert.equal(r.enviar.length, 1);
  const { deps } = ponto((corpo) => ({
    status: 200,
    corpo: {
      itens: [
        {
          id_externo: corpo.funcionarios[0].id_externo,
          resultado: "divergente",
          mensagem: "Desligado no Registre Ponto (matrícula 7) e ativo no SIGO",
        },
      ],
    },
  }));
  const s = await sincronizarEmpresa(
    { url: URL, chave: CHAVE, cnpj: CNPJ, funcionarios: [func(1)], anteriores: [] },
    deps
  );
  assert.equal(s.contagens.divergentes, 1);
  assert.deepEqual(
    s.vinculos.map((v) => [v.resultado, v.registreponto_id, v.mensagem]),
    [["divergente", null, "Desligado no Registre Ponto (matrícula 7) e ativo no SIGO"]]
  );
});

test("linhasDeVinculo: toda linha leva o id da ficha (o que voltou ou o já gravado), para o upsert em lote não apagar", () => {
  const ID_NOVO = "11111111-1111-4111-8111-111111111111";
  const ID_GRAVADO = "22222222-2222-4222-8222-222222222222";
  const linhas = linhasDeVinculo(
    [
      {
        funcionario_id: "a",
        registreponto_id: ID_NOVO,
        resumo: "r1",
        resultado: "criado",
        mensagem: null,
      },
      {
        funcionario_id: "b",
        registreponto_id: null,
        resumo: "",
        resultado: "erro",
        mensagem: "falhou",
      },
      {
        funcionario_id: "c",
        registreponto_id: "nao-e-uuid",
        resumo: "r3",
        resultado: "atualizado",
        mensagem: null,
      },
      {
        funcionario_id: "d",
        registreponto_id: null,
        resumo: "r4",
        resultado: "divergente",
        mensagem: "m",
      },
    ],
    [
      { funcionario_id: "b", resumo: "x", resultado: "vinculado", registreponto_id: ID_GRAVADO },
      { funcionario_id: "c", resumo: "x", resultado: "vinculado", registreponto_id: ID_GRAVADO },
    ],
    "empresa-1",
    "2026-11-30T12:00:00.000Z"
  );
  assert.deepEqual(
    linhas.map((l) => [l.funcionario_id, l.registreponto_id]),
    [
      ["a", ID_NOVO],
      ["b", ID_GRAVADO],
      ["c", ID_GRAVADO],
      ["d", null],
    ]
  );
  for (const l of linhas) {
    assert.ok("registreponto_id" in l);
    assert.equal(l.empresa_id, "empresa-1");
    assert.equal(l.enviado_em, "2026-11-30T12:00:00.000Z");
  }
  assert.deepEqual(Object.keys(linhas[0]).sort(), [
    "empresa_id",
    "enviado_em",
    "funcionario_id",
    "mensagem",
    "registreponto_id",
    "resultado",
    "resumo",
  ]);
});

test("emLotes fatia sem perder nem repetir", () => {
  assert.deepEqual(emLotes([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  assert.deepEqual(emLotes([], 2), []);
});

test("sincronizarEmpresa envia em lotes, com a chave no cabeçalho, e devolve o que gravar", async () => {
  const { deps, chamadas } = ponto(aceitaTudo);
  const r = await sincronizarEmpresa(
    {
      url: URL,
      chave: CHAVE,
      cnpj: CNPJ,
      funcionarios: [func(1), func(2), func(3)],
      anteriores: [],
      tamanhoDoLote: 2,
    },
    deps
  );
  assert.equal(r.ok, true);
  assert.equal(chamadas.length, 2);
  assert.equal(chamadas[0].url, `${URL}?acao=funcionarios`);
  assert.deepEqual(chamadas[0].cabecalhos, {
    "Content-Type": "application/json",
    "x-api-key": CHAVE,
  });
  assert.equal(chamadas[0].corpo.cnpj, CNPJ);
  assert.deepEqual(
    chamadas.map((c) => c.corpo.funcionarios.length),
    [2, 1]
  );
  assert.equal(r.contagens.enviados, 3);
  assert.equal(r.contagens.criados, 3);
  assert.deepEqual(
    r.vinculos.map((v) => [v.funcionario_id, v.resultado, typeof v.registreponto_id]),
    [
      [func(1).id, "criado", "string"],
      [func(2).id, "criado", "string"],
      [func(3).id, "criado", "string"],
    ]
  );
  for (const v of r.vinculos) assert.match(v.resumo, /^[0-9a-f]{64}$/);
});

test("nada mudou: nenhuma chamada sai", async () => {
  const { deps, chamadas } = ponto(aceitaTudo);
  const resumo = await resumoDoItem((montarItem(func(1)) as any).item);
  const r = await sincronizarEmpresa(
    {
      url: URL,
      chave: CHAVE,
      cnpj: CNPJ,
      funcionarios: [func(1)],
      anteriores: [{ funcionario_id: func(1).id, resumo, resultado: "criado" }],
    },
    deps
  );
  assert.equal(r.ok, true);
  assert.equal(chamadas.length, 0);
  assert.deepEqual([r.contagens.enviados, r.contagens.iguais, r.vinculos.length], [0, 1, 0]);
});

test("problema de um funcionário fica registrado com a mensagem do ponto; quem sumiu da resposta vira erro", async () => {
  const { deps } = ponto((corpo) => ({
    status: 200,
    corpo: {
      itens: [
        {
          id_externo: corpo.funcionarios[0].id_externo,
          resultado: "ambiguo",
          mensagem: "Há mais de uma ficha com este CPF",
        },
        {
          id_externo: corpo.funcionarios[1].id_externo,
          resultado: "vinculado",
          funcionario_id: "ponto-2",
        },
      ],
    },
  }));
  const r = await sincronizarEmpresa(
    {
      url: URL,
      chave: CHAVE,
      cnpj: CNPJ,
      funcionarios: [func(1), func(2), func(3)],
      anteriores: [],
    },
    deps
  );
  assert.equal(r.ok, true);
  assert.deepEqual(
    r.vinculos.map((v) => [v.resultado, v.registreponto_id, v.mensagem]),
    [
      ["ambiguo", null, "Há mais de uma ficha com este CPF"],
      ["vinculado", "ponto-2", null],
      ["erro", null, "O Registre Ponto não respondeu sobre este funcionário"],
    ]
  );
  assert.deepEqual([r.contagens.ambiguos, r.contagens.vinculados, r.contagens.erros], [1, 1, 1]);
});

test("chave recusada, CNPJ diferente, erro do ponto e queda de rede param o envio com mensagem clara", async () => {
  const casos: [RespostaHttp | Error, RegExp][] = [
    [
      { status: 401, corpo: { error: "Chave inválida ou integração desligada" } },
      /chave.*recusada/i,
    ],
    [
      { status: 409, corpo: { error: "CNPJ não confere com a empresa desta chave" } },
      /CNPJ não confere/,
    ],
    [{ status: 500, corpo: { error: "Não foi possível sincronizar agora." } }, /HTTP 500/],
    [{ status: 200, corpo: "<html>resposta estranha</html>" }, /resposta inesperada/i],
    [new Error("connect ECONNREFUSED 10.0.0.1:443"), /Não foi possível falar com o Registre Ponto/],
    [{ status: 400, corpo: { error: "JSON inválido" } }, /HTTP 400/],
    [{ status: 413, corpo: { error: "Corpo acima de 1 MB" } }, /HTTP 413/],
  ];
  for (const [resposta, esperado] of casos) {
    const { deps, chamadas } = ponto((corpo, n) => {
      if (n === 1) return aceitaTudo(corpo);
      if (resposta instanceof Error) throw resposta;
      return resposta;
    });
    const r = await sincronizarEmpresa(
      {
        url: URL,
        chave: CHAVE,
        cnpj: CNPJ,
        funcionarios: [func(1), func(2), func(3)],
        anteriores: [],
        tamanhoDoLote: 1,
      },
      deps
    );
    assert.equal(r.ok, false);
    assert.match(r.erro ?? "", esperado);
    assert.ok(!(r.erro ?? "").includes("10.0.0.1"), "detalhe de rede não vai para a tela");
    assert.equal(chamadas.length, 2, "para no lote que falhou");
    const incerta =
      !(resposta instanceof Error) && [400, 401, 409, 413].includes(resposta.status) ? false : true;
    if (incerta) {
      // o ponto pode ter gravado: o lote fica marcado como erro (conta como "já foi" e é reenviado)
      assert.deepEqual(
        r.vinculos.map((v) => [v.resultado, v.resumo]),
        [
          ["criado", r.vinculos[0].resumo],
          ["erro", ""],
        ]
      );
      assert.match(r.vinculos[1].mensagem ?? "", /não confirmou/i);
    } else {
      assert.equal(
        r.vinculos.length,
        1,
        "o ponto recusou o lote inteiro: nada a marcar além do lote aceito antes"
      );
    }
  }
});

test("antes de mandar qualquer funcionário, confere se o ponto já tem a versão que protege o status", async () => {
  const antigo = ponto(aceitaTudo, () => ({ status: 200, corpo: { recebidos: 0, itens: [] } }));
  const r = await sincronizarEmpresa(
    { url: URL, chave: CHAVE, cnpj: CNPJ, funcionarios: [func(1)], anteriores: [] },
    antigo.deps
  );
  assert.equal(r.ok, false);
  assert.match(r.erro ?? "", /precisa ser atualizado/i);
  assert.equal(antigo.sondas.length, 1);
  assert.deepEqual(antigo.sondas[0].corpo, { cnpj: CNPJ, funcionarios: [] });
  assert.equal(antigo.chamadas.length, 0, "nenhum funcionário sai para um ponto desatualizado");

  const recusa = ponto(aceitaTudo, () => ({ status: 401, corpo: { error: "Chave inválida" } }));
  const r2 = await sincronizarEmpresa(
    { url: URL, chave: CHAVE, cnpj: CNPJ, funcionarios: [func(1)], anteriores: [] },
    recusa.deps
  );
  assert.match(r2.erro ?? "", /chave foi recusada/i);
  assert.equal(recusa.chamadas.length, 0);

  const atual = ponto(aceitaTudo);
  const r3 = await sincronizarEmpresa(
    { url: URL, chave: CHAVE, cnpj: CNPJ, funcionarios: [func(1)], anteriores: [] },
    atual.deps
  );
  assert.equal(r3.ok, true);
  assert.deepEqual([atual.sondas.length, atual.chamadas.length], [1, 1]);
});

test("sem nada a enviar, nem a sonda sai", async () => {
  const resumo = await resumoDoItem((montarItem(func(1)) as any).item);
  const { deps, chamadas, sondas } = ponto(aceitaTudo);
  const r = await sincronizarEmpresa(
    {
      url: URL,
      chave: CHAVE,
      cnpj: CNPJ,
      funcionarios: [func(1)],
      anteriores: [{ funcionario_id: func(1).id, resumo, resultado: "criado" }],
    },
    deps
  );
  assert.equal(r.ok, true);
  assert.deepEqual([sondas.length, chamadas.length], [0, 0]);
});

test("configuração inválida não sai do lugar", async () => {
  const { deps, chamadas } = ponto(aceitaTudo);
  const base = { url: URL, chave: CHAVE, cnpj: CNPJ, funcionarios: [func(1)], anteriores: [] };
  for (const [entrada, esperado] of [
    [{ ...base, chave: "rps_errada" }, /chave/i],
    [{ ...base, url: "http://inseguro.test/functions/v1/rh-sync" }, /endereço/i],
    [{ ...base, cnpj: " " }, /CNPJ/],
  ] as const) {
    const r = await sincronizarEmpresa(entrada, deps);
    assert.equal(r.ok, false);
    assert.match(r.erro ?? "", esperado);
  }
  assert.equal(chamadas.length, 0);
});

test("o agendamento respeita um intervalo mínimo por empresa", () => {
  const agora = new Date("2026-11-24T12:00:00Z");
  assert.equal(podeRodarAgora(null, agora), true);
  assert.equal(
    podeRodarAgora(
      new Date(agora.getTime() - (INTERVALO_MINIMO_MINUTOS + 1) * 60_000).toISOString(),
      agora
    ),
    true
  );
  assert.equal(podeRodarAgora(new Date(agora.getTime() - 60_000).toISOString(), agora), false);
  assert.equal(podeRodarAgora("data ruim", agora), true);
});

test("uma rodada só começa quando a anterior terminou (ou a reserva venceu) e o intervalo passou", () => {
  const agora = new Date("2026-11-30T12:00:00Z");
  const ha = (min: number) => new Date(agora.getTime() - min * 60_000).toISOString();
  // nunca rodou
  assert.equal(podeComecarRodada({ iniciada: null, concluida: null }, agora, 1), true);
  // terminou há tempo
  assert.equal(podeComecarRodada({ iniciada: ha(5), concluida: ha(4) }, agora, 1), true);
  // terminou, mas começou há menos que o intervalo
  assert.equal(podeComecarRodada({ iniciada: ha(0.5), concluida: ha(0.2) }, agora, 1), false);
  // ainda rodando (começou há 2 min e não terminou): o botão de 1 minuto não entra junto
  assert.equal(podeComecarRodada({ iniciada: ha(2), concluida: ha(20) }, agora, 1), false);
  assert.equal(podeComecarRodada({ iniciada: ha(2), concluida: null }, agora, 1), false);
  // a rodada morreu no meio: depois do vencimento a reserva é liberada
  assert.equal(
    podeComecarRodada({ iniciada: ha(RESERVA_VENCE_MINUTOS + 1), concluida: null }, agora, 1),
    true
  );
  // agendamento: 10 minutos
  assert.equal(
    podeComecarRodada({ iniciada: ha(9), concluida: ha(8) }, agora, INTERVALO_MINIMO_MINUTOS),
    false
  );
  assert.equal(
    podeComecarRodada({ iniciada: ha(11), concluida: ha(10.5) }, agora, INTERVALO_MINIMO_MINUTOS),
    true
  );
  // data ruim não trava a empresa para sempre
  assert.equal(podeComecarRodada({ iniciada: "data ruim", concluida: null }, agora, 1), true);
});

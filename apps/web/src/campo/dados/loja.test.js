import { beforeEach, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { setImmediate } from "node:timers";
import {
  caminhaoAgora,
  celularVale,
  contextoDe,
  criarLoja,
  linkDe,
  pessoaDe,
  semCaminhoes,
  vistoDe,
} from "./loja.js";
import { faltaEnviar } from "../nucleo/fila.js";
import { mesmoNome } from "../nucleo/pessoa.js";
import { telaDoTrabalho } from "../nucleo/telas.js";
import { primeiroNome } from "../nucleo/textos.js";
import { bancoNaMemoria } from "../nucleo/testes/banco-na-memoria.js";
import {
  caminhao,
  cpfDe,
  FERRAMENTAS,
  idDe,
  lerGuia,
  lerModelo,
  naEquipe,
  PESSOAS,
  sorteio,
} from "../nucleo/testes/passeio.js";

const modelo = lerModelo();
const LINK = "0123456789abcdef0123456789abcdef";
const OUTRO_LINK = "f".repeat(32);
const { ana, beto, caio } = PESSOAS;
const FORA = { nome: "Davi de Fora", cpf: cpfDe(77) };
const CAMINHAO = caminhao().id;
const SEGUNDO = "00000000-0000-4000-8000-00000000ca02";
const [CONES, , ALICATE] = FERRAMENTAS.itens;
const falha = (status, codigo = null, dados = {}) => ({
  ok: false,
  status,
  codigo,
  dados: { codigo, ...dados },
});

/** Um servidor de mentira que responde como a função; `fora` = sem sinal. */
function servidorDeMentira() {
  const s = {
    fora: false,
    caiu: null,
    link: LINK,
    pedidos: [],
    entradas: [],
    recebidos: [],
    enviadas: [], // as fotos que o celular mandou
    base: {
      modelo,
      gestor: { id: "g1", nome: "Gil Gestor", telefone: "34900000001" },
      substituto: null,
      ferramentas: { foto: "ruins", itens: [{ ...CONES, foto: null }] },
      caminhoes: [caminhao()],
    },
    responder: {},
  };
  const acao =
    (nome, fazer) =>
    async (...args) => {
      s.pedidos.push(nome);
      if (nome === "entrar") s.entradas.push({ segredo: args[0], ...args[1] });
      if (s.fora) return falha(0);
      if (s.responder[nome]) return s.responder[nome](...args);
      return fazer(...args);
    };
  const certo = (dados) => ({ ok: true, dados: structuredClone(dados) });
  const recusa = (motivo, mais) => falha(403, "ENTRADA", { motivo, ...mais });
  return Object.assign(s, {
    entrar: acao("entrar", (_, { link, nome, cpf, sou_eu }) => {
      const p = Object.values(PESSOAS).find((x) => x.cpf === cpf);
      if (link !== s.link) return recusa("nao_existe");
      if (!p) return recusa("nao_achei");
      if (!sou_eu && !mesmoNome(nome, p.nome))
        return recusa("nome", { nome: primeiroNome(p.nome) });
      s.caiu = null;
      return certo({ pessoa: { id: p.id, nome: p.nome }, base: s.base });
    }),
    baixar: acao("baixar", () =>
      s.caiu ? falha(401, "CELULAR_CAIU", { motivo: s.caiu }) : certo({ base: s.base })
    ),
    enviar: acao("enviar", (segredo, registros) => {
      s.recebidos.push(...registros.map((r) => ({ ...r, segredo })));
      const registrosOk = registros.map((r) => ({ id: r.id, ok: true }));
      return certo(
        s.caiu
          ? { registros: registrosOk, caiu: s.caiu }
          : { registros: registrosOk, caminhoes: [] }
      );
    }),
    arquivo: acao("arquivo", (segredo, a) => {
      s.enviadas.push(a.id);
      return certo({});
    }),
    situacao: acao("situacao", (_, id) =>
      certo({ caminhao: s.base.caminhoes.find((c) => c.id === id) })
    ),
    lerFoto: acao("lerFoto", (_, bytes, tipo) => certo({ numero: tipo === "km" ? 45111 : 108.4 })),
    fotos: acao("fotos", (_, ids) =>
      certo({ fotos: ids.map((id) => ({ id, url: `foto/${id}` })) })
    ),
    buscarFoto: acao("buscarFoto", (url) => ({ status: 200, foto: url })),
  });
}

let banco;
let servidor;
let hora;
let agendados;
let loja;

function abrir({ semente = 3 } = {}) {
  const aleatorio = sorteio(semente);
  agendados = [];
  loja = criarLoja({
    banco,
    servidor,
    novoId: () => idDe(aleatorio),
    novoSegredo: () => `segredo-${Math.floor(aleatorio() * 1e9)}`,
    prepararFoto: async (f) => new TextEncoder().encode(f).buffer,
    descricao: "Android de teste",
    agora: () => new Date(hora),
    conectado: () => !servidor.fora,
    depois: (fazer, ms) => agendados.push({ fazer, ms }),
  });
  return loja;
}

/** Celular novo, sem nada guardado. */
function zerar() {
  hora = "2026-03-02T10:00:00.000Z";
  banco = bancoNaMemoria();
  servidor = servidorDeMentira();
  abrir();
}

const e = () => loja.estado();
const quem = () => pessoaDe(e(), hora);
const onde = () => caminhaoAgora(e(), hora)?.id ?? null;
const digitou = ({ nome, cpf }, mais = {}) => loja.identificar({ nome, cpf, ...mais });
const tipos = () => servidor.recebidos.map((r) => r.tipo);

const foto = async () => {
  const bytes = new TextEncoder().encode(`foto ${Math.random()}`);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  return loja.guardarArquivo({ bytes: bytes.buffer, mime: "image/jpeg", sha256 });
};
const tela = () => {
  const r = e().rascunhos.find((x) => x.id === e().rota.id);
  return telaDoTrabalho(
    r,
    contextoDe(e(), r, { agora: hora, novoId: () => "x", online: !servidor.fora })
  );
};
/** Espera os envios que ficaram correndo por trás. */
const assentar = async () => {
  for (let n = 0; n < 60; n += 1) await new Promise((r) => setImmediate(r));
};
/** A vistoria de uma ferramenta só, sem foto. */
async function vistoriar() {
  await loja.comecar("ferramentas");
  await loja.tocar({ tipo: "bom" });
  await loja.tocar({ tipo: "acabar" });
}
/** Responde até a tela com este id. */
async function ate(id) {
  for (let n = 0; n < 80 && tela().id !== id; n += 1) {
    const t = tela();
    if (t.tipo === "foto") await loja.tocar({ tipo: "foto", arquivo: await foto() });
    else if (t.tipo === "olhar") await loja.tocar({ tipo: "bom", foto: await foto() });
    else if (t.tipo === "lendo")
      await loja.tocar({ tipo: "numero_lido", numero: await loja.lerFoto(t.arquivo, t.ler) });
    else if (t.tipo === "numeros") await loja.tocar({ tipo: "numero_digitado", numero: 45010 });
    else if (t.tipo === "recado") await loja.tocar({ tipo: "visto" });
    else if (["mais", "abasteceu"].includes(t.id)) await loja.tocar({ tipo: "nao" });
    else await loja.tocar(t.botoes.at(-1).acao);
  }
  expect(tela().id).toBe(id);
}
const avisarFreio = async () => {
  await ate("item:freio");
  await loja.tocar({ tipo: "ruim" });
  await loja.tocar({ tipo: "foto", arquivo: await foto() });
  await loja.tocar({ tipo: "escolher", valor: "Não segura" });
  await loja.tocar({ tipo: "nao" });
};

beforeEach(async () => {
  zerar();
  await loja.iniciar({ link: LINK });
  await digitou(ana);
  await loja.escolherCaminhao(CAMINHAO);
});

describe("a primeira vez do celular", () => {
  beforeEach(async () => {
    zerar();
    await loja.iniciar({ link: LINK });
  });

  it("nome e CPF entram pelo link da equipe; depois vem a placa", async () => {
    expect([celularVale(e()), linkDe(e()), quem()]).toEqual([false, LINK, null]);
    expect(await digitou({ nome: "ana", cpf: ana.cpf })).toEqual({ ok: true });
    expect(e().rota).toEqual({ nome: "boas_vindas" });
    expect(quem()).toEqual(ana); // o nome é o do cadastro, e não o que foi digitado
    expect(onde()).toBeNull();
    await loja.escolherCaminhao(CAMINHAO);
    expect(onde()).toBe(CAMINHAO);
  });

  it("guarda o segredo antes de pedir: a resposta perdida se repete com o mesmo segredo", async () => {
    servidor.responder.entrar = async () => falha(0);
    expect(await digitou(ana)).toMatchObject({ ok: false, motivo: "sem_sinal" });
    abrir({ semente: 9 }); // fechou e abriu de novo
    await loja.iniciar({ link: LINK });
    await digitou(ana);
    delete servidor.responder.entrar;
    expect(await digitou(ana)).toEqual({ ok: true });
    const segredos = servidor.entradas.map((x) => x.segredo);
    expect(segredos).toHaveLength(3);
    expect(new Set(segredos).size).toBe(1);
    expect(e()).toMatchObject({ entrada: null, celular: { segredo: segredos[0], link: LINK } });
  });

  it("CPF de outra pessoa: o servidor diz o primeiro nome, e ela confirma", async () => {
    expect(await digitou({ nome: "Zuleica", cpf: ana.cpf })).toEqual({
      ok: false,
      motivo: "nome",
      nome: "Ana",
    });
    expect(celularVale(e())).toBe(false);
    expect(await digitou({ nome: "Zuleica", cpf: ana.cpf }, { sou_eu: true })).toEqual({
      ok: true,
    });
    expect(quem()).toEqual(ana);
  });

  it.each([
    [() => digitou(FORA), "nao_achei"],
    [() => ((servidor.fora = true), digitou(ana)), "sem_sinal"],
    [
      () => ((servidor.responder.entrar = async () => falha(429, "LIMITE")), digitou(ana)),
      "limite",
    ],
    [
      () => ((servidor.responder.entrar = async () => falha(503, "TENTE")), digitou(ana)),
      "sem_sinal",
    ],
  ])("não entrou: diz por quê, e o link continua valendo (%#)", async (tentar, motivo) => {
    expect(await tentar()).toMatchObject({ ok: false, motivo });
    expect([celularVale(e()), linkDe(e()), e().entrando]).toEqual([false, LINK, false]);
  });

  it("link que não vale mais sai da frente, mesmo que o ícone abra sempre com ele", async () => {
    servidor.link = OUTRO_LINK;
    expect(await digitou(ana)).toMatchObject({ ok: false, motivo: "nao_existe" });
    expect(linkDe(e())).toBeNull();
    abrir({ semente: 5 });
    await loja.iniciar({ link: LINK });
    expect(linkDe(e())).toBeNull();
    await loja.abrirCodigo({ link: OUTRO_LINK }); // leu o código no escritório
    expect(await digitou(ana)).toEqual({ ok: true });
    abrir({ semente: 6 });
    await loja.iniciar({ link: LINK });
    expect(linkDe(e())).toBe(OUTRO_LINK);
  });
});

describe("quem está com o celular", () => {
  it("sem internet: o CPF e a equipe que já está aqui bastam", async () => {
    servidor.fora = true;
    expect(await digitou({ nome: "caio", cpf: caio.cpf })).toEqual({ ok: true });
    expect(quem()).toEqual(caio);
    expect(servidor.entradas).toHaveLength(1);
  });

  it("nome de um e CPF de outro: pergunta quem é antes de seguir", async () => {
    const dito = { nome: "Zuleica", cpf: beto.cpf };
    const { pessoas, ...r } = await digitou(dito);
    expect(r).toEqual({ ok: false, motivo: "nome" });
    expect(pessoas.map((p) => p.nome)).toEqual(["Beto Operador"]);
    expect(quem()).toEqual(ana);
    await digitou(dito, { sou: pessoas[0] });
    expect(quem()).toEqual(beto);
    await digitou(dito, { sou: null }); // não é nenhum deles
    expect(quem()).toEqual({ id: null, ...dito });
  });

  it("fora da lista também confere: vai o nome e o CPF que digitou", async () => {
    await digitou(FORA);
    await loja.escolherCaminhao(CAMINHAO);
    await vistoriar();
    await assentar();
    expect(servidor.recebidos[0].dados.feito_por).toEqual({ id: null, ...FORA });
  });

  it("outra pessoa: a placa é perguntada de novo; a mesma, não", async () => {
    await digitou(ana);
    expect(onde()).toBe(CAMINHAO);
    await digitou(beto);
    expect(onde()).toBeNull();
  });

  it("cada um continua o seu: o rascunho é de quem começou", async () => {
    await loja.comecar("motorista");
    const deAna = e().rota.id;
    await digitou(beto);
    await loja.escolherCaminhao(CAMINHAO);
    await loja.comecar("motorista");
    expect(e().rota.id).not.toBe(deAna);
    await digitou(ana);
    await loja.escolherCaminhao(CAMINHAO);
    await loja.comecar("motorista");
    expect(e().rota.id).toBe(deAna);
    expect(e().rascunhos).toHaveLength(2);
  });

  it("no dia seguinte pergunta de novo quem é e a placa", async () => {
    hora = "2026-03-03T10:00:00.000Z";
    abrir({ semente: 4 });
    await loja.iniciar({ link: LINK });
    expect([celularVale(e()), quem(), onde()]).toEqual([true, null, null]);
  });

  it("dois toques seguidos respondem uma pergunta só", async () => {
    await loja.comecar("motorista");
    await loja.tocar({ tipo: "sim" });
    const antes = tela().progresso.n;
    await Promise.all([loja.tocar({ tipo: "bom" }), loja.tocar({ tipo: "bom" })]);
    expect(tela().progresso.n).toBe(antes + 1);
  });
});

describe("link novo num celular que já funciona", () => {
  const abrirCom = async (link) => {
    abrir({ semente: 8 });
    await loja.iniciar({ link });
    await assentar();
  };

  it("da mesma empresa: troca por trás, com o mesmo segredo, sem tirar a pessoa da pergunta", async () => {
    await loja.comecar("motorista");
    await ate("item:freio");
    const { segredo } = e().celular;
    servidor.link = OUTRO_LINK;
    await abrirCom(OUTRO_LINK);
    expect(e().celular).toEqual({ segredo, link: OUTRO_LINK, caiu: null });
    expect(tela().id).toBe("item:freio");
    expect([quem().id, onde()]).toEqual([ana.id, CAMINHAO]);
    expect(linkDe({ ...e(), link: null })).toBe(OUTRO_LINK);
  });

  it("de outra empresa: o que estava aberto vai com o segredo antigo", async () => {
    await loja.comecar("motorista");
    await ate("item:freio");
    const { segredo } = e().celular;
    servidor.link = OUTRO_LINK;
    const certo = servidor.entrar;
    servidor.entrar = async (s, ...a) =>
      s === segredo ? falha(403, "ENTRADA", { motivo: "de_novo" }) : certo(s, ...a);
    await abrirCom(OUTRO_LINK);
    expect(e().celular.segredo).not.toBe(segredo);
    expect(e().rota).toEqual({ nome: "inicio" });
    expect(servidor.recebidos).toEqual([
      expect.objectContaining({
        segredo,
        dados: expect.objectContaining({ terminado: false, feito_por: ana }),
      }),
    ]);
  });

  it("que não vale, ou sem internet: segue tudo como estava", async () => {
    await abrirCom(OUTRO_LINK);
    expect(e()).toMatchObject({ celular: { link: LINK, caiu: null }, links_velhos: [OUTRO_LINK] });
    servidor.fora = true;
    await abrirCom("e".repeat(32));
    expect(await digitou(beto)).toEqual({ ok: true });
    expect(e().celular.link).toBe(LINK);
  });

  it("quem trabalha em duas empresas vai e volta tocando no link de cada uma", async () => {
    for (const link of [OUTRO_LINK, LINK]) {
      servidor.link = link;
      await abrirCom(link);
      expect(e()).toMatchObject({ celular: { link }, links_velhos: [] });
    }
  });

  it("de outra empresa, que não achou a pessoa: a tela diz, e ela pode ficar na de antes", async () => {
    hora = "2026-03-03T10:00:00.000Z";
    servidor.responder.entrar = () => falha(403, "ENTRADA", { motivo: "nao_achei", outra: true });
    await abrirCom(OUTRO_LINK);
    expect(await digitou(ana)).toMatchObject({ ok: false, motivo: "nao_achei", outra: true });
    expect(quem()).toBeNull();
    await loja.deixarLink();
    expect(await digitou(ana)).toEqual({ ok: true });
    expect([linkDe(e()), e().celular.link, quem()]).toEqual([LINK, LINK, ana]);
  });

  it("a empresa de antes desligou o checklist: não prende, mas só a internet leva para a outra", async () => {
    servidor.base.caminhoes = [];
    await loja.baixar();
    expect(semCaminhoes(e())).toBe(true);
    hora = "2026-03-03T10:00:00.000Z";
    servidor.fora = true;
    await abrirCom(OUTRO_LINK);
    expect(await digitou(ana)).toMatchObject({ ok: false, motivo: "sem_sinal" });
    Object.assign(servidor, { fora: false, link: OUTRO_LINK });
    servidor.base.caminhoes = [caminhao()];
    expect(await digitou(ana)).toEqual({ ok: true });
    expect([e().celular.link, semCaminhoes(e())]).toEqual([OUTRO_LINK, false]);
  });
});

describe("código colado no caminhão", () => {
  beforeEach(async () => {
    servidor.base.caminhoes = [caminhao(), caminhao({ id: SEGUNDO, apelido: "Caminhão 2" })];
    await loja.baixar();
  });
  const lerNoCaminhao = async (id) => {
    abrir({ semente: 21 });
    await loja.iniciar({ link: LINK, caminhao: id });
  };

  it("vale pela placa", async () => {
    await lerNoCaminhao(SEGUNDO);
    expect(onde()).toBe(SEGUNDO);
    await loja.abrirCodigo({ caminhao: CAMINHAO });
    expect(onde()).toBe(CAMINHAO);
    await lerNoCaminhao("00000000-0000-4000-8000-00000000ca99"); // de outra empresa
    expect(onde()).toBe(CAMINHAO);
  });

  it("de outro caminhão, com um checklist aberto: abre no caminhão lido, e o aberto espera", async () => {
    await loja.comecar("motorista");
    await ate("item:freio");
    await lerNoCaminhao(SEGUNDO);
    expect(e()).toMatchObject({ rota: { nome: "inicio" }, rascunhos: [expect.anything()] });
    await lerNoCaminhao(CAMINHAO);
    await loja.comecar("motorista");
    expect(tela().id).toBe("item:freio");
  });
});

describe("o que a própria página pede", () => {
  /** Como a tela faz: o pedido sai no instante em que ela aparece, com o toque anterior ainda gravando. */
  const aoAparecer = (tipo, pedir) => {
    let pediu = false;
    loja.ouvir(() => {
      if (pediu || e().rota.nome !== "trabalho" || tela().tipo !== tipo) return;
      pediu = true;
      pedir(tela());
    });
  };

  it("dois toques em TERMINAR fazem um checklist só", async () => {
    await loja.comecar("motorista");
    await ate("conferir");
    await Promise.all([loja.terminar(), loja.terminar()]);
    await assentar();
    expect(tipos()).toEqual(["checklist"]);
    expect(e().rota).toMatchObject({ nome: "resposta", parte: "motorista" });
  });

  it("a KM que não deu para ler chega na hora, e a tela segue para digitar", async () => {
    aoAparecer("lendo", () => loja.tocar({ tipo: "numero_lido", numero: null }));
    await loja.comecar("motorista");
    await ate("km");
    await loja.tocar({ tipo: "foto", arquivo: await foto() });
    await assentar();
    expect(tela().tipo).toBe("numeros");
  });

  it("lê os litros do comprovante com o mesmo pedido, e a média sai na tela", async () => {
    await loja.comecar("motorista");
    await ate("abasteceu");
    await loja.tocar({ tipo: "sim" });
    await loja.tocar({ tipo: "foto", arquivo: await foto() });
    expect(await loja.lerFoto(tela().arquivo, tela().ler)).toBe(108.4);
    await loja.tocar({ tipo: "numero_lido", numero: 108.4 });
    await loja.tocar({ tipo: "sim" });
    await loja.tocar({ tipo: "sim" });
    expect(tela().titulo).toBe("4,7 km por litro"); // 511 km com 108,4 litros
  });
});

describe("sem internet", () => {
  it("faz o checklist inteiro, guarda tudo e envia na ordem quando o sinal volta", async () => {
    servidor.fora = true;
    await loja.comecar("motorista");
    await ate("conferir");
    await loja.terminar();
    expect(e().rota).toMatchObject({ nome: "resposta", parte: "motorista" });
    expect(e().fila).toHaveLength(1);
    expect(e().arquivos).toHaveLength(21);
    expect(e().fila[0].registro.dados).toMatchObject({ sem_internet: true, resposta: "pode_sair" });
    expect(servidor.recebidos).toHaveLength(0);

    abrir({ semente: 11 }); // o celular desligou no caminho
    await loja.iniciar();
    expect(e().fila).toHaveLength(1);
    servidor.fora = false;
    await loja.enviar();
    expect(tipos()).toEqual(["checklist"]);
    expect(servidor.enviadas).toHaveLength(21);
    expect(e()).toMatchObject({ fila: [], arquivos: [], falhas: 0 });
  });

  it("volta para a mesma pergunta depois de fechar no meio", async () => {
    await loja.comecar("motorista");
    await ate("item:freio");
    abrir({ semente: 12 });
    await loja.iniciar();
    expect(e().rota.nome).toBe("trabalho");
    expect(tela().id).toBe("item:freio");
  });

  it("no dia seguinte, o que ficou pela metade vai como não terminado", async () => {
    await loja.comecar("motorista");
    await ate("abasteceu");
    hora = "2026-03-03T10:00:00.000Z";
    abrir({ semente: 13 });
    await loja.iniciar();
    await assentar();
    expect(e()).toMatchObject({ rascunhos: [], rota: { nome: "inicio" } });
    const [d] = servidor.recebidos.map((r) => r.dados);
    expect(d).toMatchObject({ terminado: false, km: 45111 });
    expect(servidor.enviadas).toHaveLength(21);
  });

  it("largou um aviso no meio e começou outro: o primeiro vai como está", async () => {
    await loja.comecar("aviso");
    await loja.tocar({ tipo: "outra_coisa" });
    await loja.tocar({ tipo: "foto", arquivo: await foto() });
    await loja.comecar("aviso");
    await assentar();
    expect(tipos()).toEqual(["problema"]);
    expect(e().rascunhos).toHaveLength(1);
  });
});

describe("guia do mês", () => {
  const ligar = async (guia = lerGuia([caio])) => {
    servidor.base = { ...servidor.base, guia, caminhoes: [caminhao(SEM_MUNCK)] };
    await loja.baixar();
  };
  const SEM_MUNCK = { tem_munck: false, tem_cesto: false, tem_cabine: false }; // 23 perguntas
  /** Fechou a página e abriu de novo. */
  const reabrir = async (semente) => {
    abrir({ semente });
    await loja.iniciar();
  };
  const entrar = async (pessoa = ana) => {
    await digitou(pessoa);
    await loja.escolherCaminhao(CAMINHAO);
  };
  const escolher = (valor) => loja.tocar({ tipo: "escolher", valor });
  /** BOM em tudo até acabar, fechando a página depois de cada resposta quando `morrer`. */
  const terminar = async ({ morrer = false } = {}) => {
    let respostas = 0;
    for (let n = 0; n < 120 && e().rota.nome === "trabalho"; n += 1) {
      const t = tela();
      if (t.id === "guia/tecnico") await escolher(caio.id);
      else if (t.tipo === "lista") await escolher(t.opcoes.find((o) => o.forte).valor);
      else await loja.tocar(t.botoes.at(-1).acao);
      respostas += t.tipo === "pergunta" ? 1 : 0;
      if (morrer) await reabrir(100 + n);
    }
    return respostas;
  };
  const guias = () => servidor.recebidos.filter((r) => r.tipo === "guia");
  const doGuia = () => vistoDe(e(), CAMINHAO, hora).guia;

  beforeEach(() => ligar());

  it("inteiro, com sinal: vai um registro só, e a tela diz que está pronto", async () => {
    await loja.comecar("guia");
    expect(await terminar()).toBe(23);
    await assentar();
    expect(tipos()).toEqual(["guia"]);
    expect(e()).toMatchObject({
      rascunhos: [],
      rota: { nome: "resposta", parte: "guia", ruins: 0, caminhao_id: CAMINHAO },
    });
    expect(guias()[0].dados).toMatchObject({ terminado: true, tecnico_id: caio.id });
  });

  it("sem internet, com a página morrendo a cada resposta: nada se perde, nada vai duas vezes", async () => {
    servidor.fora = true;
    await loja.comecar("guia");
    await escolher(caio.id);
    await escolher("fora");
    await ate("guia/16.02");
    await loja.tocar({ tipo: "ruim" });
    await reabrir(50);
    await loja.tocar({ tipo: "foto", arquivo: await foto() });
    await reabrir(51);
    await escolher("Falta cinta");
    await reabrir(52);
    expect(tela().titulo).toBe("NÃO SAIA"); // o vermelho não some porque a página fechou
    await loja.tocar({ tipo: "continuar" });
    await terminar({ morrer: true });
    expect(e().fila.map((f) => f.registro.tipo)).toEqual(["problema", "guia"]);
    expect(doGuia()).toMatchObject({ por: ana.nome });
    servidor.fora = false;
    await loja.enviar();
    await loja.enviar();
    expect(tipos()).toEqual(["problema", "guia"]);
    expect(servidor.enviadas).toHaveLength(1);
    const [{ dados }] = guias();
    expect(dados).toMatchObject({ terminado: true, sem_internet: true, tecnico_id: caio.id });
    expect(dados.itens).toHaveLength(23);
    expect(new Set(dados.itens.map((i) => i.chave)).size).toBe(23);
    expect(dados.itens.find((i) => i.chave === "16.02")).toMatchObject({
      resposta: "nao_conforme",
      problema_id: servidor.recebidos[0].id,
    });
  });

  it("morreu na tela vermelha da última: o guia já foi, e abrir de novo não manda outro", async () => {
    await loja.comecar("guia");
    await escolher(null);
    await ate("guia/lugares");
    for (const lugar of ["fora", "cabine", "escadas"]) {
      await escolher(lugar);
      if (lugar !== "escadas") await ate("guia/lugares");
    }
    await ate("guia/16.16");
    await loja.tocar({ tipo: "ruim" });
    await loja.tocar({ tipo: "foto", arquivo: await foto() });
    await escolher("Não trava");
    await assentar();
    expect(tipos()).toEqual(["problema", "guia"]);
    hora = "2026-04-02T10:00:00.000Z";
    await reabrir(60);
    await assentar();
    expect(tipos()).toEqual(["problema", "guia"]);
    expect(e().rascunhos).toEqual([]);
  });

  it("para hoje e continua no dia seguinte, na mesma pergunta", async () => {
    await loja.comecar("guia");
    await escolher(caio.id);
    await escolher("cabine");
    await ate("guia/16.08");
    const { id } = e().rota;
    hora = "2026-03-03T10:00:00.000Z";
    await reabrir(61);
    expect(quem()).toBeNull(); // o dia virou: pergunta de novo quem é
    await entrar(beto);
    await loja.comecar("guia");
    expect(e().rota.id).not.toBe(id); // o de Beto é outro
    await entrar(ana);
    await loja.comecar("guia");
    expect(e().rota.id).toBe(id);
    expect(tela().id).toBe("guia/16.08");
    await terminar();
    await assentar();
    expect(guias()).toHaveLength(1);
    expect(guias()[0].dados).toMatchObject({
      terminado: true,
      inicio: "2026-03-02T10:00:00.000Z",
      fim: "2026-03-03T10:00:00.000Z",
    });
  });

  it("virou o mês: vai como não terminado, e o do mês novo começa do zero", async () => {
    await loja.comecar("guia");
    await escolher(caio.id);
    await escolher("cabine");
    await ate("guia/16.08");
    hora = "2026-04-01T10:00:00.000Z";
    await reabrir(62);
    await assentar();
    expect(guias()).toHaveLength(1);
    expect(guias()[0].dados).toMatchObject({ terminado: false, fim: null, tecnico_id: caio.id });
    expect(guias()[0].dados.itens).toHaveLength(2);
    expect(e().rascunhos).toEqual([]);
    await entrar();
    expect(doGuia()).toBeNull();
    await loja.comecar("guia");
    expect(tela().id).toBe("guia/tecnico");
  });

  it("virou o mês com a página aberta: o que estava na tela também fecha", async () => {
    await loja.comecar("guia");
    await escolher(caio.id);
    await escolher("cabine");
    await loja.tocar({ tipo: "bom" });
    hora = "2026-04-01T10:00:00.000Z";
    await loja.acordar();
    await assentar();
    expect(guias().map((g) => g.dados.terminado)).toEqual([false]);
    expect(e()).toMatchObject({ rascunhos: [], rota: { nome: "inicio" } });
  });

  it("largou o RUIM no meio: no dia seguinte o aviso vai, com a hora do toque, e o guia continua", async () => {
    await loja.comecar("guia");
    await escolher(caio.id);
    await escolher("cabine");
    await loja.tocar({ tipo: "ruim" }); // 16.03, o freio
    await loja.tocar({ tipo: "foto", arquivo: await foto() });
    hora = "2026-03-02T18:00:00.000Z";
    await loja.acordar();
    expect(tipos()).toEqual([]); // no mesmo dia ela ainda pode acabar de contar
    hora = "2026-03-03T10:00:00.000Z";
    await loja.acordar();
    await assentar();
    expect(tipos()).toEqual(["problema"]);
    expect(servidor.recebidos[0].dados).toMatchObject({
      item: "freio",
      guia_item: "16.03",
      texto: "Freio de pé e de mão: Avisou e não disse o que é",
      feito_em: "2026-03-02T10:00:00.000Z",
      arquivos: [{ ponto: "dano" }],
    });
    expect(servidor.enviadas).toHaveLength(1);
    await entrar(ana);
    await loja.comecar("guia");
    expect(tela().id).toBe("guia/16.09"); // sem vermelho velho: o que está parado aparece no início
    await terminar();
    await assentar();
    expect(tipos()).toEqual(["problema", "guia"]);
    expect(guias()[0].dados.itens.find((i) => i.chave === "16.03")).toMatchObject({
      resposta: "nao_conforme",
      problema_id: servidor.recebidos[0].id,
      em: "2026-03-02T10:00:00.000Z",
    });
  });

  it("largou o RUIM do último item: no dia seguinte vão o aviso e o guia inteiro", async () => {
    await loja.comecar("guia");
    await escolher(caio.id);
    for (const lugar of ["fora", "cabine", "escadas"]) {
      await escolher(lugar);
      if (lugar !== "escadas") await ate("guia/lugares");
    }
    await ate("guia/16.16");
    await loja.tocar({ tipo: "ruim" });
    hora = "2026-03-03T10:00:00.000Z";
    await reabrir(63);
    await assentar();
    expect(tipos()).toEqual(["problema", "guia"]);
    expect(guias()[0].dados).toMatchObject({ terminado: true, fim: "2026-03-02T10:00:00.000Z" });
    expect(e()).toMatchObject({ rascunhos: [], aberto: null, rota: { nome: "inicio" } });
  });

  it("virou o mês com um RUIM largado: o aviso leva a hora em que ela viu", async () => {
    await loja.comecar("guia");
    await escolher(caio.id);
    await escolher("cabine");
    await loja.tocar({ tipo: "ruim" });
    hora = "2026-04-01T10:00:00.000Z";
    await reabrir(64);
    await assentar();
    expect(tipos()).toEqual(["problema", "guia"]);
    expect(servidor.recebidos[0].dados.feito_em).toBe("2026-03-02T10:00:00.000Z");
  });

  it("o relógio do celular voltou para trás e depois acertou: as respostas continuam", async () => {
    await loja.comecar("guia");
    await escolher(caio.id);
    await escolher("cabine");
    await ate("guia/16.08");
    for (const quando of ["2024-01-01T10:00:00.000Z", "2026-03-05T10:00:00.000Z"]) {
      hora = quando;
      await reabrir(65);
      await assentar();
    }
    expect(guias()).toEqual([]);
    await entrar();
    await loja.comecar("guia");
    expect(tela().id).toBe("guia/16.08");
  });

  it("estava sozinha e disse NENHUM: ao tocar em CONTINUAR, pergunta de novo quem é o técnico", async () => {
    await loja.comecar("guia");
    await escolher(null);
    await escolher("cabine");
    await loja.tocar({ tipo: "bom" });
    hora = "2026-03-10T10:00:00.000Z";
    await reabrir(66);
    await entrar();
    await loja.comecar("guia");
    expect(tela().id).toBe("guia/tecnico");
    await terminar();
    await assentar();
    expect(guias()[0].dados).toMatchObject({ terminado: true, tecnico_id: caio.id });
  });

  it("outra pessoa terminou antes: aparece feito para todos", async () => {
    servidor.base.caminhoes[0].guia = { por: "Pedro Souza", em: "2026-03-02T09:00:00Z" };
    await loja.baixar();
    expect(doGuia().por).toBe("Pedro Souza");
  });

  it("o escritório desligou os guias no meio: o que foi respondido vai, e a página segue", async () => {
    await loja.comecar("guia");
    await escolher(caio.id);
    await escolher("cabine");
    await loja.tocar({ tipo: "bom" });
    await ligar(null);
    await loja.enviar();
    expect(guias().map((g) => g.dados.terminado)).toEqual([false]);
    expect(e()).toMatchObject({ rascunhos: [], rota: { nome: "inicio" } });
    await loja.comecar("motorista");
    expect(e().rota.nome).toBe("trabalho");
  });
});

describe("ferramentas com laudo, no estoque", () => {
  const comLaudo = (n, nome) => ({
    ...CONES,
    id: idDe(sorteio(n)),
    nome,
    caminhao: false,
    laudo: true,
  });
  const LOADBUSTER = comLaudo(901, "Loadbuster");
  const LENCOL = comLaudo(902, "Lençol isolante");

  beforeEach(async () => {
    servidor.base.ferramentas.itens.push(LOADBUSTER, LENCOL);
    await loja.baixar();
    await loja.escolherCaminhao("estoque");
  });
  const umaBoa = async () => {
    await loja.tocar({ tipo: "escolher", valor: 1 });
    await loja.tocar({ tipo: "bom", foto: await foto() });
    await loja.tocar({ tipo: "foto", arquivo: await foto() });
    await loja.tocar({ tipo: "sim" });
  };

  it("sem internet: cada ferramenta pronta já é um registro, e a tela sabe quem fez", async () => {
    servidor.fora = true;
    expect(onde()).toBe("estoque");
    await loja.comecar("laudos");
    expect(tela()).toMatchObject({ titulo: "Quantas tem aqui?", destaque: "Loadbuster" });
    await umaBoa();
    expect(e().fila).toHaveLength(1);
    await loja.tocar({ tipo: "nao_tem" });
    await loja.tocar({ tipo: "acabar" });
    expect(e()).toMatchObject({
      rascunhos: [],
      rota: { nome: "inicio", recado: "Laudos conferidos." },
    });
    const feito = { por: ana.nome, em: hora };
    expect(vistoDe(e(), "estoque", hora).laudos).toEqual(feito);
    expect(vistoDe(e(), CAMINHAO, hora).laudos).toBeNull();

    servidor.fora = false;
    await loja.enviar();
    expect(servidor.recebidos.map(({ tipo, dados: d }) => [tipo, d.caminhao_id, d.nome])).toEqual([
      ["laudo", "estoque", "Loadbuster"],
      ["laudo", "estoque", "Lençol isolante"],
    ]);
    expect(servidor.enviadas).toHaveLength(2);
    expect(e()).toMatchObject({ fila: [], arquivos: [] });
    expect(vistoDe(e(), "estoque", hora).laudos).toEqual(feito); // já saiu da fila, e a base ainda é a velha
  });

  it("para hoje e continua amanhã, na mesma ferramenta", async () => {
    await loja.comecar("laudos");
    await umaBoa();
    const { id } = e().rota;
    hora = "2026-03-03T10:00:00.000Z";
    abrir({ semente: 21 });
    await loja.iniciar({ link: LINK });
    await digitou(ana);
    await loja.escolherCaminhao("estoque");
    await loja.comecar("laudos");
    expect(e().rota.id).toBe(id);
    expect(tela().destaque).toBe("Lençol isolante");
  });

  it("largou por mais de uma semana: vai o que já tinha visto da que ficou no meio", async () => {
    await loja.comecar("laudos");
    await loja.tocar({ tipo: "escolher", valor: 2 });
    await loja.tocar({ tipo: "bom", foto: await foto() });
    hora = "2026-03-10T10:00:00.000Z";
    abrir({ semente: 22 });
    await loja.iniciar();
    await assentar();
    expect(e().rascunhos).toEqual([]);
    const [{ dados: d }] = servidor.recebidos;
    expect(d).toMatchObject({ quantas: 2, terminou: false, unidades: [{ n: 1, resposta: "boa" }] });
    expect(servidor.enviadas).toHaveLength(1);
  });

  it("o escritório tirou a marca no meio: volta para o início, e o que ficou pronto já foi", async () => {
    await loja.comecar("laudos");
    await umaBoa();
    servidor.base.ferramentas.itens = [{ ...CONES, foto: null }];
    await loja.baixar();
    await assentar();
    expect(e()).toMatchObject({ rascunhos: [], rota: { nome: "inicio" } });
    expect(servidor.recebidos.map((r) => r.dados.nome)).toEqual(["Loadbuster"]);
  });
});

describe("celular cheio", () => {
  it("sem espaço para a foto: a pessoa segue com o motivo", async () => {
    await loja.comecar("motorista");
    await ate("km");
    banco.estado.cheio = true;
    expect(await foto()).toBeNull();
  });

  it("o toque não coube: a tela avisa, e a mesma pergunta volta depois", async () => {
    servidor.base.ferramentas = { foto: "todas", itens: [CONES] };
    await loja.baixar();
    await assentar();
    await loja.comecar("motorista");
    await ate("item:freio");
    banco.estado.cheio = true;
    await loja.tocar({ tipo: "bom" });
    await assentar();
    expect(e().cheio).toBe(true);
    expect(tela().id).toBe("item:freio");
    banco.estado.cheio = false;
    loja.tentarDeNovo();
    await loja.tocar({ tipo: "bom" });
    expect(e().cheio).toBe(false);
    expect(tela().id).not.toBe("item:freio");
  });

  it("solta as fotos cadastradas das ferramentas para dar lugar", async () => {
    servidor.base.ferramentas = { foto: "todas", itens: [CONES] };
    await loja.baixar();
    await assentar();
    expect(e().referencias).toEqual({ [CONES.id]: "v1" });
    const certo = banco.gravarMeta;
    banco.gravarMeta = async () => {
      throw new DOMException("sem espaço", "QuotaExceededError");
    };
    await loja.deixarLink();
    banco.gravarMeta = certo;
    await assentar();
    expect(e().referencias).toEqual({});
    await loja.baixar();
    await assentar();
    expect(e().referencias).toEqual({}); // não volta a encher
  });

  it("abre e envia o que está guardado, mesmo sem conseguir gravar nada", async () => {
    servidor.fora = true;
    await vistoriar();
    hora = "2026-03-03T10:00:00.000Z";
    servidor.fora = false;
    banco.estado.cheio = true;
    abrir({ semente: 14 });
    await loja.iniciar({ link: LINK, caminhao: CAMINHAO });
    expect(e()).toMatchObject({ pronto: true, fila: [] });
    expect(tipos()).toEqual(["vistoria"]);
    expect(await digitou(ana)).toEqual({ ok: false, motivo: "cheio" });
    expect(e().cheio).toBe(true);
  });
});

describe("defeito que impede", () => {
  it("vai na hora, antes de o checklist acabar", async () => {
    await loja.comecar("motorista");
    await avisarFreio();
    await assentar();
    expect(tipos()).toEqual(["problema"]);
    expect(servidor.enviadas).toHaveLength(1);
    expect(tela().titulo).toBe("NÃO SAIA");
  });

  it("liberado por telefone, sem sinal: fica verde e o registro espera", async () => {
    servidor.fora = true;
    await loja.comecar("motorista");
    await avisarFreio();
    await loja.tocar({ tipo: "continuar" });
    await ate("conferir");
    await loja.terminar();
    const visto = () => vistoDe(e(), CAMINHAO, hora);
    expect(visto().parado.caminhao).toBe(true);
    const [p] = visto().problemas;
    await loja.liberar({
      papel: "gestor",
      parte: "motorista",
      caminhao_id: CAMINHAO,
      respostas: [{ problema_id: p.id, disse: "consertado" }],
    });
    expect(visto().parado.caminhao).toBe(false);
    expect(e().fila.map((f) => f.registro.tipo)).toEqual(["problema", "checklist", "liberacao"]);
    expect(e().fila[2].registro.dados).toMatchObject({
      quem: "gestor",
      pessoa_id: "g1",
      feito_por: ana,
    });
  });

  it("outro celular achou defeito: antes de responder, a tela pergunta ao servidor", async () => {
    await loja.comecar("motorista");
    await ate("conferir");
    const estepe = {
      id: "d1",
      item: "estepe",
      titulo: "Estepe",
      texto: "Careca",
      area: "caminhao",
      parado: true,
      situacao: "decidir",
    };
    servidor.base.caminhoes = [caminhao({ problemas: [estepe] })];
    await loja.terminar();
    await assentar();
    expect(servidor.recebidos.at(-1).dados.resposta).toBe("nao_saia");
  });
});

describe("a lista de caminhões mudou", () => {
  it("o caminhão saiu dela no meio do checklist: vai o que foi respondido", async () => {
    await loja.comecar("motorista");
    await ate("item:freio");
    servidor.base.caminhoes = [caminhao({ id: SEGUNDO })];
    await loja.baixar();
    await loja.enviar();
    expect(e()).toMatchObject({ rascunhos: [], rota: { nome: "inicio" } });
    expect(servidor.recebidos[0].dados).toMatchObject({ caminhao_id: CAMINHAO, terminado: false });
    expect(onde()).toBeNull();
  });

  it("um defeito foi confirmado no meio do pedido: a resposta velha não vale, pergunta de novo", async () => {
    await loja.comecar("motorista");
    servidor.fora = true;
    await avisarFreio();
    servidor.fora = false;
    let vezes = 0;
    servidor.responder.baixar = async () => {
      vezes += 1;
      if (vezes === 1) await loja.enviar();
      return { ok: true, dados: { base: structuredClone(servidor.base) } };
    };
    await loja.baixar();
    expect(vezes).toBe(2);
    await loja.baixar();
    expect(vezes).toBe(3);
  });
});

describe("envio", () => {
  it("falhou: tenta de novo depois, cada vez com mais espera, sem perder nada", async () => {
    servidor.responder.enviar = async () => falha(503, "TENTE_DE_NOVO");
    await vistoriar();
    await assentar();
    expect(e()).toMatchObject({ falhas: 1, fila: [expect.anything()] });
    expect(agendados.at(-1).ms).toBe(5000);
    await agendados.at(-1).fazer();
    expect(agendados.at(-1).ms).toBe(15000);
    delete servidor.responder.enviar;
    await agendados.at(-1).fazer();
    expect(e()).toMatchObject({ falhas: 0, fila: [] });
  });

  it("um registro que o servidor não aceita não segura os outros", async () => {
    servidor.fora = true;
    for (let n = 0; n < 5; n += 1) await vistoriar();
    const ruim = e().fila[2].id;
    servidor.fora = false;
    const certo = servidor.enviar;
    let vezes = 0;
    servidor.enviar = async (s, registros) => {
      vezes += 1;
      return registros.some((r) => r.id === ruim) ? falha(400, "PEDIDO") : certo(s, registros);
    };
    await loja.enviar();
    expect(servidor.recebidos).toHaveLength(4);
    expect(e().fila).toEqual([expect.objectContaining({ id: ruim, recusado: "PEDIDO" })]);
    expect(vezes).toBeLessThan(12);
  });

  it("um registro que o banco devolve com não sai da vez, com a foto dele", async () => {
    servidor.fora = true;
    await loja.comecar("motorista");
    await ate("conferir");
    await loja.terminar();
    servidor.fora = false;
    const pedidos = servidor.pedidos.length;
    servidor.responder.enviar = async (_, registros) => ({
      ok: true,
      dados: {
        registros: registros.map((r) => ({ id: r.id, ok: false, motivo: "numero_repetido" })),
      },
    });
    await loja.enviar();
    expect(servidor.pedidos.slice(pedidos)).toEqual(["enviar"]);
    expect(e().fila).toEqual([expect.objectContaining({ recusado: "numero_repetido" })]);
    expect(faltaEnviar(e().fila, e().arquivos)).toBe(0);
  });

  it("foto recusada para sempre solta o espaço e não trava as outras", async () => {
    servidor.responder.arquivo = async (_, a) =>
      a.ponto === "km" ? falha(415, "TIPO") : { ok: true, dados: {} };
    servidor.fora = true;
    await loja.comecar("motorista");
    await ate("conferir");
    await loja.terminar();
    servidor.fora = false;
    await loja.enviar();
    const [a, ...resto] = e().arquivos;
    expect(resto).toHaveLength(0);
    expect(a).toMatchObject({ ponto: "km", recusado: "TIPO" });
    expect(await banco.lerBytes(a.id)).toBeUndefined();
  });
});

describe("fotos cadastradas das ferramentas", () => {
  const cadastrar = (...itens) => {
    servidor.base.ferramentas = { foto: "todas", itens };
  };
  const baixar = async () => {
    await loja.baixar();
    await assentar();
    return e().referencias;
  };
  const guardada = async (id) =>
    new TextDecoder().decode((await loja.lerReferencia(id)) ?? new ArrayBuffer(0));

  it("vêm por trás depois da lista, uma vez cada, e ficam para usar sem internet", async () => {
    cadastrar(CONES, ALICATE, { ...FERRAMENTAS.itens[1], foto: null });
    expect(await baixar()).toEqual({ [CONES.id]: "v1", [ALICATE.id]: "v1" });
    const pedidos = servidor.pedidos.length;
    await baixar();
    expect(servidor.pedidos.slice(pedidos)).toEqual(["baixar"]);
    servidor.fora = true;
    expect(await guardada(CONES.id)).toBe(`foto/${CONES.id}`);
  });

  it("trocou a foto no escritório: baixa só essa; saiu da lista: sai do celular", async () => {
    cadastrar(CONES, ALICATE);
    await baixar();
    const pedidas = [];
    const certo = servidor.fotos;
    servidor.fotos = async (s, ids) => (pedidas.push(...ids), certo(s, ids));
    cadastrar({ ...CONES, foto: "v2" });
    expect(await baixar()).toEqual({ [CONES.id]: "v2" });
    expect(pedidas).toEqual([CONES.id]);
    expect(await loja.lerReferencia(ALICATE.id)).toBeUndefined();
  });

  it("caiu o sinal no meio: guarda o que chegou e continua depois", async () => {
    cadastrar(CONES, ALICATE);
    let vezes = 0;
    servidor.responder.buscarFoto = async (url) =>
      (vezes += 1) === 1 ? { status: 200, foto: url } : { status: 0, foto: null };
    expect(await baixar()).toEqual({ [CONES.id]: "v1" });
    delete servidor.responder.buscarFoto;
    expect(Object.keys(await baixar())).toHaveLength(2);
  });

  it("arquivo que não abre ou que sumiu não segura os outros nem a vistoria", async () => {
    cadastrar(CONES, ALICATE);
    servidor.responder.buscarFoto = async (url) =>
      url.endsWith(CONES.id) ? { status: 404, foto: null } : { status: 200, foto: url };
    expect(await baixar()).toEqual({ [ALICATE.id]: "v1" });
    expect(e().baixando).toBe(false);
    await loja.comecar("ferramentas");
    expect(tela().titulo).toBe("Cones");
  });
});

describe("celular desligado pelo escritório", () => {
  const conferirQueda = (segredo) => {
    expect(e().celular).toEqual({ segredo, link: LINK, caiu: "cancelado" });
    expect(e()).toMatchObject({ base: null, quem: null, rascunhos: [], rota: { nome: "inicio" } });
    expect(JSON.stringify(e())).not.toContain("Ana");
  };
  const aberto = expect.objectContaining({
    tipo: "checklist",
    dados: expect.objectContaining({ terminado: false }),
  });

  it("apaga nomes e lista, mas envia o que falta com o segredo antigo", async () => {
    servidor.fora = true;
    await loja.comecar("motorista");
    await ate("item:freio");
    const { segredo } = e().celular;
    servidor.fora = false;
    servidor.caiu = "cancelado";
    await loja.baixar();
    await loja.enviar();
    conferirQueda(segredo);
    expect(servidor.recebidos).toEqual([aberto]);
    expect(servidor.recebidos[0].segredo).toBe(segredo);
  });

  it("soube pela resposta do defeito: o checklist aberto não se perde", async () => {
    await loja.comecar("motorista");
    const { segredo } = e().celular;
    servidor.caiu = "cancelado";
    await avisarFreio();
    await assentar();
    conferirQueda(segredo);
    expect(servidor.recebidos).toEqual([expect.objectContaining({ tipo: "problema" }), aberto]);
    expect(servidor.enviadas.length).toBeGreaterThan(5);
  });

  it("entra de novo com nome e CPF, sem pedir o link outra vez", async () => {
    servidor.caiu = "vencido";
    await loja.baixar();
    expect([celularVale(e()), linkDe(e())]).toEqual([false, LINK]);
    expect(await digitou(beto)).toEqual({ ok: true });
    expect(e().rota).toEqual({ nome: "inicio" });
    expect(quem()).toEqual(beto);
  });
});

it("a equipe chega ao celular sem o CPF de ninguém", () => {
  expect(JSON.stringify(naEquipe(ana, "dirige"))).not.toContain(ana.cpf);
});

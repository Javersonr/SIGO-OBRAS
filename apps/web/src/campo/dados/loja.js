// O estado da página: lê o que está guardado no celular, grava cada toque antes de mudar a tela e envia quando dá.
// Não sabe de React nem de navegador: quem cria passa o banco, o servidor e o relógio.
import { rascunhoDa } from "../nucleo/inicio.js";
import { registroDoChecklist } from "../nucleo/checklist.js";
import { soltarDefeito } from "../nucleo/guia.js";
import { comLaudo, ESTOQUE, laudosFeitos } from "../nucleo/laudos.js";
import { equipeInteira, reconhecer } from "../nucleo/pessoa.js";
import { caminhaoVisto, respostaDoCaminhao } from "../nucleo/situacao.js";
import { diaBrasilia } from "../nucleo/tempo.js";
import {
  agir,
  arquivosDoRascunho,
  comecar as comecarTrabalho,
  fecharPelaMetade,
  largouRuim,
  passouDoPrazo,
  retomar,
} from "../nucleo/trabalho.js";
import { esperaDepoisDe } from "../nucleo/fila.js";
import { ferramentasDa } from "../nucleo/vistoria.js";
import { celularCaiu, comTrava, enviarTudo, juntarCaminhoes } from "./envio.js";
import { resumo } from "./foto.js";
import { baixarReferencias } from "./referencias.js";

const INICIO = { nome: "inicio" };
const GUARDADO = {
  link: null, // o da equipe, que veio no endereço ou no código lido pela câmera
  links_velhos: [], // os que o servidor já recusou: o ícone do iPhone abre sempre com o primeiro
  celular: null, // { segredo, link, caiu }
  entrada: null, // { link, segredo }: o pedido que ficou sem resposta se repete com o mesmo segredo
  base: null,
  quem: null, // { dia, pessoa: { id, nome, cpf } }: cada um diz quem é, uma vez por dia
  escolha: null, // { dia, id }: o caminhão da placa, ou o estoque
  aberto: null,
  referencias: {}, // as fotos cadastradas das ferramentas que já estão aqui: { [ferramenta]: versão }
  rascunhos: [],
  fila: [],
  arquivos: [],
};

// --- leituras do estado, também usadas pelas telas ---

/** O escritório reconhece este celular? */
export const celularVale = (e) => Boolean(e.celular && !e.celular.caiu);

/** O celular vale, mas a empresa dele ainda não ligou o checklist (ou desligou). */
export const semCaminhoes = (e) => celularVale(e) && !e.base?.caminhoes?.length;

/** O link que serve para entrar. null: tem de pedir no escritório. */
export const linkDe = (e) =>
  [e.link, e.celular?.link].find((l) => l && !e.links_velhos.includes(l)) ?? null;

/** Quem está com o celular hoje. `id` nulo: não está na lista, vai pelo nome e pelo CPF que digitou. */
export const pessoaDe = (e, agora) => (e.quem?.dia === diaBrasilia(agora) ? e.quem.pessoa : null);

const lugarDe = ({ base }, id) =>
  (id === ESTOQUE.id ? base && ESTOQUE : base?.caminhoes?.find((c) => c.id === id)) ?? null;

/** O modelo dos guias, quando estão ligados, vai junto com o do checklist: um defeito pode ser de qualquer um dos dois. */
const modeloDe = ({ modelo, guia }) => ({ ...modelo, guia });

/** O caminhão como está agora, ou o estoque. `laudos`: quem conferiu por último os laudos daqui. */
export function vistoDe(e, lugarId, agora) {
  const c = lugarDe(e, lugarId);
  if (!c) return null;
  const registros = e.fila.filter((f) => !f.recusado).map((f) => f.registro);
  const laudos = laudosFeitos(e.base.laudos?.feitos, registros)[lugarId] ?? null;
  if (c === ESTOQUE) return { ...ESTOQUE, laudos };
  const quando = { modelo: modeloDe(e.base), diaDaBase: c.dia, hoje: diaBrasilia(agora) };
  return { ...caminhaoVisto(c, registros, quando), laudos };
}

export const todosVistos = (e, agora) =>
  (e.base?.caminhoes ?? []).map((c) => vistoDe(e, c.id, agora));

/** O caminhão da placa que a pessoa digitou hoje (ou do código colado nele), ou o estoque. */
export const caminhaoAgora = (e, agora) =>
  e.escolha?.dia === diaBrasilia(agora) ? lugarDe(e, e.escolha.id) : null;

/** O que as regras precisam saber para mostrar ou responder a tela deste rascunho. null: não há mais o que fazer nele. */
export function contextoDe(e, r, { agora, novoId, online }) {
  const caminhao = vistoDe(e, r.caminhao_id, agora);
  if (!caminhao) return null;
  const { ferramentas } = e.base;
  const vistoria = r.tipo === "vistoria";
  if (vistoria && !ferramentasDa(r.de, { ferramentas, caminhao }).length) return null;
  if (r.tipo === "laudos" && !comLaudo({ ferramentas, caminhao }).length) return null;
  if (r.tipo === "guia" && !e.base.guia) return null; // o escritório desligou os guias
  return {
    ...(vistoria ? { caminhoes: todosVistos(e, agora) } : {}),
    ferramentas,
    modelo: modeloDe(e.base),
    caminhao,
    pessoa: r.feito_por,
    agora: new Date(agora).toISOString(),
    novoId,
    online,
  };
}

const prepararBase = (base, agora) => ({
  ...base,
  caminhoes: (base.caminhoes ?? []).map((c) => ({ ...c, dia: diaBrasilia(agora) })),
  baixada_em: new Date(agora).toISOString(),
});

/** O banco manda só o começo dele em `confere`: reconhece o CPF digitado sem trazer o CPF de ninguém. */
const codigoDe = (id, cpf) => resumo(new TextEncoder().encode(`${id}:${cpf}`));

/** O que a página faz sozinha não para ninguém: não coube ou deu errado, fica como estava. */
const porTras = (fazer) =>
  fazer().catch((e) => {
    console.error(e);
    return false;
  });

export function criarLoja({
  banco,
  servidor,
  novoId,
  novoSegredo,
  prepararFoto,
  descricao = "",
  agora = () => new Date(),
  conectado = () => globalThis.navigator?.onLine !== false,
  depois = (fazer, ms) => setTimeout(fazer, ms),
}) {
  let estado = {
    ...GUARDADO,
    pronto: false,
    rota: INICIO,
    entrando: false,
    enviando: false,
    terminando: false,
    baixando: false,
    digitando: false,
    cheio: false,
    falhas: 0,
  };
  const ouvintes = new Set();
  let gravando = null; // o toque que ainda está sendo gravado
  let relogio = null;
  let pediramEnvio = false;
  let confirmados = 0; // quantos registros o servidor já confirmou desde que a página abriu
  let apertado = false; // já faltou espaço: as fotos cadastradas não voltam a ocupar

  const por = (mudanca) => {
    estado = { ...estado, ...mudanca };
    ouvintes.forEach((f) => f());
  };
  const recarregar = async (mudanca = {}) =>
    por({ ...GUARDADO, ...(await banco.ler()), ...mudanca });
  const ctx = (r) => contextoDe(estado, r, { agora: agora(), novoId, online: conectado() });
  const comSegredo = (registros) =>
    registros.map((registro) => ({ registro, segredo: estado.celular.segredo }));
  const estaNaLista = (caminhaoId) =>
    !estado.base || estado.base.caminhoes.some((c) => c.id === caminhaoId);
  const escolher = (id) => ({ escolha: { id, dia: diaBrasilia(agora()) } });

  /**
   * Dois toques seguidos no mesmo botão não respondem duas perguntas. Celular sem espaço: nada foi gravado, a tela avisa
   * e a mesma pergunta volta depois.
   */
  async function umPorVez(fazer) {
    if (gravando) return undefined;
    gravando = fazer();
    try {
      return await gravando;
    } catch (e) {
      if (e?.name !== "QuotaExceededError") throw e;
      apertado = true;
      por({ cheio: true });
      porTras(async () => {
        await banco.apagarReferencias(Object.keys(estado.referencias));
        await recarregar();
      });
      return undefined;
    } finally {
      gravando = null;
    }
  }

  /** O que não é toque da pessoa espera a vez. Nunca de dentro de outro: ficaria esperando a si mesmo. */
  async function naVez(fazer) {
    while (gravando) await gravando.catch(() => null);
    return umPorVez(fazer);
  }

  /** Vai para a fila o que já foi respondido. Sem o caminhão na lista não há como montar o registro: espera. */
  async function fecharRascunhos(quais) {
    const fechar = estado.rascunhos.filter((r) => quais(r) && ctx(r));
    if (!fechar.length) return;
    const ids = fechar.map((r) => r.id);
    await banco.gravarToque({
      apagar: ids,
      registros: comSegredo(fechar.flatMap((r) => fecharPelaMetade(r, ctx(r)))),
      meta: ids.includes(estado.aberto) ? { aberto: null } : {},
    });
    await recarregar(ids.includes(estado.rota.id) ? { rota: INICIO } : {});
  }

  /** O gestor fica sabendo do que apareceu no guia, mesmo que a pessoa não volte a ele. */
  async function soltarLargados() {
    for (const r of estado.rascunhos.filter((x) => largouRuim(x, agora()) && ctx(x))) {
      const { r: rascunho, registros, feito } = soltarDefeito(r, ctx(r));
      const meta = estado.aberto === r.id ? { aberto: null } : {};
      await banco.gravarToque({
        ...(feito ? { apagar: [r.id], meta } : { rascunho }),
        registros: comSegredo(registros),
      });
      await recarregar(feito && estado.rota.id === r.id ? { rota: INICIO } : {});
    }
  }

  /** O que passou do prazo vai como "não terminado", e a foto que ninguém usa sai do celular. */
  async function virarODia() {
    await fecharRascunhos((r) => passouDoPrazo(r, agora()));
    await soltarLargados();
    const usados = new Set(estado.rascunhos.flatMap((r) => [...arquivosDoRascunho(r)]));
    const hoje = diaBrasilia(agora());
    const sobras = estado.arquivos.filter(
      (a) => !a.registrado && !usados.has(a.id) && diaBrasilia(a.tirada_em) !== hoje
    );
    if (sobras.length) {
      await banco.apagarArquivos(sobras.map((a) => a.id));
      await recarregar();
    }
  }

  /** Chegou outra lista. O que está aberto num caminhão que saiu dela é fechado antes, com a que ainda o tem. */
  async function trocarBase(base, meta = {}, mudanca = {}) {
    await fecharRascunhos((r) => !contextoDe({ ...estado, base }, r, { agora: agora() }));
    const { avisados } = estado.base ?? {}; // "o gestor já foi avisado" continua valendo depois de reabrir
    await banco.gravarMeta({ ...meta, base: { ...base, avisados } });
    await recarregar(mudanca);
  }

  /** O escritório desligou este celular: o que já foi respondido vai para a fila antes de a lista sair daqui. */
  async function cair(segredo, motivo) {
    if (estado.celular?.segredo !== segredo || estado.celular.caiu) return;
    await fecharRascunhos(() => true);
    await celularCaiu(banco, segredo, motivo);
    await recarregar({ rota: INICIO });
  }

  async function enviar() {
    clearTimeout(relogio);
    if (!conectado() || !(estado.fila.length || estado.arquivos.length)) return;
    if (estado.enviando) {
      pediramEnvio = true;
      return;
    }
    por({ enviando: true });
    const saida = await comTrava(() =>
      enviarTudo({
        banco,
        servidor,
        agora,
        aoMudar: (n = 0) => {
          confirmados += n;
          return recarregar();
        },
        aoCair: (segredo, motivo) => naVez(() => cair(segredo, motivo)),
      })
    ).catch(() => ({ ok: false }));
    const falhas = saida?.ok === false ? estado.falhas + 1 : 0;
    await recarregar({ enviando: false, falhas });
    if (pediramEnvio) {
      pediramEnvio = false;
      return enviar();
    }
    // null: o sw.js está enviando. Volta daqui a pouco para ver o que sobrou.
    if (!saida || !saida.ok) relogio = depois(enviar, saida ? esperaDepoisDe(falhas) * 1000 : 5000);
  }

  /** O pedido não deu certo: se o motivo foi o celular desligado, fecha tudo. */
  async function falhou(r, segredo) {
    if (r.codigo === "CELULAR_CAIU")
      await naVez(() => cair(segredo, r.dados?.motivo ?? "desconhecido"));
    return false;
  }

  /** Um registro confirmado no meio do pedido deixa a resposta velha: pergunta mais uma vez, e só. */
  async function perguntar(pedir) {
    const antes = confirmados;
    const r = await pedir();
    return r.ok && confirmados !== antes ? pedir() : r;
  }

  async function baixar() {
    if (!celularVale(estado) || !conectado()) return false;
    const { segredo } = estado.celular;
    const r = await perguntar(() => servidor.baixar(segredo));
    if (!r.ok) return falhou(r, segredo);
    const guardou = await naVez(() =>
      porTras(async () => {
        if (estado.celular?.segredo !== segredo) return false; // entrou de novo no meio
        await trocarBase(prepararBase(r.dados.base, agora()));
        return true;
      })
    );
    if (guardou) baixarFotos();
    return guardou;
  }

  /** As fotos cadastradas das ferramentas vêm por trás, sem segurar ninguém. */
  async function baixarFotos() {
    const { celular, base, referencias, baixando } = estado;
    if (baixando || apertado || !celularVale(estado) || !conectado()) return;
    por({ baixando: true });
    await baixarReferencias({
      banco,
      servidor,
      segredo: celular.segredo,
      itens: base?.ferramentas?.itens ?? [],
      tem: referencias,
      preparar: prepararFoto,
      aoMudar: recarregar,
    }).catch(() => null); // sem espaço: a vistoria funciona sem a foto
    await recarregar({ baixando: false });
  }

  /** Pergunta ao servidor como está este caminhão agora: outro celular pode ter achado defeito, ou o gestor liberado. */
  async function conferirCaminhao(caminhaoId) {
    if (!celularVale(estado) || !conectado()) return false;
    const { segredo } = estado.celular;
    const r = await perguntar(() => servidor.situacao(segredo, caminhaoId));
    if (!r.ok) return falhou(r, segredo);
    if (!r.dados.caminhao) return false;
    return naVez(() =>
      porTras(async () => {
        if (estado.celular?.segredo !== segredo || !estado.base) return false;
        const base = juntarCaminhoes(estado.base, [r.dados.caminhao], agora());
        await banco.gravarMeta({ base });
        await recarregar();
        return true;
      })
    );
  }

  /** Trocou de pessoa: a placa é perguntada de novo. */
  function dizerQuem(pessoa) {
    const antes = pessoaDe(estado, agora());
    return {
      quem: { dia: diaBrasilia(agora()), pessoa },
      aberto: null,
      ...(antes && antes.cpf !== pessoa.cpf ? { escolha: null } : {}),
    };
  }

  /** A pessoa se apresenta no servidor, que devolve quem ela é e a lista. `rota` nula: por trás, sem mexer na tela. */
  async function entrarPelaInternet({ nome, cpf, sou_eu = false }, rota = null) {
    const { celular, entrada } = estado;
    const valia = celularVale(estado);
    const link = linkDe(estado);
    let segredo = entrada?.link === link ? entrada.segredo : valia ? celular.segredo : null;

    const pedir = async () => {
      segredo ??= novoSegredo();
      const guardou = await naVez(async () => {
        await banco.gravarMeta({ entrada: { link, segredo } });
        await recarregar();
        return true;
      });
      if (!guardou) return { ok: false, codigo: "CHEIO" };
      return servidor.entrar(segredo, { link, nome, cpf, sou_eu }, descricao);
    };
    let r = await pedir();
    if (r.dados?.motivo === "de_novo") {
      segredo = null; // este já é de outra empresa
      r = await pedir();
    }

    if (!r.ok) {
      const motivo =
        { ENTRADA: r.dados?.motivo, LIMITE: "limite", CHEIO: "cheio" }[r.codigo] ?? "sem_sinal";
      if (motivo === "nao_existe")
        await naVez(async () => {
          const links_velhos = [...estado.links_velhos, link].slice(-20);
          await banco.gravarMeta({ entrada: null, links_velhos });
          await recarregar();
        });
      return { ok: false, motivo, nome: r.dados?.nome, outra: r.dados?.outra };
    }

    const entrou = await naVez(async () => {
      if (valia && segredo !== celular.segredo) await fecharRascunhos(() => true); // era de outra empresa
      const meta = {
        ...(rota ? dizerQuem({ ...r.dados.pessoa, cpf }) : {}),
        celular: { segredo, link, caiu: null },
        link,
        entrada: null,
      };
      await trocarBase(prepararBase(r.dados.base, agora()), meta, rota ? { rota } : {});
      return true;
    });
    if (!entrou) return { ok: false, motivo: "cheio" };
    enviar();
    baixarFotos();
    return { ok: true };
  }

  /** Sem internet, ou com o celular já conhecido: a equipe que está aqui basta. `sou`: a resposta do "Você é...?". */
  async function entrarAqui({ nome, cpf, sou }) {
    let ela = sou;
    if (ela === undefined) {
      const equipe = equipeInteira(estado.base?.caminhoes ?? []);
      const { pessoa, talvez } = await reconhecer({ nome, cpf }, equipe, codigoDe);
      if (!pessoa && talvez.length) return { ok: false, motivo: "nome", pessoas: talvez };
      ela = pessoa;
    }
    const pessoa = ela ? { id: ela.id, nome: ela.nome, cpf } : { id: null, nome: nome.trim(), cpf }; // fora da lista também confere; o escritório vê quem foi
    await banco.gravarMeta(dizerQuem(pessoa));
    await recarregar({ rota: INICIO });
    return { ok: true };
  }

  async function gravarFeito({ apagar, registros, rota }) {
    await banco.gravarToque({ apagar, registros: comSegredo(registros), meta: { aberto: null } });
    await recarregar({ rota });
    enviar();
  }

  const rotaDepoisDe = (r, feito) => {
    const { caminhao_id } = r;
    if (r.tipo === "vistoria") return { nome: "inicio", recado: "Ferramentas conferidas." };
    if (r.tipo === "laudos") return { nome: "inicio", recado: "Laudos conferidos." };
    if (r.tipo === "guia")
      return { nome: "resposta", parte: "guia", ruins: feito.ruins, caminhao_id };
    return feito.parou
      ? { nome: "resposta", parte: feito.area, caminhao_id }
      : { nome: "inicio", recado: "Anotado. O gestor vai ver." };
  };

  return {
    estado: () => estado,
    ouvir(f) {
      ouvintes.add(f);
      return () => ouvintes.delete(f);
    },
    recarregar,
    enviar,
    baixar,
    conferirCaminhao,
    irPara: (rota) => por({ rota }),
    /** A versão nova da página não entra enquanto alguém escreve o nome. */
    digitar: (digitando) => por({ digitando }),
    tentarDeNovo: () => por({ cheio: false }),

    /** Abre a página: volta para a pergunta em que a pessoa estava. `caminhao`: o do código colado nele. */
    async iniciar({ link = null, caminhao = null } = {}) {
      await recarregar();
      const lido = caminhao && estaNaLista(caminhao) ? caminhao : null;
      await porTras(() =>
        banco.gravarMeta({
          ...(link && !estado.links_velhos.includes(link) ? { link } : {}),
          ...(lido ? escolher(lido) : {}),
        })
      );
      await recarregar();
      await porTras(virarODia);
      const aberto = estado.rascunhos.find((r) => r.id === estado.aberto);
      // leu o código de outro caminhão: é nele que a pessoa quer mexer. As ferramentas dela vão junto
      const aqui = aberto && (!lido || aberto.caminhao_id === lido || aberto.de === "eletricista");
      por({
        pronto: true,
        rota: aqui && ctx(aberto) ? { nome: "trabalho", id: aberto.id } : INICIO,
      });
      const pessoa = pessoaDe(estado, agora());
      const novo = linkDe(estado);
      const trocouDeLink = celularVale(estado) && novo && novo !== estado.celular.link;
      const entrou = trocouDeLink && pessoa && conectado() && (await entrarPelaInternet(pessoa)).ok;
      if (!entrou) await baixar();
      await enviar();
    },

    /** A página voltou para a frente, o sinal voltou, ou passou um minuto. */
    async acordar() {
      if (!estado.pronto) return;
      await naVez(() => recarregar()); // o sw.js pode ter enviado enquanto a página dormia
      if (estado.rascunhos.some((r) => passouDoPrazo(r, agora()) || largouRuim(r, agora())))
        await naVez(() => porTras(virarODia));
      const velha = Date.parse(estado.base?.baixada_em ?? 0) < agora() - 10 * 60_000;
      if (velha && estado.rota.nome !== "trabalho") await baixar();
      await enviar();
    },

    /** O que a câmera leu: o link da equipe ou o código colado no caminhão. */
    abrirCodigo: ({ link = null, caminhao = null }) =>
      naVez(async () => {
        await banco.gravarMeta({
          ...(link ? { link, links_velhos: estado.links_velhos.filter((l) => l !== link) } : {}),
          ...(caminhao && estaNaLista(caminhao) ? escolher(caminhao) : {}),
        });
        await recarregar({ rota: INICIO });
      }),

    /**
     * Nome e CPF digitados. { ok } ou { ok: false, motivo, pessoas?, nome?, outra? }. No motivo "nome" a tela pergunta
     * "Você é...?" e chama de novo com `sou` (quando vieram `pessoas`) ou `sou_eu` (quando veio só o `nome`, do
     * servidor). `outra`: o link é de outra empresa, que não achou a pessoa; ela confere os números ou usa `deixarLink`.
     */
    async identificar(quem) {
      const link = linkDe(estado);
      const vale = celularVale(estado) && !semCaminhoes(estado);
      if (!vale || (conectado() && link && link !== estado.celular.link)) {
        por({ entrando: true });
        try {
          const rota = estado.celular ? INICIO : { nome: "boas_vindas" };
          const r = await entrarPelaInternet(quem, rota);
          if (r.ok || r.motivo === "nome" || r.outra || !vale) return r;
        } finally {
          por({ entrando: false });
        }
      }
      return (await naVez(() => entrarAqui(quem))) ?? { ok: false, motivo: "cheio" };
    },

    /** O link que a pessoa abriu não é o dela: o celular continua na empresa em que já está. */
    deixarLink: () =>
      naVez(async () => {
        await banco.gravarMeta({ link: null, entrada: null });
        await recarregar();
      }),

    escolherCaminhao: (id) =>
      umPorVez(async () => {
        await banco.gravarMeta(escolher(id));
        await recarregar({ rota: INICIO });
      }),

    comecar: (tarefa) =>
      umPorVez(async () => {
        const pessoa = pessoaDe(estado, agora());
        const caminhao = caminhaoAgora(estado, agora());
        if (!pessoa || !caminhao) return por({ rota: INICIO });
        const aviso = tarefa === "aviso";
        if (aviso) await fecharRascunhos((r) => r.tipo === "aviso"); // o que largou no meio vai como está
        const parado = !aviso && rascunhoDa(estado.rascunhos, tarefa, caminhao.id, pessoa);
        const r = parado
          ? retomar(parado)
          : comecarTrabalho(tarefa, {
              id: novoId(),
              caminhao: vistoDe(estado, caminhao.id, agora()),
              pessoa,
              agora: agora().toISOString(),
            });
        await banco.gravarToque({ rascunho: r, meta: { aberto: r.id } });
        await recarregar({ rota: { nome: "trabalho", id: r.id } });
        enviar();
      }),

    async tocar(acao) {
      if (estado.terminando) return undefined;
      return (acao.tipo === "numero_lido" ? naVez : umPorVez)(async () => {
        const r = estado.rascunhos.find((x) => x.id === estado.rota.id);
        const contexto = r && ctx(r);
        if (!contexto) return por({ rota: INICIO });
        const { r: novo, registros, sair, feito } = agir(r, acao, contexto);
        if (feito) return gravarFeito({ apagar: [r.id], registros, rota: rotaDepoisDe(r, feito) });
        await banco.gravarToque({
          rascunho: novo,
          registros: comSegredo(registros),
          meta: sair ? { aberto: null } : {},
        });
        await recarregar(sair ? { rota: INICIO } : {});
        if (registros.length) enviar();
      });
    },

    /** Fim do checklist. Com sinal, pergunta antes se outro celular deixou defeito em aberto. */
    async terminar() {
      const oRascunho = () => estado.rascunhos.find((x) => x.id === estado.rota.id);
      if (estado.terminando || !oRascunho()) return;
      por({ terminando: true });
      try {
        await conferirCaminhao(oRascunho().caminhao_id);
        await naVez(async () => {
          const r = oRascunho();
          const contexto = r && ctx(r);
          if (!contexto) return por({ rota: INICIO });
          const registro = registroDoChecklist(r, contexto, respostaDoCaminhao(contexto.caminhao));
          await gravarFeito({
            apagar: [r.id],
            registros: [registro],
            rota: { nome: "resposta", parte: r.parte, caminhao_id: r.caminhao_id },
          });
        });
      } finally {
        por({ terminando: false });
      }
    },

    /** "Ele liberou": respostas = [{ problema_id, disse: consertado | nao_defeito }] */
    liberar: ({ papel, respostas, parte, caminhao_id }) =>
      umPorVez(async () => {
        const feito_por = pessoaDe(estado, agora());
        if (!feito_por) return por({ rota: INICIO });
        const registros = respostas.map(({ problema_id, disse }) => ({
          id: novoId(),
          tipo: "liberacao",
          dados: {
            caminhao_id,
            problema_id,
            quem: papel,
            pessoa_id: estado.base[papel]?.id ?? null,
            disse,
            feito_em: agora().toISOString(),
            feito_por,
          },
        }));
        await gravarFeito({
          apagar: [],
          registros,
          rota: { nome: "resposta", parte, caminhao_id },
        });
      }),

    /** Guarda a foto ou o áudio antes de a tela mudar. null = o celular está sem espaço. */
    async guardarArquivo({ bytes, mime, sha256 }) {
      const a = { id: novoId(), sha256, tirada_em: agora().toISOString() };
      try {
        await banco.guardarArquivo(
          { ...a, mime, ponto: null, ordem: agora().getTime(), registrado: false, liberado: false },
          bytes
        );
        return a;
      } catch {
        return null;
      }
    },

    lerBytes: (id) => banco.lerBytes(id),
    lerReferencia: (id) => banco.lerReferencia(id),

    /** O número que a IA leu na foto, ou null: aí a pessoa digita. `tipo`: km ou litros. */
    async lerFoto(arquivo, tipo) {
      const bytes = arquivo?.id && (await banco.lerBytes(arquivo.id));
      if (!bytes || !celularVale(estado) || !conectado()) return null;
      const r = await servidor.lerFoto(estado.celular.segredo, bytes, tipo);
      return (r.ok && r.dados.numero) || null;
    },
  };
}

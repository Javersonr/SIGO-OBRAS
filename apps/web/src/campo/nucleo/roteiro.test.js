import { describe, expect, it } from "vitest";
import { telaDaResposta, telaDoTrabalho } from "./telas.js";
import { munckComDefeito } from "./situacao.js";
import { agir, arquivosDoRascunho, fecharPelaMetade } from "./trabalho.js";
import { passos } from "./checklist.js";
import {
  caminhao,
  celular,
  comecarNo,
  FERRAMENTAS,
  lerGuia,
  lerModelo,
  passear,
  PESSOAS,
  sorteio,
  tocar,
} from "./testes/passeio.js";

const modelo = lerModelo();
const AGORA = "2026-03-02T10:00:00.000Z"; // 7h em Brasília

function preparar({
  pessoa = PESSOAS.ana,
  base = caminhao(),
  online = false,
  tarefa = "motorista",
  ferramentas,
} = {}) {
  const cel = celular({
    modelo,
    base,
    pessoa,
    agora: AGORA,
    online,
    aleatorio: sorteio(7),
    ferramentas,
  });
  let r = comecarNo(cel, tarefa, { pessoa });
  let fim = null;
  let feito = null;
  const tela = () => telaDoTrabalho(r, cel.ctx());
  const toque = (acao) => {
    const passo = tocar(cel, r, typeof acao === "string" ? { tipo: acao } : acao);
    r = passo.r;
    fim = passo.fim;
    feito = passo.feito;
    return tela;
  };
  const foto = () => toque({ tipo: "foto", arquivo: cel.novoArquivo() });
  /** Um toque em BOM ou RUIM, com a foto que ele tira. */
  const olhar = (tipo) =>
    toque(tela().tipo === "olhar" ? { tipo, foto: cel.novoArquivo() } : { tipo });
  /** Responde BOM (e que não tem mais defeito, nem abasteceu) até chegar na tela com este id. */
  const ate = (id) => {
    for (let n = 0; n < 60 && tela().id !== id; n += 1) {
      const t = tela();
      if (t.tipo === "foto") foto();
      else if (t.tipo === "numeros") toque({ tipo: "numero_digitado", numero: 45010 });
      else if (t.tipo === "recado") toque("visto");
      else if (["mais", "abasteceu"].includes(t.id)) toque("nao");
      else if (t.botoes.some((b) => b.acao.tipo === "bom")) olhar("bom");
      else toque(t.botoes.at(-1).acao);
    }
    expect(tela().id).toBe(id);
  };
  return { cel, tela, toque, foto, olhar, ate, r: () => r, fim: () => fim, feito: () => feito };
}

const dadosDe = (c, tipo) => c.cel.registros.filter((x) => x.tipo === tipo).map((x) => x.dados);

describe("checklist do motorista", () => {
  it("faz as perguntas na ordem: munck, volta por fora, cabine, KM e abastecimento", () => {
    const c = preparar();
    expect(c.tela().titulo).toBe("Quem vai operar o munck hoje?");
    c.toque("sim");
    const lista = passos(c.r(), c.cel.ctx());
    const ids = lista.map((p) => p.id);
    expect(ids.slice(0, 2)).toEqual(["quem_opera", "item:munck_oleo_mangueiras"]);
    expect(ids[7]).toBe("item:farois_lanternas");
    expect(lista.filter((p) => p.item)).toHaveLength(26);
    expect(lista.filter((p) => p.item?.foto)).toHaveLength(20);
    expect(ids.slice(-5)).toEqual([
      "item:combustivel_oleo_agua",
      "mais",
      "km",
      "abasteceu",
      "conferir",
    ]);
    expect(c.tela().progresso).toEqual({ n: 1, total: 29 });
  });

  it("só pergunta o que o caminhão tem", () => {
    const base = caminhao({
      tem_munck: false,
      tem_cesto: false,
      tem_banheiro: false,
      tem_tacografo: false,
    });
    const c = preparar({ base });
    const lista = passos(c.r(), c.cel.ctx());
    expect(lista.filter((p) => p.item)).toHaveLength(17);
    expect(lista.filter((p) => p.item?.foto)).toHaveLength(12);
    expect(lista[0].id).toBe("item:farois_lanternas");
  });

  it("um toque em BOM responde e já guarda a foto do item", () => {
    const c = preparar();
    c.toque("sim");
    expect(c.tela()).toMatchObject({
      tipo: "olhar",
      titulo: "Óleo e mangueiras",
      botoes: [{ rotulo: "RUIM" }, { rotulo: "BOM" }],
    });
    c.olhar("bom");
    expect(c.r().itens.munck_oleo_mangueiras).toEqual({ resposta: "ok" });
    expect(c.r().fotos.munck_oleo_mangueiras.sha256).toHaveLength(64);
    expect(c.tela().id).toBe("item:munck_braco_cesto");
  });

  it("tudo bom: uma foto por item, a do painel no fim, e PODE SAIR", () => {
    const c = preparar();
    c.ate("conferir");
    expect(c.tela().fotos).toHaveLength(21);
    expect(c.tela().fotos.at(-1)).toMatchObject({ chave: "km", nome: "45.010 km" });
    c.toque("terminar");
    const [d] = dadosDe(c, "checklist");
    expect(d).toMatchObject({
      parte: "motorista",
      terminado: true,
      resposta: "pode_sair",
      km: 45010,
      opera_tambem: true,
      sem_internet: true,
    });
    expect(d.itens).toHaveLength(26);
    expect(d.itens.every((i) => i.resposta === "ok")).toBe(true);
    expect(d.arquivos).toHaveLength(21);
    expect(d.arquivos.at(-1).ponto).toBe("km");
    expect(d.arquivos.every((a) => a.sha256 && a.n === 1)).toBe(true);
    expect(d.feito_por).toEqual(PESSOAS.ana);
    expect(d.abastecimento).toBeUndefined();
    expect(telaDaResposta(c.cel.visto(), "motorista")).toMatchObject({
      tom: "verde",
      titulo: "PODE SAIR",
    });
  });

  it("não consegue tirar a foto: diz por quê e responde a mesma pergunta", () => {
    const c = preparar();
    c.ate("item:estepe");
    c.toque({ tipo: "sem_foto", motivo: "Está escuro" });
    expect(c.tela()).toMatchObject({
      tipo: "pergunta",
      titulo: "Estepe",
      desenho: "estepe",
      outra_foto: true,
    });
    c.toque("bom");
    c.ate("conferir");
    c.toque("terminar");
    const [d] = dadosDe(c, "checklist");
    expect(d.arquivos.find((a) => a.ponto === "estepe")).toEqual({
      id: expect.any(String),
      ponto: "estepe",
      n: 1,
      motivo: "Está escuro",
    });
  });

  it("celular sem espaço: a resposta vale, e o motivo vai no lugar da foto", () => {
    const c = preparar();
    c.ate("item:estepe");
    c.toque({ tipo: "bom", foto: { motivo: "Sem espaço no celular" } });
    expect(c.r().itens.estepe).toEqual({ resposta: "ok" });
    expect(c.r().fotos.estepe).toEqual({ motivo: "Sem espaço no celular" });
  });

  it("defeito que impede: vai na hora, manda parar e deixa continuar", () => {
    const c = preparar();
    c.ate("item:pneu_frente_motorista");
    c.olhar("ruim"); // o toque já tirou a foto: não pede outra
    expect(c.tela()).toMatchObject({ tipo: "defeitos", titulo: "O que tem?" });
    const { id, sha256 } = c.tela().fotos[0];
    c.toque({ tipo: "escolher", valor: "Careca" });
    expect(c.tela().titulo).toBe("Já consertou agora?");
    expect(c.cel.registros).toHaveLength(0);
    c.toque("nao");
    const [p] = dadosDe(c, "problema");
    expect(p).toMatchObject({
      origem: "checklist",
      item: "pneu_frente_motorista",
      texto: "Careca",
      modelo_versao: 1,
    });
    expect(p.arquivos).toEqual([expect.objectContaining({ id, sha256, ponto: "dano", n: 1 })]);
    expect(c.tela()).toMatchObject({ titulo: "NÃO SAIA", tom: "vermelho", ligar: true });
    c.toque("continuar");
    expect(c.tela().id).toBe("item:lado_motorista");
    c.ate("conferir");
    expect(c.tela().fotos.some((f) => f.chave === "pneu_frente_motorista")).toBe(false);
    c.toque("terminar");
    const [d] = dadosDe(c, "checklist");
    expect(d.resposta).toBe("nao_saia");
    expect(d.itens.find((i) => i.chave === "pneu_frente_motorista")).toMatchObject({
      resposta: "problema",
      problema_id: c.cel.registros[0].id,
    });
    expect(d.arquivos.some((a) => a.id === id)).toBe(false); // a foto viaja uma vez só, com o defeito
    expect(telaDaResposta(c.cel.visto(), "motorista")).toMatchObject({
      titulo: "NÃO SAIA",
      linhas: ["Pneu da frente, lado do motorista: Careca"],
      liberar: true,
    });
  });

  it("consertou na hora: o item fica bom, e as fotos vão junto do checklist", () => {
    const c = preparar();
    c.ate("item:farois_lanternas");
    c.olhar("ruim");
    c.toque("mais_foto");
    expect(c.tela()).toMatchObject({ tipo: "foto", titulo: "Tire foto do defeito, de perto" });
    c.foto();
    c.toque({ tipo: "escolher", valor: "Farol queimado" });
    c.toque("sim");
    expect(c.cel.registros).toHaveLength(0);
    c.ate("conferir");
    c.toque("terminar");
    const [d] = dadosDe(c, "checklist");
    expect(d.itens.find((i) => i.chave === "farois_lanternas")).toEqual({
      chave: "farois_lanternas",
      resposta: "ok",
      trocou: true,
      texto: "Farol queimado",
    });
    expect(d.arquivos.filter((a) => a.ponto.endsWith("farois_lanternas"))).toEqual([
      expect.objectContaining({ ponto: "item:farois_lanternas", n: 1 }),
      expect.objectContaining({ ponto: "farois_lanternas", n: 1 }),
    ]);
    expect(d.resposta).toBe("pode_sair");
  });

  it.each([
    ["sim", true],
    ["nao", false],
  ])("farol: vai rodar de noite? %s", (resposta, impede) => {
    const c = preparar();
    c.ate("item:farois_lanternas");
    c.olhar("ruim");
    c.toque({ tipo: "escolher", valor: "Farol queimado" });
    c.toque("nao");
    expect(c.tela().titulo).toBe("Vai rodar de noite ou na chuva hoje?");
    c.toque(resposta);
    expect(c.cel.visto().parado.caminhao).toBe(impede);
    expect(c.tela().tipo).toBe(impede ? "resultado" : "recado");
    expect(dadosDe(c, "problema")[0].noite_ou_chuva).toBe(impede);
  });

  it("microfone fechado e quem não escreve: manda só a foto e segue", () => {
    const c = preparar();
    c.ate("item:munck_sapatas");
    c.olhar("ruim");
    c.toque("outra_coisa");
    expect(c.tela().so_foto).toBe("MANDAR SÓ A FOTO");
    c.toque({ tipo: "escrever", texto: "" });
    expect(c.tela().titulo).toBe("Já consertou agora?");
    c.toque("nao");
    expect(dadosDe(c, "problema")[0]).toMatchObject({
      texto: "Veja a foto",
      arquivos: [{ ponto: "dano", n: 1 }],
    });
  });

  it("problema só no munck: pode sair, sem usar o munck", () => {
    const c = preparar();
    c.ate("item:munck_sapatas");
    c.toque({ tipo: "sem_foto", motivo: "Está escuro" });
    c.toque("ruim"); // não deu para tirar: não pede de novo
    c.toque("outra_coisa");
    c.toque({ tipo: "audio", arquivo: c.cel.novoArquivo() });
    c.toque("nao");
    expect(c.tela().titulo).toBe("NÃO USE O MUNCK NEM O CESTO");
    expect(dadosDe(c, "problema")[0]).toMatchObject({
      texto: null,
      arquivos: [
        { ponto: "dano", n: 1, motivo: "Está escuro" },
        { ponto: "audio", n: 1 },
      ],
    });
    c.ate("conferir");
    c.toque("terminar");
    expect(dadosDe(c, "checklist")[0].resposta).toBe("sem_munck");
    expect(telaDaResposta(c.cel.visto(), "motorista")).toMatchObject({
      titulo: "PODE SAIR",
      avisos: ["NÃO USE O MUNCK NEM O CESTO"],
    });
  });

  it("quem opera o munck: só as perguntas dele, com o nome e o CPF de quem fez", () => {
    const c = preparar({ pessoa: PESSOAS.beto, tarefa: "operador" });
    c.ate("conferir");
    expect(c.tela().fotos).toHaveLength(6);
    c.toque("terminar");
    expect(dadosDe(c, "checklist")[0]).toMatchObject({
      parte: "operador",
      feito_por: PESSOAS.beto,
    });
    expect(telaDaResposta(c.cel.visto(), "operador").titulo).toBe("PODE USAR O MUNCK");
  });
});

describe("mais alguma coisa estragada", () => {
  const contar = (c, da) => {
    c.toque("sim");
    expect(c.tela()).toMatchObject({ tipo: "foto", titulo: "Tire foto do defeito, de perto" });
    c.foto();
    expect(c.tela()).toMatchObject({ tipo: "defeitos", titulo: "Fale o que tem" });
    c.toque("outra_coisa");
    c.toque({ tipo: "audio", arquivo: c.cel.novoArquivo() });
    expect(c.tela().titulo).toBe("Dá para rodar assim?");
    c.toque(da);
  };

  it("SIM: foto, voz, e a pergunta volta até o NÃO; depois vem o painel", () => {
    const c = preparar();
    c.ate("mais");
    expect(c.tela()).toMatchObject({ titulo: "Tem mais alguma coisa estragada?" });
    contar(c, "sim");
    c.toque("visto");
    expect(c.tela().id).toBe("mais");
    contar(c, "nao");
    expect(c.tela().titulo).toBe("NÃO SAIA");
    c.toque("continuar");
    c.toque("nao");
    expect(c.tela().titulo).toBe("Agora o painel, com o KM");
    c.ate("conferir");
    c.toque("terminar");
    expect(dadosDe(c, "problema").map((p) => [p.origem, p.item, p.da_para_usar])).toEqual([
      ["foto_dano", null, true],
      ["foto_dano", null, false],
    ]);
    const [d] = dadosDe(c, "checklist");
    expect(d.itens).toHaveLength(26);
    expect(d.resposta).toBe("nao_saia");
  });

  it("tocou SIM sem querer: a seta volta para a pergunta", () => {
    const c = preparar();
    c.ate("mais");
    ["sim", "voltar"].forEach(c.toque);
    expect(c.tela().id).toBe("mais");
    expect(c.cel.registros).toHaveLength(0);
  });
});

describe("defeito já avisado", () => {
  const aberto = (mudar) => ({
    id: "00000000-0000-4000-8000-00000000d001",
    item: "extintor_triangulo_macaco",
    titulo: "Extintor, triângulo e macaco",
    texto: "Extintor vencido ou vazio",
    area: "caminhao",
    parado: false,
    situacao: "programada",
    data_limite: "2026-03-20",
    visto_por: "Caio Ajudante",
    visto_em: "2026-02-27T10:00:00.000Z",
    ...mudar,
  });
  const chegar = (problema) => {
    const c = preparar({ base: caminhao({ problemas: [problema] }) });
    c.ate(`item:${problema.item}`);
    expect(c.tela().faixa).toContain("Já avisado");
    return c;
  };

  it("igual: soma um aviso e não abre outro", () => {
    const c = chegar(aberto());
    c.toque("ruim");
    expect(c.tela()).toMatchObject({
      titulo: "É este mesmo defeito?",
      destaque: "Extintor vencido ou vazio",
      dica: "Conserto marcado até 20/03",
    });
    c.toque("sim");
    expect(c.tela().titulo).toBe("Piorou?");
    c.toque("nao");
    expect(dadosDe(c, "registro")).toEqual([
      expect.objectContaining({ tipo: "igual", problema_id: aberto().id }),
    ]);
    expect(dadosDe(c, "problema")).toHaveLength(0);
  });

  it("piorou e não dá para usar: para o caminhão", () => {
    const c = chegar(aberto());
    ["ruim", "sim", "sim"].forEach(c.toque);
    c.foto();
    expect(c.tela().titulo).toBe("Dá para usar até consertar?");
    c.toque("nao");
    expect(c.tela().titulo).toBe("NÃO SAIA");
    expect(dadosDe(c, "registro")[0]).toMatchObject({ tipo: "piorou", da_para_usar: false });
    expect(c.cel.visto().parado.caminhao).toBe(true);
  });

  it("com foto no item: a do toque fica no checklist, e só o que piorou pede outra", () => {
    const c = chegar(aberto({ item: "estepe", texto: "Murcho" }));
    c.olhar("ruim");
    ["sim", "sim"].forEach(c.toque);
    expect(c.tela()).toMatchObject({ tipo: "foto", titulo: "Tire foto do defeito, de perto" });
    c.foto();
    c.toque("sim");
    expect(dadosDe(c, "registro")[0].arquivos).toHaveLength(1);
    c.toque("visto");
    c.ate("conferir");
    c.toque("terminar");
    const [{ arquivos }] = dadosDe(c, "checklist");
    expect(arquivos.find((a) => a.ponto === "estepe").sha256).toHaveLength(64);
  });

  it("o aviso que chegou tarde e não parou o caminhão não esconde o de agora", () => {
    const base = caminhao({
      problemas: [aberto({ item: "freio", para: true, atrasado: true, situacao: "decidir" })],
    });
    const c = preparar({ base });
    c.ate("item:freio");
    c.toque("ruim");
    expect(c.tela().titulo).toBe("Tire foto do defeito, de perto");
  });

  it("é outro defeito no mesmo item: abre um novo", () => {
    const c = chegar(aberto());
    ["ruim", "nao"].forEach(c.toque);
    expect(c.tela().tipo).toBe("foto");
    c.foto();
    c.toque({ tipo: "escolher", valor: "Falta o triângulo" });
    c.toque("nao");
    expect(dadosDe(c, "problema")).toHaveLength(1);
  });

  it("farol já avisado: pergunta de novo se vai rodar de noite", () => {
    const c = chegar(aberto({ item: "farois_lanternas", texto: "Farol queimado" }));
    c.olhar("ruim");
    c.toque("sim");
    expect(c.tela().titulo).toBe("Vai rodar de noite ou na chuva hoje?");
    c.toque("sim");
    expect(dadosDe(c, "registro")[0]).toMatchObject({ tipo: "piorou", da_para_usar: false });
  });

  it("já parado: não pergunta mais nada e continua parado", () => {
    const c = chegar(
      aberto({ item: "freio", texto: "Não segura", parado: true, situacao: "decidir" })
    );
    ["ruim", "sim"].forEach(c.toque);
    expect(dadosDe(c, "registro")[0].tipo).toBe("de_novo");
    expect(c.tela().titulo).toBe("NÃO SAIA");
  });

  it("liberado por telefone e ruim de novo: é defeito novo e para outra vez", () => {
    const base = caminhao({
      problemas: [aberto({ item: "freio", texto: "Não segura", situacao: "confirmar_telefone" })],
    });
    const c = preparar({ base });
    c.ate("item:freio");
    expect(c.tela().faixa).toBeNull();
    c.toque("ruim");
    expect(c.tela()).toMatchObject({ tipo: "foto", titulo: "Tire foto do defeito, de perto" });
    c.foto();
    c.toque({ tipo: "escolher", valor: "Não segura" });
    c.toque("nao");
    expect(c.tela().titulo).toBe("NÃO SAIA");
    expect(dadosDe(c, "problema")).toHaveLength(1);
  });

  it("tocou BOM: o gestor fica sabendo que disseram que consertou, e nada é liberado sozinho", () => {
    const c = chegar(
      aberto({ item: "freio", texto: "Não segura", parado: true, situacao: "decidir" })
    );
    c.toque("bom");
    c.ate("conferir");
    c.toque("terminar");
    const [d] = dadosDe(c, "checklist");
    expect(d.itens.find((i) => i.chave === "freio")).toMatchObject({
      resposta: "ok",
      trocou: true,
      texto: "Já consertaram",
    });
    expect(d.resposta).toBe("nao_saia");
  });
});

describe("KM do painel", () => {
  const ateKm = (online) => {
    const c = preparar({ online });
    c.ate("km");
    expect(c.tela()).toMatchObject({ tipo: "foto", titulo: "Agora o painel, com o KM" });
    c.foto();
    return c;
  };
  const lido = (numero) => ({ tipo: "numero_lido", numero });
  const digitado = (numero) => ({ tipo: "numero_digitado", numero });

  it("com sinal, a IA lê e a pessoa confirma", () => {
    const c = ateKm(true);
    expect(c.tela()).toMatchObject({ tipo: "lendo", ler: "km" });
    c.toque(lido(45123));
    expect(c.tela()).toMatchObject({
      titulo: "É este número?",
      numero: "45.123",
      unidade: "km",
      alerta: false,
    });
    c.toque("sim");
    expect(c.tela().id).toBe("abasteceu");
    expect(c.r().km).toMatchObject({ valor: 45123, confirmada: false });
  });

  it("leu errado: a pessoa digita", () => {
    const c = ateKm(true);
    c.toque(lido(15123));
    expect(c.tela().dica).toBe("É menor que o último: 45.000");
    c.toque("nao");
    expect(c.tela()).toMatchObject({ tipo: "numeros", ultima: "45.000", casas: 7 });
    c.toque(digitado(45124));
    expect(c.r().km).toMatchObject({ valor: 45124, confirmada: false });
  });

  it("número estranho confirmado leva a marca", () => {
    const c = ateKm(false);
    c.toque(digitado(44000));
    expect(c.tela()).toMatchObject({ titulo: "É este número?", alerta: true });
    c.toque("sim");
    c.ate("conferir");
    c.toque("terminar");
    expect(dadosDe(c, "checklist")[0]).toMatchObject({ km: 44000, km_confirmada: true });
  });

  it("não dá para ver: segue sem KM, com o motivo", () => {
    const c = ateKm(true);
    c.toque(lido(null));
    c.toque({ tipo: "numero_nao_da", motivo: "Painel apagado" });
    c.ate("conferir");
    c.toque("terminar");
    const [d] = dadosDe(c, "checklist");
    expect(d.km).toBeUndefined();
    expect(d.km_motivo).toBe("Painel apagado");
  });

  it("voltar tira outra foto do painel; na foto, volta para a pergunta de antes", () => {
    const c = ateKm(true);
    c.toque("voltar");
    expect(c.tela()).toMatchObject({ tipo: "foto", id: "km" });
    c.toque("voltar");
    expect(c.tela().id).toBe("mais");
    c.toque("voltar");
    expect(c.tela()).toMatchObject({ id: "item:combustivel_oleo_agua", resposta: "bom" });
  });

  it("o sinal voltou depois da foto: a tela de digitar não muda debaixo do dedo", () => {
    const c = ateKm(false);
    expect(c.tela().tipo).toBe("numeros");
    c.cel.estado.online = true;
    expect(c.tela().tipo).toBe("numeros");
  });

  it("voltar para o KM já respondido mostra o número e pergunta de novo", () => {
    const c = ateKm(false);
    c.toque(digitado(45010));
    c.toque("voltar");
    expect(c.tela()).toMatchObject({ titulo: "É este número?", numero: "45.010" });
    c.toque("sim");
    expect(c.r().km).toMatchObject({ valor: 45010, confirmada: false });
    expect(c.tela().id).toBe("abasteceu");
  });
});

describe("abastecimento e km por litro", () => {
  // última vez que encheu: 44.600 km; a KM de hoje: 45.010; andou 410
  const abastecer = ({ online = false, base } = {}) => {
    const c = preparar({ online, base });
    c.ate("abasteceu");
    expect(c.tela()).toMatchObject({ titulo: "Abasteceu?", dica: "Depois do último checklist" });
    c.toque("sim");
    expect(c.tela()).toMatchObject({ tipo: "foto", titulo: "Foto do comprovante" });
    return c;
  };
  const digitar = (c, numero) => c.toque({ tipo: "numero_digitado", numero });
  const terminar = (c) => {
    c.ate("conferir");
    c.toque("terminar");
    return dadosDe(c, "checklist").at(-1);
  };

  it("encheu: faz a conta, mostra ao motorista e manda para o gestor", () => {
    const c = abastecer();
    c.foto();
    expect(c.tela()).toMatchObject({ tipo: "numeros", titulo: "Quantos litros?", casas: 3 });
    digitar(c, 108);
    expect(c.tela().titulo).toBe("Encheu o tanque?");
    c.toque("sim");
    expect(c.tela()).toMatchObject({
      tipo: "resultado",
      titulo: "3,8 km por litro",
      linhas: ["Andou 410 km com 108 litros", "Na última vez: 3,6"],
    });
    c.toque("continuar");
    expect(c.tela().fotos.at(-1)).toMatchObject({ chave: "comprovante", nome: "108 litros" });
    const d = terminar(c);
    expect(d.abastecimento).toEqual({ litros: 108, encheu: true, media: 3.8 });
    expect(d.arquivos.at(-1)).toMatchObject({ ponto: "comprovante", n: 1 });
    // o próximo checklist deste celular já parte daqui, mesmo sem internet
    expect(c.cel.visto()).toMatchObject({
      km_atual: 45010,
      abastecimento: { km: 45010, litros: 0, media: 3.8 },
    });
  });

  it("com sinal, a IA lê os litros do comprovante, com vírgula", () => {
    const c = preparar({ online: true });
    c.ate("km");
    c.foto();
    c.toque({ tipo: "numero_lido", numero: 45010 });
    ["sim", "sim"].forEach(c.toque);
    c.foto();
    expect(c.tela()).toMatchObject({ tipo: "lendo", ler: "litros" });
    c.toque({ tipo: "numero_lido", numero: 108.45 });
    expect(c.tela()).toMatchObject({ numero: "108,45", unidade: "litros", alerta: false });
    ["sim", "sim"].forEach(c.toque);
    expect(c.tela().titulo).toBe("3,8 km por litro");
  });

  it("não encheu: guarda os litros, e a conta sai na próxima vez", () => {
    const c = abastecer();
    c.foto();
    digitar(c, 50);
    c.toque("nao");
    expect(c.tela()).toMatchObject({
      tipo: "recado",
      texto: "A média sai na próxima vez que encher o tanque.",
    });
    c.toque("visto");
    expect(terminar(c).abastecimento).toEqual({ litros: 50, encheu: false });
    expect(c.cel.visto().abastecimento).toEqual({ km: 44600, litros: 50, media: 3.6 });
  });

  it("primeira vez do caminhão: ainda não tem de onde contar", () => {
    const base = caminhao({ abastecimento: { km: null, litros: 0, media: null } });
    const c = abastecer({ base });
    c.foto();
    digitar(c, 108);
    c.toque("sim");
    expect(c.tela().texto).toBe("A média sai na próxima vez que encher o tanque.");
    c.toque("visto");
    expect(terminar(c).abastecimento).toEqual({ litros: 108, encheu: true });
    expect(c.cel.visto().abastecimento).toEqual({ km: 45010, litros: 0, media: null });
  });

  it("conta que não fecha: pergunta os litros mais uma vez e deixa para o gestor", () => {
    const c = abastecer();
    c.foto();
    digitar(c, 8); // faltou um algarismo: daria 51 km por litro
    c.toque("sim");
    expect(c.tela()).toMatchObject({
      titulo: "É este número?",
      numero: "8",
      alerta: true,
      dica: "Andou 410 km. Olhe no comprovante",
    });
    c.toque("sim");
    expect(c.tela().texto).toBe("O gestor vai conferir os litros.");
    c.toque("visto");
    expect(terminar(c).abastecimento).toEqual({ litros: 8, encheu: true });
  });

  it("conta que não fecha: a pessoa corrige, e a média sai", () => {
    const c = abastecer();
    c.foto();
    digitar(c, 8);
    ["sim", "nao"].forEach(c.toque);
    digitar(c, 108);
    expect(c.tela().titulo).toBe("3,8 km por litro");
  });

  it("sem comprovante e sem saber os litros: segue, com os motivos", () => {
    const c = abastecer();
    c.toque({ tipo: "sem_foto", motivo: "Não tenho o comprovante" });
    c.toque({ tipo: "numero_nao_da", motivo: "Não conseguiu ver o número" });
    c.toque("sim");
    c.toque("visto");
    const d = terminar(c);
    expect(d.abastecimento).toEqual({ litros_motivo: "Não conseguiu ver o número", encheu: true });
    expect(d.arquivos.at(-1)).toMatchObject({
      ponto: "comprovante",
      motivo: "Não tenho o comprovante",
    });
  });

  it("tocou SIM sem querer: volta, diz NÃO, e nada do comprovante vai", () => {
    const c = abastecer();
    c.toque("voltar");
    expect(c.tela().id).toBe("abasteceu");
    c.toque("nao");
    const d = terminar(c);
    expect(d.abastecimento).toBeUndefined();
    expect(d.arquivos.some((a) => a.ponto === "comprovante")).toBe(false);
  });

  it("trocou a foto do painel no fim: a média é feita de novo", () => {
    const c = abastecer();
    c.foto();
    digitar(c, 108);
    ["sim", "continuar"].forEach(c.toque);
    c.toque({ tipo: "repetir_foto", chave: "km" });
    c.foto();
    digitar(c, 45030);
    expect(c.tela()).toMatchObject({
      titulo: "4 km por litro",
      linhas: ["Andou 430 km com 108 litros", "Na última vez: 3,6"],
    });
  });
});

describe("voltar e continuar", () => {
  it("volta uma pergunta por vez e, respondida, pula para onde estava", () => {
    const c = preparar();
    c.ate("item:vazamento_chao");
    ["voltar", "voltar"].forEach(c.toque);
    expect(c.tela()).toMatchObject({
      tipo: "pergunta",
      titulo: "Lado do passageiro",
      resposta: "bom",
      arquivo: { sha256: expect.any(String) },
    });
    c.toque("bom");
    expect(c.tela().id).toBe("item:vazamento_chao");
  });

  it("voltou para uma pergunta: tira outra foto sem mudar a resposta", () => {
    const c = preparar();
    c.ate("item:lado_motorista");
    c.toque("voltar");
    const antes = c.r().fotos.pneu_frente_motorista.id;
    c.toque("outra_foto");
    expect(c.tela()).toMatchObject({ tipo: "foto", titulo: "Pneu da frente, lado do motorista" });
    c.toque("voltar");
    expect(c.r().fotos.pneu_frente_motorista.id).toBe(antes);
    c.toque("outra_foto");
    c.foto();
    expect(c.r().fotos.pneu_frente_motorista.id).not.toBe(antes);
    expect(c.tela()).toMatchObject({ tipo: "pergunta", resposta: "bom" });
  });

  it("voltar na primeira pergunta sai, e o rascunho fica", () => {
    const c = preparar();
    c.toque("voltar");
    expect(c.fim()).toBe("saiu");
  });

  it("o que o gestor já recebeu não muda", () => {
    const c = preparar();
    c.ate("item:freio");
    c.toque("ruim");
    c.foto();
    c.toque({ tipo: "escolher", valor: "Não segura" });
    ["nao", "continuar", "voltar"].forEach(c.toque);
    expect(c.tela()).toMatchObject({ titulo: "Já anotado", tom: "amarelo" });
    c.toque("bom");
    expect(c.r().itens.freio.resposta).toBe("problema");
    c.toque("continuar");
    expect(c.tela().id).toBe("item:direcao_vidro_espelho");
  });

  it("voltar sai da pergunta do defeito, uma por vez", () => {
    const c = preparar();
    c.ate("item:freio");
    c.toque("ruim");
    c.foto();
    c.toque({ tipo: "escolher", valor: "Não segura" });
    c.toque("voltar");
    expect(c.tela().tipo).toBe("defeitos");
    ["voltar", "voltar"].forEach(c.toque);
    expect(c.tela().id).toBe("item:freio");
  });

  it("repete uma foto do quadro e volta para o quadro", () => {
    const c = preparar();
    c.ate("conferir");
    c.toque({ tipo: "repetir_foto", chave: "farois_lanternas" });
    expect(c.tela()).toMatchObject({ tipo: "foto", titulo: "Faróis e lanternas" });
    c.foto();
    expect(c.tela().id).toBe("conferir");
    c.toque({ tipo: "repetir_foto", chave: "farois_lanternas" });
    c.toque({ tipo: "sem_foto", motivo: "Está escuro" });
    expect(c.r().fotos.farois_lanternas.sha256).toHaveLength(64); // fica a que já tinha
  });

  it("ficou pela metade ontem: vai como não terminado, com o que foi respondido", () => {
    const c = preparar();
    c.ate("item:lado_motorista");
    const [registro] = fecharPelaMetade(c.r(), c.cel.ctx());
    expect(registro.dados.terminado).toBe(false);
    expect(registro.dados.km).toBeUndefined();
    expect(registro.dados.resposta).toBeUndefined();
    expect(registro.dados.itens.find((i) => i.chave === "freio").resposta).toBe("sem_resposta");
    expect(registro.dados.arquivos.map((a) => a.ponto).slice(-2)).toEqual([
      "farois_lanternas",
      "pneu_frente_motorista",
    ]);
    expect(registro.dados.arquivos).toHaveLength(8);
    expect(fecharPelaMetade(preparar().r(), c.cel.ctx())).toEqual([]);
  });
});

describe("tocou em RUIM e largou no meio", () => {
  const fechar = (c) => fecharPelaMetade(c.r(), c.cel.ctx());

  it("não disse o que é: o gestor recebe o defeito com a foto do toque", () => {
    const c = preparar();
    c.ate("item:estepe");
    c.olhar("ruim");
    const [problema, checklist] = fechar(c);
    expect(problema).toMatchObject({
      tipo: "problema",
      dados: { item: "estepe", texto: "Avisou e não disse o que é", feito_por: PESSOAS.ana },
    });
    expect(problema.dados.arquivos).toEqual([{ ...c.r().fotos.estepe, ponto: "dano", n: 1 }]);
    expect(checklist.dados.terminado).toBe(false);
    expect(checklist.dados.itens.find((i) => i.chave === "estepe")).toMatchObject({
      resposta: "problema",
      problema_id: problema.id,
    });
    expect(checklist.dados.arquivos.some((a) => a.ponto === "estepe")).toBe(false);
  });

  it("já tinha dito o que é: vai com o que disse", () => {
    const c = preparar();
    c.ate("item:estepe");
    c.olhar("ruim");
    c.toque({ tipo: "escolher", valor: "Murcho" });
    expect(fechar(c)[0].dados.texto).toBe("Murcho");
  });

  it("parou na pergunta do defeito já avisado: soma um aviso nele, sem abrir outro", () => {
    const aberto = {
      id: "00000000-0000-4000-8000-00000000d009",
      item: "estepe",
      titulo: "Estepe",
      texto: "Murcho",
      situacao: "decidir",
      parado: false,
    };
    const c = preparar({ base: caminhao({ problemas: [aberto] }) });
    c.ate("item:estepe");
    c.olhar("ruim");
    const [registro, checklist] = fechar(c);
    expect(registro).toMatchObject({
      tipo: "registro",
      dados: { tipo: "de_novo", problema_id: aberto.id },
    });
    expect(checklist.dados.arquivos.find((a) => a.ponto === "estepe").sha256).toHaveLength(64);
  });

  it("no aviso avulso e na pergunta do fim também", () => {
    const aviso = preparar({ tarefa: "aviso" });
    expect(fechar(aviso)).toEqual([]);
    aviso.toque("outra_coisa");
    aviso.foto();
    expect(fechar(aviso)).toEqual([
      expect.objectContaining({
        tipo: "problema",
        dados: expect.objectContaining({ origem: "avulso", texto: "Avisou e não disse o que é" }),
      }),
    ]);
    const c = preparar();
    c.ate("mais");
    c.toque("sim");
    expect(fechar(c).map((x) => x.dados.origem ?? x.tipo)).toEqual(["foto_dano", "checklist"]);
  });

  it("na vistoria, a ferramenta vai como ruim", () => {
    const c = preparar({ pessoa: PESSOAS.caio, tarefa: "ferramentas" });
    c.olhar("ruim");
    expect(fechar(c)[0].dados.itens[0]).toMatchObject({
      resposta: "quebrada",
      texto: "Avisou e não disse o que é",
    });
    c.toque({ tipo: "escolher", valor: "falta" });
    const [{ dados }] = fechar(c);
    expect(dados.itens[0]).toMatchObject({ resposta: "falta", faltam: 1 });
    expect(dados.arquivos).toHaveLength(1);
  });
});

describe("vistoria das ferramentas", () => {
  const [CONES, ESCADA, , CINTO] = FERRAMENTAS.itens.map((f) => f.id);
  const vistoria = (mudar = {}) =>
    preparar({ pessoa: PESSOAS.caio, tarefa: "ferramentas", ...mudar });
  const acabar = (c) => {
    c.toque("acabar");
    expect(c.fim()).toBe("terminou");
    return dadosDe(c, "vistoria").at(-1);
  };

  it("uma por tela, com a foto cadastrada; BOM tira a foto e segue", () => {
    const c = vistoria();
    expect(c.tela()).toMatchObject({
      tipo: "olhar",
      titulo: "Cones",
      dica: "São 20",
      referencia: { id: CONES, foto: "v1" },
      progresso: { n: 1, total: 3 },
      lado: 1024,
    });
    c.olhar("bom");
    expect(c.tela()).toMatchObject({ titulo: "Escada de extensão", dica: null });
    c.olhar("bom");
    c.olhar("bom");
    expect(c.tela()).toMatchObject({
      tom: "verde",
      titulo: "TUDO CERTO",
      linhas: ["3 ferramentas"],
    });
    const d = acabar(c);
    expect(d).toMatchObject({ de: "caminhao", terminado: true, sem_internet: true });
    expect(d.itens.map((i) => [i.nome, i.quantidade, i.resposta])).toEqual([
      ["Cones", 20, "boa"],
      ["Escada de extensão", 1, "boa"],
      ["Cinto paraquedista", 2, "boa"],
    ]);
    expect(d.arquivos.map((a) => a.ponto)).toEqual([CONES, ESCADA, CINTO]);
    expect(c.cel.visto().hoje.ferramentas.por).toBe("Caio Ajudante");
  });

  it("a quantidade é a deste caminhão, e zero quer dizer que ele não tem", () => {
    const c = vistoria({ base: caminhao({ ferramentas_dif: { [CONES]: 6, [ESCADA]: 0 } }) });
    expect(c.tela()).toMatchObject({ dica: "São 6", progresso: { n: 1, total: 2 } });
    const minhas = vistoria({ tarefa: "minhas" });
    expect(minhas.tela()).toMatchObject({ titulo: "Alicate universal", progresso: { total: 2 } });
  });

  it("falta: diz quantas, sem teclado", () => {
    const c = vistoria();
    c.olhar("ruim");
    expect(c.tela().opcoes.map((o) => o.rotulo)).toEqual([
      "FALTA",
      "QUEBROU",
      "VENCEU",
      "OUTRA COISA",
      "PRECISA DE MANUTENÇÃO",
    ]);
    c.toque({ tipo: "escolher", valor: "falta" });
    expect(c.tela().opcoes.map((o) => o.rotulo)).toEqual([
      ...Array.from({ length: 11 }, (_, i) => String(i + 1)),
      "MAIS",
    ]);
    c.toque("mais");
    expect(c.tela().opcoes.map((o) => o.rotulo)).toEqual(
      Array.from({ length: 9 }, (_, i) => String(i + 12))
    );
    c.toque({ tipo: "escolher", valor: 14 });
    expect(c.tela()).toMatchObject({ tipo: "recado", texto: "O gestor vai ver." });
    c.toque("visto");
    c.olhar("ruim"); // a escada é uma só: não pergunta quantas
    c.toque({ tipo: "escolher", valor: "falta" });
    c.toque("visto");
    c.olhar("bom");
    expect(c.tela()).toMatchObject({
      tom: "amarelo",
      titulo: "ACABOU",
      linhas: ["Cones: faltam 14", "Escada de extensão: falta"],
    });
    const { itens } = acabar(c);
    expect(itens[0]).toMatchObject({ resposta: "falta", faltam: 14 });
    expect(itens[1]).toMatchObject({ resposta: "falta", faltam: 1 });
    expect(c.cel.visto().pendencias.map((p) => p.ferramenta_id)).toEqual([CONES, ESCADA]);
  });

  it("quebrou ou outra coisa: abre a observação, e a pessoa ouve que não é para usar", () => {
    const c = vistoria();
    c.olhar("ruim");
    c.toque({ tipo: "escolher", valor: "quebrou" });
    expect(c.tela()).toMatchObject({ tipo: "falar", titulo: "O que quebrou?" });
    c.toque({ tipo: "escrever", texto: " a base rachou " });
    expect(c.tela()).toMatchObject({
      titulo: "NÃO USE",
      tom: "vermelho",
      linhas: ["Cones", expect.any(String)],
    });
    c.toque("continuar");
    c.olhar("ruim");
    c.toque({ tipo: "escolher", valor: "outra" });
    expect(c.tela()).toMatchObject({ tipo: "falar", titulo: "Fale o que tem" });
    c.toque({ tipo: "audio", arquivo: c.cel.novoArquivo() });
    c.toque("continuar");
    c.olhar("ruim");
    c.toque({ tipo: "escolher", valor: "quebrou" });
    c.toque({ tipo: "audio", arquivo: c.cel.novoArquivo() });
    c.toque("continuar");
    const d = acabar(c);
    expect(d.itens[0]).toMatchObject({ resposta: "quebrada", texto: "Quebrou: a base rachou" });
    expect(d.itens[1]).not.toHaveProperty("texto");
    expect(d.itens[2]).toMatchObject({ resposta: "quebrada", texto: "Quebrou" });
    expect(d.arquivos.map((a) => a.ponto)).toEqual([
      CONES,
      ESCADA,
      `audio:${ESCADA}`,
      CINTO,
      `audio:${CINTO}`,
    ]);
  });

  it("começou na página de antes: o que já contou em OUTRA COISA não é pedido de novo", () => {
    // O rascunho da página de antes não tinha a marca de que a pessoa já contou.
    const semMarca = (x) => Object.fromEntries(Object.entries(x).filter(([k]) => k !== "contou"));
    const deAntes = (r) => ({
      ...r,
      ruim: { ...semMarca(r.ruim), anteriores: r.ruim.anteriores.map(semMarca) },
    });
    const c = vistoria();
    c.olhar("ruim");
    c.toque({ tipo: "escolher", valor: "outra" });
    c.toque({ tipo: "escrever", texto: "o degrau esta solto" });
    let r = deAntes(c.r());
    expect(telaDoTrabalho(r, c.cel.ctx())).toMatchObject({ titulo: "NÃO USE" });
    r = tocar(c.cel, r, { tipo: "continuar" }).r;
    expect(r.respostas[CONES]).toEqual({ resposta: "quebrada", texto: "o degrau esta solto" });

    const falou = vistoria();
    falou.olhar("ruim");
    falou.toque({ tipo: "escolher", valor: "outra" });
    falou.toque({ tipo: "audio", arquivo: falou.cel.novoArquivo() });
    expect(telaDoTrabalho(deAntes(falou.r()), falou.cel.ctx())).toMatchObject({
      titulo: "NÃO USE",
    });

    // QUEBROU de antes não perguntava nada: só ganha a pergunta nova, sem perder o que tinha.
    const quebrou = vistoria();
    quebrou.olhar("ruim");
    quebrou.toque({ tipo: "escolher", valor: "quebrou" });
    expect(telaDoTrabalho(deAntes(quebrou.r()), quebrou.cel.ctx())).toMatchObject({
      tipo: "falar",
      titulo: "O que quebrou?",
    });
  });

  it("quebrou, e não quis contar: vai só a foto; venceu não pergunta mais nada", () => {
    const c = vistoria();
    c.olhar("ruim");
    c.toque({ tipo: "escolher", valor: "quebrou" });
    c.toque({ tipo: "escrever", texto: "" });
    c.toque("voltar"); // volta para a observação
    expect(c.tela().tipo).toBe("falar");
    c.toque({ tipo: "escrever", texto: "" });
    c.toque("continuar");
    c.olhar("ruim");
    c.toque({ tipo: "escolher", valor: "venceu" });
    expect(c.tela().titulo).toBe("NÃO USE");
    c.toque("continuar");
    c.olhar("bom");
    expect(acabar(c).itens.map((i) => i.texto)).toEqual(["Quebrou", "Venceu", undefined]);
  });

  it("precisa de manutenção: a pessoa fala o que precisa, e a ferramenta vai para o almoxarifado", () => {
    const c = vistoria();
    for (const contar of [
      { tipo: "audio", arquivo: c.cel.novoArquivo() },
      { tipo: "escrever", texto: "Cabo frouxo" },
      { tipo: "escrever", texto: "" }, // mandou só a foto
    ]) {
      c.olhar("ruim");
      c.toque({ tipo: "escolher", valor: "manutencao" });
      expect(c.tela()).toMatchObject({
        tipo: "falar",
        titulo: "Fale o que precisa",
        escrever: "Escreva o que precisa",
      });
      c.toque(contar);
      expect(c.tela()).toMatchObject({
        titulo: "NÃO USE",
        linhas: [expect.any(String), "Separe e mande para o almoxarifado."],
      });
      c.toque("continuar");
    }
    expect(c.tela()).toMatchObject({
      titulo: "ACABOU",
      linhas: [
        "Cones: manutenção",
        "Escada de extensão: manutenção",
        "Cinto paraquedista: manutenção",
      ],
    });
    const d = acabar(c);
    expect(d.itens.map((i) => [i.resposta, i.texto])).toEqual([
      ["manutencao", undefined],
      ["manutencao", "Cabo frouxo"],
      ["manutencao", "Não disse o que precisa"],
    ]);
    expect(d.arquivos.map((a) => a.ponto)).toEqual([CONES, `audio:${CONES}`, ESCADA, CINTO]);
    expect(c.cel.visto().pendencias.map((p) => p.tipo)).toEqual(Array(3).fill("manutencao"));
  });

  describe("a que está na manutenção", () => {
    const pendencias = [
      { id: "p1", ferramenta_id: ESCADA, de: "caminhao", tipo: "manutencao", em: AGORA },
    ];
    const naEscada = () => {
      const c = vistoria({ base: caminhao({ pendencias }) });
      c.olhar("bom");
      expect(c.tela()).toMatchObject({
        tipo: "pergunta",
        titulo: "Escada de extensão",
        destaque: "Já voltou da manutenção?",
        resposta: null,
      });
      expect(c.tela().botoes.map((b) => b.rotulo)).toEqual(["NÃO", "SIM"]);
      return c;
    };

    it("não voltou: segue sem foto, e continua na lista do gestor", () => {
      const c = naEscada();
      c.toque("bom"); // o toque atrasado da tela de antes não responde por ela
      c.toque("nao");
      expect(c.tela().titulo).toBe("Cinto paraquedista");
      c.toque("voltar");
      expect(c.tela()).toMatchObject({ titulo: "Escada de extensão", resposta: "nao" });
      c.toque("nao");
      c.olhar("bom");
      expect(c.tela().linhas).toEqual(["Escada de extensão: manutenção"]);
      const d = acabar(c);
      expect(d).toMatchObject({ terminado: true });
      expect(d.itens[1]).toMatchObject({ resposta: "na_manutencao" });
      expect(d.arquivos.map((a) => a.ponto)).toEqual([CONES, CINTO]);
      expect(c.cel.visto().pendencias).toMatchObject([{ id: "p1", tipo: "manutencao" }]);
    });

    it("voltou: aparece como as outras, e BOM tira da lista", () => {
      const c = naEscada();
      c.toque("sim");
      expect(c.tela()).toMatchObject({
        tipo: "olhar",
        titulo: "Escada de extensão",
        faixa: null,
      });
      c.toque("voltar"); // tocou em SIM sem querer
      expect(c.tela().destaque).toBe("Já voltou da manutenção?");
      c.toque("sim");
      c.olhar("bom");
      c.olhar("bom");
      expect(acabar(c).itens[1]).toMatchObject({ resposta: "boa" });
      expect(c.cel.visto().pendencias).toEqual([]);
    });

    it("a seta volta para a pergunta com a resposta certa marcada", () => {
      const c = naEscada();
      c.toque("sim");
      c.olhar("bom");
      c.toque("voltar");
      expect(c.tela()).toMatchObject({ titulo: "Escada de extensão", resposta: "bom" });
      c.toque("voltar");
      expect(c.tela()).toMatchObject({ destaque: "Já voltou da manutenção?", resposta: "sim" });
      c.toque("nao");
      c.toque("voltar");
      expect(c.tela()).toMatchObject({ destaque: "Já voltou da manutenção?", resposta: "nao" });
    });

    it("é uma só, voltou e está ruim: vale o que foi dito agora", () => {
      const c = naEscada();
      c.toque("sim");
      c.olhar("ruim");
      c.toque({ tipo: "escolher", valor: "venceu" });
      c.toque("continuar");
      c.olhar("bom");
      expect(acabar(c).itens[1]).toMatchObject({ resposta: "quebrada", texto: "Venceu" });
      expect(c.cel.visto().pendencias).toMatchObject([{ id: "p1", tipo: "quebrada" }]);
    });

    describe("quando são mais de uma", () => {
      const nosCones = (mudar) => {
        const c = vistoria({
          base: caminhao({ pendencias: [{ ...pendencias[0], ferramenta_id: CONES }] }),
          ...mudar,
        });
        expect(c.tela()).toMatchObject({ titulo: "Cones", destaque: "Já voltou da manutenção?" });
        return c;
      };
      const OUTRAS = {
        titulo: "Cones",
        dica: "Olhe as outras",
        faixa: "Já avisado: manutenção",
        botoes: [{ rotulo: "RUIM" }, { rotulo: "BOM" }],
        progresso: { n: 1, total: 3 },
      };

      it("não voltou: olha as outras, com foto; BOM segue, e ela continua na lista do gestor", () => {
        const c = nosCones();
        c.toque("nao");
        expect(c.tela()).toMatchObject({ ...OUTRAS, tipo: "olhar", referencia: { id: CONES } });
        c.olhar("bom");
        expect(c.tela()).toMatchObject({ titulo: "Escada de extensão", faixa: null });
        c.olhar("bom");
        c.olhar("bom");
        expect(c.tela().linhas).toEqual(["Cones: manutenção"]);
        const d = acabar(c);
        expect(d).toMatchObject({ terminado: true });
        expect(d.itens[0]).toEqual({
          ferramenta_id: CONES,
          nome: "Cones",
          quantidade: 20,
          resposta: "na_manutencao",
        });
        expect(d.arquivos.map((a) => a.ponto)).toEqual([CONES, ESCADA, CINTO]);
        expect(c.cel.visto().pendencias).toMatchObject([{ id: "p1", tipo: "manutencao" }]);
      });

      it("a foto segue a regra do gestor: só das ruins, não abre a câmera", () => {
        const c = nosCones({ ferramentas: { ...FERRAMENTAS, foto: "ruins" } });
        c.toque("nao");
        expect(c.tela()).toMatchObject({ ...OUTRAS, tipo: "pergunta", outra_foto: false });
        c.toque("bom");
        expect(c.tela().titulo).toBe("Escada de extensão");
      });

      it("entre as outras apareceu ruim: a pessoa conta, e vale a resposta nova", () => {
        const c = nosCones();
        c.toque("nao");
        c.olhar("ruim");
        expect(c.tela()).toMatchObject({ titulo: "O que aconteceu?", dica: "Cones" });
        c.toque("voltar");
        expect(c.tela()).toMatchObject({ ...OUTRAS, tipo: "pergunta", outra_foto: true });
        c.toque("ruim");
        c.toque({ tipo: "escolher", valor: "falta" });
        c.toque({ tipo: "escolher", valor: 3 });
        c.toque("visto");
        c.toque("voltar");
        expect(c.tela()).toMatchObject({ ...OUTRAS, resposta: "ruim" });
        c.toque("ruim");
        c.toque({ tipo: "escolher", valor: "manutencao" });
        c.toque({ tipo: "escrever", texto: "Outro sem a ponta" });
        c.toque("continuar");
        c.olhar("bom");
        c.olhar("bom");
        expect(acabar(c).itens[0]).toMatchObject({
          resposta: "manutencao",
          texto: "Outro sem a ponta",
        });
        expect(c.cel.visto().pendencias).toMatchObject([{ id: "p1", tipo: "manutencao" }]);
      });

      it("das iguais faltam três: vai só a falta, e a da manutenção não some da lista", () => {
        // Cada ferramenta leva uma resposta só: quem disse NÃO e quem disse SIM mandam o mesmo registro. O banco não
        // sabe qual foi e, com várias iguais, segura a manutenção até fechar (0210). O celular faz a mesma conta.
        for (const voltou of ["nao", "sim"]) {
          const c = nosCones();
          c.toque(voltou);
          c.olhar("ruim");
          c.toque({ tipo: "escolher", valor: "falta" });
          c.toque({ tipo: "escolher", valor: 3 });
          c.toque("visto");
          c.olhar("bom");
          c.olhar("bom");
          expect(acabar(c).itens[0]).toEqual({
            ferramenta_id: CONES,
            nome: "Cones",
            quantidade: 20,
            resposta: "falta",
            faltam: 3,
          });
          expect(c.cel.visto().pendencias).toMatchObject([{ id: "p1", tipo: "manutencao" }]);
          // sem internet, a vistoria seguinte pergunta de novo: um BOM direto tiraria da lista a que não voltou
          const depois = comecarNo(c.cel, "ferramentas", { pessoa: PESSOAS.caio });
          expect(telaDoTrabalho(depois, c.cel.ctx()).destaque).toBe("Já voltou da manutenção?");
        }
      });

      it("a seta volta para a pergunta, e dá para mudar de ideia", () => {
        const c = nosCones();
        c.toque("nao");
        c.toque("voltar"); // tocou em NÃO sem querer
        expect(c.tela()).toMatchObject({ destaque: "Já voltou da manutenção?", resposta: null });
        c.toque("nao");
        c.olhar("bom");
        c.toque("voltar");
        expect(c.tela()).toMatchObject({ ...OUTRAS, resposta: "bom" });
        c.toque("voltar");
        expect(c.tela()).toMatchObject({ destaque: "Já voltou da manutenção?", resposta: "nao" });
        c.toque("sim");
        expect(c.tela()).toMatchObject({ dica: "São 20", faixa: null, resposta: null });
        c.toque("bom");
        c.olhar("bom");
        c.olhar("bom");
        expect(acabar(c).itens[0]).toMatchObject({ resposta: "boa" });
        expect(c.cel.visto().pendencias).toEqual([]);
      });

      it("mudou de SIM para NÃO e largou antes de olhar: o BOM de antes não tira da lista", () => {
        const c = nosCones();
        c.toque("sim");
        c.olhar("bom");
        c.toque("voltar");
        c.toque("voltar");
        expect(c.tela().resposta).toBe("sim");
        c.toque("nao");
        expect(c.tela()).toMatchObject({ ...OUTRAS, resposta: null });
        c.toque("bom");
        expect(c.r().respostas[CONES]).toEqual({ resposta: "na_manutencao" });
        c.toque("voltar");
        c.toque("voltar");
        c.toque("sim");
        c.toque("bom");
        c.olhar("bom");
        c.toque("voltar");
        c.toque("voltar");
        c.toque("voltar");
        c.toque("nao");
        const [registro] = fecharPelaMetade(c.r(), c.cel.ctx());
        expect(registro.dados).toMatchObject({ terminado: false });
        expect(registro.dados.itens.map((i) => i.resposta)).toEqual([
          "sem_resposta",
          "boa",
          "sem_resposta",
        ]);
        c.cel.registros.push(registro);
        expect(c.cel.visto().pendencias).toMatchObject([{ id: "p1", tipo: "manutencao" }]);
      });

      it("o rascunho guardado antes desta versão não tem a lista das outras, e segue", () => {
        const c = nosCones();
        const antigo = c.r();
        delete antigo.outras;
        delete antigo.voltaram;
        expect(telaDoTrabalho(antigo, c.cel.ctx()).destaque).toBe("Já voltou da manutenção?");
        for (const [tipo, dica] of [
          ["nao", "Olhe as outras"],
          ["sim", "São 20"],
        ]) {
          const { r } = agir(antigo, { tipo }, c.cel.ctx());
          expect(telaDoTrabalho(r, c.cel.ctx())).toMatchObject({ tipo: "olhar", dica });
        }
      });
    });

    describe("quando o escritório diz quantas estão fora", () => {
      /** A lista deste caminhão pede três cones, e `fora` deles estão num envio. */
      const nosCones = (fora, quantidade = 3) => {
        const base = caminhao({
          ferramentas_dif: { [CONES]: quantidade },
          pendencias: [{ ...pendencias[0], ferramenta_id: CONES, fora }],
        });
        const c = vistoria({ base });
        expect(c.tela()).toMatchObject({ titulo: "Cones", destaque: "Já voltou da manutenção?" });
        return { ...c, base };
      };

      it("foram todas: o NÃO passa para a próxima, sem olhar as outras", () => {
        // 5: a lista diminuiu depois que elas saíram
        for (const fora of [3, 5]) {
          const c = nosCones(fora);
          c.toque("nao");
          expect(c.tela().titulo).toBe("Escada de extensão");
          c.toque("voltar");
          expect(c.tela()).toMatchObject({ destaque: "Já voltou da manutenção?", resposta: "nao" });
          c.toque("nao");
          c.olhar("bom");
          c.olhar("bom");
          expect(c.tela().linhas).toEqual(["Cones: manutenção"]);
          const d = acabar(c);
          expect(d).toMatchObject({ terminado: true });
          expect(d.itens[0]).toMatchObject({ quantidade: 3, resposta: "na_manutencao" });
          expect(d.arquivos.map((a) => a.ponto)).toEqual([ESCADA, CINTO]);
          expect(c.cel.visto().pendencias).toMatchObject([{ id: "p1", tipo: "manutencao", fora }]);
        }
      });

      it("sobrou alguma: diz quantas olhar, e BOM não tira da lista a que está fora", () => {
        for (const [fora, dica] of [
          [1, "Olhe as outras 2"],
          [2, "Olhe a outra"],
        ]) {
          const c = nosCones(fora);
          delete c.r().outras; // o rascunho guardado antes desta versão
          c.toque("nao");
          expect(c.tela()).toMatchObject({
            tipo: "olhar",
            titulo: "Cones",
            dica,
            faixa: "Já avisado: manutenção",
            botoes: [{ rotulo: "RUIM" }, { rotulo: "BOM" }],
          });
          c.olhar("bom");
          expect(c.tela().titulo).toBe("Escada de extensão");
          c.toque("voltar");
          expect(c.tela()).toMatchObject({ titulo: "Cones", dica, resposta: "bom" });
          c.toque("bom");
          c.olhar("bom");
          c.olhar("bom");
          expect(acabar(c).itens[0]).toMatchObject({ resposta: "na_manutencao" });
          expect(c.cel.visto().pendencias).toMatchObject([{ id: "p1", tipo: "manutencao", fora }]);
        }
      });

      it("falta alguma das que sobraram: a conta é só com elas", () => {
        const c = nosCones(1);
        c.toque("nao");
        c.olhar("ruim");
        c.toque({ tipo: "escolher", valor: "falta" });
        expect(c.tela()).toMatchObject({
          titulo: "Quantas faltam?",
          dica: "Cones: são 2",
          opcoes: [{ rotulo: "1" }, { rotulo: "2" }],
        });
        const uma = nosCones(2);
        uma.toque("nao");
        uma.olhar("ruim");
        uma.toque({ tipo: "escolher", valor: "falta" }); // sobrou uma só: não pergunta quantas
        expect(uma.tela().tipo).toBe("recado");
        expect(uma.r().respostas[CONES]).toEqual({ resposta: "falta", faltam: 1 });
      });

      it("não está aqui, olhando as que sobraram: a conta também é só com elas", () => {
        const c = nosCones(1);
        c.toque("nao");
        const [naoEsta] = c.tela().semFoto;
        expect(naoEsta.valor).toBe("Não está aqui");
        c.toque(naoEsta.acao);
        expect(c.tela()).toMatchObject({ titulo: "Quantas faltam?", dica: "Cones: são 2" });
        const uma = nosCones(2);
        uma.toque("nao");
        uma.toque(naoEsta.acao); // sobrou uma só: não pergunta quantas
        expect(uma.tela().tipo).toBe("recado");
        expect(uma.r().respostas[CONES]).toEqual({ resposta: "falta", faltam: 1 });
      });

      it("sem internet, a que está fora continua na manutenção, diga o que disser a vistoria", () => {
        const c = nosCones(1);
        c.toque("nao");
        c.olhar("ruim");
        c.toque({ tipo: "escolher", valor: "falta" });
        c.toque({ tipo: "escolher", valor: 1 });
        c.toque("visto");
        c.olhar("bom");
        c.olhar("bom");
        expect(acabar(c).itens[0]).toMatchObject({ resposta: "falta", faltam: 1 });
        expect(c.cel.visto().pendencias).toMatchObject([{ id: "p1", tipo: "manutencao", fora: 1 }]);
        // na outra vistoria pergunta de novo: um BOM direto tiraria da lista a que ainda não voltou
        const depois = comecarNo(c.cel, "ferramentas", { pessoa: PESSOAS.caio });
        expect(telaDoTrabalho(depois, c.cel.ctx()).destaque).toBe("Já voltou da manutenção?");
      });

      it("na lista velha, ou quando ninguém disse quantas foram, fica como antes", () => {
        for (const fora of [undefined, null]) {
          const c = nosCones(fora);
          c.toque("nao");
          expect(c.tela()).toMatchObject({ titulo: "Cones", dica: "Olhe as outras" });
          const uma = nosCones(fora, 1);
          uma.toque("nao");
          expect(uma.tela().titulo).toBe("Escada de extensão");
        }
      });

      it("o escritório mexeu no envio com a pessoa na tela: a conta acompanha, sem dizer zero", () => {
        const c = nosCones(1);
        c.toque("nao");
        const [p] = c.base.pendencias;
        for (const [agora, dica] of [
          [[{ ...p, fora: 2 }], "Olhe a outra"],
          [[{ ...p, fora: 3 }], "Olhe as outras"], // foi o resto
          [[], "Olhe as outras"], // chegou tudo
        ]) {
          c.base.pendencias = agora;
          expect(c.tela()).toMatchObject({ titulo: "Cones", dica });
        }
        c.olhar("bom");
        expect(c.r().respostas[CONES]).toEqual({ resposta: "na_manutencao" });
      });

      it("nas ferramentas do eletricista, a conta é com as que são dele", () => {
        const itens = FERRAMENTAS.itens.map((f) => ({ ...f, quantidade_eletricista: 2 }));
        const dele = { de: "eletricista", funcionario_id: PESSOAS.caio.id, ferramenta_id: CINTO };
        const c = vistoria({
          tarefa: "minhas",
          ferramentas: { ...FERRAMENTAS, itens },
          base: caminhao({
            pendencias: [
              { ...pendencias[0], ferramenta_id: CINTO, fora: 2 }, // as do caminhão
              { ...pendencias[0], ...dele, id: "p2", fora: 1 },
            ],
          }),
        });
        c.olhar("bom");
        c.toque("nao");
        expect(c.tela()).toMatchObject({ titulo: "Cinto paraquedista", dica: "Olhe a outra" });
      });
    });
  });

  it("a seta volta um passo por vez, e a resposta pode mudar até tocar em TERMINAR", () => {
    const c = vistoria();
    c.olhar("ruim");
    c.toque({ tipo: "escolher", valor: "falta" });
    c.toque("mais");
    c.toque("voltar");
    expect(c.tela().opcoes[0].rotulo).toBe("1");
    c.toque("voltar");
    expect(c.tela().titulo).toBe("O que aconteceu?");
    c.toque("voltar");
    expect(c.tela()).toMatchObject({ tipo: "pergunta", titulo: "Cones", outra_foto: true });
    c.olhar("bom");
    c.olhar("bom");
    c.olhar("bom");
    c.toque("voltar");
    expect(c.tela()).toMatchObject({ titulo: "Cinto paraquedista", resposta: "bom" });
    c.toque("ruim");
    c.toque({ tipo: "escolher", valor: "venceu" });
    c.toque("continuar");
    expect(c.tela().linhas).toEqual(["Cinto paraquedista: não use"]);
    c.toque("voltar");
    c.toque("voltar");
    c.toque("voltar");
    expect(c.tela().titulo).toBe("Cones");
    c.toque("voltar");
    expect(c.fim()).toBe("saiu");
  });

  it("foto só das ruins: não abre a câmera à toa, e pede a foto do que quebrou", () => {
    const c = vistoria({ ferramentas: { ...FERRAMENTAS, foto: "ruins" } });
    expect(c.tela()).toMatchObject({ tipo: "pergunta", outra_foto: false });
    c.toque("bom");
    c.toque("ruim");
    c.toque({ tipo: "escolher", valor: "falta" });
    c.toque("visto");
    c.toque("ruim");
    c.toque({ tipo: "escolher", valor: "quebrou" });
    c.toque({ tipo: "escrever", texto: "o cabo soltou" });
    expect(c.tela()).toMatchObject({ tipo: "foto", lado: 1024 });
    c.foto();
    c.toque("voltar"); // volta para a câmera, e não para uma tela igual
    expect(c.tela().tipo).toBe("foto");
    c.foto();
    c.toque("continuar");
    expect(acabar(c).arquivos.map((a) => a.ponto)).toEqual([CINTO]);
  });

  it("dez fotos por vez: sorteadas, e as mesmas até o fim", () => {
    const itens = Array.from({ length: 40 }, (_, i) => ({
      ...FERRAMENTAS.itens[1],
      id: `00000000-0000-4000-8000-0000000001${String(i).padStart(2, "0")}`,
      nome: `Ferramenta ${i}`,
    }));
    const c = vistoria({ ferramentas: { foto: "dez", itens } });
    for (let n = 0; n < 40; n += 1) c.olhar("bom");
    const pontos = acabar(c).arquivos.map((a) => a.ponto);
    expect(pontos).toHaveLength(10);
    expect(pontos).not.toEqual(itens.slice(0, 10).map((f) => f.id));
  });

  it("não está aqui: já é a resposta, sem passar pelo RUIM", () => {
    const c = vistoria();
    const [naoEsta] = c.tela().semFoto;
    expect(naoEsta.valor).toBe("Não está aqui");
    c.toque(naoEsta.acao);
    expect(c.tela()).toMatchObject({ tipo: "quantas", titulo: "Quantas faltam?" });
    c.toque("voltar");
    expect(c.tela()).toMatchObject({ tipo: "olhar", titulo: "Cones" });
    c.toque(naoEsta.acao);
    c.toque({ tipo: "escolher", valor: 3 });
    c.toque("visto");
    c.toque(naoEsta.acao); // a escada é uma só
    expect(c.tela().tipo).toBe("recado");
    c.toque("visto");
    c.olhar("bom");
    c.toque("voltar");
    c.toque("outra_foto"); // trocando a foto, descobriu que não é ela
    c.toque(naoEsta.acao);
    c.toque({ tipo: "escolher", valor: 1 });
    c.toque("visto");
    const { itens, arquivos } = acabar(c);
    expect(itens.map((i) => [i.resposta, i.faltam])).toEqual([
      ["falta", 3],
      ["falta", 1],
      ["falta", 1],
    ]);
    expect(arquivos.map((a) => a.ponto)).toEqual([CINTO]);
  });

  it("não deu para chegar perto: continua pedindo a foto das outras; a câmera não abre: para na hora", () => {
    const c = vistoria();
    const longe = { tipo: "sem_foto", motivo: "Não dá para chegar perto" };
    c.toque(longe);
    c.toque("bom");
    c.toque(longe);
    c.toque("bom");
    expect(c.tela()).toMatchObject({ tipo: "olhar", titulo: "Cinto paraquedista" });
    const quebrada = vistoria();
    quebrada.toque({ tipo: "sem_foto", motivo: "A câmera não abre" });
    quebrada.toque("bom");
    expect(quebrada.tela()).toMatchObject({ tipo: "pergunta", titulo: "Escada de extensão" });
  });

  it("escuro duas vezes seguidas: para de pedir, até a pessoa tirar uma", () => {
    const c = vistoria();
    const semLuz = { tipo: "sem_foto", motivo: "Está escuro" };
    c.toque(semLuz);
    expect(c.tela()).toMatchObject({ tipo: "pergunta", titulo: "Cones" });
    c.toque("bom");
    expect(c.tela().tipo).toBe("olhar");
    c.toque(semLuz);
    c.toque("bom");
    expect(c.tela()).toMatchObject({
      tipo: "pergunta",
      titulo: "Cinto paraquedista",
      outra_foto: true,
    });
    c.toque("bom");
    c.toque("voltar");
    c.toque("outra_foto");
    c.foto();
    c.toque("bom");
    expect(c.r().sem_camera).toBeNull();
    const { arquivos } = acabar(c);
    expect(arquivos.map((a) => a.motivo ?? "foto")).toEqual(["Está escuro", "Está escuro", "foto"]);
  });

  it("mostra o que já foi avisado; apareceu bom, sai da lista", () => {
    const pendencias = [
      { id: "p1", ferramenta_id: CONES, de: "caminhao", tipo: "falta", por: "Davi", em: AGORA },
      {
        id: "p2",
        ferramenta_id: CINTO,
        funcionario_id: PESSOAS.beto.id,
        de: "eletricista",
        tipo: "quebrada",
        em: AGORA,
      },
    ];
    const c = vistoria({ base: caminhao({ pendencias }) });
    expect(c.tela().faixa).toBe("Já avisado: falta");
    c.olhar("bom");
    c.olhar("bom");
    expect(c.tela()).toMatchObject({ titulo: "Cinto paraquedista", faixa: null }); // o ruim é o do Beto
    c.olhar("ruim");
    c.toque({ tipo: "escolher", valor: "quebrou" });
    c.toque({ tipo: "audio", arquivo: c.cel.novoArquivo() });
    c.toque("continuar");
    acabar(c);
    const visto = c.cel.visto().pendencias;
    expect(visto.map((p) => [p.ferramenta_id, p.de, p.tipo])).toEqual([
      [CINTO, "eletricista", "quebrada"],
      [CINTO, "caminhao", "quebrada"],
    ]);
  });

  it("aviso de um tipo que esta página ainda não conhece: aparece como defeito", () => {
    const pendencias = [
      { id: "p1", ferramenta_id: CONES, de: "caminhao", tipo: "novo", em: AGORA },
    ];
    const c = vistoria({ base: caminhao({ pendencias }) });
    expect(c.tela()).toMatchObject({ tipo: "olhar", faixa: "Já avisado: com defeito" });
  });

  it("ficou pela metade: vai o que foi respondido; se respondeu todas, vai como terminada", () => {
    const c = vistoria();
    const fechar = () => fecharPelaMetade(c.r(), c.cel.ctx());
    expect(fechar()).toEqual([]);
    c.olhar("bom");
    const metade = fechar()[0].dados;
    expect(metade).toMatchObject({ terminado: false });
    expect(metade.itens.map((i) => i.resposta)).toEqual(["boa", "sem_resposta", "sem_resposta"]);
    expect(metade.arquivos).toHaveLength(1);
    c.olhar("bom");
    c.olhar("bom");
    c.cel.estado.agora = "2026-03-03T10:00:00.000Z";
    expect(fechar()[0].dados).toMatchObject({ terminado: true, fim: AGORA });
  });
});

describe("avisar defeito", () => {
  it("parou na rua: avisa antes e depois pede o KM", () => {
    const c = preparar({ tarefa: "aviso" });
    expect(c.tela().opcoes.map((o) => o.rotulo)).toEqual([
      "Fora",
      "Cabine",
      "Munck",
      "Escada do caminhão",
      "Outra coisa",
    ]);
    c.toque({ tipo: "escolher", valor: "cabine" });
    c.toque({ tipo: "escolher", valor: "freio" });
    c.foto();
    c.toque({ tipo: "escolher", valor: "Não segura" });
    expect(dadosDe(c, "problema")[0]).toMatchObject({ origem: "avulso", item: "freio" });
    expect(c.tela().titulo).toBe("Agora o painel, com o KM");
    c.foto();
    c.toque({ tipo: "numero_digitado", numero: 45080 });
    expect(c.feito()).toEqual({ area: "caminhao", parou: true });
    expect(dadosDe(c, "registro")[0]).toMatchObject({
      tipo: "km",
      km: 45080,
      problema_id: c.cel.registros[0].id,
    });
  });

  it("outra coisa: fala, e a pessoa diz se dá para rodar", () => {
    const c = preparar({ tarefa: "aviso" });
    c.toque("outra_coisa");
    c.foto();
    expect(c.tela()).toMatchObject({ tipo: "defeitos", titulo: "Fale o que tem", opcoes: [] });
    c.toque("outra_coisa");
    c.toque({ tipo: "audio", arquivo: c.cel.novoArquivo() });
    expect(c.tela().titulo).toBe("Dá para rodar assim?");
    c.toque("sim");
    expect(c.feito()).toEqual({ area: "caminhao", parou: false });
    expect(dadosDe(c, "problema")[0]).toMatchObject({ item: null, da_para_usar: true });
  });
});

describe("andando ao acaso", () => {
  const TIPOS = [
    "defeitos",
    "escolha",
    "falar",
    "foto",
    "lendo",
    "lista",
    "numeros",
    "olhar",
    "pergunta",
    "quadro",
    "quantas",
    "recado",
    "resultado",
  ];
  const MEXE = new Set(
    lerGuia()
      .itens.filter((i) => i.mexe)
      .map((i) => `guia/${i.chave}`)
  );
  const DA_FERRAMENTA = ["boa", "falta", "quebrada", "manutencao", "na_manutencao"];
  const defeitoDaTela = (tela, rascunho, visto) => {
    if (!TIPOS.includes(tela.tipo)) return "tipo desconhecido";
    if ((tela.botoes?.length ?? 0) > 2) return "mais de dois botões";
    if (!tela.titulo) return "sem título";
    if (MEXE.has(tela.id) && munckComDefeito(visto)) return "manda mexer no munck com defeito";
    if (JSON.stringify(rascunho) !== JSON.stringify(structuredClone(rascunho))) return "não guarda";
    return null;
  };

  /** O que há de errado nos registros de um celular, sem depender do servidor. */
  const defeitosDosRegistros = (registros) => {
    const ids = new Set(registros.map((x) => x.id));
    const problemas = new Set(
      registros.filter((x) => !["checklist", "guia"].includes(x.tipo)).map((x) => x.id)
    );
    const erros = ids.size === registros.length ? [] : ["id repetido"];
    for (const { tipo, dados } of registros) {
      for (const a of dados.arquivos ?? [])
        if (!a.id || Boolean(a.sha256) === Boolean(a.motivo))
          erros.push("arquivo sem foto nem motivo");
      if (tipo === "registro" && !problemas.has(dados.problema_id))
        erros.push("registro sem defeito");
      for (const i of tipo === "checklist" ? dados.itens : []) {
        if (!["ok", "problema"].includes(i.resposta)) erros.push(`${i.chave} sem resposta`);
        if (i.resposta === "problema" && !problemas.has(i.problema_id))
          erros.push("item sem defeito");
      }
      for (const i of tipo === "vistoria" ? dados.itens : [])
        if (!DA_FERRAMENTA.includes(i.resposta)) erros.push(`${i.nome} sem resposta`);
      for (const i of tipo === "guia" ? dados.itens : []) {
        if (!["conforme", "nao_conforme", "nao_se_aplica"].includes(i.resposta))
          erros.push(`${i.chave} sem resposta`);
        if (i.resposta === "nao_conforme" && !problemas.has(i.problema_id))
          erros.push("item do guia sem defeito");
      }
    }
    return erros;
  };

  it("nenhuma tela trava, nenhuma tem mais de dois botões, e todo registro fecha", () => {
    const vistas = new Set();
    const erros = [];
    let terminou = 0;
    let esperou = 0;
    const outras = new Set();
    const falta = () => TIPOS.some((t) => !vistas.has(t)) || outras.size < 3;
    // as telas raras só saem no sorteio de vez em quando: anda até ter passado por todas
    for (let semente = 1; semente <= 24 || (falta() && semente <= 200); semente += 1) {
      const aleatorio = sorteio(semente);
      const pessoa = Object.values(PESSOAS)[semente % 3];
      const base = caminhao({
        tem_munck: semente % 4 !== 0,
        tem_cesto: semente % 8 !== 0,
        tem_escada: semente % 5 !== 0,
        tem_banheiro: semente % 2 === 0,
        tem_tacografo: semente % 3 !== 0,
        tem_cabine: semente % 2 !== 0,
        // os cones são vinte, e a escada é uma só. Sem `fora`, ninguém disse quantas foram
        pendencias: FERRAMENTAS.itens.slice(0, semente % 3).map(({ id }) => ({
          id,
          ferramenta_id: id,
          de: "caminhao",
          tipo: "manutencao",
          fora: [null, 1, 19, 20][semente % 4],
        })),
      });
      const cel = celular({
        modelo: { ...modelo, guia: lerGuia([PESSOAS.beto]) },
        base,
        pessoa,
        agora: AGORA,
        online: semente % 2 === 0,
        aleatorio,
      });
      const tarefas = ["motorista", "operador", "ferramentas", "minhas", "aviso", "motorista"];
      if (semente <= 24) tarefas.push("guia");
      for (const tarefa of tarefas) {
        if (tarefa === "operador" && !base.tem_munck && !base.tem_cesto) continue;
        const { fim } = passear(cel, comecarNo(cel, tarefa, { pessoa }), {
          aleatorio,
          limite: 1500,
          olhar: (tela, rascunho) => {
            vistas.add(tela.tipo);
            const defeito = defeitoDaTela(tela, rascunho, cel.visto());
            if (tela.id === "guia/espera") esperou += 1;
            if (/^Olhe as? outra/.test(tela.dica)) outras.add(tela.dica);
            if (defeito) erros.push(`${semente}/${tarefa}/${tela.id}: ${defeito}`);
          },
        });
        if (!fim) erros.push(`${semente}/${tarefa}: não acabou`);
        if (fim === "terminou") terminou += 1;
      }
      erros.push(...defeitosDosRegistros(cel.registros).map((e) => `${semente}: ${e}`));
    }
    expect(erros.slice(0, 10)).toEqual([]);
    expect([...vistas].sort()).toEqual(TIPOS);
    expect(terminou).toBeGreaterThan(60);
    expect(esperou).toBeGreaterThan(0);
    expect([...outras].sort()).toEqual(["Olhe a outra", "Olhe as outras", "Olhe as outras 19"]);
  }, 90_000);
});

it("o rascunho diz que fotos ainda usa", () => {
  const c = preparar();
  c.ate("item:freio");
  c.toque("ruim");
  c.foto();
  const usadas = arquivosDoRascunho(c.r());
  expect(usadas.size).toBe(21); // 20 dos itens e a do defeito
  expect(agir(c.r(), { tipo: "nada" }, c.cel.ctx()).r).toEqual(c.r());
});

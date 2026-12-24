import { describe, expect, it } from "vitest";
import { lugaresDoGuia } from "./guia.js";
import { telaDaResposta, telaDoTrabalho } from "./telas.js";
import { agir, arquivosDoRascunho, fecharPelaMetade, passouDoPrazo, retomar } from "./trabalho.js";
import {
  caminhao,
  celular,
  comecarNo,
  lerGuia,
  lerModelo,
  PESSOAS,
  sorteio,
  tocar,
} from "./testes/passeio.js";

const { ana, beto, caio } = PESSOAS;
const AGORA = "2026-03-02T10:00:00.000Z"; // 7h em Brasília
const COMPLETO = { tem_cabine: true };
const SEM_MUNCK = { tem_munck: false, tem_cesto: false };
const DO_LUGAR = {
  estrutura: 16,
  sapatas: 7,
  oleo: 15,
  comandos: 11,
  medidores: 7,
  fora: 10,
  cabine: 9,
  turma: 4,
  escadas: 4,
};

function preparar({ pessoa = ana, base = COMPLETO, tecnicos = [], online = false } = {}) {
  const cel = celular({
    modelo: { ...lerModelo(), guia: lerGuia(tecnicos) },
    base: caminhao(base),
    pessoa,
    agora: AGORA,
    online,
    aleatorio: sorteio(7),
  });
  let r = comecarNo(cel, "guia", { pessoa });
  let ultimo = {};
  const c = {
    cel,
    r: () => r,
    ultimo: () => ultimo,
    tela: () => telaDoTrabalho(r, cel.ctx()),
    toque(acao) {
      ultimo = tocar(cel, r, typeof acao === "string" ? { tipo: acao } : acao);
      r = ultimo.r;
      return c;
    },
    escolher: (valor) => c.toque({ tipo: "escolher", valor }),
    foto: () => c.toque({ tipo: "foto", arquivo: cel.novoArquivo() }),
    /** RUIM com foto e o defeito escolhido, até a pergunta seguinte. */
    ruim(texto) {
      c.toque("ruim");
      return c.foto().escolher(texto);
    },
    /** BOM em tudo, abrindo os lugares na ordem, até a tela com este id (ou até acabar). */
    ate(id = null) {
      for (let n = 0; n < 200 && !ultimo.fim && c.tela().id !== id; n += 1) {
        const t = c.tela();
        if (t.id === "guia/tecnico") c.escolher(null);
        else if (t.tipo === "lista") c.escolher(t.opcoes.find((o) => o.forte).valor);
        else c.toque(t.tipo === "recado" ? "visto" : t.botoes.at(-1).acao);
      }
      if (id) expect(c.tela().id).toBe(id);
      else expect(ultimo.fim).toBe("terminou");
      return c;
    },
    /** O gestor disse por telefone que consertou tudo o que estava parado. */
    consertou() {
      const parados = cel.visto().problemas.filter((p) => p.parado);
      for (const p of parados)
        cel.registros.push({
          id: cel.novoId(),
          tipo: "liberacao",
          dados: { problema_id: p.id, disse: "consertado" },
        });
      return c;
    },
    dados: (tipo) => cel.registros.filter((x) => x.tipo === tipo).map((x) => x.dados),
    guia: () => c.dados("guia").at(-1),
    item: (chave) => c.guia().itens.find((i) => i.chave === chave),
  };
  return c;
}

describe("o que se pergunta de cada caminhão", () => {
  it.each([
    ["com tudo", {}, 83],
    ["sem munck", { tem_munck: false }, 27],
    ["sem munck, só com cesto", { tem_munck: false, tem_cesto: true }, 27],
    ["sem cabine da turma", { tem_cabine: false }, 79],
    ["sem escada giratória", { tem_escada: false }, 81],
    ["sem controle remoto", { tem_controle_remoto: false }, 82],
    ["ninguém disse se tem controle remoto", { tem_controle_remoto: null }, 83],
  ])("%s: %o", (_, mudar, total) => {
    const lista = lugaresDoGuia({
      modelo: { guia: lerGuia() },
      caminhao: caminhao({ ...COMPLETO, ...mudar }),
    });
    expect(lista.flatMap((l) => l.itens)).toHaveLength(total);
    expect(lista.every((l) => l.itens.length > 0)).toBe(true);
  });

  it("os lugares na ordem de quem anda em volta do caminhão, com quantos faltam em cada um", () => {
    const { tipo, titulo, opcoes } = preparar().tela();
    expect([tipo, titulo]).toEqual(["lista", "GUIA DO MÊS"]);
    expect(opcoes.map((o) => [o.valor, o.falta])).toEqual(
      Object.entries(DO_LUGAR).map(([lugar, n]) => [lugar, `Faltam ${n}`])
    );
    expect(opcoes.filter((o) => o.forte).map((o) => o.rotulo)).toEqual(["Braço, torre e gancho"]);
  });
});

describe("o roteiro inteiro", () => {
  it.each([
    ["com munck e com cabine", {}, 83],
    ["com munck e sem cabine", { tem_cabine: false }, 79],
    ["sem munck e com cabine", SEM_MUNCK, 27],
    ["sem munck e sem cabine", { ...SEM_MUNCK, tem_cabine: false }, 23],
  ])("%s, tudo BOM: o guia vai sozinho com a última resposta", (_, mudar, total) => {
    const c = preparar({ base: { ...COMPLETO, ...mudar } }).ate();
    expect(c.cel.registros).toHaveLength(1);
    expect(c.cel.registros[0]).toMatchObject({ id: c.r().id, tipo: "guia" });
    expect(c.guia()).toEqual({
      caminhao_id: caminhao().id,
      modelo_versao: 1,
      terminado: true,
      inicio: AGORA,
      fim: AGORA,
      sem_internet: true,
      tecnico_id: null,
      feito_por: ana,
      itens: expect.any(Array),
      arquivos: [],
    });
    expect(c.guia().itens).toHaveLength(total);
    expect(c.item("16.09")).toEqual({ chave: "16.09", resposta: "conforme", em: AGORA });
    expect(c.ultimo().feito).toEqual({ ruins: 0 });
    expect(c.cel.visto().guia).toEqual({ por: ana.nome, em: AGORA });
    expect(telaDaResposta(c.cel.visto(), "guia", 0)).toMatchObject({
      tom: "verde",
      titulo: "GUIA DO MÊS PRONTO",
      linhas: [],
      avisos: [],
    });
  });

  it("a pergunta: a frase simples, a oficial pequena, e NÃO TEM só onde pode não ter", () => {
    const c = preparar().escolher("estrutura");
    expect(c.tela()).toMatchObject({
      tipo: "pergunta",
      titulo: "Base do munck",
      dica: "Onde o munck prende no caminhão",
      oficial: expect.any(String),
      nao_tem: false,
      progresso: { n: 1, total: 16 },
    });
    expect(c.tela().botoes.map((b) => b.rotulo)).toEqual(["RUIM", "BOM"]);
    c.toque("nao_tem"); // toque que a tela não oferece não responde nada
    expect(c.r().itens).toEqual({});
    c.ate("guia/10.11");
    expect(c.tela().nao_tem).toBe(true);
    c.toque("nao_tem");
    expect(c.r().itens["10.11"]).toEqual({ resposta: "nao_se_aplica", em: AGORA });
    expect(c.tela().id).toBe("guia/10.12");
  });

  it("acabou o lugar: volta à lista, e o próximo fica escuro", () => {
    const c = preparar().escolher("sapatas");
    c.ate("guia/lugares");
    const { opcoes } = c.tela();
    expect(opcoes[1]).toMatchObject({ detalhe: "PRONTO", feito: true, forte: false });
    expect(opcoes[1].falta).toBeUndefined();
    expect(opcoes[0].forte).toBe(true);
  });

  it("falta uma só", () => {
    const c = preparar().ate("guia/16.16").toque("voltar").toque("voltar").toque("voltar");
    c.toque("voltar");
    expect(c.tela().opcoes.at(-1).falta).toBe("Falta 1");
  });
});

describe("quem é o técnico", () => {
  const tecnicos = [beto, caio];
  it("os nomes, um por linha, e NENHUM", () => {
    const c = preparar({ tecnicos });
    expect(c.tela()).toMatchObject({
      tipo: "lista",
      titulo: "Quem é o técnico que está com você?",
    });
    expect(c.tela().opcoes.map((o) => o.rotulo)).toEqual([beto.nome, caio.nome, "NENHUM"]);
    expect(c.escolher(caio.id).ate().guia().tecnico_id).toBe(caio.id);
  });
  it("NENHUM segue, e o escritório fica sabendo", () => {
    expect(preparar({ tecnicos }).escolher(null).ate().guia().tecnico_id).toBeNull();
  });
  it("não pergunta se quem está com o celular é o técnico, e vai o nome dele", () => {
    const c = preparar({ tecnicos, pessoa: beto });
    expect(c.tela().id).toBe("guia/lugares");
    expect(c.ate().guia().tecnico_id).toBe(beto.id);
  });
  it("tocou no nome errado: sai sem responder nada, e a pergunta volta", () => {
    const c = preparar({ tecnicos }).escolher(beto.id).toque("voltar");
    expect(c.ultimo().fim).toBe("saiu");
    expect(c.tela().id).toBe("guia/tecnico");
    c.escolher(caio.id).escolher("fora").toque("bom").toque("voltar").toque("voltar");
    c.toque("voltar");
    expect(c.ultimo().fim).toBe("saiu");
    expect(c.tela().id).toBe("guia/lugares");
  });
  it("disse NENHUM: ao retomar, pergunta de novo. Quem escolheu um nome não é perguntado", () => {
    const sozinha = preparar({ tecnicos }).escolher(null).escolher("fora").toque("bom");
    expect(sozinha.tela().tipo).toBe("pergunta");
    const depois = retomar(sozinha.r());
    expect(telaDoTrabalho(depois, sozinha.cel.ctx()).id).toBe("guia/tecnico");
    const { r } = agir(depois, { tipo: "escolher", valor: caio.id }, sozinha.cel.ctx());
    expect(r).toMatchObject({ tecnico: caio.id, itens: sozinha.r().itens });
    const com = preparar({ tecnicos }).escolher(beto.id).escolher("fora").toque("bom");
    expect(retomar(com.r())).toEqual(com.r());
  });
});

describe("tocou em RUIM", () => {
  it("o item só do guia que para: vai na hora, tela vermelha, e CONTINUAR segue", () => {
    const c = preparar().ate("guia/10.05").toque("ruim");
    expect(c.tela()).toMatchObject({
      tipo: "foto",
      titulo: "Tire foto do defeito, de perto",
      progresso: { n: 4, total: 16 },
    });
    c.foto();
    expect(c.tela()).toMatchObject({
      tipo: "defeitos",
      sub: "Rolamento do giro",
      opcoes: ["Faz barulho", "Trava ou dá tranco", "Tem folga"],
    });
    c.escolher("Faz barulho");
    expect(c.cel.registros).toHaveLength(1);
    expect(c.dados("problema")[0]).toEqual({
      caminhao_id: caminhao().id,
      origem: "guia",
      guia_item: "10.05",
      item: "guia:10.05",
      texto: "Faz barulho",
      modelo_versao: 1,
      feito_em: AGORA,
      feito_por: ana,
      arquivos: [expect.objectContaining({ ponto: "dano", n: 1, sha256: expect.any(String) })],
    });
    expect(c.tela()).toMatchObject({
      tom: "vermelho",
      titulo: "NÃO USE O MUNCK NEM O CESTO",
      linhas: ["Rolamento do giro: Faz barulho"],
      ligar: true,
    });
    c.toque("continuar");
    expect(c.tela().id).toBe("guia/10.07");
    c.ate("guia/espera").consertou().ate();
    expect(c.item("10.05")).toEqual({
      chave: "10.05",
      resposta: "nao_conforme",
      em: AGORA,
      problema_id: c.cel.registros[0].id,
      item: "guia:10.05",
      texto: "Faz barulho",
    });
    expect(c.ultimo().feito).toEqual({ ruins: 1 });
    expect(telaDaResposta(c.cel.visto(), "guia", 1)).toMatchObject({
      tom: "amarelo",
      linhas: ["1 coisa ruim"],
      avisos: [],
    });
  });

  it.each([
    ["sim", "recado", false],
    ["nao", "resultado", true],
  ])("o que não para pergunta se dá para usar: %s", (resposta, tipo, parado) => {
    const c = preparar().ate("guia/10.50").ruim("Sem graxa");
    expect(c.tela().titulo).toBe("Dá para usar até o conserto?");
    c.toque(resposta);
    expect(c.tela().tipo).toBe(tipo);
    expect(c.cel.visto().parado.munck).toBe(parado);
    expect(c.dados("problema")[0].da_para_usar).toBe(!parado);
    if (parado) c.ate("guia/espera").consertou();
    c.ate();
    expect(c.item("10.50")).toMatchObject({ item: "guia:10.50", da_para_usar: !parado });
  });

  it("o que também é do checklist: vai para o mesmo destino, dizendo de que item é", () => {
    const c = preparar().ate("guia/10.02").ruim("Trinca na solda");
    expect(c.dados("problema")[0]).toMatchObject({
      guia_item: "10.02",
      item: "munck_braco_cesto",
      texto: "Soldas do munck: Trinca na solda",
    });
  });

  it("farol pergunta da noite e da chuva, como no dia", () => {
    const c = preparar().ate("guia/16.30").toque("ruim");
    expect(c.tela().titulo).toBe("O que está ruim?");
    c.escolher("Farol, lanterna, luz de placa ou giroflex").foto().escolher("Quebrado");
    expect(c.tela().titulo).toBe("Vai rodar de noite ou na chuva hoje?");
    c.toque("sim");
    expect(c.tela().titulo).toBe("NÃO SAIA");
    expect(c.dados("problema")[0]).toMatchObject({
      item: "farois_lanternas",
      noite_ou_chuva: true,
      texto: "Farol, lanterna, luz de placa ou giroflex: Quebrado",
    });
  });

  it("escada de mão: só ela para, e o caminhão pode sair", () => {
    const c = preparar().ate("guia/16.17").ruim("Degrau quebrado");
    expect(c.tela().titulo).toBe("SEPARE A ESCADA DE MÃO. NÃO USE");
    expect(c.cel.visto().parado).toMatchObject({
      escada_mao: true,
      escada: false,
      caminhao: false,
    });
    expect(telaDaResposta(c.cel.visto(), "motorista")).toMatchObject({
      titulo: "PODE SAIR",
      avisos: ["SEPARE A ESCADA DE MÃO. NÃO USE"],
    });
  });

  it("a última resposta ruim já leva o guia, antes de a pessoa sair da tela vermelha", () => {
    const c = preparar().ate("guia/16.16").ruim("Não trava");
    expect(c.cel.registros.map((x) => x.tipo)).toEqual(["problema", "guia"]);
    expect(c.guia().terminado).toBe(true);
    expect(c.ultimo().fim).toBeNull();
    expect(c.tela().tom).toBe("vermelho");
    expect(fecharPelaMetade(c.r(), c.cel.ctx())).toEqual([]); // morreu aqui: não vai de novo
    c.toque("continuar");
    expect(c.ultimo()).toMatchObject({ fim: "terminou", feito: { ruins: 1 } });
    expect(c.cel.registros).toHaveLength(2);
  });

  it("o guia já foi e a ficha ganhou itens: CONTINUAR acaba, e não abre pergunta que não vai", () => {
    const c = preparar({ base: SEM_MUNCK }).ate("guia/16.16").ruim("Não trava");
    const comCabine = { ...c.cel.ctx(), caminhao: { ...c.cel.visto(), tem_cabine: true } };
    const { feito, registros } = agir(c.r(), { tipo: "continuar" }, comCabine);
    expect(feito).toEqual({ ruins: 1 });
    expect(registros).toEqual([]);
  });
});

describe("qual pneu", () => {
  const aberto = (id, item, mudar) => ({
    id,
    item,
    titulo: "Pneu",
    texto: "Careca",
    area: "caminhao",
    parado: true,
    situacao: "decidir",
    visto_por: "Caio Ajudante",
    visto_em: "2026-02-27T10:00:00.000Z",
    ...mudar,
  });

  it("pergunta qual antes de tudo; a escolha diz o destino e entra na frase", () => {
    const c = preparar().ate("guia/16.01").toque("ruim");
    expect(c.tela()).toMatchObject({ tipo: "escolha", titulo: "Qual pneu?" });
    expect(c.tela().opcoes.map((o) => o.desenho)).toEqual([
      "pneu_frente_motorista",
      "pneus_tras_motorista",
      "pneu_frente_passageiro",
      "pneus_tras_passageiro",
      "estepe",
    ]);
    c.toque("voltar");
    expect(c.tela().id).toBe("guia/16.01");
    c.toque("ruim").escolher("De trás, lado do motorista").foto().escolher("Careca");
    expect(c.tela().titulo).toBe("NÃO SAIA");
    expect(c.dados("problema")[0]).toMatchObject({
      item: "pneus_tras_motorista",
      guia_item: "16.01",
      texto: "De trás, lado do motorista: Careca",
    });
    expect(c.tela().linhas).toEqual(["Pneus de trás, lado do motorista: Careca"]); // sem dizer o pneu duas vezes
  });

  it("o estepe não para: pergunta se dá para usar", () => {
    const c = preparar().ate("guia/16.01").toque("ruim").escolher("Estepe").foto();
    c.escolher("Careca");
    expect(c.tela().titulo).toBe("Dá para usar até o conserto?");
  });

  it("só pergunta se é o mesmo no pneu que já estava avisado", () => {
    const problemas = [aberto("p1", "pneu_frente_motorista"), aberto("p2", "estepe")];
    const c = preparar({ base: { ...COMPLETO, problemas } })
      .ate("guia/16.01")
      .toque("ruim");
    c.escolher("De trás, lado do passageiro");
    expect(c.tela().tipo).toBe("foto");
    c.toque("voltar").escolher("Da frente, lado do motorista");
    expect(c.tela()).toMatchObject({
      titulo: "É este mesmo defeito?",
      destaque: "Careca",
      dica: "Avisado 27/02 por Caio",
    });
  });
});

describe("é o mesmo defeito", () => {
  const problema = {
    id: "00000000-0000-4000-8000-00000000d001",
    item: "munck_braco_cesto",
    titulo: "Braço do munck",
    texto: "Trinca na solda",
    area: "munck",
    parado: true,
    situacao: "decidir",
    visto_por: "Beto Operador",
    visto_em: "2026-03-01T10:00:00.000Z",
  };
  const chegar = () =>
    preparar({ base: { ...COMPLETO, problemas: [problema] } })
      .ate("guia/10.02")
      .toque("ruim");

  it("SIM: soma um aviso no que veio do checklist, e o item do guia aponta para ele", () => {
    const c = chegar().toque("sim");
    expect(c.dados("problema")).toEqual([]);
    expect(c.dados("registro")).toEqual([
      expect.objectContaining({ tipo: "de_novo", problema_id: problema.id }),
    ]);
    expect(c.tela().titulo).toBe("NÃO USE O MUNCK NEM O CESTO");
    c.ate("guia/espera").consertou().ate();
    expect(c.item("10.02")).toMatchObject({
      resposta: "nao_conforme",
      problema_id: problema.id,
      item: "munck_braco_cesto",
      texto: "Trinca na solda",
    });
  });

  it("NÃO: abre outro", () => {
    const c = chegar().toque("nao").foto().escolher("Solda quebrada");
    expect(c.dados("problema")).toHaveLength(1);
    expect(c.dados("registro")).toEqual([]);
  });

  it("o defeito contado agora há pouco no próprio guia também vale", () => {
    const c = preparar().ate("guia/10.06").ruim("Trinca").toque("continuar").toque("ruim");
    expect(c.tela()).toMatchObject({
      titulo: "É este mesmo defeito?",
      destaque: "Base do munck: Trinca",
    });
  });
});

describe("munck com defeito não se mexe até o conserto", () => {
  const MEXE = lerGuia()
    .itens.filter((i) => i.mexe)
    .map((i) => i.chave);
  const defeito = {
    id: "00000000-0000-4000-8000-00000000d002",
    origem: "checklist",
    item: "munck_oleo_mangueiras",
    titulo: "Óleo e mangueiras do munck",
    texto: "Vaza óleo",
    area: "munck",
    parado: true,
    situacao: "decidir",
  };
  const com = (mudar) => ({ base: { ...COMPLETO, problemas: [{ ...defeito, ...mudar }] } });
  const lugar = (c, valor) => c.tela().opcoes.find((o) => o.valor === valor);

  it("já estava parado: o que pede para mexer não aparece, não conta e fica para depois", () => {
    const c = preparar(com());
    expect(MEXE).toHaveLength(21);
    expect(lugar(c, "comandos").falta).toBe("Faltam 2"); // eram 11: nove pedem para mexer
    c.escolher("comandos");
    expect(c.tela().id).toBe("guia/10.26");
    c.toque("bom").toque("bom");
    expect(lugar(c, "comandos")).toMatchObject({ falta: "Depois do conserto", forte: false });
    expect(lugar(c, "comandos").feito).toBeUndefined();
    c.escolher("comandos"); // só o que já foi respondido pode ser visto
    expect(c.tela()).toMatchObject({ id: "guia/10.26", resposta: "bom" });
  });

  it("parou no meio do guia: só o que não mexe continua, e o guia espera", () => {
    const c = preparar().ate("guia/10.05").ruim("Trava ou dá tranco").toque("continuar");
    c.ate("guia/espera");
    expect(c.tela()).toMatchObject({
      tipo: "resultado",
      tom: "amarelo",
      titulo: "O RESTO FICA PARA DEPOIS",
    });
    expect(MEXE.filter((k) => c.r().itens[k])).toEqual(["10.05"]);
    expect(c.dados("guia")).toEqual([]); // não foi: falta gente responder
    c.toque(c.tela().botoes[0].acao);
    expect(c.ultimo().fim).toBe("saiu");
    expect(c.tela().id).toBe("guia/espera"); // tocou de novo no cartão, e nada mudou
  });

  it("o gestor liberou: as que esperavam voltam, e o guia vai inteiro", () => {
    const c = preparar(com()).ate("guia/espera").consertou();
    expect(c.tela().id).toBe("guia/lugares");
    expect(lugar(c, "estrutura").falta).toBe("Faltam 2");
    c.ate();
    expect(c.guia().itens).toHaveLength(83);
    expect(c.guia().terminado).toBe(true);
  });

  it("parou depois de tudo o que mexe já estar respondido: o guia termina, com o aviso", () => {
    const c = preparar();
    for (const l of ["sapatas", "oleo", "comandos", "medidores"]) c.escolher(l).ate("guia/lugares");
    c.ate("guia/10.12").ruim("Aberto ou torto").toque("continuar").ate();
    expect(c.guia().itens).toHaveLength(83);
    expect(telaDaResposta(c.cel.visto(), "guia", 1)).toMatchObject({
      tom: "amarelo",
      linhas: ["1 coisa ruim"],
      avisos: ["NÃO USE O MUNCK NEM O CESTO"],
    });
  });

  it.each([
    ["laudo vencido para o munck, mas ele anda", { origem: "documento", item: "doc:laudo_munck" }],
    ["defeito que não para", { parado: false }],
    ["o que parou foi o caminhão", { area: "caminhao" }],
    ["o que parou foi a escada", { area: "escada" }],
  ])("%s: pergunta tudo", (_, mudar) => {
    const c = preparar(com(mudar)).ate();
    expect(c.guia().itens).toHaveLength(83);
  });

  it("o munck parou por outro celular enquanto ela contava o defeito: termina de contar", () => {
    const c = preparar().ate("guia/10.05").toque("ruim");
    const parado = { ...c.cel.ctx(), caminhao: caminhao(com().base) };
    expect(telaDoTrabalho(c.r(), parado).titulo).toBe("Tire foto do defeito, de perto");
    const antes = preparar().ate("guia/10.05");
    expect(telaDoTrabalho(antes.r(), parado).id).toBe("guia/10.07"); // ainda não tinha tocado em RUIM
  });

  it("virou o mês esperando: vai como não terminado, sem o que faltou", () => {
    const c = preparar(com()).ate("guia/espera");
    const [guia, ...resto] = fecharPelaMetade(c.r(), c.cel.ctx());
    expect(resto).toEqual([]);
    expect(guia.dados).toMatchObject({ terminado: false, fim: null });
    expect(guia.dados.itens).toHaveLength(62);
  });
});

describe("voltar e reabrir", () => {
  it("anda uma pergunta para trás no lugar, depois a lista, depois o início", () => {
    const c = preparar().escolher("sapatas").toque("bom").toque("bom");
    c.toque("voltar");
    expect(c.tela()).toMatchObject({ id: "guia/10.22", resposta: "bom" });
    c.toque("voltar").toque("voltar");
    expect(c.tela()).toMatchObject({ id: "guia/lugares" });
    expect(c.tela().opcoes[1].falta).toBe("Faltam 5");
    c.toque("voltar");
    expect(c.ultimo().fim).toBe("saiu");
    expect(c.escolher("sapatas").tela().id).toBe("guia/10.51"); // a primeira sem resposta
  });

  it("voltar pula o que saiu RUIM: já foi para o gestor", () => {
    const c = preparar().escolher("cabine").toque("bom").ruim("Com folga").toque("continuar");
    expect(c.tela().id).toBe("guia/16.08");
    c.toque("voltar");
    expect(c.tela().id).toBe("guia/16.03");
  });

  it("voltou e respondeu de novo: segue para a primeira que falta", () => {
    const c = preparar().escolher("sapatas").toque("bom").toque("bom").toque("voltar");
    c.toque("voltar").toque("bom");
    expect(c.tela().id).toBe("guia/10.51");
  });

  it("lugar pronto: passa pelo que foi BOM ou NÃO TEM, e a resposta pode mudar", () => {
    const c = preparar().escolher("cabine").toque("bom").ruim("Com folga").toque("continuar");
    c.ate("guia/lugares");
    const vistas = [];
    c.escolher("cabine");
    while (c.tela().tipo === "pergunta") {
      vistas.push(c.tela().id);
      expect(c.tela().resposta).toBe("bom");
      c.toque("bom");
    }
    expect(vistas).toEqual(
      ["16.03", "16.08", "16.24", "16.23", "16.27", "16.10", "16.26", "16.25"].map(
        (k) => `guia/${k}`
      )
    );
    c.escolher("cabine").toque("bom").toque("ruim").toque("nao").foto().escolher("Trincado");
    expect(c.r().itens["16.08"].resposta).toBe("nao_conforme");
    expect(c.dados("problema")).toHaveLength(2);
  });

  it("lugar em que tudo saiu RUIM não abre: não há o que mudar", () => {
    const c = preparar({ base: { ...COMPLETO, tem_escada: false } }).escolher("escadas");
    c.ruim("Degrau quebrado").toque("continuar").toque("ruim").toque("nao");
    c.foto().escolher("Não trava").toque("continuar");
    expect(c.tela().opcoes.at(-1).detalhe).toBe("PRONTO");
    expect(c.escolher("escadas").tela().id).toBe("guia/lugares");
  });

  it("a ficha mudou e levou o que faltava: a tela diz que acabou", () => {
    const c = preparar({ base: { ...COMPLETO, tem_escada: true } }).ate("guia/16.18");
    c.toque("voltar");
    c.escolher("escadas").ate("guia/lugares");
    const semCabine = { ...c.cel.ctx(), caminhao: { ...c.cel.visto(), tem_cabine: false } };
    expect(telaDoTrabalho(c.r(), semCabine)).toMatchObject({ id: "guia/fim", titulo: "ACABOU" });
    const { registros, feito } = agir(c.r(), { tipo: "acabar" }, semCabine);
    expect(feito).toEqual({ ruins: 0 });
    expect(registros).toEqual([expect.objectContaining({ tipo: "guia" })]);
    expect(registros[0].dados.itens).toHaveLength(79);
  });
});

describe("parou no meio", () => {
  it("o prazo é o fim do mês, e não o do dia", () => {
    const r = preparar().r();
    expect(passouDoPrazo(r, "2026-03-31T23:00:00Z")).toBe(false);
    expect(passouDoPrazo(r, "2026-04-01T02:59:00Z")).toBe(false); // em Brasília ainda é 31
    expect(passouDoPrazo(r, "2026-04-01T03:00:00Z")).toBe(true);
    expect(passouDoPrazo(r, "2024-01-01T10:00:00Z")).toBe(false); // o relógio voltou: não é outro mês
  });

  it("passou o mês: vai como não terminado, com o que foi respondido", () => {
    const c = preparar().escolher("cabine").toque("bom").toque("bom");
    const [registro, ...resto] = fecharPelaMetade(c.r(), c.cel.ctx());
    expect(resto).toEqual([]);
    expect(registro.dados).toMatchObject({ terminado: false, fim: null });
    expect(registro.dados.itens.map((i) => i.chave)).toEqual(["16.03", "16.09"]);
    expect(fecharPelaMetade(preparar().r(), c.cel.ctx())).toEqual([]); // não respondeu nada: não vai
  });

  it("largou no meio do defeito: o aviso vai com a foto", () => {
    const c = preparar().ate("guia/10.05").toque("ruim").foto();
    expect(arquivosDoRascunho(c.r()).size).toBe(1);
    const [problema, guia] = fecharPelaMetade(c.r(), c.cel.ctx());
    expect(problema).toMatchObject({
      tipo: "problema",
      dados: { item: "guia:10.05", texto: "Avisou e não disse o que é" },
    });
    expect(problema.dados.arquivos[0].sha256).toHaveLength(64);
    expect(guia.dados.itens.at(-1)).toMatchObject({
      chave: "10.05",
      resposta: "nao_conforme",
      problema_id: problema.id,
    });
  });

  it("largou em Qual pneu: o aviso vai sem dizer qual", () => {
    const c = preparar().ate("guia/16.01").toque("ruim");
    const [problema] = fecharPelaMetade(c.r(), c.cel.ctx());
    expect(problema.dados).toMatchObject({
      item: null,
      guia_item: "16.01",
      texto: "Pneus e estepe: Avisou e não disse o que é",
    });
  });

  it("largou em Qual pneu com o estepe já avisado: não vira o defeito do estepe", () => {
    const estepe = {
      id: "p-estepe",
      item: "estepe",
      titulo: "Estepe",
      texto: "Murcho",
      area: "caminhao",
      situacao: "programada",
    };
    const c = preparar({ base: { ...COMPLETO, problemas: [estepe] } });
    c.ate("guia/16.01").toque("ruim");
    const [problema, guia] = fecharPelaMetade(c.r(), c.cel.ctx());
    expect(problema).toMatchObject({ tipo: "problema", dados: { item: null, guia_item: "16.01" } });
    expect(guia.dados.itens.find((i) => i.chave === "16.01").problema_id).toBe(problema.id);
    c.escolher("Estepe"); // já disse qual: vale o que estava avisado
    expect(fecharPelaMetade(c.r(), c.cel.ctx())[0].dados).toMatchObject({
      tipo: "igual",
      problema_id: "p-estepe",
    });
  });
});

it("o guia do outro mês, o não terminado e o segundo do mês não valem", () => {
  const c = preparar({ base: SEM_MUNCK }).ate();
  const [primeiro] = c.cel.registros;
  const com = (id, mudar) => ({ ...primeiro, id, dados: { ...primeiro.dados, ...mudar } });
  const vale = (...registros) => {
    c.cel.registros.splice(0, 9, ...registros);
    return c.cel.visto().guia;
  };
  expect(vale(com("a", { terminado: false, fim: null }))).toBeNull();
  expect(vale(com("b", { inicio: "2026-02-28T10:00:00Z" }))).toBeNull();
  expect(vale(primeiro, com("c", { feito_por: beto })).por).toBe(ana.nome);
});

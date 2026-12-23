// O que mostrar em cada passo. Uma pergunta por tela, no máximo dois botões grandes.
import {
  contaDoTanque,
  fotosDoChecklist,
  leituraDo,
  passoAtual,
  progresso,
  respostaPresa,
} from "./checklist.js";
import { etapaDoDefeito, fotosDoDefeito } from "./defeito.js";
import { itensDoLugar, lugares } from "./aviso.js";
import { etapaDaLeitura } from "./leitura.js";
import { itemDoModelo, nomeDaArea } from "./modelo.js";
import { comVirgula, conferirKm, kmTexto, litrosTexto } from "./numeros.js";
import { oQueParou, problemasDoItem, respostaDoCaminhao } from "./situacao.js";
import { anotado, BOM, camera, NAO, pergunta, RUIM, SEGUIR, SIM } from "./telas-base.js";
import { telaDaVistoria } from "./telas-vistoria.js";
import { diaCurto, quandoCurto } from "./tempo.js";
import { defeitoCurto, naoUse, primeiroNome, SEM_COMPROVANTE, SEM_FOTO } from "./textos.js";

const jaAvisado = (p, agora) =>
  p.situacao === "programada" && p.data_limite
    ? `Conserto marcado até ${diaCurto(p.data_limite)}`
    : `Avisado ${quandoCurto(p.visto_em, agora)}${p.visto_por ? ` por ${primeiroNome(p.visto_por)}` : ""}`;

function telaDoDefeito(d, ctx, id) {
  const item = d.chave ? itemDoModelo(ctx.modelo, d.chave) : null;
  const desenho = d.chave ?? "outra_coisa";
  const etapa = etapaDoDefeito(d, ctx.modelo);
  const nome = item?.nome ?? "Outra coisa";
  const base = `${id}/${etapa}`;
  switch (etapa) {
    case "mesmo": {
      const p = d.abertos[0];
      return pergunta(`${base}/${p.id}`, "É este mesmo defeito?", {
        desenho,
        destaque: p.texto ?? p.titulo,
        dica: jaAvisado(p, ctx.agora),
      });
    }
    case "foto":
      return camera(`${base}/${d.fotos.length}`, "Tire foto do defeito, de perto", { desenho });
    case "o_que_tem": {
      const defeitos = item?.defeitos ?? [];
      return {
        tipo: "defeitos",
        id: base,
        titulo: defeitos.length ? "O que tem?" : "Fale o que tem",
        sub: nome,
        opcoes: defeitos,
        fotos: fotosDoDefeito(d),
        voltar: true,
      };
    }
    case "falar":
      return {
        tipo: "falar",
        id: base,
        titulo: "Fale o que tem",
        so_foto: fotosDoDefeito(d).length ? "MANDAR SÓ A FOTO" : "MANDAR ASSIM",
        voltar: true,
      };
    case "consertou":
      return pergunta(base, "Já consertou agora?", { desenho, destaque: d.texto });
    case "noite":
      return pergunta(base, "Vai rodar de noite ou na chuva hoje?", { desenho: "noite_chuva" });
    case "piorou":
      return pergunta(base, "Piorou?", {
        desenho,
        destaque: d.mesmo.texto,
        dica: jaAvisado(d.mesmo, ctx.agora),
      });
    default:
      return pergunta(base, d.mesmo ? "Dá para usar até consertar?" : "Dá para rodar assim?", {
        desenho,
      });
  }
}

/** O que muda de um número para o outro: a foto, o teclado e o que a IA procura. */
const NUMEROS = {
  km: {
    ler: "km",
    casas: 7,
    unidade: "km",
    nome: "KM do painel",
    escrever: kmTexto,
    foto: {
      titulo: "Agora o painel, com o KM",
      desenho: "km",
      semFoto: SEM_FOTO,
    },
    digite: { titulo: "Digite o KM do painel" },
  },
  comprovante: {
    ler: "litros",
    casas: 3,
    unidade: "litros",
    nome: "Comprovante",
    escrever: litrosTexto,
    foto: {
      titulo: "Foto do comprovante",
      desenho: "comprovante",
      semFoto: SEM_COMPROVANTE,
    },
    digite: {
      titulo: "Quantos litros?",
      dica: "Só o número antes da vírgula",
    },
  },
};

function dicaDaKm(km, { caminhao }) {
  const ultima = kmTexto(caminhao.km_atual ?? 0);
  return {
    menor: `É menor que o último: ${ultima}`,
    muito_maior: `É muito maior que o último: ${ultima}`,
  }[conferirKm(km, caminhao.km_atual)];
}

/** Foto, leitura, "é este número?" e teclado: igual para o KM e para os litros. `alerta`: por que o número parece errado. */
function telaDaLeitura(chave, l, ctx, { id = chave, alerta }) {
  const n = NUMEROS[chave];
  const etapa = etapaDaLeitura(l);
  if (etapa === "foto") return camera(id, n.foto.titulo, n.foto);
  const comum = { id: `${id}/${etapa}`, arquivo: l.foto, voltar: true };
  if (etapa === "lendo")
    return { ...comum, tipo: "lendo", titulo: "Lendo o número...", ler: n.ler };
  if (etapa === "digitar") {
    const ultima = chave === "km" && ctx.caminhao.km_atual;
    return {
      ...comum,
      ...n.digite,
      tipo: "numeros",
      ler: n.ler,
      casas: n.casas,
      ultima: ultima ? kmTexto(ultima) : null,
    };
  }
  const numero = n.escrever(l.duvida);
  return pergunta(comum.id, "É este número?", {
    ...comum,
    numero,
    unidade: n.unidade,
    dica: alerta,
    alerta: Boolean(alerta),
  });
}

function telaParou(area, ctx, problemaId, botoes) {
  const p = ctx.caminhao.problemas.find((x) => x.id === problemaId);
  const titulo = naoUse(ctx.caminhao, area);
  return {
    tipo: "resultado",
    id: `parou/${problemaId}`,
    tom: "vermelho",
    icone: "pare",
    titulo,
    linhas: p ? [defeitoCurto(p)] : [],
    ligar: true,
    problemas: [problemaId],
    botoes,
  };
}

const RECADOS = {
  sem_media: "A média sai na próxima vez que encher o tanque.",
  gestor_confere: "O gestor vai conferir os litros.",
};

function telaDoItem(r, passo, ctx, andamento) {
  const { item } = passo;
  if (respostaPresa(r, passo))
    return {
      tipo: "resultado",
      id: `${passo.id}/anotado`,
      tom: "amarelo",
      icone: "certo",
      titulo: "Já anotado",
      linhas: [`${item.aviso}: ${r.itens[item.chave].texto ?? "Falou no áudio"}`],
      botoes: [SEGUIR],
      voltar: true,
      progresso: andamento,
    };
  const aberto = problemasDoItem(ctx.caminhao, item.chave)[0];
  const comum = {
    desenho: item.chave,
    titulo: item.nome,
    dica: item.dica,
    faixa: aberto ? defeitoCurto({ ...aberto, titulo: "Já avisado" }) : null,
    botoes: [RUIM, BOM],
    voltar: true,
    progresso: andamento,
  };
  const foto = r.fotos[item.chave];
  // a câmera já está aberta: o toque em RUIM ou BOM tira a foto e responde
  if (item.foto && !foto) return { ...comum, tipo: "olhar", id: passo.id, semFoto: SEM_FOTO };
  return {
    ...comum,
    tipo: "pergunta",
    id: foto ? `${passo.id}/com_foto` : passo.id,
    ...(foto?.sha256 ? { arquivo: foto, desenho: null } : {}),
    outra_foto: Boolean(item.foto),
    resposta: r.itens[item.chave]?.resposta === "ok" ? "bom" : null,
  };
}

function telaDaMedia(r, ctx, andamento) {
  const { rodou, gastou, media } = contaDoTanque(r, ctx);
  const ultima = ctx.caminhao.abastecimento.media;
  const andou = `Andou ${kmTexto(rodou)} km com ${comVirgula(gastou)} litros`;
  return {
    tipo: "resultado",
    id: "media",
    tom: "escuro",
    desenho: "abasteceu",
    titulo: `${comVirgula(media)} km por litro`,
    linhas: [andou, ultima && `Na última vez: ${comVirgula(ultima)}`].filter(Boolean),
    botoes: [SEGUIR],
    voltar: true,
    progresso: andamento,
  };
}

function telaDoChecklist(r, ctx) {
  if (r.parou) {
    const area = itemDoModelo(ctx.modelo, r.parou.chave)?.area ?? "caminhao";
    return telaParou(area, ctx, r.parou.problema_id, [SEGUIR]);
  }
  if (r.recado) return anotado(r.recado, RECADOS[r.recado]);
  const { passo } = passoAtual(r, ctx);
  const andamento = progresso(r, ctx);
  if (r.refazer) {
    const item = itemDoModelo(ctx.modelo, r.refazer);
    const foto = item ? { titulo: item.nome, desenho: item.chave } : NUMEROS[r.refazer].foto;
    return camera(`refazer/${r.refazer}`, foto.titulo, { ...foto, progresso: andamento });
  }
  if (r.defeito) return { ...telaDoDefeito(r.defeito, ctx, passo.id), progresso: andamento };

  if (passo.id === "quem_opera") {
    const nome = nomeDaArea(ctx.caminhao, "munck");
    return pergunta(passo.id, `Quem vai operar o ${nome} hoje?`, {
      desenho: "inicio:munck",
      botoes: [
        { ...NAO, rotulo: "OUTRA PESSOA", icone: "outra_pessoa" },
        { ...SIM, rotulo: "EU", icone: "pessoa" },
      ],
    });
  }
  if (passo.item) return telaDoItem(r, passo, ctx, andamento);
  if (passo.id === "mais")
    return pergunta(passo.id, "Tem mais alguma coisa estragada?", {
      desenho: "outra_coisa",
      progresso: andamento,
    });
  const leitura = leituraDo(r, passo);
  if (leitura) {
    const conta = passo.id === "comprovante" && contaDoTanque(r, ctx, leitura.duvida);
    const alerta = conta
      ? conta.estranha && `Andou ${kmTexto(conta.rodou)} km. Olhe no comprovante`
      : passo.id === "km" && leitura.duvida && dicaDaKm(leitura.duvida, ctx);
    const tela = telaDaLeitura(passo.id, leitura, ctx, { alerta: alerta || undefined });
    return { ...tela, progresso: andamento };
  }
  if (passo.id === "abasteceu")
    return pergunta(passo.id, "Abasteceu?", {
      desenho: "abasteceu",
      dica: "Depois do último checklist",
      progresso: andamento,
    });
  if (passo.id === "encheu")
    return pergunta(passo.id, "Encheu o tanque?", { desenho: "encheu", progresso: andamento });
  if (passo.id === "media") return telaDaMedia(r, ctx, andamento);
  return {
    tipo: "quadro",
    id: "conferir",
    titulo: "As fotos ficaram boas?",
    dica: "Toque na foto para tirar de novo",
    fotos: fotosDoChecklist(r, ctx).map(({ chave, item, leitura: l, foto }) => {
      const n = NUMEROS[chave];
      const numero = l?.valor && `${n.escrever(l.valor)} ${n.unidade}`;
      return { chave, nome: item?.nome ?? (numero || n.nome), ...foto };
    }),
    voltar: true,
  };
}

const LUGARES = {
  fora: { rotulo: "Fora", desenho: "lado_motorista" },
  cabine: { rotulo: "Cabine", desenho: "direcao_vidro_espelho" },
  munck: { rotulo: "Munck", desenho: "inicio:munck" },
  escada: { rotulo: "Escada do caminhão", desenho: "escada_caminhao" },
};

function telaDoAviso(r, ctx) {
  if (r.defeito) return telaDoDefeito(r.defeito, ctx, `aviso/${r.defeito.chave ?? "dano"}`);
  if (r.passo === "km") {
    const alerta = r.km.duvida ? dicaDaKm(r.km.duvida, ctx) : undefined;
    const tela = telaDaLeitura("km", r.km, ctx, { id: "aviso/km", alerta });
    return tela.tipo === "foto" ? { ...tela, voltar: false } : tela; // o defeito já foi: daqui não se volta
  }
  if (r.passo === "qual")
    return {
      tipo: "escolha",
      id: `qual/${r.grupo}`,
      titulo: "O que está ruim?",
      opcoes: itensDoLugar(r.grupo, ctx).map((i) => ({
        valor: i.chave,
        rotulo: i.aviso,
        desenho: i.chave,
      })),
      voltar: true,
    };
  return {
    tipo: "escolha",
    id: "onde",
    titulo: "Onde está o defeito?",
    opcoes: [
      ...lugares(ctx).map((l) => ({
        valor: l,
        ...LUGARES[l],
        ...(l === "munck" && !ctx.caminhao.tem_munck ? { rotulo: "Cesto" } : {}),
      })),
      { acao: { tipo: "outra_coisa" }, rotulo: "Outra coisa", desenho: "outra_coisa" },
    ],
    voltar: true,
  };
}

/** A tela do trabalho em andamento. ctx: { modelo, caminhao (visto), pessoa, agora, online } */
export function telaDoTrabalho(r, ctx) {
  if (r.tipo === "checklist") return telaDoChecklist(r, ctx);
  return r.tipo === "vistoria" ? telaDaVistoria(r, ctx) : telaDoAviso(r, ctx);
}

/** A resposta em tela inteira. `parte`: motorista, operador, ou a área que acabou de parar. */
export function telaDaResposta(visto, parte) {
  const linhasDe = (area) => oQueParou(visto, area).map(defeitoCurto);
  const pare = (area) => {
    const titulo = naoUse(visto, area);
    return {
      tipo: "resultado",
      id: `resposta/${area}`,
      tom: "vermelho",
      icone: "pare",
      titulo,
      linhas: linhasDe(area),
      problemas: oQueParou(visto, area).map((p) => p.id),
      ligar: true,
      liberar: true,
    };
  };
  if (parte === "escada" && visto.parado.escada) return pare("escada");
  if ((parte === "operador" || parte === "munck") && visto.parado.munck) return pare("munck");
  const resposta = respostaDoCaminhao(visto);
  if (resposta === "nao_saia") return pare("caminhao");
  const munck = parte === "operador" || parte === "munck";
  const titulo = munck ? `PODE USAR O ${nomeDaArea(visto, "munck").toUpperCase()}` : "PODE SAIR";
  const avisos = [
    resposta === "sem_munck" && naoUse(visto, "munck"),
    visto.parado.escada && naoUse(visto, "escada"),
  ].filter(Boolean);
  return {
    tipo: "resultado",
    id: `resposta/${resposta}`,
    tom: "verde",
    icone: "certo",
    titulo,
    linhas: [],
    avisos,
  };
}

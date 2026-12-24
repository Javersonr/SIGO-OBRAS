// As telas do guia do mês: quem é o técnico, os lugares do caminhão e uma pergunta por item.
import {
  esperamEm,
  esperamNoGuia,
  faltamEm,
  faltamNoGuia,
  guiaAgora,
  perguntaTecnico,
} from "./guia.js";
import { anotado, BOM, RUIM } from "./telas-base.js";
import { telaDoDefeito, telaParou } from "./telas-defeito.js";
import { DEPOIS_DO_CONSERTO, faltam } from "./textos.js";

const telaDoTecnico = ({ modelo }) => ({
  tipo: "lista",
  id: "guia/tecnico",
  titulo: "Quem é o técnico que está com você?",
  opcoes: [
    ...modelo.guia.tecnicos.map((t) => ({ valor: t.id, rotulo: t.nome, icone: "pessoa" })),
    { valor: null, rotulo: "NENHUM", icone: "x" },
  ],
  voltar: true,
});

function comoEsta(r, { itens }, ctx) {
  const n = faltamEm(r, itens, ctx).length;
  if (n) return { falta: faltam(n) };
  if (esperamEm(r, itens, ctx).length) return { falta: DEPOIS_DO_CONSERTO };
  return { detalhe: "PRONTO", feito: true };
}

/** O primeiro lugar em que falta alguma coisa é o que vem agora. */
function telaDosLugares(r, lista, ctx) {
  const agora = lista.find((l) => faltamEm(r, l.itens, ctx).length);
  return {
    tipo: "lista",
    id: "guia/lugares",
    titulo: "GUIA DO MÊS",
    opcoes: lista.map((l) => ({
      valor: l.chave,
      rotulo: l.nome,
      desenho: l.desenho,
      ...comoEsta(r, l, ctx),
      forte: l === agora,
    })),
    voltar: true,
  };
}

/** Só quando a ficha muda no meio e leva embora o que faltava: respondendo o último item, o guia vai sozinho. */
const ACABOU = {
  tipo: "resultado",
  id: "guia/fim",
  tom: "verde",
  icone: "certo",
  titulo: "ACABOU",
  linhas: [],
  botoes: [{ acao: { tipo: "acabar" }, rotulo: "TERMINAR", icone: "certo" }],
  voltar: true,
};

/** Só falta o que pede para mexer no munck, e ele está com defeito: o guia continua depois do conserto. */
const ESPERA = {
  tipo: "resultado",
  id: "guia/espera",
  tom: "amarelo",
  icone: "relogio",
  titulo: "O RESTO FICA PARA DEPOIS",
  linhas: ["O munck está com defeito.", "Consertou? Abra o guia de novo e termine."],
  botoes: [{ acao: { tipo: "voltar" }, rotulo: "PRONTO", icone: "certo" }],
};

const MARCADA = { conforme: "bom", nao_se_aplica: "nao_tem" };

export function telaDoGuia(r, ctx) {
  if (r.parou) return telaParou(r.parou, ctx);
  if (r.recado) return anotado(r.recado);
  const { lista, lugar, item } = guiaAgora(r, ctx);
  const progresso = lugar && { n: lugar.itens.indexOf(item) + 1, total: lugar.itens.length };
  if (r.defeito)
    return { ...telaDoDefeito(r.defeito, ctx, `guia/${r.defeito.guia_item}`), progresso };
  if (perguntaTecnico(r, ctx)) return telaDoTecnico(ctx);
  if (!lugar) {
    if (faltamNoGuia(r, ctx)) return telaDosLugares(r, lista, ctx);
    return esperamNoGuia(r, ctx) ? ESPERA : ACABOU;
  }
  return {
    tipo: "pergunta",
    id: `guia/${item.chave}`,
    desenho: item.desenho,
    titulo: item.nome,
    dica: item.dica,
    oficial: item.texto,
    botoes: [RUIM, BOM],
    nao_tem: Boolean(item.nao_tem),
    resposta: MARCADA[r.itens[item.chave]?.resposta] ?? null,
    voltar: true,
    progresso,
  };
}

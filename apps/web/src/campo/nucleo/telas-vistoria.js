// As telas da vistoria das ferramentas: a foto cadastrada, o nome e dois botões. Uma ferramenta por tela.
import { anotado, BOM, camera, RUIM, SEGUIR } from "./telas-base.js";
import { SEM_FOTO_DA_FERRAMENTA, SEM_FOTO_DA_RUIM } from "./textos.js";
import { etapaDaRuim, jaAvisada, pedeFoto, resumoDaVistoria, vistoriaAgora } from "./vistoria.js";

export const LADO = 1024; // são muitas fotos por dia, e cada uma é de uma coisa pequena, de perto
const QUADRADOS = 12;

export const O_QUE = [
  { valor: "falta", rotulo: "FALTA", desenho: "ferramenta:falta" },
  { valor: "quebrou", rotulo: "QUEBROU", desenho: "ferramenta:quebrou" },
  { valor: "venceu", rotulo: "VENCEU", desenho: "ferramenta:venceu" },
  { valor: "outra", rotulo: "OUTRA COISA", desenho: "ferramenta:outra" },
];

/** A observação da ferramenta ruim: falar ou escrever. */
export const observacao = (id, o_que) => ({
  tipo: "falar",
  id,
  titulo: o_que === "quebrou" ? "O que quebrou?" : "Fale o que tem",
  escrever: o_que === "quebrou" ? "Escreva o que quebrou" : "Escreva o que tem",
  so_foto: "MANDAR SÓ A FOTO",
  voltar: true,
});

/** De 1 até a quantidade, doze quadrados por tela: quando não cabe, o último é MAIS. */
function numeros(total, pagina) {
  const de = pagina * (QUADRADOS - 1);
  const cabe = total - de <= QUADRADOS;
  const quantos = cabe ? total - de : QUADRADOS - 1;
  return [
    ...Array.from({ length: quantos }, (_, i) => ({
      acao: { tipo: "escolher", valor: de + i + 1 },
      rotulo: String(de + i + 1),
    })),
    ...(cabe ? [] : [{ acao: { tipo: "mais" }, rotulo: "MAIS" }]),
  ];
}

function telaDaRuim(r, f) {
  const etapa = etapaDaRuim(r, f);
  const id = `${f.id}/${etapa}`;
  switch (etapa) {
    case "o_que":
      return {
        tipo: "escolha",
        id,
        titulo: "O que aconteceu?",
        dica: f.nome,
        opcoes: O_QUE,
        voltar: true,
      };
    case "quantas":
      return {
        tipo: "quantas",
        id: `${id}/${r.ruim.pagina}`,
        titulo: "Quantas faltam?",
        dica: `${f.nome}: são ${f.quantidade}`,
        opcoes: numeros(f.quantidade, r.ruim.pagina),
        voltar: true,
      };
    case "falar":
      return observacao(id, r.ruim.o_que);
    case "foto":
      return camera(id, "Tire foto, de perto", {
        referencia: f,
        semFoto: SEM_FOTO_DA_RUIM,
        lado: LADO,
      });
    default:
      return {
        tipo: "resultado",
        id,
        tom: "vermelho",
        icone: "pare",
        titulo: "NÃO USE",
        linhas: [f.nome, "Separe e entregue ao encarregado."],
        botoes: [SEGUIR],
        voltar: true,
      };
  }
}

const quantas = (f) => (f.faltam > 1 ? `${f.nome}: faltam ${f.faltam}` : `${f.nome}: falta`);

function telaDoFim(r, ctx) {
  const { total, faltando, quebradas } = resumoDaVistoria(r, ctx);
  const ruins = [...faltando.map(quantas), ...quebradas.map((f) => `${f.nome}: não use`)];
  const linhas = ruins.length > 5 ? [...ruins.slice(0, 4), `e mais ${ruins.length - 4}`] : ruins;
  return {
    tipo: "resultado",
    id: "vistoria/fim",
    tom: ruins.length ? "amarelo" : "verde",
    icone: "certo",
    titulo: ruins.length ? "ACABOU" : "TUDO CERTO",
    linhas: linhas.length ? linhas : [total > 1 ? `${total} ferramentas` : "1 ferramenta"],
    botoes: [{ acao: { tipo: "acabar" }, rotulo: "TERMINAR", icone: "certo" }],
    voltar: true,
  };
}

/** ctx: { ferramentas, caminhao, caminhoes, pessoa } */
export function telaDaVistoria(r, ctx) {
  if (r.recado) return anotado("falta");
  const { lista, indice, ferramenta: f } = vistoriaAgora(r, ctx);
  if (!f) return telaDoFim(r, ctx);
  const progresso = { n: indice + 1, total: lista.length };
  if (r.refazer)
    return camera(`refazer/${f.id}`, f.nome, {
      referencia: f,
      semFoto: SEM_FOTO_DA_FERRAMENTA,
      lado: LADO,
      progresso,
    });
  if (r.ruim) return { ...telaDaRuim(r, f), progresso };

  const avisada = jaAvisada(r, f.id, ctx);
  const foto = r.fotos[f.id];
  const pede = !foto && !r.sem_camera && pedeFoto(r, f, ctx, lista);
  const comum = {
    referencia: f,
    titulo: f.nome,
    dica: f.quantidade > 1 ? `São ${f.quantidade}` : null,
    faixa: avisada && `Já avisado: ${avisada.tipo === "falta" ? "falta" : "com defeito"}`,
    botoes: [RUIM, BOM],
    voltar: true,
    progresso,
  };
  if (pede)
    return { ...comum, tipo: "olhar", id: f.id, semFoto: SEM_FOTO_DA_FERRAMENTA, lado: LADO };
  const resposta = r.respostas[f.id]?.resposta;
  return {
    ...comum,
    tipo: "pergunta",
    id: foto ? `${f.id}/com_foto` : f.id,
    ...(foto?.sha256 ? { arquivo: foto } : {}),
    outra_foto: Boolean(foto || r.sem_camera),
    resposta: resposta ? (resposta === "boa" ? "bom" : "ruim") : null,
  };
}

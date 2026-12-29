// As telas da vistoria dos laudos: quantas tem, a foto de cada uma e a da etiqueta.
import { laudoAgora, resumoDosLaudos, TACOGRAFO } from "./laudos.js";
import { BOM, camera, pergunta, RUIM } from "./telas-base.js";
import { LADO, observacao, O_QUE } from "./telas-vistoria.js";
import { SEM_FOTO } from "./textos.js";

const POR_TELA = 8; // três linhas de quadrados, com o MAIS

const numeros = (pagina) => [
  ...Array.from({ length: POR_TELA }, (_, i) => {
    const valor = pagina * POR_TELA + i + 1;
    return { acao: { tipo: "escolher", valor }, rotulo: String(valor) };
  }),
  { acao: { tipo: "mais" }, rotulo: "MAIS" },
];

/** O que muda da ferramenta para o tacógrafo: o exemplo e onde está escrito o vencimento. */
const papelDe = (f) =>
  f.id === TACOGRAFO.id
    ? {
        exemplo: { desenho: "tacografo" },
        dica: "Marcando, com disco ou fita",
        titulo: "Agora o certificado do tacógrafo",
        desenho: "laudo:certificado",
        semFoto: "Não tem certificado",
      }
    : {
        exemplo: { referencia: f },
        titulo: "Agora a etiqueta do laudo",
        desenho: "laudo:etiqueta",
        semFoto: "Não tem etiqueta",
      };

const conta = (n, uma, varias) => (n ? [`${n} ${n > 1 ? varias : uma}`] : []);

function telaDoFim(r) {
  const { pecas, ruins, sem_etiqueta } = resumoDosLaudos(r);
  return {
    tipo: "resultado",
    id: "laudos/fim",
    tom: "verde",
    icone: "certo",
    titulo: "ACABOU",
    linhas: [
      pecas === 1 ? "1 conferida" : `${pecas} conferidas`,
      ...conta(ruins, "ruim", "ruins"),
      ...conta(sem_etiqueta, "sem etiqueta", "sem etiqueta"),
    ],
    botoes: [{ acao: { tipo: "acabar" }, rotulo: "TERMINAR", icone: "certo" }],
    voltar: true,
  };
}

function telaDaVez(r, { f, vez, unidade, etapa }) {
  const n = vez.unidades.length;
  const id = `${f.id}/${n}/${etapa}`;
  const papel = papelDe(f);
  const qual = vez.quantas > 1 ? `${n}ª de ${vez.quantas}` : papel.dica;
  switch (etapa) {
    case "de_novo":
      return pergunta(id, "Fazer de novo?", { ...papel.exemplo, destaque: f.nome });
    case "quantas":
      return {
        tipo: "quantas",
        id: `${id}/${vez.pagina}`,
        ...papel.exemplo,
        titulo: "Quantas tem aqui?",
        destaque: f.nome,
        opcoes: numeros(vez.pagina),
        nao_tem: !vez.pagina,
        voltar: true,
      };
    case "olhar":
      return {
        tipo: "olhar",
        id,
        ...papel.exemplo,
        titulo: f.nome,
        dica: qual,
        botoes: [RUIM, BOM],
        semFoto: [
          {
            valor: n > 1 ? "Não tem mais" : "Não tem",
            desenho: "nao_tem",
            acao: { tipo: "nao_tem" },
          },
          ...SEM_FOTO.slice(0, 2),
        ],
        lado: LADO,
        voltar: true,
      };
    case "responder":
      return pergunta(id, f.nome, { ...papel.exemplo, dica: qual, botoes: [RUIM, BOM] });
    case "o_que":
      return {
        tipo: "escolha",
        id,
        titulo: "O que aconteceu?",
        dica: f.nome,
        opcoes: O_QUE.filter((o) => o.valor !== "falta"),
        voltar: true,
      };
    case "falar":
      return observacao(id, unidade.o_que);
    case "etiqueta":
      return camera(id, papel.titulo, {
        desenho: papel.desenho,
        dica: "Chegue bem perto",
        semFoto: papel.semFoto,
        nitida: true,
      });
    default:
      return pergunta(id, "Dá para ler?", { arquivo: unidade.etiqueta, dica: "O número e a data" });
  }
}

/** ctx: { ferramentas, caminhao } */
export function telaDosLaudos(r, ctx) {
  const onde = laudoAgora(r, ctx);
  if (!onde.f) return telaDoFim(r);
  return { ...telaDaVez(r, onde), progresso: { n: onde.indice + 1, total: onde.lista.length } };
}

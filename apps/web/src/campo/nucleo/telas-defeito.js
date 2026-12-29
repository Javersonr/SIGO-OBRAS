// As telas do defeito: o que se pergunta depois de "RUIM" e o vermelho de quando ele impede o uso. Servem ao checklist,
// ao "Avisar defeito" e ao guia do mês.
import { etapaDoDefeito, fotosDoDefeito } from "./defeito.js";
import { itemDoGuia, itemDoModelo } from "./modelo.js";
import { camera, pergunta, SEGUIR } from "./telas-base.js";
import { diaCurto, quandoCurto } from "./tempo.js";
import { defeitoCurto, naoUse, primeiroNome } from "./textos.js";

const jaAvisado = (p, agora) =>
  p.situacao === "programada" && p.data_limite
    ? `Conserto marcado até ${diaCurto(p.data_limite)}`
    : `Avisado ${quandoCurto(p.visto_em, agora)}${p.visto_por ? ` por ${primeiroNome(p.visto_por)}` : ""}`;

const daParaUsar = (d) => {
  if (d.mesmo) return "Dá para usar até consertar?";
  return d.origem === "guia" ? "Dá para usar até o conserto?" : "Dá para rodar assim?";
};

/** No guia, o nome, o desenho e as opções são os do item dele; depois de "Qual pneu?", o desenho é o do pneu. */
export function telaDoDefeito(d, ctx, id) {
  const doGuia = itemDoGuia(ctx.modelo, d.guia_item);
  const item = doGuia ?? itemDoModelo(ctx.modelo, d.chave);
  const desenho = (doGuia && !d.qual ? doGuia.desenho : d.chave) ?? "outra_coisa";
  const etapa = etapaDoDefeito(d, ctx.modelo);
  const nome = d.qual ?? item?.nome ?? "Outra coisa";
  const base = `${id}/${etapa}`;
  switch (etapa) {
    case "qual":
      return {
        tipo: "escolha",
        id: base,
        titulo: item.qual.titulo,
        opcoes: item.qual.opcoes.map((o) => ({
          valor: o.rotulo,
          rotulo: o.rotulo,
          desenho: o.item,
        })),
        compacta: true,
        voltar: true,
      };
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
        escrever: "Escreva o que tem",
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
      return pergunta(base, daParaUsar(d), { desenho });
  }
}

const CONSERTOU = {
  acao: { tipo: "consertado" },
  rotulo: "JÁ CONSERTOU",
  icone: "certo",
  cor: "escuro",
};

/** O gestor liberou por telefone: o que ele disse deste. De laudo ou data, só uma resposta serve. */
export const telaLiberou = (p, nome) => ({
  id: `liberar/${p.id}`,
  titulo: `O que ${nome} disse?`,
  desenho: "ligou",
  destaque: defeitoCurto(p),
  voltar: true,
  botoes:
    p.origem === "documento"
      ? [{ ...CONSERTOU, rotulo: "JÁ ESTÁ EM DIA" }]
      : [
          {
            acao: { tipo: "nao_defeito" },
            rotulo: "NÃO É DEFEITO",
            icone: "polegar_cima",
            cor: "claro",
          },
          CONSERTOU,
        ],
});

/** O defeito que acabou de ser contado impede o uso. */
export function telaParou({ chave, problema_id }, ctx) {
  const p = ctx.caminhao.problemas.find((x) => x.id === problema_id);
  return {
    tipo: "resultado",
    id: `parou/${problema_id}`,
    tom: "vermelho",
    icone: "pare",
    titulo: naoUse(ctx.caminhao, itemDoModelo(ctx.modelo, chave)?.area ?? "caminhao"),
    linhas: p ? [defeitoCurto(p)] : [],
    ligar: true,
    problemas: [problema_id],
    botoes: [SEGUIR],
  };
}

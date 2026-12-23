// "Avisar defeito", a qualquer hora do dia: onde é, qual é, foto e o que tem. Não abre outro checklist.
import {
  agirNoDefeito,
  arquivo,
  etapaDoDefeito,
  fecharDefeito,
  largado,
  novoDefeito,
  semArquivo,
} from "./defeito.js";
import { agirNaLeitura, leituraPronta, novaLeitura } from "./leitura.js";
import { itemDoModelo, vale } from "./modelo.js";
import { conferirKm } from "./numeros.js";
import { problemasDoItem } from "./situacao.js";

export const novoAviso = ({ id, caminhao, pessoa, agora }) => ({
  tipo: "aviso",
  id,
  caminhao_id: caminhao.id,
  feito_por: pessoa,
  inicio: agora,
  passo: "onde",
  grupo: null,
  defeito: null,
  km: null,
  problema_id: null,
});

const ESCADA = "escada_caminhao";

/** Os lugares do caminhão que têm o que escolher: fora, cabine, munck, escada. "Outra coisa" fica por fora. */
export function lugares(ctx) {
  const lista = ["fora", "cabine", "munck"].filter((g) => itensDoLugar(g, ctx).length);
  return vale(ctx.caminhao, "escada") ? [...lista, "escada"] : lista;
}

export const itensDoLugar = (grupo, { modelo, caminhao }) =>
  modelo.itens.filter((i) => i.grupo === grupo && i.chave !== ESCADA && vale(caminhao, i.quando));

const abrir = (r, chave, ctx) => ({
  ...r,
  passo: "defeito",
  defeito: novoDefeito({
    origem: "avulso",
    chave,
    abertos: chave ? problemasDoItem(ctx.caminhao, chave) : [],
  }),
});

const terminar = (area, parou) => ({ area, parou });

/** { r, registros, sair, feito }: `feito` = { area, parou } quando acabou. */
export function agirNoAviso(r, acao, ctx) {
  const igual = { r, registros: [], sair: false, feito: null };

  if (r.defeito) {
    const d = agirNoDefeito(r.defeito, acao, ctx.modelo);
    if (!d) return { ...igual, r: { ...r, defeito: null, passo: r.grupo ? "qual" : "onde" } };
    if (etapaDoDefeito(d, ctx.modelo)) return { ...igual, r: { ...r, defeito: d } };
    const { registro, parou } = fecharDefeito(d, { ...ctx, feito_por: r.feito_por });
    const area = (d.chave && itemDoModelo(ctx.modelo, d.chave)?.area) || "caminhao";
    // caminhão parado na rua: a KM de agora evita dizer amanhã que ele rodou parado
    if (parou && area === "caminhao" && !d.mesmo?.parado) {
      const km = novaLeitura();
      const problema_id = d.mesmo?.id ?? registro.id;
      return {
        ...igual,
        r: { ...r, defeito: null, passo: "km", km, problema_id },
        registros: [registro],
      };
    }
    return { ...igual, registros: [registro], feito: terminar(area, parou) };
  }

  if (r.passo === "km") return agirNaKmDoAviso(r, acao, ctx);

  if (r.passo === "onde") {
    if (acao.tipo === "voltar") return { ...igual, sair: true };
    if (acao.tipo === "outra_coisa")
      return { ...igual, r: abrir({ ...r, grupo: null }, null, ctx) };
    if (acao.tipo !== "escolher") return igual;
    if (acao.valor === "escada") return { ...igual, r: abrir({ ...r, grupo: null }, ESCADA, ctx) };
    return { ...igual, r: { ...r, grupo: acao.valor, passo: "qual" } };
  }
  if (acao.tipo === "voltar") return { ...igual, r: { ...r, passo: "onde", grupo: null } };
  return acao.tipo === "escolher" ? { ...igual, r: abrir(r, acao.valor, ctx) } : igual;
}

function agirNaKmDoAviso(r, acao, ctx) {
  const estranha = (n) => conferirKm(n, ctx.caminhao.km_atual) !== "ok";
  const km = agirNaLeitura(r.km, acao, estranha, ctx) ?? r.km; // o defeito já foi: da foto do painel não se volta
  const igual = { r: { ...r, km }, registros: [], sair: false, feito: null };
  if (!leituraPronta(km)) return igual;
  const feito = terminar("caminhao", true);
  if (km.valor === null && !km.foto) return { ...igual, feito };
  const registro = {
    id: ctx.novoId(),
    tipo: "registro",
    dados: {
      caminhao_id: r.caminhao_id,
      problema_id: r.problema_id,
      tipo: "km",
      ...(km.valor !== null ? { km: km.valor } : {}),
      feito_em: ctx.agora,
      feito_por: r.feito_por,
      arquivos: [
        km.foto ? arquivo(km.foto, "km", 1) : semArquivo(ctx.novoId, "km", 1, km.sem_foto),
      ],
    },
  };
  return { ...igual, registros: [registro], feito };
}

/** Escolheu onde é o defeito e largou no meio: o gestor fica sabendo do que ela já disse. */
export const avisoPelaMetade = (r, ctx) =>
  r.defeito ? [fecharDefeito(largado(r.defeito), { ...ctx, feito_por: r.feito_por }).registro] : [];

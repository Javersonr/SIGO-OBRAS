// Depois de "RUIM": uma pergunta por vez, até virar registro. Serve ao checklist, ao "Avisar defeito" e ao guia do mês.
import { impede, itemDoGuia, itemDoModelo } from "./modelo.js";

const copia = ({
  id,
  item,
  titulo,
  texto,
  situacao,
  parado,
  visto_por,
  visto_em,
  data_limite,
}) => ({
  id,
  item,
  titulo,
  texto,
  situacao,
  parado,
  visto_por,
  visto_em,
  data_limite,
});

/**
 * `abertos`: os defeitos já avisados neste item, para perguntar "é este mesmo?" antes de abrir outro.
 * `foto`: a do toque em RUIM, { id, sha256, tirada_em } ou { motivo }. Num defeito novo ela já é a dele: não se pede outra.
 * `guia_item`: o item do guia do mês. Se ele serve a mais de uma coisa ("Qual pneu?"), a `chave` só vem com a escolha.
 */
export function novoDefeito({ origem, chave = null, guia_item = null, abertos = [], foto = null }) {
  return {
    origem,
    chave,
    guia_item,
    qual: null, // o que ela escolheu: "Estepe"
    abertos: abertos.map(copia),
    mesmo: null,
    toque: foto,
    fotos: [],
    sem_foto: null,
    mais_foto: false,
    texto: null,
    audio: null,
    falando: false,
    consertou: null,
    noite: null,
    da: null,
    piorou: null,
    anteriores: [],
  };
}

/** A do toque e as de perto. Do defeito que já estava avisado, a do toque continua sendo só a do item. */
export const fotosDoDefeito = (d) => [
  ...(!d.mesmo && d.toque?.sha256 ? [d.toque] : []),
  ...d.fotos,
];

const semFotoPor = (d) => d.sem_foto ?? (d.mesmo ? null : (d.toque?.motivo ?? null));

const temFoto = (d) => (fotosDoDefeito(d).length > 0 || semFotoPor(d) !== null) && !d.mais_foto;

const opcoesDoGuia = (d, modelo) => itemDoGuia(modelo, d.guia_item)?.qual?.opcoes;

/** A pergunta de agora; null quando já dá para gravar. */
export function etapaDoDefeito(d, modelo) {
  const item = d.chave ? itemDoModelo(modelo, d.chave) : null;
  const dependeDoTempo = item?.pergunta === "noite_ou_chuva";
  if (!d.chave && opcoesDoGuia(d, modelo)) return "qual";
  if (!d.mesmo && d.abertos.length) return "mesmo";
  if (d.mesmo) {
    if (d.mesmo.parado) return null;
    if (dependeDoTempo) return d.noite === null ? "noite" : null;
    if (d.mesmo.situacao !== "programada") return null;
    if (d.piorou === null) return "piorou";
    if (!d.piorou) return null;
    if (!temFoto(d)) return "foto";
    return d.da === null ? "da_para_usar" : null;
  }
  if (!temFoto(d)) return "foto";
  if (d.falando) return "falar";
  if (d.texto === null && !d.audio) return "o_que_tem";
  if (d.origem === "checklist" && d.consertou === null) return "consertou";
  if (d.consertou) return null;
  if (dependeDoTempo) return d.noite === null ? "noite" : null;
  const naoPara = !d.chave || (d.origem === "guia" && !item?.para);
  return naoPara && d.da === null ? "da_para_usar" : null;
}

const RESPOSTAS = {
  mesmo: (d, sim) => (sim ? { mesmo: d.abertos[0], abertos: [] } : { abertos: d.abertos.slice(1) }),
  consertou: (_, sim) => ({ consertou: sim }),
  noite: (_, sim) => ({ noite: sim }),
  piorou: (_, sim) => ({ piorou: sim }),
  da_para_usar: (_, sim) => ({ da: sim }),
};

/** "Qual pneu?": a escolha diz a chave do defeito, e só o que está aberto nela interessa. */
function escolherQual(d, rotulo, modelo) {
  const opcao = opcoesDoGuia(d, modelo).find((o) => o.rotulo === rotulo);
  return (
    opcao && {
      qual: rotulo,
      chave: opcao.item,
      abertos: d.abertos.filter((p) => p.item === opcao.item),
    }
  );
}

/** Devolve o defeito depois do toque; null quando "voltar" sai da primeira pergunta. */
export function agirNoDefeito(d, acao, modelo) {
  const { anteriores, ...antes } = d;
  if (acao.tipo === "voltar") {
    if (!anteriores.length) return null;
    return { ...anteriores.at(-1), anteriores: anteriores.slice(0, -1) };
  }
  const etapa = etapaDoDefeito(d, modelo);
  let novo = null;
  if (acao.tipo === "sim" || acao.tipo === "nao") novo = RESPOSTAS[etapa]?.(d, acao.tipo === "sim");
  else if (acao.tipo === "foto" && etapa === "foto")
    novo = { fotos: [...d.fotos, acao.arquivo], sem_foto: null, mais_foto: false };
  else if (acao.tipo === "sem_foto" && etapa === "foto")
    novo = { sem_foto: fotosDoDefeito(d).length ? null : acao.motivo, mais_foto: false };
  else if (acao.tipo === "mais_foto" && fotosDoDefeito(d).length < 3) novo = { mais_foto: true };
  else if (acao.tipo === "escolher" && etapa === "qual") novo = escolherQual(d, acao.valor, modelo);
  else if (acao.tipo === "escolher" && etapa === "o_que_tem") novo = { texto: acao.valor };
  else if (acao.tipo === "outra_coisa" && etapa === "o_que_tem") novo = { falando: true };
  else if (acao.tipo === "audio" && etapa === "falar")
    novo = { audio: acao.arquivo, falando: false };
  else if (acao.tipo === "escrever" && etapa === "falar")
    novo = {
      texto: acao.texto.trim() || (fotosDoDefeito(d).length ? "Veja a foto" : "Não disse o que é"),
      falando: false,
    };
  return novo ? { ...d, ...novo, anteriores: [...anteriores, antes] } : d;
}

export const arquivo = ({ id, sha256, tirada_em }, ponto, n) => ({
  id,
  ponto,
  n,
  sha256,
  tirada_em,
});

export const semArquivo = (novoId, ponto, n, motivo) => ({ id: novoId(), ponto, n, motivo });

function arquivosDoDefeito(d, ponto, novoId) {
  const fotos = fotosDoDefeito(d).map((f, i) => arquivo(f, ponto, i + 1));
  if (!fotos.length && semFotoPor(d)) fotos.push(semArquivo(novoId, ponto, 1, semFotoPor(d)));
  return d.audio ? [...fotos, arquivo(d.audio, "audio", 1)] : fotos;
}

/**
 * Tocou em RUIM e largou no meio: vai o que já contou, porque calar seria pior. Sem responder "é este mesmo?", vale o que
 * já estava avisado; sem responder "Qual pneu?", não, porque os avisados são os de todos os pneus.
 */
export const largado = (d) => ({
  ...d,
  mesmo: d.mesmo ?? (d.guia_item && !d.chave ? null : d.abertos[0]) ?? null,
  abertos: [],
  texto: d.texto ?? (d.audio ? null : NAO_DISSE),
});
export const NAO_DISSE = "Avisou e não disse o que é";

/** No guia, vários itens têm a mesma chave do dia: a frase diz de qual se trata. Em "guia:10.05" o título já diz. */
function textoDoDefeito(d, modelo) {
  if (d.origem !== "guia" || d.chave?.startsWith("guia:")) return d.texto;
  const nome = d.qual ?? itemDoGuia(modelo, d.guia_item)?.nome ?? "Guia do mês";
  return `${nome}: ${d.texto ?? "Falou no áudio"}`;
}

/**
 * O defeito respondido vira: a resposta do item no checklist e, se for o caso, um registro que vai na hora.
 * { item, registro, parou, foto_foi }: `parou` = isto impede o uso; `foto_foi` = a foto do toque viaja no registro.
 */
export function fecharDefeito(
  d,
  { modelo, caminhao, agora, novoId, feito_por, checklist_id = null }
) {
  const item = d.chave ? itemDoModelo(modelo, d.chave) : null;

  if (d.consertou) {
    return {
      item: {
        resposta: "ok",
        trocou: true,
        texto: d.texto ?? "Falou no áudio",
        arquivos: arquivosDoDefeito({ ...d, toque: null }, `item:${d.chave}`, novoId), // a do toque fica com o item
      },
      registro: null,
      parou: false,
      foto_foi: false,
    };
  }

  if (d.mesmo) {
    const piorou = d.piorou === true || d.noite === true;
    const da = d.noite === true ? false : d.da;
    const tipo = piorou ? "piorou" : d.mesmo.situacao === "programada" ? "igual" : "de_novo";
    return {
      item: { resposta: "problema", problema_id: d.mesmo.id, texto: d.mesmo.texto },
      registro: {
        id: novoId(),
        tipo: "registro",
        dados: {
          caminhao_id: caminhao.id,
          problema_id: d.mesmo.id,
          tipo,
          ...(d.noite ? { texto: "Vai rodar de noite ou na chuva" } : {}),
          ...(piorou ? { da_para_usar: da } : {}),
          ...(checklist_id ? { checklist_id } : {}),
          feito_em: agora,
          feito_por,
          arquivos: arquivosDoDefeito(d, "dano", novoId),
        },
      },
      parou: Boolean(d.mesmo.parado) || (piorou && da === false),
      foto_foi: false,
    };
  }

  const respostas = {
    ...(d.da !== null ? { da_para_usar: d.da } : {}),
    ...(d.noite !== null ? { noite_ou_chuva: d.noite } : {}),
  };
  const texto = textoDoDefeito(d, modelo);
  const comum = {
    texto,
    ...respostas,
    modelo_versao: modelo.versao,
    feito_em: agora,
    feito_por,
    arquivos: arquivosDoDefeito(d, "dano", novoId),
  };
  const id = novoId();
  return {
    item: { resposta: "problema", problema_id: id, texto, ...respostas },
    registro: {
      id,
      tipo: "problema",
      dados: {
        caminhao_id: caminhao.id,
        origem: d.origem,
        ...(d.guia_item ? { guia_item: d.guia_item } : {}),
        item: d.chave,
        ...comum,
      },
    },
    parou: impede(item, respostas),
    foto_foi: Boolean(d.toque),
  };
}

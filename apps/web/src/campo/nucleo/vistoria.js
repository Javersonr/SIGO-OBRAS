// A vistoria das ferramentas, uma por vez: as do caminhão ou as da própria pessoa. BOM tira a foto e segue; RUIM pergunta
// o que aconteceu. No fim vai um registro só, com tudo.
import { arquivo, NAO_DISSE, semArquivo } from "./defeito.js";
import { CAMERA_NAO_ABRE, ESCURO } from "./textos.js";

export const novaVistoria = ({ id, de, caminhao, pessoa, agora }) => ({
  tipo: "vistoria",
  id,
  de, // caminhao: as que ficam nele; eletricista: as da própria pessoa
  caminhao_id: caminhao.id,
  feito_por: pessoa,
  inicio: agora,
  ultima: agora, // a hora da última resposta: é o fim de uma vistoria que ficou sem o TERMINAR
  respostas: {}, // de cada ferramenta: { resposta, faltam?, texto?, audio? }
  fotos: {}, // de cada ferramenta: { id, sha256, tirada_em } ou { motivo }
  passo: null, // a ferramenta para onde a pessoa voltou
  ruim: null, // o que ela está contando da ferramenta ruim
  refazer: false,
  sem_camera: null, // está escuro duas vezes seguidas, ou a câmera não abre: para de pedir
  recado: false,
});

/** As ferramentas desta lista, com quantas têm de estar lá: [{ id, nome, foto, quantidade }]. `foto`: a cadastrada. */
export function ferramentasDa(de, { ferramentas, caminhao }) {
  return (ferramentas?.itens ?? []).flatMap((f) => {
    if (!f[de]) return [];
    const quantidade =
      de === "caminhao"
        ? (caminhao.ferramentas_dif?.[f.id] ?? f.quantidade)
        : f.quantidade_eletricista;
    return quantidade > 0 ? { id: f.id, nome: f.nome, foto: f.foto, quantidade } : [];
  });
}

/** Número qualquer, mas sempre o mesmo para o mesmo texto: sorteia as fotos do dia sem precisar guardar o sorteio. */
function sorte(texto) {
  let n = 2166136261;
  for (let i = 0; i < texto.length; i += 1) n = Math.imul(n ^ texto.charCodeAt(i), 16777619);
  return n >>> 0;
}

/** De quais ferramentas a foto é pedida. A regra é do gestor: todas, dez por vez, ou só das ruins. */
function pedemFoto(r, lista, regra) {
  if (regra === "ruins") return new Set();
  const ids = lista.map((f) => f.id);
  if (regra === "dez") ids.sort((a, b) => sorte(r.id + a) - sorte(r.id + b)).splice(10);
  return new Set(ids);
}

/** A ferramenta da tela: a que a pessoa escolheu (voltou para ela) ou a primeira sem resposta. null: acabou. */
export function vistoriaAgora(r, ctx) {
  const lista = ferramentasDa(r.de, ctx);
  const escolhida = lista.findIndex((f) => f.id === r.passo);
  const indice = escolhida >= 0 ? escolhida : lista.findIndex((f) => !r.respostas[f.id]);
  return { lista, indice, ferramenta: lista[indice] ?? null };
}

/** Já está na lista do gestor? A do eletricista vale em qualquer caminhão em que ele trabalhe. */
export const jaAvisada = (r, ferramentaId, { caminhao, caminhoes, pessoa }) =>
  (r.de === "caminhao" ? [caminhao] : caminhoes)
    .flatMap((c) => c.pendencias ?? [])
    .find(
      (p) =>
        p.de === r.de &&
        p.ferramenta_id === ferramentaId &&
        (r.de === "caminhao" || p.funcionario_id === pessoa.id)
    ) ?? null;

/** A foto é pedida nesta ferramenta? Quem não consegue tirar foto não fica ouvindo o pedido em cada uma. */
export const pedeFoto = (r, f, { ferramentas }, lista) =>
  pedemFoto(r, lista, ferramentas.foto).has(f.id);

const novaRuim = {
  o_que: null, // falta, quebrou, venceu, outra
  faltam: null,
  pagina: 0,
  contou: false, // já falou ou escreveu o que houve
  texto: null,
  audio: null,
  foto: null,
  separou: false,
  anteriores: [],
};

export const TEXTO = { quebrou: "Quebrou", venceu: "Venceu" };

/** QUEBROU e OUTRA COISA abrem a observação: a pessoa fala ou escreve o que houve. */
export const pedeParaContar = (o_que) => ["quebrou", "outra"].includes(o_que);

/** O que ela escreveu, com "Quebrou" na frente quando foi isso. Sem escrever nada, vai só a foto. */
export function contado(o_que, escrito) {
  const texto = escrito.trim();
  if (o_que === "quebrou") return texto ? `Quebrou: ${texto}` : TEXTO.quebrou;
  return texto || "Não disse o que é";
}

/** A pergunta de agora sobre a ferramenta ruim; null quando já dá para seguir. */
export function etapaDaRuim(r, f) {
  const x = r.ruim;
  if (!x.o_que) return "o_que";
  if (x.o_que === "falta") return f.quantidade > 1 && !x.faltam ? "quantas" : null;
  // Rascunho começado na página de antes não tem a marca: em OUTRA COISA, quem já falou ou escreveu já contou.
  const contou = x.contou ?? Boolean(x.audio || (x.o_que === "outra" && x.texto));
  if (pedeParaContar(x.o_que) && !contou) return "falar";
  if (!x.foto && !r.fotos[f.id] && !r.sem_camera) return "foto";
  return x.separou ? null : "separe";
}

function responderRuim(r, acao, f) {
  const { anteriores, ...antes } = r.ruim;
  if (acao.tipo === "voltar") {
    const anterior = anteriores.at(-1);
    return { ...r, ruim: anterior ? { ...anterior, anteriores: anteriores.slice(0, -1) } : null };
  }
  const mudanca = {
    "o_que/escolher": () => ({ o_que: acao.valor, texto: TEXTO[acao.valor] ?? null }),
    "quantas/escolher": () => ({ faltam: acao.valor }),
    "quantas/mais": () => ({ pagina: r.ruim.pagina + 1 }),
    "falar/audio": () => ({ audio: acao.arquivo, contou: true }),
    "falar/escrever": () => ({ texto: contado(r.ruim.o_que, acao.texto), contou: true }),
    "foto/foto": () => ({ foto: acao.arquivo }),
    "foto/sem_foto": () => ({ foto: { motivo: acao.motivo } }),
    "separe/continuar": () => ({ separou: true }),
  }[`${etapaDaRuim(r, f)}/${acao.tipo}`]?.();
  return mudanca
    ? { ...r, ruim: { ...r.ruim, ...mudanca, anteriores: [...anteriores, antes] } }
    : r;
}

const guardar = (r, f, resposta, agora) => ({
  ...r,
  respostas: { ...r.respostas, [f.id]: resposta },
  ultima: agora,
  passo: null,
});

const comFoto = (r, f, foto) => ({ ...r, fotos: { ...r.fotos, [f.id]: foto } });

/** O que a pessoa contou da ferramenta ruim vira a resposta dela. */
function fecharRuim(r, f, agora) {
  const { o_que, faltam, texto, audio, foto } = r.ruim;
  const falta = o_que === "falta";
  const resposta = falta
    ? { resposta: "falta", faltam: faltam ?? 1 }
    : { resposta: "quebrada", ...(texto ? { texto } : {}), ...(audio ? { audio } : {}) };
  const novo = guardar({ ...r, ruim: null, recado: falta }, f, resposta, agora);
  return foto ? comFoto(novo, f, foto) : novo;
}

function refazerFoto(r, acao, f) {
  const novo = { ...r, refazer: false };
  if (acao.tipo === "voltar") return novo;
  if (acao.tipo === "foto") return { ...comFoto(novo, f, acao.arquivo), sem_camera: null };
  if (acao.tipo !== "sem_foto") return r;
  return r.fotos[f.id]?.sha256 ? novo : comFoto(novo, f, { motivo: acao.motivo }); // não deu: vale a que já tinha
}

/** { r, registros, sair, feito }. ctx: { ferramentas, caminhao, caminhoes, pessoa, agora, novoId, online } */
export function agirNaVistoria(r, acao, ctx) {
  const igual = { r, registros: [], sair: false, feito: null };
  const com = (novo) => ({ ...igual, r: novo });
  if (r.recado) return acao.tipo === "visto" ? com({ ...r, recado: false }) : igual;

  const { lista, indice, ferramenta: f } = vistoriaAgora(r, ctx);
  if (!f) {
    if (acao.tipo === "voltar") return com({ ...r, passo: lista.at(-1).id });
    return acao.tipo === "acabar"
      ? { ...igual, registros: [registroDaVistoria({ ...r, ultima: ctx.agora }, ctx)], feito: {} }
      : igual;
  }
  if (acao.tipo === "nao_esta") {
    const novo = { ...r, refazer: false, passo: f.id, ruim: { ...novaRuim, o_que: "falta" } };
    return com(etapaDaRuim(novo, f) ? novo : fecharRuim(novo, f, ctx.agora));
  }
  if (r.refazer) return com(refazerFoto(r, acao, f));
  if (r.ruim) {
    const novo = responderRuim(r, acao, f);
    return com(novo.ruim && !etapaDaRuim(novo, f) ? fecharRuim(novo, f, ctx.agora) : novo);
  }

  const semCamera = r.sem_camera && !r.fotos[f.id] && pedeFoto(r, f, ctx, lista);
  const foto = acao.foto ?? (semCamera ? { motivo: r.sem_camera } : null);
  const visto = foto ? comFoto(r, f, foto) : r;
  switch (acao.tipo) {
    case "bom":
      return com(guardar(visto, f, { resposta: "boa" }, ctx.agora));
    case "ruim":
      return com({ ...visto, passo: f.id, ruim: novaRuim });
    case "sem_foto": {
      const { motivo } = acao;
      const deNovo = motivo === ESCURO && r.fotos[lista[indice - 1]?.id]?.motivo === ESCURO;
      const para = deNovo || motivo === CAMERA_NAO_ABRE;
      return com({ ...comFoto(r, f, { motivo }), sem_camera: para ? motivo : null });
    }
    case "outra_foto":
      return com({ ...r, passo: f.id, refazer: true });
    case "voltar":
      return indice ? com({ ...r, passo: lista[indice - 1].id }) : { ...igual, sair: true };
    default:
      return igual;
  }
}

/** { total, faltando: [...], quebradas: [...] }: a ferramenta com a resposta dela. */
export function resumoDaVistoria(r, ctx) {
  const lista = ferramentasDa(r.de, ctx).map((f) => ({ ...f, ...r.respostas[f.id] }));
  return {
    total: lista.length,
    faltando: lista.filter((f) => f.resposta === "falta"),
    quebradas: lista.filter((f) => f.resposta === "quebrada"),
  };
}

/** Ficou pela metade: a ferramenta em que a pessoa tocou em RUIM e largou vai como ruim, com o que ela já contou. */
export function vistoriaPelaMetade(r, ctx) {
  const { ferramenta: f } = vistoriaAgora(r, ctx);
  const contou = r.ruim?.o_que === "falta" || r.ruim?.texto || r.ruim?.audio;
  const ruim = contou ? r.ruim : { ...r.ruim, texto: NAO_DISSE };
  const fim = r.ruim && f ? fecharRuim({ ...r, ruim }, f, r.ultima) : r;
  return Object.keys(fim.respostas).length ? [registroDaVistoria(fim, ctx)] : [];
}

/** O registro que vai para o servidor. Sem resposta em alguma, vai como "não terminado". */
export function registroDaVistoria(r, ctx) {
  const lista = ferramentasDa(r.de, ctx);
  const arquivos = [];
  const itens = lista.map((f) => {
    const { audio, ...dado } = r.respostas[f.id] ?? { resposta: "sem_resposta" };
    const foto = r.fotos[f.id];
    if (foto?.sha256) arquivos.push(arquivo(foto, f.id, 1));
    else if (foto) arquivos.push(semArquivo(ctx.novoId, f.id, 1, foto.motivo));
    if (audio) arquivos.push(arquivo(audio, `audio:${f.id}`, 1));
    return { ferramenta_id: f.id, nome: f.nome, quantidade: f.quantidade, ...dado };
  });
  return {
    id: r.id,
    tipo: "vistoria",
    dados: {
      caminhao_id: r.caminhao_id,
      de: r.de,
      inicio: r.inicio,
      fim: r.ultima,
      terminado: lista.every((f) => r.respostas[f.id]),
      sem_internet: !ctx.online,
      feito_por: r.feito_por,
      itens,
      arquivos,
    },
  };
}

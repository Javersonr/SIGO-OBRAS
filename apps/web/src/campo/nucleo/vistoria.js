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
  voltaram: [], // as que estavam na manutenção, e a pessoa disse que voltaram
  outras: [], // uma igual não voltou da manutenção, e a pessoa foi olhar as outras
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

/** São mais de uma, e uma não voltou da manutenção: o BOM e o RUIM são das outras. */
export const olhaAsOutras = (r, f) => Boolean(r.outras?.includes(f.id));

/** Quantas sobraram aqui, quando o escritório diz quantas estão fora. null: ninguém disse quantas foram. */
export function quantasSobraram(r, f, ctx) {
  const fora = jaAvisada(r, f.id, ctx)?.fora;
  return fora ? Math.max(f.quantidade - fora, 0) : null;
}

/** A ferramenta só com as que sobraram: as que estão fora não entram em "Quantas faltam?". */
export const soAsDaqui = (r, f, ctx) =>
  olhaAsOutras(r, f) ? { ...f, quantidade: quantasSobraram(r, f, ctx) || f.quantidade } : f;

/** Está na manutenção: antes da foto, a pessoa diz se ela já voltou. */
export const naManutencao = (r, f, ctx) =>
  !r.voltaram?.includes(f.id) &&
  !olhaAsOutras(r, f) &&
  jaAvisada(r, f.id, ctx)?.tipo === "manutencao";

/** A foto é pedida nesta ferramenta? Quem não consegue tirar foto não fica ouvindo o pedido em cada uma. */
export const pedeFoto = (r, f, { ferramentas }, lista) =>
  pedemFoto(r, lista, ferramentas.foto).has(f.id);

const novaRuim = {
  o_que: null, // falta, quebrou, venceu, outra, manutencao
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

/** QUEBROU, OUTRA COISA e PRECISA DE MANUTENÇÃO abrem a observação: a pessoa fala ou escreve o que houve. */
export const pedeParaContar = (o_que) => ["quebrou", "outra", "manutencao"].includes(o_que);

/** O que ela escreveu, com "Quebrou" na frente quando foi isso. Sem escrever nada, vai só a foto. */
export function contado(o_que, escrito) {
  const texto = escrito.trim();
  if (o_que === "quebrou") return texto ? `Quebrou: ${texto}` : TEXTO.quebrou;
  return texto || (o_que === "manutencao" ? "Não disse o que precisa" : "Não disse o que é");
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

/**
 * Disse se ela voltou, e agora olha. A resposta de antes sai: quem disse SIM e BOM, mudou para NÃO e largou aqui não
 * pode tirar a ferramenta da lista do gestor.
 */
function olhar(r, f, quais) {
  const { [f.id]: _antes, ...respostas } = r.respostas;
  return { ...r, respostas, passo: f.id, [quais]: [...(r[quais] ?? []), f.id] };
}

/** O que a pessoa contou da ferramenta ruim vira a resposta dela. */
function fecharRuim(r, f, agora) {
  const { o_que, faltam, texto, audio, foto } = r.ruim;
  const falta = o_que === "falta";
  const resposta = falta
    ? { resposta: "falta", faltam: faltam ?? 1 }
    : {
        resposta: o_que === "manutencao" ? "manutencao" : "quebrada",
        ...(texto ? { texto } : {}),
        ...(audio ? { audio } : {}),
      };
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
  const aqui = soAsDaqui(r, f, ctx);
  if (acao.tipo === "nao_esta") {
    const novo = { ...r, refazer: false, passo: f.id, ruim: { ...novaRuim, o_que: "falta" } };
    return com(etapaDaRuim(novo, aqui) ? novo : fecharRuim(novo, f, ctx.agora));
  }
  if (r.refazer) return com(refazerFoto(r, acao, f));
  if (r.ruim) {
    const novo = responderRuim(r, acao, aqui);
    return com(novo.ruim && !etapaDaRuim(novo, aqui) ? fecharRuim(novo, f, ctx.agora) : novo);
  }

  if (naManutencao(r, f, ctx) && acao.tipo !== "voltar") {
    if (acao.tipo === "sim") return com(olhar(r, f, "voltaram"));
    if (acao.tipo !== "nao") return igual;
    const sobraram = quantasSobraram(r, f, ctx) ?? f.quantidade - 1; // ninguém disse: conta uma fora
    return com(
      sobraram ? olhar(r, f, "outras") : guardar(r, f, { resposta: "na_manutencao" }, ctx.agora)
    );
  }

  const semCamera = r.sem_camera && !r.fotos[f.id] && pedeFoto(r, f, ctx, lista);
  const foto = acao.foto ?? (semCamera ? { motivo: r.sem_camera } : null);
  const visto = foto ? comFoto(r, f, foto) : r;
  switch (acao.tipo) {
    case "bom": {
      const resposta = olhaAsOutras(r, f) ? "na_manutencao" : "boa"; // uma ainda não voltou
      return com(guardar(visto, f, { resposta }, ctx.agora));
    }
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
    case "voltar": {
      const quais = ["voltaram", "outras"].find((x) => r[x]?.includes(f.id));
      if (quais) return com({ ...r, passo: f.id, [quais]: r[quais].filter((id) => id !== f.id) });
      return indice ? com({ ...r, passo: lista[indice - 1].id }) : { ...igual, sair: true };
    }
    default:
      return igual;
  }
}

/** { total, faltando: [...], quebradas: [...], manutencao: [...] }: a ferramenta com a resposta dela. */
export function resumoDaVistoria(r, ctx) {
  const lista = ferramentasDa(r.de, ctx).map((f) => ({ ...f, ...r.respostas[f.id] }));
  return {
    total: lista.length,
    faltando: lista.filter((f) => f.resposta === "falta"),
    quebradas: lista.filter((f) => f.resposta === "quebrada"),
    manutencao: lista.filter((f) => ["manutencao", "na_manutencao"].includes(f.resposta)),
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

// As ferramentas que a turma e os eletricistas conferem todo dia: trazer das listas que o SIGO já tem, com nome curto e
// marcadas de quem são, e a lista do Cadastro.
import { matchBusca } from "@/lib/busca";
import { FORA, NOMES } from "./ferramentas-nomes";

/** As duas marcas do cadastro, de quem é a ferramenta. `campo`: a quantidade de cada uma, com até `digitos`. */
export const MARCAS = {
  caminhao: { nome: "Do caminhão", campo: "quantidade", cada: "por caminhão", digitos: 3 },
  eletricista: {
    nome: "Do eletricista",
    campo: "quantidade_eletricista",
    cada: "por pessoa",
    digitos: 2,
  },
};

export const semAcento = (texto) =>
  String(texto ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

/** O nome da lista sem o que só interessa à norma: observação entre parênteses, "OPCIONAL", asteriscos. */
function limpo(nome) {
  const texto = String(nome ?? "")
    .replace(/\((com corda|opcional|\*)[^)]*\)?/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  const curto = texto.length > 60 ? `${texto.slice(0, 57).trimEnd()}...` : texto;
  return curto.charAt(0).toUpperCase() + curto.slice(1);
}

/** { nome, n } com o nome curto; null = não é ferramenta de conferir todo dia. */
export function nomeCurto(nome) {
  const busca = semAcento(nome);
  if (!busca || FORA.some((x) => busca.startsWith(x))) return null;
  const achado = NOMES.find(([chave]) => busca.startsWith(chave));
  return achado ? { nome: achado[1], n: achado[2]?.n ?? null } : { nome: limpo(nome), n: null };
}

/**
 * `dados`: o que cam_ferramentas_do_sigo devolve ({ caminhoes, kits }). `atuais`: as que já estão no cadastro. Devolve
 * só as novas, prontas para gravar, na ordem do nome. A mesma coisa escrita de dois jeitos vira uma só, com a maior
 * quantidade; a que está nas duas listas sai marcada nas duas.
 */
export function trazerDoSigo({ caminhoes = [], kits = [] }, atuais = []) {
  const jaTem = new Set(atuais.map((f) => semAcento(f.nome)));
  const novas = new Map();
  const juntar = (linha, marca) => {
    const curto = nomeCurto(linha.nome);
    const chave = semAcento(curto?.nome);
    if (!curto || jaTem.has(chave)) return;
    const f = novas.get(chave) ?? {
      nome: curto.nome,
      nome_lista: linha.nome,
      caminhao: false,
      eletricista: false,
      quantidade: 1,
      quantidade_eletricista: 1,
    };
    const { campo, digitos } = MARCAS[marca];
    const n = curto.n ?? Math.max(1, Math.round(Number(linha.quantidade) || 1));
    // acima do limite o banco recusaria a lista inteira
    novas.set(chave, {
      ...f,
      [marca]: true,
      [campo]: Math.min(10 ** digitos - 1, Math.max(f[campo], n)),
    });
  };
  for (const linha of caminhoes) juntar(linha, "caminhao");
  for (const linha of kits) juntar(linha, "eletricista");
  return [...novas.values()].sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
}

/** "Do caminhão: 2 por caminhão. Do eletricista: 1 por pessoa. Tem laudo." */
export const deQuem = (f) =>
  Object.keys(MARCAS)
    .filter((marca) => f[marca])
    .map((marca) => `${MARCAS[marca].nome}: ${f[MARCAS[marca].campo]} ${MARCAS[marca].cada}.`)
    .concat(f.laudo ? "Tem laudo." : [])
    .join(" ") || "Sem dono.";

/** "2 por caminhão e 1 por pessoa" */
export const quantasDeCada = (f) =>
  Object.keys(MARCAS)
    .filter((marca) => f[marca])
    .map((marca) => `${f[MARCAS[marca].campo]} ${MARCAS[marca].cada}`)
    .join(" e ");

/** Quantas este caminhão tem de ter: a quantidade dele, ou a mesma dos outros. */
export const quantasNo = (f, caminhaoId) => f.por_caminhao[caminhaoId] ?? f.quantidade;

/** "Caminhão 2: não tem. Caminhão 3: 1." Só o que é diferente dos outros. */
export const excecoes = (f, caminhoes) =>
  caminhoes
    .filter(({ id }) => id in f.por_caminhao && f.por_caminhao[id] !== f.quantidade)
    .map(({ id, apelido }) => `${apelido}: ${f.por_caminhao[id] || "não tem"}.`)
    .join(" ");

const temDono = (f) => f.caminhao || f.eletricista;
export const FILTROS = {
  todas: { nome: "Todas", passa: (f) => f.ativo },
  caminhao: { nome: "Do caminhão", passa: (f) => f.ativo && f.caminhao },
  eletricista: { nome: "Do eletricista", passa: (f) => f.ativo && f.eletricista },
  // não é dono: põe a ferramenta na vistoria dos laudos, sozinha ou com as outras marcas
  laudo: { nome: "Tem laudo", passa: (f) => f.ativo && f.laudo },
  // sem dono não vai ao celular, e a foto não faz falta: a mesma conta da _cam_faltas (0196)
  sem_foto: { nome: "Sem foto", passa: (f) => f.ativo && temDono(f) && !f.foto_ref },
  // a que só tem laudo está certa: é a que só entra na vistoria dos laudos
  sem_dono: { nome: "Sem dono", passa: (f) => f.ativo && !temDono(f) && !f.laudo },
  fora: { nome: "Fora da lista", passa: (f) => !f.ativo },
};
export const quantas = (itens, filtro) => itens.filter(FILTROS[filtro].passa).length;
/** O banco sem a 0207 não traz `laudo` nas ferramentas, nem guarda a marca: a tela não oferece o que se perderia. */
export const guardaLaudo = (itens) => itens.every((f) => f.laudo !== undefined);
/** Os ids do que aparece na lista. */
export const quaisAparecem = (itens, filtro, busca) =>
  new Set(
    itens.filter((f) => FILTROS[filtro].passa(f) && matchBusca(busca, f.nome)).map((f) => f.id)
  );

export const contadas = (n) => (n === 1 ? "1 ferramenta" : `${n} ferramentas`);

/** O que a pessoa digita num campo de quantidade. */
export const soNumeros = (texto, digitos) => texto.replace(/\D/g, "").slice(0, digitos);

/** A frase do que falta na folha de edição; null = pode gravar. */
export function faltaNaFerramenta(f) {
  if (!f.nome.trim()) return "Escreva o nome da ferramenta.";
  const semNumero = Object.keys(MARCAS).some((m) => f[m] && !Number(f[MARCAS[m].campo]));
  return semNumero ? "Escreva a quantidade, de 1 para cima." : null;
}

/**
 * O que a folha de edição manda gravar; as quantidades vêm dela como texto. Exceção em branco sai: o caminhão leva o
 * mesmo que os outros. A de um caminhão que saiu do checklist fica, porque o banco troca todas de uma vez.
 */
export const paraGravar = (f) => ({
  ...(f.id && { id: f.id }),
  nome: f.nome.trim(),
  caminhao: f.caminhao,
  eletricista: f.eletricista,
  laudo: f.laudo,
  quantidade: Number(f.quantidade) || 1,
  quantidade_eletricista: Number(f.quantidade_eletricista) || 1,
  foto_ref: f.foto_ref,
  por_caminhao: Object.fromEntries(
    Object.entries(f.por_caminhao).flatMap(([id, n]) => (n === "" ? [] : [[id, Number(n)]]))
  ),
});

const emTexto = (excecoes) => JSON.stringify(Object.entries(excecoes).sort());

/**
 * O que a folha mudou em `f`, a cópia de quando ela abriu: o que não vai fica como está no banco, com a foto ou a marca
 * que outra pessoa pôs nesse meio tempo. Ferramenta nova vai inteira.
 */
export function soOQueMudou(form, f) {
  const { por_caminhao, ...novo } = paraGravar(form);
  if (!f.id) return { ...novo, por_caminhao };
  const antes = paraGravar(f);
  const mudou = Object.fromEntries(Object.entries(novo).filter(([c, valor]) => valor !== antes[c]));
  // é ao receber as exceções que o banco tira a que ficou igual à quantidade nova
  const excecoesTambem =
    "quantidade" in mudou || emTexto(por_caminhao) !== emTexto(antes.por_caminhao);
  return { id: f.id, ...mudou, ...(excecoesTambem && { por_caminhao }) };
}

/**
 * O que a tela Quantidade por equipe manda gravar. `mudadas`: { ferramenta: { caminhão: texto } }; em branco = a mesma dos
 * outros. O banco troca todas as exceções da ferramenta de uma vez: as que não mudaram vão junto.
 */
export const paraGravarPorEquipe = (itens, mudadas) =>
  itens.flatMap((f) => {
    const por_caminhao = { ...f.por_caminhao };
    for (const [id, texto] of Object.entries(mudadas[f.id] ?? {})) {
      const n = texto === "" ? f.quantidade : Number(texto);
      if (n === f.quantidade) delete por_caminhao[id];
      else por_caminhao[id] = n;
    }
    return emTexto(por_caminhao) === emTexto(f.por_caminhao) ? [] : [{ id: f.id, por_caminhao }];
  });

/** O banco recebe até 400 de uma vez. */
export const emBlocos = (itens, tamanho = 400) =>
  Array.from({ length: Math.ceil(itens.length / tamanho) }, (_, i) =>
    itens.slice(i * tamanho, (i + 1) * tamanho)
  );

/**
 * Muda na tela e grava atrás: quem marca 120 ferramentas não espera uma por uma. Se o banco recusar, volta como estava.
 * `trocar` é o setState da lista.
 */
export async function gravarNaHora(f, mudanca, trocar, salvar) {
  const por = (valores) =>
    trocar((itens) => itens.map((x) => (x.id === f.id ? { ...x, ...valores } : x)));
  por(mudanca);
  try {
    await salvar([{ id: f.id, ...mudanca }]);
    por(mudanca); // enquanto gravava, a lista inteira pode ter chegado de outra gravação, sem esta
  } catch (e) {
    por(Object.fromEntries(Object.keys(mudanca).map((campo) => [campo, f[campo]])));
    throw e;
  }
}

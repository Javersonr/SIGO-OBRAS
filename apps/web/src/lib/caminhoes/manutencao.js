// Mandar para o laboratório, para o conserto ou para a oficina: para onde vai cada coisa, o que falta preencher e como
// o envio sai em palavras. As regras são as do cam_manutencao_enviar (0211), ditas antes de gravar; quem manda continua
// sendo o banco.
import { somarDias } from "@/lib/data-calendario";
import { estaNoCaminhao, somarUnidades } from "@/lib/ferramental-peca";
import { formatarDataBR } from "@/lib/financeiro-utils";
import { formatarCpfCnpj } from "@/lib/ler-documento";
import { digitosTelefone, telefoneValido } from "@/lib/telefone";
import { contadas, nomeCurto, semAcento } from "./ferramentas";
import { doSistema, textoAoLadoDoNome } from "./semaforo";

const CNPJ = /\b[\da-z]{2}\.?[\da-z]{3}\.?[\da-z]{3}\/?[\da-z]{4}-?\d{2}\b/i;
/**
 * O CNPJ na folha Enviar e no papel; de um colado com mais coisa ("CNPJ nº ... - Matriz"), só ele. O CNPJ novo tem letra,
 * e a arrumação do sistema só conhece algarismo: com 3 letras sobram 11, e ele saía com os pontos de um CPF. Com letra,
 * fica como foi escrito, em maiúscula.
 */
export function arrumarCnpj(valor) {
  const colado = String(valor ?? "").trim();
  const achado = colado.replace(/cnpj\W*/i, " ").match(CNPJ)?.[0];
  const escrito = achado ?? colado.replace(/^cnpj\W*/i, "");
  return /[a-z]/i.test(escrito) ? escrito.toUpperCase() : formatarCpfCnpj(escrito);
}

/** Os três tipos de envio. `titulo`: o do papel e o do WhatsApp. `quem`: como se chama quem recebe. */
export const ENVIOS = {
  laboratorio: { titulo: "Ferramentas enviadas para o laboratório", quem: "Laboratório" },
  conserto: { titulo: "Ferramentas enviadas para conserto", quem: "Fornecedor" },
  oficina: { titulo: "Manutenção do caminhão", quem: "Oficina" },
};

// ─── Para onde vai cada coisa ───────────────────────────────────────────────

const LUGAR =
  "(?:n[oa]|d[oa]|em) (?:caminhao|carro|viatura|carroceria|caixa|bau|kit|bolsa|base|obra|mato|campo|local|momento)";
const SUMIU = `(?:nao|n) (?:esta|ta|tava|estava|tem|temos|tinha|veio|achei|achamos|encontrei)|falt(?:a|am|ou|ando)|sumi(?:u|ram)|perd(?:eu|eram|emos)|roubaram|foi (?:perdid|roubad)[oa]|(?:ficou|perdid[oa]) ${LUGAR}`;
const RESTO = `${LUGAR}|(?:a )?(?:ferramenta|equipe)|(?:o )?caminhao|el[ae]|ess[ae]|est[ae]|ta|em|ja|mais|aqui|aki|ali|la|nenhuma?|nos|nois|hoje|ontem|ainda|acho que`;
/**
 * O que se escreve em OUTRA COISA quando a ferramenta não está ali: "Não está aqui", "Sumiu na obra". Vale o começo da
 * frase, até a pontuação, e só se ele inteiro for disso: qualquer outra palavra ("o pino sumiu", "falta a trava", "um
 * sumiu") é um pedaço dela, ou uma das iguais.
 */
const NAO_ESTA_ALI = new RegExp(`^(?:(?:${RESTO}) )*(?:${SUMIU})(?: (?:${RESTO}|${SUMIU}))*$`);

/** Na explicação que vem depois, isto diz que ela foi achada e está ruim: "Ficou na base, quebrada". */
const DEFEITO = /quebr|estrag|trinc|rach|fur[ao]|rasg|gast|solt|tort|amass|queim|defeit|ruim|ruins/;

/**
 * O banco só não aceita mandar a FALTA do celular. A frase que diz que ela não está ali não tira o botão: ela escolhe o
 * grupo, e pode ter sido mal lida.
 */
export const podeIr = ({ tipo }) => tipo !== "falta";

/** A frase só diz que a ferramenta não está ali. Comprida, nunca é só isso, e cada "em caminhão" repetido dobraria a conta. */
function soNaoEsta(texto) {
  const [comeco = "", ...explicacao] = semAcento(texto)
    .split(/[.,;!?]/)
    .map((pedaco) => pedaco.trim())
    .filter(Boolean);
  return comeco.length < 120 && NAO_ESTA_ALI.test(comeco) && !DEFEITO.test(explicacao.join(" "));
}

/** A ferramenta que veio ruim: "laudo" vai ao laboratório, "conserto" ao conserto e "falta" é para achar ou comprar. */
export function destinoDe({ tipo, texto }) {
  if (tipo === "falta") return "falta";
  if (/\bvenc/.test(semAcento(texto))) return "laudo";
  // quem pediu manutenção, ou tocou em QUEBROU (o texto começa com isso), está com ela na mão
  return tipo !== "manutencao" && soNaoEsta(texto) ? "falta" : "conserto";
}

/** O motivo que sai no papel. Quem não explicou deixa no celular "Não disse o que é", que não ajuda quem conserta. */
export function motivoDe(f) {
  if (destinoDe(f) === "laudo") return "Laudo vencido";
  const calado = /^(avisou e )?nao disse/.test(semAcento(f.texto));
  const dito = !calado && f.texto?.trim();
  if (!dito) return "Precisa de manutenção";
  // "Não está aqui, está com o João", sozinho no papel, não diz a quem conserta o que fazer
  return soNaoEsta(dito) ? `Precisa de manutenção. A equipe escreveu: ${dito}` : dito;
}

// Nada liga a peça do cadastro à ferramenta que a equipe marca na vistoria: é a mesma quando o nome curto e o caminhão,
// ou quem está com ela, são os mesmos.
const chave = (nome, onde) => `${semAcento(nome)}|${onde}`;
export const chaveDaPeca = ({ nome, com, caminhao }) =>
  chave(nomeCurto(nome)?.nome, com ?? caminhao);
export const chaveDaMarcada = ({ nome, quem, caminhao }) => chave(nome, quem ?? caminhao);

/** A última ida de cada peça pela lista de vencimentos, sem as canceladas: { cadastro_id: { envio, item } }. */
export const ultimasIdas = (envios = []) =>
  new Map(
    [...envios]
      .sort((a, b) => a.numero - b.numero)
      .flatMap((envio) =>
        envio.itens
          .filter((i) => i.cadastro_id && i.situacao !== "cancelado")
          .map((item) => [item.cadastro_id, { envio, item }])
      )
  );

/**
 * O que foi ao laboratório pela lista de vencimentos. Devolve uma função: da ferramenta do cam_irregular, como estão as
 * iguais a ela, [{ numero, em, fora, boas, sem_conserto }], uma por envio.
 */
export function foramPelaLista(envios) {
  const idas = new Map();
  for (const { envio, item } of ultimasIdas(envios).values()) {
    const { numero, em } = envio;
    const chave = chaveDaPeca(item);
    const delas = idas.get(chave) ?? new Map();
    const ate = delas.get(numero) ?? { numero, em, fora: 0, boas: 0, sem_conserto: 0 };
    for (const como of ["fora", "boas", "sem_conserto"]) ate[como] += item[como] ?? 0;
    idas.set(chave, delas.set(numero, ate));
  }
  return ({ ferramenta: nome, quem, caminhao }) => [
    ...(idas.get(chaveDaMarcada({ nome, quem, caminhao }))?.values() ?? []),
  ];
}

/**
 * As ferramentas do cam_irregular por destino: { laudo, conserto, falta, fora, aprovada }. `fora`: as que já foram num
 * envio que não voltou (`envios`, os do cam_manutencoes); não dá para mandar de novo. A de laudo vencido também está fora
 * quando todas as iguais a ela foram pela lista de vencimentos. `aprovada`: todas voltaram de lá aprovadas, e não há mais o
 * que fazer com ela; quem fecha o aviso é a vistoria seguinte. Se sobrou alguma aqui, se uma foi reprovada, ou se a equipe
 * avisou de novo depois que elas saíram, ela continua na lista: pode ser outra.
 */
export function separarFerramentas(ferramentas, envios = []) {
  const itens = envios.flatMap((envio) => envio.itens);
  const foram = new Set(itens.filter((i) => i.situacao === "fora").map((i) => i.pendencia_id));
  const pelaLista = foramPelaLista(envios);
  const ondeEsta = (f) => {
    if (foram.has(f.id)) return "fora";
    const destino = destinoDe(f);
    if (destino !== "laudo") return destino;
    const idas = pelaLista(f).filter(({ em }) => new Date(f.visto_em) < new Date(em));
    const quantas = (como) => idas.reduce((soma, ida) => soma + ida[como], 0);
    const todas = idas.length > 0 && quantas("fora") + quantas("boas") >= (f.quantidade ?? 1);
    if (!todas) return destino;
    return quantas("fora") > 0 ? "fora" : "aprovada";
  };
  const partes = { laudo: [], conserto: [], falta: [], fora: [], aprovada: [] };
  for (const f of ferramentas) partes[ondeEsta(f)].push(f);
  return partes;
}

/** Revisão, óleo e laudo a oficina pode fazer junto; licenciamento, cabine e idade não são com ela. */
export const fazNaOficina = (p) => doSistema(p) && /^doc:(laudo|revisao|oleo)/.test(p.item);

// ─── O que vai no envio ─────────────────────────────────────────────────────

/**
 * O que o cadastro antigo sabe da ferramenta: { serie, vence, aviso }, em branco quando não sabe. `pecas`: as de
 * lerPecasDoCadastro. `caminhao`: o do painel, com a placa, que é o que liga a peça a ele. A do eletricista está no
 * nome dele, e o número da que é do caminhão seria o de outra.
 */
export function sugerirNumeros(f, pecas, caminhao) {
  const eEla = (p) => semAcento(nomeCurto(p.descricao)?.nome) === semAcento(f.ferramenta);
  const achadas =
    f.de === "eletricista" ? [] : pecas.filter((p) => estaNoCaminhao(p, caminhao) && eEla(p));
  const numeros = achadas.map(
    (p) => p.numero_serie?.trim() || (p.numero_laudo?.trim() && `Laudo ${p.numero_laudo.trim()}`)
  );
  const [vence] = achadas
    .map((p) => p.data_vencimento_laudo)
    .filter(Boolean)
    .sort();
  const tem = somarUnidades(achadas);
  return {
    serie: [...new Set(numeros.filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, "pt-BR", { numeric: true }))
      .join(", "),
    vence: vence ? formatarDataBR(vence) : "",
    aviso:
      tem > 0 && tem !== (f.quantidade ?? 1)
        ? `No cadastro ${tem === 1 ? "é" : "são"} ${tem}.`
        : null,
  };
}

/** A linha da folha Enviar, com os nomes que o banco espera. `aviso` é só para a tela. */
export const itemDaFerramenta = (f, pecas, caminhao) => ({
  pendencia_id: f.id,
  nome: f.ferramenta,
  quantidade: f.quantidade ?? 1,
  motivo: motivoDe(f),
  ...sugerirNumeros(f, pecas, caminhao),
});

/** O defeito, a revisão ou o laudo, na lista da oficina. */
export const itemDoDefeito = (p) => ({
  problema_id: p.id,
  nome: (p.titulo === "Outra coisa" && p.texto) || p.titulo,
  quantidade: 1,
  motivo: p.texto,
});

/**
 * A frase do que falta para gravar, ou null. `dados` é o p_dados do cam_manutencao_enviar. `tem`: quantas há de cada uma
 * da lista, pela pendência ou pela peça do cadastro; a escrita à mão não está ali e vai até 999.
 */
export function conferirEnvio(dados, hoje, tem = {}) {
  const { fornecedor_id, fornecedor_novo: novo, volta_prevista: volta, itens } = dados;
  const oficina = dados.tipo === "oficina";
  if (!fornecedor_id && !novo) return "Escolha para quem vai.";
  if (!fornecedor_id && !novo.nome?.trim()) return "Escreva o nome do fornecedor.";
  if (itens.length === 0) return `Marque pelo menos ${oficina ? "um defeito" : "uma ferramenta"}.`;
  if (itens.length > 300) return "Vão no máximo 300 de cada vez.";
  for (const { pendencia_id, cadastro_id, nome, quantidade } of itens) {
    if (!nome?.trim())
      return oficina ? "Escreva o que é para fazer." : "Escreva o nome da que você colocou.";
    const n = Number(quantidade ?? 1);
    if (!Number.isInteger(n) || n < 1 || n > 999) return `Escreva quantas vão: ${nome.trim()}.`;
    const aqui = tem[pendencia_id ?? cadastro_id];
    if (n > aqui)
      return `${nome.trim()}: aqui ${aqui === 1 ? "é" : "são"} ${aqui}. Confira quantas vão.`;
  }
  const saiu = dados.saiu_em || hoje;
  const primeiro = somarDias(hoje, -30);
  if (saiu < primeiro || saiu > hoje)
    return `Confira o dia em que saiu: de ${formatarDataBR(primeiro)} até hoje.`;
  const ultimo = somarDias(saiu, 365);
  if (volta && (volta < saiu || volta > ultimo))
    return `Confira o dia de voltar: de ${formatarDataBR(saiu)} até ${formatarDataBR(ultimo)}.`;
  return null;
}

// ─── O envio em palavras ────────────────────────────────────────────────────

/** "19 ferramentas, 38 peças"; na oficina, "3 serviços". Serve para o envio gravado e para o que está na folha. */
export function quantasVao({ tipo, itens }) {
  if (tipo === "oficina") return itens.length === 1 ? "1 serviço" : `${itens.length} serviços`;
  const pecas = itens.reduce((soma, i) => soma + Number(i.quantidade ?? 1), 0);
  return `${contadas(itens.length)}, ${pecas === 1 ? "1 peça" : `${pecas} peças`}`;
}

/** O que vai acontecer, dito antes de gravar. `fornecedor`: o nome de quem recebe. */
export const resumoDoEnvio = (dados, fornecedor) =>
  `Para ${fornecedor}: ${quantasVao(dados)}. ${
    dados.tipo === "oficina"
      ? "A lista não para o caminhão. Para parar, decida no defeito."
      : "Na volta, toque em Chegou."
  }`;

/** { cor, palavra } do dia de voltar, como nos outros prazos. `hoje` é o do servidor. */
export function prazoDoEnvio(envio, hoje) {
  const volta = envio.volta_prevista;
  if (envio.cancelado_em) return { cor: "cinza", palavra: "Cancelado" };
  if (!envio.aberto) return { cor: "cinza", palavra: "Encerrado" };
  if (!volta) return { cor: "cinza", palavra: "Sem dia para voltar" };
  if (volta < hoje)
    return { cor: "vermelho", palavra: `Era para voltar em ${formatarDataBR(volta)}` };
  if (volta === hoje) return { cor: "amarelo", palavra: "Volta hoje" };
  if (volta === somarDias(hoje, 1)) return { cor: "amarelo", palavra: "Volta amanhã" };
  return { cor: "cinza", palavra: `Volta em ${formatarDataBR(volta)}` };
}

/** O apelido é texto livre: pode ser "Caminhão 3" ou só a placa. */
export const nomeDoCaminhao = (apelido) =>
  /^caminh/i.test(apelido) ? apelido : `Caminhão ${apelido}`;

/** O que a equipe disse, sem repetir o que o nome já diz. */
function porqueDe({ nome, motivo }) {
  const porque = textoAoLadoDoNome({ titulo: nome, texto: motivo }) ?? "";
  return porque === nome ? "" : porque;
}

/**
 * Os itens na ordem do papel: `n` (o número da linha), `porque` e `faixa`. De um caminhão só, na ordem que vieram e sem
 * faixa; de mais de um, juntos por caminhão, com o nome dele na primeira linha de cada parte. A escrita à mão não é de
 * caminhão nenhum e fica no fim.
 */
export function linhasDoEnvio({ itens }) {
  const caminhoes = [...new Set(itens.map((i) => i.caminhao).filter(Boolean))];
  const varios = caminhoes.length > 1;
  const juntos = varios
    ? [
        ...caminhoes.flatMap((nome) => itens.filter((i) => i.caminhao === nome)),
        ...itens.filter((i) => !i.caminhao),
      ]
    : itens;
  return juntos.map((item, i) => {
    const mudou =
      varios && (i === 0 || (item.caminhao || null) !== (juntos[i - 1].caminhao || null));
    const faixa = mudou ? (item.caminhao ? nomeDoCaminhao(item.caminhao) : "Outras") : null;
    return { ...item, n: i + 1, porque: porqueDe(item), faixa };
  });
}

// ─── WhatsApp ───────────────────────────────────────────────────────────────

/** Um endereço comprido demais o WhatsApp não abre. */
const CABEM = 6000;

/**
 * A lista escrita, sem nome de quem mandou: é mensagem para fora. As ferramentas levam o mesmo número do papel, e o
 * mesmo `aviso` ("No cadastro são 6."); os serviços da oficina não, porque lá entram as linhas em branco.
 */
export function textoDoWhatsApp(envio, empresa) {
  const oficina = envio.tipo === "oficina";
  const volta = envio.volta_prevista && ` Volta prevista: ${formatarDataBR(envio.volta_prevista)}.`;
  const linhas = linhasDoEnvio(envio).map((item) => {
    const parte = item.faixa ? `${item.faixa}:\n` : "";
    if (oficina) return `• ${[item.nome, item.porque].filter(Boolean).join(": ")}`;
    const pecas = Number(item.quantidade ?? 1);
    const serie = item.serie ? `: ${item.serie}` : "";
    const porque = envio.tipo === "conserto" && item.porque ? ` (${item.porque})` : "";
    // o mesmo aviso do papel: sem ele, 4 peças com 6 números de série deixam quem recebe sem saber das outras 2
    const aviso = item.aviso ? `. ${item.aviso}` : "";
    return `${parte}${item.n}. ${item.nome}, ${pecas} ${pecas === 1 ? "peça" : "peças"}${serie}${porque}${aviso}`;
  });
  const { observacao } = envio;
  let resta = CABEM - encodeURIComponent(observacao ?? "").length;
  const vao = linhas.filter((linha) => (resta -= encodeURIComponent(linha).length) > 0);
  const ficaram = linhas.length - vao.length;
  return [
    ENVIOS[envio.tipo].titulo,
    `${empresa.nome_fantasia || empresa.razao_social || empresa.nome}, envio ${envio.numero}`,
    ...(oficina ? [nomeDoCaminhao(envio.caminhao)] : []),
    `Saiu em ${formatarDataBR(envio.saiu_em)}.${volta || ""}`,
    "",
    ...vao,
    ...(ficaram > 0 ? [`E mais ${ficaram}, que estão na lista em papel.`] : []),
    "",
    `Total: ${quantasVao(envio)}.`,
    ...(observacao ? [`Observação: ${observacao}`] : []),
  ].join("\n");
}

/** Abre a conversa com o fornecedor, com a lista escrita. Sem telefone que sirva, a pessoa escolhe para quem. */
export function linkDoWhatsApp(envio, empresa) {
  const telefone = envio.fornecedor_telefone;
  const digitos = telefoneValido(telefone) && digitosTelefone(telefone);
  const texto = encodeURIComponent(textoDoWhatsApp(envio, empresa));
  return `https://wa.me/${digitos ? `55${digitos}` : ""}?text=${texto}`;
}

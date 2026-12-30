// O caminhão como a pessoa deve ver agora: o que o servidor disse por último, mais o que este celular ainda não enviou.
import { depoisDeAbastecer } from "./abastecimento.js";
import { impede, itemDoModelo } from "./modelo.js";
import { diaBrasilia } from "./tempo.js";

function problemaLocal(registro, modelo) {
  const d = registro.dados;
  const item = d.item ? itemDoModelo(modelo, d.item) : null;
  return {
    id: registro.id,
    origem: d.origem ?? null,
    item: d.item ?? "dano",
    titulo: item?.aviso ?? item?.nome ?? "Outra coisa", // o do guia só tem nome
    texto: d.texto ?? null,
    area: item?.area ?? "caminhao",
    parado: impede(item, d),
    para: impede(item, d),
    situacao: "decidir",
    data_limite: null,
    visto_por: d.feito_por?.nome ?? null,
    visto_em: d.feito_em,
    local: true,
  };
}

const mudar = (problemas, id, novo) => problemas.map((p) => (p.id === id ? { ...p, ...novo } : p));

const mesmoMes = (a, b) => a?.slice(0, 7) === b.slice(0, 7);

/** A resposta que deixa a ferramenta na lista do gestor, e como ela aparece lá. */
const RUIM = {
  falta: "falta",
  quebrada: "quebrada",
  manutencao: "manutencao",
  na_manutencao: "manutencao",
};

/** As ferramentas: o que apareceu ruim entra na lista do gestor, e o que apareceu bom sai dela. */
function aplicarVistoria(caminhao, { id, dados: d }, hoje) {
  const pessoa = d.feito_por;
  const em = d.fim ?? d.inicio;
  const funcionario_id = d.de === "eletricista" ? (pessoa?.id ?? null) : null; // as do caminhão não são de ninguém
  const desta = (p) =>
    p.de === d.de && (d.de === "caminhao" || p.funcionario_id === funcionario_id);
  const antes = caminhao.pendencias ?? [];
  const abertas = new Map(antes.filter(desta).map((p) => [p.ferramenta_id, p]));
  for (const { ferramenta_id, resposta, quantidade } of d.itens) {
    if (resposta === "boa") abertas.delete(ferramenta_id);
    if (RUIM[resposta]) {
      const aberta = abertas.get(ferramenta_id);
      // O banco faz igual. A que está fora é da manutenção, diga o que disser a vistoria (0211). Com várias iguais, a
      // da manutenção é uma e o RUIM de agora pode ser de outra: continua da manutenção até fechar (0210).
      const daManutencao = aberta?.fora || (quantidade > 1 && aberta?.tipo === "manutencao");
      abertas.set(ferramenta_id, {
        id: `${id}/${ferramenta_id}`,
        de: d.de,
        ferramenta_id,
        funcionario_id,
        por: pessoa?.nome ?? null,
        em,
        ...aberta,
        tipo: daManutencao ? "manutencao" : RUIM[resposta],
      });
    }
  }
  const pendencias = [...antes.filter((p) => !desta(p)), ...abertas.values()];
  if (!d.terminado || diaBrasilia(d.inicio) !== hoje) return { ...caminhao, pendencias };
  const feito = { id, funcionario_id: pessoa?.id ?? null, por: pessoa?.nome ?? null, em };
  const outros = (caminhao.hoje.eletricistas ?? []).filter(
    (v) => v.funcionario_id !== feito.funcionario_id
  );
  return {
    ...caminhao,
    pendencias,
    hoje: {
      ...caminhao.hoje,
      ...(d.de === "caminhao" ? { ferramentas: feito } : { eletricistas: [...outros, feito] }),
    },
  };
}

function aplicar(caminhao, registro, { modelo, hoje }) {
  const d = registro.dados;
  if (registro.tipo === "problema") {
    if (caminhao.problemas.some((p) => p.id === registro.id)) return caminhao;
    return { ...caminhao, problemas: [...caminhao.problemas, problemaLocal(registro, modelo)] };
  }
  if (registro.tipo === "vistoria") return aplicarVistoria(caminhao, registro, hoje);
  if (registro.tipo === "guia") {
    // vale o primeiro do mês
    if (!d.terminado || caminhao.guia || !mesmoMes(diaBrasilia(d.inicio), hoje)) return caminhao;
    return { ...caminhao, guia: { por: d.feito_por?.nome ?? null, em: d.fim } };
  }
  if (registro.tipo === "registro" && d.tipo === "piorou") {
    const parado = d.da_para_usar === false ? { parado: true } : {};
    return {
      ...caminhao,
      problemas: mudar(caminhao.problemas, d.problema_id, {
        ...parado,
        situacao: "decidir",
        piorou: true,
      }),
    };
  }
  if (registro.tipo === "liberacao") {
    return {
      ...caminhao,
      problemas: mudar(caminhao.problemas, d.problema_id, {
        parado: false,
        situacao: "confirmar_telefone",
      }),
    };
  }
  if (registro.tipo === "checklist") {
    const andou = {
      ...caminhao,
      km_atual: d.km ?? caminhao.km_atual,
      ...(d.abastecimento
        ? {
            abastecimento: depoisDeAbastecer(caminhao.abastecimento, {
              ...d.abastecimento,
              km: d.km,
            }),
          }
        : {}),
    };
    if (!d.terminado || diaBrasilia(d.inicio) !== hoje) return andou;
    const feito = { id: registro.id, por: d.feito_por?.nome ?? null, em: d.fim ?? d.inicio };
    return {
      ...andou,
      hoje: {
        ...caminhao.hoje,
        ...(d.parte === "motorista"
          ? { motorista: { ...feito, resposta: d.resposta, opera_tambem: d.opera_tambem } }
          : {}),
        ...(d.parte === "operador" || d.opera_tambem ? { munck: feito } : {}),
      },
    };
  }
  return caminhao;
}

/** Tudo o que pode parar, na ordem em que a tela mostra. */
export const AREAS = ["caminhao", "munck", "cesto", "escada", "escada_mao"];

/** `diaDaBase`: o dia em que a base foi baixada. O "feito hoje" de ontem não vale, nem o guia do mês passado. */
export function caminhaoVisto(caminhao, registros, { modelo, diaDaBase, hoje }) {
  let visto = {
    ...caminhao,
    problemas: caminhao.problemas ?? [],
    hoje: diaDaBase === hoje ? (caminhao.hoje ?? {}) : {},
    guia: mesmoMes(diaDaBase, hoje) ? (caminhao.guia ?? null) : null,
  };
  const meus = new Set(visto.problemas.map((p) => p.id));
  for (const r of registros) {
    const doCaminhao =
      r.dados.caminhao_id === caminhao.id ||
      meus.has(r.dados.problema_id ?? "") ||
      r.dados.de === "eletricista"; // é da pessoa: vale em todos
    if (!doCaminhao) continue;
    meus.add(r.id);
    visto = aplicar(visto, r, { modelo, hoje });
  }
  const parado = (area) => visto.problemas.some((p) => p.parado && p.area === area);
  return { ...visto, parado: Object.fromEntries(AREAS.map((area) => [area, parado(area)])) };
}

/** O que a tela responde no fim, e o que vai gravado no checklist. */
export function respostaDoCaminhao(visto) {
  if (visto.parado.caminhao) return "nao_saia";
  return visto.parado.munck ? "sem_munck" : "pode_sair";
}

export const oQueParou = (visto, area) =>
  visto.problemas.filter((p) => p.parado && p.area === area);

/** Munck com defeito não se mexe até o conserto. O laudo ou a data vencida também para o munck, mas ele anda. */
export const munckComDefeito = (visto) =>
  oQueParou(visto, "munck").some((p) => p.origem !== "documento");

/** O aviso que chegou atrasado, depois de alguém ter visto o item bom: devia impedir, e não impede. */
const chegouTarde = (p) => Boolean(p.atrasado && p.para && !p.parado) && p.situacao === "decidir";

/**
 * Os defeitos em aberto deste item, para perguntar "é este mesmo?" em vez de criar outro. O que o gestor liberou por
 * telefone e o que chegou tarde não contam: apareceu ruim de novo, é defeito novo, e volta a impedir.
 */
export const problemasDoItem = (visto, chave) =>
  visto.problemas.filter(
    (p) =>
      p.item === chave && !["fechado", "confirmar_telefone"].includes(p.situacao) && !chegouTarde(p)
  );

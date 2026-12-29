// Apoio dos testes: o modelo de verdade (lido da migração), um caminhão de exemplo e um passeio que toca nas telas.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { agir, comecar } from "../trabalho.js";
import { registroDoChecklist } from "../checklist.js";
import { caminhaoVisto, respostaDoCaminhao } from "../situacao.js";
import { telaDoTrabalho } from "../telas.js";
import { diaBrasilia } from "../tempo.js";

const lerMigracao = (nome) =>
  readFileSync(
    new URL(`../../../../../../supabase/migrations/${nome}.sql`, import.meta.url),
    "utf8"
  );

export function lerModelo() {
  const sql = lerMigracao("0196_campo_checklist_caminhao");
  const inicio = sql.indexOf("insert into public.cam_checklist_modelo");
  const [, itens] = sql.slice(inicio).match(/\$json\$([\s\S]*?)\$json\$/);
  return { versao: 1, itens: JSON.parse(itens) };
}

/** O modelo dos guias como o celular recebe: só os itens que a pessoa responde. */
export function lerGuia(tecnicos = []) {
  const sql = lerMigracao("0199_campo_guias");
  const bloco = (marca) => JSON.parse(sql.split(marca)[1]);
  return {
    mes: "2026-03",
    ultimo_dia: "2026-03-31",
    versao: 1,
    lugares: bloco("$lugares$"),
    itens: bloco("$json$").filter((i) => i.lugar),
    tecnicos: tecnicos.map(({ id, nome }) => ({ id, nome })),
  };
}

/** Um CPF inventado que fecha a conta: os nove primeiros algarismos são o próprio `n`. */
export function cpfDe(n) {
  let d = String(n).padStart(9, "0");
  while (d.length < 11) {
    const soma = [...d].reduce((t, x, i) => t + Number(x) * (d.length + 1 - i), 0);
    d += ((soma * 10) % 11) % 10;
  }
  return d;
}

export const PESSOAS = {
  ana: { id: "00000000-0000-4000-8000-0000000000a1", nome: "Ana Motorista", cpf: cpfDe(1) },
  beto: { id: "00000000-0000-4000-8000-0000000000b2", nome: "Beto Operador", cpf: cpfDe(2) },
  caio: { id: "00000000-0000-4000-8000-0000000000c3", nome: "Caio Ajudante", cpf: cpfDe(3) },
};

/** Como a pessoa vem na equipe do caminhão: sem o CPF, só com o pedaço do resumo que o reconhece. */
export const naEquipe = ({ id, nome, cpf }, ...papeis) => ({
  id,
  nome,
  papeis,
  confere: createHash("sha256").update(`${id}:${cpf}`).digest("hex").slice(0, 3),
});

const ferramenta = (n, nome, mudar) => ({
  id: `00000000-0000-4000-8000-0000000000f${n}`,
  nome,
  caminhao: false,
  eletricista: false,
  quantidade: 1,
  quantidade_eletricista: 1,
  foto: null,
  ...mudar,
});

/** A lista do escritório: três do caminhão, duas do eletricista (o cinto é dos dois). */
export const FERRAMENTAS = {
  foto: "todas",
  itens: [
    ferramenta(1, "Cones", { caminhao: true, quantidade: 20, foto: "v1" }),
    ferramenta(2, "Escada de extensão", { caminhao: true }),
    ferramenta(3, "Alicate universal", { eletricista: true, foto: "v1" }),
    ferramenta(4, "Cinto paraquedista", { caminhao: true, eletricista: true, quantidade: 2 }),
  ],
};

export const caminhao = (mudar = {}) => ({
  id: "00000000-0000-4000-8000-00000000ca01",
  apelido: "Caminhão 1",
  placa: "ABC1D23",
  km_atual: 45000,
  abastecimento: { km: 44600, litros: 0, media: 3.6 },
  tem_munck: true,
  tem_cesto: true,
  tem_escada: true,
  tem_banheiro: true,
  tem_tacografo: true,
  papeis: [],
  equipe: [
    naEquipe(PESSOAS.ana, "dirige", "opera"),
    naEquipe(PESSOAS.beto, "opera"),
    naEquipe(PESSOAS.caio, "eletricista", "turma"),
  ],
  ferramentas_dif: {},
  pendencias: [],
  parado: { caminhao: false, munck: false, escada: false },
  problemas: [],
  hoje: {},
  ...mudar,
});

/** Números sempre iguais para a mesma semente: um passeio que falhou pode ser repetido. */
export function sorteio(semente) {
  let s = semente >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function idDe(aleatorio) {
  const hex = (n) =>
    Array.from({ length: n }, () => Math.floor(aleatorio() * 16).toString(16)).join("");
  return `${hex(8)}-${hex(4)}-4${hex(3)}-8${hex(3)}-${hex(12)}`;
}

const shaDe = (aleatorio) =>
  Array.from({ length: 64 }, () => Math.floor(aleatorio() * 16).toString(16)).join("");

/** Um celular de mentira: guarda o que foi registrado e mostra o caminhão como a página mostraria. */
export function celular({
  modelo,
  base,
  pessoa,
  agora,
  online = false,
  aleatorio,
  ferramentas = FERRAMENTAS,
}) {
  const registros = [];
  const arquivos = new Map();
  const estado = { agora, online };
  const novoId = () => idDe(aleatorio);
  const visto = (atual = base) =>
    caminhaoVisto(atual, registros, {
      modelo,
      diaDaBase: diaBrasilia(estado.agora),
      hoje: diaBrasilia(estado.agora),
    });
  const ctx = () => ({
    modelo,
    ferramentas,
    caminhao: visto(),
    caminhoes: [visto()],
    pessoa,
    agora: estado.agora,
    online: estado.online,
    novoId,
  });
  const novoArquivo = () => {
    const a = { id: novoId(), sha256: shaDe(aleatorio), tirada_em: estado.agora };
    arquivos.set(a.id, a);
    return a;
  };
  return { registros, arquivos, estado, novoId, visto, ctx, novoArquivo };
}

export const comecarNo = (cel, tarefa, { pessoa }) =>
  comecar(tarefa, {
    id: cel.novoId(),
    caminhao: cel.visto(),
    pessoa,
    agora: cel.estado.agora,
  });

const NUMEROS = {
  km: { lidos: [45010, 44000, 99999, null], digitados: [45020, 44500] },
  litros: { lidos: [108.4, 3, null], digitados: [110, 900] },
};

/** Tudo o que dá para tocar nesta tela. */
export function toques(tela, { cel, aleatorio }) {
  const lista = [];
  const por = (acao, peso = 1) => lista.push({ acao, peso });
  if (tela.voltar) por({ tipo: "voltar" }, 0.15);
  for (const b of tela.botoes ?? []) {
    const foto = tela.tipo === "olhar" ? { foto: cel.novoArquivo() } : {};
    por({ ...b.acao, ...foto }, b.acao.tipo === "bom" ? 5 : 1);
  }
  if (tela.tipo === "olhar") por({ tipo: "bom", foto: { motivo: "Sem espaço no celular" } }, 0.2);
  if (tela.tipo === "foto") por({ tipo: "foto", arquivo: cel.novoArquivo() }, 5);
  const motivos =
    typeof tela.semFoto === "string" ? [{ valor: tela.semFoto }] : (tela.semFoto ?? []);
  motivos.forEach((m) => por(m.acao ?? { tipo: "sem_foto", motivo: m.valor }, 0.2));
  if (tela.outra_foto) por({ tipo: "outra_foto" }, 0.3);
  if (tela.tipo === "defeitos") {
    tela.opcoes.forEach((valor) => por({ tipo: "escolher", valor }));
    por({ tipo: "outra_coisa" });
    por({ tipo: "mais_foto" }, 0.5);
  }
  if (tela.tipo === "falar") {
    por({ tipo: "audio", arquivo: cel.novoArquivo() });
    por({ tipo: "escrever", texto: "Barulho estranho" }, 0.3);
  }
  if (["escolha", "quantas"].includes(tela.tipo))
    tela.opcoes.forEach((o) => por(o.acao ?? { tipo: "escolher", valor: o.valor }));
  if (tela.tipo === "lista")
    tela.opcoes.forEach((o) => por({ tipo: "escolher", valor: o.valor }, o.forte ? 5 : 0.5));
  if (tela.nao_tem) por({ tipo: "nao_tem" });
  if (tela.tipo === "lendo")
    NUMEROS[tela.ler].lidos.forEach((numero) => por({ tipo: "numero_lido", numero }));
  if (tela.tipo === "numeros") {
    NUMEROS[tela.ler].digitados.forEach((numero) => por({ tipo: "numero_digitado", numero }));
    por({ tipo: "numero_nao_da", motivo: "Não conseguiu ver o número" }, 0.2);
  }
  if (tela.tipo === "quadro") {
    tela.fotos.forEach((f) => por({ tipo: "repetir_foto", chave: f.chave }, 0.05));
    por({ tipo: "terminar" }, 3);
  }
  if (tela.tipo === "recado") por({ tipo: "visto" });
  const total = lista.reduce((t, x) => t + x.peso, 0);
  let alvo = aleatorio() * total;
  return { lista, sorteado: (lista.find((x) => (alvo -= x.peso) <= 0) ?? lista.at(-1)).acao };
}

/** Um toque: o rascunho seguinte e o que foi registrado. `fim`: acabou (ou a pessoa saiu). */
export function tocar(cel, r, acao) {
  const ctx = cel.ctx();
  if (acao.tipo === "terminar") {
    const registro = registroDoChecklist(r, ctx, respostaDoCaminhao(ctx.caminhao));
    cel.registros.push(registro);
    return { r, fim: "terminou" };
  }
  const { r: novo, registros, sair, feito } = agir(r, acao, ctx);
  cel.registros.push(...registros);
  return { r: novo, fim: feito ? "terminou" : sair ? "saiu" : null, feito };
}

/** Anda por uma tarefa inteira, tocando ao acaso. `olhar(tela, r)` confere cada tela. */
export function passear(cel, r, { aleatorio, olhar = () => {}, limite = 400 }) {
  for (let n = 0; n < limite; n += 1) {
    const tela = telaDoTrabalho(r, cel.ctx());
    olhar(tela, r);
    const { sorteado } = toques(tela, { cel, aleatorio });
    const passo = tocar(cel, r, sorteado);
    r = passo.r;
    if (passo.fim) return { r, fim: passo.fim, toques: n + 1 };
  }
  return { r, fim: null, toques: limite };
}

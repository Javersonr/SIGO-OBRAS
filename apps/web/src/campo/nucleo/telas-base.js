// As peças prontas das telas: os botões de sempre, a pergunta, a câmera e o "Anotado".
import { SEM_FOTO } from "./textos.js";

export const RUIM = {
  acao: { tipo: "ruim" },
  rotulo: "RUIM",
  icone: "polegar_baixo",
  cor: "ruim",
};
export const BOM = { acao: { tipo: "bom" }, rotulo: "BOM", icone: "polegar_cima", cor: "bom" };
export const NAO = { acao: { tipo: "nao" }, rotulo: "NÃO", icone: "x", cor: "claro" };
export const SIM = { acao: { tipo: "sim" }, rotulo: "SIM", icone: "certo", cor: "escuro" };
export const SEGUIR = {
  acao: { tipo: "continuar" },
  rotulo: "CONTINUAR",
  icone: "seta",
  cor: "escuro",
};

export const pergunta = (id, titulo, resto) => ({
  tipo: "pergunta",
  id,
  titulo,
  botoes: [NAO, SIM],
  voltar: true,
  ...resto,
});

export const camera = (id, titulo, resto) => ({
  tipo: "foto",
  id,
  titulo,
  semFoto: SEM_FOTO,
  voltar: true,
  ...resto,
});

export const anotado = (id, texto = "O gestor vai ver.") => ({
  tipo: "recado",
  id: `recado/${id}`,
  titulo: "Anotado",
  texto,
});

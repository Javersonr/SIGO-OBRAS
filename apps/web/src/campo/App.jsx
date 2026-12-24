// Escolhe a tela de agora. O estado inteiro está na loja; aqui só ficam o relógio e o botão voltar.
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  caminhaoAgora,
  celularVale,
  contextoDe,
  linkDe,
  pessoaDe,
  semCaminhoes,
} from "./dados/loja.js";
import { telaDoTrabalho } from "./nucleo/telas.js";
import { Pagina, usePagina } from "./pecas/base.jsx";
import {
  BoasVindas,
  Cheio,
  Desligado,
  EnsinarIphone,
  LerCodigo,
  SemLink,
} from "./telas/Entrada.jsx";
import { Defeitos, Escolha, Falar, Quantas } from "./telas/Escolha.jsx";
import Foto from "./telas/Foto.jsx";
import { Inicio } from "./telas/Inicio.jsx";
import Lugares from "./telas/Lugares.jsx";
import { Lendo, Numeros, Quadro } from "./telas/Numero.jsx";
import Olhar from "./telas/Olhar.jsx";
import { Espera, Pergunta, Recado } from "./telas/Pergunta.jsx";
import { Identificar, Placa } from "./telas/Quem.jsx";
import { Resposta, ResultadoDoTrabalho } from "./telas/Resultado.jsx";

const TELAS = {
  pergunta: Pergunta,
  escolha: Escolha,
  lista: Lugares,
  quantas: Quantas,
  defeitos: Defeitos,
  falar: Falar,
  lendo: Lendo,
  numeros: Numeros,
  resultado: ResultadoDoTrabalho,
  recado: Recado,
};

function Trabalho({ id }) {
  const { loja, estado, agora } = usePagina();
  const r = estado.rascunhos.find((x) => x.id === id);
  const ctx = r && contextoDe(estado, r, { agora, online: navigator.onLine });
  useEffect(() => {
    if (!ctx) loja.irPara({ nome: "inicio" });
  }, [ctx, loja]);
  if (!ctx) return null;
  const crua = telaDoTrabalho(r, ctx);
  const tela = crua.progresso
    ? { ...crua, progresso: { ...crua.progresso, de: ctx.caminhao.apelido } }
    : crua;
  const props = { tela, tocar: loja.tocar };
  if (estado.terminando) return <Espera titulo="Conferindo..." />;
  // a mesma tela de uma pergunta para a outra: a câmera não fecha no meio
  if (tela.tipo === "olhar") return <Olhar key="olhar" {...props} />;
  if (tela.tipo === "foto") return <Foto key="foto" {...props} />;
  if (tela.tipo === "quadro") return <Quadro key="quadro" {...props} terminar={loja.terminar} />;
  const Tela = TELAS[tela.tipo];
  return <Tela key={tela.id} {...props} />;
}

/**
 * O botão voltar do aparelho faz o mesmo que a seta da tela. Cada toque gasta uma guarda do histórico, e sem guarda o
 * próximo fecha a página: com seta na tela ou trabalho aberto, sempre há uma. Devolve porVoltar(aoVoltar).
 */
function useBotaoVoltar(noTrabalho) {
  const seta = useRef(null);
  const preso = useRef(false); // no meio do trabalho, mesmo sem seta, o botão não fecha a página
  const guarda = useRef(false);
  const guardar = useCallback(() => {
    if (guarda.current || !(seta.current || preso.current)) return;
    window.history.pushState({ campo: true }, "");
    guarda.current = true;
  }, []);
  useEffect(() => {
    preso.current = noTrabalho;
    guardar();
  }, [noTrabalho, guardar]);
  useEffect(() => {
    const apertou = () => {
      guarda.current = false;
      const voltar = seta.current;
      guardar();
      voltar?.();
    };
    window.addEventListener("popstate", apertou);
    return () => window.removeEventListener("popstate", apertou);
  }, [guardar]);
  return useCallback(
    (aoVoltar) => {
      seta.current = aoVoltar ?? null;
      guardar();
    },
    [guardar]
  );
}

function useRelogio(loja) {
  const [agora, setAgora] = useState(() => new Date());
  useEffect(() => {
    const acordar = () => {
      if (document.hidden) return;
      setAgora(new Date());
      loja.acordar();
    };
    const relogio = setInterval(acordar, 60_000);
    document.addEventListener("visibilitychange", acordar);
    window.addEventListener("online", acordar);
    return () => {
      clearInterval(relogio);
      document.removeEventListener("visibilitychange", acordar);
      window.removeEventListener("online", acordar);
    };
  }, [loja]);
  return agora;
}

/** O pedido do Android para pôr o ícone na tela, guardado para a hora certa. */
function useInstalar(convite) {
  const [pedido, setPedido] = useState(convite?.pedido ?? null);
  useEffect(() => convite?.ouvir(setPedido), [convite]);
  return useMemo(
    () =>
      pedido &&
      (async () => {
        pedido.prompt();
        await pedido.userChoice.catch(() => null);
        setPedido(null);
      }),
    [pedido]
  );
}

/** `iphoneFora`: iPhone aberto pelo link, e não pelo ícone. Funciona igual; só o jeito de pôr o ícone é outro. */
export default function App({ loja, iphoneFora, instalador }) {
  const estado = useSyncExternalStore(loja.ouvir, loja.estado, loja.estado);
  const agora = useRelogio(loja);
  const instalar = useInstalar(instalador);
  const { rota } = estado;
  const porVoltar = useBotaoVoltar(rota.nome === "trabalho");
  const pagina = useMemo(
    () => ({ loja, estado, agora, porVoltar }),
    [loja, estado, agora, porVoltar]
  );
  const inicio = () => loja.irPara({ nome: "inicio" });
  // o ícone do iPhone não vê o que ficou no Safari: só oferece com tudo enviado
  const tudoEnviado = !estado.fila?.length && !estado.arquivos?.length && !estado.rascunhos?.length;
  const ensinar = iphoneFora && tudoEnviado ? () => loja.irPara({ nome: "icone_iphone" }) : null;

  const tela = () => {
    if (!estado.pronto) return <Espera titulo="Abrindo..." />;
    if (estado.cheio) return <Cheio />;
    if (rota.nome === "ler_codigo") return <LerCodigo aoLer={loja.abrirCodigo} aoVoltar={inicio} />;
    const vale = celularVale(estado);
    if (!vale && !linkDe(estado)) return <SemLink />;
    const parado = semCaminhoes(estado);
    if (parado && linkDe(estado) === estado.celular.link) return <Desligado />;
    if (!vale || parado || !pessoaDe(estado, agora)) return <Identificar key="entrada" />;
    if (rota.nome === "quem") return <Identificar key="quem" aoVoltar={inicio} />;
    if (rota.nome === "boas_vindas") return <BoasVindas instalar={instalar} />;
    if (rota.nome === "icone_iphone") return <EnsinarIphone aoVoltar={inicio} />;
    if (rota.nome === "trabalho") return <Trabalho id={rota.id} />;
    if (rota.nome === "resposta") return <Resposta rota={rota} />;
    if (!caminhaoAgora(estado, agora))
      return <Placa aoVoltar={() => loja.irPara({ nome: "quem" })} />;
    if (rota.nome === "caminhao") return <Placa aoVoltar={inicio} />;
    return <Inicio key={rota.recado ?? "inicio"} rota={rota} instalar={instalar ?? ensinar} />;
  };
  return <Pagina.Provider value={pagina}>{tela()}</Pagina.Provider>;
}

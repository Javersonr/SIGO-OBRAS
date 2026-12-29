/**
 * Janelas flutuantes (ex.: visualizador de anexos) ficam FORA das gavetas e
 * diálogos Radix. Sem isto, clicar nelas conta como "clique fora" e fecha a
 * gaveta/diálogo que está aberto por baixo.
 */
export const ATRIBUTO_JANELA_FLUTUANTE = "data-janela-flutuante";

export function dentroDeJanelaFlutuante(evento) {
  const alvo = evento?.target || evento?.detail?.originalEvent?.target;
  // avisos (toasts do sonner) também ficam fora das gavetas: clicar neles
  // (fechar, "Copiar mensagem") não pode fechar o formulário aberto
  return !!(
    alvo &&
    typeof alvo.closest === "function" &&
    alvo.closest(`[${ATRIBUTO_JANELA_FLUTUANTE}], [data-sonner-toaster]`)
  );
}

/** Envolve o handler do Radix: ignora interações vindas de janela flutuante. */
export function ignorarJanelaFlutuante(handler) {
  return (evento) => {
    if (dentroDeJanelaFlutuante(evento)) {
      evento.preventDefault();
      return;
    }
    handler?.(evento);
  };
}

/**
 * Para a lista desenhada fora da janela: sem isto, a trava de rolagem da janela engole a roda do rato e o dedo. A
 * lista precisa também de `pointer-events-auto`, porque a janela desliga o clique em tudo o que está fora dela.
 */
export const rolaForaDaJanela = {
  onWheel: (evento) => evento.stopPropagation(),
  onTouchMove: (evento) => evento.stopPropagation(),
};

/**
 * Estilo da lista de sugestões de um campo: embaixo dele ou, se embaixo faltar espaço e em cima houver mais, em cima.
 * O que o teclado do celular cobre não conta como espaço.
 *
 * @param {DOMRect} campo onde ele está na tela (getBoundingClientRect)
 */
export function lugarDaLista(campo, alturaMaxima, janela = window) {
  const FOLGA = 4;
  const { offsetTop = 0, height = janela.innerHeight } = janela.visualViewport ?? {};
  const emCima = campo.top - offsetTop - 2 * FOLGA;
  const embaixo = offsetTop + height - campo.bottom - 2 * FOLGA;
  const abreEmCima = embaixo < alturaMaxima && emCima > embaixo;
  return {
    position: "fixed",
    left: campo.left,
    width: campo.width,
    maxHeight: Math.min(alturaMaxima, abreEmCima ? emCima : embaixo),
    ...(abreEmCima
      ? { bottom: janela.innerHeight - campo.top + FOLGA }
      : { top: campo.bottom + FOLGA }),
  };
}

/**
 * Esc com janela flutuante aberta fecha SÓ a janela: ela marca o evento
 * (`fechouJanelaFlutuante`, antes do Radix, em captura na window) e aqui a
 * gaveta/diálogo de baixo ignora esse Esc — senão fecharia junto e a edição
 * em andamento se perderia.
 */
export function ignorarEscDaJanelaFlutuante(handler) {
  return (evento) => {
    if (evento?.fechouJanelaFlutuante) {
      evento.preventDefault();
      return;
    }
    handler?.(evento);
  };
}

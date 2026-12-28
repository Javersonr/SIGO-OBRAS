/**
 * O botão de voltar do celular fecha o que está aberto por cima, e não a página. Cada folha tem uma entrada no histórico,
 * e `folhas`, guardado nela, diz quantas há até ali. Devolve porNaPilha(voltar), que devolve como tirar.
 */
export function criarPilha(janela) {
  const abertas = []; // a última é a de cima
  let relogio;
  const entradas = () => janela.history.state?.folhas ?? 0;
  // só depois que a tela assenta: trocar uma folha por outra tira a primeira e põe a segunda de uma vez
  const acertar = () => {
    clearTimeout(relogio);
    relogio = setTimeout(() => {
      const sobram = entradas() - abertas.length;
      if (sobram > 0) janela.history.go(-sobram);
      for (let n = entradas() + 1; n <= abertas.length; n++)
        janela.history.pushState({ ...janela.history.state, folhas: n }, "");
    });
  };
  janela.addEventListener("popstate", () => {
    if (entradas() >= abertas.length) return;
    abertas.at(-1)();
    acertar(); // a que perguntou antes de sair continua aberta, e precisa da entrada de volta
  });
  return (voltar) => {
    abertas.push(voltar);
    acertar();
    return () => {
      abertas.splice(abertas.indexOf(voltar), 1);
      acertar();
    };
  };
}

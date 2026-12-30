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

const TOQUE_DUPLO_MS = 500;
const PARA_LER_MS = 1000; // ninguém lê o que acabou de aparecer e decide em menos que isso
const MESMO_LUGAR_PX = 40;
/**
 * Quem toca duas vezes: o segundo toque cai do lado de fora da folha que ainda está entrando, ou na seta da folha que ficou
 * embaixo, e fecharia o que a pessoa não quis fechar. `passou` diz se já dá para valer. Ou cai no botão que grava, ou na
 * marca que ela acabou de pôr, e para esses a espera é maior: a folha leva meio segundo para entrar, e ela ainda não leu.
 */
export function criarCalma(agora = () => performance.now()) {
  let quando = -Infinity;
  const passaram = (ms) => agora() - quando > ms;
  return {
    mudou: () => {
      quando = agora();
    },
    passou: () => passaram(TOQUE_DUPLO_MS),
    deuParaLer: () => passaram(PARA_LER_MS),
  };
}

/**
 * Quem toca duas vezes, e o que foi tocado já saiu debaixo do dedo: a folha abriu por cima, o botão sumiu, o pé cresceu.
 * O segundo toque cairia no que apareceu ali. `vale` diz se o toque vale; a hora é a dele, e não a de quando a tela o
 * atendeu, que num celular lento é bem depois. `rolou`: a pessoa fez a lista andar, e o que está ali foi ela que trouxe.
 * `apertou`: longe dali, é a barra de rolagem.
 */
export function criarDedo() {
  let antes; // o último toque que valeu
  const perto = ({ clientX, clientY }) =>
    Math.hypot(clientX - antes.x, clientY - antes.y) < MESMO_LUGAR_PX;
  const rolou = () => {
    antes = undefined;
  };
  return {
    rolou,
    apertou(e) {
      if (antes && !perto(e)) rolou();
    },
    vale(e) {
      const { target, clientX: x, clientY: y, timeStamp: quando, detail } = e;
      if (!detail) return true; // do teclado
      const logo = antes && quando - antes.quando < PARA_LER_MS && perto(e);
      if (logo && !antes.alvo.contains(target.ownerDocument.elementFromPoint(antes.x, antes.y)))
        return false;
      // a caixinha fica dentro do nome dela, e tocar em um ou no outro é a mesma coisa
      const alvo = target.closest("label") ?? target.closest("button, a, summary") ?? target;
      antes = { alvo, x, y, quando };
      return true;
    },
  };
}

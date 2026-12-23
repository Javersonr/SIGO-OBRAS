// O que o endereço ou o código (QR) lido pela câmera quer dizer.

const LINK = /^[0-9a-f]{32}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** { link, caminhao }: ?e= é o link da equipe; ?c= só escolhe o caminhão (QR colado nele). */
export function lerEndereco(texto) {
  const limpo = String(texto ?? "").trim();
  if (LINK.test(limpo)) return { link: limpo, caminhao: null };
  let busca;
  try {
    busca = new URL(limpo).searchParams;
  } catch {
    return { link: null, caminhao: null };
  }
  const link = busca.get("e") ?? "";
  const caminhao = busca.get("c") ?? "";
  return {
    link: LINK.test(link) ? link : null,
    caminhao: UUID.test(caminhao) ? caminhao.toLowerCase() : null,
  };
}

/**
 * No iPhone, o que a página guarda no Safari não aparece no ícone da tela inicial: fora do ícone, só ensina a pôr.
 * O iPad se apresenta como Mac, mas tem tela de toque.
 */
export const ehIphone = ({ userAgent = "", maxTouchPoints = 0 }) =>
  /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);

/** "Samsung SM-A145M, Android 14": para o escritório reconhecer o aparelho na lista. */
export function descreverAparelho({ userAgent = "", maxTouchPoints = 0 }) {
  if (ehIphone({ userAgent, maxTouchPoints })) {
    const versao = userAgent.match(/OS (\d+)[._]/)?.[1];
    return versao ? `iPhone, iOS ${versao}` : "iPhone";
  }
  const android = userAgent.match(/Android ([\d.]+)(?:; ([^;)]+))?/);
  if (!android) return "Computador";
  const modelo = android[2]?.replace(/ Build\/.*/, "").trim();
  return modelo && modelo !== "K" ? `${modelo}, Android ${android[1]}` : `Android ${android[1]}`;
}

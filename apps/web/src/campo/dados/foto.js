// Reduz a foto uma vez só e guarda os bytes: refazer o JPEG a cada envio mudaria o código que prova que é a mesma foto.
const LADO = 1600;
const COMUM = { teto: 500 * 1024, qualidades: [0.8, 0.65, 0.5, 0.35] };
// A etiqueta do laudo: letra miúda, que alguém vai ler na foto. Pesa mais, e ainda cabe no limite de 2 MB do envio.
const NITIDA = { teto: 900 * 1024, qualidades: [0.85, 0.75, 0.6] };

const paraBlob = (tela, qualidade) =>
  new Promise((certo, errado) =>
    tela.toBlob((b) => (b ? certo(b) : errado(new Error("foto vazia"))), "image/jpeg", qualidade)
  );

export async function resumo(bytes) {
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * `fonte`: vídeo, imagem ou bitmap. `lado`: o maior lado da foto que sai. `texto`: escrito numa faixa a mais, embaixo,
 * para não cobrir nada do que se fotografou. `nitida`: aperta menos a foto, para dar para ler o que está escrito nela.
 */
export async function reduzirFoto(
  fonte,
  largura,
  altura,
  lado = LADO,
  texto = null,
  nitida = false
) {
  const escala = Math.min(1, lado / Math.max(largura, altura));
  const tela = document.createElement("canvas");
  tela.width = Math.round(largura * escala);
  const alta = Math.round(altura * escala);
  const letra = Math.min(32, Math.round(tela.width / 28));
  tela.height = alta + (texto ? letra * 2 : 0);
  const pincel = tela.getContext("2d");
  pincel.drawImage(fonte, 0, 0, tela.width, alta);
  if (texto) {
    pincel.fillRect(0, alta, tela.width, letra * 2);
    pincel.fillStyle = "#fff";
    pincel.font = `600 ${letra}px sans-serif`;
    pincel.textBaseline = "middle";
    pincel.fillText(texto, letra / 2, alta + letra, tela.width - letra);
  }
  const { teto, qualidades } = nitida ? NITIDA : COMUM;
  let foto;
  for (const qualidade of qualidades) {
    foto = await paraBlob(tela, qualidade);
    if (foto.size <= teto) break;
  }
  const bytes = await foto.arrayBuffer();
  return { bytes, mime: "image/jpeg", sha256: await resumo(bytes) };
}

/** Nem todo iPhone aceita a opção; sem ela, os que não a conhecem já viram a foto sozinhos. */
const abrirImagem = (arquivo) =>
  createImageBitmap(arquivo, { imageOrientation: "from-image" }).catch(() =>
    createImageBitmap(arquivo)
  );

/** Foto que veio pronta: da câmera do aparelho (reserva, quando a da página não abre) ou escolhida no escritório. */
export async function reduzirArquivo(arquivo, lado = LADO, texto = null, nitida = false) {
  const imagem = await abrirImagem(arquivo);
  try {
    return await reduzirFoto(imagem, imagem.width, imagem.height, lado, texto, nitida);
  } finally {
    imagem.close();
  }
}

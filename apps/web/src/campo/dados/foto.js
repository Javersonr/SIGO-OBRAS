// Reduz a foto uma vez só e guarda os bytes: refazer o JPEG a cada envio mudaria o código que prova que é a mesma foto.
const LADO = 1600;
const TETO = 500 * 1024;

const paraBlob = (tela, qualidade) =>
  new Promise((certo, errado) =>
    tela.toBlob((b) => (b ? certo(b) : errado(new Error("foto vazia"))), "image/jpeg", qualidade)
  );

export async function resumo(bytes) {
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** `fonte`: vídeo, imagem ou bitmap. `lado`: o maior lado da foto que sai. */
export async function reduzirFoto(fonte, largura, altura, lado = LADO) {
  const escala = Math.min(1, lado / Math.max(largura, altura));
  const tela = document.createElement("canvas");
  tela.width = Math.round(largura * escala);
  tela.height = Math.round(altura * escala);
  tela.getContext("2d").drawImage(fonte, 0, 0, tela.width, tela.height);
  let foto;
  for (const qualidade of [0.8, 0.65, 0.5, 0.35]) {
    foto = await paraBlob(tela, qualidade);
    if (foto.size <= TETO) break;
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
export async function reduzirArquivo(arquivo, lado = LADO) {
  const imagem = await abrirImagem(arquivo);
  try {
    return await reduzirFoto(imagem, imagem.width, imagem.height, lado);
  } finally {
    imagem.close();
  }
}

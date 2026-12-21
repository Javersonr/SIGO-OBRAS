/**
 * paginas-publicas — páginas que não exigem a sessão do sistema principal.
 *
 * Fonte única para o Layout (que não pede login nelas) e para o tratamento da
 * sessão encerrada pelo servidor no sigoClient (que não age nelas): as duas
 * listas não podem divergir, senão um portal poderia ser levado ao login.
 */

// Páginas de fornecedor - NÃO requerem autenticação do sistema principal
export const PAGINAS_FORNECEDOR = ["FornecedorLogin", "AcessoFornecedor", "HistoricoCotacoes"];

// Outras páginas públicas
export const PAGINAS_PUBLICAS = [
  "ClientePortal",
  "PortalFuncionario",
  "ValidarCertificado",
  "ReciboPagamento",
  "AcessoNegado",
  "PrimeiroAcesso",
  "EntrarSistema",
  "Registro",
  "EsqueciSenha",
  "RedefinirSenha",
  // Sem menu/sidebar; a própria página exige o login (custom_auth)
  "TrocarSenha",
  "AutorizarConector",
  // Envio de arquivos do conector do Claude: abre só com o link, sem login (o custom_auth é por
  // aba, e o link quase sempre é aberto em aba nova ou no celular)
  "EnviarArquivos",
  "index",
  "Index",
];

/** Página inicial da rota "/" (mainPage de pages.config.js). */
const PAGINA_INICIAL = "EntrarSistema";

const TODAS = new Set([...PAGINAS_FORNECEDOR, ...PAGINAS_PUBLICAS].map((p) => p.toLowerCase()));

/** A página (nome do arquivo em pages/) é pública ou portal? Sem caixa, como a rota. */
export function ehPaginaPublica(nomePagina) {
  if (!nomePagina || typeof nomePagina !== "string") return false;
  return TODAS.has(nomePagina.toLowerCase());
}

/** Nome da página a partir do caminho da URL (rota = /<NomeDoArquivo>; "/" = login). */
export function paginaDoCaminho(caminho) {
  const trecho = String(caminho ?? "")
    .split("/")
    .filter(Boolean)[0];
  if (!trecho) return PAGINA_INICIAL;
  try {
    return decodeURIComponent(trecho);
  } catch {
    return trecho;
  }
}

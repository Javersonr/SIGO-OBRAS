// Ajudantes SÓ de teste (não é *.test.ts, o glob dos testes não o executa). Dados inventados.

function dvCpf(base: string): number {
  let soma = 0;
  for (let i = 0; i < base.length; i++) soma += Number(base[i]) * (base.length + 1 - i);
  const r = (soma * 10) % 11;
  return r === 10 ? 0 : r;
}

/** CPF com DV válido a partir de 9 dígitos. */
export function gerarCpf(base9: string): string {
  const d1 = dvCpf(base9);
  const d2 = dvCpf(base9 + d1);
  return base9 + d1 + d2;
}

function dvCnpj(base: string): number {
  const pesos =
    base.length === 12
      ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
      : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  let soma = 0;
  for (let i = 0; i < base.length; i++) soma += Number(base[i]) * pesos[i];
  const r = soma % 11;
  return r < 2 ? 0 : 11 - r;
}

/** CNPJ com DV válido a partir de 12 dígitos. */
export function gerarCnpj(base12: string): string {
  const d1 = dvCnpj(base12);
  const d2 = dvCnpj(base12 + d1);
  return base12 + d1 + d2;
}

export function formatarCpfTeste(c: string): string {
  return `${c.slice(0, 3)}.${c.slice(3, 6)}.${c.slice(6, 9)}-${c.slice(9)}`;
}
export function formatarCnpjTeste(c: string): string {
  return `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12)}`;
}

export const PIX_EXEMPLO =
  "00020126400014br.gov.bcb.pix0118pix@exemplo.com.br52040000530398654071250.005802BR5918FORNECEDOR EXEMPLO6006CIDADE62070503***63047E78";
export const LINHA_BANCARIA = "00190.00009 01234.567897 01234.567897 5 16560000125000";
export const LINHA_ARRECADACAO = "81640000003-9 59900001202-2 61210000000-1 00000000001-8";

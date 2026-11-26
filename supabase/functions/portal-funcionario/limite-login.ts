/**
 * Limite de tentativas do login do Portal do Funcionário (Lote 3, E4, achado D-05). Puro: o `index.ts` só passa o IP
 * e o CPF a `consumirTentativa` (`_shared/limite-tentativas.ts`), que consome ANTES de conferir a senha.
 *
 * Antes, o teto era por CPF (8) e a credencial trancava na 5ª senha errada: quem soubesse o CPF de alguém trancava o
 * acesso dela quando quisesse. Agora o freio de cada janela é do limitador, por quem tenta:
 *   - `par` (CPF + a rede de onde veio), 8: o terceiro que erra a senha de alguém tranca só o par dele;
 *   - `ip`, 30: a mesma rede não varre muitos CPFs;
 *   - `conta` (CPF), 50, que só DEVOLVE a tentativa no acerto: teto do CPF somando todas as redes, contra quem gira
 *     endereços. O acerto da dona não zera o que os outros gastaram.
 *
 * Resíduo assumido: quem tiver muitos endereços diferentes (7 redes ou mais na janela: 7 × 8 > 50) ainda alcança o
 * teto da conta e deixa o CPF sem entrar até a janela virar. É o preço de ter um teto por conta contra a força bruta
 * distribuída. De um endereço só não dá: com "par" na lista, `consumirTentativa` consome em duas fases e o pedido
 * barrado no par não soma na conta.
 */

import type { Limite } from "../_shared/limite-tentativas.ts";

export const JANELA_LOGIN_SEG = 15 * 60;
export const MAX_LOGIN_POR_IP = 30;
export const MAX_LOGIN_POR_PAR = 8;
export const MAX_LOGIN_POR_CONTA = 50;

/** Os limites do login: IP normalizado (ou null, que não limita por IP) e o usuário já normalizado (CPF). */
export function limitesDoLogin(ip: string | null, usuario: string): Limite[] {
  return [
    { tipo: "ip", valor: ip, max: MAX_LOGIN_POR_IP },
    { tipo: "par", valor: usuario, max: MAX_LOGIN_POR_PAR },
    { tipo: "conta", valor: usuario, max: MAX_LOGIN_POR_CONTA, aoAcertar: "devolver" },
  ];
}

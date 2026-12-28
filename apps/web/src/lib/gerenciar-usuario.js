/**
 * O motivo que o servidor deu para não fazer o pedido. null = ele nem respondeu: no lugar do motivo vem o texto da
 * biblioteca do Supabase, em inglês.
 */
export const motivoDoServidor = (resposta) =>
  /edge function/i.test(resposta?.error ?? "") ? null : resposta?.error || null;

/**
 * Manda um pedido à função gerenciar-usuario. Quando o servidor pede confirmação (o e-mail era de outra pessoa ou é
 * usado em outra empresa, o nome virou o de outra pessoa), mostra a pergunta dele e só repete o pedido com o sim.
 *
 * @param chamar    pedido → resposta da função (`{ success, codigo?, error?, ... }`)
 * @param perguntar texto → true para continuar
 * @returns a resposta final, ou null se a pessoa desistiu
 */
export async function enviarPedidoDeUsuario(chamar, pedido, perguntar) {
  const resposta = await chamar(pedido);
  if (resposta?.codigo !== "CONFIRMAR") return resposta;
  return perguntar(resposta.error) ? chamar({ ...pedido, confirmar: true }) : null;
}

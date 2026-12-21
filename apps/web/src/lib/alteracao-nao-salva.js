/**
 * O formulário mudou desde que abriu?
 *
 * "Marcar como Pago", "Marcar como Pendente", "Duplicar" e "Desfazer Conciliação" agem sobre a
 * despesa GRAVADA e fecham o formulário: quem trocava conta, categoria ou centro de custo e clicava
 * num deles perdia a troca sem aviso (e o pagamento saía da conta antiga).
 */

const texto = (v) => (v == null ? "" : String(v));

export function formularioAlterado(aoAbrir, atual) {
  const antes = aoAbrir || {};
  const depois = atual || {};
  const campos = new Set([...Object.keys(antes), ...Object.keys(depois)]);
  for (const campo of campos) {
    if (texto(antes[campo]) === texto(depois[campo])) continue;
    // reescolher o mesmo item preenche `<x>_nome` que o formulário não trazia: não é alteração
    if (campo.endsWith("_nome")) {
      const id = campo.replace(/_nome$/, "_id");
      if (texto(depois[id]) && texto(antes[id]) === texto(depois[id])) continue;
    }
    return true;
  }
  return false;
}

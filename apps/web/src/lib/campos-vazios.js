/** Campo vazio da tela vira nulo: o banco recusa "" em código e data, e recusa junto a linha inteira. */
export const vazioENulo = (dados) =>
  Object.fromEntries(
    Object.entries(dados).map(([campo, valor]) => [campo, valor === "" ? null : valor])
  );

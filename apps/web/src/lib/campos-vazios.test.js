import { expect, it } from "vitest";
import { vazioENulo } from "./campos-vazios";

it("troca vazio por nulo e não mexe em zero, falso e texto", () => {
  expect(vazioENulo({ projeto_id: "", quantidade: 0, ativo: false, marca: "Gedore" })).toEqual({
    projeto_id: null,
    quantidade: 0,
    ativo: false,
    marca: "Gedore",
  });
});

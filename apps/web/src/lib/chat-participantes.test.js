import { describe, expect, it } from "vitest";
import { participaDoCanal, quemParticipa } from "./chat-participantes";

const ANA = { id: "conta-ana", email: "ana@exemplo.com", full_name: "Ana Melo" };
const BIA = { id: "conta-bia", email: "bia@exemplo.com", full_name: "Bia Reis" };
const CAIO = { id: "conta-caio", email: "caio@exemplo.com", full_name: "Caio Sá" };
// o id da pessoa na lista é o do vínculo, diferente do id da conta de quem entrou
const PESSOAS = [
  { id: "v-ana", usuario_email: "ana@exemplo.com", nome_completo: "Ana Melo" },
  { id: "v-bia", usuario_email: "bia@exemplo.com", nome_completo: "Bia Reis" },
  { id: "v-caio", usuario_email: "caio@exemplo.com", nome_completo: null },
];

describe("quemParticipa", () => {
  it("quem cria entra sempre, com as pessoas escolhidas", () => {
    expect(quemParticipa(ANA, PESSOAS, ["v-bia"])).toEqual({
      participantes: ["conta-ana", "v-bia"],
      participantes_emails: ["ana@exemplo.com", "bia@exemplo.com"],
      nomes: ["Ana Melo", "Bia Reis"],
    });
  });

  it("sem nome, a pessoa aparece pelo e-mail; escolher a si mesmo não repete", () => {
    expect(quemParticipa(ANA, PESSOAS, ["v-ana", "v-caio"])).toEqual({
      participantes: ["conta-ana", "v-caio"],
      participantes_emails: ["ana@exemplo.com", "caio@exemplo.com"],
      nomes: ["Ana Melo", "caio@exemplo.com"],
    });
  });
});

describe("participaDoCanal", () => {
  const { participantes, participantes_emails } = quemParticipa(ANA, PESSOAS, ["v-bia"]);
  const direto = { tipo: "Direto", participantes, participantes_emails };

  it("quem criou e quem foi escolhido veem o canal; os outros não", () => {
    expect(participaDoCanal(direto, ANA, PESSOAS)).toBe(true);
    expect(participaDoCanal(direto, BIA, PESSOAS)).toBe(true);
    expect(participaDoCanal(direto, CAIO, PESSOAS)).toBe(false);
  });

  it("vale pelo vínculo quando o e-mail da pessoa mudou depois", () => {
    const pessoas = [{ id: "v-bia", usuario_email: "bia.nova@exemplo.com" }];
    const bia = { ...BIA, email: "bia.nova@exemplo.com" };
    expect(participaDoCanal(direto, bia, pessoas)).toBe(true);
  });

  it("o canal antigo, com a lista em texto e sem e-mails, segue aparecendo para quem criou", () => {
    const antigo = { tipo: "Projeto", participantes: '["conta-ana"]' };
    expect(participaDoCanal(antigo, ANA, PESSOAS)).toBe(true);
    expect(participaDoCanal(antigo, BIA, PESSOAS)).toBe(false);
  });

  it("canal geral é de todos; lista estragada não quebra a tela", () => {
    expect(participaDoCanal({ tipo: "Geral", participantes: null }, CAIO, [])).toBe(true);
    expect(participaDoCanal({ tipo: "Projeto", participantes: "{}" }, CAIO, [])).toBe(false);
  });
});

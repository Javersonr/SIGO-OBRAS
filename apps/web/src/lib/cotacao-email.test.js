import { describe, expect, it } from "vitest";
import { linkDoEmail } from "./cotacao-email";

const HOJE = new Date(2026, 11, 28, 15); // 28/12/2026
const dados = {
  cotacao: { numero: "COT-0012", projeto_nome: "Praça & Quadra", data_limite: "2027-01-20" },
  fornecedor: { fornecedor_nome: "Elétrica Exemplo", fornecedor_email: " vendas@exemplo.com.br " },
  link: "https://exemplo.com.br/PortalCotacao?token=a1&f=2#itens",
  empresa: "Construtora Exemplo",
};
const abrir = (mudanca) => {
  const url = linkDoEmail({ ...dados, ...mudanca }, HOJE);
  const [endereco, consulta] = url.split("?");
  const campos = Object.fromEntries(
    consulta.split("&").map((c) => c.split("=").map(decodeURIComponent))
  );
  return { url, endereco, ...campos };
};

describe("linkDoEmail", () => {
  it("abre o e-mail do fornecedor já escrito, com o link inteiro", () => {
    const { endereco, subject, body } = abrir();
    expect(endereco).toBe("mailto:vendas@exemplo.com.br");
    expect(subject).toBe("Cotação COT-0012 - Construtora Exemplo");
    expect(body.split("\r\n")).toEqual([
      "Olá Elétrica Exemplo,",
      "",
      "Você foi convidado a participar da cotação COT-0012.",
      "",
      "Projeto: Praça & Quadra",
      "Prazo para resposta: 20/01/2027",
      "",
      "Clique para acessar a cotação:",
      dados.link,
      "",
      "Atenciosamente,",
      "Construtora Exemplo",
    ]);
  });

  it("lembrete diz que é lembrete e avisa quando o prazo está no fim", () => {
    const lembrete = (data_limite) =>
      abrir({ lembrete: true, cotacao: { numero: "COT-0012", data_limite } });
    const { subject, body } = lembrete("2026-12-28");
    expect(subject).toBe("LEMBRETE - Cotação COT-0012 - Construtora Exemplo");
    expect(body).toContain("LEMBRETE sobre a cotação COT-0012, que ainda aguarda sua resposta.");
    expect(body).toContain("28/12/2026 (último dia!)");
    expect(lembrete("2026-12-29").body).toContain("29/12/2026 (falta 1 dia!)");
    expect(lembrete("2026-12-31").body).toContain("31/12/2026 (faltam 3 dias!)");
    expect(lembrete("2026-12-27").body).toContain("Prazo para resposta: 27/12/2026\r\n");
  });

  it("sem obra nem prazo, as linhas somem", () => {
    const { body } = abrir({ cotacao: { numero: "COT-0012" } });
    expect(body).not.toMatch(/Projeto|Prazo|undefined|null/);
  });

  it("endereço do cadastro não consegue pôr outro destinatário", () => {
    const { url } = abrir({
      fornecedor: { fornecedor_nome: "X", fornecedor_email: "a@b.com?bcc=c@d.com" },
    });
    expect(url).toMatch(/^mailto:a@b\.com%3Fbcc%3Dc@d\.com\?subject=/);
  });
});

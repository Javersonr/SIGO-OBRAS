import { readFileSync, readdirSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import Desenho, { NOMES } from "./Desenho";

const MIGRACOES = new URL("../../../../../supabase/migrations/", import.meta.url);
const CAMPO = new URL("../", import.meta.url);

/** As versões do modelo nas migrações: cada uma traz os itens entre $json$. */
const versoes = readdirSync(MIGRACOES)
  .filter((arquivo) => arquivo >= "0196" && arquivo.endsWith(".sql"))
  .sort()
  .flatMap((arquivo) =>
    readFileSync(new URL(arquivo, MIGRACOES), "utf8")
      .split("insert into public.cam_checklist_modelo")
      .slice(1)
  )
  .map((sql) => JSON.parse(sql.split("$json$")[1]).map((i) => i.chave));

/** Os dos guias do mês, na 0199: um por item que a pessoa responde e um por lugar. */
const sqlDosGuias = readFileSync(new URL("0199_campo_guias.sql", MIGRACOES), "utf8");
const dosGuias = ["$lugares$", "$json$"]
  .flatMap((marca) => JSON.parse(sqlDosGuias.split(marca)[1]))
  .flatMap((i) => [i.desenho, ...(i.qual?.opcoes ?? []).map((o) => o.item)])
  .filter(Boolean);

/** Os nomes escritos no código das telas: desenho: "x", desenho="x" e <Desenho nome="x" />. */
const nasTelas = readdirSync(CAMPO, { recursive: true })
  .filter((arquivo) => /\.jsx?$/.test(arquivo) && !/^desenhos|test/.test(arquivo))
  .map((arquivo) => readFileSync(new URL(arquivo, CAMPO), "utf8"))
  .flatMap((codigo) => [...codigo.matchAll(/(?:\bdesenho(?:: |=)|<Desenho nome=)"([^"]+)"/g)])
  .map(([, nome]) => nome);

const DAS_TELAS = [
  "inicio:caminhao",
  "inicio:munck",
  "inicio:ferramentas",
  "inicio:minhas",
  "inicio:laudos",
  "laudo:etiqueta",
  "laudo:certificado",
  "inicio:guia",
  "inicio:defeito",
  "instalar:android",
  "instalar:iphone1",
  "instalar:iphone2",
  "instalar:pronto",
  "outra_coisa",
  "ferramenta:falta",
  "ferramenta:manutencao",
  "ferramenta:outra",
  "ferramenta:quebrou",
  "ferramenta:venceu",
  "noite_chuva",
  "km",
  "abasteceu",
  "comprovante",
  "sem_comprovante",
  "encheu",
  "escuro",
  "longe",
  "sem_camera",
  "nao_tem",
  "ligou",
];

const semDesenho = (nomes) => nomes.filter((nome) => !NOMES.includes(nome));

const svg = (props) => renderToStaticMarkup(createElement(Desenho, props));

describe("desenhos do campo", () => {
  it("todo item do modelo tem desenho", () => {
    expect(versoes[0]).toHaveLength(26);
    for (const itens of versoes) expect(semDesenho(itens)).toEqual([]);
  });

  it("todo item e todo lugar dos guias do mês tem desenho", () => {
    expect(dosGuias.length).toBeGreaterThan(83);
    expect(semDesenho(dosGuias)).toEqual([]);
  });

  it("nenhuma tela pede desenho que não existe", () => {
    expect(nasTelas).toContain("inicio:caminhao"); // a busca ainda acha os nomes
    expect(semDesenho(nasTelas)).toEqual([]);
  });

  it("as outras telas têm os desenhos delas, e não sobra nome sem uso", () => {
    const usados = new Set([...versoes.flat(), ...dosGuias, ...DAS_TELAS]);
    expect([...NOMES].sort()).toEqual([...usados].sort());
  });

  it("nome desconhecido vira outra coisa", () => {
    for (const nome of ["item_novo", "constructor", undefined]) {
      expect(svg({ nome })).toBe(svg({ nome: "outra_coisa" }));
    }
  });

  it("com título é imagem com nome; sem título, o leitor de tela pula", () => {
    const com = svg({ nome: "estepe", titulo: "Estepe", className: "w-full" });
    expect(com).toContain('role="img"');
    expect(com).toContain("<title>Estepe</title>");
    expect(com).toContain('class="w-full"');
    expect(com).not.toContain("aria-hidden");
    const sem = svg({ nome: "estepe" });
    expect(sem).toContain('aria-hidden="true"');
    expect(sem).not.toMatch(/role=|<title>/);
  });

  it.each(NOMES)(
    "%s: só traço e cor da paleta, com a parte que é para olhar em amarelo",
    (nome) => {
      const s = svg({ nome });
      expect(s).toContain('viewBox="0 0 240 180"');
      expect(s).toContain("#facc15");
      expect(s).not.toMatch(
        /NaN|undefined|\sid=|<(image|text|style|filter|linearGradient|use)\b|url\(/
      );
      const cores = new Set(s.match(/(?<=(?:fill|stroke)=")[^"]+/g));
      for (const cor of ["none", "#0f172a", "#e2e8f0", "#cbd5e1", "#94a3b8", "#fff", "#facc15"]) {
        cores.delete(cor);
      }
      expect([...cores]).toEqual([]);
    }
  );

  it("cabem em 32 KB comprimidos, já contando os comentários", () => {
    const pasta = new URL("./", import.meta.url);
    const fontes = readdirSync(pasta).filter((arquivo) => arquivo.endsWith(".jsx"));
    const tudo = fontes.map((arquivo) => readFileSync(new URL(arquivo, pasta), "utf8")).join("");
    expect(gzipSync(tudo).length).toBeLessThan(32 * 1024);
  });

  it("o lado do motorista aponta para a esquerda, e o do passageiro é o espelho", () => {
    const VIRADO = 'transform="matrix(-1 0 0 1 240 0)"';
    for (const nome of ["lado_motorista", "pneu_frente_motorista", "pneus_tras_motorista"]) {
      expect(svg({ nome })).not.toContain(VIRADO);
    }
    for (const nome of ["lado_passageiro", "pneus_tras_passageiro", "pneu_frente_passageiro"]) {
      expect(svg({ nome })).toContain(VIRADO);
    }
  });
});

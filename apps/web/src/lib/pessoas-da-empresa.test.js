import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { rpc, filter } = vi.hoisted(() => ({ rpc: vi.fn(), filter: vi.fn() }));
vi.mock("@/api/sigoClient", () => ({
  supabase: { rpc },
  sigo: { entities: { UsuarioEmpresa: { filter } } },
}));

import { pessoasDaEmpresa } from "./pessoas-da-empresa";

const PESSOAS = [
  { id: "v1", usuario_email: "ana@exemplo.com", nome_completo: "Ana Melo", perfil: "Admin" },
  { id: "v2", usuario_email: "bia@exemplo.com", nome_completo: null, perfil: "Gestor" },
];

beforeEach(() => {
  rpc.mockReset();
  filter.mockReset();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("pessoasDaEmpresa", () => {
  it("pede ao banco as pessoas da empresa e devolve a lista como veio", async () => {
    rpc.mockResolvedValue({ data: PESSOAS, error: null });
    expect(await pessoasDaEmpresa("e1")).toEqual(PESSOAS);
    expect(rpc).toHaveBeenCalledWith("pessoas_da_empresa", { p_empresa_id: "e1" });
    expect(filter).not.toHaveBeenCalled();
  });

  it("sem ninguém devolve lista vazia, nunca nulo", async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    expect(await pessoasDaEmpresa("e1")).toEqual([]);
  });

  it("se a função falhar, a tela segue com o cadastro da própria pessoa (o filtro Meus precisa dele)", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "não existe" } });
    filter.mockResolvedValue([PESSOAS[1]]);
    expect(await pessoasDaEmpresa("e1")).toEqual([PESSOAS[1]]);
    expect(filter).toHaveBeenCalledWith({ empresa_id: "e1", ativo: true });
  });
});

// A tabela usuario_empresa devolve a cada um só o próprio cadastro (0115): quem lê colegas direto dela mostra só a
// própria pessoa, e ninguém percebe porque o super admin vê todos.
describe("ninguém lista colegas direto da tabela", () => {
  const PODEM = {
    "Layout.jsx": "os vínculos de quem entrou",
    "components/MeuPerfilSheet.jsx": "o próprio cadastro",
    "components/oportunidades/OportunidadeDetalhe.jsx": "as outras empresas de quem entrou",
    "components/saas/GruposEmpresariaisTab.jsx": "tela do super admin",
    "lib/pessoas-da-empresa.js": "a reserva, quando a função falha",
  };
  const RAIZ = path.resolve(import.meta.dirname, "..");
  const leem = fs
    .readdirSync(RAIZ, { recursive: true })
    .map((arquivo) => String(arquivo).replaceAll("\\", "/"))
    .filter((arquivo) => /\.jsx?$/.test(arquivo) && !/\.test\.jsx?$/.test(arquivo))
    .filter((arquivo) =>
      /UsuarioEmpresa\s*\.\s*(filter|list)\(/.test(
        fs.readFileSync(path.join(RAIZ, arquivo), "utf8")
      )
    );

  it("só leem a tabela os lugares que querem o próprio cadastro, ou a tela do super admin", () => {
    expect(leem.sort()).toEqual(Object.keys(PODEM).sort());
  });
});

/**
 * A trava da oportunidade que já virou obra (spec 2026-12-21 §E). O envio por link (registrar_arquivos e a página)
 * não passa por aqui: a mesma conferência está no `registrarEnvio` (envio.ts). No "Ganho", a tela leva o orçamento, os arquivos e
 * o histórico para a obra NAQUELE instante; o que o conector grava depois fica na oportunidade arquivada e nunca
 * chega à obra, sem ninguém perceber. Por isso toda ferramenta que grava numa oportunidade recusa, diz qual é a obra
 * e só grava se o usuário confirmar.
 *
 * Um embrulho só, aplicado a todas em ferramentas.ts: ferramenta nova que grave com `oportunidade_id` já nasce
 * travada, sem depender de alguém lembrar. Puro (importável no Node).
 */
import { uuidOuNull } from "../_shared/conector/entrada.ts";
import { LINK_PROJETOS } from "../_shared/conector/recurso.ts";
import { falha, type Ferramenta } from "./registro.ts";

/** Grava e recebe `oportunidade_id`: é a esta que a trava se aplica. */
export const gravaEmOportunidade = ({ def }: Ferramenta): boolean =>
  !def.annotations.readOnlyHint &&
  "oportunidade_id" in ((def.inputSchema.properties ?? {}) as Record<string, unknown>);

/** A ferramenta com a trava e o parâmetro `confirmar_ganha`; a que não grava em oportunidade volta como veio. */
export function comTravaDeObra(f: Ferramenta): Ferramenta {
  if (!gravaEmOportunidade(f)) return f;
  return {
    def: {
      ...f.def,
      inputSchema: {
        ...f.def.inputSchema,
        properties: {
          ...(f.def.inputSchema.properties as Record<string, unknown>),
          confirmar_ganha: {
            type: "boolean",
            description:
              "true só depois de a resposta ja_virou_obra e de o usuário confirmar que quer gravar mesmo assim na oportunidade",
          },
        },
      },
    },
    async executar(args, deps) {
      const { confirmar_ganha, ...resto } = args;
      const id = uuidOuNull(args.oportunidade_id);
      // a consulta é presa à empresa da chave: oportunidade de outra empresa segue para o "não encontrada" da ferramenta
      const obra = id && confirmar_ganha !== true ? await deps.db.obraDaOportunidade(id) : null;
      if (obra) {
        return falha(
          `Nada foi gravado: esta oportunidade já virou a obra "${obra.nome}". O que for gravado aqui NÃO aparece na obra. Avise o usuário: o normal é fazer a mudança na obra, no SIGO. Se ele quiser gravar na oportunidade mesmo assim, chame de novo com confirmar_ganha: true.`,
          "ja_virou_obra",
          { obra: { nome: obra.nome, status: obra.status_nome, link: LINK_PROJETOS } },
          id
        );
      }
      return f.executar(resto, deps);
    },
  };
}

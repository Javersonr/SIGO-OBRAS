/**
 * O que cada porta do conector mostra (portas em _shared/conector/porta.ts). O servidor, os dados, as
 * permissões e a auditoria são os mesmos; muda só o jeito de receber um arquivo da conversa:
 *
 *   direta     anexar_arquivo_do_chat (base64): o Claude não manda arquivo para conector adicionado
 *              pelo endereço;
 *   diretorio  enviar_arquivo (extensão de arquivos do protocolo), quando ligado para a conta. O
 *              diretório da Anthropic pede que arquivo do usuário venha por ela, não por texto.
 */
import type { PromptDef, ServidorMcp } from "../_shared/mcp/protocolo.ts";
import type { envioDiretoLigado } from "../_shared/conector/envio-direto.ts";
import type { Porta } from "../_shared/conector/porta.ts";
import { ENVIAR_ARQUIVO } from "./ferramenta-enviar-arquivo.ts";
import { FERRAMENTAS, instrucoesDaPorta, PROMPTS } from "./ferramentas.ts";
import type { Ferramenta } from "./registro.ts";
import { comTravaDeObra } from "./trava-obra.ts";

export interface Catalogo {
  ferramentas: Ferramenta[];
  instrucoes: string;
  prompts: PromptDef[];
}

/** A mesma trava da oportunidade que já virou obra que ferramentas.ts aplica às demais. */
const ENVIAR_ARQUIVO_TRAVADO = comTravaDeObra(ENVIAR_ARQUIVO);

export function catalogoDaPorta(porta: Porta, envioDireto: boolean): Catalogo {
  return {
    ferramentas:
      porta === "direta"
        ? FERRAMENTAS
        : FERRAMENTAS.flatMap((f) => {
            if (f.def.name !== "anexar_arquivo_do_chat") return [f];
            return envioDireto ? [ENVIAR_ARQUIVO_TRAVADO] : [];
          }),
    // não muda com o envio direto: o server/discover responde igual para todas as contas
    instrucoes: instrucoesDaPorta(porta),
    prompts: PROMPTS,
  };
}

const INFO = { name: "sigo-obras", title: "SIGO Obras", version: "1.0.0" };

/** O servidor MCP de uma porta para uma conta (`envio` = envioDiretoLigado); quem executa é `chamarTool`. */
export function servidorDaPorta(
  porta: Porta,
  envio: ReturnType<typeof envioDiretoLigado>,
  chamarTool: (catalogo: Catalogo) => ServidorMcp["chamarTool"]
): ServidorMcp {
  const catalogo = catalogoDaPorta(porta, envio.paraEstaConta);
  const doDiretorio = porta === "diretorio";
  return {
    info: INFO,
    instructions: catalogo.instrucoes,
    tools: catalogo.ferramentas.map((f) => f.def),
    prompts: catalogo.prompts,
    recebeArquivos: doDiretorio && envio.anuncia,
    listaPorConta: doDiretorio && envio.porConta,
    chamarTool: chamarTool(catalogo),
  };
}

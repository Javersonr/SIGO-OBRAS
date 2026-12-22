/**
 * O que cada porta do conector mostra (portas em _shared/conector/porta.ts). O servidor, os dados, as
 * permissões e a auditoria são os mesmos; muda só o jeito de receber um arquivo da conversa:
 *
 *   direta     anexar_arquivo_do_chat (base64): o Claude não manda arquivo para conector adicionado
 *              pelo endereço;
 *   diretorio  enviar_arquivo (extensão de arquivos do protocolo), quando ligado para a conta. O
 *              diretório da Anthropic pede que arquivo do usuário venha por ela, não por texto.
 */
import type { PromptDef } from "../_shared/mcp/protocolo.ts";
import type { Porta } from "../_shared/conector/porta.ts";
import { ENVIAR_ARQUIVO } from "./ferramenta-enviar-arquivo.ts";
import { FERRAMENTAS, INSTRUCOES, montarInstrucoes, PROMPTS } from "./ferramentas.ts";
import { instrucoesArquivosDiretorio } from "./ferramentas-arquivos.ts";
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
  if (porta === "direta") {
    return { ferramentas: FERRAMENTAS, instrucoes: INSTRUCOES, prompts: PROMPTS };
  }
  return {
    ferramentas: FERRAMENTAS.flatMap((f) => {
      if (f.def.name !== "anexar_arquivo_do_chat") return [f];
      return envioDireto ? [ENVIAR_ARQUIVO_TRAVADO] : [];
    }),
    instrucoes: montarInstrucoes(instrucoesArquivosDiretorio(envioDireto)),
    prompts: PROMPTS,
  };
}

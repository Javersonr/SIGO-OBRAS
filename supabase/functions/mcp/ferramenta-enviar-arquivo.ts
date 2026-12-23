/**
 * enviar_arquivo: recebe direto da conversa um PDF ou .xlsx (extensão MCP de arquivos; regras em
 * _shared/conector/envio-direto.ts). Só existe no catálogo do diretório da Anthropic (catalogo.ts):
 * o Claude não manda arquivo para conector adicionado pelo endereço.
 *
 *   1ª chamada: confere o pedido e a oportunidade, cria um link de envio com a marca do pedido e
 *     devolve o alvo do upload (URL assinada do Storage, de escrita única). Nada é anexado.
 *   A Anthropic manda os bytes para o Storage.
 *   2ª chamada (mesmo pedido + requestState): confere o link, o pedido, o tamanho e o SHA-256, e
 *     registra pela mesma rotina do link de envio (uso único e atômico).
 */
import { linkOportunidade, URL_SITE } from "../_shared/conector/recurso.ts";
import { uuidOuNull } from "../_shared/conector/entrada.ts";
import { baixarObjeto, ErroArquivo } from "../_shared/conector/arquivo-servidor.ts";
import {
  impressaoDoPedido,
  lerPedidoEnvioDireto,
  marcaDoEnvioDireto,
  SCHEMA_ARQUIVO,
  sha256Base64url,
  type PedidoEnvioDireto,
} from "../_shared/conector/envio-direto.ts";
import {
  BUCKET_DO_ALVO,
  CATEGORIAS_EDITAL,
  LIMITE_BYTES,
  MIME_DO_TIPO,
  situacaoDoLink,
  VALIDADE_LINK_MS,
} from "../_shared/conector/envio-regras.ts";
import {
  arquivosDoLink,
  criarLinkEnvio,
  ErroEnvio,
  registrarEnvio,
} from "../_shared/conector/envio.ts";
import { naUrlPublica } from "../_shared/conector/porta.ts";
import { assistenteDo } from "./ferramentas-comum.ts";
import {
  falha,
  naoEncontrado,
  sucesso,
  type DepsFerramenta,
  type Ferramenta,
  type ResultadoFerramenta,
} from "./registro.ts";

const NOME = "enviar_arquivo";
/** O estado vale um pouco mais que a URL de upload (2 h), que nasce logo depois dele: a extensão pede essa ordem. */
const VALIDADE_ESTADO_MS = VALIDADE_LINK_MS + 5 * 60_000;

const erroProtocolo = (
  tipo: "sem_envio" | "estado_invalido",
  texto: string,
  alvo: string | null
): ResultadoFerramenta => ({
  resultado: { content: [{ type: "text", text: texto }], isError: true, erroProtocolo: tipo },
  alvo,
  motivo: tipo,
});

/** Um texto só para estado inexistente, de outra conexão, vencido, usado ou com pedido diferente. */
const estadoInvalido = (alvo: string | null) =>
  erroProtocolo("estado_invalido", "requestState inválido, vencido ou já usado", alvo);

async function pedirArquivo(
  p: PedidoEnvioDireto,
  args: Record<string, unknown>,
  deps: DepsFerramenta
): Promise<ResultadoFerramenta> {
  if (!deps.chamada?.enviaArquivo) {
    return erroProtocolo(
      "sem_envio",
      "Este aplicativo não envia arquivos para conectores; nada foi anexado. Use gerar_link_envio.",
      p.alvoId
    );
  }
  let link: Awaited<ReturnType<typeof criarLinkEnvio>>;
  try {
    link = await criarLinkEnvio(deps.db, deps.storage, {
      autorizacaoId: deps.ctx.autorizacaoId,
      usuarioCustomId: deps.ctx.usuario.id,
      alvo: p.alvo,
      alvoId: p.alvoId,
      arquivos: [
        {
          ...p.arquivo,
          envio_direto: {
            pedido: await impressaoDoPedido(NOME, args),
            tamanho: p.tamanho,
            sha256: p.sha256,
          },
        },
      ],
      agora: deps.agora,
      validadeMs: VALIDADE_ESTADO_MS,
    });
  } catch (e) {
    if (e instanceof ErroEnvio && e.codigo === "alvo_nao_encontrado")
      return naoEncontrado(p.alvo, p.alvoId);
    throw e;
  }
  return {
    resultado: {
      content: [],
      pedidoDeEnvio: {
        requestState: link.link_id,
        uploads: [
          {
            fileId: p.fileId,
            url: naUrlPublica(link.arquivos[0].upload_url),
            headers: { "Content-Type": MIME_DO_TIPO[p.arquivo.tipo] },
            credentials: "omit",
          },
        ],
      },
    },
    alvo: p.alvoId,
    motivo: "aguardando_arquivo",
  };
}

async function concluir(
  p: PedidoEnvioDireto,
  args: Record<string, unknown>,
  deps: DepsFerramenta
): Promise<ResultadoFerramenta> {
  // 1. o estado é um link desta conexão, criado por esta ferramenta, sem uso e no prazo
  const linkId = uuidOuNull(deps.chamada?.requestState);
  const link = linkId
    ? await deps.db.porId<{
        id: string;
        autorizacao_id: string;
        usuario_custom_id: string;
        arquivos: unknown;
        expira_em: string;
        usado_em: string | null;
      }>(
        "mcp_link_envio",
        linkId,
        "id, autorizacao_id, usuario_custom_id, arquivos, expira_em, usado_em"
      )
    : null;
  const marca = link ? marcaDoEnvioDireto(link.arquivos) : null;
  if (
    !link ||
    !marca ||
    link.autorizacao_id !== deps.ctx.autorizacaoId ||
    link.usuario_custom_id !== deps.ctx.usuario.id ||
    situacaoDoLink(link, deps.agora) !== "pendente" ||
    // 2. o mesmo pedido da 1ª chamada
    marca.pedido !== (await impressaoDoPedido(NOME, args))
  ) {
    return estadoInvalido(p.alvoId);
  }

  // 3. o arquivo chegou inteiro: tamanho e SHA-256 dos bytes que estão no Storage
  const caminho = arquivosDoLink(link.arquivos)[0]?.caminho ?? "";
  let bytes: Uint8Array;
  try {
    bytes = await baixarObjeto(deps.storage, BUCKET_DO_ALVO[p.alvo], caminho, LIMITE_BYTES[p.alvo]);
  } catch (e) {
    if (!(e instanceof ErroArquivo)) throw e;
    return falha(
      "O arquivo não chegou ao SIGO. Tente enviar de novo.",
      `arquivo_${e.codigo}`,
      {},
      p.alvoId
    );
  }
  if (bytes.length !== marca.tamanho || (await sha256Base64url(bytes)) !== marca.sha256) {
    // fica no Storage até o estado vencer; depois a limpeza o apaga (_shared/conector/limpeza-envio.ts)
    return falha(
      "O arquivo chegou diferente do original. Tente enviar de novo.",
      "conteudo_divergente",
      {},
      p.alvoId
    );
  }

  // 4 e 5. uso único e registro: a rotina do link de envio (confere os bytes do tipo e consome o link)
  try {
    const r = await registrarEnvio(deps.db, deps.storage, {
      linkId: link.id,
      origem: "claude",
      autorizacaoId: deps.ctx.autorizacaoId,
      usuarioCustomId: deps.ctx.usuario.id,
      usuarioNome: deps.ctx.usuario.nome,
      aceitarParcial: false,
      agora: deps.agora,
      fetchFn: deps.fetchFn,
      assistente: assistenteDo(deps.ctx),
      envioDireto: true,
    });
    const a = r.registrados[0];
    const doEdital = p.alvo === "oportunidade" && p.arquivo.categoria !== null;
    return sucesso(
      {
        alvo: p.alvo,
        alvo_id: p.alvoId,
        arquivo_id: a?.arquivo_id ?? null,
        nome: p.arquivo.nome,
        tamanho: bytes.length,
        pasta: p.arquivo.pasta,
        categoria: p.arquivo.categoria,
        proximo_passo: doEdital
          ? "O texto deste PDF fica disponível em ler_edital_anexado depois que o usuário clica em Preparar para o Claude, na aba Arquivos."
          : null,
        link: p.alvo === "oportunidade" ? linkOportunidade(p.alvoId) : `${URL_SITE}/AcervoTecnico`,
      },
      { alvo: p.alvoId }
    );
  } catch (e) {
    if (!(e instanceof ErroEnvio)) throw e;
    // outra cópia desta chamada ganhou a corrida, ou o prazo acabou no meio
    if (["link_usado", "link_expirado", "nao_encontrado", "outro_usuario"].includes(e.codigo))
      return estadoInvalido(p.alvoId);
    return falha(e.message, e.codigo, e.detalhes ?? {}, p.alvoId);
  }
}

export const ENVIAR_ARQUIVO: Ferramenta = {
  def: {
    name: NOME,
    title: "Enviar arquivo para o SIGO",
    description:
      "Anexa um PDF ou planilha .xlsx do usuário a uma oportunidade (licitação) ou a um atestado do acervo técnico. Informe oportunidade_id ou atestado_id. Na oportunidade, pasta é a pasta da aba Arquivos e categoria marca os PDFs do edital. No atestado, o arquivo passa a ser o PDF dele, no lugar do anterior.",
    // sem additionalProperties:false na raiz: a documentação avisa que outras palavras-chave na raiz podem
    // impedir o envio; os campos fora da lista são recusados em lerPedidoEnvioDireto
    inputSchema: {
      type: "object",
      properties: {
        oportunidade_id: { type: "string", description: "UUID da oportunidade" },
        atestado_id: { type: "string", description: "UUID do atestado do acervo" },
        arquivo: SCHEMA_ARQUIVO,
        pasta: {
          type: "string",
          maxLength: 120,
          description: "pasta da aba Arquivos, ex.: Envelope 01 – Proposta",
        },
        categoria: {
          type: "string",
          enum: [...CATEGORIAS_EDITAL],
          description: "só PDF do edital",
        },
      },
      required: ["arquivo"],
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async executar(args, deps) {
    const v = lerPedidoEnvioDireto(args);
    if (!v.ok) return falha(v.erros.join("; "), "validacao", { erros: v.erros });
    const estado = deps.chamada?.requestState ?? null;
    return estado !== null
      ? await concluir(v.pedido, args, deps)
      : await pedirArquivo(v.pedido, args, deps);
  },
};

/**
 * Disparo de WhatsApp dos fluxos internos (RH, recibo de fornecedor etc.), por MODELO (Lote 3, E3).
 *
 * 1º tenta o envio AUTOMÁTICO pela Evolution API (edge function enviar-whatsapp, canal do SaaS). O servidor
 * só aceita um dos seis modelos (`MODELOS` de lib/whatsapp-modelos.js) e o id do destinatário: o telefone e o
 * texto saem do banco da empresa da sessão, nunca desta tela (o número do SIGO é um só para todas as
 * empresas; texto livre para qualquer número era o achado C-06). Se a Evolution não estiver configurada
 * (503), o servidor recusar ou o envio falhar, cai no wa.me: abre o WhatsApp do usuário com a mensagem
 * pronta (`texto`, montado aqui pelos mesmos montadores do servidor) para ele enviar manualmente, e AVISA
 * o motivo, pra não parecer que o automático "não existe".
 *
 * Telefone inválido (ex.: 12 dígitos) não vai nem pro automático nem pro wa.me (mandaria pro número errado):
 * avisa pra corrigir o cadastro.
 *
 * Recusa por CREDENCIAIS_INVALIDAS (a senha da mensagem não é a provisória guardada, ou venceu) ou SEM_ACESSO (o
 * funcionário não tem acesso ativo ao portal) também NÃO abre o wa.me: o texto da tela levaria uma senha que o
 * servidor acabou de dizer que não vale. Mostra o motivo do servidor e devolve "recusado" (nada foi enviado nem
 * aberto; quem chama não copia a mensagem).
 *
 * @param {{ tipo: string, funcionarioId?: string, fornecedorId?: string, dados?: object,
 *   telefone: string, texto: string }} p
 * @returns {Promise<"evolution"|"wa.me"|"invalido"|"recusado"|null>} canal usado (null = sem telefone)
 */
import { sigo } from "@/api/sigoClient";
import { toast } from "sonner";
import { digitosTelefone, mensagemTelefoneInvalido, telefoneValido } from "@/lib/telefone";
import { pedidoDoModelo } from "@/lib/whatsapp-modelos";

/** Recusas do servidor em que o plano B (wa.me com o texto da tela) entregaria credencial morta. */
const RECUSAS_SEM_PLANO_B = new Set(["CREDENCIAIS_INVALIDAS", "SEM_ACESSO"]);

export async function dispararModelo({
  tipo,
  funcionarioId,
  fornecedorId,
  dados,
  telefone,
  texto,
}) {
  // valida o valor BRUTO (o mesmo que a tela valida) e normaliza UMA vez só:
  // digitosTelefone não é idempotente — "(55) 99999-99999" (12 dígitos,
  // inválido) viraria "(99) 9999-9999" numa 2ª passada
  const fone = digitosTelefone(telefone);
  if (!fone) return null;
  if (!telefoneValido(telefone)) {
    toast.error(`${mensagemTelefoneInvalido(telefone)} — corrija o cadastro e envie de novo.`, {
      duration: 10000,
    });
    return "invalido";
  }
  // o servidor lê o telefone do cadastro pela mesma regra (numeroDoCadastro): o mesmo número do wa.me abaixo
  let motivo = "";
  try {
    const { data } = await sigo.functions.invoke(
      "enviarWhatsApp",
      pedidoDoModelo({ tipo, funcionarioId, fornecedorId, dados })
    );
    if (data?.success !== false) return "evolution";
    if (RECUSAS_SEM_PLANO_B.has(data?.codigo)) {
      toast.error(`Mensagem não enviada: ${data?.error || "o servidor recusou a mensagem."}`, {
        duration: 10000,
      });
      return "recusado";
    }
    motivo =
      data?.error === "EVOLUTION_NAO_CONFIGURADA"
        ? "canal automático não configurado"
        : data?.error || "";
  } catch (e) {
    motivo = e?.message || "";
  }
  const aviso = `Envio automático falhou${motivo ? ` (${motivo})` : ""}.`;
  const url = `https://wa.me/55${fone}?text=${encodeURIComponent(texto)}`;
  // depois de await o navegador pode bloquear o pop-up (window.open → null):
  // aí o aviso fica fixo com um botão — o clique é um gesto novo e abre
  if (window.open(url, "_blank")) {
    toast.warning(`${aviso} Abrimos o WhatsApp para você enviar.`, { duration: 10000 });
  } else {
    toast.warning(`${aviso} O navegador bloqueou a janela do WhatsApp.`, {
      description: "Clique em “Abrir WhatsApp” para enviar a mensagem.",
      duration: Infinity,
      action: { label: "Abrir WhatsApp", onClick: () => window.open(url, "_blank") },
    });
  }
  return "wa.me";
}

/** Copia para a área de transferência; true = copiou. */
export async function copiarTexto(texto) {
  try {
    await navigator.clipboard.writeText(texto);
    return true;
  } catch {
    return false;
  }
}

/**
 * Copia a mensagem (que pode ter a senha provisória recém-criada) e avisa.
 * Depois de awaits o Safari/Firefox negam a cópia (a ativação do clique
 * expirou): aí o aviso fica FIXO com o botão "Copiar mensagem" — o clique é
 * um gesto novo. Só diz "copiada" quando copiou de verdade.
 * `rotulo` = a situação, ex.: "Funcionário sem telefone".
 * @returns {Promise<boolean>} true = copiou agora
 */
export async function copiarOuOferecer(texto, rotulo) {
  if (await copiarTexto(texto)) {
    toast.info(`${rotulo} — mensagem copiada para você entregar`, { duration: 10000 });
    return true;
  }
  toast.warning(`${rotulo} — a mensagem ainda NÃO foi copiada`, {
    description: "Clique em “Copiar mensagem” e entregue ao destinatário.",
    duration: Infinity,
    action: {
      label: "Copiar mensagem",
      onClick: async () => {
        if (await copiarTexto(texto)) {
          toast.success("Mensagem copiada");
          return;
        }
        // último recurso: mostra o texto pra anotar (senão a senha se perde)
        toast.error("Não foi possível copiar — anote a mensagem:", {
          description: texto,
          duration: Infinity,
          closeButton: true,
          classNames: { description: "whitespace-pre-line select-text" },
        });
      },
    },
  });
  return false;
}

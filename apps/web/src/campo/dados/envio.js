// Envia o que está guardado: primeiro os registros, na ordem em que foram feitos, depois as fotos, uma a uma.
// Roda na página e no sw.js; um por vez, nunca os dois juntos.
import { lerFalha, LOTE, proximoArquivo, proximoLote } from "../nucleo/fila.js";
import { laudosFeitos } from "../nucleo/laudos.js";
import { diaBrasilia } from "../nucleo/tempo.js";

const TRAVA = "sigo-campo-envio";

/** Um envio por vez neste celular. `null`: já tem outro enviando. */
export async function comTrava(fazer) {
  if (!globalThis.navigator?.locks) return fazer();
  return navigator.locks.request(TRAVA, { ifAvailable: true }, (trava) => (trava ? fazer() : null));
}

/** Troca na base os caminhões que o servidor devolveu, com o dia em que essa situação vale. */
export const juntarCaminhoes = (base, caminhoes, agora) => {
  const dia = diaBrasilia(agora);
  const novos = new Map(caminhoes.map((c) => [c.id, { ...c, dia }]));
  return { ...base, caminhoes: base.caminhoes.map((c) => novos.get(c.id) ?? c) };
};

/**
 * O celular não vale mais: some com nomes e lista; o que falta enviar fica. Com trabalho aberto, a lista espera: quem
 * fecha o que está no meio é a página, e ela precisa da lista.
 */
export async function celularCaiu(banco, segredo, motivo) {
  const { celular, rascunhos } = await banco.ler();
  if (celular?.segredo !== segredo || celular.caiu || rascunhos.length) return;
  await banco.gravarMeta({
    celular: { segredo, link: celular.link, caiu: motivo },
    base: null,
    quem: null,
    escolha: null,
    aberto: null,
  });
}

/** { ok, enviou }: ok=false quando é para tentar de novo mais tarde. `aoMudar(n)`: n registros confirmados agora. */
export async function enviarTudo({
  banco,
  servidor,
  agora = () => new Date(),
  aoMudar = () => {},
  aoCair = (segredo, motivo) => celularCaiu(banco, segredo, motivo),
}) {
  let enviou = 0;
  let tamanho = LOTE;
  // o servidor não vai aceitar nunca: fica guardado, sai da conta do que falta e não segura o resto
  const recusar = async (f, motivo) => {
    await banco.marcarRegistro(f.ordem, { recusado: motivo });
    for (const a of f.registro.dados.arquivos ?? [])
      await banco.marcarArquivo(a.id, { recusado: motivo });
  };

  for (;;) {
    const proximo = proximoLote((await banco.ler()).fila, tamanho);
    if (!proximo) break;
    const { segredo, lote } = proximo;
    const r = await servidor.enviar(
      segredo,
      lote.map((f) => f.registro)
    );
    if (!r.ok) {
      const falha = lerFalha(r);
      if (falha === "tentar") return { ok: false, enviou };
      if (falha === "caiu") await aoCair(segredo, r.dados?.motivo ?? "desconhecido");
      if (falha === "recusado" && lote.length > 1) {
        tamanho = Math.ceil(lote.length / 2); // um registro ruim não segura os outros: acha qual é
        continue;
      }
      for (const f of falha === "caiu" ? lote : lote.slice(0, 1))
        await recusar(f, r.codigo ?? "recusado");
      aoMudar();
      continue;
    }

    const { registros = [], avisos = {}, caminhoes, caiu } = r.dados;
    const respostaDe = new Map(registros.map((x) => [x.id, x]));
    const prontos = lote.filter((f) => respostaDe.get(f.id)?.ok);
    const recusados = lote.filter((f) => respostaDe.get(f.id)?.ok === false);
    if (!prontos.length && !recusados.length) return { ok: false, enviou };
    for (const f of recusados) await recusar(f, respostaDe.get(f.id).motivo ?? "recusado");
    await banco.confirmar({
      ordens: prontos.map((f) => f.ordem),
      arquivos: prontos.flatMap((f) =>
        (f.registro.dados.arquivos ?? []).filter((a) => a.sha256).map((a) => a.id)
      ),
      base: (atual) => ({
        ...(caminhoes ? juntarCaminhoes(atual, caminhoes, agora()) : atual),
        avisados: { ...atual.avisados, ...avisos },
        // o servidor só devolve os caminhões; o estoque não é um
        laudos: {
          feitos: laudosFeitos(
            atual.laudos?.feitos,
            prontos.map((f) => f.registro)
          ),
        },
      }),
    });
    if (caiu) await aoCair(segredo, caiu);
    enviou += prontos.length;
    aoMudar(prontos.length);
  }

  for (;;) {
    const a = proximoArquivo((await banco.ler()).arquivos);
    if (!a) return { ok: true, enviou };
    const bytes = await banco.lerBytes(a.id);
    const r = bytes ? await servidor.arquivo(a.segredo, a, bytes) : { ok: false, codigo: "SUMIU" };
    if (r.ok) {
      await banco.apagarArquivos([a.id]);
      enviou += 1;
    } else {
      const falha = lerFalha(r);
      if (falha === "tentar") return { ok: false, enviou };
      // o servidor ainda não achou o registro desta foto: umas tentativas antes de desistir
      const tentativas = (a.tentativas ?? 0) + 1;
      if (r.codigo === "ARQUIVO" && tentativas < 5) {
        await banco.marcarArquivo(a.id, { tentativas });
        return { ok: false, enviou };
      }
      await banco.marcarArquivo(a.id, { recusado: r.codigo ?? "recusado" }, { bytes: false });
    }
    aoMudar();
  }
}

// O checklist inteiro: o que estava ruim no alto, as fotos pelo nome e todas as perguntas com a resposta.
import React from "react";
import { verChecklist } from "@/lib/caminhoes/dados";
import {
  avisosDe,
  corDaResposta,
  naOrdem,
  nomeDaFoto,
  nomeDoItem,
  nomeDoMunck,
  quando,
  quemFez,
  respostaDe,
} from "@/lib/caminhoes/semaforo";
import { formatNumber } from "@/lib/formatters";
import Abastecimento from "./Abastecimento";
import { Arquivos, Carregando, CpfNaoConfere, Faixa, Folha, Selo, useDados } from "./comum";

const RESPOSTA = {
  ok: ["verde", "Bom"],
  problema: ["vermelho", "Ruim"],
  nao_se_aplica: ["cinza", "Não se aplica"],
  sem_resposta: ["amarelo", "Sem resposta"],
};

const Destaque = ({ titulo, tom, itens }) =>
  itens.length > 0 && (
    <Faixa tom={tom} className="text-base">
      <h3 className="font-semibold">{titulo}</h3>
      {itens.map((i) => (
        <p key={i.chave}>{[nomeDoItem(i.pergunta), i.texto].filter(Boolean).join(": ")}</p>
      ))}
    </Faixa>
  );

function Conteudo({ k, painel, aoAcertar }) {
  const { hoje, posso_editar, caminhoes } = painel;
  const caminhao = caminhoes.find((c) => c.id === k.caminhao_id); // pode já ter saído do checklist
  const avisos = avisosDe({ ...k, relogio_s: k.diferenca_relogio_s }, hoje);
  const km = k.km == null ? k.km_motivo : formatNumber(k.km);
  // o comprovante já sai junto do abastecimento
  const fotos = k.arquivos.filter((a) => !k.abastecimento || a.ponto !== "comprovante");
  return (
    <>
      <p className="flex flex-wrap items-center gap-3">
        <Selo cor={corDaResposta(k)} className="text-sm">
          {respostaDe(k, caminhao && nomeDoMunck(caminhao.munck_nome))}
        </Selo>
        {km && <span>KM {km}</span>}
      </p>
      <Faixa>{avisos.join(". ")}</Faixa>
      <Destaque
        titulo="Estava ruim"
        tom="erro"
        itens={k.itens.filter((i) => i.resposta === "problema")}
      />
      <Destaque titulo="Trocado na hora" tom="aviso" itens={k.itens.filter((i) => i.trocou)} />
      {k.abastecimento && (
        <Abastecimento a={k.abastecimento} hoje={hoje} edita={posso_editar} aoAcertar={aoAcertar} />
      )}
      <Arquivos arquivos={naOrdem(fotos, k.itens)} nomeDe={(a) => nomeDaFoto(a, k.itens)} />
      <section>
        <h3 className="font-semibold">Todas as perguntas</h3>
        <ul className="divide-y text-sm">
          {k.itens.map((i) => {
            const [cor, palavra] = RESPOSTA[i.resposta];
            return (
              <li key={i.chave} className="flex items-center justify-between gap-3 py-2">
                {i.pergunta}
                <Selo cor={cor} className="shrink-0">
                  {palavra}
                </Selo>
              </li>
            );
          })}
        </ul>
      </section>
    </>
  );
}

/** `aoAcertar()` relê a tela de quem abriu a folha: o acerto do abastecimento muda a média. */
export default function ChecklistDetalhe({ id, painel, aoAcertar, aoFechar }) {
  const { dados: k, erro, recarregar } = useDados(() => verChecklist(id), [id]);
  const quem = k && quemFez({ por: k.feito_por_nome, celular_de: k.celular_de_nome });
  return (
    <Folha
      titulo={k ? `${k.caminhao}: checklist do ${k.parte}` : "Checklist"}
      detalhe={
        k && (
          <>
            {quem}, {quando(k.fim ?? k.inicio, painel.hoje)} <CpfNaoConfere quem={k} explica />
          </>
        )
      }
      voltar={aoFechar}
    >
      <Faixa tom="erro">{erro?.message}</Faixa>
      {k ? (
        <Conteudo
          k={k}
          painel={painel}
          aoAcertar={() => Promise.all([recarregar(), aoAcertar()])}
        />
      ) : (
        !erro && <Carregando />
      )}
    </Folha>
  );
}

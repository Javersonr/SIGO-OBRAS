// Os celulares da equipe: o link por onde todos entram, quais já entraram e como cancelar o perdido.
import React, { useState } from "react";
import { Copy } from "lucide-react";
import { QRCodeCanvas } from "qrcode.react";
import { useConfirmar } from "@/components/shared/ConfirmarDialog";
import PedirMotivoDialog from "@/components/shared/PedirMotivoDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { relogioErrado } from "@/lib/caminhoes/cadastro";
import { cancelarAparelho, trocarLink } from "@/lib/caminhoes/dados";
import { dataHoraCurtaBrasilia, diaBrasilia } from "@/lib/data-brasilia";
import { urlPublica } from "@/lib/url-publica";
import { copiarTexto } from "@/lib/whatsapp";
import { BotaoGrande, Faixa, Selo, useAcao, Vazio } from "./comum";

const PASSOS = [
  "Mande o link no grupo da equipe ou mostre este código.",
  "Cada um digita o nome, o CPF e a placa do caminhão.",
  "Só a primeira vez de cada celular precisa de internet.",
];

function LinkDaEquipe({ endereco, trocar, ocupado, erro }) {
  const [copiou, setCopiou] = useState(null);
  return (
    <div className="space-y-4 rounded-xl border bg-white p-4 md:max-w-md">
      <h3 className="font-semibold">Link da equipe</h3>
      <QRCodeCanvas
        value={endereco}
        size={256}
        level="M"
        marginSize={4}
        className="mx-auto rounded-xl border"
      />
      <ol className="space-y-3">
        {PASSOS.map((passo, i) => (
          <li key={passo} className="flex items-center gap-3 text-base">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-900 font-bold text-white">
              {i + 1}
            </span>
            {passo}
          </li>
        ))}
      </ol>
      <BotaoGrande className="w-full" onClick={async () => setCopiou(await copiarTexto(endereco))}>
        <Copy />
        {copiou ? "Link copiado" : "Copiar o link"}
      </BotaoGrande>
      {copiou === false && (
        <label className="block space-y-1 text-sm">
          <span>Não deu para copiar. Segure o dedo no link e copie:</span>
          <Input readOnly value={endereco} onFocus={(e) => e.target.select()} className="h-12" />
        </label>
      )}
      <Faixa tom="erro">{erro}</Faixa>
      <BotaoGrande variant="outline" className="w-full" disabled={ocupado} onClick={trocar}>
        Trocar o link
      </BotaoGrande>
    </div>
  );
}

function Aparelho({ aparelho: a, cancelar }) {
  const relogio = relogioErrado(a.relogio_s);
  if (a.cancelado_em)
    return (
      <li className="p-3 text-sm text-slate-500">
        <p className="font-medium">{a.nome}</p>
        <p>{a.descricao}</p>
        <p>
          Cancelado em {diaBrasilia(a.cancelado_em)} por {a.cancelado_por}: {a.cancelado_motivo}
        </p>
      </li>
    );
  return (
    <li className="space-y-2 p-3 md:flex md:items-center md:gap-3 md:space-y-0">
      <div className="min-w-0 flex-1 text-sm text-slate-600">
        <p className="text-base font-medium text-slate-900">{a.nome}</p>
        <p>{a.descricao}</p>
        <p>Último contato: {dataHoraCurtaBrasilia(a.ultimo_contato)}</p>
      </div>
      {relogio && <Selo cor="amarelo">{relogio}</Selo>}
      {a.vencido && <Selo cor="vermelho">60 dias sem contato: precisa entrar de novo</Selo>}
      <Button
        variant="outline"
        className="h-12 w-full text-red-700 md:w-52"
        onClick={() => cancelar(a)}
      >
        Cancelar este celular
      </Button>
    </li>
  );
}

export function CancelarCelular({ aparelho, aoCancelar, aoFechar }) {
  const { fazer, ocupado, erro } = useAcao();
  return (
    <PedirMotivoDialog
      aberto
      titulo={`Cancelar o celular em que ${aparelho.nome} entrou?`}
      texto={
        <>
          Ninguém mais abre o checklist nele sem entrar de novo pelo link. O que já foi feito
          continua guardado.
          <span className="mt-3 block">Se o celular foi perdido, troque também o link.</span>
          <span className="mt-3 block">Se a pessoa saiu da empresa, desative o cadastro dela.</span>
          {erro && (
            <span role="alert" className="mt-3 block font-semibold text-red-700">
              {erro}
            </span>
          )}
        </>
      }
      rotulo="Por que está cancelando?"
      maximo={200}
      rotuloConfirmar="Cancelar o celular"
      rotuloCancelar="Voltar"
      destrutivo
      enviando={ocupado}
      onConfirmar={async (motivo) => {
        if (await fazer(() => cancelarAparelho(aparelho.id, motivo))) aoCancelar();
      }}
      onCancelar={aoFechar}
    />
  );
}

export default function Celulares({ empresaId, cadastro, recarregar }) {
  const { link, aparelhos } = cadastro;
  const [cancelando, setCancelando] = useState(null);
  const troca = useAcao();
  const [confirmar, dialogo] = useConfirmar();
  const endereco = link && urlPublica(`/campo/?e=${link}`);
  const trocar = async () => {
    const sim = await confirmar({
      titulo: "Trocar o link da equipe?",
      texto: "Os celulares que já entraram continuam funcionando. Só o link antigo deixa de valer.",
      rotuloConfirmar: "Trocar o link",
    });
    if (!sim) return;
    troca.fazer(async () => {
      await trocarLink(empresaId);
      await recarregar();
    });
  };

  return (
    <div className="space-y-4">
      {endereco ? (
        // a chave: link novo ainda não foi copiado
        <LinkDaEquipe
          key={endereco}
          endereco={endereco}
          trocar={trocar}
          ocupado={troca.ocupado}
          erro={troca.erro}
        />
      ) : (
        <Faixa>O link da equipe aparece aqui quando o checklist for ligado.</Faixa>
      )}
      <h3 className="font-semibold">Celulares que já entraram</h3>
      {aparelhos.length ? (
        <>
          <p className="text-sm text-slate-600">
            O mesmo celular serve a qualquer um da equipe. O nome é de quem entrou nele pelo link.
          </p>
          <ul className="divide-y rounded-xl border bg-white">
            {aparelhos.map((a) => (
              <Aparelho key={a.id} aparelho={a} cancelar={setCancelando} />
            ))}
          </ul>
        </>
      ) : (
        <Vazio>Nenhum celular entrou ainda.</Vazio>
      )}
      {cancelando && (
        <CancelarCelular
          aparelho={cancelando}
          aoFechar={() => setCancelando(null)}
          aoCancelar={() => {
            setCancelando(null);
            recarregar();
          }}
        />
      )}
      {dialogo}
    </div>
  );
}

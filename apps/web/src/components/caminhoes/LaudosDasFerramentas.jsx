// Caminhões > Laudos: os laudos das ferramentas que venceram ou vão vencer, pelo cadastro do Ferramental, e as vistorias
// dos laudos que a equipe fez no celular.
import React, { useState } from "react";
import { sigo } from "@/api/sigoClient";
import { Button } from "@/components/ui/button";
import { lerLaudos, naoInstalado } from "@/lib/caminhoes/dados";
import {
  avisosDoQueSeLeu,
  etiquetasLidas,
  lugaresDe,
  papelDosVencimentos,
  pecasComLaudo,
  resumoDaVistoria,
  SITUACOES,
  vencimento,
} from "@/lib/caminhoes/laudos";
import { quando, quemFez } from "@/lib/caminhoes/semaforo";
import { cn } from "@/lib/utils";
import { BotaoGrande, Carregando, CpfNaoConfere, Faixa, Selo, useDados, Vazio } from "./comum";
import LaudoConferir, { Baixar, BaixarVistoria } from "./LaudoConferir";

const NUMERO = {
  vermelho: "border-red-200 bg-red-50 text-red-800",
  amarelo: "border-amber-300 bg-amber-50 text-amber-900",
  verde: "border-emerald-200 bg-emerald-50 text-emerald-800",
  cinza: "border-slate-200 bg-slate-50 text-slate-700",
};
const POUCAS = 8; // as que vencem primeiro: com todas na tela, as vistorias ficariam lá embaixo
const GRADE = "sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_12rem_minmax(0,1fr)]";

function Peca({ p, hoje }) {
  const { cor, texto } = vencimento(p.vence_em, hoje);
  return (
    <li
      className={cn("grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 py-3", GRADE)}
    >
      <span className="col-span-2 break-words text-base font-medium sm:col-span-1 sm:text-sm">
        {p.nome}
      </span>
      <span className="break-words">
        <span className="text-slate-600 sm:sr-only">Nº do laudo: </span>
        {p.numero ?? "sem número"}
      </span>
      <Selo cor={cor} className="justify-self-start">
        {texto}
      </Selo>
      <span className="col-span-2 break-words text-slate-600 sm:col-span-1">{p.onde}</span>
    </li>
  );
}

function Vencimentos({ pecas, caminhoes, hoje, empresa }) {
  const [escolhido, setEscolhido] = useState("todos");
  const [situacao, setSituacao] = useState(null);
  const [todas, setTodas] = useState(false);
  const lugares = lugaresDe(pecas, caminhoes);
  const [lugar, nomeDoLugar] = lugares.find(([id]) => id === escolhido) ?? lugares[0];
  const daqui = lugar === "todos" ? pecas : pecas.filter((p) => p.lugar === lugar);
  const lista = daqui.filter((p) => !situacao || p.situacao === situacao);
  const aparecem = todas ? lista : lista.slice(0, POUCAS);

  if (!pecas.length) return <Vazio>Nenhuma peça com laudo no cadastro do Ferramental.</Vazio>;
  return (
    <>
      <div role="group" aria-label="Vencimento" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {Object.entries(SITUACOES).map(([qual, { nome, cor }]) => (
          <button
            key={qual}
            type="button"
            aria-pressed={situacao === qual}
            onClick={() => setSituacao(situacao === qual ? null : qual)}
            className={cn(
              "rounded-xl border p-3 text-left",
              NUMERO[cor],
              situacao === qual && "ring-2 ring-slate-900"
            )}
          >
            <span className="block text-3xl font-bold">
              {daqui.filter((p) => p.situacao === qual).length}
            </span>
            <span className="text-sm font-medium">{nome}</span>
          </button>
        ))}
      </div>
      <div role="group" aria-label="Lugar" className="grid grid-cols-3 gap-2 sm:flex sm:flex-wrap">
        {lugares.map(([id, nome]) => (
          <Button
            key={id}
            variant={lugar === id ? "default" : "outline"}
            aria-pressed={lugar === id}
            className="h-auto min-h-11 whitespace-normal px-2 leading-tight sm:px-4"
            onClick={() => setEscolhido(id)}
          >
            {nome}
          </Button>
        ))}
      </div>
      {lista.length ? (
        <div className="rounded-xl border bg-white px-3 text-sm">
          <div
            aria-hidden="true"
            className={cn(
              "hidden gap-x-3 border-b py-2 text-xs font-semibold text-slate-500 sm:grid",
              GRADE
            )}
          >
            <span>Ferramenta</span>
            <span>Nº do laudo</span>
            <span>Vence em</span>
            <span>Onde está</span>
          </div>
          <ul className="divide-y">
            {aparecem.map((p) => (
              <Peca key={p.id} p={p} hoje={hoje} />
            ))}
          </ul>
        </div>
      ) : (
        <Vazio>Nenhuma peça aqui.</Vazio>
      )}
      <div className="grid items-start gap-2 sm:grid-cols-2">
        {lista.length > aparecem.length && (
          <BotaoGrande variant="outline" onClick={() => setTodas(true)}>
            Ver todas as {lista.length}
          </BotaoGrande>
        )}
        <Baixar
          empresa={empresa}
          disabled={!lista.length}
          montar={() =>
            papelDosVencimentos(
              lista,
              { lugar: nomeDoLugar, situacao: SITUACOES[situacao]?.nome },
              hoje
            )
          }
        />
      </div>
    </>
  );
}

const Vistorias = ({ feitas, edita, hoje, empresa, abrir }) =>
  feitas.length ? (
    <ul className="grid items-start gap-3 lg:grid-cols-2">
      {feitas.map((v) => (
        <li key={v.id} className="space-y-3 rounded-xl border bg-white p-4 text-sm">
          <div className="space-y-1">
            <h3 className="break-words text-base font-semibold">
              {v.nome} <span className="font-normal text-slate-600">{v.placa}</span>
            </h3>
            <p className="text-slate-600">
              {quemFez(v)}, {quando(v.fim, hoje)} <CpfNaoConfere quem={v} />
            </p>
            <p>{resumoDaVistoria(v)}</p>
            <p className="empty:hidden">{etiquetasLidas(v)}</p>
            {/* o que se leu nas etiquetas, sem abrir a vistoria: a conta vem do banco (0208) */}
            <p className="flex flex-wrap gap-2 empty:hidden">
              {avisosDoQueSeLeu(v).map((aviso) => (
                <Selo key={aviso.cor} cor={aviso.cor}>
                  {aviso.texto}
                </Selo>
              ))}
            </p>
            {!v.terminou && <Selo cor="amarelo">Não terminou</Selo>}
          </div>
          <div className="grid items-start gap-2 sm:grid-cols-2">
            <BotaoGrande onClick={() => abrir(v.id)}>
              {edita ? "Ler as etiquetas" : "Ver"}
            </BotaoGrande>
            <BaixarVistoria id={v.id} hoje={hoje} empresa={empresa} />
          </div>
        </li>
      ))}
    </ul>
  ) : (
    <Vazio>Nenhuma vistoria dos laudos ainda. No celular, toque em FERRAMENTAS COM LAUDO.</Vazio>
  );

/** `versao` muda quando o botão "Atualizar" pede, e quando a pessoa volta para a aba do navegador. */
export default function LaudosDasFerramentas({ empresaAtiva, painel, versao }) {
  const { caminhoes, hoje } = painel;
  const empresaId = empresaAtiva.id;
  const empresa = empresaAtiva.razao_social || empresaAtiva.nome;
  // Sem pedir só as ativas ao banco: a peça com a marca de ativa vazia ficaria de fora, mesmo com o laudo vencido. Quem
  // tira a desativada, a apagada e a da sucata é pecasComLaudo.
  const cadastro = useDados(
    () => sigo.entities.Ferramenta.filter({ empresa_id: empresaId }),
    [empresaId, versao]
  );
  const laudos = useDados(() => lerLaudos(empresaId), [empresaId, versao]);
  const [aberta, setAberta] = useState(null); // o id da vistoria
  const pecas = cadastro.dados && pecasComLaudo(cadastro.dados, caminhoes, hoje);
  const fechar = () => {
    setAberta(null);
    laudos.recarregar();
  };

  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold">Vencimentos</h2>
          <p className="text-sm text-slate-600">
            Pelo cadastro do Ferramental. O que se lê nas etiquetas fica em cada vistoria.
          </p>
        </div>
        {cadastro.erro && (
          <Faixa tom="erro">
            Não deu para ler as peças do cadastro. Confira a internet e toque em Atualizar.
          </Faixa>
        )}
        {pecas ? (
          <Vencimentos pecas={pecas} caminhoes={caminhoes} hoje={hoje} empresa={empresa} />
        ) : (
          !cadastro.erro && <Carregando />
        )}
      </section>
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Vistorias dos laudos</h2>
        {laudos.erro &&
          (naoInstalado(laudos.erro) ? (
            <Faixa>A vistoria dos laudos ainda não foi ligada no banco de dados.</Faixa>
          ) : (
            <Faixa tom="erro">{laudos.erro.message}</Faixa>
          ))}
        {laudos.dados ? (
          <Vistorias
            feitas={laudos.dados.feitas}
            edita={laudos.dados.posso_editar}
            hoje={hoje}
            empresa={empresa}
            abrir={setAberta}
          />
        ) : (
          !laudos.erro && <Carregando />
        )}
      </section>
      {aberta && (
        <LaudoConferir
          id={aberta}
          pecas={pecas ?? []}
          hoje={hoje}
          empresa={empresa}
          aoFechar={fechar}
          reler={laudos.recarregar}
        />
      )}
    </div>
  );
}

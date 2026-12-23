// Os dias em que ninguém é cobrado, e a chave do checklist e dos avisos no WhatsApp.
import React, { useId, useState } from "react";
import { useConfirmar } from "@/components/shared/ConfirmarDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { recadoDoTeste, situacaoDoDia } from "@/lib/caminhoes/cadastro";
import { ligar, marcarDia, testarAviso } from "@/lib/caminhoes/dados";
import { diaDaSemana } from "@/lib/data-calendario";
import { formatarDataBR } from "@/lib/financeiro-utils";
import { BotaoGrande, Faixa, Selo, useAcao } from "./comum";

const diaComSemana = (dia) => `${formatarDataBR(dia)}, ${diaDaSemana(dia)}`;

export function Dias({ empresaId, cadastro, aoMudar }) {
  const { dias, feriados, posso_editar: edita } = cadastro;
  const [dia, setDia] = useState("");
  const [motivo, setMotivo] = useState("");
  const { fazer, ocupado, erro } = useAcao();
  const id = useId();
  const escolhido = dia && situacaoDoDia(dia, dias, feriados);

  const marcar = (qual, trabalha, porque) =>
    fazer(async () => {
      // o motivo é da folga: não vai junto quando o dia volta a ser de trabalho
      await marcarDia(empresaId, qual, trabalha, trabalha === false ? porque : null);
      setDia("");
      setMotivo("");
      await aoMudar();
    });

  return (
    <div className="space-y-4">
      <p className="text-slate-700">
        De segunda a sexta é dia de trabalho, menos feriado nacional. Em dia sem trabalho, ninguém é
        cobrado pelo checklist.
      </p>
      {dias.length > 0 && (
        <ul className="divide-y rounded-xl border bg-white">
          {dias.map((d) => {
            const { trabalha, mandar, botao } = situacaoDoDia(d.dia, dias, feriados);
            return (
              <li key={d.dia} className="flex flex-wrap items-center gap-2 p-3">
                <div className="min-w-0 flex-1 basis-40">
                  <p className="font-medium">{diaComSemana(d.dia)}</p>
                  {d.motivo && <p className="text-sm text-slate-600">{d.motivo}</p>}
                </div>
                <Selo cor={trabalha ? "verde" : "cinza"}>
                  {trabalha ? "Dia de trabalho" : "Sem trabalho"}
                </Selo>
                {edita && (
                  <Button
                    variant="outline"
                    className="h-12 w-full md:w-52"
                    disabled={ocupado}
                    onClick={() => marcar(d.dia, mandar)}
                  >
                    {botao}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {edita && (
        <div className="space-y-3 rounded-xl border bg-white p-4 md:max-w-md">
          <div className="space-y-2">
            <Label htmlFor={`${id}-dia`} className="text-base">
              Marcar um dia
            </Label>
            <Input
              id={`${id}-dia`}
              type="date"
              className="h-12"
              value={dia}
              onChange={(e) => setDia(e.target.value)}
            />
          </div>
          {escolhido && (
            <>
              <p>
                {diaComSemana(dia)}: {escolhido.trabalha ? "dia de trabalho" : "dia sem trabalho"}.
              </p>
              {escolhido.mandar === false && (
                <div className="space-y-2">
                  <Label htmlFor={`${id}-motivo`}>Por que não tem trabalho?</Label>
                  <Input
                    id={`${id}-motivo`}
                    className="h-12"
                    maxLength={120}
                    placeholder="Feriado"
                    value={motivo}
                    onChange={(e) => setMotivo(e.target.value)}
                  />
                </div>
              )}
              <BotaoGrande
                className="w-full"
                disabled={ocupado}
                onClick={() => marcar(dia, escolhido.mandar, motivo)}
              >
                {escolhido.botao}
              </BotaoGrande>
            </>
          )}
        </div>
      )}
      <Faixa tom="erro">{erro}</Faixa>
    </div>
  );
}

const Chave = ({ titulo, cor, situacao, children }) => (
  <div className="space-y-3 rounded-xl border bg-white p-4">
    <div className="flex items-center justify-between gap-2">
      <h3 className="font-semibold">{titulo}</h3>
      <Selo cor={cor}>{situacao}</Selo>
    </div>
    {children}
  </div>
);

export function Ligar({ empresaId, cadastro, aoMudar }) {
  const { ativo, avisos } = cadastro.config;
  const edita = cadastro.posso_editar;
  const graves = cadastro.faltas.filter((f) => f.grave);
  const temTelefone = Boolean(cadastro.gestor?.telefone || cadastro.substituto?.telefone);
  const doChecklist = useAcao();
  const dosAvisos = useAcao();
  const teste = useAcao();
  const ocupado = doChecklist.ocupado || dosAvisos.ocupado;
  const [mandado, setMandado] = useState(null); // { enviados, espera } do último teste
  const [confirmar, dialogo] = useConfirmar();

  const gravar = (acao, novoAtivo, novosAvisos) =>
    acao.fazer(async () => {
      await ligar(empresaId, novoAtivo, novosAvisos);
      await aoMudar();
    });
  const desligarChecklist = async () => {
    const sim = await confirmar({
      titulo: "Desligar o checklist?",
      texto:
        "Os celulares deixam de abrir o checklist, e os avisos no WhatsApp param.\n\n" +
        "O que já foi feito continua guardado. Ao ligar de novo, os celulares que já entraram voltam a funcionar.",
      rotuloConfirmar: "Desligar",
      destrutivo: true,
    });
    if (sim) gravar(doChecklist, false, false);
  };
  const desligarAvisos = async () => {
    const sim = await confirmar({
      titulo: "Desligar os avisos?",
      texto:
        "Ninguém mais recebe mensagem quando um caminhão parar. O gestor só vai saber se abrir o SIGO.",
      rotuloConfirmar: "Desligar",
      destrutivo: true,
    });
    if (sim) gravar(dosAvisos, true, false);
  };
  const mandarTeste = () => {
    setMandado(null);
    teste.fazer(async () => setMandado(await testarAviso(empresaId)));
  };

  return (
    <div className="grid gap-3 md:grid-cols-2">
      <Chave
        titulo="Checklist"
        cor={ativo ? "verde" : "cinza"}
        situacao={ativo ? "Ligado" : "Desligado"}
      >
        {edita && !ativo && graves.length > 0 && (
          <Faixa tom="erro">
            <p className="font-semibold">Para ligar, falta:</p>
            {graves.map((f) => (
              <p key={f.texto}>{f.texto}</p>
            ))}
          </Faixa>
        )}
        <p className="text-sm text-slate-600">
          {ativo
            ? "O checklist abre nos celulares da equipe."
            : "Ao ligar, o link da equipe aparece em Celulares. Ainda não sai aviso nenhum."}
        </p>
        {edita && (
          <>
            <Faixa tom="erro">{doChecklist.erro}</Faixa>
            <BotaoGrande
              variant={ativo ? "outline" : "default"}
              className="w-full"
              disabled={ocupado || (!ativo && graves.length > 0)}
              onClick={() => (ativo ? desligarChecklist() : gravar(doChecklist, true, false))}
            >
              {ativo ? "Desligar o checklist" : "Ligar o checklist"}
            </BotaoGrande>
          </>
        )}
      </Chave>
      <Chave
        titulo="Avisos no WhatsApp"
        cor={avisos ? "verde" : "cinza"}
        situacao={avisos ? "Ligados" : "Desligados"}
      >
        <p className="text-sm text-slate-600">
          Avisam na hora em que um caminhão, munck ou escada para. De manhã, avisam o checklist que
          não chegou e as ferramentas que ninguém conferiu. No fim da tarde, lembram o que espera
          decisão. Vão para o gestor, o substituto e o encarregado do caminhão.
        </p>
        {edita && (
          <>
            <Faixa tom="erro">{dosAvisos.erro}</Faixa>
            <BotaoGrande
              variant={avisos ? "outline" : "default"}
              className="w-full"
              disabled={ocupado || !ativo}
              onClick={() => (avisos ? desligarAvisos() : gravar(dosAvisos, true, true))}
            >
              {avisos ? "Desligar os avisos" : "Ligar os avisos"}
            </BotaoGrande>
            {!ativo && <p className="text-sm text-slate-600">Primeiro ligue o checklist.</p>}
            <BotaoGrande
              variant="outline"
              className="w-full"
              disabled={teste.ocupado || !temTelefone}
              onClick={mandarTeste}
            >
              Mandar um aviso de teste
            </BotaoGrande>
            <p className="text-sm text-slate-600">
              {temTelefone
                ? "O teste vai para o gestor e o substituto, mesmo com os avisos desligados."
                : "Para testar, escolha antes o gestor."}
            </p>
            {mandado && (
              <Faixa tom={mandado.enviados ? "certo" : "aviso"}>{recadoDoTeste(mandado)}</Faixa>
            )}
            <Faixa tom="erro">{teste.erro}</Faixa>
          </>
        )}
      </Chave>
      {dialogo}
    </div>
  );
}

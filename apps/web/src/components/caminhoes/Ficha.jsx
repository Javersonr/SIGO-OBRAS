// A ficha do caminhão: o que ele tem decide as perguntas e as fotos do checklist.
import React, { useId, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { fichaParaSalvar, TEM } from "@/lib/caminhoes/cadastro";
import { salvarFicha } from "@/lib/caminhoes/dados";
import { BotaoGrande, Faixa, Folha, useAcao } from "./comum";

const Opcao = ({ marcada, aoMudar, children }) => (
  <Label className="flex min-h-12 cursor-pointer items-center gap-3 py-2 text-base font-normal">
    <span className="flex-1">{children}</span>
    <span className="text-sm text-slate-600">{marcada ? "Sim" : "Não"}</span>
    <Switch checked={marcada} onCheckedChange={aoMudar} />
  </Label>
);

export default function Ficha({ caminhao, aoFechar, aoSalvar }) {
  const [ficha, setFicha] = useState(() => fichaParaSalvar(caminhao.ficha));
  const { fazer, ocupado, erro } = useAcao();
  const id = useId();
  const mudar = (campo) => (valor) => setFicha((f) => ({ ...f, [campo]: valor }));
  const salvar = async () => {
    if (await fazer(() => salvarFicha(caminhao.id, fichaParaSalvar(ficha)))) aoSalvar();
  };

  return (
    <Folha
      voltar={aoFechar}
      titulo="Ficha do caminhão"
      detalhe={[caminhao.placa, caminhao.modelo].filter(Boolean).join(" · ")}
      rodape={
        <>
          <Faixa tom="erro">{erro}</Faixa>
          <BotaoGrande className="w-full" disabled={ocupado} onClick={salvar}>
            Salvar
          </BotaoGrande>
        </>
      }
    >
      <div className="space-y-5">
        <div className="space-y-2">
          <Label htmlFor={`${id}-nome`} className="text-base">
            Nome curto
          </Label>
          <Input
            id={`${id}-nome`}
            className="h-12"
            maxLength={40}
            placeholder="Caminhão 1"
            value={ficha.apelido}
            onChange={(e) => mudar("apelido")(e.target.value)}
          />
          <p className="text-sm text-slate-600">É o nome que aparece no celular da equipe.</p>
        </div>
        <div className="divide-y rounded-xl border px-4">
          <Opcao marcada={ficha.no_checklist} aoMudar={mudar("no_checklist")}>
            Entra no checklist
          </Opcao>
          {Object.entries(TEM).map(([campo, nome]) => (
            <Opcao key={campo} marcada={ficha[campo]} aoMudar={mudar(campo)}>
              Tem {nome}
              {campo === "tem_escada" && (
                <span className="block text-sm text-slate-600">
                  A que fica presa no caminhão. Escada solta entra em Ferramentas.
                </span>
              )}
            </Opcao>
          ))}
          <Opcao marcada={ficha.locado} aoMudar={mudar("locado")}>
            É alugado
          </Opcao>
        </div>
        <div className="rounded-xl border px-4">
          <Opcao marcada={ficha.sem_uso} aoMudar={mudar("sem_uso")}>
            Está sem uso
          </Opcao>
          {ficha.sem_uso && (
            <div className="space-y-2 pb-4">
              <Label htmlFor={`${id}-motivo`}>Por que está sem uso?</Label>
              <Input
                id={`${id}-motivo`}
                className="h-12"
                maxLength={200}
                placeholder="Na oficina"
                value={ficha.sem_uso_motivo ?? ""}
                onChange={(e) => mudar("sem_uso_motivo")(e.target.value)}
              />
              <p className="text-sm text-slate-600">
                Enquanto estiver sem uso, ninguém é cobrado pelo checklist dele.
              </p>
            </div>
          )}
        </div>
      </div>
    </Folha>
  );
}

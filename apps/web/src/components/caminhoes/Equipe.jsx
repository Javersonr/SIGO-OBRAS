// Quem inspeciona: as pessoas que conferem qualquer caminhão, cada uma com a função dela.
import React, { useState } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FUNCOES } from "@/lib/caminhoes/cadastro";
import { salvarEquipe } from "@/lib/caminhoes/dados";
import { BotaoGrande, Faixa, Folha, Opcao, useAcao, Vazio } from "./comum";
import { ColocarPessoa } from "./Pessoas";

/** Para que serve, quem já está e o botão de escolher. Quem só vê não recebe `abrir`. */
export function QuemInspeciona({ equipe, abrir }) {
  return (
    <div className="space-y-3">
      <p className="text-slate-700">
        {equipe.length
          ? "Só eles conferem as ferramentas do caminhão. Técnico, supervisor e engenheiro conferem também o caminhão e o munck."
          : "Ninguém escolhido ainda. Por enquanto, a turma confere as ferramentas do caminhão."}
      </p>
      <ul className="space-y-1 empty:hidden">
        {equipe.map(({ id, nome, papel }) => (
          <li key={id}>
            <span className="font-medium">{nome}</span>
            <span className="text-slate-600">, {FUNCOES[papel].nome.toLowerCase()}</span>
          </li>
        ))}
      </ul>
      {abrir && (
        <BotaoGrande variant="outline" className="w-full md:w-auto" onClick={abrir}>
          Escolher quem inspeciona
        </BotaoGrande>
      )}
    </div>
  );
}

/** `funcionarios`: os ativos da empresa. */
export default function Equipe({ empresaId, equipe, funcionarios, aoFechar, aoSalvar }) {
  const [escolhidos, setEscolhidos] = useState(equipe);
  const { fazer, ocupado, erro } = useAcao();
  const falta = escolhidos.find((p) => !p.papel);
  const darFuncao = (id, papel) =>
    setEscolhidos(escolhidos.map((p) => (p.id === id ? { ...p, papel } : p)));
  const salvar = () =>
    fazer(async () => {
      await salvarEquipe(
        empresaId,
        escolhidos.map(({ id, papel }) => ({ funcionario_id: id, papel }))
      );
      await aoSalvar();
    });

  return (
    <Folha
      voltar={aoFechar}
      titulo="Quem inspeciona"
      rodape={
        <>
          {falta && <Faixa>Escolha a função de {falta.nome}, ou tire da lista.</Faixa>}
          <Faixa tom="erro">{erro}</Faixa>
          <BotaoGrande className="w-full" disabled={ocupado || Boolean(falta)} onClick={salvar}>
            Salvar
          </BotaoGrande>
        </>
      }
    >
      <p>
        Valem para todos os caminhões. Com alguém aqui, a turma não confere mais as ferramentas do
        caminhão.
      </p>
      {escolhidos.length === 0 && (
        <Vazio>Ninguém escolhido ainda. Toque no nome da pessoa, aqui embaixo.</Vazio>
      )}
      <ul className="space-y-3 empty:hidden">
        {escolhidos.map(({ id, nome, papel }) => (
          <li key={id} className="space-y-3 rounded-xl border p-4">
            <div className="flex items-center gap-2">
              <p className="min-w-0 flex-1 text-base font-semibold">{nome}</p>
              <Button
                variant="ghost"
                size="icon"
                className="h-12 w-12 shrink-0"
                aria-label={`Tirar ${nome}`}
                onClick={() => setEscolhidos(escolhidos.filter((p) => p.id !== id))}
              >
                <X />
              </Button>
            </div>
            <div role="group" aria-label={`Função de ${nome}`} className="grid grid-cols-2 gap-2">
              {Object.entries(FUNCOES).map(([chave, funcao]) => (
                <Opcao
                  key={chave}
                  cor="verde"
                  marcada={papel === chave}
                  className="text-sm"
                  onClick={() => darFuncao(id, chave)}
                >
                  <span>
                    {funcao.nome}
                    <span className="block font-normal">{funcao.confere}</span>
                  </span>
                </Opcao>
              ))}
            </div>
          </li>
        ))}
      </ul>
      <ColocarPessoa
        funcionarios={funcionarios.filter((f) => !escolhidos.some((p) => p.id === f.id))}
        colocar={({ id, nome }) => setEscolhidos([...escolhidos, { id, nome, papel: null }])}
      />
    </Folha>
  );
}

// Caminhões > Cadastro > Ferramentas > Quantidade por equipe: escolhe o caminhão e acerta quantas ele tem de cada uma.
import React, { memo, useCallback, useMemo, useState } from "react";
import { Minus, Plus } from "lucide-react";
import { useConfirmar } from "@/components/shared/ConfirmarDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { salvarFerramentas } from "@/lib/caminhoes/dados";
import {
  contadas,
  emBlocos,
  FILTROS,
  paraGravarPorEquipe,
  quaisAparecem,
  quantasNo,
  soNumeros,
} from "@/lib/caminhoes/ferramentas";
import { cn } from "@/lib/utils";
import { Faixa, Folha, Gravar, Opcao, useAcao, Vazio } from "./comum";

const TETO = 999; // o banco não aceita mais

/** Uma ferramenta neste caminhão. `valor`: o que está no campo; em branco = o padrão. */
export const LinhaDaEquipe = memo(function LinhaDaEquipe({ f, valor, escondida, mudar }) {
  const n = valor === "" ? f.quantidade : Number(valor);
  const padrao = n === f.quantidade;
  const passo = (qual, Icone, soma, travado) => (
    <Button
      variant="outline"
      size="icon"
      className="h-12 w-12 shrink-0 [&_svg]:size-5"
      aria-label={`${qual}: ${f.nome}`}
      disabled={travado}
      onClick={() => mudar(f.id, String(n + soma))}
    >
      <Icone />
    </Button>
  );
  return (
    <li hidden={escondida} className="rounded-xl border bg-white p-3">
      <p className="break-words font-semibold">{f.nome}</p>
      <div className="flex items-center gap-2">
        <p
          className={cn(
            "min-w-0 flex-1 text-sm text-slate-500",
            !padrao && "font-medium text-amber-800"
          )}
        >
          {padrao ? "É o padrão" : `${n ? "" : "Não tem. "}O padrão é ${f.quantidade}`}
        </p>
        {passo("Menos", Minus, -1, n === 0)}
        <Input
          inputMode="numeric"
          aria-label={`Quantas: ${f.nome}`}
          className="h-12 w-16 text-center text-base font-semibold"
          placeholder={String(f.quantidade)}
          value={valor}
          onChange={(e) => mudar(f.id, soNumeros(e.target.value, 3))}
        />
        {passo("Mais", Plus, 1, n === TETO)}
      </div>
    </li>
  );
});

/** Nada é gravado antes do Salvar, e ele grava o que mudou em todos os caminhões. */
export default function PorEquipe({ empresaId, caminhoes, itens, aoFechar, aoSalvar }) {
  const [qual, setQual] = useState(caminhoes[0].id);
  const [busca, setBusca] = useState("");
  const [mudadas, setMudadas] = useState({}); // { ferramenta: { caminhão: texto } }
  const [recado, setRecado] = useState(null);
  const { fazer, ocupado, erro } = useAcao();
  const [confirmar, dialogo] = useConfirmar();

  const doCaminhao = useMemo(() => itens.filter(FILTROS.caminhao.passa), [itens]);
  const aparecem = useMemo(() => quaisAparecem(itens, "caminhao", busca), [itens, busca]);
  const lista = paraGravarPorEquipe(doCaminhao, mudadas);
  const mudar = useCallback(
    (id, texto) => {
      setRecado(null);
      setMudadas((antes) => ({ ...antes, [id]: { ...antes[id], [qual]: texto } }));
    },
    [qual]
  );
  const salvar = async () => {
    const deu = await fazer(async () => {
      for (const bloco of emBlocos(lista))
        aoSalvar((await salvarFerramentas(empresaId, bloco)).itens);
    });
    if (!deu) return;
    // o que mudou enquanto salvava continua para salvar
    setMudadas((agora) => (agora === mudadas ? {} : agora));
    setRecado(`Pronto: ${contadas(lista.length)}.`);
  };
  const voltar = async () => {
    const sai =
      !lista.length ||
      (await confirmar({
        titulo: "Sair sem salvar?",
        texto: `O que você mudou em ${contadas(lista.length)} vai se perder.`,
        rotuloCancelar: "Continuar aqui",
        rotuloConfirmar: "Sair sem salvar",
        destrutivo: true,
      }));
    if (sai) aoFechar();
  };

  return (
    <Folha
      titulo="Quantidade por equipe"
      detalhe={caminhoes.find((c) => c.id === qual).apelido}
      voltar={voltar}
      rodape={
        <>
          <Faixa tom="certo">{recado}</Faixa>
          <Gravar
            falta={!lista.length && !recado && "Nada mudou ainda."}
            resumo={lista.length > 0 && `Para salvar: ${contadas(lista.length)}.`}
            erro={erro}
            ocupado={ocupado || !lista.length}
            onClick={salvar}
          >
            {ocupado ? "Salvando..." : "Salvar"}
          </Gravar>
        </>
      }
    >
      <div className="space-y-3">
        <p>Cada caminhão é uma equipe. Escolha uma e acerte quantas ela tem. Zero é não tem.</p>
        <div
          role="group"
          aria-label="Equipe"
          className="grid grid-cols-[repeat(auto-fit,minmax(6.5rem,1fr))] gap-2"
        >
          {caminhoes.map((c) => (
            <Opcao key={c.id} marcada={c.id === qual} onClick={() => setQual(c.id)}>
              {c.apelido}
            </Opcao>
          ))}
        </div>
        {/* -top-6: a margem de dentro da folha */}
        <div className="sticky -top-6 z-20 bg-white pb-2">
          <Input
            type="search"
            aria-label="Procurar pelo nome"
            placeholder="Procurar pelo nome"
            className="h-12"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
          />
        </div>
        <ul className="space-y-2">
          {doCaminhao.map((f) => (
            <LinhaDaEquipe
              key={f.id}
              f={f}
              valor={mudadas[f.id]?.[qual] ?? String(quantasNo(f, qual))}
              escondida={!aparecem.has(f.id)}
              mudar={mudar}
            />
          ))}
        </ul>
        {!aparecem.size && <Vazio>Nenhuma com esse nome aqui.</Vazio>}
      </div>
      {dialogo}
    </Folha>
  );
}

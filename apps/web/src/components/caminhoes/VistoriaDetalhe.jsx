// A vistoria das ferramentas inteira: no alto o que faltou, veio com defeito ou precisa de manutenção, depois as outras, com
// a foto do dia ao lado da foto cadastrada, para o gestor comparar.
import React, { useEffect, useRef, useState } from "react";
import { verVistoria } from "@/lib/caminhoes/dados";
import { daParaEnviar } from "@/lib/caminhoes/decisao";
import {
  avisosDe,
  contarItens,
  ferramentaRuim,
  fotosDaFerramenta,
  quando,
  quemFez,
  respostaDaFerramenta,
  seloDaVistoria,
} from "@/lib/caminhoes/semaforo";
import {
  Arquivos,
  BotaoGrande,
  Carregando,
  CpfNaoConfere,
  Faixa,
  Folha,
  Selo,
  useDados,
} from "./comum";

/**
 * Só monta o que chega perto da tela. São até 80 ferramentas com duas fotos cada, e toda foto pede um endereço ao
 * servidor antes de abrir: de uma vez só, o celular travaria.
 */
function QuandoAparecer({ children }) {
  const caixa = useRef(null);
  const [apareceu, setApareceu] = useState(typeof IntersectionObserver !== "function");
  useEffect(() => {
    if (apareceu) return undefined;
    // a folha rola por dentro: a margem que vale nela é a scrollMargin
    const margem = { rootMargin: "300px", scrollMargin: "300px" };
    const olho = new IntersectionObserver(
      (vistos) => vistos.some((v) => v.isIntersecting) && setApareceu(true),
      margem
    );
    olho.observe(caixa.current);
    return () => olho.disconnect();
  }, [apareceu]);
  return (
    <div ref={caixa} className="min-h-44">
      {apareceu && children}
    </div>
  );
}

/** Duas por linha, grandes o bastante para comparar. `arquivos`: só os desta ferramenta. */
export function FotosDaFerramenta({ arquivos, foto_ref }) {
  const fotos = fotosDaFerramenta(arquivos, foto_ref);
  if (!fotos.length) return null;
  return (
    <QuandoAparecer>
      <div className="max-w-sm [&_ul]:grid-cols-2">
        <Arquivos arquivos={fotos} />
      </div>
    </QuandoAparecer>
  );
}

function Ferramenta({ i, arquivos }) {
  const { cor, palavra } = respostaDaFerramenta(i);
  const ruim = cor === "vermelho";
  const doDia = arquivos.filter(({ ponto }) =>
    [i.ferramenta_id, `audio:${i.ferramenta_id}`].includes(ponto)
  );
  return (
    <li className="space-y-3 py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 break-words">
          <p className="font-medium">
            {i.nome}
            {i.quantidade > 1 && ` (${i.quantidade})`}
          </p>
          {i.texto && <p className="text-sm">{i.texto}</p>}
        </div>
        <Selo cor={cor} className="shrink-0">
          {palavra}
        </Selo>
      </div>
      {/* boa e sem foto do dia: não há o que comparar */}
      {(ruim || doDia.length > 0) && <FotosDaFerramenta arquivos={doDia} foto_ref={i.foto_ref} />}
    </li>
  );
}

const Lista = ({ titulo, itens, arquivos }) =>
  itens.length > 0 && (
    <section>
      <h3 className="text-lg font-semibold">
        {titulo} <span className="font-normal text-slate-600">({itens.length})</span>
      </h3>
      <ul className="divide-y">
        {itens.map((i) => (
          <Ferramenta key={i.ferramenta_id} i={i} arquivos={arquivos} />
        ))}
      </ul>
    </section>
  );

/** `enviar()`: leva a Irregular, onde se manda para manutenção. Sem ele, não há o que mandar. */
function Conteudo({ v, hoje, enviar }) {
  const { cor, palavra, detalhe } = seloDaVistoria({ ...v, ...contarItens(v.itens) });
  const ruins = v.itens.filter(ferramentaRuim);
  const outras = v.itens.filter((i) => !ruins.includes(i));
  const avisos = avisosDe({ ...v, relogio_s: v.diferenca_relogio_s }, hoje);
  return (
    <>
      <p className="flex flex-wrap items-center gap-3">
        <Selo cor={cor} className="text-sm">
          {palavra}
        </Selo>
        {detalhe}
      </p>
      <Faixa>{avisos.join(". ")}</Faixa>
      {enviar && (
        <BotaoGrande className="w-full md:w-auto" onClick={enviar}>
          Enviar para manutenção
        </BotaoGrande>
      )}
      <Lista titulo="Falta, defeito ou manutenção" itens={ruins} arquivos={v.arquivos} />
      <Lista
        titulo={ruins.length ? "As outras ferramentas" : "Todas as ferramentas"}
        itens={outras}
        arquivos={v.arquivos}
      />
    </>
  );
}

/** `irregular` e `envios`: o que está aberto agora, para saber se alguma desta vistoria ainda dá para enviar. */
export default function VistoriaDetalhe({ id, hoje, irregular, envios, irPara, aoFechar }) {
  const { dados: v, erro } = useDados(() => verVistoria(id), [id]);
  const enviar = v && daParaEnviar(v, irregular, envios) && (() => irPara("irregular"));
  const quem = v && quemFez({ por: v.feito_por_nome, celular_de: v.celular_de_nome });
  const dono = { caminhao: "do caminhão", eletricista: "do eletricista" }[v?.de] ?? "";
  return (
    <Folha
      titulo={`Ferramentas ${dono}`}
      detalhe={
        v && (
          <>
            {v.caminhao} · {quem}, {quando(v.fim ?? v.inicio, hoje)}{" "}
            <CpfNaoConfere quem={v} explica />
          </>
        )
      }
      voltar={aoFechar}
    >
      <Faixa tom="erro">{erro?.message}</Faixa>
      {v ? <Conteudo v={v} hoje={hoje} enviar={enviar} /> : !erro && <Carregando />}
    </Folha>
  );
}

// O início: o caminhão, o que está parado e o que falta fazer hoje.
import React, { useEffect, useState } from "react";
import { caminhaoAgora, pessoaDe, todosVistos, vistoDe } from "../dados/loja.js";
import { faltaBaixar } from "../dados/referencias.js";
import { faltaEnviar } from "../nucleo/fila.js";
import { paradasDeHoje, tarefasDeHoje } from "../nucleo/inicio.js";
import { NAO, SIM } from "../nucleo/telas-base.js";
import { primeiroNome } from "../nucleo/textos.js";
import Desenho from "../desenhos/Desenho.jsx";
import { Botao, Topo, usePagina, useToque } from "../pecas/base.jsx";
import Icone from "../pecas/Icone.jsx";
import { Pergunta } from "./Pergunta.jsx";

function Cartao({ desenho, rotulo, detalhe, feito, forte, aoTocar }) {
  const tocar = useToque(aoTocar);
  return (
    <button
      type="button"
      onClick={tocar}
      className={`flex min-h-[104px] w-full items-center gap-3 rounded-2xl border-4 p-2 text-left ${forte ? "border-tinta bg-tinta text-white active:bg-slate-700" : "border-slate-300 bg-white active:bg-slate-200"}`}
    >
      <span className="relative w-[84px] shrink-0 min-[360px]:w-[112px]">
        <Desenho nome={desenho} className="w-full rounded-xl bg-white" />
        {feito && (
          <span className="absolute -bottom-1 -right-1 rounded-full border-4 border-white bg-bom p-1 text-white">
            <Icone nome="certo" className="h-8 w-8" />
          </span>
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-balance text-[20px] font-extrabold leading-tight min-[360px]:text-[22px]">
          {rotulo}
        </span>
        {detalhe && (
          <span
            className={`block text-[18px] font-semibold ${forte ? "text-amber-300" : "text-bom"}`}
          >
            {detalhe}
          </span>
        )}
      </span>
    </button>
  );
}

function Parado({ parada, aoTocar }) {
  return (
    <button
      type="button"
      onClick={useToque(aoTocar)}
      className="flex w-full items-center gap-3 rounded-2xl bg-ruim p-3 text-left text-white active:bg-red-900"
    >
      <Icone nome="pare" className="h-14 w-14 shrink-0" />
      <span className="min-w-0 flex-1">
        <span className="block text-[25px] font-black leading-tight">{parada.titulo}</span>
        {parada.linhas.map((l) => (
          <span key={l} className="block text-[19px] font-semibold leading-tight">
            {l}
          </span>
        ))}
      </span>
      <Icone nome="telefone" className="h-10 w-10 shrink-0" />
    </button>
  );
}

function Envio({ estado }) {
  const falta = faltaEnviar(estado.fila, estado.arquivos);
  const fotos = estado.baixando
    ? faltaBaixar(estado.base.ferramentas?.itens ?? [], estado.referencias)
    : 0;
  if (!falta && fotos)
    return (
      <p className="flex items-center justify-center gap-2 py-1 text-[18px] font-bold text-slate-700">
        <Icone nome="baixar" className="h-7 w-7" />
        Baixando as fotos: faltam {fotos}
      </p>
    );
  const [nome, texto, cor] = !falta
    ? ["certo", "Tudo enviado", "text-bom"]
    : estado.enviando
      ? ["nuvem", `Enviando ${falta}...`, "text-slate-700"]
      : ["nuvem", `Falta enviar ${falta}. Abra com internet.`, "text-amber-800"];
  return (
    <p className={`flex items-center justify-center gap-2 py-1 text-[18px] font-bold ${cor}`}>
      <Icone nome={nome} className="h-7 w-7" />
      {texto}
    </p>
  );
}

export function Inicio({ rota, instalar }) {
  const { loja, estado, agora } = usePagina();
  const [deNovo, setDeNovo] = useState(null);
  const [recado, setRecado] = useState(rota.recado ?? null);
  useEffect(() => {
    if (!rota.recado) return undefined;
    const relogio = setTimeout(() => setRecado(null), 5000);
    return () => clearTimeout(relogio);
  }, [rota.recado]);

  const pessoa = pessoaDe(estado, agora);
  const caminhao = caminhaoAgora(estado, agora);
  const visto = vistoDe(estado, caminhao.id, agora);
  const tarefas = tarefasDeHoje({
    visto,
    caminhoes: todosVistos(estado, agora),
    ferramentas: estado.base.ferramentas,
    pessoa,
    rascunhos: estado.rascunhos,
  });
  const paradas = paradasDeHoje(visto);
  const proxima = tarefas.find((t) => t.estado !== "feito");
  const variosCaminhoes = estado.base.caminhoes.length > 1;

  if (deNovo)
    return (
      <Pergunta
        tela={{
          id: `de_novo/${deNovo.tarefa}`,
          desenho: deNovo.desenho,
          titulo: "Conferir de novo?",
          destaque: deNovo.detalhe,
          voltar: true,
          botoes: [NAO, SIM],
        }}
        tocar={(acao) => (acao.tipo === "sim" ? loja.comecar(deNovo.tarefa) : setDeNovo(null))}
      />
    );

  return (
    <main className="h-tela mx-auto flex max-w-[560px] flex-col bg-fundo text-tinta">
      <Topo>
        <button
          type="button"
          disabled={!variosCaminhoes}
          onClick={() => loja.irPara({ nome: "caminhao" })}
          className="block w-full text-center"
        >
          <span className="flex items-center justify-center gap-2 text-[27px] font-black leading-tight">
            {caminhao.apelido}
            {variosCaminhoes && <Icone nome="trocar" className="h-7 w-7 shrink-0" />}
          </span>
          <span className="block text-[18px] font-semibold text-slate-600">{caminhao.placa}</span>
        </button>
      </Topo>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 py-3">
        {recado && (
          <p className="flex items-center gap-3 rounded-2xl bg-bom px-4 py-3 text-[20px] font-bold text-white">
            <Icone nome="certo" className="h-8 w-8 shrink-0" />
            {recado}
          </p>
        )}
        {paradas.map((p) => (
          <Parado
            key={p.area}
            parada={p}
            aoTocar={() =>
              loja.irPara({ nome: "resposta", parte: p.area, caminhao_id: caminhao.id })
            }
          />
        ))}
        {visto.sem_uso && (
          <p className="rounded-2xl border-4 border-amber-500 bg-amber-100 px-4 py-3 text-[20px] font-bold leading-tight text-amber-950">
            Caminhão sem uso{visto.sem_uso_motivo ? `: ${visto.sem_uso_motivo}` : ""}
          </p>
        )}
        {tarefas.map((t) => (
          <Cartao
            key={t.tarefa}
            desenho={t.desenho}
            rotulo={t.rotulo}
            detalhe={t.estado === "continuar" ? "CONTINUAR" : t.detalhe}
            feito={t.estado === "feito"}
            forte={t === proxima}
            aoTocar={() => (t.estado === "feito" ? setDeNovo(t) : loja.comecar(t.tarefa))}
          />
        ))}
        <Cartao
          desenho="inicio:defeito"
          rotulo="AVISAR DEFEITO"
          aoTocar={() => loja.comecar("aviso")}
        />
        {instalar && (
          <Botao
            deitado
            cor="claro"
            icone="baixar"
            rotulo="COLOCAR NO CELULAR"
            aoTocar={instalar}
          />
        )}
      </div>
      <footer className="rodape shrink-0 border-t-2 border-slate-200 px-3 pt-2">
        <Envio estado={estado} />
        <button
          type="button"
          onClick={() => loja.irPara({ nome: "quem" })}
          className="flex min-h-[48px] w-full items-center justify-center gap-2 text-[19px]"
        >
          <Icone nome="pessoa" className="h-6 w-6" />
          <b className="truncate">{primeiroNome(pessoa.nome)}</b>
          <span className="font-semibold underline underline-offset-4">Não sou eu</span>
        </button>
      </footer>
    </main>
  );
}

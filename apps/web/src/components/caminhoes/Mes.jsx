// Caminhões > Mês: por caminhão e por pessoa, em cartões no celular e em linhas no computador.
import React, { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  numerosDaPessoa,
  numerosDoAbastecimento,
  numerosDoCaminhao,
  outroMes,
  periodoDoMes,
  primeiroDia,
  semNada,
} from "@/lib/caminhoes/cadastro";
import { lerMes } from "@/lib/caminhoes/dados";
import { dataPorExtenso } from "@/lib/data-calendario";
import { formatShortDate } from "@/lib/formatters";
import { cn } from "@/lib/utils";
import { Carregando, Faixa, Selo, useDados, Vazio } from "./comum";

const GRADE = {
  caminhoes:
    "md:grid-cols-[minmax(0,1.3fr)_repeat(3,minmax(0,1fr))_minmax(0,1.2fr)_repeat(2,minmax(0,1.3fr))]",
  pessoas: "md:grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))]",
};

/**
 * `linhas`: { id, nome, selo, resto, numeros: [[nome, valor, cor, detalhes]], embaixo }. No computador os nomes sobem
 * para o cabeçalho.
 */
function Linhas({ linhas, grade }) {
  return (
    <div className="space-y-3 md:space-y-0 md:divide-y md:rounded-xl md:border md:bg-white">
      <div
        aria-hidden="true"
        className={cn(
          "hidden px-3 py-2 text-xs font-semibold text-slate-500 md:grid md:items-end md:gap-2",
          grade
        )}
      >
        <span />
        {linhas[0].numeros.map(([nome]) => (
          <span key={nome}>{nome}</span>
        ))}
      </div>
      {linhas.map(({ id, nome, selo, resto, numeros, embaixo }) => (
        <div
          key={id}
          className={cn(
            "rounded-xl border bg-white p-3 md:grid md:items-start md:gap-x-2 md:rounded-none md:border-0 md:bg-transparent",
            grade
          )}
        >
          <div className="mb-2 min-w-0 md:mb-0">
            <h4 className="break-words font-bold">{nome}</h4>
            {resto && <p className="text-sm text-slate-600">{resto}</p>}
            {selo && <Selo cor="cinza">{selo}</Selo>}
          </div>
          <dl className="md:contents">
            {numeros.map(([titulo, valor, cor, detalhes = []]) => (
              <div key={titulo} className="flex justify-between gap-3 py-1 md:block md:py-0">
                <dt className="shrink-0 text-sm leading-6 text-slate-600 md:sr-only">{titulo}</dt>
                <dd className={cn("text-right md:text-left", !valor && "text-slate-500")}>
                  {cor ? (
                    <Selo cor={cor} className="rounded-lg text-left text-sm md:px-1.5">
                      {valor}
                    </Selo>
                  ) : (
                    valor
                  )}
                  {detalhes.filter(Boolean).map((d) => (
                    <span key={d} className="block text-sm text-slate-600">
                      {d}
                    </span>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
          {embaixo}
        </div>
      ))}
    </div>
  );
}

const Abastecimentos = ({ lista }) =>
  lista.length > 0 && (
    <details className="group mt-2 border-t md:col-span-full">
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-1 font-medium [&::-webkit-details-marker]:hidden">
        <ChevronRight className="h-5 w-5 transition-transform group-open:rotate-90" />
        {lista.length === 1 ? "1 abastecimento" : `${lista.length} abastecimentos`}
      </summary>
      <ul className="divide-y text-sm">
        {lista.map((a) => (
          <li key={a.id} className="py-2">
            <p className="font-medium">
              {formatShortDate(a.dia)}, {a.por}
            </p>
            <p>{numerosDoAbastecimento(a)}</p>
          </li>
        ))}
      </ul>
    </details>
  );

const FORA = { desativado: "Desativado", fora: "Fora do checklist", sem_uso: "Sem uso" };

function Numeros({ dados, hoje }) {
  const { caminhoes, pessoas } = dados;
  // sem nenhum registro: quem deveria ter feito fica com "0 de 17"; quem está fora vira só uma frase
  const semCartao = (c) => c.fora && semNada(c);
  const comCartao = caminhoes.filter((c) => !semCartao(c));
  const parados = caminhoes.filter((c) => semCartao(c) && c.fora !== "desativado");
  return (
    <>
      <section className="space-y-3">
        <h3 className="font-semibold">Por caminhão</h3>
        {comCartao.length > 0 && (
          <Linhas
            grade={GRADE.caminhoes}
            linhas={comCartao.map((c) => ({
              id: c.id,
              nome: c.apelido,
              selo: FORA[c.fora],
              resto: c.placa,
              numeros: numerosDoCaminhao(c, dados, hoje),
              embaixo: <Abastecimentos lista={c.abastecimentos} />,
            }))}
          />
        )}
        {parados.length > 0 && (
          <p className="rounded-xl border border-dashed p-3 text-sm text-slate-600">
            Sem nenhum registro neste mês:{" "}
            {parados.map((c) => `${c.apelido} (${FORA[c.fora].toLowerCase()})`).join(", ")}.
          </p>
        )}
        {!comCartao.length && !parados.length && <Vazio>Nenhum caminhão no checklist.</Vazio>}
      </section>
      <section className="space-y-3">
        <h3 className="font-semibold">Por pessoa</h3>
        {pessoas.length ? (
          <Linhas
            grade={GRADE.pessoas}
            linhas={pessoas.map((p) => ({ id: p.nome, nome: p.nome, numeros: numerosDaPessoa(p) }))}
          />
        ) : (
          <Vazio>Ninguém terminou checklist neste mês.</Vazio>
        )}
      </section>
    </>
  );
}

function MesDaEmpresa({ empresaId, hoje }) {
  const atual = primeiroDia(hoje);
  const [mes, setMes] = useState(atual);
  const { dados, erro, carregando } = useDados(() => lerMes(empresaId, mes), [empresaId, mes]);
  const periodo = dados?.de === mes && periodoDoMes(dados);
  const seta = { variant: "outline", size: "icon", className: "h-12 w-12 [&_svg]:size-6" };
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-2 md:justify-center md:gap-6">
        <Button {...seta} aria-label="Mês anterior" onClick={() => setMes(outroMes(mes, -1))}>
          <ChevronLeft />
        </Button>
        <h2 className="text-center text-lg font-bold">
          {dataPorExtenso(mes, { month: "long", year: "numeric" })}
        </h2>
        <Button
          {...seta}
          aria-label="Próximo mês"
          disabled={mes >= atual}
          onClick={() => setMes(outroMes(mes, 1))}
        >
          <ChevronRight />
        </Button>
      </div>
      {erro && !carregando ? (
        <Faixa tom="erro">{erro.message}</Faixa>
      ) : periodo ? (
        <>
          <p className="text-center text-slate-600">{periodo.texto}</p>
          {!periodo.vazio && <Numeros dados={dados} hoje={hoje} />}
        </>
      ) : (
        <Carregando />
      )}
    </div>
  );
}

/** Outra empresa, outra tela: os números de uma não aparecem na outra enquanto a leitura não chega. */
export default function Mes(props) {
  return <MesDaEmpresa key={props.empresaId} {...props} />;
}

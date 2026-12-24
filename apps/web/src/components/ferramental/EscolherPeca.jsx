import React, { useState } from "react";
import { matchBusca } from "@/lib/busca";
import { unidades } from "@/lib/ferramental-peca";
import { mesmoNome } from "@/lib/ferramental-pedido";
import { estaVencido, formatarDataBR } from "@/lib/financeiro-utils";

const CABEM = 50;

function AvisoLaudo({ peca }) {
  const { data_vencimento_laudo: vence, laudo_obrigatorio, numero_laudo } = peca ?? {};
  const aviso = estaVencido(vence)
    ? `Laudo vencido em ${formatarDataBR(vence)}`
    : laudo_obrigatorio && !vence && (numero_laudo ? "Laudo sem data de vencimento" : "Sem laudo");
  return aviso && <span className="block text-xs text-red-600">{aviso}</span>;
}

/** A peça ligada a uma linha do pedido. `opcoes()`: as livres que ela pode trocar. */
export function PecaDaLinha({ nome, peca, opcoes, onEscolher }) {
  const [aberta, setAberta] = useState(false);
  return (
    <>
      <span className={`text-xs ${peca ? "text-green-600" : "text-amber-700"}`}>
        {peca ? `✓ ${peca.codigo}` : "⚠️ Sem peça ligada ao estoque"}
        <button
          type="button"
          className="ml-2 text-slate-500 underline"
          onClick={() => setAberta(!aberta)}
        >
          {aberta ? "fechar" : peca ? "trocar" : "escolher"}
        </button>
      </span>
      <AvisoLaudo peca={peca} />
      {aberta && (
        <EscolherPeca
          pecas={opcoes()}
          nome={nome}
          onEscolher={(escolhida) => {
            setAberta(false);
            onEscolher(escolhida);
          }}
        />
      )}
    </>
  );
}

/** Busca uma peça livre do estoque. Sem nada digitado, mostra as que têm o mesmo nome do item. */
export default function EscolherPeca({ pecas, nome, onEscolher }) {
  const [busca, setBusca] = useState("");
  const achadas = pecas.filter((peca) =>
    busca.trim()
      ? matchBusca(busca, peca.descricao, peca.codigo, peca.numero_serie)
      : mesmoNome(peca, { descricao: nome })
  );
  const variosLugares = new Set(pecas.map((peca) => peca.localizacao)).size > 1;

  return (
    <div className="mt-1 space-y-1">
      <input
        type="text"
        placeholder="Nome, código ou número de série"
        value={busca}
        onChange={(e) => setBusca(e.target.value)}
        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
      />
      {achadas.length > 0 && (
        <div className="border border-slate-200 rounded-lg max-h-64 overflow-y-auto">
          {achadas.slice(0, CABEM).map((peca) => (
            <button
              key={peca.id}
              type="button"
              onClick={() => {
                setBusca("");
                onEscolher(peca);
              }}
              className="w-full text-left px-3 py-2 bg-white hover:bg-blue-50 border-b border-slate-100 last:border-b-0"
            >
              <span className="block text-sm font-medium text-slate-800">{peca.descricao}</span>
              <span className="block text-xs text-slate-500">
                {[
                  peca.codigo,
                  peca.numero_serie && `Série ${peca.numero_serie}`,
                  peca.ca && `C.A. ${peca.ca}`,
                  peca.numero_laudo && `Laudo ${peca.numero_laudo}`,
                  unidades(peca) > 1 && `${unidades(peca)} unidades`,
                  variosLugares && peca.localizacao,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              <AvisoLaudo peca={peca} />
            </button>
          ))}
          {achadas.length > CABEM && (
            <p className="px-3 py-2 text-xs text-slate-500">
              Mais {achadas.length - CABEM}. Digite para achar.
            </p>
          )}
        </div>
      )}
      {achadas.length === 0 && (busca.trim() || nome) && (
        <p className="text-xs text-slate-500">Nenhuma livre com este nome.</p>
      )}
    </div>
  );
}

import React, { useCallback, useEffect, useState } from "react";
import { CloudDownload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { buscarNotasNaReceita, situacaoDaReceita } from "@/lib/contabil/dados";
import {
  dataHoraBR,
  esperarReceitaAte,
  explicarErroDaReceita,
  mensagemDaBusca,
} from "@/lib/contabil/receita";

/**
 * Busca, a pedido, as NF-e emitidas contra o CNPJ da empresa. É só consulta: não declara nem
 * manifesta nada. `aoBuscar` recarrega a tela que mostra as notas.
 */
export default function BuscarNotasReceita({ empresaId, aoBuscar }) {
  const [controle, setControle] = useState(null);
  const [buscando, setBuscando] = useState(false);
  const [aviso, setAviso] = useState(null);
  const [erro, setErro] = useState(null);

  // Só informativo: se falhar, o motivo aparece quando a pessoa clicar em buscar.
  const lerSituacao = useCallback(async () => {
    try {
      return (await situacaoDaReceita()).controle ?? null;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    let vale = true;
    setControle(null);
    setAviso(null);
    setErro(null);
    lerSituacao().then((c) => vale && setControle(c));
    return () => {
      vale = false;
    };
  }, [empresaId, lerSituacao]);

  const buscar = async () => {
    setBuscando(true);
    setAviso(null);
    setErro(null);
    try {
      setAviso(mensagemDaBusca(await buscarNotasNaReceita()));
    } catch (e) {
      setErro(explicarErroDaReceita(e));
    }
    // mesmo com erro, parte das notas pode ter sido gravada
    try {
      setControle(await lerSituacao());
      await aoBuscar?.();
    } finally {
      setBuscando(false);
    }
  };

  const esperar = esperarReceitaAte(controle);

  return (
    <Card>
      <CardContent className="flex flex-wrap items-center gap-4 p-4">
        <div className="flex-1 min-w-[16rem] space-y-1">
          <p className="font-medium">Notas de compra na Receita</p>
          <p className="text-sm text-slate-600">
            Traz as NF-e emitidas contra o CNPJ da empresa nos últimos 90 dias, aproximadamente. Só
            consulta: nada é enviado nem declarado. Nota de serviço não vem por aqui.
          </p>
          {controle?.ultima_consulta && (
            <p className="text-xs text-slate-500">
              Última consulta: {dataHoraBR(controle.ultima_consulta)}.
              {esperar && ` Próxima liberada pela Receita: ${dataHoraBR(esperar)}.`}
            </p>
          )}
          {aviso && (
            <p className="text-sm text-emerald-700" role="status">
              {aviso}
            </p>
          )}
          {erro && (
            <p className="text-sm text-red-700" role="alert">
              {erro}
            </p>
          )}
        </div>
        <Button disabled={buscando} onClick={buscar}>
          <CloudDownload className="w-4 h-4 mr-1" />
          {buscando ? "Buscando na Receita..." : "Buscar notas na Receita"}
        </Button>
      </CardContent>
    </Card>
  );
}

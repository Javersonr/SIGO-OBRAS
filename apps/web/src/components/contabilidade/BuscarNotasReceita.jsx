import React, { useCallback, useEffect, useState } from "react";
import { CloudDownload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { buscarNotasNaReceita, situacaoDaReceita } from "@/lib/contabil/dados";
import { conciliarAutomatico } from "@/lib/notas-despesas-dados";
import {
  buscarTodasAsNotas,
  dataHoraBR,
  esperarReceitaAte,
  explicarErroDaReceita,
  mensagemDaBusca,
  mensagemDaConciliacao,
} from "@/lib/contabil/receita";

/**
 * Busca, a pedido, as NF-e emitidas contra o CNPJ da empresa. É só consulta: não declara nem
 * manifesta nada. `aoBuscar` recarrega a tela que mostra as notas.
 */
export default function BuscarNotasReceita({ empresaId, aoBuscar }) {
  const [controle, setControle] = useState(null);
  const [buscando, setBuscando] = useState(false);
  const [andamento, setAndamento] = useState(null); // { notas, percentual }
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
    setAndamento({ notas: 0, percentual: null });
    setAviso(null);
    setErro(null);
    try {
      const texto = mensagemDaBusca(await buscarTodasAsNotas(buscarNotasNaReceita, setAndamento));
      setAviso(texto);
      try {
        const c = await conciliarAutomatico(empresaId);
        setAviso([texto, mensagemDaConciliacao(c)].filter(Boolean).join(" "));
      } catch (e) {
        // as notas já estão gravadas: a falha é só da ligação com as despesas
        console.error("[conciliação automática]", e);
        setAviso(`${texto} Não consegui ligar às despesas agora: use Financeiro > Despesas.`);
      }
    } catch (e) {
      setErro(
        explicarErroDaReceita(e) +
          (e?.notasGravadas
            ? ` Antes disso, ${e.notasGravadas} nota(s) já foram gravadas; a próxima busca continua dali.`
            : "")
      );
    }
    // mesmo com erro, parte das notas pode ter sido gravada
    try {
      setControle(await lerSituacao());
      await aoBuscar?.();
    } finally {
      setBuscando(false);
      setAndamento(null);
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
          {andamento && (
            <div className="space-y-1 pt-1" role="status">
              <Progress
                aria-label="Andamento da busca"
                value={andamento.percentual ?? 5}
                className={andamento.percentual == null ? "animate-pulse" : ""}
              />
              <p className="text-sm text-slate-600">
                {andamento.percentual == null
                  ? "Conectando com a Receita..."
                  : `${andamento.percentual}% · ${andamento.notas} nota(s) nova(s) até agora. Não feche esta página.`}
              </p>
            </div>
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

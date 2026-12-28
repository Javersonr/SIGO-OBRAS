import React, { useState } from "react";
import { Wand2 } from "lucide-react";
import { supabase } from "@/api/sigoClient";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  ATIVIDADES,
  AVISOS,
  CONFERIDA_EM,
  aliquotasDaLei,
  beneficiosDas,
} from "@/lib/contabil/tabela-tributaria";
import { moduloNaoInstalado } from "@/lib/contabil/dados";
import { formatarDataBR } from "@/lib/financeiro-utils";

/** Marca as atividades da empresa e o sistema grava as alíquotas da lei. */
export default function PreencherAliquotas({ empresa, gravadas, aoGravar }) {
  const jaUsadas = [...new Set(gravadas.map((l) => l.atividade).filter(Boolean))];
  const [escolhidas, setEscolhidas] = useState(null);
  const [salvando, setSalvando] = useState(false);
  const [aviso, setAviso] = useState(null);
  const [erro, setErro] = useState(null);
  const atividades = escolhidas ?? jaUsadas;
  const faltam = aliquotasDaLei(atividades, gravadas);
  const outroRegime = !["Lucro Presumido", "Nao Definido", null, undefined, ""].includes(
    empresa?.regime_tributario
  );

  const preencher = async () => {
    setSalvando(true);
    setAviso(null);
    setErro(null);
    try {
      const { error } = await supabase
        .from("aliquota_imposto")
        .insert(faltam.map((l) => ({ ...l, empresa_id: empresa.id })));
      if (error) throw error;
      setAviso(`${faltam.length} alíquota(s) preenchida(s).`);
      await aoGravar();
    } catch (e) {
      setErro(
        moduloNaoInstalado(e) || e?.code === "23514"
          ? "Falta aplicar a migração 0206 no banco."
          : "Não foi possível gravar: " + (e?.message || "erro")
      );
    } finally {
      setSalvando(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Preencher pela lei (Lucro Presumido)</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {outroRegime ? (
          <p className="text-sm text-amber-800">
            Esta empresa está como {empresa.regime_tributario}. O preenchimento automático só existe
            para Lucro Presumido.
          </p>
        ) : (
          <>
            <p className="text-sm text-slate-600">
              Marque o que a empresa faz. Regras conferidas em {formatarDataBR(CONFERIDA_EM)}. O que
              você cadastrou à mão não é alterado.
            </p>
            <div className="grid sm:grid-cols-2 gap-2">
              {ATIVIDADES.map((a) => (
                <div key={a.id} className="flex items-center gap-2 text-sm">
                  <Checkbox
                    id={`atividade-${a.id}`}
                    checked={atividades.includes(a.id)}
                    disabled={salvando}
                    onCheckedChange={(v) =>
                      setEscolhidas(
                        v === true ? [...atividades, a.id] : atividades.filter((x) => x !== a.id)
                      )
                    }
                  />
                  <label htmlFor={`atividade-${a.id}`}>{a.nome}</label>
                </div>
              ))}
            </div>
            <Button size="sm" disabled={salvando || faltam.length === 0} onClick={preencher}>
              <Wand2 className="w-4 h-4 mr-1" />
              {salvando
                ? "Gravando..."
                : faltam.length
                  ? `Preencher ${faltam.length} alíquota(s)`
                  : "Nada a preencher"}
            </Button>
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
            {atividades.length > 0 && (
              <div className="space-y-2">
                <h4 className="text-sm font-semibold">Benefícios e exceções para conferir</h4>
                <ul className="space-y-2 text-sm">
                  {beneficiosDas(atividades).map((b) => (
                    <li key={b.titulo} className="rounded border p-2">
                      <p className="font-medium">{b.titulo}</p>
                      <p className="text-slate-600">{b.condicao}</p>
                      <p className="text-xs text-slate-500">{b.base}</p>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <ul className="list-disc pl-5 text-xs text-slate-600 space-y-1">
              {AVISOS.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          </>
        )}
      </CardContent>
    </Card>
  );
}

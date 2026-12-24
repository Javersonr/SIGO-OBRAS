import React, { useState } from "react";
import { useEmpresa } from "@/Layout";
import EntityCombobox from "@/components/shared/EntityCombobox";
import SheetModalComponent from "@/components/ui/sheet-modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Calendar, AlertCircle } from "lucide-react";
import { toast } from "sonner";
import { dataPorExtenso, hojeLocalISO, somarDias } from "@/lib/data-calendario";
import { gravar, porQueNaoGravou } from "@/lib/ferramental-movimento";

export default function AgendarManutencaoModal({ open, onOpenChange, ferramentas, onSave }) {
  const { empresaAtiva } = useEmpresa();
  const [ferramenta, setFerramenta] = useState(null);
  const [intervalo, setIntervalo] = useState(30);
  const [loading, setLoading] = useState(false);

  const dias = parseInt(intervalo);
  const proximaData = dias > 0 ? somarDias(hojeLocalISO(), dias) : "";

  const handleSalvar = async () => {
    setLoading(true);
    try {
      const { id, codigo, descricao, numero_serie } = ferramenta;
      await gravar([
        {
          tabela: "ferramenta",
          id,
          dados: { intervalo_manutencao_dias: dias, alerta_manutencao: false },
        },
        // depois e sozinha: o intervalo faz o banco calcular outra próxima
        { tabela: "ferramenta", id, dados: { proxima_manutencao: proximaData } },
        {
          tabela: "manutencao_ferramenta",
          dados: {
            empresa_id: empresaAtiva.id,
            ferramenta_id: id,
            ferramenta_codigo: codigo,
            ferramenta_descricao: descricao,
            ferramentas: [{ ferramenta_id: id, codigo, descricao, numero_serie }],
            tipo_manutencao: "Preventiva",
            data_prevista: proximaData,
            status: "Agendada",
            descricao: `Manutenção preventiva programada (intervalo: ${dias} dias)`,
          },
        },
      ]);

      toast.success("Manutenção preventiva agendada");
      onSave?.();
      onOpenChange(false);
    } catch (error) {
      console.error("Erro:", error);
      toast.error(porQueNaoGravou(error));
    } finally {
      setLoading(false);
    }
  };

  return (
    <SheetModalComponent
      open={open}
      onOpenChange={onOpenChange}
      title="Agendar Manutenção Preventiva"
      footer={
        <div className="flex justify-end gap-3">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button
            onClick={handleSalvar}
            disabled={loading || !ferramenta || !proximaData}
            className="bg-amber-500 hover:bg-amber-600"
          >
            {loading ? "Agendando..." : "Confirmar Agendamento"}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div>
          <Label>Ferramenta</Label>
          <EntityCombobox
            items={ferramentas}
            value={ferramenta?.id}
            onValueChange={(_id, escolhida) => {
              setFerramenta(escolhida);
              setIntervalo(escolhida.intervalo_manutencao_dias || 30);
            }}
            getLabel={(f) => `${f.codigo} - ${f.descricao}`}
            placeholder="Escolha a ferramenta"
            className="mt-1"
          />
        </div>

        {/* Intervalo */}
        <div>
          <Label>Intervalo de Manutenção (dias)</Label>
          <Input
            type="number"
            value={intervalo}
            onChange={(e) => setIntervalo(e.target.value)}
            min="1"
            className="mt-1"
          />
        </div>

        {/* Próxima Data */}
        {proximaData && (
          <div className="bg-amber-50 border border-amber-200 rounded-lg p-4">
            <div className="flex items-center gap-2 mb-2">
              <Calendar className="w-5 h-5 text-amber-600" />
              <p className="font-semibold text-amber-900">Próxima Manutenção</p>
            </div>
            <p className="text-2xl font-bold text-amber-700">
              {dataPorExtenso(proximaData, {
                day: "2-digit",
                month: "long",
                year: "numeric",
              })}
            </p>
          </div>
        )}

        {/* Alerta */}
        <div className="flex items-start gap-2 text-sm text-slate-600 bg-blue-50 p-3 rounded-lg">
          <AlertCircle className="w-4 h-4 text-blue-600 mt-0.5 flex-shrink-0" />
          <p>
            A aba Manutenção mostra quando faltarem 7 dias. Se a manutenção atrasar, o gestor recebe
            um aviso no SIGO.
          </p>
        </div>
      </div>
    </SheetModalComponent>
  );
}

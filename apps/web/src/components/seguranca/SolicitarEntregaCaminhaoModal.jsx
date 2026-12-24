import React, { useEffect, useState } from "react";
import { Search, Truck } from "lucide-react";
import { toast } from "sonner";
import { sigo } from "@/api/sigoClient";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { matchBusca } from "@/lib/busca";
import SolicitarEntregaFerramentasModal from "./SolicitarEntregaFerramentasModal";

/** Escolhe o caminhão. Depois, a lista é a mesma tela do pedido do funcionário. */
export default function SolicitarEntregaCaminhaoModal({
  open,
  onOpenChange,
  empresaAtiva,
  user,
  onSuccess,
}) {
  const [caminhoes, setCaminhoes] = useState(null);
  const [caminhao, setCaminhao] = useState(null);
  const [busca, setBusca] = useState("");

  useEffect(() => {
    if (!open || !empresaAtiva?.id) return;
    setCaminhao(null);
    setBusca("");
    setCaminhoes(null);
    sigo.entities.Caminhao.filter({ empresa_id: empresaAtiva.id, ativo: true }, "placa")
      .then(setCaminhoes)
      .catch((erro) => {
        console.error("Erro ao carregar caminhões:", erro);
        toast.error("Não deu para carregar os caminhões. Feche e abra de novo.");
      });
  }, [open, empresaAtiva?.id]);

  if (caminhao)
    return (
      <SolicitarEntregaFerramentasModal
        open={open}
        onOpenChange={onOpenChange}
        caminhao={caminhao}
        onTrocarCaminhao={() => {
          setCaminhao(null);
          setBusca("");
        }}
        empresaAtiva={empresaAtiva}
        user={user}
        onSuccess={onSuccess}
      />
    );

  const achados = (caminhoes ?? []).filter((c) => matchBusca(busca, c.placa, c.modelo));

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-full h-full overflow-y-auto p-0"
        data-fullscreen-modal
      >
        <SheetHeader className="px-6 py-4 border-b sticky top-0 bg-white z-10">
          <SheetTitle>Solicitar Entrega para Caminhão</SheetTitle>
        </SheetHeader>

        <div className="p-6">
          <label className="text-sm font-semibold text-slate-700 block mb-3">
            Selecione o Caminhão
          </label>
          <div className="relative mb-4">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input
              type="text"
              placeholder="Buscar por placa ou modelo..."
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              className="w-full pl-9 pr-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>
          <div className="space-y-2">
            {achados.map((c) => (
              <button
                key={c.id}
                onClick={() => setCaminhao(c)}
                className="w-full flex items-center gap-4 p-4 border border-slate-200 rounded-lg hover:bg-slate-50 hover:border-slate-300 transition-all text-left"
              >
                <div className="w-10 h-10 bg-amber-100 rounded-lg flex items-center justify-center flex-shrink-0">
                  <Truck className="w-5 h-5 text-amber-600" />
                </div>
                <div>
                  <p className="font-semibold text-slate-800">{c.placa}</p>
                  <p className="text-sm text-slate-500">{c.modelo || "Sem modelo"}</p>
                </div>
              </button>
            ))}
            {achados.length === 0 && (
              <p className="text-center text-slate-400 py-8">
                {caminhoes ? "Nenhum caminhão encontrado" : "Carregando..."}
              </p>
            )}
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}

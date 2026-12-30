import React, { useEffect, useState } from "react";
import { sigo } from "@/api/sigoClient";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { X } from "lucide-react";
import { porQueNaoGravou } from "@/lib/ferramental-movimento";
import { comUnidade, criarReserva, quantidadePorProjeto } from "@/lib/reservas-estoque";

export default function ReservaMateriaisModal({
  open,
  onOpenChange,
  saldosSelecionados,
  projetos,
  empresaAtiva,
  user,
  onSave,
  saldos,
}) {
  const [projetosSelecionados, setProjetosSelecionados] = useState([]);
  // só o que a pessoa mudou, por saldo: o resto acompanha o disponível e o número de projetos
  const [digitadas, setDigitadas] = useState({});
  const [tirados, setTirados] = useState([]);
  const [dataNecessidade, setDataNecessidade] = useState("");
  const [observacoes, setObservacoes] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setProjetosSelecionados([]);
    setDigitadas({});
    setTirados([]);
    setDataNecessidade("");
    setObservacoes("");
  }, [open]);

  const saldosValidos = saldosSelecionados
    .map((id) => saldos.find((s) => s.id === id))
    .filter((s) => s && (s.quantidade_disponivel || 0) > 0);
  const saldosIgnorados = saldosSelecionados.length - saldosValidos.length;
  const itens = saldosValidos.filter((s) => !tirados.includes(s.id));
  const quantidadeDe = (saldo) =>
    digitadas[saldo.id] ??
    quantidadePorProjeto(saldo.quantidade_disponivel, projetosSelecionados.length);

  const toggleProjeto = (projetoId) => {
    setProjetosSelecionados((prev) =>
      prev.includes(projetoId) ? prev.filter((id) => id !== projetoId) : [...prev, projetoId]
    );
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const { numero, recusa } = await criarReserva(sigo, {
        empresa_id: empresaAtiva.id,
        projetos: projetos.filter((p) => projetosSelecionados.includes(p.id)),
        itens: itens.map((saldo) => ({ saldo, quantidade: quantidadeDe(saldo) })),
        data_necessidade: dataNecessidade,
        observacoes,
        solicitante_id: user?.id,
        solicitante_nome: user?.full_name,
      });
      if (recusa) {
        alert(recusa);
        return;
      }
      onOpenChange(false);
      onSave();
      alert(`✅ Reserva ${numero} criada com sucesso!`);
    } catch (error) {
      console.error("Erro ao criar reservas:", error);
      alert(porQueNaoGravou(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="p-0 flex flex-col" data-fullscreen-modal>
        <div className="sticky top-0 bg-white border-b p-6 z-10 flex-shrink-0 flex items-center justify-between">
          <SheetHeader className="flex-1">
            <SheetTitle>Criar Reservas de Materiais</SheetTitle>
          </SheetHeader>
          <button
            onClick={() => onOpenChange(false)}
            className="ml-4 p-2 hover:bg-slate-100 rounded-lg lg:hidden"
          >
            <X className="w-5 h-5 text-slate-600" />
          </button>
        </div>

        <div className="p-6 flex-1 overflow-y-auto space-y-6">
          <div>
            <Label className="text-base font-semibold block mb-1">Selecione os Projetos *</Label>
            <p className="text-xs text-slate-500 mb-3">
              Clique nos projetos para selecionar/deselecionar.
            </p>
            {projetos.length === 0 ? (
              <p className="text-sm text-slate-400 text-center py-4 border border-dashed border-slate-200 rounded-lg">
                Nenhum projeto ativo encontrado
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {projetos.map((p) => {
                  const selected = projetosSelecionados.includes(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => toggleProjeto(p.id)}
                      className={`px-4 py-2 rounded-full border-2 text-sm font-medium transition-all ${
                        selected
                          ? "border-blue-500 bg-blue-500 text-white shadow-md"
                          : "border-slate-300 bg-white text-slate-700 hover:border-blue-300 hover:bg-blue-50"
                      }`}
                    >
                      {selected ? "✓ " : ""}
                      {p.nome}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="bg-slate-50 p-4 rounded-lg">
            {saldosIgnorados > 0 && (
              <p className="text-xs text-amber-600 mb-2">
                ⚠️ {saldosIgnorados} item(ns) ignorado(s) por não ter estoque disponível
              </p>
            )}
            <table className="w-full text-sm text-slate-600">
              <thead>
                <tr className="text-xs text-slate-500">
                  <th className="pb-2 text-left font-medium">Material</th>
                  <th className="pb-2 px-3 text-right font-medium">Disponível</th>
                  <th className="pb-2 w-28 text-left font-medium">
                    Reservar *{projetosSelecionados.length > 1 && " em cada projeto"}
                  </th>
                </tr>
              </thead>
              <tbody>
                {itens.map((saldo) => (
                  <tr key={saldo.id} className="border-t border-slate-200">
                    <td className="py-2">
                      <p className="font-medium">
                        {saldo.material_descricao || saldo.material_codigo}
                      </p>
                      <p className="text-xs text-slate-400">
                        {saldo.material_codigo}
                        {itens.length > 1 && (
                          <button
                            type="button"
                            aria-label={`Tirar ${saldo.material_descricao || saldo.material_codigo}`}
                            onClick={() => setTirados((antes) => [...antes, saldo.id])}
                            className="px-2 py-1 text-red-600 hover:underline"
                          >
                            Tirar
                          </button>
                        )}
                      </p>
                    </td>
                    <td className="py-2 px-3 text-right whitespace-nowrap">
                      {comUnidade(saldo.quantidade_disponivel, saldo.unidade)}
                    </td>
                    <td className="py-2">
                      <Input
                        type="number"
                        min="0"
                        step="any"
                        aria-label={`Quantidade de ${saldo.material_descricao || saldo.material_codigo}`}
                        value={quantidadeDe(saldo)}
                        onChange={(e) =>
                          setDigitadas((antes) => ({ ...antes, [saldo.id]: e.target.value }))
                        }
                        className="bg-white"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div>
            <Label>Data de Necessidade</Label>
            <Input
              type="date"
              value={dataNecessidade}
              onChange={(e) => setDataNecessidade(e.target.value)}
              className="mt-1.5"
            />
            <p className="text-xs text-slate-500 mt-1">
              Sem a baixa, a reserva é cancelada sozinha 3 dias depois desta data.
            </p>
          </div>

          <div>
            <Label>Observações</Label>
            <Textarea
              value={observacoes}
              onChange={(e) => setObservacoes(e.target.value)}
              placeholder="Observações sobre as reservas..."
              className="mt-1.5"
              rows={3}
            />
          </div>
        </div>

        <div className="sticky bottom-0 bg-white border-t p-6 flex-shrink-0 flex justify-end gap-3">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button
            onClick={handleSave}
            disabled={saving || projetosSelecionados.length === 0 || itens.length === 0}
            className="bg-amber-500 hover:bg-amber-600"
          >
            {saving ? "Salvando..." : `Criar Reservas (${projetosSelecionados.length} projeto(s))`}
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}

import React, { useEffect, useState } from "react";
import { Check, ChevronsUpDown, X } from "lucide-react";
import { sigo } from "@/api/sigoClient";
import EntityCombobox from "@/components/shared/EntityCombobox";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { matchBusca } from "@/lib/busca";
import { porQueNaoGravou } from "@/lib/ferramental-movimento";
import { comUnidade, criarReserva } from "@/lib/reservas-estoque";

const VAZIA = {
  projetos_ids: [],
  saldo_id: "",
  quantidade: "",
  data_necessidade: "",
  observacoes: "",
};

/** "Reservar Item" (pages/Estoque.jsx): um material com saldo, para um ou mais projetos. */
export default function ReservarItemModal({
  open,
  onOpenChange,
  projetos,
  saldos,
  empresaAtiva,
  user,
  onSave,
}) {
  const [listaDeProjetos, setListaDeProjetos] = useState(false);
  const [form, setForm] = useState(VAZIA);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) setForm(VAZIA);
  }, [open]);

  const mudar = (campos) => setForm((antes) => ({ ...antes, ...campos }));
  const trocarProjeto = (id) =>
    setForm((antes) => ({
      ...antes,
      projetos_ids: antes.projetos_ids.includes(id)
        ? antes.projetos_ids.filter((outro) => outro !== id)
        : [...antes.projetos_ids, id],
    }));

  const escolhidos = projetos.filter((p) => form.projetos_ids.includes(p.id));
  const saldo = saldos.find((s) => s.id === form.saldo_id);

  const reservar = async () => {
    setSaving(true);
    try {
      const { numero, recusa } = await criarReserva(sigo, {
        empresa_id: empresaAtiva.id,
        projetos: escolhidos,
        itens: saldo ? [{ saldo, quantidade: form.quantidade }] : [],
        data_necessidade: form.data_necessidade,
        observacoes: form.observacoes,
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
      console.error("Erro ao criar reserva:", error);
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
            <SheetTitle>Nova Reserva de Material</SheetTitle>
          </SheetHeader>
          <button
            onClick={() => onOpenChange(false)}
            className="ml-4 p-2 hover:bg-slate-100 rounded-lg lg:hidden"
          >
            <X className="w-5 h-5 text-slate-600" />
          </button>
        </div>
        <div className="p-6 flex-1 overflow-y-auto space-y-4">
          <div>
            <Label className="text-sm font-semibold block mb-2">
              Projeto(s) * <span className="text-xs font-normal text-slate-500">(um ou mais)</span>
            </Label>
            {/* modal: rola e fecha certo dentro da janela, como no EntityCombobox */}
            <Popover open={listaDeProjetos} onOpenChange={setListaDeProjetos} modal>
              <PopoverTrigger asChild>
                <Button variant="outline" role="combobox" className="w-full justify-between">
                  {escolhidos.length === 0
                    ? "Buscar projetos..."
                    : `${escolhidos.length} projeto(s) selecionado(s)`}
                  <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-[400px] max-w-[calc(100vw-2rem)] p-0" align="start">
                <Command filter={(_id, busca, [nome]) => Number(matchBusca(busca, nome))}>
                  <CommandInput placeholder="Buscar projeto..." />
                  <CommandList>
                    <CommandEmpty>Nenhum projeto encontrado.</CommandEmpty>
                    <CommandGroup>
                      {projetos.map((p) => (
                        <CommandItem
                          key={p.id}
                          // o nome pode repetir: o id separa um projeto do outro, e a busca olha só o nome
                          value={p.id}
                          keywords={[p.nome || ""]}
                          onSelect={() => trocarProjeto(p.id)}
                          // o clique não tira o cursor da busca: dá para procurar o próximo em seguida
                          onMouseDown={(e) => e.preventDefault()}
                        >
                          <Check
                            className={`mr-2 h-4 w-4 ${escolhidos.includes(p) ? "opacity-100" : "opacity-0"}`}
                          />
                          {p.nome}
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
            {escolhidos.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mt-2">
                {escolhidos.map((p) => (
                  <span
                    key={p.id}
                    className="inline-flex items-center gap-1 bg-blue-100 text-blue-700 text-xs px-2 py-1 rounded-full"
                  >
                    {p.nome}
                    <button
                      type="button"
                      onClick={() => trocarProjeto(p.id)}
                      className="hover:text-blue-900 font-bold"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div>
            <Label>Material *</Label>
            <EntityCombobox
              className="mt-1.5"
              items={saldos.filter((s) => (s.quantidade_disponivel || 0) > 0)}
              value={form.saldo_id}
              onValueChange={(id) => mudar({ saldo_id: id })}
              getLabel={(s) => s.material_descricao || s.material_codigo}
              getSearchText={(s) => `${s.material_codigo || ""} ${s.almoxarifado_nome || ""}`}
              renderItem={(s) => (
                <div className="flex flex-col">
                  <span className="font-medium">{s.material_descricao || s.material_codigo}</span>
                  <span className="text-xs text-slate-500">
                    {[
                      s.material_codigo,
                      s.almoxarifado_nome,
                      `Disponível: ${comUnidade(s.quantidade_disponivel, s.unidade)}`,
                    ]
                      .filter(Boolean)
                      .join(" • ")}
                  </span>
                </div>
              )}
              placeholder="Buscar material..."
              searchPlaceholder="Buscar material..."
              emptyText="Nenhum material com saldo disponível."
              contentClassName="w-[400px] max-w-[calc(100vw-2rem)]"
            />
          </div>

          <div>
            <Label>
              Quantidade a Reservar *
              {escolhidos.length > 1 && (
                <span className="font-normal text-slate-500"> (em cada projeto)</span>
              )}
            </Label>
            <Input
              type="number"
              min="0"
              step="any"
              value={form.quantidade}
              onChange={(e) => mudar({ quantidade: e.target.value })}
              placeholder="0"
              className="mt-1.5"
            />
            {saldo && (
              <p className="text-xs text-slate-500 mt-1">
                Disponível: {comUnidade(saldo.quantidade_disponivel, saldo.unidade)}
              </p>
            )}
          </div>

          <div>
            <Label>Data de Necessidade</Label>
            <Input
              type="date"
              value={form.data_necessidade}
              onChange={(e) => mudar({ data_necessidade: e.target.value })}
              className="mt-1.5"
            />
            <p className="text-xs text-slate-500 mt-1">
              Sem a baixa, a reserva é cancelada sozinha 3 dias depois desta data.
            </p>
          </div>

          <div>
            <Label>Observações</Label>
            <Textarea
              value={form.observacoes}
              onChange={(e) => mudar({ observacoes: e.target.value })}
              placeholder="Observações sobre a reserva..."
              className="mt-1.5"
              rows={3}
            />
          </div>

          <div className="flex gap-3 pt-4">
            <Button variant="outline" onClick={() => onOpenChange(false)} className="flex-1">
              Cancelar
            </Button>
            <Button
              onClick={reservar}
              disabled={saving}
              className="flex-1 bg-amber-500 hover:bg-amber-600"
            >
              {saving ? "Salvando..." : "Confirmar Reserva"}
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}

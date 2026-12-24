import { normalizarTexto } from "@/lib/busca";
import React, { useState } from "react";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { sigo } from "@/api/sigoClient";
import { Wrench, AlertCircle } from "lucide-react";
import { toast } from "sonner";
import { hojeLocalISO } from "@/lib/data-calendario";
import {
  almoxarifadoDe,
  gravar,
  porQueNaoGravou,
  proximoCodigo,
} from "@/lib/ferramental-movimento";
import { codigoRepetido, estaLivre } from "@/lib/ferramental-peca";

export default function ImportarFerramentasModal({ open, onOpenChange, itensNota, empresaAtiva }) {
  const [selecionados, setSelecionados] = useState({});
  const [salvando, setSalvando] = useState(false);
  const [ferramentasBanco, setFerramentasBanco] = useState([]);
  const [associacoes, setAssociacoes] = useState({});

  React.useEffect(() => {
    if (open && empresaAtiva?.id) {
      // o que ficou marcado de outra nota não vale para esta
      setSelecionados({});
      setAssociacoes({});
      loadFerramentasBanco();
    }
  }, [open, empresaAtiva?.id]);

  const lerCaminhoes = () =>
    sigo.entities.Caminhao.filter({ empresa_id: empresaAtiva.id, ativo: true });

  const loadFerramentasBanco = async () => {
    try {
      const [ferramentas, caminhoes] = await Promise.all([
        sigo.entities.Ferramenta.filter({ empresa_id: empresaAtiva.id, ativo: true }),
        lerCaminhoes(),
      ]);
      // a compra fica no almoxarifado: não entra na que está com alguém, no caminhão ou no conserto
      setFerramentasBanco(ferramentas.filter((f) => estaLivre(f, caminhoes)));
    } catch (error) {
      console.error("Erro ao carregar ferramentas:", error);
    }
  };

  const handleToggleItem = (index) => {
    setSelecionados((prev) => ({
      ...prev,
      [index]: !prev[index],
    }));
  };

  const handleAssociar = (indexItem, ferramentaId) => {
    setAssociacoes((prev) => ({
      ...prev,
      [indexItem]: ferramentaId,
    }));
  };

  const handleSalvarFeramentas = async () => {
    const itemsSelecionados = itensNota
      .map((item, i) => ({ item, index: i }))
      .filter(({ index }) => selecionados[index]);

    if (itemsSelecionados.length === 0) {
      toast.error("Selecione pelo menos um item");
      return;
    }

    setSalvando(true);
    try {
      const [cadastro, caminhoes, localizacao] = await Promise.all([
        sigo.entities.Ferramenta.filter({ empresa_id: empresaAtiva.id }),
        lerCaminhoes(),
        almoxarifadoDe(sigo.entities, empresaAtiva.id),
      ]);
      const lista = [];

      for (const { item, index } of itemsSelecionados) {
        const compra = {
          quantidade_estoque: Math.round(item.quantidade) || 1,
          valor_aquisicao: parseFloat(item.valor_unitario) || 0,
          data_aquisicao: hojeLocalISO(),
        };

        if (associacoes[index]) {
          const ferramenta = cadastro.find((f) => f.id === associacoes[index]);
          if (!ferramenta || !estaLivre(ferramenta, caminhoes)) {
            handleAssociar(index, "");
            loadFerramentasBanco();
            toast.error(
              `A ferramenta ligada a "${item.descricao}" não está mais no almoxarifado. Escolha outra ou deixe como nova.`
            );
            return;
          }
          const { id, quantidade_estoque, status, funcionario_id, localizacao: local } = ferramenta;
          // fica na lista lida: outro item da nota pode ser da mesma ferramenta
          ferramenta.quantidade_estoque = (quantidade_estoque ?? 1) + compra.quantidade_estoque;
          lista.push({
            tabela: "ferramenta",
            id,
            antes: { quantidade_estoque, status, funcionario_id, localizacao: local },
            dados: { ...compra, quantidade_estoque: ferramenta.quantidade_estoque },
          });
        } else {
          const { descricao } = item;
          const codigo =
            item.codigo && !codigoRepetido(cadastro, item.codigo)
              ? item.codigo
              : proximoCodigo(cadastro, "Ferramenta", descricao);
          const nova = {
            ...compra,
            empresa_id: empresaAtiva.id,
            codigo,
            qrcode_data: codigo,
            descricao,
            status: "Disponível",
            localizacao,
            valor_unitario: compra.valor_aquisicao,
            ativo: true,
            observacoes: `Importada da NF - ${descricao}`,
          };
          cadastro.push(nova);
          lista.push({ tabela: "ferramenta", dados: nova });
        }
      }

      await gravar(lista);

      const criadas = lista.filter(({ id }) => !id).length;
      toast.success(`${criadas} criada(s), ${lista.length - criadas} atualizada(s)`);
      onOpenChange(false);
    } catch (error) {
      console.error("Erro ao salvar ferramentas:", error);
      toast.error(porQueNaoGravou(error));
    } finally {
      setSalvando(false);
    }
  };

  const totalSelecionados = Object.values(selecionados).filter(Boolean).length;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="h-full overflow-y-auto p-0 flex flex-col"
        style={{ inset: "auto 0 0 256px", width: "calc(100% - 256px)", maxWidth: "none" }}
      >
        <SheetHeader className="p-6 border-b">
          <SheetTitle className="flex items-center gap-2">
            <Wrench className="w-5 h-5 text-amber-600" />
            Importar Ferramentas
          </SheetTitle>
          <p className="text-sm text-slate-500 mt-2">
            Selecione os itens da nota fiscal para criar ferramentas
          </p>
        </SheetHeader>

        <div className="flex-1 overflow-y-auto p-6">
          {itensNota.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full text-center">
              <AlertCircle className="w-12 h-12 text-slate-300 mb-4" />
              <p className="text-slate-500">Nenhum item disponível</p>
            </div>
          ) : (
            <div className="space-y-3">
              {itensNota.map((item, index) => {
                // item sem descrição/código NÃO pode casar todas as ferramentas
                const descItem = normalizarTexto(item.descricao);
                const codItem = normalizarTexto(item.codigo);
                const ferramentasSimilares = ferramentasBanco.filter(
                  (f) =>
                    (descItem && normalizarTexto(f.descricao).includes(descItem)) ||
                    (codItem && normalizarTexto(f.codigo).includes(codItem))
                );

                return (
                  <div
                    key={index}
                    className="flex items-start gap-4 p-4 border rounded-lg hover:bg-slate-50 transition-colors"
                  >
                    <Checkbox
                      checked={selecionados[index] || false}
                      onCheckedChange={() => handleToggleItem(index)}
                      className="mt-1"
                    />
                    <div className="flex-1 min-w-0 space-y-3">
                      <div>
                        <p className="font-medium text-slate-800 break-words">{item.descricao}</p>
                        <div className="grid grid-cols-3 gap-4 mt-2 text-xs text-slate-500">
                          <div>
                            <p className="text-slate-400">Código</p>
                            <p className="font-mono text-slate-700">{item.codigo || "-"}</p>
                          </div>
                          <div>
                            <p className="text-slate-400">Quantidade</p>
                            <p className="font-semibold text-slate-700">
                              {item.quantidade} {item.unidade}
                            </p>
                          </div>
                          <div>
                            <p className="text-slate-400">Valor Unit.</p>
                            <p className="font-semibold text-slate-700">
                              R$ {parseFloat(item.valor_unitario || 0).toFixed(2)}
                            </p>
                          </div>
                        </div>
                      </div>

                      {ferramentasSimilares.length > 0 && (
                        <div className="pl-4 border-l-2 border-blue-200 bg-blue-50 p-3 rounded">
                          <Label className="text-xs text-blue-700 mb-2 block">
                            Associar com ferramenta existente:
                          </Label>
                          <select
                            value={associacoes[index] || ""}
                            onChange={(e) => handleAssociar(index, e.target.value)}
                            className="w-full text-xs border rounded px-2 py-1.5 bg-white"
                          >
                            <option value="">Nova ferramenta</option>
                            {ferramentasSimilares.map((f) => (
                              <option key={f.id} value={f.id}>
                                {f.descricao} - N° Série: {f.numero_serie || "Sem N° Série"} -{" "}
                                {f.codigo}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="border-t p-6 space-y-3">
          {totalSelecionados > 0 && (
            <p className="text-sm text-slate-600">{totalSelecionados} item(ns) selecionado(s)</p>
          )}
          <div className="flex justify-end gap-3">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button
              onClick={handleSalvarFeramentas}
              disabled={totalSelecionados === 0 || salvando}
              className="bg-amber-500 hover:bg-amber-600"
            >
              {salvando ? "Criando..." : `Criar ${totalSelecionados} Ferramenta(s)`}
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}

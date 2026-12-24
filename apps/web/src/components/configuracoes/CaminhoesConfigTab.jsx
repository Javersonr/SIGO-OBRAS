import React, { useState, useEffect } from "react";
import { sigo } from "@/api/sigoClient";
import { useEmpresa } from "@/Layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Truck, Wrench, Search, Check, ChevronDown, ChevronUp } from "lucide-react";
import { toast } from "sonner";
import { hojeLocalISO } from "@/lib/data-calendario";
import { matchBusca } from "@/lib/busca";
import {
  estaLivre,
  estaNoCaminhao,
  somarUnidades,
  somarValor,
  unidades,
} from "@/lib/ferramental-peca";
import { movimentar, porQueNaoGravou } from "@/lib/ferramental-movimento";
import CampoQuantidade from "@/components/ferramental/CampoQuantidade";

function BotaoMover({ ferramenta, onMover, children, ...props }) {
  const [quantidade, setQuantidade] = useState(1);
  const tem = unidades(ferramenta);
  return (
    <div className="flex flex-wrap items-center justify-end gap-3">
      {tem > 1 && (
        <label className="flex items-center gap-1.5 whitespace-nowrap text-xs text-slate-500">
          Quantas
          <CampoQuantidade
            campo={Input}
            max={tem}
            valor={quantidade}
            onChange={setQuantidade}
            className="h-8 w-16 text-center"
          />
          de {tem}
        </label>
      )}
      <Button size="sm" onClick={() => onMover(quantidade)} {...props}>
        {children}
      </Button>
    </div>
  );
}

export default function CaminhoesConfigTab({ empresaAtiva }) {
  const [caminhoes, setCaminhoes] = useState([]);
  const [ferramentas, setFerramentas] = useState([]);
  const [loading, setLoading] = useState(true);
  const [expandedCaminhaoId, setExpandedCaminhaoId] = useState(null);
  const [searchFerramentas, setSearchFerramentas] = useState("");
  const [saving, setSaving] = useState(false);
  const { user } = useEmpresa();

  const loadData = async () => {
    if (!empresaAtiva?.id) return;
    setLoading(true);
    try {
      const [cam, ferr] = await Promise.all([
        sigo.entities.Caminhao.filter({ empresa_id: empresaAtiva.id, ativo: true }),
        sigo.entities.Ferramenta.filter({ empresa_id: empresaAtiva.id, ativo: true }),
      ]);
      setCaminhoes(cam.sort((a, b) => (a.placa || "").localeCompare(b.placa || "")));
      setFerramentas(ferr);
    } catch {
      toast.error("Erro ao carregar dados");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [empresaAtiva?.id]);

  const getFerramentasCaminhao = (caminhao) =>
    ferramentas.filter((f) => estaNoCaminhao(f, caminhao));

  const toggleCaminhao = (caminhaoId) => {
    setExpandedCaminhaoId(expandedCaminhaoId === caminhaoId ? null : caminhaoId);
    setSearchFerramentas("");
  };

  const moverFerramenta = async (ferramenta, quantidade, caminhao) => {
    setSaving(true);
    try {
      await movimentar(sigo.entities, empresaAtiva.id, [
        {
          peca: ferramenta,
          quantidade,
          ...(caminhao
            ? {
                tipo_movimentacao: "Movimentação para Caminhão",
                caminhao_id: caminhao.id,
                caminhao_placa: caminhao.placa,
              }
            : { tipo_movimentacao: "Devolução" }),
          data_movimentacao: hojeLocalISO(),
          usuario_id: user?.id,
          usuario_nome: user?.full_name,
        },
      ]);
      toast.success(caminhao ? "Ferramenta vinculada" : "Ferramenta desvinculada");
      await loadData();
    } catch (error) {
      console.error("Erro ao mover ferramenta:", error);
      toast.error(porQueNaoGravou(error));
    } finally {
      setSaving(false);
    }
  };

  const selectedCaminhao = expandedCaminhaoId
    ? caminhoes.find((c) => c.id === expandedCaminhaoId)
    : null;
  const ferramentasDoCaminhao = selectedCaminhao ? getFerramentasCaminhao(selectedCaminhao) : [];
  const paraAdicionar = ferramentas
    .filter((f) => estaLivre(f, caminhoes) && matchBusca(searchFerramentas, f.codigo, f.descricao))
    .sort((a, b) => (a.descricao || "").localeCompare(b.descricao || ""));

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Truck className="w-5 h-5 text-slate-600" />
            Caminhões ({caminhoes.length})
          </CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <p className="text-center text-slate-500 py-8">Carregando...</p>
          ) : caminhoes.length === 0 ? (
            <div className="text-center py-12 text-slate-400">
              <Truck className="w-12 h-12 mx-auto mb-3 opacity-30" />
              <p>Nenhum caminhão cadastrado</p>
            </div>
          ) : (
            <div className="space-y-3">
              {caminhoes.map((c) => {
                const ferrs = getFerramentasCaminhao(c);
                const valorTotal = somarValor(ferrs);

                return (
                  <Card key={c.id} className="border border-slate-200">
                    <div className="p-4">
                      <div className="flex items-start justify-between">
                        <div className="flex-1">
                          <div className="flex items-center gap-2 mb-2">
                            <span className="font-bold text-base font-mono">{c.placa}</span>
                            {c.marca && <span className="text-slate-500 text-sm">{c.marca}</span>}
                            {c.modelo && <span className="text-slate-500 text-sm">{c.modelo}</span>}
                          </div>
                          <div className="flex items-center gap-3 flex-wrap">
                            <Badge variant="outline" className="text-xs">
                              <Wrench className="w-3 h-3 mr-1" />
                              {somarUnidades(ferrs)} ferramentas
                            </Badge>
                            {valorTotal > 0 && (
                              <span className="text-xs text-slate-600">
                                R$ {valorTotal.toFixed(2)}
                              </span>
                            )}
                          </div>
                        </div>
                        <Button
                          onClick={() => toggleCaminhao(c.id)}
                          variant="outline"
                          className="gap-2"
                        >
                          {expandedCaminhaoId === c.id ? (
                            <ChevronUp className="w-4 h-4" />
                          ) : (
                            <ChevronDown className="w-4 h-4" />
                          )}
                          Ferramentas
                        </Button>
                      </div>
                    </div>
                    {/* Lista expansível de ferramentas */}
                    {expandedCaminhaoId === c.id && (
                      <div className="mt-4 pt-4 border-t border-slate-200 space-y-4">
                        {/* Ferramentas Vinculadas */}
                        {ferramentasDoCaminhao.length > 0 && (
                          <div>
                            <h4 className="font-semibold text-sm mb-2 flex items-center gap-2 text-green-700">
                              <Check className="w-4 h-4" />
                              Ferramentas Vinculadas ({somarUnidades(ferramentasDoCaminhao)})
                            </h4>
                            <div className="space-y-2">
                              {ferramentasDoCaminhao.map((f) => {
                                const temLaudo = f.laudo_url && f.laudo_url.trim() !== "";
                                return (
                                  <div
                                    key={f.id}
                                    className="flex items-center justify-between p-3 rounded-lg bg-green-50 border border-green-200"
                                  >
                                    <div className="flex-1">
                                      <div className="flex items-center gap-2">
                                        <span className="text-xs font-mono font-semibold text-amber-600">
                                          {f.codigo}
                                        </span>
                                        {temLaudo && (
                                          <Badge className="bg-blue-100 text-blue-700 text-xs">
                                            📄 Laudo
                                          </Badge>
                                        )}
                                      </div>
                                      <p className="text-sm text-slate-800">{f.descricao}</p>
                                    </div>
                                    <BotaoMover
                                      ferramenta={f}
                                      onMover={(quantidade) => moverFerramenta(f, quantidade)}
                                      disabled={saving}
                                      variant="outline"
                                      className="text-red-600 hover:bg-red-50"
                                    >
                                      Remover
                                    </BotaoMover>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {/* Ferramentas Disponíveis */}
                        <div>
                          <h4 className="font-semibold text-sm mb-2">Ferramentas Disponíveis</h4>

                          <div className="relative mb-4">
                            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                            <Input
                              placeholder="Buscar por código ou descrição..."
                              value={searchFerramentas}
                              onChange={(e) => setSearchFerramentas(e.target.value)}
                              className="pl-9"
                            />
                          </div>

                          <div className="max-h-64 overflow-y-auto border border-slate-200 rounded-lg">
                            {paraAdicionar.length === 0 ? (
                              <div className="p-4 text-center text-slate-500">
                                <p className="text-sm">Nenhuma ferramenta disponível</p>
                              </div>
                            ) : (
                              <div className="space-y-1 p-2">
                                {paraAdicionar.map((f) => {
                                  return (
                                    <div
                                      key={f.id}
                                      className="flex items-center justify-between p-3 rounded-lg border border-slate-200 hover:bg-slate-50"
                                    >
                                      <div className="flex-1">
                                        <span className="text-xs font-mono font-semibold text-amber-600">
                                          {f.codigo}
                                        </span>
                                        <p className="text-sm text-slate-800">{f.descricao}</p>
                                        {f.valor_unitario > 0 && (
                                          <p className="text-xs text-slate-600">
                                            R$ {f.valor_unitario.toFixed(2)}
                                          </p>
                                        )}
                                      </div>
                                      <BotaoMover
                                        ferramenta={f}
                                        onMover={(quantidade) => moverFerramenta(f, quantidade, c)}
                                        disabled={saving}
                                        className="bg-green-600 hover:bg-green-700"
                                      >
                                        Adicionar
                                      </BotaoMover>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    )}
                  </Card>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </>
  );
}

import { matchBusca } from "@/lib/busca";
import React, { useState, useEffect } from "react";
import { sigo } from "@/api/sigoClient";
import { safeParseJSON } from "@/lib/json-utils";
import { useEmpresa } from "@/Layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Calendar, Clock, Search, AlertTriangle, Wrench, CheckCircle2, X, Eye } from "lucide-react";
import { toast } from "sonner";

import ManutencaoDetalheModal from "./ManutencaoDetalheModal";
import AgendarManutencaoModal from "./AgendarManutencaoModal";
import ManutencaoEditarModal from "./ManutencaoEditarModal";
import { formatarDataBR, estaVencido } from "@/lib/financeiro-utils";
import { diasAte } from "@/lib/data-calendario";
import { mudarManutencao, porQueNaoGravou } from "@/lib/ferramental-movimento";

export default function ManutencaoTab() {
  const { empresaAtiva } = useEmpresa();
  const [manutencoes, setManutencoes] = useState([]);
  const [ferramentas, setFerramentas] = useState([]);
  const [loading, setLoading] = useState(false);
  const [busca, setBusca] = useState("");
  const [filtroStatus, setFiltroStatus] = useState("Todas");
  const [showDetalhe, setShowDetalhe] = useState(false);
  const [showAgendar, setShowAgendar] = useState(false);
  const [selecionado, setSelecionado] = useState(null); // um dos pedidos
  const [alertas, setAlertas] = useState({ atrasadas: 0, preventivas: [] });
  const [showEditar, setShowEditar] = useState(false);
  const [concluindo, setConcluindo] = useState(false);
  const [gravando, setGravando] = useState(false);

  useEffect(() => {
    if (empresaAtiva?.id) {
      loadData();
    }
  }, [empresaAtiva?.id]);

  const loadData = async () => {
    setLoading(true);
    try {
      const [manus, ferrs] = await Promise.all([
        sigo.entities.ManutencaoFerramenta.filter(
          { empresa_id: empresaAtiva.id },
          "-data_prevista"
        ),
        sigo.entities.Ferramenta.filter({ empresa_id: empresaAtiva.id, ativo: true }),
      ]);

      setManutencoes(manus);
      setFerramentas(ferrs);
      calcularAlertas(manus, ferrs);
    } catch (error) {
      console.error("Erro ao carregar manutenções:", error);
      toast.error("Erro ao carregar dados");
    } finally {
      setLoading(false);
    }
  };

  const isAtrasada = (manutencao) =>
    manutencao.status === "Agendada" && estaVencido(manutencao.data_prevista);

  const calcularAlertas = (manus, ferrs) => {
    // Manutenções agendadas atrasadas
    const atrasadas = manus.filter(isAtrasada).length;

    // a preventiva que venceu sem ninguém abrir pedido também aparece
    const preventivas = ferrs.filter((f) => {
      const dias = diasAte(f.proxima_manutencao);
      return dias !== null && dias <= 7 && !["Inativo", "Sucata"].includes(f.status);
    });

    setAlertas({ atrasadas, preventivas });
  };

  const handleEditar = (pedido, concluir = false) => {
    setSelecionado(pedido);
    setConcluindo(concluir);
    setShowEditar(true);
  };

  const mudarStatus = async ({ principal, extras }, status) => {
    setGravando(true);
    try {
      await mudarManutencao(sigo.entities, [principal, ...extras], { status });
      toast.success(status === "Cancelada" ? "Pedido reprovado." : "Pedido aprovado!");
      await loadData();
    } catch (error) {
      console.error("Erro ao mudar o pedido:", error);
      toast.error(porQueNaoGravou(error));
    } finally {
      setGravando(false);
    }
  };

  const getNumeroFerramentas = (manutencao) => {
    const lista = safeParseJSON(manutencao.ferramentas, []);
    return lista.length > 0 ? lista.length : 1;
  };

  const handleVisualizar = (pedido) => {
    setSelecionado(pedido);
    setShowDetalhe(true);
  };

  const getStatusColor = (status) => {
    const colors = {
      Agendada: "bg-blue-100 text-blue-800",
      "Em Andamento": "bg-yellow-100 text-yellow-800",
      Concluída: "bg-green-100 text-green-800",
      Cancelada: "bg-red-100 text-red-800",
    };
    return colors[status] || "bg-slate-100 text-slate-800";
  };

  const getTipoIcon = (tipo) => {
    const icons = {
      Preventiva: Clock,
      Corretiva: Wrench,
      Preditiva: AlertTriangle,
      Inspeção: Eye,
    };
    return icons[tipo] || Clock;
  };

  // Agrupar manutenções: registros criados dentro de 60s são do mesmo pedido
  const pedidos = React.useMemo(() => {
    const grupos = [];
    const usados = new Set();

    for (const m of manutencoes) {
      if (usados.has(m.id)) continue;

      // Se já tem ferramentas JSON (novo fluxo), é um pedido único
      const ferramentasJson = safeParseJSON(m.ferramentas, []);

      if (ferramentasJson.length > 0) {
        grupos.push({ principal: m, extras: [], ferramentasList: ferramentasJson });
        usados.add(m.id);
        continue;
      }

      // Agrupar por proximidade de tempo (60s) + mesmo status + mesma descricao
      const mTime = new Date(m.created_date).getTime();
      const irmãos = manutencoes.filter((outro) => {
        if (outro.id === m.id || usados.has(outro.id)) return false;
        if (safeParseJSON(outro.ferramentas, []).length > 0) return false;
        const diff = Math.abs(new Date(outro.created_date).getTime() - mTime);
        return diff <= 60000 && outro.status === m.status && outro.descricao === m.descricao;
      });

      const todos = [m, ...irmãos];
      todos.forEach((t) => usados.add(t.id));
      grupos.push({
        principal: m,
        extras: irmãos,
        ferramentasList: todos.map((t) => ({
          codigo: t.ferramenta_codigo,
          descricao: t.ferramenta_descricao,
          numero_serie: t.numero_serie || "",
        })),
      });
    }

    return grupos;
  }, [manutencoes]);

  // procura no pedido inteiro: achar uma ferramenta não esconde as outras do mesmo pedido
  const naTela = pedidos.filter(
    ({ principal, ferramentasList }) =>
      (filtroStatus === "Todas" || principal.status === filtroStatus) &&
      matchBusca(busca, ...ferramentasList.flatMap((f) => [f.codigo, f.descricao]))
  );

  if (loading && manutencoes.length === 0) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="w-8 h-8 border-4 border-amber-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Alertas */}
      {(alertas.atrasadas > 0 || alertas.preventivas.length > 0) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {alertas.atrasadas > 0 && (
            <Card className="p-4 bg-red-50 border-red-200">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 bg-red-100 rounded-lg flex items-center justify-center">
                  <AlertTriangle className="w-5 h-5 text-red-600" />
                </div>
                <div>
                  <p className="text-sm text-red-600 font-medium">Manutenções Atrasadas</p>
                  <p className="text-2xl font-bold text-red-700">{alertas.atrasadas}</p>
                </div>
              </div>
            </Card>
          )}

          {alertas.preventivas.length > 0 && (
            <Card className="p-4 bg-amber-50 border-amber-200">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 bg-amber-100 rounded-lg flex items-center justify-center">
                  <Clock className="w-5 h-5 text-amber-600" />
                </div>
                <div>
                  <p className="text-sm text-amber-600 font-medium">
                    Preventiva vencida ou nos próximos 7 dias
                  </p>
                  <p className="text-2xl font-bold text-amber-700">{alertas.preventivas.length}</p>
                  <p className="text-xs text-amber-700">
                    {alertas.preventivas
                      .slice(0, 3)
                      .map(({ codigo, descricao }) => `${descricao} (${codigo})`)
                      .join(", ")}
                    {alertas.preventivas.length > 3 && ` e mais ${alertas.preventivas.length - 3}`}
                  </p>
                </div>
              </div>
            </Card>
          )}
        </div>
      )}

      {/* Filtros e Ações */}
      <div className="flex flex-col sm:flex-row gap-4 justify-between">
        <div className="flex-1 flex flex-wrap gap-2">
          <div className="relative flex-1 min-w-48 max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <Input
              placeholder="Buscar por código ou descrição..."
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              className="pl-9"
            />
          </div>

          <div className="flex flex-wrap gap-2">
            {["Todas", "Agendada", "Em Andamento", "Concluída", "Cancelada"].map((status) => (
              <Button
                key={status}
                variant={filtroStatus === status ? "default" : "outline"}
                size="sm"
                onClick={() => setFiltroStatus(status)}
                className={filtroStatus === status ? "bg-amber-500 hover:bg-amber-600" : ""}
              >
                {status}
              </Button>
            ))}
          </div>
        </div>

        <div className="flex gap-2">
          <Button
            variant="outline"
            onClick={() => setShowAgendar(true)}
            className="border-amber-500 text-amber-600 hover:bg-amber-50"
          >
            <Calendar className="w-4 h-4 mr-2" />
            Agendar Preventiva
          </Button>
        </div>
      </div>

      {/* Tabela */}
      <Card>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Ferramenta</TableHead>
              <TableHead>Tipo</TableHead>
              <TableHead>Data Prevista</TableHead>
              <TableHead>Data Realizada</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Custo</TableHead>
              <TableHead className="text-right">Ações</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {naTela.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="text-center text-slate-500 py-8">
                  Nenhuma manutenção encontrada
                </TableCell>
              </TableRow>
            ) : (
              naTela.map((pedido) => {
                const { principal, ferramentasList } = pedido;
                const TipoIcon = getTipoIcon(principal.tipo_manutencao);
                const atrasada = isAtrasada(principal);
                const totalFerramentas = ferramentasList.length;

                return (
                  <TableRow key={principal.id} className={atrasada ? "bg-red-50" : ""}>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        {atrasada && <AlertTriangle className="w-4 h-4 text-red-500" />}
                        <div>
                          {totalFerramentas > 1 ? (
                            <>
                              <p className="font-medium text-slate-900">
                                Pedido com {totalFerramentas} ferramentas
                              </p>
                              <div className="mt-1 space-y-0.5">
                                {ferramentasList.slice(0, 3).map((f, i) => (
                                  <p key={i} className="text-xs text-slate-500">
                                    {f.codigo && <span className="font-mono mr-1">{f.codigo}</span>}
                                    {f.descricao}
                                  </p>
                                ))}
                                {ferramentasList.length > 3 && (
                                  <p className="text-xs text-slate-400 italic">
                                    +{ferramentasList.length - 3} mais...
                                  </p>
                                )}
                              </div>
                            </>
                          ) : (
                            <>
                              <p className="font-medium text-slate-900">
                                {principal.ferramenta_codigo}
                              </p>
                              <p className="text-sm text-slate-500">
                                {principal.ferramenta_descricao}
                              </p>
                            </>
                          )}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <TipoIcon className="w-4 h-4 text-slate-400" />
                        <span className="text-sm">{principal.tipo_manutencao}</span>
                      </div>
                    </TableCell>
                    <TableCell>
                      {principal.data_prevista ? (
                        <div className="flex items-center gap-2">
                          <Calendar className="w-4 h-4 text-slate-400" />
                          <span className="text-sm">{formatarDataBR(principal.data_prevista)}</span>
                        </div>
                      ) : (
                        "-"
                      )}
                    </TableCell>
                    <TableCell>
                      {principal.data_manutencao ? formatarDataBR(principal.data_manutencao) : "-"}
                    </TableCell>
                    <TableCell>
                      <Badge className={getStatusColor(principal.status)}>{principal.status}</Badge>
                    </TableCell>
                    <TableCell>
                      {principal.custo > 0 ? `R$ ${principal.custo.toFixed(2)}` : "-"}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-2">
                        {principal.status === "Agendada" && (
                          <>
                            <Button
                              variant="outline"
                              size="sm"
                              className="text-xs text-green-700 border-green-300 hover:bg-green-50"
                              disabled={gravando}
                              onClick={() => mudarStatus(pedido, "Em Andamento")}
                            >
                              <CheckCircle2 className="w-3.5 h-3.5 mr-1" />
                              Aprovar
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              className="text-xs text-red-700 border-red-300 hover:bg-red-50"
                              disabled={gravando}
                              onClick={() => mudarStatus(pedido, "Cancelada")}
                            >
                              <X className="w-3.5 h-3.5 mr-1" />
                              Reprovar
                            </Button>
                          </>
                        )}
                        {principal.status === "Em Andamento" && (
                          <Button
                            variant="outline"
                            size="sm"
                            className="text-xs text-green-700 border-green-300 hover:bg-green-50"
                            onClick={() => handleEditar(pedido, true)}
                          >
                            <CheckCircle2 className="w-3.5 h-3.5 mr-1" />
                            Concluir
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          title="Ver pedido"
                          onClick={() => handleVisualizar(pedido)}
                        >
                          <Eye className="w-4 h-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          title="Editar pedido"
                          onClick={() => handleEditar(pedido)}
                        >
                          <Wrench className="w-4 h-4" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </Card>

      {/* Modais */}
      {showDetalhe && selecionado && (
        <ManutencaoDetalheModal
          open={showDetalhe}
          onOpenChange={setShowDetalhe}
          manutencao={selecionado.principal}
          onEdit={() => {
            setShowDetalhe(false);
            handleEditar(selecionado);
          }}
        />
      )}

      {showEditar && selecionado && (
        <ManutencaoEditarModal
          open={showEditar}
          onOpenChange={setShowEditar}
          manutencao={selecionado.principal}
          extras={selecionado.extras}
          ferramentasList={selecionado.ferramentasList}
          concluir={concluindo}
          onSave={() => {
            setSelecionado(null);
            loadData();
          }}
        />
      )}

      {showAgendar && (
        <AgendarManutencaoModal
          open={showAgendar}
          onOpenChange={setShowAgendar}
          ferramentas={ferramentas}
          onSave={loadData}
        />
      )}
    </div>
  );
}

import { normalizarTexto } from "@/lib/busca";
import React, { useState, useEffect, useRef } from "react";
import { sigo } from "@/api/sigoClient";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import SheetModalComponent from "@/components/ui/sheet-modal";
import { toast } from "sonner";
import { X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { formatarDataBR } from "@/lib/financeiro-utils";
import { hojeLocalISO } from "@/lib/data-calendario";
import { estaNoCaminhao, unidades } from "@/lib/ferramental-peca";
import { darEntrada, movimentar, porQueNaoGravou } from "@/lib/ferramental-movimento";
import CampoQuantidade from "./CampoQuantidade";

// a entrega para o funcionário não está aqui: ela sai do pedido, na aba Entregas
const TIPOS = [
  "Movimentação para Caminhão",
  "Manutenção",
  "Baixa para Sucata",
  "Devolução",
  "Entrada Estoque",
];

const formVazio = () => ({
  tipo_movimentacao: "",
  data_movimentacao: hojeLocalISO(),
  destino: "",
  motivo_manutencao: "",
  motivo_baixa: "",
  observacoes: "",
});

/** `busca`: o que foi digitado para achar a peça. `quantidade` nula: ninguém digitou, vale a do tipo. */
const linhaDe = (peca, busca = "") => ({
  busca,
  ferramenta_id: peca?.id || "",
  codigo: peca?.codigo || "",
  descricao: peca?.descricao || "",
  numero_serie: peca?.numero_serie || "",
  quantidade: null,
  valor_unitario: peca?.valor_unitario || 0,
});

/** `peca`: a ferramenta que já vem escolhida. `onSaved`: para a tela de trás recarregar. */
export default function MovimentacaoModal({ open, onClose, empresaAtiva, onSaved, peca }) {
  const [form, setForm] = useState(formVazio);

  const [ferramentasMovimentacao, setFerramentasMovimentacao] = useState([]);
  const [ferramentas, setFerramentas] = useState([]);
  const [saving, setSaving] = useState(false);
  const [dropdownAberto, setDropdownAberto] = useState(null); // idx ou null
  const inputRefs = useRef({});
  const dropdownRef = useRef(null);
  const [caminhoes, setCaminhoes] = useState([]);
  const [caminhaoSelecionado, setCaminhaoSelecionado] = useState(null);
  const [almoxarifados, setAlmoxarifados] = useState([]);
  const [usuario, setUsuario] = useState(null);
  const entrada = form.tipo_movimentacao === "Entrada Estoque";
  const ferramentasDoCaminhao = caminhaoSelecionado
    ? ferramentas.filter((f) => estaNoCaminhao(f, caminhaoSelecionado))
    : [];

  // enquanto a lista não chega, só dá para escolher a que já veio
  const daTela = (id) => ferramentas.find((f) => f.id === id) ?? peca;
  // quem devolve costuma devolver tudo; do estoque sai uma por vez
  const quantas = ({ ferramenta_id, quantidade }) => {
    const escolhida = ferramenta_id && daTela(ferramenta_id);
    return (
      quantidade ?? (form.tipo_movimentacao === "Devolução" && escolhida ? unidades(escolhida) : 1)
    );
  };

  useEffect(() => {
    if (open && empresaAtiva?.id) {
      setForm(formVazio());
      setCaminhaoSelecionado(null);
      setFerramentasMovimentacao([linhaDe(peca)]);
      loadData();
    }
  }, [open, empresaAtiva?.id]);

  const loadData = async () => {
    try {
      const [ferrs, cams, locais, eu] = await Promise.all([
        sigo.entities.Ferramenta.filter({ empresa_id: empresaAtiva.id, ativo: true }),
        sigo.entities.Caminhao.filter({ empresa_id: empresaAtiva.id, ativo: true }),
        sigo.entities.Almoxarifado.filter({ empresa_id: empresaAtiva.id, ativo: true }, "nome"),
        sigo.auth.me(),
      ]);
      setFerramentas(ferrs.sort((a, b) => (a.codigo || "").localeCompare(b.codigo || "")));
      setCaminhoes(cams.sort((a, b) => (a.placa || "").localeCompare(b.placa || "")));
      setAlmoxarifados(locais);
      setUsuario(eu);
    } catch (error) {
      console.error("Erro ao carregar dados:", error);
      toast.error("Erro ao carregar as ferramentas. Feche e abra de novo.");
    }
  };

  const handleSave = async () => {
    const linhas = ferramentasMovimentacao.filter((linha) => linha.ferramenta_id);
    if (linhas.length === 0 || !form.data_movimentacao) {
      toast.error("Escolha ao menos uma ferramenta e a data");
      return;
    }
    const semPeca = ferramentasMovimentacao.find((linha) => linha.busca.trim());
    if (semPeca) {
      toast.error(`Escolha na lista a ferramenta "${semPeca.busca.trim()}", ou tire a linha`);
      return;
    }
    const paraCaminhao = form.tipo_movimentacao === "Movimentação para Caminhão";
    if (paraCaminhao && !caminhaoSelecionado) {
      toast.error("Selecione um caminhão para este tipo de movimentação");
      return;
    }
    const dados = { ...form, usuario_id: usuario?.id, usuario_nome: usuario?.full_name };
    if (paraCaminhao) {
      dados.caminhao_id = caminhaoSelecionado.id;
      dados.caminhao_placa = caminhaoSelecionado.placa;
    }

    setSaving(true);
    try {
      await (entrada ? darEntrada : movimentar)(
        sigo.entities,
        empresaAtiva.id,
        linhas.map((linha) => ({
          ...dados,
          quantidade: quantas(linha),
          ...(entrada
            ? { ferramenta_id: linha.ferramenta_id, valor_unitario: linha.valor_unitario }
            : { peca: daTela(linha.ferramenta_id) }),
        }))
      );
      toast.success("Movimentação registrada com sucesso");
      onSaved?.();
      onClose();
    } catch (error) {
      console.error("Erro ao gravar a movimentação:", error);
      toast.error(porQueNaoGravou(error));
    } finally {
      setSaving(false);
    }
  };

  const adicionarFerramenta = () => {
    setFerramentasMovimentacao((linhas) => [...linhas, linhaDe()]);
  };

  const removerFerramenta = (idx) => {
    setFerramentasMovimentacao(ferramentasMovimentacao.filter((_, i) => i !== idx));
  };

  const atualizarFerramenta = (idx, mudanca) => {
    setFerramentasMovimentacao((linhas) =>
      linhas.map((linha, i) => (i === idx ? { ...linha, ...mudanca } : linha))
    );
  };

  // Fechar dropdown ao clicar fora
  useEffect(() => {
    const handleMouseDown = (e) => {
      if (dropdownRef.current && dropdownRef.current.contains(e.target)) return;
      const inputEl = dropdownAberto !== null ? inputRefs.current[dropdownAberto] : null;
      if (inputEl && inputEl.contains(e.target)) return;
      setDropdownAberto(null);
    };
    if (dropdownAberto !== null) {
      document.addEventListener("mousedown", handleMouseDown);
    }
    return () => document.removeEventListener("mousedown", handleMouseDown);
  }, [dropdownAberto]);

  return (
    <SheetModalComponent
      open={open}
      onOpenChange={onClose}
      title="Nova Movimentação de Ferramenta"
      footer={
        <div className="flex gap-2">
          <Button variant="outline" onClick={onClose} className="flex-1">
            Cancelar
          </Button>
          <Button
            onClick={handleSave}
            disabled={
              saving ||
              !open ||
              !form.tipo_movimentacao ||
              !ferramentasMovimentacao.some((linha) => linha.ferramenta_id)
            }
            className="flex-1 bg-amber-500 hover:bg-amber-600"
          >
            {saving ? "Salvando..." : "Registrar Movimentação"}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Tipo de Movimentação */}
        <div>
          <Label>Tipo de Movimentação *</Label>
          <Select
            value={form.tipo_movimentacao}
            onValueChange={(v) => setForm({ ...form, tipo_movimentacao: v })}
          >
            <SelectTrigger className="mt-1.5">
              <SelectValue placeholder="Selecione" />
            </SelectTrigger>
            <SelectContent>
              {TIPOS.map((tipo) => (
                <SelectItem key={tipo} value={tipo}>
                  {tipo}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="mt-1.5 text-xs text-slate-500">
            Para entregar a um funcionário, faça o pedido em RH & Segurança, Solicitações de
            Entrega, e confirme na aba Entregas.
          </p>
        </div>

        {form.tipo_movimentacao === "Movimentação para Caminhão" && (
          <div className="space-y-4">
            <div>
              <Label>Caminhão *</Label>
              <Select
                value={caminhaoSelecionado?.id || ""}
                onValueChange={(id) => setCaminhaoSelecionado(caminhoes.find((c) => c.id === id))}
              >
                <SelectTrigger className="mt-1.5">
                  <SelectValue placeholder="Selecione um caminhão" />
                </SelectTrigger>
                <SelectContent>
                  {caminhoes.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      <span className="font-mono font-bold">{c.placa}</span>
                      {c.marca || c.modelo
                        ? ` — ${[c.marca, c.modelo].filter(Boolean).join(" ")}`
                        : ""}
                      {c.motorista_padrao_nome ? ` · ${c.motorista_padrao_nome}` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {caminhaoSelecionado && ferramentasDoCaminhao.length > 0 && (
              <Card className="border-blue-200 bg-blue-50">
                <CardContent className="p-3">
                  <p className="text-xs font-semibold text-blue-800 mb-2">
                    🚛 Itens já neste caminhão ({ferramentasDoCaminhao.length})
                  </p>
                  <div className="space-y-1 max-h-40 overflow-y-auto">
                    {ferramentasDoCaminhao.map((f) => (
                      <div
                        key={f.id}
                        className="flex items-center justify-between bg-white rounded px-2 py-1 text-xs border border-blue-100"
                      >
                        <span className="font-medium text-slate-700 truncate flex-1">
                          {f.descricao}
                        </span>
                        <span className="font-mono text-slate-400 ml-2 flex-shrink-0">
                          {f.codigo_secundario || f.codigo}
                        </span>
                        <Badge
                          className={`ml-2 flex-shrink-0 text-xs ${f.status === "Disponível" ? "bg-green-100 text-green-700" : f.status === "Em Uso" ? "bg-blue-100 text-blue-700" : "bg-slate-100 text-slate-500"}`}
                        >
                          {f.status}
                        </Badge>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            )}
            {caminhaoSelecionado && ferramentasDoCaminhao.length === 0 && (
              <p className="text-xs text-slate-400 italic">
                Nenhum item vinculado a este caminhão ainda.
              </p>
            )}
          </div>
        )}

        {(entrada || form.tipo_movimentacao === "Devolução") && almoxarifados.length > 1 && (
          <div>
            <Label>{entrada ? "Para onde vai *" : "Para onde volta *"}</Label>
            <Select
              value={form.destino || almoxarifados[0].nome}
              onValueChange={(destino) => setForm({ ...form, destino })}
            >
              <SelectTrigger className="mt-1.5">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {almoxarifados.map(({ id, nome }) => (
                  <SelectItem key={id} value={nome}>
                    {nome}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        <div>
          <Label>Data da Movimentação *</Label>
          <Input
            type="date"
            value={form.data_movimentacao}
            onChange={(e) => setForm({ ...form, data_movimentacao: e.target.value })}
            className="mt-1.5"
          />
        </div>

        {form.tipo_movimentacao === "Manutenção" && (
          <div>
            <Label>Motivo da Manutenção</Label>
            <Input
              value={form.motivo_manutencao}
              onChange={(e) => setForm({ ...form, motivo_manutencao: e.target.value })}
              placeholder="Ex: Calibração, Reparo, Inspeção"
              className="mt-1.5"
            />
          </div>
        )}

        {form.tipo_movimentacao === "Baixa para Sucata" && (
          <div>
            <Label>Motivo da Baixa</Label>
            <Input
              value={form.motivo_baixa}
              onChange={(e) => setForm({ ...form, motivo_baixa: e.target.value })}
              placeholder="Ex: Danificado, Obsoleto"
              className="mt-1.5"
            />
          </div>
        )}

        {/* Ferramentas - Lista Editável */}
        <div>
          <div className="flex items-center justify-between mb-3">
            <Label>Ferramentas *</Label>
            <Button variant="outline" size="sm" className="text-xs" onClick={adicionarFerramenta}>
              + Adicionar Ferramenta
            </Button>
          </div>
          <div className="border rounded-lg" style={{ overflow: "visible" }}>
            <table className="w-full text-sm" style={{ overflow: "visible" }}>
              <thead className="bg-slate-100 border-b">
                <tr>
                  <th className="px-3 py-2 text-left font-semibold">Código</th>
                  <th className="px-3 py-2 text-left font-semibold">Descrição</th>
                  <th className="px-3 py-2 text-left font-semibold">N° de Série</th>
                  <th className="px-3 py-2 text-center font-semibold">Qtd.</th>
                  {entrada && <th className="px-3 py-2 text-right font-semibold">V. Unit.</th>}
                  <th className="px-3 py-2 text-center font-semibold">Ação</th>
                </tr>
              </thead>
              <tbody>
                {ferramentasMovimentacao.map((ferr, idx) => {
                  const termo = ferr.busca.toLowerCase();
                  const peca = ferramentas.find((f) => f.id === ferr.ferramenta_id);
                  const ferramentasFiltradas = ferramentas.filter((f) => {
                    if (!termo) return false;
                    if (ferramentasMovimentacao.some((l) => l.ferramenta_id === f.id)) return false;
                    return (
                      normalizarTexto(f.descricao).includes(normalizarTexto(termo)) ||
                      normalizarTexto(f.codigo).includes(normalizarTexto(termo)) ||
                      normalizarTexto(f.codigo_secundario).includes(normalizarTexto(termo)) ||
                      normalizarTexto(f.numero_serie).includes(normalizarTexto(termo)) ||
                      normalizarTexto(f.localizacao).includes(normalizarTexto(termo))
                    );
                  });
                  return (
                    <React.Fragment key={idx}>
                      <tr className="border-b hover:bg-slate-50" style={{ overflow: "visible" }}>
                        <td className="px-3 py-2 text-slate-600 font-mono text-xs">
                          {ferr.codigo}
                        </td>
                        <td className="px-3 py-2 relative" style={{ overflow: "visible" }}>
                          <Input
                            ref={(el) => (inputRefs.current[idx] = el)}
                            placeholder="Digite para buscar..."
                            value={ferr.ferramenta_id ? ferr.descricao : ferr.busca}
                            onChange={(e) => {
                              atualizarFerramenta(idx, linhaDe(null, e.target.value));
                              setDropdownAberto(idx);
                            }}
                            onFocus={(e) => {
                              e.target.select();
                              setDropdownAberto(idx);
                            }}
                            className="h-8 text-xs"
                          />
                          {!ferr.ferramenta_id && termo && dropdownAberto === idx && (
                            <div
                              ref={dropdownRef}
                              onMouseDown={(e) => e.stopPropagation()}
                              style={{
                                position: "absolute",
                                top: "100%",
                                left: 0,
                                minWidth: "min(700px, calc(100vw - 120px))",
                                zIndex: 9999,
                                background: "white",
                                border: "2px solid #cbd5e1",
                                borderRadius: 8,
                                boxShadow: "0 8px 32px rgba(0,0,0,0.25)",
                                maxHeight: 320,
                                overflowY: "auto",
                              }}
                            >
                              <table className="w-full text-xs">
                                <thead className="bg-slate-100 border-b border-slate-200 sticky top-0">
                                  <tr>
                                    <th className="px-3 py-2 text-left font-semibold text-slate-600 whitespace-nowrap">
                                      Código
                                    </th>
                                    <th className="px-3 py-2 text-left font-semibold text-slate-600">
                                      Descrição
                                    </th>
                                    <th className="px-3 py-2 text-left font-semibold text-slate-600 whitespace-nowrap">
                                      Localização
                                    </th>
                                    <th className="px-3 py-2 text-left font-semibold text-slate-600">
                                      Status
                                    </th>
                                    <th className="px-3 py-2 text-left font-semibold text-slate-600 whitespace-nowrap">
                                      N° Série
                                    </th>
                                    <th className="px-3 py-2 text-left font-semibold text-slate-600 whitespace-nowrap">
                                      N° Laudo
                                    </th>
                                    <th className="px-3 py-2 text-left font-semibold text-slate-600 whitespace-nowrap">
                                      Venc. Laudo
                                    </th>
                                    <th className="px-3 py-2 text-left font-semibold text-slate-600">
                                      CA
                                    </th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {ferramentasFiltradas.slice(0, 15).map((f) => {
                                    const jaNosCaminhoes = ferramentasDoCaminhao.some(
                                      (fc) => fc.id === f.id
                                    );
                                    return (
                                      <tr
                                        key={f.id}
                                        onClick={() => {
                                          atualizarFerramenta(idx, linhaDe(f));
                                          setDropdownAberto(null);
                                        }}
                                        className={`border-b border-slate-100 cursor-pointer transition-colors ${jaNosCaminhoes ? "bg-green-50 hover:bg-green-100" : "hover:bg-blue-50"}`}
                                      >
                                        <td className="px-3 py-2 font-mono text-slate-700 whitespace-nowrap">
                                          {f.codigo || "-"}
                                        </td>
                                        <td className="px-3 py-2 font-medium text-slate-800">
                                          {f.descricao}
                                          {jaNosCaminhoes && (
                                            <span className="ml-2 text-xs bg-green-100 text-green-700 px-1.5 py-0.5 rounded">
                                              ✓ neste caminhão
                                            </span>
                                          )}
                                        </td>
                                        <td className="px-3 py-2 text-slate-500 whitespace-nowrap">
                                          {f.localizacao || "-"}
                                        </td>
                                        <td className="px-3 py-2 whitespace-nowrap">
                                          <span
                                            className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                                              f.status === "Disponível"
                                                ? "bg-green-100 text-green-700"
                                                : f.status === "Em Uso"
                                                  ? "bg-blue-100 text-blue-700"
                                                  : f.status === "Em Manutenção"
                                                    ? "bg-orange-100 text-orange-700"
                                                    : "bg-slate-100 text-slate-600"
                                            }`}
                                          >
                                            {f.status || "-"}
                                          </span>
                                        </td>
                                        <td className="px-3 py-2 font-mono text-slate-600 whitespace-nowrap">
                                          {f.numero_serie || "-"}
                                        </td>
                                        <td className="px-3 py-2 font-mono text-slate-600 whitespace-nowrap">
                                          {f.numero_laudo || "-"}
                                        </td>
                                        <td className="px-3 py-2 text-slate-600 whitespace-nowrap">
                                          {f.data_vencimento_laudo
                                            ? formatarDataBR(f.data_vencimento_laudo)
                                            : "-"}
                                        </td>
                                        <td className="px-3 py-2 text-slate-600">{f.ca || "-"}</td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                              {ferramentasFiltradas.length > 15 && (
                                <p className="px-3 py-2 text-xs text-slate-500">
                                  Mais {ferramentasFiltradas.length - 15}. Digite para achar.
                                </p>
                              )}
                              {ferramentasFiltradas.length === 0 && (
                                <p className="px-3 py-2 text-xs text-slate-500">
                                  Nenhuma com este nome.
                                </p>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2 text-xs text-slate-600 font-mono whitespace-nowrap">
                          {ferr.numero_serie || "-"}
                        </td>
                        <td className="px-3 py-2">
                          <CampoQuantidade
                            campo={Input}
                            valor={quantas(ferr)}
                            onChange={(quantidade) => atualizarFerramenta(idx, { quantidade })}
                            className="h-8 text-center w-16"
                          />
                          {!entrada && peca && unidades(peca) > 1 && (
                            <span className="text-xs text-slate-500">de {unidades(peca)}</span>
                          )}
                        </td>
                        {entrada && (
                          <td className="px-3 py-2 text-right">
                            <Input
                              type="number"
                              step="0.01"
                              min="0"
                              value={ferr.valor_unitario}
                              onChange={(e) =>
                                atualizarFerramenta(idx, {
                                  valor_unitario: parseFloat(e.target.value) || 0,
                                })
                              }
                              className="h-8 text-right w-24"
                            />
                          </td>
                        )}
                        <td className="px-3 py-2 text-center">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => removerFerramenta(idx)}
                            className="h-8 w-8 p-0"
                          >
                            <X className="w-4 h-4 text-red-600" />
                          </Button>
                        </td>
                      </tr>
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <div>
          <Label>Observações</Label>
          <Textarea
            value={form.observacoes}
            onChange={(e) => setForm({ ...form, observacoes: e.target.value })}
            placeholder="Informações adicionais..."
            className="mt-1.5"
            rows={3}
          />
        </div>
      </div>
    </SheetModalComponent>
  );
}

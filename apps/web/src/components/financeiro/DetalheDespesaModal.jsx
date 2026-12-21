import React, { useEffect, useState } from "react";
import { safeParseJSON } from "@/lib/json-utils";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  FileText,
  Download,
  CheckCircle2,
  Eye,
  Copy,
  Link2Off,
  Paperclip,
  Link2,
  Trash2,
  Edit,
  X,
} from "lucide-react";
import { sigo, supabase, resolveStorageUrl } from "@/api/sigoClient";
import { ehBase44, ehImagem, ehPdf, nomeDoArquivo } from "@/lib/anexo-ref";
import { isStatusPago } from "@/lib/financeiro-utils";
import {
  PERGUNTA_DESCONCILIAR,
  desconciliarTransacao,
  estornarLancamento,
  marcarParcelaNoBanco,
} from "@/lib/baixa-financeira";
import ImgStorage from "@/components/ImgStorage";
import { toast } from "sonner";
import AnexoViewer from "../shared/AnexoViewer";
import ModalPagamento from "./ModalPagamento";
import { DadosBancariosFornecedor } from "./DadosBancariosPagamento";
import ReciboQuitacaoCard from "./ReciboQuitacaoCard";

export default function DetalheDespesaModal({
  open,
  onOpenChange,
  despesa,
  anexos,
  podeEditar,
  onEditar,
  onBaixar,
  empresaAtiva,
  onEmitirRecibo,
  onAdicionarAnexo,
  onDuplicar,
  onDesfazerConciliacao,
  onExcluir,
  onAnexosAlterados,
  somenteLeitura = false,
}) {
  const [anexoSelecionado, setAnexoSelecionado] = useState(null);
  const [showAnexoViewer, setShowAnexoViewer] = useState(false);
  const [showModalPagamento, setShowModalPagamento] = useState(false);
  const [despesaPagamento, setDespesaPagamento] = useState(null);

  const formatCurrency = (value) => {
    return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(
      value || 0
    );
  };

  // "2026-09-22" é DATA (sem hora): new Date() leria como meia-noite UTC e,
  // no fuso do Brasil, mostraria o dia anterior (21/09).
  const formatDate = (date) => {
    if (!date) return "-";
    const soData = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date));
    if (soData) return `${soData[3]}/${soData[2]}/${soData[1]}`;
    return new Date(date).toLocaleDateString("pt-BR");
  };

  const handleVisualizarAnexo = (anexo) => {
    setAnexoSelecionado(anexo);
    setShowAnexoViewer(true);
  };

  // outra despesa aberta → não deixa a janela com o anexo da anterior
  useEffect(() => {
    setShowAnexoViewer(false);
    setAnexoSelecionado(null);
  }, [despesa?.id]);

  const baixarAnexo = async (anexo) => {
    if (ehBase44(anexo.url)) {
      toast.error("Arquivo do sistema antigo (Base44): não está mais disponível. Anexe de novo.");
      return;
    }
    const u = await resolveStorageUrl(anexo.url);
    if (!u) {
      toast.error("Arquivo não encontrado");
      return;
    }
    const nome = anexo.nome || nomeDoArquivo(anexo.url);
    const link = document.createElement("a");
    // &download= faz o Storage responder como anexo (baixa sem sair da tela)
    link.href = /[?&]token=/.test(u) ? `${u}&download=${encodeURIComponent(nome)}` : u;
    link.download = nome;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Desfazer o pagamento de uma parcela: só essa parcela, no banco
  // (financeiro_marcar_parcela, 0155) — não regrava o JSON a partir desta cópia,
  // que pode estar desatualizada. O banco retira a linha da parcela do extrato.
  // Despesa conciliada com o extrato do banco: desfaz a conciliação antes (0156)
  // — o banco não barra a parcela, mas a linha do banco ficaria ligada a um
  // pagamento que não existe mais.
  const desfazerPagamentoParcela = async (index) => {
    if (!despesa.conciliado && !confirm("Desfazer pagamento desta parcela?")) return;
    try {
      const desfez = await estornarLancamento({
        conciliado: despesa.conciliado,
        estornar: () => marcarParcelaNoBanco(supabase, despesa.id, index, { pago: false }),
        desconciliar: () => desconciliarTransacao(supabase, despesa.id),
        confirmar: () => confirm(PERGUNTA_DESCONCILIAR),
      });
      if (desfez && onBaixar) onBaixar(despesa, { somenteRecarregar: true });
    } catch (err) {
      alert("Erro ao desfazer o pagamento da parcela: " + (err?.message || err));
    }
  };

  if (!despesa) return null;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="h-full overflow-y-auto p-0 flex flex-col"
        style={{ inset: "auto 0 0 256px", width: "calc(100% - 256px)", maxWidth: "none" }}
      >
        <div className="sticky top-0 bg-white border-b p-6 z-10 flex-shrink-0 flex items-center justify-between">
          <SheetHeader className="flex-1">
            <SheetTitle className="flex items-center gap-3">
              <span>Detalhes da Despesa</span>
              {despesa?.conciliado && (
                <Badge variant="outline" className="bg-purple-50 text-purple-700 border-purple-200">
                  <Link2 className="w-4 h-4 mr-1" />
                  Conciliado
                </Badge>
              )}
            </SheetTitle>
          </SheetHeader>
          <button
            onClick={() => onOpenChange(false)}
            className="ml-4 p-2 hover:bg-slate-100 rounded-lg lg:hidden"
          >
            <X className="w-5 h-5 text-slate-600" />
          </button>
        </div>

        <div className="p-6 flex-1 overflow-y-auto space-y-6">
          {/* Parcelas */}
          {despesa.parcelado &&
            despesa.parcelas &&
            (() => {
              const parcelasData = safeParseJSON(despesa.parcelas, []);
              if (!Array.isArray(parcelasData) || parcelasData.length === 0) return null;
              return (
                <div className="bg-blue-50 rounded-lg p-4 border border-blue-200">
                  <h3 className="text-sm font-semibold text-blue-800 mb-3">
                    Despesa Parcelada ({parcelasData.length}x)
                  </h3>
                  <div className="space-y-2 max-h-64 overflow-y-auto">
                    {parcelasData.map((parcela, index) => (
                      <div
                        key={index}
                        className={`flex items-center justify-between p-3 rounded-lg border ${
                          isStatusPago(parcela.status)
                            ? "bg-green-50 border-green-200"
                            : "bg-white border-slate-200"
                        }`}
                      >
                        <div className="flex items-center gap-3">
                          {isStatusPago(parcela.status) ? (
                            <CheckCircle2 className="w-5 h-5 text-green-600" />
                          ) : (
                            <div className="w-5 h-5 rounded-full border-2 border-orange-400" />
                          )}
                          <div>
                            <p className="text-sm font-semibold text-slate-800">
                              Parcela {parcela.numero}/{parcelasData.length}
                            </p>
                            <p className="text-xs text-slate-500">
                              Vencimento: {formatDate(parcela.data_vencimento)}
                              {parcela.data_pagamento &&
                                ` • Pago em: ${formatDate(parcela.data_pagamento)}`}
                            </p>
                            {parcela.comprovante_url && (
                              <button
                                type="button"
                                className="mt-0.5 inline-flex items-center gap-1 text-xs text-blue-600 hover:underline"
                                onClick={() =>
                                  handleVisualizarAnexo({
                                    url: parcela.comprovante_url,
                                    nome: `Comprovante parcela ${parcela.numero}`,
                                  })
                                }
                              >
                                <Eye className="w-3 h-3" /> Ver comprovante
                              </button>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-3">
                          <div className="text-right">
                            <p className="text-sm font-bold text-slate-800">
                              {formatCurrency(parcela.valor)}
                            </p>
                            <Badge
                              variant="outline"
                              className={
                                isStatusPago(parcela.status)
                                  ? "bg-green-100 text-green-700 border-green-300"
                                  : "bg-orange-100 text-orange-700 border-orange-300"
                              }
                            >
                              {isStatusPago(parcela.status) ? "Pago" : "Pendente"}
                            </Badge>
                          </div>
                          <Button
                            size="sm"
                            variant={isStatusPago(parcela.status) ? "outline" : "default"}
                            className={
                              isStatusPago(parcela.status) ? "" : "bg-green-600 hover:bg-green-700"
                            }
                            onClick={async () => {
                              if (isStatusPago(parcela.status)) {
                                await desfazerPagamentoParcela(index);
                              } else {
                                // Abrir modal de pagamento para esta parcela
                                setDespesaPagamento({
                                  ...despesa,
                                  _parcelaIndex: index,
                                  _parcela: parcela,
                                  _parcelasData: parcelasData,
                                  valor: parcela.valor,
                                });
                                setShowModalPagamento(true);
                              }
                            }}
                          >
                            {isStatusPago(parcela.status) ? "Desfazer" : "Pagar"}
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })()}

          {/* Informações Principais */}
          <div>
            <h3 className="text-sm font-semibold text-slate-700 uppercase mb-4">
              Informações Gerais
            </h3>
            <div className="space-y-4">
              <div>
                <Label className="text-slate-500">Descrição</Label>
                <p className="mt-1 text-slate-800 font-medium">{despesa.descricao || "-"}</p>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label className="text-slate-500">Valor Total</Label>
                  <p className="mt-1 text-lg font-bold text-red-600">
                    {formatCurrency(despesa.valor)}
                  </p>
                </div>
                <div>
                  <Label className="text-slate-500">Forma de Pagamento</Label>
                  <p className="mt-1 text-slate-800">
                    {despesa.forma_pagamento ? (
                      <Badge variant="outline" className="capitalize">
                        {despesa.forma_pagamento}
                      </Badge>
                    ) : (
                      "-"
                    )}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-4">
                <div>
                  <Label className="text-slate-500">Data Competência</Label>
                  <p className="mt-1 text-slate-800">{formatDate(despesa.data)}</p>
                </div>
                <div>
                  <Label className="text-slate-500">Data Vencimento</Label>
                  <p className="mt-1 text-slate-800">{formatDate(despesa.data_vencimento)}</p>
                </div>
                <div>
                  <Label className="text-slate-500">Data Pagamento</Label>
                  <p className="mt-1 text-slate-800">{formatDate(despesa.data_pagamento)}</p>
                </div>
              </div>

              <DadosBancariosFornecedor
                fornecedorId={despesa.fornecedor_id}
                fornecedorNome={despesa.fornecedor_nome}
              />

              <ReciboQuitacaoCard despesa={despesa} onAnexosAlterados={onAnexosAlterados} />
            </div>
          </div>

          {/* Relacionamentos */}
          <div className="border-t pt-4">
            <h3 className="text-sm font-semibold text-slate-700 uppercase mb-4">Relacionamentos</h3>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label className="text-slate-500">Fornecedor</Label>
                <p className="mt-1 text-slate-800">{despesa.fornecedor_nome || "-"}</p>
              </div>
              <div>
                <Label className="text-slate-500">Categoria</Label>
                <p className="mt-1 text-slate-800">
                  {despesa.categoria_nome ? (
                    <Badge variant="outline">{despesa.categoria_nome}</Badge>
                  ) : (
                    "-"
                  )}
                </p>
              </div>
              <div>
                <Label className="text-slate-500">Conta</Label>
                <p className="mt-1 text-slate-800">{despesa.conta_nome || "-"}</p>
              </div>
              <div>
                <Label className="text-slate-500">Centro de Custo</Label>
                <p className="mt-1 text-slate-800">
                  {despesa.centro_custo_nome || despesa.centro_custo || "-"}
                </p>
              </div>
              <div>
                <Label className="text-slate-500">Projeto</Label>
                <p className="mt-1 text-slate-800">{despesa.projeto_nome || "-"}</p>
              </div>
            </div>
          </div>

          {/* Anexos */}
          {anexos.length > 0 && (
            <div className="border-t pt-4">
              <h3 className="text-sm font-semibold text-slate-700 uppercase mb-4">
                Anexos ({anexos.length})
              </h3>
              <div className="space-y-2">
                {anexos.map((anexo) => {
                  const legado = ehBase44(anexo.url);
                  const isPdf = !legado && ehPdf(anexo.url, anexo.tipo);
                  const isImage = !legado && ehImagem(anexo.url, anexo.tipo);

                  return (
                    <div
                      key={anexo.id}
                      className="flex items-center justify-between p-3 bg-slate-50 rounded-lg border"
                    >
                      <div className="flex items-center gap-3 flex-1 min-w-0">
                        {isImage ? (
                          <div className="w-10 h-10 rounded overflow-hidden bg-slate-100 flex-shrink-0">
                            <ImgStorage
                              referencia={anexo.url}
                              alt={anexo.nome}
                              className="w-full h-full object-cover"
                            />
                          </div>
                        ) : (
                          <div
                            className={`w-10 h-10 rounded flex items-center justify-center flex-shrink-0 ${
                              isPdf ? "bg-red-100" : "bg-slate-100"
                            }`}
                          >
                            <FileText
                              className={`w-5 h-5 ${isPdf ? "text-red-600" : "text-slate-500"}`}
                            />
                          </div>
                        )}
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium text-slate-700 truncate">
                            {anexo.nome}
                          </p>
                          {legado ? (
                            <p className="text-xs text-amber-700">
                              Sistema antigo (Base44) — arquivo não está mais disponível
                            </p>
                          ) : (
                            anexo.tipo && <p className="text-xs text-slate-500">{anexo.tipo}</p>
                          )}
                        </div>
                      </div>
                      <div className="flex gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          onClick={() => handleVisualizarAnexo(anexo)}
                          title="Visualizar"
                        >
                          <Eye className="w-4 h-4 text-slate-600" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          onClick={() => baixarAnexo(anexo)}
                          title="Baixar arquivo"
                        >
                          <Download className="w-4 h-4 text-blue-600" />
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Informações Adicionais */}
          <div className="border-t pt-4">
            <h3 className="text-sm font-semibold text-slate-700 uppercase mb-4">
              Informações do Sistema
            </h3>
            <div className="grid grid-cols-2 gap-4 text-xs">
              <div>
                <Label className="text-slate-500">Criado em</Label>
                <p className="mt-1 text-slate-800">
                  {despesa.created_date
                    ? new Date(despesa.created_date).toLocaleDateString("pt-BR") +
                      " " +
                      new Date(despesa.created_date).toLocaleTimeString("pt-BR")
                    : "-"}
                </p>
              </div>
              <div>
                <Label className="text-slate-500">Criado por</Label>
                <p className="mt-1 text-slate-800">{despesa.created_by || "-"}</p>
              </div>
              <div>
                <Label className="text-slate-500">Última atualização</Label>
                <p className="mt-1 text-slate-800">
                  {despesa.updated_date
                    ? new Date(despesa.updated_date).toLocaleDateString("pt-BR") +
                      " " +
                      new Date(despesa.updated_date).toLocaleTimeString("pt-BR")
                    : "-"}
                </p>
              </div>
              <div>
                <Label className="text-slate-500">Conciliado</Label>
                <p className="mt-1 text-slate-800">
                  {despesa.conciliado ? (
                    <Badge className="bg-green-100 text-green-700">Sim</Badge>
                  ) : (
                    <Badge variant="outline">Não</Badge>
                  )}
                </p>
              </div>
            </div>
          </div>
        </div>

        <div className="space-y-3 border-t pt-4">
          {/* Ações Rápidas - ocultas em modo somente leitura */}
          {!somenteLeitura && (
            <div className="flex flex-wrap gap-2 pb-3 border-b">
              {/* pago/Pago/Realizado (legado): antes só "Realizado" contava, e a
                  despesa paga pela lista ("pago") mostrava "Registrar Pagamento" */}
              {!despesa.parcelado && (
                <Button
                  variant={isStatusPago(despesa.status) ? "outline" : "default"}
                  size="sm"
                  onClick={() => {
                    if (isStatusPago(despesa.status)) {
                      // conciliada: quem pergunta é o onBaixar ("desfazer a conciliação e estornar?")
                      if (despesa.conciliado || confirm("Desfazer pagamento desta despesa?")) {
                        onBaixar(despesa, { pagar: false });
                      }
                    } else {
                      setShowModalPagamento(true);
                    }
                  }}
                  className={
                    isStatusPago(despesa.status)
                      ? "text-blue-600"
                      : "bg-green-600 hover:bg-green-700"
                  }
                >
                  <CheckCircle2 className="w-4 h-4 mr-2" />
                  {isStatusPago(despesa.status) ? "Desfazer Pagamento" : "Registrar Pagamento"}
                </Button>
              )}
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  if (onEmitirRecibo) onEmitirRecibo(despesa);
                }}
                className="text-blue-600"
              >
                <FileText className="w-4 h-4 mr-2" />
                Emitir Recibo
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  if (onAdicionarAnexo) {
                    onAdicionarAnexo(despesa);
                  }
                }}
                className="text-green-600"
              >
                <Paperclip className="w-4 h-4 mr-2" />
                Adicionar Anexo
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  if (onDuplicar) {
                    onOpenChange(false);
                    onDuplicar(despesa);
                  }
                }}
                className="text-purple-600"
              >
                <Copy className="w-4 h-4 mr-2" />
                Duplicar
              </Button>
              {despesa.conciliado && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    if (onDesfazerConciliacao) {
                      onOpenChange(false);
                      onDesfazerConciliacao(despesa);
                    }
                  }}
                  className="text-orange-600"
                >
                  <Link2Off className="w-4 h-4 mr-2" />
                  Desfazer Conciliação
                </Button>
              )}
            </div>
          )}

          {/* Botões Principais */}
          <div className="flex gap-3">
            {podeEditar && onExcluir && (
              <Button
                variant="outline"
                onClick={() => {
                  if (confirm("Deseja realmente excluir esta despesa?")) {
                    onOpenChange(false);
                    onExcluir(despesa);
                  }
                }}
                className="text-red-600 hover:bg-red-50 flex-1"
              >
                <Trash2 className="w-4 h-4 mr-2" />
                Excluir
              </Button>
            )}
            <Button variant="outline" onClick={() => onOpenChange(false)} className="flex-1">
              Fechar
            </Button>
            {podeEditar && onEditar && (
              <Button
                onClick={() => {
                  onOpenChange(false);
                  onEditar(despesa);
                }}
                className="bg-amber-500 hover:bg-amber-600 flex-1"
              >
                <Edit className="w-4 h-4 mr-2" />
                Editar
              </Button>
            )}
          </div>
        </div>
      </SheetContent>

      <AnexoViewer
        anexo={anexoSelecionado}
        open={showAnexoViewer}
        onOpenChange={setShowAnexoViewer}
      />

      <ModalPagamento
        open={showModalPagamento}
        onOpenChange={setShowModalPagamento}
        despesa={despesaPagamento || despesa}
        empresaAtiva={empresaAtiva}
        onConfirm={async (dataPagamento, comprovanteUrl) => {
          try {
            // Se é pagamento de parcela individual: só essa parcela, no banco
            // (financeiro_marcar_parcela, 0155), que lança a parcela no extrato na
            // mesma gravação — sem regravar o JSON a partir desta cópia.
            if (despesaPagamento?._parcelaIndex !== undefined) {
              await marcarParcelaNoBanco(supabase, despesa.id, despesaPagamento._parcelaIndex, {
                pago: true,
                dataPagamento,
                comprovanteUrl,
              });
            } else {
              // Pagamento normal da despesa inteira: o ModalPagamento já gravou
              // status "pago" + data_pagamento (antes esta tela regravava
              // "Realizado", que a lista mostrava como Em aberto).

              // Salvar comprovante se foi enviado
              if (comprovanteUrl) {
                await sigo.entities.TransacaoAnexo.create({
                  empresa_id: empresaAtiva.id,
                  transacao_id: despesa.id,
                  nome: "Comprovante de Pagamento",
                  url: comprovanteUrl,
                  tipo: "comprovante",
                });
              }
            }

            setDespesaPagamento(null);
            setShowModalPagamento(false);
            // tudo já gravado (parcela aqui, despesa inteira no ModalPagamento, com
            // a DATA ESCOLHIDA): só recarrega
            if (onBaixar) onBaixar(despesa, { somenteRecarregar: true });
          } catch (err) {
            alert("Erro ao registrar pagamento: " + err.message);
          }
        }}
      />
    </Sheet>
  );
}

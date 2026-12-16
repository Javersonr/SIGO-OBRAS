import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase, resolveStorageUrl } from "@/api/sigoClient";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ExternalLink, Loader2, Paperclip, RefreshCw, Search, XCircle } from "lucide-react";
import { toast } from "sonner";
import {
  LIMITE_DA_LISTA,
  MOTIVO_MAX,
  buscarDespesas,
  candidatasDoDocumento,
  documentosDaResposta,
  erroTiraDaLista,
  formatarData,
  formatarDocumentoPessoa,
  formatarRecebidoEm,
  formatarValor,
  mensagemAoAnexar,
  mensagemAoDescartar,
  mensagemDeErro,
  problemaDoMotivo,
  rotuloDoStatus,
  rotuloDoTipo,
  tamanhoDoMotivo,
} from "@/lib/documentos-whatsapp";

/**
 * Financeiro → "Documentos do WhatsApp" (spec do agente de Despesas, §9.1): os documentos que o agente deixou
 * aguardando (nota fiscal, recibo, boleto e comprovante). A pessoa abre o arquivo, anexa a uma despesa que já
 * existe ou marca "Não é despesa". Quem grava são só as RPCs da 0191, com a empresa e a permissão conferidas no
 * banco: esta tela nunca cria nem altera despesa (anexar só põe o arquivo na despesa).
 *
 * `transacoes` e `fornecedores` são os que o Financeiro já carregou: a busca de "Anexar a uma despesa" roda
 * neles, sem consulta nova.
 */
export default function DocumentosWhatsAppTab({
  empresaAtiva,
  transacoes = [],
  fornecedores = [],
}) {
  const empresaId = empresaAtiva?.id;
  const [documentos, setDocumentos] = useState([]);
  const [carregado, setCarregado] = useState(false);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState(null);
  const [paraAnexar, setParaAnexar] = useState(null);
  const [paraDescartar, setParaDescartar] = useState(null);
  const [abrindoId, setAbrindoId] = useState(null);
  // troca de empresa no meio do pedido: só a resposta do último pedido vale
  const pedido = useRef(0);
  const temLista = useRef(false);

  const carregar = useCallback(async () => {
    if (!empresaId) return;
    const meu = ++pedido.current;
    setCarregando(true);
    try {
      if (!supabase) throw new Error("Backend não configurado");
      const { data, error } = await supabase.rpc("agente_despesas_documentos_tela");
      if (error) throw error;
      if (meu !== pedido.current) return;
      setDocumentos(documentosDaResposta(data));
      setErro(null);
      setCarregado(true);
      temLista.current = true;
    } catch (e) {
      if (meu !== pedido.current) return;
      console.error("[DocumentosWhatsAppTab] falha ao carregar:", e);
      // já com a lista na tela, uma falha passageira na atualização mantém o que estava
      if (temLista.current) toast.error(mensagemDeErro(e));
      else setErro(mensagemDeErro(e));
    } finally {
      if (meu === pedido.current) setCarregando(false);
    }
  }, [empresaId]);

  useEffect(() => {
    temLista.current = false;
    setDocumentos([]);
    setCarregado(false);
    setErro(null);
    setParaAnexar(null);
    setParaDescartar(null);
    carregar();
  }, [carregar]);

  // resolvido (ou já resolvido em outro lugar): sai da lista na hora e a lista é relida do banco
  const aoResolver = useCallback(
    (documentoId) => {
      setParaAnexar(null);
      setParaDescartar(null);
      setDocumentos((lista) => lista.filter((d) => d.id !== documentoId));
      carregar();
    },
    [carregar]
  );

  const abrirArquivo = async (documento) => {
    // aba aberta já no clique: depois do await o navegador bloquearia o pop-up
    const aba = window.open("", "_blank");
    setAbrindoId(documento.id);
    try {
      const url = await resolveStorageUrl(documento.arquivo_ref);
      if (!url || !aba) throw new Error(aba ? "sem URL" : "pop-up bloqueado");
      aba.opener = null;
      aba.location.href = url;
    } catch (e) {
      console.error("[DocumentosWhatsAppTab] abrir arquivo:", e);
      aba?.close();
      toast.error(
        aba
          ? "Não foi possível abrir o arquivo"
          : "O navegador bloqueou a nova aba. Libere as janelas do SIGO e tente de novo"
      );
    } finally {
      setAbrindoId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-slate-800 flex items-center gap-2">
            Documentos do WhatsApp
            {carregado && documentos.length > 0 && (
              <Badge variant="secondary">{documentos.length}</Badge>
            )}
          </h2>
          <p className="text-sm text-slate-500">
            Arquivos que chegaram pelos grupos de WhatsApp e não viraram anexo de uma despesa. Anexe
            a uma despesa que já existe ou marque como não despesa.
          </p>
        </div>
        <Button variant="outline" onClick={carregar} disabled={carregando} className="gap-2">
          {carregando ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <RefreshCw className="w-4 h-4" />
          )}
          Atualizar
        </Button>
      </div>

      {!carregado && erro ? (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 text-red-800 px-4 py-3 text-sm flex flex-col sm:flex-row sm:items-center justify-between gap-2"
        >
          <span>{erro}</span>
          <Button variant="outline" size="sm" onClick={carregar} disabled={carregando}>
            Tentar de novo
          </Button>
        </div>
      ) : !carregado ? (
        <div className="flex items-center justify-center gap-2 py-12 text-slate-500 text-sm">
          <Loader2 className="w-5 h-5 animate-spin" />
          Carregando documentos...
        </div>
      ) : (
        <ListaDocumentosWhatsApp
          documentos={documentos}
          abrindoId={abrindoId}
          onAbrir={abrirArquivo}
          onAnexar={setParaAnexar}
          onDescartar={setParaDescartar}
        />
      )}

      <AnexarDocumentoDialog
        documento={paraAnexar}
        onFechar={() => setParaAnexar(null)}
        onResolvido={aoResolver}
        transacoes={transacoes}
        fornecedores={fornecedores}
      />
      <DescartarDocumentoDialog
        documento={paraDescartar}
        onFechar={() => setParaDescartar(null)}
        onResolvido={aoResolver}
      />
    </div>
  );
}

/** A lista (sem estado nem servidor): vazia, mostra "Nenhum documento aguardando". */
export function ListaDocumentosWhatsApp({
  documentos = [],
  abrindoId = null,
  onAbrir,
  onAnexar,
  onDescartar,
}) {
  if (documentos.length === 0) {
    return (
      <div className="border rounded-lg py-12 px-4 text-center">
        <p className="font-medium text-slate-700">Nenhum documento aguardando</p>
        <p className="text-sm text-slate-500 mt-1">
          Quando um arquivo do WhatsApp não virar anexo de uma despesa, ele aparece aqui.
        </p>
      </div>
    );
  }

  const th = "text-left px-4 py-3 text-sm font-semibold text-slate-700 whitespace-nowrap";
  return (
    <div className="border rounded-lg overflow-x-auto">
      <table className="w-full">
        <thead className="bg-slate-100 border-b">
          <tr>
            <th className={th}>Tipo</th>
            <th className={th}>Valor</th>
            <th className={th}>Emitente</th>
            <th className={th}>Data do documento</th>
            <th className={th}>Recebido em</th>
            <th className={th}>Quem mandou</th>
            <th className={th}>Conta do fundo</th>
            <th className={`${th} text-right`}>Ações</th>
          </tr>
        </thead>
        <tbody>
          {documentos.map((d) => {
            const documentoPessoa = formatarDocumentoPessoa(d.emitente_documento);
            return (
              <tr key={d.id} className="border-b last:border-b-0 hover:bg-slate-50 align-top">
                <td className="px-4 py-3 text-sm">
                  <Badge variant="outline" className="whitespace-nowrap">
                    {rotuloDoTipo(d.tipo)}
                  </Badge>
                  {d.arquivo_nome && (
                    <div
                      className="text-xs text-slate-500 mt-1 max-w-[180px] truncate"
                      title={d.arquivo_nome}
                    >
                      {d.arquivo_nome}
                    </div>
                  )}
                </td>
                <td className="px-4 py-3 text-sm font-semibold text-slate-800 whitespace-nowrap">
                  {formatarValor(d.valor)}
                </td>
                <td className="px-4 py-3 text-sm">
                  <div>{d.emitente_nome || "—"}</div>
                  {documentoPessoa && (
                    <div className="text-xs text-slate-500 whitespace-nowrap">
                      {documentoPessoa}
                    </div>
                  )}
                </td>
                <td className="px-4 py-3 text-sm whitespace-nowrap">
                  {formatarData(d.data_emissao)}
                </td>
                <td className="px-4 py-3 text-sm whitespace-nowrap">
                  {formatarRecebidoEm(d.recebido_em)}
                </td>
                <td className="px-4 py-3 text-sm">{d.remetente_nome || "—"}</td>
                <td className="px-4 py-3 text-sm">{d.conta_fundo_nome || "—"}</td>
                <td className="px-4 py-3 text-sm">
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => onAbrir?.(d)}
                      disabled={abrindoId === d.id}
                    >
                      {abrindoId === d.id ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <ExternalLink className="w-4 h-4" />
                      )}
                      Abrir arquivo
                    </Button>
                    <Button size="sm" onClick={() => onAnexar?.(d)}>
                      <Paperclip className="w-4 h-4" />
                      Anexar a uma despesa
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="text-red-700"
                      onClick={() => onDescartar?.(d)}
                    >
                      <XCircle className="w-4 h-4" />
                      Não é despesa
                    </Button>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {documentos.length >= LIMITE_DA_LISTA && (
        <p className="px-4 py-2 text-xs text-slate-500 border-t">
          Mostrando os {LIMITE_DA_LISTA} mais recentes. Resolva estes para ver os outros.
        </p>
      )}
    </div>
  );
}

/** Uma linha do documento nos diálogos: tipo, valor, emitente e chegada. */
function ResumoDoDocumento({ documento }) {
  return (
    <div className="rounded-md border bg-slate-50 px-3 py-2 text-sm text-slate-700">
      <span className="font-medium">{rotuloDoTipo(documento.tipo)}</span>
      {" · "}
      {formatarValor(documento.valor)}
      {documento.emitente_nome ? ` · ${documento.emitente_nome}` : ""}
      <span className="text-slate-500">
        {" "}
        · recebido {formatarRecebidoEm(documento.recebido_em)}
      </span>
    </div>
  );
}

/** Uma despesa para escolher (candidata gravada ou achada na busca). */
function OpcaoDeDespesa({ despesa, escolhida, onEscolher, disabled }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={escolhida}
      disabled={disabled}
      onClick={() => onEscolher(despesa.transacao_id)}
      className={`w-full text-left px-3 py-2 border-b last:border-b-0 text-sm transition-colors disabled:opacity-60 ${
        escolhida ? "bg-blue-50 ring-1 ring-inset ring-blue-400" : "hover:bg-slate-50"
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="font-medium text-slate-800 truncate">{despesa.descricao || "—"}</div>
          <div className="text-xs text-slate-500 truncate">
            {[despesa.fornecedor_nome, despesa.projeto_nome].filter(Boolean).join(" · ") || "—"}
          </div>
        </div>
        <div className="text-right shrink-0">
          <div className="font-semibold text-slate-800">{formatarValor(despesa.valor)}</div>
          <div className="text-xs text-slate-500">
            {formatarData(despesa.data || despesa.data_vencimento)} ·{" "}
            {rotuloDoStatus(despesa.status)}
          </div>
        </div>
      </div>
      {(despesa.mesmo_documento || despesa.mesmo_valor || despesa.tem_nota) && (
        <div className="flex flex-wrap gap-1 mt-1">
          {despesa.mesmo_documento && <Badge variant="secondary">Mesmo CNPJ/CPF</Badge>}
          {despesa.mesmo_valor && <Badge variant="secondary">Mesmo valor</Badge>}
          {despesa.tem_nota && (
            <Badge variant="outline" className="text-amber-700 border-amber-300">
              Já tem nota ou recibo
            </Badge>
          )}
        </div>
      )}
    </button>
  );
}

function AnexarDocumentoDialog({ documento, onFechar, onResolvido, transacoes, fornecedores }) {
  const [busca, setBusca] = useState("");
  const [escolhida, setEscolhida] = useState(null);
  const [salvando, setSalvando] = useState(false);
  const documentoId = documento?.id;

  useEffect(() => {
    setBusca("");
    setEscolhida(null);
  }, [documentoId]);

  const candidatas = useMemo(() => candidatasDoDocumento(documento), [documento]);
  const achadas = useMemo(
    () =>
      buscarDespesas(transacoes, busca, {
        fornecedores,
        ignorar: candidatas.map((c) => c.transacao_id),
      }),
    [transacoes, busca, fornecedores, candidatas]
  );
  const buscaCurta = busca.trim().length < 2;

  const anexar = async () => {
    if (!documento || !escolhida || salvando) return;
    setSalvando(true);
    try {
      const { data, error } = await supabase.rpc("agente_despesas_anexar_documento", {
        p_documento_id: documento.id,
        p_transacao_id: escolhida,
      });
      if (error) throw error;
      toast.success(mensagemAoAnexar(data));
      onResolvido(documento.id);
    } catch (e) {
      console.error("[DocumentosWhatsAppTab] anexar:", e);
      toast.error(mensagemDeErro(e));
      if (erroTiraDaLista(e)) onResolvido(documento.id);
    } finally {
      setSalvando(false);
    }
  };

  return (
    <Dialog open={!!documento} onOpenChange={(aberto) => !aberto && !salvando && onFechar()}>
      <DialogContent className="max-w-2xl max-h-[85vh] flex flex-col">
        <DialogHeader>
          <DialogTitle>Anexar a uma despesa</DialogTitle>
          <DialogDescription>
            O arquivo vai como anexo da despesa escolhida. A despesa não muda: valor, situação e
            dados continuam como estão.
          </DialogDescription>
        </DialogHeader>

        {documento && (
          <div className="flex-1 overflow-y-auto space-y-4 pr-1">
            <ResumoDoDocumento documento={documento} />

            {candidatas.length > 0 && (
              <div className="space-y-2">
                <div className="text-sm font-semibold text-slate-700">Sugestões do agente</div>
                <div role="radiogroup" className="border rounded-md overflow-hidden">
                  {candidatas.map((c) => (
                    <OpcaoDeDespesa
                      key={c.transacao_id}
                      despesa={c}
                      escolhida={escolhida === c.transacao_id}
                      onEscolher={setEscolhida}
                      disabled={salvando}
                    />
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-2">
              <Label htmlFor="documentos-whatsapp-busca" className="font-semibold text-slate-700">
                {candidatas.length > 0 ? "Procurar outra despesa" : "Procurar a despesa"}
              </Label>
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                <Input
                  id="documentos-whatsapp-busca"
                  placeholder="Valor, descrição ou fornecedor"
                  value={busca}
                  onChange={(e) => setBusca(e.target.value)}
                  disabled={salvando}
                  className="pl-10"
                  autoComplete="off"
                />
              </div>
              {buscaCurta ? (
                <p className="text-xs text-slate-500">
                  Digite pelo menos 2 caracteres. Valor acha a despesa com diferença de até R$ 0,10.
                </p>
              ) : achadas.length === 0 ? (
                <p className="text-sm text-slate-500">Nenhuma despesa encontrada.</p>
              ) : (
                <div role="radiogroup" className="border rounded-md overflow-hidden">
                  {achadas.map((c) => (
                    <OpcaoDeDespesa
                      key={c.transacao_id}
                      despesa={c}
                      escolhida={escolhida === c.transacao_id}
                      onEscolher={setEscolhida}
                      disabled={salvando}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={onFechar} disabled={salvando}>
            Cancelar
          </Button>
          <Button onClick={anexar} disabled={!escolhida || salvando}>
            {salvando ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Paperclip className="w-4 h-4" />
            )}
            Anexar à despesa escolhida
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DescartarDocumentoDialog({ documento, onFechar, onResolvido }) {
  const [motivo, setMotivo] = useState("");
  const [tentou, setTentou] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const documentoId = documento?.id;

  useEffect(() => {
    setMotivo("");
    setTentou(false);
  }, [documentoId]);

  const problema = problemaDoMotivo(motivo);

  const descartar = async () => {
    setTentou(true);
    if (!documento || problema || salvando) return;
    setSalvando(true);
    try {
      const { data, error } = await supabase.rpc("agente_despesas_descartar_documento", {
        p_documento_id: documento.id,
        p_motivo: motivo.trim(),
      });
      if (error) throw error;
      toast.success(mensagemAoDescartar(data));
      onResolvido(documento.id);
    } catch (e) {
      console.error("[DocumentosWhatsAppTab] não é despesa:", e);
      toast.error(mensagemDeErro(e));
      if (erroTiraDaLista(e)) onResolvido(documento.id);
    } finally {
      setSalvando(false);
    }
  };

  return (
    <Dialog open={!!documento} onOpenChange={(aberto) => !aberto && !salvando && onFechar()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Não é despesa</DialogTitle>
          <DialogDescription>
            O documento sai da lista e o arquivo é apagado do SIGO em 30 dias. Nenhuma despesa é
            criada ou alterada.
          </DialogDescription>
        </DialogHeader>

        {documento && <ResumoDoDocumento documento={documento} />}

        <div className="space-y-2">
          <Label htmlFor="documentos-whatsapp-motivo">Motivo</Label>
          <Textarea
            id="documentos-whatsapp-motivo"
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            disabled={salvando}
            rows={3}
            placeholder="Ex.: foto repetida da mesma nota"
          />
          <div className="flex justify-between gap-2 text-xs">
            <span className="text-red-700">{tentou && problema ? problema : ""}</span>
            <span className="text-slate-500 whitespace-nowrap">
              {tamanhoDoMotivo(motivo)}/{MOTIVO_MAX}
            </span>
          </div>
        </div>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={onFechar} disabled={salvando}>
            Cancelar
          </Button>
          <Button variant="destructive" onClick={descartar} disabled={salvando}>
            {salvando && <Loader2 className="w-4 h-4 animate-spin" />}
            Marcar como não despesa
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

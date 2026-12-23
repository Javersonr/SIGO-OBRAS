import React, { useState, useEffect, useMemo, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Upload,
  Plus,
  Calendar,
  Trash2,
  FileText,
  CheckCircle2,
  Clock,
  Copy,
  Link2Off,
  X,
  FileWarning,
} from "lucide-react";
import { sigo, supabase } from "@/api/sigoClient";
import { isStatusPago } from "@/lib/financeiro-utils";
import {
  PERGUNTA_DESCONCILIAR,
  camposDaBaixa,
  desconciliarTransacao,
  estornarLancamento,
  marcarParcela,
  marcarParcelaNoBanco,
  preservarPagamentosDasParcelas,
} from "@/lib/baixa-financeira";
import { safeParseJSON } from "@/lib/json-utils";
import { ehBase44, ehImagem, ehPdf } from "@/lib/anexo-ref";
import ImgStorage from "@/components/ImgStorage";
import AnexoViewer from "@/components/shared/AnexoViewer";
import EntityCombobox from "@/components/shared/EntityCombobox";
import { categoriaDoFornecedor } from "@/lib/categorias-fornecedor";
import {
  adequarLeituraAoContexto,
  ehDocumentoFiscal,
  montarPreenchimento,
} from "@/lib/documento-financeiro";
import { dadosIniciaisCadastro } from "@/lib/ler-documento";
import { comContaGravada, rotuloGravado } from "@/lib/referencia-gravada";
import { assinaturaDasParcelas, formularioAlterado } from "@/lib/alteracao-nao-salva";
import AssociarMateriaisModal from "./AssociarMateriaisModal";
import LerDocumentoButton, { ConferirLeitura, PessoaNaoCadastrada } from "./LerDocumentoButton";
import NovoFornecedorConfigSheet from "../fornecedores/NovoFornecedorConfigSheet";
import ModalPagamento from "./ModalPagamento";
import ImportarFerramentasModal from "./ImportarFerramentasModal";
import { hojeLocalISO } from "@/lib/data-calendario";

export default function DespesaModal({
  showModal,
  setShowModal,
  selectedItem,
  form,
  setForm,
  contas,
  categorias,
  fornecedores,
  projetos,
  oportunidades,
  tipoDespesa: tipoDespesaProp,
  setTipoDespesa: setTipoDespesaProp,
  numeroParcelas,
  handleNumeroParcelasChange,
  parcelas,
  setParcelas,
  anexos,
  handleAnexoUpload,
  handleRemoverAnexo,
  handleSave,
  empresaAtiva,
  onReload,
  onEmitirRecibo,
  onDuplicar,
  onDesfazerConciliacao,
  podeEditar,
  // anexo que já subiu no "Ler documento" ({ nome, url: ref, tipo }). Sem esta
  // prop o botão "Ler documento" não aparece (nova despesa, edição, pré-lançamento
  // e reconciliação passam).
  adicionarAnexoPronto,
  // false quando o pai grava só os campos básicos (pré-lançamento e reconciliação: não gravam
  // parcelas, itens da nota nem chave/número do documento). Aí a leitura não liga o
  // parcelamento, não abre "Associar materiais" e não checa duplicidade da chave da NF-e.
  salvaDadosDoDocumento = true,
}) {
  // tipoDespesa pode vir do parent ou ser local — usamos local fallback.
  const [tipoDespesaLocal, setTipoDespesaLocal] = useState(tipoDespesaProp || "geral");
  const tipoDespesa = tipoDespesaProp ?? tipoDespesaLocal;
  const setTipoDespesa = setTipoDespesaProp ?? setTipoDespesaLocal;

  const [notaFiscal, setNotaFiscal] = useState({
    numero: "",
    chave: "",
    dataEmissao: "",
    dataEntrada: "",
    valorNota: "",
    statusAprovacao: "pendente",
  });
  const [itensNota, setItensNota] = useState([]);
  const [almoxarifados, setAlmoxarifados] = useState([]);
  const [almoxarifadoSelecionado, setAlmoxarifadoSelecionado] = useState("");
  const [transacaoDuplicada, setTransacaoDuplicada] = useState(null);
  const [verificandoDuplicidade, setVerificandoDuplicidade] = useState(false);
  const [permitirParcelamento, setPermitirParcelamento] = useState(false);
  const [mostrarParcelas, setMostrarParcelas] = useState(false);
  const [showAssociarMateriais, setShowAssociarMateriais] = useState(false);
  const [showLancamentoManual, setShowLancamentoManual] = useState(false);
  const [itemManual, setItemManual] = useState({
    descricao: "",
    codigo: "",
    unidade: "UN",
    quantidade: 0,
    valor_unitario: 0,
  });
  const [showNovoFornecedor, setShowNovoFornecedor] = useState(false);
  // cadastro rápido com os dados lidos (null = cadastro em branco, pelo "+")
  const [dadosNovoFornecedor, setDadosNovoFornecedor] = useState(null);
  // última leitura: { pessoaSugerida, duvidosos, avisos }
  const [leitura, setLeitura] = useState(null);

  // Dados bancários do fornecedor: editáveis aqui mesmo e SALVOS NO CADASTRO
  // do fornecedor (valem pra todas as despesas dele), não na despesa.
  const [dadosBancarios, setDadosBancarios] = useState("");
  const [dadosBancariosOriginal, setDadosBancariosOriginal] = useState("");
  useEffect(() => {
    let vivo = true;
    setDadosBancarios("");
    setDadosBancariosOriginal("");
    if (!form.fornecedor_id) return undefined;
    sigo.entities.Fornecedor.get(form.fornecedor_id)
      .then((f) => {
        if (!vivo) return;
        setDadosBancarios(f?.dados_bancarios || "");
        setDadosBancariosOriginal(f?.dados_bancarios || "");
      })
      .catch(() => {});
    return () => {
      vivo = false;
    };
  }, [form.fornecedor_id]);

  const salvarDadosBancariosSeMudou = async () => {
    if (!form.fornecedor_id) return;
    const novo = dadosBancarios.trim();
    if (novo === (dadosBancariosOriginal || "").trim()) return;
    await sigo.entities.Fornecedor.update(form.fornecedor_id, { dados_bancarios: novo || null });
    setDadosBancariosOriginal(novo);
  };

  // Formulário como abriu, para saber se há troca ainda não salva. Muda junto com a despesa aberta.
  const fotografar = () => ({
    item: selectedItem,
    form,
    parcelas: assinaturaDasParcelas(parcelas),
    anexos: anexos.map((a) => a.url).join("|"),
  });
  const [aoAbrir, setAoAbrir] = useState(fotografar);
  const [anexoRemovido, setAnexoRemovido] = useState(false);
  const [noPrimeiroToque, setNoPrimeiroToque] = useState(null);
  if (aoAbrir.item !== selectedItem) {
    setAoAbrir(fotografar());
    setAnexoRemovido(false);
    setNoPrimeiroToque(null);
  }

  // Anexo ainda subindo só entra na lista no fim do envio: fechar antes disso o perdia em silêncio.
  const [enviandoAnexos, setEnviandoAnexos] = useState(0);
  const enviarAnexos = async (e) => {
    setEnviandoAnexos((n) => n + 1);
    try {
      await handleAnexoUpload(e);
    } finally {
      setEnviandoAnexos((n) => n - 1);
    }
  };
  // "Ler documento" enviando ou lendo: salvar ou fechar agora descartaria o documento
  const [lendoDocumento, setLendoDocumento] = useState(false);
  const removerAnexo = (index) => {
    if (anexos[index]?.id) setAnexoRemovido(true);
    handleRemoverAnexo(index);
  };

  // Lançamento novo, pré-lançamento e conciliação (sem selectedItem): o pai preenche o formulário
  // depois de abrir, então a referência é como ele estava no primeiro toque ou tecla do usuário.
  const marcarPrimeiroToque = () => {
    if (!selectedItem && !noPrimeiroToque) setNoPrimeiroToque(fotografar());
  };

  const temAlteracaoPendente = () => {
    if (enviandoAnexos > 0 || lendoDocumento) return true;
    if (dadosBancarios.trim() !== (dadosBancariosOriginal || "").trim()) return true;
    const antes = selectedItem ? aoAbrir : noPrimeiroToque;
    if (!antes) return false;
    if (formularioAlterado(antes.form, form)) return true;
    if (assinaturaDasParcelas(parcelas) !== antes.parcelas) return true;
    // na edição os anexos gravados chegam depois de abrir: vale o que é novo ou foi retirado
    return selectedItem
      ? anexoRemovido || anexos.some((a) => !a.id)
      : fotografar().anexos !== antes.anexos;
  };

  // Salvar em andamento: um segundo clique criava a despesa (e a entrada de estoque) em dobro. A ref
  // barra o clique que chega antes de o botão desabilitar.
  const salvandoRef = useRef(false);
  const [salvando, setSalvando] = useState(false);

  // Esc, clique fora ou X com alteração na tela: fechava e a troca sumia sem aviso
  const tentarFechar = () => {
    if (salvandoRef.current) return; // o próprio salvar fecha ao terminar
    if (
      temAlteracaoPendente() &&
      !confirm("Há alterações não salvas nesta despesa. Fechar sem salvar?")
    ) {
      return;
    }
    setShowModal(false);
    setAnexoAberto(null);
  };

  // Pagar, estornar, duplicar e desfazer conciliação usam a despesa GRAVADA e fecham o formulário:
  // sem este aviso, a conta/categoria/centro trocados se perdiam (e o pagamento saía da conta antiga).
  const semAlteracaoPendente = (acao) => {
    if (salvandoRef.current) return false;
    if (enviandoAnexos > 0 || lendoDocumento) {
      alert(`Aguarde terminar o envio do documento e salve a despesa antes de ${acao}.`);
      return false;
    }
    if (!temAlteracaoPendente()) return true;
    alert(
      `Você alterou esta despesa e ainda não salvou.\n\nClique em "Salvar Despesa" antes de ${acao}, senão a alteração se perde.`
    );
    return false;
  };
  const [fornecedoresLocais, setFornecedoresLocais] = useState(fornecedores);

  useEffect(() => {
    setFornecedoresLocais(fornecedores);
  }, [fornecedores]);
  const [showNovoCentroCusto, setShowNovoCentroCusto] = useState(false);
  const [novoCentroCusto, setNovoCentroCusto] = useState({ nome: "", codigo: "" });
  const [centrosCusto, setCentrosCusto] = useState([]);
  const [showModalPagamento, setShowModalPagamento] = useState(false);
  const [despesaPagamento, setDespesaPagamento] = useState(null);
  const [showImportarFerramentas, setShowImportarFerramentas] = useState(false);
  // anexo aberto na janela flutuante (AnexoViewer): { url: ref, nome, tipo }
  const [anexoAberto, setAnexoAberto] = useState(null);

  // "Ler documento" (XML sem IA; PDF/foto pela IA): preenche o formulário para
  // o usuário conferir — nada é salvo aqui. A leitura sobrescreve os campos
  // que o documento trouxe e mantém os demais.
  const aplicarDocumentoLido = ({ documento, anexo }) => {
    const montado = montarPreenchimento(documento, {
      tipo: "despesa",
      pessoas: fornecedoresLocais,
      categorias,
    });
    const { patch, pessoaSugerida } = montado;
    // Na edição o parcelamento da despesa não muda; pré-lançamento e reconciliação não gravam
    // parcelas nem itens da nota (ver adequarLeituraAoContexto).
    const {
      parcelas: parcelasLidas,
      itens,
      avisos,
      tocaParcelamento,
    } = adequarLeituraAoContexto(montado, {
      edicao: Boolean(selectedItem),
      jaGerouEstoque: Boolean(selectedItem?.gerou_entrada_estoque),
      salvaDadosDoDocumento,
    });
    const { categoria_id: categoriaId, categoria_nome: categoriaNome, ...resto } = patch;
    setForm((prev) => ({
      ...prev,
      ...resto,
      // categoria já escolhida fica (igual à escolha do fornecedor no combobox)
      ...(categoriaId && !prev.categoria_id
        ? { categoria_id: categoriaId, categoria_nome: categoriaNome }
        : {}),
    }));

    // duplicatas/vencimentos → parcelas. O handleNumeroParcelasChange do pai
    // ainda enxerga o form antigo; o setParcelas logo depois é o que vale.
    if (tocaParcelamento) {
      if (parcelasLidas.length > 1) {
        handleNumeroParcelasChange(parcelasLidas.length);
        setParcelas(parcelasLidas);
        setPermitirParcelamento(true);
        setMostrarParcelas(true);
      } else if (patch.valor && permitirParcelamento) {
        // as parcelas na tela eram do valor anterior
        handleNumeroParcelasChange(1);
        setPermitirParcelamento(false);
        setMostrarParcelas(false);
      }
    }

    // "Nota nº" só para documento fiscal: boleto, recibo e PIX não são nota (e o número deles
    // também não vira numero_documento — ver montarPreenchimento)
    if (ehDocumentoFiscal(documento) && (documento.numero || documento.chave)) {
      setNotaFiscal((prev) => ({
        ...prev,
        numero: documento.numero || "",
        chave: documento.chave || "",
        dataEmissao: documento.data_emissao || "",
        dataEntrada: prev.dataEntrada || new Date().toLocaleDateString("en-CA"),
        valorNota: patch.valor || "",
      }));
    }
    // emitente para a Nota de Devolução (ela procura pelo numero_documento = chave)
    if (documento.chave) {
      try {
        sessionStorage.setItem(
          `nfe_emit_${documento.chave}`,
          JSON.stringify({
            cnpj: documento.emitente?.documento || "",
            nome: documento.emitente?.nome || "",
            ie: documento.emitente?.ie || "",
          })
        );
      } catch {
        /* sessionStorage indisponível: a devolução pede os dados à mão */
      }
    }

    // itens de nota de produto → associar materiais (entrada de estoque), como antes
    setItensNota(itens);
    if (itens.length > 0 && ["nfe", "nfce", "cupom"].includes(documento.tipo)) {
      setTipoDespesa("material");
      setShowAssociarMateriais(true);
    }

    adicionarAnexoPronto(anexo);
    setLeitura({ pessoaSugerida, duvidosos: documento.duvidosos || [], avisos });
  };

  useEffect(() => {
    if (selectedItem?.parcelado && selectedItem?.parcelas) {
      const parcelasData = safeParseJSON(selectedItem.parcelas, []);
      if (Array.isArray(parcelasData) && parcelasData.length > 0) {
        setPermitirParcelamento(true);
        setMostrarParcelas(true);
      }
    } else {
      setPermitirParcelamento(false);
      setMostrarParcelas(false);
    }
  }, [selectedItem]);

  // objeto NOVO: alterar a parcela no lugar mudava também a despesa da lista, e "fechar sem salvar"
  // não descartava a troca
  const mudarParcela = (index, campos) =>
    setParcelas((atuais) => atuais.map((p, i) => (i === index ? { ...p, ...campos } : p)));

  const toggleParcelamento = (checked) => {
    // o salvar recusa (as parcelas novas nascem em aberto): avisa já ao ligar
    if (checked && selectedItem?.parcelado !== true && isStatusPago(selectedItem?.status)) {
      alert("Esta despesa já está paga. Marque como pendente antes de parcelar.");
      return;
    }
    setPermitirParcelamento(checked);
    if (!checked) {
      handleNumeroParcelasChange(1);
      setMostrarParcelas(false);
    } else {
      if (form.valor && form.data_vencimento) {
        const numParcelas = numeroParcelas > 1 ? numeroParcelas : 2;
        handleNumeroParcelasChange(numParcelas);
        setMostrarParcelas(true);
      }
    }
  };

  useEffect(() => {
    if (empresaAtiva?.id) {
      sigo.entities.CentroCusto.filter({ empresa_id: empresaAtiva.id }).then(setCentrosCusto);
      sigo.entities.Almoxarifado.filter({ empresa_id: empresaAtiva.id, ativo: true }).then(
        (alms) => {
          setAlmoxarifados(alms);
          if (alms.length === 1) setAlmoxarifadoSelecionado(alms[0].id);
        }
      );
    }
  }, [empresaAtiva?.id]);

  // Re-verifica duplicidade quando o usuário edita a chave manualmente.
  // Pré-lançamento e reconciliação não gravam a chave: o aviso "vai falhar no banco" seria falso.
  useEffect(() => {
    const chave = form?.chave_nfe;
    if (!chave || !empresaAtiva?.id || !salvaDadosDoDocumento) {
      setTransacaoDuplicada(null);
      return;
    }
    let cancelled = false;
    setVerificandoDuplicidade(true);
    sigo.entities.TransacaoFinanceira.filter({ empresa_id: empresaAtiva.id, chave_nfe: chave })
      .then((rows) => {
        if (cancelled) return;
        const outras = (rows || []).filter((t) => t.id !== selectedItem?.id);
        setTransacaoDuplicada(outras[0] || null);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setVerificandoDuplicidade(false);
      });
    return () => {
      cancelled = true;
    };
  }, [form?.chave_nfe, empresaAtiva?.id, selectedItem?.id, salvaDadosDoDocumento]);

  const fornecedoresOrdenados = useMemo(() => {
    return [...fornecedoresLocais].sort((a, b) =>
      (a.nome_razao || "").localeCompare(b.nome_razao || "")
    );
  }, [fornecedoresLocais]);

  const handleSalvarCentroCusto = async () => {
    if (!novoCentroCusto.nome.trim()) {
      alert("Por favor, preencha o nome do centro de custo");
      return;
    }

    try {
      const centroCusto = await sigo.entities.CentroCusto.create({
        empresa_id: empresaAtiva.id,
        nome: novoCentroCusto.nome.trim(),
        // null e não "": o código é único por empresa e o 2º centro sem código era recusado
        codigo: novoCentroCusto.codigo.trim() || null,
        ativo: true,
      });

      const centros = await sigo.entities.CentroCusto.filter({ empresa_id: empresaAtiva.id });
      setCentrosCusto(centros);
      setForm({ ...form, centro_custo_id: centroCusto.id, centro_custo_nome: centroCusto.nome });
      setShowNovoCentroCusto(false);
      setNovoCentroCusto({ nome: "", codigo: "" });

      alert("Centro de custo criado com sucesso!");
    } catch {
      alert("Erro ao criar centro de custo. Tente novamente.");
    }
  };

  const categoriasOrdenadas = useMemo(() => {
    return [...categorias]
      .filter((c) => c.tipo === "Despesa")
      .sort((a, b) => (a.nome || "").localeCompare(b.nome || ""));
  }, [categorias]);

  const centrosCustoOrdenados = useMemo(() => {
    return [...centrosCusto].sort((a, b) => (a.nome || "").localeCompare(b.nome || ""));
  }, [centrosCusto]);

  const contasOrdenadas = useMemo(() => {
    return comContaGravada(
      [...contas].sort((a, b) => (a.nome || "").localeCompare(b.nome || "")),
      selectedItem
    );
  }, [contas, selectedItem]);

  const projetosOrdenados = useMemo(() => {
    return [...projetos].sort((a, b) => (a.nome || "").localeCompare(b.nome || ""));
  }, [projetos]);

  return (
    <>
      <Sheet
        open={showModal}
        onOpenChange={(open) => {
          if (!open) tentarFechar();
        }}
      >
        <SheetContent
          side="right"
          className="h-full overflow-y-auto p-0 flex flex-col lg:!inset-[auto_0_0_256px] lg:!w-[calc(100%-256px)] lg:!max-w-none"
          data-fullscreen-modal
          onPointerDownCapture={marcarPrimeiroToque}
          onKeyDownCapture={marcarPrimeiroToque}
        >
          <div className="sticky top-0 bg-white border-b p-6 z-10 flex-shrink-0 flex items-center justify-between">
            <SheetHeader className="flex-1">
              <SheetTitle>{selectedItem ? "Editar Despesa" : "Nova Despesa"}</SheetTitle>
              <p className="text-sm text-slate-500">Registre uma nova despesa do sistema</p>
            </SheetHeader>
            <button
              onClick={tentarFechar}
              aria-label="Fechar"
              className="ml-4 p-2 hover:bg-slate-100 rounded-lg lg:hidden"
            >
              <X className="w-5 h-5 text-slate-600" />
            </button>
          </div>

          <div className="p-6 flex-1 overflow-y-auto">
            <div className="space-y-6">
              {/* LER DOCUMENTO — nova despesa e edição, sempre que o pai recebe o anexo pronto */}
              {adicionarAnexoPronto && (
                <div className="space-y-2">
                  <LerDocumentoButton
                    tipo="despesa"
                    onLido={aplicarDocumentoLido}
                    onOcupado={setLendoDocumento}
                    className="w-full border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100"
                  />
                  <p className="text-xs text-slate-500">
                    O XML da nota é lido sem IA; PDF ou foto (DANFE, NFS-e, cupom, recibo, boleto,
                    PIX) é lido pela IA. Nada é salvo antes de você clicar em Salvar.
                  </p>
                  <ConferirLeitura duvidosos={leitura?.duvidosos} avisos={leitura?.avisos} />
                </div>
              )}

              {/* INFORMAÇÕES DA DESPESA */}
              <div>
                <h3 className="text-sm font-semibold text-slate-700 uppercase mb-4 pb-2 border-b">
                  Informações da Despesa
                </h3>

                <div className="space-y-4">
                  <div>
                    <Label>Descrição *</Label>
                    <Textarea
                      value={form.descricao}
                      onChange={(e) => setForm({ ...form, descricao: e.target.value })}
                      placeholder="Descrição detalhada da despesa"
                      className="mt-1.5"
                      rows={2}
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <Label>Valor (R$) *</Label>
                      <Input
                        type="number"
                        value={form.valor}
                        onChange={(e) => setForm({ ...form, valor: e.target.value })}
                        placeholder="0,00"
                        className="mt-1.5"
                        step="0.01"
                      />
                    </div>
                    <div>
                      <Label>Conta *</Label>
                      <Select
                        value={form.conta_id}
                        onValueChange={(v) => setForm({ ...form, conta_id: v })}
                      >
                        <SelectTrigger className="mt-1.5">
                          <SelectValue placeholder="Selecione a conta" />
                        </SelectTrigger>
                        <SelectContent>
                          {contasOrdenadas.map((c) => (
                            <SelectItem key={c.id} value={c.id}>
                              {c.nome}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <Label>Categoria</Label>
                      <div className="flex gap-2 mt-1.5">
                        <EntityCombobox
                          items={categoriasOrdenadas}
                          value={form.categoria_id}
                          onValueChange={(id, c) =>
                            setForm({
                              ...form,
                              categoria_id: id || null,
                              categoria_nome: c?.nome || null,
                            })
                          }
                          getLabel={(c) => c.nome}
                          rotuloGravado={rotuloGravado(selectedItem, form, "categoria", categorias)}
                          placeholder="Selecione a categoria"
                          searchPlaceholder="Buscar categoria..."
                          emptyText="Nenhuma categoria encontrada"
                          contentClassName="w-[300px]"
                        />
                      </div>
                    </div>
                    <div>
                      <Label>Fornecedor</Label>
                      <div className="flex gap-2 mt-1.5">
                        <EntityCombobox
                          items={fornecedoresOrdenados}
                          value={form.fornecedor_id}
                          onValueChange={(id, f) => {
                            // Categoria vazia → usa a do cadastro do fornecedor
                            const temCategoria =
                              form.categoria_id || rotuloGravado(selectedItem, form, "categoria");
                            const cat = temCategoria
                              ? null
                              : categoriaDoFornecedor(f, categoriasOrdenadas);
                            setForm({
                              ...form,
                              fornecedor_id: id || null,
                              fornecedor_nome: f?.nome_razao || null,
                              ...(cat && { categoria_id: cat.id, categoria_nome: cat.nome }),
                            });
                          }}
                          getLabel={(f) => f.nome_razao}
                          getSearchText={(f) => f.cnpj}
                          renderItem={(f) => (
                            <div className="flex flex-col">
                              <span className="font-medium">{f.nome_razao}</span>
                              {f.cnpj && <span className="text-xs text-slate-500">{f.cnpj}</span>}
                            </div>
                          )}
                          rotuloGravado={rotuloGravado(
                            selectedItem,
                            form,
                            "fornecedor",
                            fornecedoresLocais
                          )}
                          placeholder="Selecione o fornecedor"
                          searchPlaceholder="Buscar fornecedor..."
                          emptyText="Nenhum fornecedor encontrado"
                          contentClassName="w-[400px]"
                        />
                        <Button
                          size="icon"
                          className="bg-red-600 hover:bg-red-700 shrink-0"
                          onClick={() => {
                            setDadosNovoFornecedor(null);
                            setShowNovoFornecedor(true);
                          }}
                        >
                          <Plus className="w-4 h-4" />
                        </Button>
                      </div>
                      {!form.fornecedor_id && (
                        <PessoaNaoCadastrada
                          rotulo="Fornecedor"
                          pessoa={leitura?.pessoaSugerida}
                          onCadastrar={() => {
                            setDadosNovoFornecedor(
                              dadosIniciaisCadastro(leitura.pessoaSugerida, "cnpj")
                            );
                            setShowNovoFornecedor(true);
                          }}
                        />
                      )}
                      {form.fornecedor_id && (
                        <div className="mt-2">
                          <Label className="text-xs text-slate-500">
                            Dados bancários para pagamento (ficam no cadastro do fornecedor)
                          </Label>
                          <Textarea
                            value={dadosBancarios}
                            onChange={(e) => setDadosBancarios(e.target.value)}
                            placeholder={"Banco, agência, conta e favorecido\nPIX: chave"}
                            rows={2}
                            className="mt-1"
                          />
                        </div>
                      )}
                    </div>
                  </div>

                  <div>
                    <Label>Centro de Custo</Label>
                    <div className="flex gap-2 mt-1.5">
                      <EntityCombobox
                        items={centrosCustoOrdenados}
                        value={form.centro_custo_id}
                        onValueChange={(id, c) =>
                          setForm({
                            ...form,
                            centro_custo_id: id || null,
                            centro_custo_nome: c?.nome || null,
                          })
                        }
                        getLabel={(c) => c.nome}
                        getSearchText={(c) => c.codigo}
                        renderItem={(c) => (
                          <div className="flex flex-col">
                            <span className="font-medium">{c.nome}</span>
                            {c.codigo && <span className="text-xs text-slate-500">{c.codigo}</span>}
                          </div>
                        )}
                        rotuloGravado={rotuloGravado(
                          selectedItem,
                          form,
                          "centro_custo",
                          centrosCusto
                        )}
                        placeholder="Selecione o centro de custo"
                        searchPlaceholder="Buscar centro de custo..."
                        emptyText="Nenhum centro de custo encontrado"
                        contentClassName="w-[300px]"
                      />
                      <Button
                        size="icon"
                        className="bg-red-600 hover:bg-red-700 shrink-0"
                        onClick={() => setShowNovoCentroCusto(true)}
                      >
                        <Plus className="w-4 h-4" />
                      </Button>
                    </div>
                  </div>

                  <div>
                    <Label>Projeto</Label>
                    <div className="mt-1.5">
                      <EntityCombobox
                        items={projetosOrdenados}
                        value={form.projeto_id}
                        onValueChange={(id, p) =>
                          setForm({
                            ...form,
                            projeto_id: id || null,
                            projeto_nome: p?.nome || null,
                          })
                        }
                        getLabel={(p) => p.nome || "(sem nome)"}
                        rotuloGravado={rotuloGravado(selectedItem, form, "projeto", projetos)}
                        placeholder="Selecione o projeto"
                        searchPlaceholder="Buscar projeto..."
                        emptyText="Nenhum projeto encontrado"
                        contentClassName="w-[400px]"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-4">
                    <div>
                      <Label>Data de Competência *</Label>
                      <div className="relative mt-1.5">
                        <Input
                          type="date"
                          value={form.data_competencia || ""}
                          onChange={(e) => setForm({ ...form, data_competencia: e.target.value })}
                          onFocus={(e) => {
                            if (!form.data_competencia) {
                              setForm({
                                ...form,
                                data_competencia: hojeLocalISO(),
                              });
                            }
                          }}
                          className="pr-10"
                        />
                        <Calendar className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
                      </div>
                    </div>
                    <div>
                      <Label>Data de Vencimento *</Label>
                      <div className="relative mt-1.5">
                        <Input
                          type="date"
                          value={form.data_vencimento}
                          onChange={(e) => setForm({ ...form, data_vencimento: e.target.value })}
                          className="pr-10"
                        />
                        <Calendar className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
                      </div>
                    </div>
                    <div>
                      <Label>Data de Pagamento</Label>
                      <div className="relative mt-1.5">
                        {/* Só ativa se status == "pago": evita usuário gravar data
                            de pagamento em despesa ainda em aberto, o que quebra
                            DRE/fluxo de caixa por contar como realizada. */}
                        <Input
                          type="date"
                          value={form.data_pagamento || ""}
                          onChange={(e) => setForm({ ...form, data_pagamento: e.target.value })}
                          disabled={form.status !== "pago"}
                          className={`pr-10 ${
                            form.status !== "pago" ? "bg-slate-100 cursor-not-allowed" : ""
                          }`}
                          title={
                            form.status !== "pago"
                              ? "Mude o status para 'Pago' para registrar a data."
                              : ""
                          }
                        />
                        <Calendar className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
                      </div>
                      {form.status !== "pago" && (
                        <p className="text-xs text-slate-500 mt-1">
                          Disponível quando o status for "Pago".
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* DADOS DE NOTA FISCAL */}
              <div>
                <h3 className="text-sm font-semibold text-slate-700 uppercase mb-4 pb-2 border-b">
                  Nota Fiscal (Opcional)
                </h3>

                <div className="space-y-4">
                  <div>
                    {/* o XML da NF-e agora entra pelo "Ler documento" no topo */}
                    {notaFiscal.numero && (
                      <div className="p-2 bg-green-50 border border-green-200 rounded text-sm">
                        <p className="text-green-700">
                          Nota nº {notaFiscal.numero} lida do documento
                        </p>
                      </div>
                    )}

                    {/* Alerta de NFe duplicada */}
                    {transacaoDuplicada && (
                      <div className="mt-2 p-3 bg-red-50 border border-red-300 rounded text-sm flex items-start justify-between gap-3">
                        <div className="flex-1">
                          <p className="text-red-800 font-semibold">
                            ⚠️ NFe já lançada anteriormente
                          </p>
                          <p className="text-red-700 text-xs mt-1">
                            Chave: {form.chave_nfe?.slice(0, 12)}…{form.chave_nfe?.slice(-6)} •
                            Lançada em{" "}
                            {transacaoDuplicada.created_date
                              ? new Date(transacaoDuplicada.created_date).toLocaleDateString(
                                  "pt-BR"
                                )
                              : "data desconhecida"}
                            {transacaoDuplicada.created_by_name &&
                              ` por ${transacaoDuplicada.created_by_name}`}
                          </p>
                        </div>
                        <Button
                          variant="outline"
                          size="sm"
                          className="border-red-300 text-red-700"
                          onClick={() => {
                            const url = `/Financeiro?tab=despesas&transacaoId=${transacaoDuplicada.id}`;
                            window.open(url, "_blank");
                          }}
                        >
                          Ver lançamento
                        </Button>
                      </div>
                    )}
                    {verificandoDuplicidade && (
                      <p className="text-xs text-slate-400 mt-1">Verificando duplicidade…</p>
                    )}
                  </div>

                  {/* Selector de almoxarifado quando despesa é de material */}
                  {tipoDespesa === "material" && itensNota.length > 0 && (
                    <div className="p-3 bg-blue-50 border border-blue-200 rounded space-y-2">
                      <Label className="text-sm font-semibold text-blue-900">
                        Almoxarifado de Entrada *
                      </Label>
                      <p className="text-xs text-blue-700">
                        Os itens associados a um material serão lançados como entrada de estoque
                        neste almoxarifado.
                      </p>
                      <Select
                        value={almoxarifadoSelecionado}
                        onValueChange={setAlmoxarifadoSelecionado}
                      >
                        <SelectTrigger className="bg-white">
                          <SelectValue placeholder="Selecione o almoxarifado" />
                        </SelectTrigger>
                        <SelectContent>
                          {almoxarifados.map((a) => (
                            <SelectItem key={a.id} value={a.id}>
                              {a.nome}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )}

                  {/* Lista de itens da nota */}
                  {itensNota.length > 0 && (
                    <div className="border rounded-lg p-4 bg-slate-50">
                      <div className="flex items-center justify-between mb-3">
                        <Label className="text-sm font-semibold">Itens da Nota Fiscal</Label>
                        <div className="flex gap-2">
                          <Button
                            variant="link"
                            size="sm"
                            onClick={() => setShowImportarFerramentas(true)}
                            className="text-amber-600"
                          >
                            📦 Criar Ferramentas
                          </Button>
                          <Button
                            variant="link"
                            size="sm"
                            onClick={() => setShowAssociarMateriais(true)}
                            className="text-blue-600"
                          >
                            Gerenciar Materiais
                          </Button>
                        </div>
                      </div>
                      <div className="space-y-2 max-h-48 overflow-y-auto">
                        {itensNota.map((item, index) => (
                          <div
                            key={index}
                            className="flex items-center justify-between p-2 bg-white rounded border text-sm"
                          >
                            <div className="flex-1">
                              <p className="font-medium text-slate-800">{item.descricao}</p>
                              <p className="text-xs text-slate-500">
                                Qtd: {item.quantidade} {item.unidade} • Valor Unit: R${" "}
                                {item.valor_unitario?.toFixed(2)}
                              </p>
                            </div>
                            {item.material_nome && (
                              <span className="text-xs text-green-600 flex items-center gap-1">
                                <FileText className="w-3 h-3" />
                                {item.material_nome}
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <Label>Data Emissão</Label>
                      <div className="relative mt-1.5">
                        <Input
                          type="date"
                          value={notaFiscal.dataEmissao}
                          onChange={(e) =>
                            setNotaFiscal({ ...notaFiscal, dataEmissao: e.target.value })
                          }
                          className="pr-10"
                        />
                        <Calendar className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
                      </div>
                    </div>
                    <div>
                      <Label>Data de Entrada</Label>
                      <div className="relative mt-1.5">
                        <Input
                          type="date"
                          value={notaFiscal.dataEntrada}
                          onChange={(e) =>
                            setNotaFiscal({ ...notaFiscal, dataEntrada: e.target.value })
                          }
                          className="pr-10"
                        />
                        <Calendar className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <Label>Valor (R$)</Label>
                      <Input
                        type="number"
                        value={notaFiscal.valorNota}
                        onChange={(e) =>
                          setNotaFiscal({ ...notaFiscal, valorNota: e.target.value })
                        }
                        placeholder="0,00"
                        className="mt-1.5"
                        step="0.01"
                      />
                    </div>
                  </div>

                  <div>
                    <Label>Status de Aprovação</Label>
                    <Select
                      value={notaFiscal.statusAprovacao}
                      onValueChange={(v) => setNotaFiscal({ ...notaFiscal, statusAprovacao: v })}
                    >
                      <SelectTrigger className="mt-1.5">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="pendente">Pendente</SelectItem>
                        <SelectItem value="aprovado">Aprovado</SelectItem>
                        <SelectItem value="reprovado">Reprovado</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div>
                    <Label>Forma de Pagamento</Label>
                    <Select
                      value={form.forma_pagamento || ""}
                      onValueChange={(v) => setForm({ ...form, forma_pagamento: v })}
                    >
                      <SelectTrigger className="mt-1.5">
                        <SelectValue placeholder="Selecione a forma de pagamento" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="dinheiro">Dinheiro</SelectItem>
                        <SelectItem value="pix">PIX</SelectItem>
                        <SelectItem value="transferencia">Transferência</SelectItem>
                        <SelectItem value="boleto">Boleto</SelectItem>
                        <SelectItem value="cartao">Cartão</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {/* Anexos de Comprovantes */}
                  <div>
                    <Label>Anexar Comprovantes</Label>
                    <div className="mt-1.5 space-y-2">
                      <input
                        type="file"
                        multiple
                        accept="image/*,.pdf"
                        onChange={enviarAnexos}
                        className="hidden"
                        id="upload-comprovantes"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        className="w-full"
                        onClick={() => document.getElementById("upload-comprovantes").click()}
                      >
                        <Upload className="w-4 h-4 mr-2" />
                        Adicionar Comprovante
                      </Button>

                      {anexos.length > 0 && (
                        <div className="space-y-2">
                          {anexos.map((anexo, index) => {
                            // anexo.url = referência "bucket/path" (ou URL legada):
                            // a URL assinada é gerada na hora de exibir.
                            const antigo = ehBase44(anexo.url);
                            const isPdf = ehPdf(anexo.url, anexo.tipo);
                            const isImage = !antigo && ehImagem(anexo.url, anexo.tipo);

                            return (
                              <div
                                key={anexo.id || index}
                                className="flex items-center justify-between p-3 bg-white rounded-lg border hover:border-slate-300 transition-colors"
                              >
                                <div className="flex items-center gap-3 flex-1 min-w-0">
                                  {antigo ? (
                                    <div
                                      className="w-10 h-10 rounded flex items-center justify-center flex-shrink-0 bg-amber-50"
                                      title="Arquivo do sistema antigo (Base44) — não está mais disponível"
                                    >
                                      <FileWarning className="w-5 h-5 text-amber-500" />
                                    </div>
                                  ) : isImage ? (
                                    <div className="relative w-10 h-10 rounded overflow-hidden bg-slate-100 flex-shrink-0 flex items-center justify-center">
                                      {/* ícone fica por baixo enquanto a miniatura carrega */}
                                      <FileText className="w-5 h-5 text-slate-400" />
                                      <ImgStorage
                                        referencia={anexo.url}
                                        alt={anexo.nome}
                                        className="absolute inset-0 w-full h-full object-cover"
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
                                    {antigo ? (
                                      <p className="text-xs text-amber-600">
                                        Arquivo do sistema antigo — anexe de novo
                                      </p>
                                    ) : (
                                      anexo.tipo && (
                                        <p className="text-xs text-slate-500">{anexo.tipo}</p>
                                      )
                                    )}
                                  </div>
                                </div>
                                <div className="flex items-center gap-1 ml-2">
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    className="h-8 w-8"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      // janela flutuante: resolve a ref e trata PDF/imagem/Base44
                                      setAnexoAberto({
                                        url: anexo.url,
                                        nome: anexo.nome,
                                        tipo: anexo.tipo,
                                      });
                                    }}
                                    title="Visualizar"
                                  >
                                    <FileText className="w-4 h-4 text-blue-600" />
                                  </Button>
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    className="h-8 w-8"
                                    onClick={() => removerAnexo(index)}
                                    title="Remover"
                                  >
                                    <Trash2 className="w-4 h-4 text-red-500" />
                                  </Button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>

                  <div>
                    <Label>Número de Parcelas</Label>
                    <div className="space-y-2 mt-1.5">
                      <div className="flex items-center gap-2">
                        <Checkbox
                          id="parcelamento"
                          // sempre true/false: com undefined o Checkbox se marca sozinho
                          checked={
                            permitirParcelamento ||
                            Boolean(selectedItem?.parcelado && parcelas.length > 0)
                          }
                          onCheckedChange={toggleParcelamento}
                          disabled={selectedItem?.parcelado && parcelas.length > 0}
                        />
                        <label
                          htmlFor="parcelamento"
                          className="text-sm text-slate-600 cursor-pointer"
                        >
                          {selectedItem?.parcelado ? "Despesa parcelada" : "Permitir parcelamento"}
                        </label>
                      </div>
                      {(permitirParcelamento ||
                        (selectedItem?.parcelado && parcelas.length > 0)) && (
                        <div className="space-y-3">
                          <div className="flex items-center gap-4">
                            <Input
                              type="number"
                              value={numeroParcelas}
                              onChange={(e) => {
                                const num = parseInt(e.target.value) || 1;
                                handleNumeroParcelasChange(num);
                                if (num > 1) setMostrarParcelas(true);
                              }}
                              min="1"
                              max="120"
                              className="w-24"
                              disabled={selectedItem?.parcelado}
                            />
                            {numeroParcelas > 1 && parcelas.length > 0 && (
                              <Button
                                variant="link"
                                size="sm"
                                onClick={() => setMostrarParcelas(!mostrarParcelas)}
                                className="text-blue-600"
                              >
                                {mostrarParcelas ? "Ocultar" : "Mostrar"} {parcelas.length} parcelas
                              </Button>
                            )}
                          </div>
                          {numeroParcelas > 1 &&
                            parcelas.length === 0 &&
                            !selectedItem?.parcelado && (
                              <p className="text-xs text-orange-600 bg-orange-50 p-2 rounded">
                                ⚠️ Preencha o Valor e Data de Vencimento para gerar as parcelas
                              </p>
                            )}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Gerenciamento de Parcelas */}
                  {mostrarParcelas &&
                    permitirParcelamento &&
                    numeroParcelas > 1 &&
                    parcelas.length > 0 && (
                      <div className="border rounded-lg p-4 bg-slate-50 space-y-3">
                        <div className="flex items-center justify-between mb-3">
                          <Label className="text-sm font-semibold">Gerenciar Parcelas</Label>
                          <div className="flex items-center gap-4 text-xs">
                            <span className="flex items-center gap-1 text-green-600">
                              <CheckCircle2 className="w-3 h-3" />
                              {parcelas.filter((p) => isStatusPago(p.status)).length} Pagas
                            </span>
                            <span className="flex items-center gap-1 text-orange-600">
                              <Clock className="w-3 h-3" />
                              {parcelas.filter((p) => p.status === "em_aberto").length} Pendentes
                            </span>
                            <span className="text-slate-600 font-semibold">
                              Total:{" "}
                              {new Intl.NumberFormat("pt-BR", {
                                style: "currency",
                                currency: "BRL",
                              }).format(
                                parcelas.reduce((acc, p) => acc + (parseFloat(p.valor) || 0), 0)
                              )}
                            </span>
                          </div>
                        </div>
                        <div className="space-y-2 max-h-80 overflow-y-auto">
                          {parcelas.map((parcela, index) => (
                            <div
                              key={index}
                              className={`grid grid-cols-12 gap-3 p-3 rounded-lg border-2 transition-all ${
                                isStatusPago(parcela.status)
                                  ? "bg-green-50 border-green-200"
                                  : "bg-white border-slate-200 hover:border-slate-300"
                              }`}
                            >
                              <div className="col-span-2 flex items-center">
                                <div className="flex flex-col">
                                  <Label className="text-xs text-slate-500 mb-1">Parcela</Label>
                                  <div className="flex items-center gap-2">
                                    {isStatusPago(parcela.status) ? (
                                      <CheckCircle2 className="w-4 h-4 text-green-600" />
                                    ) : (
                                      <Clock className="w-4 h-4 text-orange-500" />
                                    )}
                                    <span className="text-sm font-bold">
                                      {parcela.numero}/{parcelas.length}
                                    </span>
                                  </div>
                                </div>
                              </div>
                              <div className="col-span-3">
                                <Label className="text-xs text-slate-500">Vencimento</Label>
                                <Input
                                  type="date"
                                  value={parcela.data_vencimento}
                                  onChange={(e) => {
                                    mudarParcela(index, { data_vencimento: e.target.value });
                                  }}
                                  className="h-9 text-sm mt-1"
                                />
                              </div>
                              <div className="col-span-2">
                                <Label className="text-xs text-slate-500">Valor</Label>
                                <Input
                                  type="number"
                                  value={parcela.valor}
                                  onChange={(e) => {
                                    mudarParcela(index, {
                                      valor: parseFloat(e.target.value) || 0,
                                    });
                                  }}
                                  className="h-9 text-sm mt-1"
                                  step="0.01"
                                />
                              </div>
                              <div className="col-span-3">
                                <Label className="text-xs text-slate-500">Data Pagamento</Label>
                                <Input
                                  type="date"
                                  value={parcela.data_pagamento || ""}
                                  onChange={(e) => {
                                    mudarParcela(index, { data_pagamento: e.target.value });
                                  }}
                                  className="h-9 text-sm mt-1"
                                  // na edição o pagamento só muda pelos botões "Pagar"/"Pago" (vai
                                  // ao extrato na hora): a data digitada aqui nunca era gravada
                                  disabled={!!selectedItem?.id || !isStatusPago(parcela.status)}
                                  title={
                                    selectedItem?.id && isStatusPago(parcela.status)
                                      ? "Para mudar a data, clique em Pago para desfazer e pague de novo com a data certa"
                                      : undefined
                                  }
                                />
                              </div>
                              <div className="col-span-2 flex items-end">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant={isStatusPago(parcela.status) ? "outline" : "default"}
                                  className={
                                    isStatusPago(parcela.status)
                                      ? "w-full"
                                      : "w-full bg-green-600 hover:bg-green-700"
                                  }
                                  onClick={async () => {
                                    // na edição, a parcela é paga na conta GRAVADA da despesa
                                    const acao = isStatusPago(parcela.status)
                                      ? "desfazer o pagamento da parcela"
                                      : "pagar a parcela";
                                    if (selectedItem?.id && !semAlteracaoPendente(acao)) return;
                                    if (isStatusPago(parcela.status)) {
                                      const conciliada = !!selectedItem?.conciliado;
                                      if (
                                        !conciliada &&
                                        !confirm("Desfazer o pagamento desta parcela?")
                                      )
                                        return;
                                      // array NOVO: antes alterava o objeto da lista no lugar
                                      const novasParcelas = marcarParcela(parcelas, index, {
                                        pago: false,
                                      });

                                      // Despesa nova: só o formulário. Edição: só esta parcela, no
                                      // banco (financeiro_marcar_parcela, 0155, que retira a linha
                                      // do extrato), sem regravar o JSON desta cópia; conciliada com
                                      // o extrato do banco, desfaz a conciliação antes (0156).
                                      if (!selectedItem?.id) {
                                        setParcelas(novasParcelas);
                                        return;
                                      }
                                      try {
                                        let gravadas = null;
                                        const desfez = await estornarLancamento({
                                          conciliado: conciliada,
                                          estornar: async () => {
                                            gravadas = await marcarParcelaNoBanco(
                                              supabase,
                                              selectedItem.id,
                                              index,
                                              { pago: false }
                                            );
                                          },
                                          desconciliar: () =>
                                            desconciliarTransacao(supabase, selectedItem.id),
                                          confirmar: () => confirm(PERGUNTA_DESCONCILIAR),
                                        });
                                        if (!desfez) return;
                                        // o pagamento vem do banco; o resto do formulário fica
                                        setParcelas((atuais) =>
                                          preservarPagamentosDasParcelas(
                                            atuais,
                                            safeParseJSON(gravadas, [])
                                          )
                                        );
                                        onReload();
                                      } catch (err) {
                                        alert(
                                          "Erro ao desfazer o pagamento da parcela: " +
                                            (err?.message || err)
                                        );
                                      }
                                    } else {
                                      // Abrir modal de pagamento para esta parcela
                                      setDespesaPagamento({
                                        ...selectedItem,
                                        _parcelaIndex: index,
                                        _parcela: parcela,
                                        valor: parcela.valor,
                                      });
                                      setShowModalPagamento(true);
                                    }
                                  }}
                                >
                                  {isStatusPago(parcela.status) ? (
                                    <>
                                      <CheckCircle2 className="w-3 h-3 mr-1" />
                                      Pago
                                    </>
                                  ) : (
                                    <>
                                      <Clock className="w-3 h-3 mr-1" />
                                      Pagar
                                    </>
                                  )}
                                </Button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                </div>
              </div>
            </div>
          </div>

          <div className="sticky bottom-0 bg-white border-t p-6 flex-shrink-0 space-y-3">
            {/* Ações Adicionais - apenas quando editando */}
            {selectedItem && (
              <div className="flex flex-wrap gap-2 pb-3 border-b">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    if (onEmitirRecibo) onEmitirRecibo(selectedItem);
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
                    if (onDuplicar && semAlteracaoPendente("duplicar")) {
                      setShowModal(false);
                      onDuplicar(selectedItem);
                    }
                  }}
                  className="text-purple-600"
                >
                  <Copy className="w-4 h-4 mr-2" />
                  Duplicar
                </Button>
                {selectedItem.conciliado && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      if (onDesfazerConciliacao && semAlteracaoPendente("desfazer a conciliação")) {
                        setShowModal(false);
                        onDesfazerConciliacao(selectedItem);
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
              <Button
                variant="outline"
                onClick={() => setShowModal(false)}
                disabled={salvando}
                className="flex-1"
              >
                Cancelar
              </Button>
              {selectedItem && (
                <Button
                  onClick={async () => {
                    const isPago = isStatusPago(selectedItem.status);
                    if (
                      !semAlteracaoPendente(isPago ? "marcar como pendente" : "marcar como pago")
                    ) {
                      return;
                    }

                    if (isPago) {
                      // parcelada: quem move o extrato são as parcelas (JSON), não o status
                      if (selectedItem.parcelado === true) {
                        alert("Despesa parcelada: desfaça o pagamento parcela a parcela, acima.");
                        return;
                      }
                      const conciliada = !!selectedItem.conciliado;
                      if (!conciliada && !confirm("Marcar esta despesa como pendente?")) return;
                      try {
                        // só a transação: o banco (0155) retira a linha do extrato; conciliada
                        // com o extrato do banco, desfaz a conciliação antes (0156)
                        const estornou = await estornarLancamento({
                          conciliado: conciliada,
                          estornar: () =>
                            sigo.entities.TransacaoFinanceira.update(
                              selectedItem.id,
                              camposDaBaixa(false)
                            ),
                          desconciliar: () => desconciliarTransacao(supabase, selectedItem.id),
                          confirmar: () => confirm(PERGUNTA_DESCONCILIAR),
                        });
                        if (!estornou) return;
                        setShowModal(false);
                        onReload();
                      } catch (err) {
                        alert("Erro ao marcar como pendente: " + (err?.message || err));
                        onReload(); // a conciliação pode ter sido desfeita antes da falha
                      }
                    } else {
                      // parcelada: o status dela não move o extrato (0155) — "pago"
                      // aqui ficaria pago sem sair dinheiro de conta nenhuma
                      if (selectedItem.parcelado === true) {
                        alert("Despesa parcelada: registre o pagamento parcela a parcela, acima.");
                        return;
                      }
                      setDespesaPagamento(selectedItem);
                      setShowModalPagamento(true);
                    }
                  }}
                  className={
                    isStatusPago(selectedItem.status)
                      ? "bg-blue-600 hover:bg-blue-700 flex-1"
                      : "bg-green-600 hover:bg-green-700 flex-1"
                  }
                >
                  <CheckCircle2 className="w-4 h-4 mr-2" />
                  {isStatusPago(selectedItem.status) ? "Marcar como Pendente" : "Marcar como Pago"}
                </Button>
              )}
              <Button
                disabled={salvando}
                onClick={async () => {
                  if (salvandoRef.current) return;
                  // Diz QUAL campo obrigatório falta, em vez de um botão morto
                  // (antes o botão ficava disabled e o clique não fazia nada → o
                  // usuário via "não salvou" sem entender o porquê).
                  const faltando = [];
                  if (!form.descricao) faltando.push("Descrição");
                  if (!form.valor) faltando.push("Valor");
                  if (!form.data_vencimento) faltando.push("Data de Vencimento");
                  if (!form.conta_id) faltando.push("Conta");
                  if (enviandoAnexos > 0) {
                    alert("Aguarde terminar o envio do anexo e clique em Salvar de novo.");
                    return;
                  }
                  if (lendoDocumento) {
                    alert("Aguarde terminar a leitura do documento e clique em Salvar de novo.");
                    return;
                  }
                  if (faltando.length > 0) {
                    alert("Preencha antes de salvar:\n• " + faltando.join("\n• "));
                    return;
                  }
                  // Bloqueio adicional contra duplicidade caso a chave tenha sido
                  // colada/digitada após a importação inicial.
                  if (transacaoDuplicada) {
                    if (
                      !confirm(
                        `Já existe um lançamento com esta chave NFe (criado em ${
                          transacaoDuplicada.created_date
                            ? new Date(transacaoDuplicada.created_date).toLocaleDateString("pt-BR")
                            : "data desconhecida"
                        }).\n\nDeseja salvar mesmo assim? (Vai falhar no banco pelo índice único)`
                      )
                    ) {
                      return;
                    }
                  }
                  // Falta selecionar almoxarifado quando o usuário pretende
                  // lançar entrada de estoque a partir da NFe.
                  if (
                    tipoDespesa === "material" &&
                    itensNota.some((i) => i.material_id_associado || i.material_id) &&
                    !almoxarifadoSelecionado
                  ) {
                    alert(
                      "Selecione um almoxarifado de entrada antes de salvar — há itens associados a materiais."
                    );
                    return;
                  }
                  salvandoRef.current = true;
                  setSalvando(true);
                  try {
                    await salvarDadosBancariosSeMudou();
                    await handleSave({
                      itensNota,
                      almoxarifadoId: almoxarifadoSelecionado || null,
                      chaveNfe: form.chave_nfe || null,
                      tipoDespesa,
                    });
                  } catch (err) {
                    console.error("Erro ao salvar despesa:", err);
                    alert(
                      "❌ Não foi possível salvar a despesa.\n\nErro: " +
                        (err?.message || String(err)) +
                        "\n\nNada foi gravado. Tente de novo; se persistir, me mande este texto."
                    );
                  } finally {
                    salvandoRef.current = false;
                    setSalvando(false);
                  }
                }}
                className="bg-red-600 hover:bg-red-700 flex-1"
              >
                {salvando ? "Salvando..." : "Salvar Despesa"}
              </Button>
            </div>
          </div>
        </SheetContent>

        {/* Modal de Associação de Materiais */}
        <AssociarMateriaisModal
          open={showAssociarMateriais}
          onOpenChange={setShowAssociarMateriais}
          itensNota={itensNota}
          empresaAtiva={empresaAtiva}
          onConfirm={(itensAssociados) => {
            setItensNota(itensAssociados);
            // Aqui você pode criar movimentações de estoque automaticamente
            alert("Materiais associados! Os itens serão lançados no estoque ao salvar.");
          }}
        />

        {/* Modal de Importação de Ferramentas */}
        <ImportarFerramentasModal
          open={showImportarFerramentas}
          onOpenChange={setShowImportarFerramentas}
          itensNota={itensNota}
          empresaAtiva={empresaAtiva}
        />

        {/* Modal de Lançamento Manual */}
        <Sheet open={showLancamentoManual} onOpenChange={setShowLancamentoManual}>
          <SheetContent
            side="right"
            className="h-full overflow-y-auto p-0 flex flex-col w-full md:w-auto md:inset-auto md:right-0"
            data-fullscreen-modal
          >
            <div className="sticky top-0 bg-white border-b p-6 z-10 flex-shrink-0 flex items-center justify-between">
              <SheetHeader className="flex-1">
                <SheetTitle>Lançar Item Manualmente</SheetTitle>
              </SheetHeader>
              <button
                onClick={() => setShowLancamentoManual(false)}
                className="ml-4 p-2 hover:bg-slate-100 rounded-lg lg:hidden"
              >
                <X className="w-5 h-5 text-slate-600" />
              </button>
            </div>
            <div className="p-6 flex-1 overflow-y-auto space-y-4">
              <div>
                <Label>Descrição *</Label>
                <Input
                  value={itemManual.descricao}
                  onChange={(e) => setItemManual({ ...itemManual, descricao: e.target.value })}
                  placeholder="Descrição do item"
                  className="mt-1.5"
                />
              </div>
              <div>
                <Label>Código</Label>
                <Input
                  value={itemManual.codigo}
                  onChange={(e) => setItemManual({ ...itemManual, codigo: e.target.value })}
                  placeholder="Código do produto"
                  className="mt-1.5"
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label>Unidade</Label>
                  <Input
                    value={itemManual.unidade}
                    onChange={(e) => setItemManual({ ...itemManual, unidade: e.target.value })}
                    className="mt-1.5"
                  />
                </div>
                <div>
                  <Label>Quantidade *</Label>
                  <Input
                    type="number"
                    value={itemManual.quantidade}
                    onChange={(e) =>
                      setItemManual({ ...itemManual, quantidade: parseFloat(e.target.value) || 0 })
                    }
                    className="mt-1.5"
                    step="0.01"
                  />
                </div>
              </div>
              <div>
                <Label>Valor Unitário *</Label>
                <Input
                  type="number"
                  value={itemManual.valor_unitario}
                  onChange={(e) =>
                    setItemManual({
                      ...itemManual,
                      valor_unitario: parseFloat(e.target.value) || 0,
                    })
                  }
                  placeholder="0,00"
                  className="mt-1.5"
                  step="0.01"
                />
              </div>
            </div>
            <div className="sticky bottom-0 bg-white border-t p-6 flex-shrink-0 flex gap-3">
              <Button
                variant="outline"
                onClick={() => setShowLancamentoManual(false)}
                className="flex-1"
              >
                Cancelar
              </Button>
              <Button
                onClick={() => {
                  if (itemManual.descricao && itemManual.quantidade > 0) {
                    setItensNota([
                      ...itensNota,
                      {
                        ...itemManual,
                        valor_total: itemManual.quantidade * itemManual.valor_unitario,
                      },
                    ]);
                    setItemManual({
                      descricao: "",
                      codigo: "",
                      unidade: "UN",
                      quantidade: 0,
                      valor_unitario: 0,
                    });
                    setShowLancamentoManual(false);
                    setShowAssociarMateriais(true);
                  }
                }}
                disabled={!itemManual.descricao || itemManual.quantidade <= 0}
                className="flex-1"
              >
                Adicionar Item
              </Button>
            </div>
          </SheetContent>
        </Sheet>

        {/* Modal Novo Fornecedor - usa o Sheet do módulo Configurações */}
        <NovoFornecedorConfigSheet
          open={showNovoFornecedor}
          onOpenChange={setShowNovoFornecedor}
          empresaAtiva={empresaAtiva}
          dadosIniciais={dadosNovoFornecedor}
          onFornecedorCriado={(fornecedor) => {
            setFornecedoresLocais((prev) => [...prev, fornecedor]);
            // categoria vazia → a do cadastro (igual à escolha no combobox)
            const cat = categoriaDoFornecedor(fornecedor, categoriasOrdenadas);
            setForm((prev) => ({
              ...prev,
              fornecedor_id: fornecedor.id,
              fornecedor_nome: fornecedor.nome_razao,
              ...(cat && !prev.categoria_id && { categoria_id: cat.id, categoria_nome: cat.nome }),
            }));
            setLeitura((prev) => (prev ? { ...prev, pessoaSugerida: null } : prev));
            if (onReload) onReload();
          }}
        />

        {/* Modal Novo Centro de Custo */}
        <Sheet open={showNovoCentroCusto} onOpenChange={setShowNovoCentroCusto}>
          <SheetContent
            side="right"
            className="h-full overflow-y-auto p-0 flex flex-col w-full md:w-auto md:inset-auto md:right-0"
            data-fullscreen-modal
          >
            <div className="sticky top-0 bg-white border-b p-6 z-10 flex-shrink-0 flex items-center justify-between">
              <SheetHeader className="flex-1">
                <SheetTitle>Novo Centro de Custo</SheetTitle>
              </SheetHeader>
              <button
                onClick={() => setShowNovoCentroCusto(false)}
                className="ml-4 p-2 hover:bg-slate-100 rounded-lg lg:hidden"
              >
                <X className="w-5 h-5 text-slate-600" />
              </button>
            </div>
            <div className="p-6 flex-1 overflow-y-auto space-y-4">
              <div>
                <Label>Nome *</Label>
                <Input
                  value={novoCentroCusto.nome}
                  onChange={(e) => setNovoCentroCusto({ ...novoCentroCusto, nome: e.target.value })}
                  placeholder="Nome do centro de custo"
                  className="mt-1.5"
                />
              </div>
              <div>
                <Label>Código</Label>
                <Input
                  value={novoCentroCusto.codigo}
                  onChange={(e) =>
                    setNovoCentroCusto({ ...novoCentroCusto, codigo: e.target.value })
                  }
                  placeholder="Código do centro"
                  className="mt-1.5"
                />
              </div>
            </div>
            <div className="sticky bottom-0 bg-white border-t p-6 flex-shrink-0 flex gap-3">
              <Button
                variant="outline"
                onClick={() => setShowNovoCentroCusto(false)}
                className="flex-1"
              >
                Cancelar
              </Button>
              <Button
                onClick={handleSalvarCentroCusto}
                disabled={!novoCentroCusto.nome}
                className="flex-1"
              >
                Salvar Centro de Custo
              </Button>
            </div>
          </SheetContent>
        </Sheet>

        <ModalPagamento
          open={showModalPagamento}
          onOpenChange={setShowModalPagamento}
          despesa={despesaPagamento}
          empresaAtiva={empresaAtiva}
          onConfirm={async (dataPagamento, comprovanteUrl) => {
            // Se é pagamento de parcela individual: só o JSON `parcelas` (status
            // "pago" + data_pagamento da parcela) — o banco (0155) lança a parcela no
            // extrato na mesma gravação. Array NOVO: antes alterava a lista no lugar.
            if (despesaPagamento?._parcelaIndex !== undefined) {
              const novasParcelas = marcarParcela(parcelas, despesaPagamento._parcelaIndex, {
                pago: true,
                dataPagamento,
                comprovanteUrl,
              });

              // Se está editando, salvar direto: só esta parcela, no banco
              // (financeiro_marcar_parcela), sem regravar o JSON desta cópia
              if (selectedItem?.id) {
                let gravadas;
                try {
                  gravadas = await marcarParcelaNoBanco(
                    supabase,
                    selectedItem.id,
                    despesaPagamento._parcelaIndex,
                    { pago: true, dataPagamento, comprovanteUrl }
                  );
                } catch (err) {
                  alert("Erro ao registrar o pagamento da parcela: " + (err?.message || err));
                  return;
                }
                setParcelas((atuais) =>
                  preservarPagamentosDasParcelas(atuais, safeParseJSON(gravadas, []))
                );
                setShowModalPagamento(false);
                onReload();
              } else {
                setParcelas(novasParcelas);
              }
            } else {
              // Pagamento normal da despesa inteira (já gravado pelo ModalPagamento)
              setShowModalPagamento(false);
              setShowModal(false);
              // a tela dizia "Comprovante anexado" e o arquivo não ficava na despesa
              if (comprovanteUrl && despesaPagamento?.id) {
                try {
                  await sigo.entities.TransacaoAnexo.create({
                    empresa_id: empresaAtiva.id,
                    transacao_id: despesaPagamento.id,
                    nome: "Comprovante de Pagamento",
                    url: comprovanteUrl,
                    tipo: "comprovante",
                  });
                } catch (err) {
                  alert(
                    "O pagamento foi registrado, mas o comprovante não foi anexado: " +
                      (err?.message || err) +
                      "\n\nAbra a despesa e envie o comprovante de novo."
                  );
                }
              }
              onReload();
            }
          }}
          onExcluir={async (item) => {
            try {
              await sigo.entities.PreLancamento.delete(item.id);
              setShowModalPagamento(false);
              onReload();
            } catch (err) {
              alert("Erro ao excluir pré-lançamento: " + err.message);
            }
          }}
        />
      </Sheet>

      {/* Visualizador de anexo (janela flutuante, portal no body) */}
      <AnexoViewer
        anexo={anexoAberto}
        open={!!anexoAberto}
        onOpenChange={(v) => !v && setAnexoAberto(null)}
      />
    </>
  );
}

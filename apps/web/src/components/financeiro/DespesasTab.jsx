import React, { useState, useEffect, useMemo, useRef } from "react";
import { gerarDatasParcelas } from "@/lib/parcelas";
import { csvParaObjetos } from "@/lib/csv";
import { filtrarTransacoes } from "@/lib/filtros-transacao";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Plus,
  Edit,
  Trash2,
  Upload,
  Download,
  FileSpreadsheet,
  ChevronDown,
  CheckCircle2,
  MoreVertical,
  FileText,
  Paperclip,
  Eye,
  Link2Off,
  Copy,
  Settings,
  Link2,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { sigo, supabase } from "@/api/sigoClient";
import { safeParseJSON } from "@/lib/json-utils";
import {
  acrescentarAnexoPronto,
  mesclarAnexosCarregados,
  planejarSincronizacaoAnexos,
  refDoUpload,
} from "@/lib/anexo-ref";
import { lerXmlFiscal, textoDoXml } from "@/lib/nfe-xml";
import { acharPessoa } from "@/lib/documento-financeiro";
import { cadastroDoXml, lancamentoDoXml } from "@/lib/importacao-xml";
import { baixarReciboQuitado } from "@/lib/recibo-quitado";
import { isStatusPago } from "@/lib/financeiro-utils";
import { nomeParaGravar } from "@/lib/referencia-gravada";
import {
  PERGUNTA_DESCONCILIAR,
  camposDaBaixa,
  classificarBaixaEmLote,
  desconciliarTransacao,
  ehErroConciliacao,
  estornarLancamento,
  preservarPagamentosDasParcelas,
  resumoBaixaEmLote,
  statusDaParcelada,
} from "@/lib/baixa-financeira";
import { toast } from "sonner";

import FiltroRapido from "./FiltroRapido";
import CardsResumo from "./CardsResumo";
import BarraProgressoImportacao from "./BarraProgressoImportacao";
import DetalheDespesaModal from "./DetalheDespesaModal";
import { parseData, parseValor, formatCurrency, formatarDataBR, hojeLocalISO } from "./utils";
import SortableTableHeader from "../shared/SortableTableHeader";
import DespesaModal from "./DespesaModal";
import ConciliarNotas from "./ConciliarNotas";
import { useNotasDasDespesas } from "./useNotasDasDespesas";
import { SITUACAO_NOTA, notasDaDespesa } from "@/lib/notas-despesas";
import { autorizarSemNota, desligarNota, revogarSemNota } from "@/lib/notas-despesas-dados";

export default function DespesasTab({
  empresaAtiva,
  transacoes: transacoesIniciais,
  contas,
  categorias,
  projetos,
  fornecedores,
  onReload,
  filtroProjetoInicial,
  ocultarFiltrosProjeto,
  transacaoIdInicial,
  transacaoIdRef,
  transacaoKey,
  onTransacaoInicialConsumed,
}) {
  const [showDetalhes, setShowDetalhes] = useState(false);
  const [despesaDetalhes, setDespesaDetalhes] = useState(null);
  const [anexosDetalhes, setAnexosDetalhes] = useState([]);
  // id da despesa aberta no detalhe: recargas assíncronas (upload, PDF do
  // recibo) de outra despesa não podem sobrescrever a lista de anexos
  const despesaAbertaRef = useRef(null);
  // idem para o FORMULÁRIO: anexos de uma despesa que chegam depois de abrir
  // outra não podem cair no formulário errado (e ser apagados/copiados ao salvar)
  const anexosFormRef = useRef(null);
  // "sessão" do formulário: muda a cada handleOpen (inclusive despesa nova → despesa nova, em que o
  // anexosFormRef é null nas duas). Um upload que termina depois de o formulário ter sido reaberto
  // é de outra sessão e é descartado, em vez de cair na lista da despesa que está aberta agora.
  const sessaoFormRef = useRef(0);
  const [sortConfig, setSortConfig] = useState({ field: "data_vencimento", direction: "desc" });
  const [showModal, setShowModal] = useState(false);
  const [selectedItem, setSelectedItem] = useState(null);
  const [oportunidades, setOportunidades] = useState([]);
  const [itensSelecionados, setItensSelecionados] = useState([]);
  const [ultimoItemClicado, setUltimoItemClicado] = useState(null);
  const [importacao, setImportacao] = useState({
    ativo: false,
    total: 0,
    processados: 0,
    erros: 0,
  });
  const [paginaAtual, setPaginaAtual] = useState(1);
  const itensPorPagina = 50;

  const [filtros, setFiltros] = useState({
    busca: "",
    status: "all",
    periodo: "mes",
    categoriaId: "all",
    projetoId: filtroProjetoInicial || "all",
    contaId: "all",
  });

  // Nota fiscal de cada despesa: sem nota (e sem autorização) fica em vermelho
  const notas = useNotasDasDespesas(empresaAtiva?.id, transacoesIniciais, fornecedores);
  const [soSemNota, setSoSemNota] = useState(false);

  const mudarNota = async (acao, mensagem) => {
    try {
      await acao();
      toast.success(mensagem);
      await notas.recarregar();
      onReload();
    } catch (err) {
      toast.error("Não foi possível gravar: " + (err?.message || "tente novamente"));
    }
  };
  const handleAutorizarSemNota = (d) => {
    const motivo = window.prompt(
      `Autorizar "${d.descricao || "despesa"}" sem nota fiscal.\nEscreva o motivo (pelo menos 10 letras):`
    );
    if (motivo === null) return;
    mudarNota(() => autorizarSemNota(empresaAtiva.id, d.id, motivo), "Despesa autorizada sem nota");
  };
  const handleRevogarSemNota = (d) =>
    mudarNota(() => revogarSemNota(empresaAtiva.id, d.id), "Autorização retirada");
  const handleDesligarNota = (nota) => {
    if (!window.confirm(`Desligar a nota ${nota.numero || ""} desta despesa?`)) return;
    mudarNota(() => desligarNota(empresaAtiva.id, nota.id), "Nota desligada da despesa");
  };

  // Colunas visíveis - carregar do localStorage
  const colunasDisponiveis = [
    { id: "data", label: "Data Competência" },
    { id: "vencimento", label: "Data Vencimento" },
    { id: "pagamento", label: "Data Pagamento" },
    { id: "descricao", label: "Descrição" },
    { id: "fornecedor", label: "Fornecedor" },
    { id: "categoria", label: "Categoria" },
    { id: "conta", label: "Conta" },
    { id: "projeto", label: "Projeto" },
    { id: "centro_custo", label: "Centro de Custo" },
    { id: "valor", label: "Valor" },
    { id: "status", label: "Status" },
    { id: "forma_pagamento", label: "Forma Pagamento" },
  ];

  const [colunasVisiveis, setColunasVisiveis] = useState(() => {
    const saved = localStorage.getItem("despesas_colunas_visiveis");
    if (saved) {
      return safeParseJSON(
        saved,
        colunasDisponiveis.map((c) => c.id)
      );
    }
    return colunasDisponiveis.map((c) => c.id); // Todas visíveis por padrão
  });

  const toggleColuna = (colunaId) => {
    setColunasVisiveis((prev) => {
      const novas = prev.includes(colunaId)
        ? prev.filter((id) => id !== colunaId)
        : [...prev, colunaId];
      localStorage.setItem("despesas_colunas_visiveis", JSON.stringify(novas));
      return novas;
    });
  };
  const [numeroParcelas, setNumeroParcelas] = useState(1);
  const [parcelas, setParcelas] = useState([]);
  const [anexos, setAnexos] = useState([]);
  // ids dos anexos que vieram do banco NESTA edição (null = ainda não vieram). É ESTADO (não ref) para chegar
  // ao handleSave junto com `anexos`, na mesma renderização: o salvar usa a lista do clique e não
  // pode misturá-la com um sinal que mudou depois. Falha ou carga em andamento = null: a lista do
  // formulário está vazia por falta de dados e o salvar não pode tomar isso por "retirou tudo"
  // (a remoção de anexos gravados é pulada; os novos continuam sendo criados).
  const [anexosCarregados, setAnexosCarregados] = useState(null);
  // Bloqueia clique duplo no toggle de status (criava 2 ExtratoBancario).
  const [togglingIds, setTogglingIds] = useState(() => new Set());

  const [form, setForm] = useState({
    conta_id: contas[0]?.id || "",
    categoria_id: "",
    projeto_id: "",
    oportunidade_id: "",
    fornecedor_id: "",
    fornecedor_nome: "",
    centro_custo_id: "",
    centro_custo_nome: "",
    valor: "",
    data_vencimento: "",
    descricao: "",
    status: "em_aberto",
    forma_pagamento: "",
  });

  useEffect(() => {
    let mounted = true;
    if (empresaAtiva?.id && oportunidades.length === 0) {
      sigo.entities.Oportunidade.filter({ empresa_id: empresaAtiva.id }).then((ops) => {
        if (mounted) setOportunidades(ops);
      });
    }
    return () => {
      mounted = false;
    };
  }, [empresaAtiva?.id]);

  // Abrir automaticamente se vier transacaoIdInicial da URL
  useEffect(() => {
    const tid = transacaoIdRef?.current ?? transacaoIdInicial;
    if (!tid) return;
    const abrirTransacao = async () => {
      let t = transacoesIniciais.find((tr) => tr.id === tid);
      if (!t) {
        const results = await sigo.entities.TransacaoFinanceira.filter({ id: tid });
        t = results[0];
      }
      if (t && (t.tipo || "").toLowerCase() === "despesa") {
        await handleVerDetalhes(t);
      }
      onTransacaoInicialConsumed?.();
    };
    abrirTransacao();
  }, [transacaoKey]);

  const gerarParcelas = (numParcelas, valorTotal, dataVencimento) => {
    if (!valorTotal || !dataVencimento || numParcelas <= 1) {
      setParcelas([]);
      return;
    }

    const valorParcela = parseFloat(valorTotal) / numParcelas;

    // Datas via helper testado (lib/parcelas): trata timezone e clampa o dia
    // ao último do mês (ex.: dia 31 → fev/28), evitando overflow pra março.
    const novasParcelas = gerarDatasParcelas(numParcelas, dataVencimento).map((dt, i) => ({
      numero: i + 1,
      valor: parseFloat(valorParcela.toFixed(2)),
      data_vencimento: dt,
      data_pagamento: null,
      status: "em_aberto",
    }));

    setParcelas(novasParcelas);
  };

  const handleNumeroParcelasChange = (num) => {
    const numParcelas = parseInt(num) || 1;
    setNumeroParcelas(numParcelas);

    if (numParcelas > 1 && form.valor && form.data_vencimento) {
      gerarParcelas(numParcelas, parseFloat(form.valor), form.data_vencimento);
    } else {
      setParcelas([]);
    }
  };

  const handleAnexoUpload = async (e) => {
    const files = Array.from(e.target.files);
    // formulário aberto agora: se for outro quando o upload terminar, o resultado é descartado
    const sessao = sessaoFormRef.current;
    try {
      // uploads em paralelo (eram em série, 1 por vez → lento com vários arquivos)
      const novosAnexos = await Promise.all(
        files.map(async (file) => {
          // guarda a REFERÊNCIA "bucket/path" (estável) — a URL é assinada na
          // hora de abrir (AnexoViewer), pra não expirar em 1h.
          const { bucket, path } = await sigo.integrations.Core.UploadFile({ file });
          const ref = bucket && path ? `${bucket}/${path}` : null;
          return { nome: file.name, url: ref, tipo: file.type };
        })
      );
      // formulário cancelado/trocado durante o upload: o arquivo não é desta despesa (fica órfão no
      // Storage, como o do "Ler documento" descartado)
      if (sessaoFormRef.current !== sessao) return;
      // nunca guarda anexo sem url (evita NOT NULL em transacao_anexo no save)
      const validos = novosAnexos.filter((a) => a.url);
      if (validos.length < novosAnexos.length) {
        alert("Alguns arquivos não puderam ser enviados (sem URL). Tente novamente.");
      }
      setAnexos((prev) => [...prev, ...validos]);
    } catch (err) {
      console.error("[DespesasTab] erro upload anexo:", err);
      if (sessaoFormRef.current !== sessao) return; // ninguém espera este aviso
      alert("❌ Erro ao enviar anexo: " + (err?.message || "tente novamente"));
    }
  };

  const handleRemoverAnexo = (index) => {
    setAnexos(anexos.filter((_, i) => i !== index));
  };

  // anexo que já subiu no "Ler documento" (ref "bucket/path"): entra sem novo upload
  const adicionarAnexoPronto = (anexo) => {
    setAnexos((prev) => acrescentarAnexoPronto(prev, anexo));
  };

  const handleExportarExcel = async () => {
    const despesasExportar = transacoesIniciais.filter(
      (t) => (t.tipo || "").toLowerCase() === "despesa"
    );
    setImportacao({ ativo: true, total: despesasExportar.length, processados: 0, erros: 0 });

    const headers = [
      "Data Competência",
      "Data Vencimento",
      "Data Pagamento",
      "Descrição",
      "Fornecedor",
      "Categoria",
      "Conta",
      "Projeto",
      "Centro de Custo",
      "Valor",
      "Status",
      "Forma Pagamento",
      "Observações",
    ];
    const rows = despesasExportar.map((t, index) => {
      setImportacao((prev) => ({ ...prev, processados: index + 1 }));
      return [
        t.data || t.created_date || "",
        t.data_vencimento || "",
        t.data_pagamento || "",
        t.descricao || "",
        t.fornecedor_nome || "",
        t.categoria_nome || "",
        t.conta_nome || "",
        t.projeto_nome || "",
        t.centro_custo_nome || t.centro_custo || "",
        t.valor || 0,
        isStatusPago(t.status) ? "Pago" : t.status === "em_aberto" ? "Pendente" : "Atrasado",
        t.forma_pagamento || "",
        t.observacoes || "",
      ];
    });

    const csv = [headers, ...rows]
      .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(";"))
      .join("\n");

    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `Despesas_${hojeLocalISO()}.csv`;
    link.click();

    setTimeout(() => {
      setImportacao({ ativo: false, total: 0, processados: 0, erros: 0 });
    }, 500);
  };

  const handleBaixarModelo = async () => {
    const headers = [
      "Data Competência",
      "Data Vencimento",
      "Data Pagamento",
      "Descrição",
      "Fornecedor",
      "Categoria",
      "Conta",
      "Projeto",
      "Centro de Custo",
      "Valor",
      "Status",
      "Forma Pagamento",
      "Observações",
    ];
    const row = [
      "2026-01-07",
      "2026-01-15",
      "2026-01-15",
      "Descrição da despesa",
      "Nome do Fornecedor",
      "Nome da Categoria",
      "Nome da Conta",
      "Título do Projeto (opcional)",
      "Nome do Centro de Custo (opcional)",
      "1000.00",
      "Pendente ou Pago",
      "PIX, Boleto, etc",
      "Observações adicionais",
    ];

    const csv = [headers, row]
      .map((r) => r.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(";"))
      .join("\n");

    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "Modelo_Importacao_Despesas.csv";
    link.click();
  };

  // "Importar XML / NF-e" da lista: cria a despesa direto, sem abrir o
  // formulário. Mesmo leitor do "Ler documento" (lerXmlFiscal: NF-e, NFC-e e
  // NFS-e); fornecedor casado pelos DÍGITOS do CNPJ/CPF e depois pelo nome (a
  // busca exata pelo texto do CNPJ criava fornecedor duplicado); grava chave_nfe.
  const handleImportarXML = async (e) => {
    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;

    try {
      const doc = lerXmlFiscal(await textoDoXml(file));
      if (!doc) {
        alert(
          "❌ Arquivo XML não reconhecido.\n\nEnvie o XML de uma NF-e, NFC-e ou NFS-e (baixado da SEFAZ, da prefeitura ou enviado pelo fornecedor)."
        );
        return;
      }
      if (!(doc.valor_total > 0)) {
        alert("⚠️ Nota sem valor total.\n\nVerifique se o XML está completo.");
        return;
      }

      setImportacao({ ativo: true, total: 1, processados: 0, erros: 0 });

      // a mesma NF-e duas vezes seria barrada pelo índice único (empresa, chave_nfe)
      if (doc.chave) {
        const jaLancadas = await sigo.entities.TransacaoFinanceira.filter({
          empresa_id: empresaAtiva.id,
          chave_nfe: doc.chave,
        });
        if (jaLancadas.length > 0) {
          alert(`⚠️ Esta NF-e já foi lançada: ${jaLancadas[0].descricao || "(sem descrição)"}`);
          return;
        }
      }

      const cadastrados = await sigo.entities.Fornecedor.filter({ empresa_id: empresaAtiva.id });
      const fornecedor =
        acharPessoa(cadastrados, doc.emitente, "cnpj") ||
        (await sigo.entities.Fornecedor.create({
          empresa_id: empresaAtiva.id,
          ...cadastroDoXml(doc, "despesa"),
        }));

      const { registro, duplicatas, rotulo } = lancamentoDoXml(doc, {
        tipo: "despesa",
        pessoa: fornecedor,
        conta: contas[0],
        categorias,
        empresaId: empresaAtiva.id,
        hoje: hojeLocalISO(),
      });
      await sigo.entities.TransacaoFinanceira.create(registro);

      alert(
        `✅ ${rotulo} importada com sucesso!\n\nFornecedor: ${registro.fornecedor_nome}\nValor: ${formatCurrency(registro.valor)}` +
          (duplicatas > 1
            ? `\n\nA nota tem ${duplicatas} duplicatas: a despesa foi lançada inteira no 1º vencimento. Para lançar parcelado, use Nova Despesa → Ler documento.`
            : "")
      );
      onReload();
    } catch (err) {
      console.error("[DespesasTab] erro ao importar XML:", err);
      alert("❌ Erro ao importar o XML: " + (err?.message || "tente novamente"));
    } finally {
      setImportacao({ ativo: false, total: 0, processados: 0, erros: 0 });
      input.value = "";
    }
  };

  const handleImportarExcel = async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const nome = (file.name || "").toLowerCase();
    const ehExcel = nome.endsWith(".xlsx") || nome.endsWith(".xls");

    const reader = new FileReader();
    reader.onload = async (evt) => {
      try {
        // Aceita Excel (.xlsx/.xls) E CSV. Excel é binário → parseia com SheetJS;
        // CSV vai pro parser testado (lib/csv.js: BOM, separador, aspas, CRLF).
        let data;
        if (ehExcel) {
          const XLSX = await import("xlsx");
          const wb = XLSX.read(new Uint8Array(evt.target.result), { type: "array" });
          const sheet = wb.Sheets[wb.SheetNames[0]];
          data = XLSX.utils.sheet_to_json(sheet, { defval: "" });
        } else {
          data = csvParaObjetos(evt.target.result).data;
        }

        setImportacao({ ativo: true, total: data.length, processados: 0, erros: 0 });

        // PRÉ-CARREGAR TODOS OS DADOS
        const [todosFornecedores, todosProjetos, todasCategorias, todasContas] = await Promise.all([
          sigo.entities.Fornecedor.filter({ empresa_id: empresaAtiva.id }),
          sigo.entities.Projeto.filter({ empresa_id: empresaAtiva.id }),
          sigo.entities.CategoriaFinanceira.filter({
            empresa_id: empresaAtiva.id,
            tipo: "Despesa",
          }),
          sigo.entities.ContaFinanceira.filter({ empresa_id: empresaAtiva.id }),
        ]);

        // Criar mapas para busca rápida
        const fornecedoresMap = new Map(todosFornecedores.map((f) => [f.nome_razao, f]));
        const projetosMap = new Map(todosProjetos.map((p) => [p.nome, p]));
        const categoriasMap = new Map(todasCategorias.map((c) => [c.nome, c]));
        const contasMap = new Map(todasContas.map((c) => [c.nome, c]));

        // Carregar apenas as últimas 1000 transações para verificar duplicidade (otimização)
        // banco tem caixa mista ("Despesa"/"despesa") — eq exato não achava nada
        const transacoesExistentes = await sigo.entities.TransacaoFinanceira.filter(
          {
            empresa_id: empresaAtiva.id,
            tipo: { $in: ["Despesa", "despesa"] },
          },
          "-created_date",
          1000
        );

        // Criar Set de chaves únicas para verificação rápida
        const chavesExistentes = new Set(
          transacoesExistentes.map((t) => `${t.descricao}|${t.valor}|${t.data_vencimento}`)
        );

        let importadas = 0;
        let erros = 0;
        let duplicadas = 0;
        const transacoesParaCriar = [];
        const novosRegistros = { fornecedores: [], projetos: [], categorias: [], contas: [] };
        const errosDetalhados = [];

        // PROCESSAR DADOS E PREPARAR CRIAÇÕES
        for (let index = 0; index < data.length; index++) {
          const row = data[index];

          try {
            // Buscar ou preparar Fornecedor
            let fornecedor = null;
            if (row.Fornecedor) {
              fornecedor = fornecedoresMap.get(row.Fornecedor);
              if (!fornecedor) {
                fornecedor = {
                  nome_razao: row.Fornecedor,
                  empresa_id: empresaAtiva.id,
                  tipo_pessoa: "PJ",
                };
                novosRegistros.fornecedores.push(fornecedor);
                fornecedoresMap.set(row.Fornecedor, fornecedor);
              }
            }

            // Buscar ou preparar Projeto
            let projeto = null;
            if (row.Projeto) {
              projeto = projetosMap.get(row.Projeto);
              if (!projeto) {
                projeto = {
                  nome: row.Projeto,
                  empresa_id: empresaAtiva.id,
                };
                novosRegistros.projetos.push(projeto);
                projetosMap.set(row.Projeto, projeto);
              }
            }

            // Buscar ou preparar Categoria
            let categoria = null;
            if (row.Categoria) {
              categoria = categoriasMap.get(row.Categoria);
              if (!categoria) {
                categoria = { nome: row.Categoria, empresa_id: empresaAtiva.id, tipo: "Despesa" };
                novosRegistros.categorias.push(categoria);
                categoriasMap.set(row.Categoria, categoria);
              }
            }

            // Buscar ou preparar Conta
            let conta = null;
            if (row.Conta) {
              conta = contasMap.get(row.Conta);
              if (!conta) {
                conta = { nome: row.Conta, empresa_id: empresaAtiva.id, tipo: "Corrente" };
                novosRegistros.contas.push(conta);
                contasMap.set(row.Conta, conta);
              }
            }

            if (!conta) {
              const erro = `Linha ${index + 2}: Nenhuma conta informada`;
              errosDetalhados.push(erro);
              erros++;
              setImportacao((prev) => ({ ...prev, processados: index + 1, erros: prev.erros + 1 }));
              continue;
            }

            const status =
              row.Status === "Pago" ? "pago" : row.Status === "Atrasado" ? "atrasado" : "em_aberto";
            const dataVencimento = parseData(row["Data Vencimento"]);
            const dataCompetencia = parseData(row["Data Competência"]);
            const dataPagamento = row["Data Pagamento"] ? parseData(row["Data Pagamento"]) : null;
            const valorParsed = parseValor(row.Valor);

            // Verificar duplicidade
            const chaveUnica = `${row["Descrição"]}|${valorParsed}|${dataVencimento}`;
            if (chavesExistentes.has(chaveUnica)) {
              duplicadas++;
              setImportacao((prev) => ({ ...prev, processados: index + 1 }));
              continue;
            }

            transacoesParaCriar.push({
              empresa_id: empresaAtiva.id,
              tipo: "Despesa",
              descricao: row["Descrição"] || "",
              fornecedor_nome: row.Fornecedor || null,
              projeto_nome: row.Projeto || null,
              categoria_nome: row.Categoria || null,
              conta_nome: row.Conta,
              centro_custo_nome: row["Centro de Custo"] || null,
              valor: valorParsed,
              data_vencimento: dataVencimento,
              data_pagamento: dataPagamento,
              data: dataCompetencia,
              status: status,
              forma_pagamento: row["Forma Pagamento"] || null,
              observacoes: row["Observações"] || null,
            });

            setImportacao((prev) => ({ ...prev, processados: index + 1 }));
          } catch (err) {
            const erro = `Linha ${index + 2}: ${err?.message || "Erro desconhecido"}`;
            errosDetalhados.push(erro);
            erros++;
            setImportacao((prev) => ({ ...prev, processados: index + 1, erros: prev.erros + 1 }));
          }
        }

        // CRIAR NOVOS REGISTROS EM LOTE
        if (novosRegistros.fornecedores.length > 0) {
          const criados = await sigo.entities.Fornecedor.bulkCreate(novosRegistros.fornecedores);
          criados.forEach((f) => fornecedoresMap.set(f.nome_razao, f));
        }
        if (novosRegistros.projetos.length > 0) {
          const criados = await sigo.entities.Projeto.bulkCreate(novosRegistros.projetos);
          criados.forEach((p) => projetosMap.set(p.nome, p));
        }
        if (novosRegistros.categorias.length > 0) {
          const criados = await sigo.entities.CategoriaFinanceira.bulkCreate(
            novosRegistros.categorias
          );
          criados.forEach((c) => categoriasMap.set(c.nome, c));
        }
        if (novosRegistros.contas.length > 0) {
          const criados = await sigo.entities.ContaFinanceira.bulkCreate(novosRegistros.contas);
          criados.forEach((c) => contasMap.set(c.nome, c));
        }

        // ATUALIZAR IDs nas transações
        transacoesParaCriar.forEach((t) => {
          if (t.fornecedor_nome)
            t.fornecedor_id = fornecedoresMap.get(t.fornecedor_nome)?.id || null;
          if (t.projeto_nome) t.projeto_id = projetosMap.get(t.projeto_nome)?.id || null;
          if (t.categoria_nome) t.categoria_id = categoriasMap.get(t.categoria_nome)?.id || null;
          t.conta_id = contasMap.get(t.conta_nome)?.id;
        });

        // CRIAR TRANSAÇÕES EM LOTES DE 50 (reduzido para evitar rate limit)
        const LOTE_SIZE = 50;
        for (let i = 0; i < transacoesParaCriar.length; i += LOTE_SIZE) {
          const lote = transacoesParaCriar.slice(i, i + LOTE_SIZE);

          try {
            await sigo.entities.TransacaoFinanceira.bulkCreate(lote);
            importadas += lote.length;
          } catch (error) {
            // Se for rate limit, aguarda mais tempo e tenta novamente
            if (error.message?.includes("rate limit")) {
              await new Promise((resolve) => setTimeout(resolve, 3000));
              await sigo.entities.TransacaoFinanceira.bulkCreate(lote);
              importadas += lote.length;
            } else {
              throw error;
            }
          }

          // Delay maior entre lotes para evitar rate limit
          await new Promise((resolve) => setTimeout(resolve, 1500));
        }

        setTimeout(() => {
          setImportacao({ ativo: false, total: 0, processados: 0, erros: 0 });

          let mensagem = `✅ Importação concluída!\n\n${importadas} despesas importadas\n${duplicadas} duplicadas ignoradas\n${erros} erros`;

          if (errosDetalhados.length > 0) {
            mensagem += "\n\n❌ Detalhes dos erros:\n" + errosDetalhados.slice(0, 10).join("\n");
            if (errosDetalhados.length > 10) {
              mensagem += `\n... e mais ${errosDetalhados.length - 10} erros`;
            }
          }

          alert(mensagem);
          onReload();
        }, 500);
      } catch {
        setImportacao({ ativo: false, total: 0, processados: 0, erros: 0 });
        alert("Erro ao processar arquivo Excel");
      } finally {
        e.target.value = "";
      }
    };
    if (ehExcel) reader.readAsArrayBuffer(file);
    else reader.readAsText(file, "UTF-8");
  };

  const despesasFiltradas = useMemo(() => {
    // Ocultar despesas conciliadas via pré-lançamento que ainda não foram aprovadas
    const semConciliadasPendentes = transacoesIniciais.filter((t) => {
      if (t.pre_lancamento_id && t.conciliado && !t.pre_lancamento_aprovado) {
        return false; // ocultar até aprovação
      }
      return true;
    });
    // Filtro extraído p/ lib/filtros-transacao (testado, inclui período).
    const lista = filtrarTransacoes(semConciliadasPendentes, filtros, { tipo: "despesa" });
    return soSemNota ? lista.filter((t) => notas.situacoes.get(t.id) === "sem_nota") : lista;
  }, [transacoesIniciais, filtros, soSemNota, notas.situacoes]);

  // Paginação
  const totalPaginas = Math.ceil(despesasFiltradas.length / itensPorPagina);

  // Filtro mudou/lista encolheu e a página atual deixou de existir → a tabela
  // ficava VAZIA com o contador cheio ("Despesas (22)" e nenhuma linha).
  // Sempre que a página sai do intervalo válido, volta pra última existente.
  React.useEffect(() => {
    if (paginaAtual > 1 && paginaAtual > Math.max(1, totalPaginas)) {
      setPaginaAtual(1);
    }
  }, [paginaAtual, totalPaginas]);

  const indiceInicio = (paginaAtual - 1) * itensPorPagina;
  const indiceFim = indiceInicio + itensPorPagina;

  const despesas = useMemo(() => {
    const sorted = [...despesasFiltradas].sort((a, b) => {
      let aVal, bVal;

      if (
        sortConfig.field === "data" ||
        sortConfig.field === "data_vencimento" ||
        sortConfig.field === "data_pagamento"
      ) {
        aVal = a[sortConfig.field] ? new Date(a[sortConfig.field]).getTime() : 0;
        bVal = b[sortConfig.field] ? new Date(b[sortConfig.field]).getTime() : 0;
      } else if (sortConfig.field === "valor") {
        aVal = a[sortConfig.field] || 0;
        bVal = b[sortConfig.field] || 0;
      } else {
        aVal = (a[sortConfig.field] || "").toString().toLowerCase();
        bVal = (b[sortConfig.field] || "").toString().toLowerCase();
      }

      if (sortConfig.direction === "asc") {
        return aVal > bVal ? 1 : aVal < bVal ? -1 : 0;
      } else {
        return aVal < bVal ? 1 : aVal > bVal ? -1 : 0;
      }
    });

    // Aplicar paginação
    return sorted.slice(indiceInicio, indiceFim);
  }, [despesasFiltradas, sortConfig, indiceInicio, indiceFim]);

  const handleBaixarEmLote = async () => {
    if (itensSelecionados.length === 0) {
      alert("Selecione pelo menos uma despesa");
      return;
    }

    // Só a transação (status + data de hoje): o banco (0155) lança no extrato.
    // Parcelada é paga parcela a parcela (o status dela não move o extrato) e a
    // já paga fica como está — antes a baixa regravava as duas.
    const selecionadas = transacoesIniciais.filter((t) => itensSelecionados.includes(t.id));
    const { baixar, parceladas, jaPagas } = classificarBaixaEmLote(selecionadas);
    const campos = camposDaBaixa(true, hojeLocalISO());
    const falhas = [];
    let baixadas = 0;
    for (const t of baixar) {
      try {
        await sigo.entities.TransacaoFinanceira.update(t.id, campos);
        baixadas++;
      } catch (err) {
        falhas.push(`${t.descricao || t.id}: ${err?.message || "erro desconhecido"}`);
      }
    }

    alert(
      resumoBaixaEmLote({
        baixadas,
        parceladas: parceladas.length,
        jaPagas: jaPagas.length,
        falhas,
      })
    );
    setItensSelecionados([]);
    onReload();
  };

  const handleExcluirEmLote = async () => {
    if (itensSelecionados.length === 0) {
      alert("Selecione pelo menos uma despesa");
      return;
    }

    const despesasSelecionadas = despesas.filter((d) => itensSelecionados.includes(d.id));
    const despesasConciliadas = despesasSelecionadas.filter((d) => d.conciliado);

    if (despesasConciliadas.length > 0) {
      alert(
        `❌ ${despesasConciliadas.length} despesa(s) selecionada(s) está(ão) conciliada(s) e não pode(m) ser excluída(s).`
      );
      return;
    }

    if (!confirm(`Tem certeza que deseja excluir ${itensSelecionados.length} despesas?`)) return;

    setImportacao({
      ativo: true,
      total: itensSelecionados.length,
      processados: 0,
      erros: 0,
      tipo: "exclusao",
    });

    let erros = 0;
    // conciliada fora da página atual (a checagem acima só vê a página): o banco recusa (0155)
    let recusadasConciliadas = 0;
    for (const id of itensSelecionados) {
      try {
        await sigo.entities.TransacaoFinanceira.delete(id);
      } catch (err) {
        erros++;
        if (ehErroConciliacao(err)) recusadasConciliadas++;
      }
      setImportacao((prev) => ({ ...prev, processados: prev.processados + 1, erros }));
    }

    alert(
      `${itensSelecionados.length - erros} despesas excluídas com sucesso.${erros > 0 ? `\n${erros} falharam.` : ""}${
        recusadasConciliadas > 0
          ? `\n${recusadasConciliadas} está(ão) conciliada(s) com o extrato do banco: desfaça a conciliação antes de excluir.`
          : ""
      }`
    );
    setItensSelecionados([]);
    setImportacao({ ativo: false, total: 0, processados: 0, erros: 0 });
    onReload();
  };

  const handleOpen = (item = null) => {
    setSelectedItem(item);
    anexosFormRef.current = item?.id ?? null;
    sessaoFormRef.current += 1;
    setAnexosCarregados(null);

    if (item) {
      setForm({
        conta_id: item.conta_id || "",
        categoria_id: item.categoria_id || "",
        projeto_id: item.projeto_id || filtroProjetoInicial || "",
        oportunidade_id: item.oportunidade_id || "",
        fornecedor_id: item.fornecedor_id || "",
        fornecedor_nome: item.fornecedor_nome || "",
        centro_custo_id: item.centro_custo_id || "",
        centro_custo_nome: item.centro_custo_nome || item.centro_custo || "",
        valor: item.valor?.toString() || "",
        data_competencia: item.data ? item.data : new Date().toLocaleDateString("en-CA"),
        data_vencimento: item.data_vencimento || "",
        data_pagamento: item.data_pagamento || "",
        descricao: item.descricao || "",
        status: item.status || "em_aberto",
        forma_pagamento: item.forma_pagamento || "",
        // sem os dois no form, salvar a edição apagava a chave e o nº do documento
        numero_documento: item.numero_documento || "",
        chave_nfe: item.chave_nfe || "",
      });

      // zera a lista antes da carga: o que sobrou de outro formulário (ex.: upload que terminou com
      // a tela já fechada) não pode ser mantido pela mescla e gravado nesta despesa
      setAnexos([]);
      loadAnexos(item.id);
      // Carregar parcelas se existirem
      if (item.parcelado && item.parcelas) {
        const parcelasCarregadas = safeParseJSON(item.parcelas, null);
        if (Array.isArray(parcelasCarregadas)) {
          // cópia: o JSON que já vem como objeto é o MESMO da lista de despesas
          setParcelas(parcelasCarregadas.map((p) => ({ ...p })));
          setNumeroParcelas(parcelasCarregadas.length);
        } else {
          setNumeroParcelas(1);
          setParcelas([]);
        }
      } else {
        setNumeroParcelas(1);
        setParcelas([]);
      }
    } else {
      setForm({
        conta_id: contas[0]?.id || "",
        categoria_id: "",
        projeto_id: filtroProjetoInicial || "",
        oportunidade_id: "",
        fornecedor_id: "",
        fornecedor_nome: "",
        centro_custo_id: "",
        centro_custo_nome: "",
        valor: "",
        data_competencia: new Date().toLocaleDateString("en-CA"),
        data_vencimento: "",
        data_pagamento: "",
        descricao: "",
        status: "em_aberto",
        forma_pagamento: "",
        numero_documento: "",
        chave_nfe: "",
      });
      setAnexos([]);
      setNumeroParcelas(1);
      setParcelas([]);
      setSelectedItem(null);
    }

    setShowModal(true);
  };

  const loadAnexos = async (transacaoId) => {
    anexosFormRef.current = transacaoId;
    try {
      const anexosDb = await sigo.entities.TransacaoAnexo.filter({
        empresa_id: empresaAtiva.id,
        transacao_id: transacaoId,
      });
      if (anexosFormRef.current !== transacaoId) return;
      const carregados = anexosDb.map((a) => ({
        id: a.id,
        nome: a.nome,
        url: a.url,
        tipo: a.tipo,
      }));
      // lista e sinal no mesmo lote (React 18); os anexos novos que o usuário já acrescentou
      // enquanto a consulta corria (upload, "Ler documento") não são descartados
      setAnexos((prev) => mesclarAnexosCarregados(carregados, prev));
      setAnexosCarregados(carregados.map((a) => a.id));
    } catch (err) {
      if (anexosFormRef.current === transacaoId) {
        console.error("[DespesasTab] erro ao carregar anexos:", err);
        setAnexos((prev) => mesclarAnexosCarregados([], prev));
        setAnexosCarregados(null);
        toast.error("Não foi possível carregar os anexos desta despesa");
      }
    }
  };

  const handleSave = async (extras = {}) => {
    // Sinal do clique: `anexos` e `anexosCarregados` são da mesma renderização e o salvar só usa
    // este valor. Não ler o estado/ref de novo depois de um await: uma carga que termina no meio
    // do salvar mudaria o sinal sem mudar a lista e apagaria os anexos gravados.
    const idsCarregados = anexosCarregados;

    if (!form.valor || !form.data_vencimento || !form.conta_id || !form.descricao) {
      alert(
        "Por favor, preencha todos os campos obrigatórios (Descrição, Valor, Data Vencimento, Conta)."
      );
      return;
    }

    const {
      itensNota = [],
      almoxarifadoId = null,
      chaveNfe = null,
      tipoDespesa = "geral",
    } = extras;

    // Validação dura de duplicidade da chave NFe (caso o modal não tenha
    // bloqueado por algum motivo — defense in depth).
    if (chaveNfe) {
      try {
        const duplicadas = await sigo.entities.TransacaoFinanceira.filter({
          empresa_id: empresaAtiva.id,
          chave_nfe: chaveNfe,
        });
        const outra = duplicadas.find((t) => t.id !== selectedItem?.id);
        if (outra) {
          alert(
            `❌ NFe já lançada (ID ${outra.id}). Não foi possível salvar duplicado.\n\nDescrição existente: ${outra.descricao}`
          );
          return;
        }
      } catch (err) {
        console.warn("Falha ao verificar duplicidade NFe no handleSave:", err);
      }
    }

    // um id só para os dois campos: o nome tem de ser o do projeto que vai gravado
    const projetoId = form.projeto_id || filtroProjetoInicial || null;
    const fornecedor = fornecedores.find((f) => f.id === form.fornecedor_id);

    const dataBase = {
      empresa_id: empresaAtiva.id,
      tipo: "Despesa",
      conta_id: form.conta_id,
      conta_nome: nomeParaGravar(contas, form.conta_id, selectedItem, "conta") ?? undefined,
      categoria_id: form.categoria_id || null,
      categoria_nome: nomeParaGravar(categorias, form.categoria_id, selectedItem, "categoria"),
      projeto_id: projetoId,
      projeto_nome: nomeParaGravar(projetos, projetoId, selectedItem, "projeto"),
      oportunidade_id: form.oportunidade_id || null,
      oportunidade_nome: nomeParaGravar(
        oportunidades,
        form.oportunidade_id,
        selectedItem,
        "oportunidade"
      ),
      fornecedor_id: form.fornecedor_id || null,
      fornecedor_nome: form.fornecedor_nome || fornecedor?.nome_razao || null,
      centro_custo_id: form.centro_custo_id || null,
      centro_custo_nome: form.centro_custo_nome || null,
      valor: parseFloat(form.valor) || 0,
      data_vencimento: form.data_vencimento,
      data_pagamento: form.data_pagamento || null,
      data: form.data_competencia || new Date().toLocaleDateString("en-CA"),
      descricao: form.descricao,
      status: form.status,
      forma_pagamento: form.forma_pagamento || null,
      chave_nfe: chaveNfe || null,
      // "Ler documento" preenche: chave da NF-e (44 dígitos) ou o número do documento
      numero_documento: form.numero_documento || null,
    };

    const temParcelamento = numeroParcelas > 1 && parcelas.length > 0;

    // Transação resultante do salvamento, qualquer que seja o cenário.
    // Usada depois pra criar EstoqueMovimento (entrada via NFe).
    let transacaoSalva = null;

    // A despesa já está gravada quando os anexos vão para o banco: se um falhar, segue, fecha,
    // recarrega e avisa no fim. Antes o erro subia, a tela dizia "Nada foi gravado" e ficava aberta —
    // a lista mostrava o valor antigo e, na criação, salvar de novo duplicava a despesa.
    const falhasDeAnexo = [];
    const tentarAnexo = async (nome, gravar) => {
      try {
        return await gravar();
      } catch (err) {
        console.error("[DespesasTab] despesa salva, mas o anexo falhou:", nome, err);
        falhasDeAnexo.push(`${nome}: ${err?.message || err}`);
        return null;
      }
    };
    const criarAnexos = async (transacaoId, lista) => {
      for (const anexo of lista) {
        await tentarAnexo(anexo.nome || "anexo", () =>
          sigo.entities.TransacaoAnexo.create({
            empresa_id: empresaAtiva.id,
            transacao_id: transacaoId,
            nome: anexo.nome,
            url: anexo.url,
            tipo: anexo.tipo || "comprovante",
          })
        );
      }
    };

    // Edição (cenários 2 e 3): grava os anexos novos (sem id) e remove os que saíram da lista.
    // O que vai para o banco é a REFERÊNCIA "bucket/caminho" do upload (anexo.url), nunca a URL
    // assinada; o recibo quitado gerado pelo servidor nunca é removido daqui.
    const sincronizarAnexos = async (transacaoId) => {
      const anexosExistentes = await tentarAnexo("conferência dos anexos", () =>
        sigo.entities.TransacaoAnexo.filter({
          empresa_id: empresaAtiva.id,
          transacao_id: transacaoId,
        })
      );
      if (!anexosExistentes) return;
      const { remover, criar, remocaoPulada } = planejarSincronizacaoAnexos(
        anexosExistentes,
        anexos,
        { listaCarregada: idsCarregados !== null, idsCarregados }
      );
      if (remocaoPulada) {
        toast.warning("Os anexos anteriores não puderam ser conferidos; nenhum foi removido");
      }

      await criarAnexos(transacaoId, criar);
      // um novo não entrou: os retirados ficam, para a troca não deixar a despesa sem nenhum
      if (falhasDeAnexo.length > 0) return;
      for (const id of remover) {
        await tentarAnexo("remoção de anexo", () => sigo.entities.TransacaoAnexo.delete(id));
      }
    };

    // CENÁRIO 1: Nova despesa com parcelamento
    if (temParcelamento && !selectedItem) {
      // Criar uma única despesa com as parcelas dentro
      const transacao = await sigo.entities.TransacaoFinanceira.create({
        ...dataBase,
        // o extrato segue as parcelas (0155): o status acompanha — só fica
        // "pago" se todas estiverem pagas
        status: statusDaParcelada(parcelas, dataBase.status),
        parcelado: true,
        parcelas: JSON.stringify(parcelas),
      });
      transacaoSalva = transacao;

      await criarAnexos(transacao.id, anexos);

      // Extrato: NÃO lançar aqui. O banco (0155) lança cada parcela quando ela
      // é paga — antes as parcelas futuras saíam do saldo já na criação.
    }
    // CENÁRIO 2: Edição de despesa com parcelamento habilitado
    //   2A — já era parcelada: só atualiza os dados.
    //   2B — era despesa simples e o usuário habilitou o parcelamento: confirma.
    // O extrato acompanha sozinho (0155): só as parcelas PAGAS entram no saldo.
    else if (temParcelamento && selectedItem) {
      const jaEraParcelada =
        selectedItem.parcelado === true &&
        Array.isArray(safeParseJSON(selectedItem.parcelas, null));

      // pagamento das parcelas: o que está no BANCO agora (pode ter sido pago pelo
      // detalhe ou por outra pessoa depois que o formulário abriu) — gravar o
      // JSON do formulário "despagaria" essas parcelas e tiraria a linha do extrato
      let parcelasParaGravar = parcelas;
      if (jaEraParcelada) {
        const atual = await sigo.entities.TransacaoFinanceira.get(selectedItem.id);
        parcelasParaGravar = preservarPagamentosDasParcelas(
          parcelas,
          safeParseJSON(atual?.parcelas, [])
        );
      } else if (isStatusPago(selectedItem.status)) {
        // as parcelas novas nascem em aberto: o pagamento sairia do extrato
        alert("Esta despesa já está paga: desfaça o pagamento antes de parcelar.");
        return;
      }

      if (!jaEraParcelada) {
        // 2B — transformação real: pede confirmação
        if (
          !confirm(
            `Deseja transformar esta despesa de ${formatCurrency(dataBase.valor)} em ${parcelas.length} parcelas?\n\nEsta ação não pode ser desfeita!`
          )
        ) {
          return;
        }
      }

      // Atualiza a despesa em si (sempre)
      await sigo.entities.TransacaoFinanceira.update(selectedItem.id, {
        ...dataBase,
        status: statusDaParcelada(parcelasParaGravar, dataBase.status),
        parcelado: true,
        parcelas: JSON.stringify(parcelasParaGravar),
      });
      transacaoSalva = { ...selectedItem, ...dataBase, id: selectedItem.id };

      // Anexos: os novos (ex.: o documento do "Ler documento") e os retirados, como no cenário 3
      await sincronizarAnexos(selectedItem.id);
    }
    // CENÁRIO 3: Edição simples (sem parcelamento)
    // O extrato acompanha sozinho (0155): pago → lança; em aberto → retira;
    // valor/conta/data alterados → a linha é ajustada na mesma gravação.
    else if (selectedItem) {
      await sigo.entities.TransacaoFinanceira.update(selectedItem.id, dataBase);
      transacaoSalva = { ...selectedItem, ...dataBase, id: selectedItem.id };

      // Gerenciar anexos - remover os retirados e criar os novos
      await sincronizarAnexos(selectedItem.id);
    }
    // CENÁRIO 4: Nova despesa simples (sem parcelamento)
    else {
      const transacao = await sigo.entities.TransacaoFinanceira.create(dataBase);
      transacaoSalva = transacao;

      await criarAnexos(transacao.id, anexos);

      // já paga: o banco (0155) lança no extrato na mesma gravação
    }

    // INTEGRAÇÃO NFe → ESTOQUE
    // Para cada item da NFe que tem material associado, dispara
    // entrada_estoque_atomica (RPC). Saída atômica + CMP + saldo numa única tx.
    const itensAssociaveis = (itensNota || []).filter(
      (i) => (i.material_id_associado || i.material_id) && i.quantidade > 0
    );

    if (
      tipoDespesa === "material" &&
      itensAssociaveis.length > 0 &&
      almoxarifadoId &&
      transacaoSalva?.id
    ) {
      if (!supabase) {
        alert(
          "⚠️ Supabase client não disponível. Lançamento financeiro salvo, mas estoque não foi atualizado."
        );
      } else {
        let user = null;
        try {
          user = await sigo.auth.me();
        } catch {
          /* anônimo ok */
        }

        let sucesso = 0;
        const erros = [];
        for (const item of itensAssociaveis) {
          const materialId = item.material_id_associado || item.material_id;
          try {
            const { error } = await supabase.rpc("entrada_estoque_atomica", {
              p_empresa_id: empresaAtiva.id,
              p_material_id: materialId,
              p_almoxarifado_id: almoxarifadoId,
              p_quantidade: parseFloat(item.quantidade),
              p_valor_unitario: parseFloat(item.valor_unitario),
              p_referencia_tipo: "NotaFiscal",
              p_referencia_id: transacaoSalva.id,
              p_projeto_id: form.projeto_id || null,
              p_usuario_nome: user?.full_name || null,
              p_observacoes: `Entrada via NFe ${chaveNfe ? chaveNfe.slice(0, 10) + "…" : "(s/ chave)"}`,
            });
            if (error) throw error;
            sucesso++;
          } catch (err) {
            erros.push(`${item.descricao}: ${err.message || err}`);
          }
        }

        let avisoMarca = "";
        if (sucesso > 0) {
          // o estoque já entrou: se esta marca falhar, não pode virar "Nada foi gravado" nem
          // "entrada parcial" (lançar de novo dobraria o estoque)
          const marcar = () =>
            sigo.entities.TransacaoFinanceira.update(transacaoSalva.id, {
              gerou_entrada_estoque: true,
            });
          try {
            await marcar().catch(marcar);
          } catch (err) {
            console.error("[DespesasTab] entrada de estoque sem a marca na despesa:", err);
            avisoMarca =
              "\n\n⚠️ Só a marcação na despesa falhou. Não lance os itens desta nota de novo: o estoque já entrou.";
          }
        }

        if (erros.length > 0) {
          alert(
            `Entrada de estoque parcial: ${sucesso}/${itensAssociaveis.length} OK.\n\nErros:\n${erros.join("\n")}${avisoMarca}`
          );
        } else if (sucesso > 0) {
          alert(`✅ ${sucesso} entrada(s) de estoque registrada(s) com sucesso.${avisoMarca}`);
        }
      }
    }

    setShowModal(false);
    setSelectedItem(null);
    setNumeroParcelas(1);
    setParcelas([]);
    setAnexos([]);

    await onReload();

    if (falhasDeAnexo.length > 0) {
      alert(
        "A despesa foi salva, mas houve falha nos anexos:\n• " +
          falhasDeAnexo.join("\n• ") +
          "\n\nAbra a despesa, confira e envie de novo o que faltar."
      );
    }
  };

  const handleDelete = async (id) => {
    const despesa = despesas.find((d) => d.id === id);
    const MSG_CONCILIADA =
      "❌ Esta despesa está conciliada com o extrato do banco e não pode ser excluída.\n\nDesfaça a conciliação antes de excluir.";
    if (despesa?.conciliado) {
      alert(MSG_CONCILIADA);
      return;
    }
    if (!confirm("Tem certeza que deseja excluir esta despesa?")) return;

    try {
      // Primeiro a transação: o banco (0155) retira a linha do extrato na mesma
      // gravação — a tela não apaga mais extrato — e recusa se estiver
      // conciliada. Só depois limpa anexos e pré-lançamentos (antes eram
      // apagados primeiro e se perdiam quando a exclusão falhava).
      await sigo.entities.TransacaoFinanceira.delete(id);

      const [anexosT, prelancs] = await Promise.allSettled([
        sigo.entities.TransacaoAnexo.filter({ transacao_id: id }),
        sigo.entities.PreLancamento.filter({ empresa_id: empresaAtiva.id, transacao_id: id }),
      ]);
      const list = (r) => (r.status === "fulfilled" ? r.value || [] : []);

      await Promise.allSettled([
        ...list(anexosT).map((a) => sigo.entities.TransacaoAnexo.delete(a.id)),
        // Pré-lançamento volta pra "Pendente" em vez de ser apagado — preserva
        // dado do operador (foto do cupom etc).
        ...list(prelancs).map((p) =>
          sigo.entities.PreLancamento.update(p.id, { status: "Pendente", transacao_id: null })
        ),
      ]);

      alert("Despesa excluída com sucesso!");
      onReload();
    } catch (err) {
      console.error("[DespesasTab] erro ao excluir:", err);
      if (ehErroConciliacao(err)) {
        alert(MSG_CONCILIADA);
        onReload(); // a lista estava desatualizada (conciliada em outra tela)
        return;
      }
      alert("❌ Erro ao excluir: " + (err?.message || "desconhecido"));
    }
  };

  /**
   * Baixa / estorno da despesa. `opcoes.pagar` (true/false) diz a ação de forma
   * explícita e `opcoes.dataPagamento` a data escolhida — sem isso a função
   * alternava a partir do status de uma cópia DESATUALIZADA da despesa e
   * regravava a data de hoje por cima da data informada no pagamento.
   * `opcoes.somenteRecarregar` só atualiza a lista (ex.: mudança em parcela).
   *
   * Grava SÓ a transação: o banco (0155) lança/retira a linha do extrato na
   * mesma gravação. Estorno de despesa conciliada com o extrato do banco: o
   * banco recusa, então pergunta, desfaz a conciliação (0156) e só depois estorna.
   */
  const handleToggleStatus = async (item, opcoes = {}) => {
    if (opcoes.somenteRecarregar) {
      onReload();
      // o detalhe aberto guarda a despesa como estava ao abrir: relê do banco,
      // senão a próxima ação (ou o "Editar") partiria de uma cópia velha
      if (item?.id && despesaAbertaRef.current === item.id) {
        try {
          const atual = await sigo.entities.TransacaoFinanceira.get(item.id);
          if (atual && despesaAbertaRef.current === item.id) setDespesaDetalhes(atual);
        } catch (err) {
          console.warn("[DespesasTab] falha relendo a despesa aberta:", err);
        }
      }
      return;
    }
    // Parcelada: quem move o extrato são as parcelas pagas (JSON), não o status
    // da despesa — trocar o status aqui não pagaria nem estornaria nada.
    if (item.parcelado === true) {
      toast.info("Despesa parcelada: registre ou desfaça o pagamento parcela a parcela.");
      handleVerDetalhes(item);
      return;
    }
    if (togglingIds.has(item.id)) return; // bloqueia clique duplo
    setTogglingIds((s) => new Set(s).add(item.id));

    const eraPago = isStatusPago(item.status);
    const pagar = typeof opcoes.pagar === "boolean" ? opcoes.pagar : !eraPago;
    const gravar = () =>
      sigo.entities.TransacaoFinanceira.update(
        item.id,
        camposDaBaixa(pagar, opcoes.dataPagamento || hojeLocalISO())
      );

    try {
      if (pagar) {
        await gravar();
      } else {
        const estornou = await estornarLancamento({
          conciliado: item.conciliado,
          estornar: gravar,
          desconciliar: () => desconciliarTransacao(supabase, item.id),
          confirmar: () => confirm(PERGUNTA_DESCONCILIAR),
        });
        if (!estornou) return;
      }

      onReload();
    } catch (err) {
      console.error("[DespesasTab] erro toggle status:", err);
      alert("❌ Erro ao atualizar status: " + (err?.message || "desconhecido"));
      onReload(); // a conciliação pode ter sido desfeita antes da falha
    } finally {
      setTogglingIds((s) => {
        const n = new Set(s);
        n.delete(item.id);
        return n;
      });
    }
  };

  const handleEmitirRecibo = async (despesa) => {
    try {
      // Fornecedor já deu quitação pelo WhatsApp → o recibo é o QUITADO
      // (com a evidência), não o modelo em branco para assinar à mão.
      let baixouQuitado = false;
      try {
        baixouQuitado = !!despesa?.id && (await baixarReciboQuitado(despesa.id));
      } catch (e) {
        // servidor fora/instável: não deixa o usuário sem recibo nenhum
        toast.warning(
          `Não consegui buscar o recibo quitado (${e?.message || e}) — gerando o simples`
        );
      }
      if (baixouQuitado) {
        toast.success("Recibo quitado baixado (também está nos anexos da despesa)");
        recarregarAnexosDetalhe(despesa.id).catch(() => {});
        return;
      }
      const { jsPDF } = await import("jspdf");
      const doc = new jsPDF();

      // Header
      doc.setFontSize(20);
      doc.text("RECIBO DE PAGAMENTO", 105, 20, { align: "center" });

      // Linha separadora
      doc.setLineWidth(0.5);
      doc.line(20, 25, 190, 25);

      // Informações da empresa
      doc.setFontSize(10);
      doc.text(`Empresa: ${empresaAtiva.razao_social || empresaAtiva.nome}`, 20, 35);
      if (empresaAtiva.cnpj) {
        doc.text(`CNPJ: ${empresaAtiva.cnpj}`, 20, 42);
      }

      // Dados do recibo
      doc.setFontSize(12);
      doc.setFont(undefined, "bold");
      doc.text("DADOS DO PAGAMENTO", 20, 55);

      doc.setFont(undefined, "normal");
      doc.setFontSize(10);

      let y = 65;
      doc.text(
        `Valor: ${new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(despesa.valor)}`,
        20,
        y
      );
      y += 7;
      doc.text(`Descrição: ${despesa.descricao || "-"}`, 20, y);
      y += 7;
      doc.text(`Fornecedor: ${despesa.fornecedor_nome || "-"}`, 20, y);
      y += 7;
      doc.text(
        `Data de Pagamento: ${formatarDataBR(despesa.data_pagamento || hojeLocalISO())}`,
        20,
        y
      );
      y += 7;
      doc.text(`Forma de Pagamento: ${despesa.forma_pagamento || "-"}`, 20, y);
      y += 7;
      if (despesa.conta_nome) {
        doc.text(`Conta: ${despesa.conta_nome}`, 20, y);
        y += 7;
      }

      // Linha separadora
      y += 10;
      doc.line(20, y, 190, y);

      // Texto de declaração
      y += 15;
      doc.setFontSize(10);
      const texto = `Declaro que recebi da empresa ${empresaAtiva.razao_social || empresaAtiva.nome} a quantia de ${new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(despesa.valor)} referente a ${despesa.descricao || "pagamento"}.`;

      const linhasTexto = doc.splitTextToSize(texto, 170);
      doc.text(linhasTexto, 20, y);
      y += linhasTexto.length * 7 + 20;

      // Linha para assinatura
      doc.line(20, y + 30, 90, y + 30);
      doc.setFontSize(9);
      doc.text("Assinatura do Fornecedor", 20, y + 35);

      doc.line(110, y + 30, 190, y + 30);
      doc.text("Data", 110, y + 35);

      // Rodapé
      doc.setFontSize(8);
      doc.text(
        `Emitido em: ${new Date().toLocaleDateString("pt-BR")} às ${new Date().toLocaleTimeString("pt-BR")}`,
        105,
        280,
        { align: "center" }
      );

      // Salvar PDF
      doc.save(`Recibo_${despesa.descricao?.replace(/[^a-zA-Z0-9]/g, "_")}_${hojeLocalISO()}.pdf`);
    } catch (error) {
      console.error("Erro ao emitir recibo:", error);
      alert("Erro ao gerar recibo");
    }
  };

  /** Relê os anexos da despesa aberta no detalhe (senão o novo só aparece ao reabrir). */
  const recarregarAnexosDetalhe = async (despesaId) => {
    const anexosDb = await sigo.entities.TransacaoAnexo.filter({
      empresa_id: empresaAtiva.id,
      transacao_id: despesaId,
    });
    if (despesaAbertaRef.current === despesaId) setAnexosDetalhes(anexosDb);
  };

  const handleAdicionarAnexo = (despesa) => {
    despesaAbertaRef.current = despesa.id;
    setDespesaDetalhes(despesa);
    // Abrir input de arquivo
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.accept = "image/*,.pdf";
    input.onchange = async (e) => {
      const files = Array.from(e.target.files);
      try {
        for (const file of files) {
          // grava a REFERÊNCIA "bucket/path": a file_url assinada expira em 1h
          const ref = refDoUpload(await sigo.integrations.Core.UploadFile({ file }));
          if (!ref) throw new Error(`falha no envio de ${file.name}`);
          await sigo.entities.TransacaoAnexo.create({
            empresa_id: empresaAtiva.id,
            transacao_id: despesa.id,
            nome: file.name,
            url: ref,
            tipo: file.type || "recibo",
          });
        }
        toast.success(files.length > 1 ? "Anexos adicionados" : "Anexo adicionado");
      } catch (err) {
        toast.error("Erro ao anexar: " + (err?.message || err));
      }
      await recarregarAnexosDetalhe(despesa.id);
      onReload();
    };
    input.click();
  };

  const handleVerDetalhes = async (despesa) => {
    despesaAbertaRef.current = despesa.id;
    // Carregar anexos e a despesa como está no banco (a linha da lista pode
    // estar velha — as parcelas, por exemplo, mudam pelo próprio detalhe)
    const [anexosDb, atual] = await Promise.all([
      sigo.entities.TransacaoAnexo.filter({
        empresa_id: empresaAtiva.id,
        transacao_id: despesa.id,
      }),
      sigo.entities.TransacaoFinanceira.get(despesa.id).catch(() => null),
    ]);
    if (despesaAbertaRef.current !== despesa.id) return; // clicou em outra no meio
    setAnexosDetalhes(anexosDb);
    setDespesaDetalhes(atual || despesa);
    setShowDetalhes(true);
  };

  const handleDesfazerConciliacao = async (despesa) => {
    if (!confirm("Desfazer a conciliação bancária desta despesa?")) return;

    try {
      // RPC (0156): solta a linha do extrato do banco e a despesa numa gravação
      // só. Antes eram gravações soltas e a linha do banco seguia ligada à
      // despesa (transacao_id), travando o estorno e a exclusão.
      await desconciliarTransacao(supabase, despesa.id);

      alert("Conciliação desfeita com sucesso!");
      onReload();
    } catch (error) {
      console.error("Erro ao desfazer conciliação:", error);
      alert("Erro ao desfazer conciliação: " + (error?.message || "desconhecido"));
    }
  };

  const handleDuplicarDespesa = async (despesa) => {
    if (!confirm("Duplicar esta despesa?")) return;

    try {
      const novaDespesa = {
        empresa_id: despesa.empresa_id,
        tipo: despesa.tipo,
        conta_id: despesa.conta_id,
        conta_nome: despesa.conta_nome,
        categoria_id: despesa.categoria_id,
        categoria_nome: despesa.categoria_nome,
        projeto_id: despesa.projeto_id,
        projeto_nome: despesa.projeto_nome,
        fornecedor_id: despesa.fornecedor_id,
        fornecedor_nome: despesa.fornecedor_nome,
        centro_custo_id: despesa.centro_custo_id,
        centro_custo_nome: despesa.centro_custo_nome,
        valor: despesa.valor,
        data: hojeLocalISO(),
        data_vencimento: hojeLocalISO(),
        descricao: despesa.descricao + " (Cópia)",
        status: "em_aberto",
        forma_pagamento: despesa.forma_pagamento,
      };

      await sigo.entities.TransacaoFinanceira.create(novaDespesa);
      alert("Despesa duplicada com sucesso!");
      onReload();
    } catch (error) {
      console.error("Erro ao duplicar despesa:", error);
      alert("Erro ao duplicar despesa");
    }
  };

  return (
    <div className="space-y-4">
      {/* Barra de Progresso */}
      <BarraProgressoImportacao
        ativo={importacao.ativo}
        total={importacao.total}
        processados={importacao.processados}
        erros={importacao.erros}
        titulo={importacao.tipo === "exclusao" ? "Excluindo despesas..." : "Importando despesas..."}
      />

      {/* Cards de Resumo */}
      <CardsResumo transacoes={despesasFiltradas} tipo="despesas" />

      {/* Filtros */}
      <FiltroRapido
        filtros={filtros}
        onFiltrosChange={setFiltros}
        categorias={categorias.filter((c) => c.tipo === "Despesa")}
        projetos={projetos}
        contas={contas}
        tipo="despesas"
      />

      <ConciliarNotas
        empresaId={empresaAtiva?.id}
        notas={notas}
        transacoes={transacoesIniciais}
        contas={contas}
        categorias={categorias}
        soSemNota={soSemNota}
        onSoSemNota={setSoSemNota}
        onReload={onReload}
      />

      <div className="flex justify-between items-center">
        <div className="flex items-center gap-3">
          <h2 className="text-xl font-semibold text-slate-800">
            Despesas ({despesasFiltradas.length})
          </h2>
          {itensSelecionados.length > 0 && (
            <div className="flex gap-2">
              <Badge variant="secondary">{itensSelecionados.length} selecionados</Badge>
              <Button size="sm" variant="outline" onClick={handleBaixarEmLote}>
                <CheckCircle2 className="w-4 h-4 mr-1" />
                Baixar Selecionados
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={handleExcluirEmLote}
                className="text-red-600"
              >
                <Trash2 className="w-4 h-4 mr-1" />
                Excluir Selecionados
              </Button>
            </div>
          )}
        </div>
        <div className="flex gap-2">
          <Button onClick={() => handleOpen()} className="gap-2 bg-red-600 hover:bg-red-700">
            <Plus className="w-4 h-4" />
            Nova Despesa
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" className="gap-2">
                Ações
                <ChevronDown className="w-4 h-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem onClick={handleBaixarModelo}>
                <Download className="w-4 h-4 mr-2" />
                Baixar Modelo Excel
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => document.getElementById("importar-excel-despesas").click()}
              >
                <Upload className="w-4 h-4 mr-2" />
                Importar Excel
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => document.getElementById("importar-xml-despesas")?.click()}
              >
                <FileText className="w-4 h-4 mr-2" />
                Importar XML / NF-e
              </DropdownMenuItem>
              <DropdownMenuItem onClick={handleExportarExcel}>
                <FileSpreadsheet className="w-4 h-4 mr-2" />
                Exportar Excel
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          {/* Configuração de Colunas */}
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="outline" size="icon">
                <Settings className="w-4 h-4" />
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-64" align="end">
              <div className="space-y-3">
                <h4 className="font-semibold text-sm">Colunas Visíveis</h4>
                {colunasDisponiveis.map((coluna) => (
                  <div key={coluna.id} className="flex items-center space-x-2">
                    <Checkbox
                      id={coluna.id}
                      checked={colunasVisiveis.includes(coluna.id)}
                      onCheckedChange={() => toggleColuna(coluna.id)}
                    />
                    <label htmlFor={coluna.id} className="text-sm cursor-pointer flex-1">
                      {coluna.label}
                    </label>
                  </div>
                ))}
              </div>
            </PopoverContent>
          </Popover>
        </div>
      </div>
      <input
        type="file"
        id="importar-excel-despesas"
        accept=".csv,.xlsx,.xls"
        onChange={handleImportarExcel}
        className="hidden"
      />
      <input
        type="file"
        id="importar-xml-despesas"
        accept=".xml"
        onChange={handleImportarXML}
        className="hidden"
      />

      <div className="border rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1400px]">
            <thead className="bg-slate-100 border-b group">
              <tr>
                <th className="w-12 px-4 py-3">
                  <Checkbox
                    checked={itensSelecionados.length === despesas.length && despesas.length > 0}
                    onCheckedChange={(checked) => {
                      if (checked) {
                        setItensSelecionados(despesas.map((d) => d.id));
                      } else {
                        setItensSelecionados([]);
                      }
                    }}
                  />
                </th>
                {colunasVisiveis.includes("data") && (
                  <SortableTableHeader
                    field="data"
                    label="Data Competência"
                    currentSort={sortConfig}
                    onSortChange={setSortConfig}
                  />
                )}
                {colunasVisiveis.includes("vencimento") && (
                  <SortableTableHeader
                    field="data_vencimento"
                    label="Data Vencimento"
                    currentSort={sortConfig}
                    onSortChange={setSortConfig}
                  />
                )}
                {colunasVisiveis.includes("pagamento") && (
                  <SortableTableHeader
                    field="data_pagamento"
                    label="Data Pagamento"
                    currentSort={sortConfig}
                    onSortChange={setSortConfig}
                  />
                )}
                {colunasVisiveis.includes("descricao") && (
                  <SortableTableHeader
                    field="descricao"
                    label="Descrição"
                    currentSort={sortConfig}
                    onSortChange={setSortConfig}
                  />
                )}
                {colunasVisiveis.includes("fornecedor") && (
                  <SortableTableHeader
                    field="fornecedor_nome"
                    label="Fornecedor"
                    currentSort={sortConfig}
                    onSortChange={setSortConfig}
                  />
                )}
                {colunasVisiveis.includes("categoria") && (
                  <SortableTableHeader
                    field="categoria_nome"
                    label="Categoria"
                    currentSort={sortConfig}
                    onSortChange={setSortConfig}
                  />
                )}
                {colunasVisiveis.includes("conta") && (
                  <SortableTableHeader
                    field="conta_nome"
                    label="Conta"
                    currentSort={sortConfig}
                    onSortChange={setSortConfig}
                  />
                )}
                {colunasVisiveis.includes("projeto") && (
                  <SortableTableHeader
                    field="projeto_nome"
                    label="Projeto"
                    currentSort={sortConfig}
                    onSortChange={setSortConfig}
                  />
                )}
                {colunasVisiveis.includes("centro_custo") && (
                  <SortableTableHeader
                    field="centro_custo_nome"
                    label="Centro de Custo"
                    currentSort={sortConfig}
                    onSortChange={setSortConfig}
                  />
                )}
                {colunasVisiveis.includes("valor") && (
                  <SortableTableHeader
                    field="valor"
                    label="Valor"
                    currentSort={sortConfig}
                    onSortChange={setSortConfig}
                    align="right"
                  />
                )}
                {colunasVisiveis.includes("status") && (
                  <SortableTableHeader
                    field="status"
                    label="Status"
                    currentSort={sortConfig}
                    onSortChange={setSortConfig}
                  />
                )}
                {colunasVisiveis.includes("forma_pagamento") && (
                  <SortableTableHeader
                    field="forma_pagamento"
                    label="Forma Pagamento"
                    currentSort={sortConfig}
                    onSortChange={setSortConfig}
                  />
                )}
                <th className="text-center px-4 py-3 text-sm font-semibold text-slate-700">
                  Ações
                </th>
              </tr>
            </thead>
            <tbody>
              {despesas.length === 0 ? (
                <tr>
                  <td colSpan="14" className="px-4 py-8 text-center text-slate-500">
                    Nenhuma despesa encontrada
                  </td>
                </tr>
              ) : (
                despesas.map((d) => (
                  <tr
                    key={d.id}
                    className={`border-b cursor-pointer ${
                      notas.situacoes.get(d.id) === "sem_nota"
                        ? "bg-red-50 hover:bg-red-100"
                        : "hover:bg-slate-50"
                    }`}
                    onClick={() => handleVerDetalhes(d)}
                  >
                    <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                      {/* aqui, e não numa coluna: as colunas podem ser escondidas */}
                      {["sem_nota", "autorizada"].includes(notas.situacoes.get(d.id)) && (
                        <Badge
                          className={`mb-1 block w-max text-xs ${
                            notas.situacoes.get(d.id) === "sem_nota"
                              ? "bg-red-100 text-red-700"
                              : "bg-slate-100 text-slate-700"
                          }`}
                          title={notas.dados?.indice.autorizacaoPorTransacao.get(d.id)?.motivo}
                        >
                          {SITUACAO_NOTA[notas.situacoes.get(d.id)]}
                        </Badge>
                      )}
                      <Checkbox
                        checked={itensSelecionados.includes(d.id)}
                        onCheckedChange={(checked, event) => {
                          // Seleção em lote com Shift - sempre seleciona tudo no intervalo
                          if (event?.nativeEvent?.shiftKey && ultimoItemClicado) {
                            const todasDespesas = [...despesasFiltradas].sort((a, b) => {
                              let aVal, bVal;

                              if (
                                sortConfig.field === "data" ||
                                sortConfig.field === "data_vencimento" ||
                                sortConfig.field === "data_pagamento"
                              ) {
                                aVal = a[sortConfig.field]
                                  ? new Date(a[sortConfig.field]).getTime()
                                  : 0;
                                bVal = b[sortConfig.field]
                                  ? new Date(b[sortConfig.field]).getTime()
                                  : 0;
                              } else if (sortConfig.field === "valor") {
                                aVal = a[sortConfig.field] || 0;
                                bVal = b[sortConfig.field] || 0;
                              } else {
                                aVal = (a[sortConfig.field] || "").toString().toLowerCase();
                                bVal = (b[sortConfig.field] || "").toString().toLowerCase();
                              }

                              if (sortConfig.direction === "asc") {
                                return aVal > bVal ? 1 : aVal < bVal ? -1 : 0;
                              } else {
                                return aVal < bVal ? 1 : aVal > bVal ? -1 : 0;
                              }
                            });
                            const indiceUltimo = todasDespesas.findIndex(
                              (item) => item.id === ultimoItemClicado
                            );
                            const indiceAtual = todasDespesas.findIndex((item) => item.id === d.id);

                            const inicio = Math.min(indiceUltimo, indiceAtual);
                            const fim = Math.max(indiceUltimo, indiceAtual);

                            const idsNoIntervalo = todasDespesas
                              .slice(inicio, fim + 1)
                              .map((item) => item.id);
                            setItensSelecionados([
                              ...new Set([...itensSelecionados, ...idsNoIntervalo]),
                            ]);
                          } else {
                            // Seleção normal
                            if (checked) {
                              setItensSelecionados([...itensSelecionados, d.id]);
                            } else {
                              setItensSelecionados(itensSelecionados.filter((id) => id !== d.id));
                            }
                          }
                          setUltimoItemClicado(d.id);
                        }}
                      />
                    </td>
                    {colunasVisiveis.includes("data") && (
                      <td className="px-4 py-3 text-sm">{formatarDataBR(d.data)}</td>
                    )}
                    {colunasVisiveis.includes("vencimento") && (
                      <td className="px-4 py-3 text-sm">{formatarDataBR(d.data_vencimento)}</td>
                    )}
                    {colunasVisiveis.includes("pagamento") && (
                      <td className="px-4 py-3 text-sm">{formatarDataBR(d.data_pagamento)}</td>
                    )}
                    {colunasVisiveis.includes("descricao") && (
                      <td className="px-4 py-3 text-sm">{d.descricao || "-"}</td>
                    )}
                    {colunasVisiveis.includes("fornecedor") && (
                      <td className="px-4 py-3 text-sm">{d.fornecedor_nome || "-"}</td>
                    )}
                    {colunasVisiveis.includes("categoria") && (
                      <td className="px-4 py-3 text-sm">
                        {d.categoria_nome && (
                          <Badge variant="outline" className="text-xs">
                            {d.categoria_nome}
                          </Badge>
                        )}
                      </td>
                    )}
                    {colunasVisiveis.includes("conta") && (
                      <td className="px-4 py-3 text-sm">{d.conta_nome || "-"}</td>
                    )}
                    {colunasVisiveis.includes("projeto") && (
                      <td className="px-4 py-3 text-sm">{d.projeto_nome || "-"}</td>
                    )}
                    {colunasVisiveis.includes("centro_custo") && (
                      <td className="px-4 py-3 text-sm">
                        {d.centro_custo_nome || d.centro_custo || "-"}
                      </td>
                    )}
                    {colunasVisiveis.includes("valor") && (
                      <td className="px-4 py-3 text-sm font-semibold text-red-600">
                        {formatCurrency(d.valor)}
                      </td>
                    )}
                    {colunasVisiveis.includes("status") && (
                      <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center gap-2">
                          <Badge
                            className={
                              isStatusPago(d.status)
                                ? "bg-green-100 text-green-700 cursor-pointer"
                                : "bg-blue-100 text-blue-700 cursor-pointer"
                            }
                            onClick={(e) => {
                              e.stopPropagation();
                              handleToggleStatus(d);
                            }}
                          >
                            {/* "Realizado" (legado) também é pago: aparecia "Em aberto"
                                e o clique, achando que pagava, estornava */}
                            {isStatusPago(d.status) ? "Pago" : "Em aberto"}
                          </Badge>
                          {d.conciliado && (
                            <Badge
                              variant="outline"
                              className="text-xs bg-purple-50 text-purple-700 border-purple-200"
                            >
                              <Link2 className="w-3 h-3 mr-1" />
                              Conciliado
                            </Badge>
                          )}
                        </div>
                      </td>
                    )}
                    {colunasVisiveis.includes("forma_pagamento") && (
                      <td className="px-4 py-3 text-sm">
                        {d.forma_pagamento ? (
                          <Badge variant="outline" className="text-xs capitalize">
                            {d.forma_pagamento}
                          </Badge>
                        ) : (
                          "-"
                        )}
                      </td>
                    )}
                    <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                      <div className="flex justify-center">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon" className="h-8 w-8">
                              <MoreVertical className="w-4 h-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-52">
                            <DropdownMenuItem onClick={() => handleEmitirRecibo(d)}>
                              <FileText className="w-4 h-4 mr-2" />
                              Emitir recibo
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => handleAdicionarAnexo(d)}>
                              <Paperclip className="w-4 h-4 mr-2" />
                              Adicionar anexo
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => handleVerDetalhes(d)}>
                              <Eye className="w-4 h-4 mr-2" />
                              Detalhes da despesa
                            </DropdownMenuItem>
                            {d.conciliado && (
                              <DropdownMenuItem onClick={() => handleDesfazerConciliacao(d)}>
                                <Link2Off className="w-4 h-4 mr-2" />
                                Desfazer conciliação
                              </DropdownMenuItem>
                            )}
                            {notas.dados?.instalada && notas.situacoes.get(d.id) === "sem_nota" && (
                              <DropdownMenuItem onClick={() => handleAutorizarSemNota(d)}>
                                <CheckCircle2 className="w-4 h-4 mr-2" />
                                Autorizar sem nota
                              </DropdownMenuItem>
                            )}
                            {notas.situacoes.get(d.id) === "autorizada" && (
                              <DropdownMenuItem onClick={() => handleRevogarSemNota(d)}>
                                <Link2Off className="w-4 h-4 mr-2" />
                                Retirar autorização
                              </DropdownMenuItem>
                            )}
                            {notas.dados?.instalada &&
                              notasDaDespesa(d, notas.dados.indice)
                                .filter((n) => n.transacao_id === d.id)
                                .map((n) => (
                                  <DropdownMenuItem
                                    key={n.id}
                                    onClick={() => handleDesligarNota(n)}
                                  >
                                    <Link2Off className="w-4 h-4 mr-2" />
                                    Desligar nota {n.numero || ""}
                                  </DropdownMenuItem>
                                ))}
                            <DropdownMenuSeparator />
                            <DropdownMenuItem onClick={() => handleOpen(d)}>
                              <Edit className="w-4 h-4 mr-2" />
                              Ver/editar despesa
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => handleDuplicarDespesa(d)}>
                              <Copy className="w-4 h-4 mr-2" />
                              Duplicar despesa
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              onClick={() => handleDelete(d.id)}
                              className="text-red-600"
                            >
                              <Trash2 className="w-4 h-4 mr-2" />
                              Excluir
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Paginação */}
        {totalPaginas > 1 && (
          <div className="flex items-center justify-between px-4 py-3 border-t">
            <div className="text-sm text-slate-600">
              Mostrando {indiceInicio + 1} a {Math.min(indiceFim, despesasFiltradas.length)} de{" "}
              {despesasFiltradas.length} despesas
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPaginaAtual(Math.max(1, paginaAtual - 1))}
                disabled={paginaAtual === 1}
              >
                Anterior
              </Button>
              <div className="flex items-center gap-1">
                {Array.from({ length: Math.min(5, totalPaginas) }, (_, i) => {
                  let pageNum;
                  if (totalPaginas <= 5) {
                    pageNum = i + 1;
                  } else if (paginaAtual <= 3) {
                    pageNum = i + 1;
                  } else if (paginaAtual >= totalPaginas - 2) {
                    pageNum = totalPaginas - 4 + i;
                  } else {
                    pageNum = paginaAtual - 2 + i;
                  }
                  return (
                    <Button
                      key={pageNum}
                      variant={paginaAtual === pageNum ? "default" : "outline"}
                      size="sm"
                      className={paginaAtual === pageNum ? "bg-amber-500 hover:bg-amber-600" : ""}
                      onClick={() => setPaginaAtual(pageNum)}
                    >
                      {pageNum}
                    </Button>
                  );
                })}
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPaginaAtual(Math.min(totalPaginas, paginaAtual + 1))}
                disabled={paginaAtual === totalPaginas}
              >
                Próxima
              </Button>
            </div>
          </div>
        )}
      </div>

      <DetalheDespesaModal
        open={showDetalhes}
        onOpenChange={setShowDetalhes}
        despesa={despesaDetalhes}
        anexos={anexosDetalhes}
        podeEditar={true}
        onEditar={(despesa) => {
          setShowDetalhes(false);
          handleOpen(despesa);
        }}
        onBaixar={handleToggleStatus}
        empresaAtiva={empresaAtiva}
        onEmitirRecibo={handleEmitirRecibo}
        onAdicionarAnexo={handleAdicionarAnexo}
        onAnexosAlterados={() => despesaDetalhes && recarregarAnexosDetalhe(despesaDetalhes.id)}
        onDuplicar={handleDuplicarDespesa}
        onDesfazerConciliacao={handleDesfazerConciliacao}
      />

      {/* Modal de Criação/Edição */}
      {showModal && (
        <DespesaModal
          showModal={showModal}
          setShowModal={(v) => {
            // Reset de estados auxiliares ao fechar (Cancelar OU after-save):
            // antes anexos/parcelas/selectedItem do registro anterior
            // sobreviviam até o próximo handleOpen — janela curta mas que
            // já causou "Editei A, cancelei, abri B e vi anexo do A" em
            // dev. Centralizamos o reset aqui pra cobrir todos os caminhos.
            if (v === false) {
              setSelectedItem(null);
              setAnexos([]);
              setParcelas([]);
              setNumeroParcelas(1);
            }
            setShowModal(v);
          }}
          selectedItem={selectedItem}
          form={form}
          setForm={setForm}
          contas={contas}
          categorias={categorias}
          fornecedores={fornecedores}
          projetos={projetos}
          oportunidades={oportunidades}
          numeroParcelas={numeroParcelas}
          handleNumeroParcelasChange={handleNumeroParcelasChange}
          parcelas={parcelas}
          setParcelas={setParcelas}
          anexos={anexos}
          handleAnexoUpload={handleAnexoUpload}
          handleRemoverAnexo={handleRemoverAnexo}
          adicionarAnexoPronto={adicionarAnexoPronto}
          handleSave={handleSave}
          empresaAtiva={empresaAtiva}
          onReload={onReload}
          onEmitirRecibo={handleEmitirRecibo}
          onDuplicar={handleDuplicarDespesa}
          onDesfazerConciliacao={handleDesfazerConciliacao}
          podeEditar={true}
        />
      )}
    </div>
  );
}

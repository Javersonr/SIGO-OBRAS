import React, { useState, useEffect, useMemo } from "react";
import { gerarDatasParcelas } from "@/lib/parcelas";
import { filtrarTransacoes } from "@/lib/filtros-transacao";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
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
  Plus,
  Trash2,
  Edit,
  CheckCircle2,
  FileText,
  FileSpreadsheet,
  Download,
  Upload,
  ChevronDown,
  Clock,
  Eye,
} from "lucide-react";
import EntityCombobox from "@/components/shared/EntityCombobox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { sigo, supabase } from "@/api/sigoClient";
import { refDoUpload } from "@/lib/anexo-ref";
import { isStatusPago } from "@/lib/financeiro-utils";
import {
  PERGUNTA_DESCONCILIAR,
  camposDaBaixa,
  classificarBaixaEmLote,
  desconciliarTransacao,
  ehErroConciliacao,
  estornarLancamento,
  resumoBaixaEmLote,
} from "@/lib/baixa-financeira";
import { lerXmlFiscal, textoDoXml } from "@/lib/nfe-xml";
import { acharPessoa, montarPreenchimento } from "@/lib/documento-financeiro";
import { cadastroDoXml, lancamentoDoXml } from "@/lib/importacao-xml";
import { dadosIniciaisCadastro } from "@/lib/ler-documento";
import { centroCustoDoItem, centroCustoParaGravar } from "@/lib/receita-centro-custo";
import { comContaGravada, nomeParaGravar, rotuloGravado } from "@/lib/referencia-gravada";
import * as XLSX from "xlsx";
import { createPortal } from "react-dom";
import NovoClienteModal from "../clientes/NovoClienteModal";
import FiltroRapido from "./FiltroRapido";
import CardsResumo from "./CardsResumo";
import BarraProgressoImportacao from "./BarraProgressoImportacao";
import { parseData, parseValor, formatCurrency, hojeLocalISO } from "./utils";
import SortButton from "../shared/SortButton";
import SortableTableHeader from "../shared/SortableTableHeader";
import AnexoViewer from "../shared/AnexoViewer";
import DetalheReceitaModal, { anexosDaReceita } from "./DetalheReceitaModal";
import LerDocumentoButton, { ConferirLeitura, PessoaNaoCadastrada } from "./LerDocumentoButton";

export default function ReceitasTab({
  empresaAtiva,
  transacoes: transacoesIniciais,
  contas,
  categorias,
  projetos,
  clientes,
  onReload,
  filtroProjetoInicial,
  ocultarFiltrosProjeto,
  transacaoIdInicial,
  transacaoIdRef,
  transacaoKey,
  onTransacaoInicialConsumed,
}) {
  const [sortConfig, setSortConfig] = useState({ field: "data_vencimento", direction: "desc" });
  const [anexoSelecionado, setAnexoSelecionado] = useState(null);
  const [showAnexoViewer, setShowAnexoViewer] = useState(false);
  const [showDetalhes, setShowDetalhes] = useState(false);
  const [receitaDetalhes, setReceitaDetalhes] = useState(null);

  const [showModal, setShowModal] = useState(false);
  const [selectedItem, setSelectedItem] = useState(null);
  const [oportunidades, setOportunidades] = useState([]);
  const [numeroParcelas, setNumeroParcelas] = useState(1);
  const [parcelas, setParcelas] = useState([]);
  const [anexos, setAnexos] = useState([]);
  const [tipoReceita, setTipoReceita] = useState("servico");
  // Bloqueia clique duplo no botão Salvar e no toggle de status individual.
  const [saving, setSaving] = useState(false);
  const [togglingIds, setTogglingIds] = useState(() => new Set());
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
  const [form, setForm] = useState({
    conta_id: "",
    categoria_id: "",
    projeto_id: filtroProjetoInicial || "",
    oportunidade_id: "",
    cliente_id: "",
    cliente_nome: "",
    centro_custo_id: "",
    centro_custo_nome: "",
    valor: "",
    data_competencia: new Date().toLocaleDateString("en-CA"),
    data_vencimento: "",
    data_pagamento: "",
    descricao: "",
    status: "em_aberto",
    forma_pagamento: "",
    observacoes: "",
  });
  const [showNovoCliente, setShowNovoCliente] = useState(false);
  // cadastro rápido com os dados lidos (null = cadastro em branco, pelo "+")
  const [dadosNovoCliente, setDadosNovoCliente] = useState(null);
  // última leitura do "Ler documento": { pessoaSugerida, duvidosos, avisos }
  const [leitura, setLeitura] = useState(null);
  const [showNovoCentroCusto, setShowNovoCentroCusto] = useState(false);
  const [novoCentroCusto, setNovoCentroCusto] = useState({ nome: "", codigo: "" });
  const [centrosCusto, setCentrosCusto] = useState([]);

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

  const gerarParcelas = (numParcelas, valorTotal, dataVencimento) => {
    if (!valorTotal || !dataVencimento || numParcelas <= 1) {
      setParcelas([]);
      return;
    }

    const valorParcela = valorTotal / numParcelas;

    // Datas via helper testado (lib/parcelas): trata timezone e clampa o dia
    // ao último do mês (ex.: dia 31 → fev/28), evitando overflow pra março.
    const novasParcelas = gerarDatasParcelas(numParcelas, dataVencimento).map((dt, i) => ({
      numero: i + 1,
      valor: valorParcela,
      data_vencimento: dt,
      data_pagamento: "",
      status: "em_aberto",
    }));

    setParcelas(novasParcelas);
  };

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
      if (t && (t.tipo || "").toLowerCase() === "receita") {
        setReceitaDetalhes(t);
        setShowDetalhes(true);
      }
      onTransacaoInicialConsumed?.();
    };
    abrirTransacao();
  }, [transacaoKey]);

  // Carregar centros de custo apenas uma vez
  useEffect(() => {
    let mounted = true;
    if (empresaAtiva?.id && centrosCusto.length === 0) {
      sigo.entities.CentroCusto.filter({ empresa_id: empresaAtiva.id }).then((centros) => {
        if (mounted) setCentrosCusto(centros);
      });
    }
    return () => {
      mounted = false;
    };
  }, [empresaAtiva?.id]);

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
      // O centro recém-criado já fica selecionado na receita (como na Despesa)
      setForm((prev) => ({
        ...prev,
        centro_custo_id: centroCusto.id,
        centro_custo_nome: centroCusto.nome,
      }));
      setShowNovoCentroCusto(false);
      setNovoCentroCusto({ nome: "", codigo: "" });
    } catch (err) {
      console.error("[ReceitasTab] erro ao criar centro de custo:", err);
      alert("Erro ao criar centro de custo: " + (err?.message || err));
    }
  };

  const [clientesLocais, setClientesLocais] = useState(clientes || []);
  useEffect(() => {
    setClientesLocais(clientes || []);
  }, [clientes]);

  // Clientes ordenados alfabeticamente
  const clientesOrdenados = useMemo(() => {
    return [...clientesLocais].sort((a, b) =>
      (a.nome_razao || "").localeCompare(b.nome_razao || "")
    );
  }, [clientesLocais]);

  // Categorias ordenadas alfabeticamente
  const categoriasOrdenadas = useMemo(() => {
    return [...categorias]
      .filter((c) => c.tipo === "Receita")
      .sort((a, b) => (a.nome || "").localeCompare(b.nome || ""));
  }, [categorias]);

  // Centros de custo ordenados
  const centrosCustoOrdenados = useMemo(() => {
    return [...centrosCusto].sort((a, b) => (a.nome || "").localeCompare(b.nome || ""));
  }, [centrosCusto]);

  const handleNumeroParcelasChange = (num) => {
    setNumeroParcelas(num);
    if (num > 1 && form.valor && form.data_vencimento) {
      gerarParcelas(num, parseFloat(form.valor), form.data_vencimento);
    } else {
      setParcelas([]);
    }
  };

  const handleAnexoUpload = async (e) => {
    const files = Array.from(e.target.files);
    const novosAnexos = [];

    try {
      for (const file of files) {
        // guarda a REFERÊNCIA "bucket/path" (assinada na hora de abrir, não expira)
        const ref = refDoUpload(await sigo.integrations.Core.UploadFile({ file }));
        if (ref) novosAnexos.push({ nome: file.name, url: ref, tipo: file.type });
      }
      if (novosAnexos.length < files.length) {
        alert("Alguns arquivos não puderam ser enviados. Tente novamente.");
      }
      setAnexos([...anexos, ...novosAnexos]);
    } catch (err) {
      console.error("[ReceitasTab] erro upload anexo:", err);
      alert("❌ Erro ao enviar anexo: " + (err?.message || "tente novamente"));
    }
  };

  const handleRemoverAnexo = (index) => {
    setAnexos(anexos.filter((_, i) => i !== index));
  };

  // "Ler documento" na nova receita: preenche o formulário para conferir (nada
  // é salvo aqui). A pessoa da receita é o destinatário/tomador (quem paga).
  const aplicarDocumentoLido = ({ documento, anexo }) => {
    const {
      patch,
      parcelas: parcelasLidas,
      pessoaSugerida,
      avisos,
    } = montarPreenchimento(documento, { tipo: "receita", pessoas: clientesLocais });
    setForm((prev) => ({ ...prev, ...patch }));
    if (parcelasLidas.length > 1) {
      // handleNumeroParcelasChange ainda enxerga o form antigo; o setParcelas
      // logo depois é o que vale
      handleNumeroParcelasChange(parcelasLidas.length);
      setParcelas(parcelasLidas);
    } else if (patch.valor && numeroParcelas > 1) {
      handleNumeroParcelasChange(1); // as parcelas na tela eram do valor anterior
    }
    setAnexos((prev) => [...prev, anexo]);
    setLeitura({ pessoaSugerida, duvidosos: documento.duvidosos || [], avisos });
  };

  const handleExportarExcel = async () => {
    setImportacao({ ativo: true, total: transacoesIniciais.length, processados: 0, erros: 0 });

    const dadosExportacao = transacoesIniciais
      .filter((t) => (t.tipo || "").toLowerCase() === "receita")
      .map((t, index) => {
        setImportacao((prev) => ({ ...prev, processados: index + 1 }));
        return {
          Descrição: t.descricao || "",
          Cliente: t.cliente_nome || "",
          Oportunidade: t.oportunidade_nome || "",
          Projeto: t.projeto_nome || "",
          Categoria: t.categoria_nome || "",
          Conta: t.conta_nome || "",
          Valor: t.valor || 0,
          "Data Vencimento": t.data_vencimento || "",
          Status: isStatusPago(t.status)
            ? "Recebido"
            : t.status === "em_aberto"
              ? "Pendente"
              : "Atrasado",
          "Data Pagamento": t.data_pagamento || "",
          Observações: t.observacoes || "",
        };
      });

    if (!XLSX) return;
    const ws = XLSX.utils.json_to_sheet(dadosExportacao);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Receitas");

    // Ajustar largura das colunas
    const wscols = [
      { wch: 30 }, // Descrição
      { wch: 25 }, // Cliente
      { wch: 25 }, // Oportunidade
      { wch: 25 }, // Projeto
      { wch: 20 }, // Categoria
      { wch: 20 }, // Conta
      { wch: 12 }, // Valor
      { wch: 15 }, // Data Vencimento
      { wch: 12 }, // Status
      { wch: 15 }, // Data Pagamento
      { wch: 30 }, // Observações
    ];
    ws["!cols"] = wscols;

    XLSX.writeFile(wb, `Receitas_${new Date().toISOString().split("T")[0]}.xlsx`);

    setTimeout(() => {
      setImportacao({ ativo: false, total: 0, processados: 0, erros: 0 });
    }, 500);
  };

  const handleBaixarModelo = async () => {
    const dadosModelo = [
      {
        Descrição: "Exemplo: Pagamento de serviço",
        Cliente: "Nome do Cliente (opcional)",
        Oportunidade: "Título da Oportunidade (opcional)",
        Projeto: "Título do Projeto (opcional)",
        Categoria: "Nome da Categoria",
        Conta: "Nome da Conta",
        Valor: 1000.0,
        "Data Vencimento": "2026-01-15",
        Status: "Pendente ou Recebido",
        "Data Pagamento": "2026-01-15 (se recebido)",
        Observações: "Observações adicionais (opcional)",
      },
    ];

    if (!XLSX) return;
    const ws = XLSX.utils.json_to_sheet(dadosModelo);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Modelo");

    const wscols = [
      { wch: 30 },
      { wch: 25 },
      { wch: 25 },
      { wch: 25 },
      { wch: 20 },
      { wch: 20 },
      { wch: 12 },
      { wch: 15 },
      { wch: 12 },
      { wch: 15 },
      { wch: 30 },
    ];
    ws["!cols"] = wscols;

    XLSX.writeFile(wb, "Modelo_Importacao_Receitas.xlsx");
  };

  // "Importar XML / NF-e" da lista: cria a receita direto, sem abrir o
  // formulário. Mesmo leitor do "Ler documento" (lerXmlFiscal); o cliente é o
  // destinatário/tomador, casado pelos DÍGITOS do CPF/CNPJ e depois pelo nome;
  // sem cadastro e com CPF/CNPJ → cria o cliente (como antes).
  const handleImportarXML = async (e) => {
    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;

    try {
      const doc = lerXmlFiscal(await textoDoXml(file));
      if (!doc) {
        alert(
          "❌ Arquivo XML não reconhecido.\n\nFormatos aceitos:\n• NF-e / NFC-e (Nota Fiscal Eletrônica de Produto)\n• NFS-e (Nota Fiscal de Serviço Eletrônica)\n\nVerifique se o arquivo foi baixado corretamente da prefeitura ou SEFAZ."
        );
        return;
      }
      if (!(doc.valor_total > 0)) {
        alert("⚠️ Nota sem valor total.\n\nVerifique se o XML está completo.");
        return;
      }

      setImportacao({ ativo: true, total: 1, processados: 0, erros: 0 });

      const cadastrados = await sigo.entities.Cliente.filter({ empresa_id: empresaAtiva.id });
      let cliente = acharPessoa(cadastrados, doc.destinatario, "documento");
      const novo = cliente ? null : cadastroDoXml(doc, "receita");
      if (novo) {
        cliente = await sigo.entities.Cliente.create({ empresa_id: empresaAtiva.id, ...novo });
      }

      const { registro, duplicatas, rotulo } = lancamentoDoXml(doc, {
        tipo: "receita",
        pessoa: cliente,
        conta: contas[0],
        empresaId: empresaAtiva.id,
        hoje: hojeLocalISO(),
      });
      await sigo.entities.TransacaoFinanceira.create(registro);

      alert(
        `✅ ${rotulo} importada com sucesso!\n\nCliente: ${registro.cliente_nome}\nNúmero: ${doc.numero || "S/N"}\nValor: ${formatCurrency(registro.valor)}` +
          (duplicatas > 1
            ? `\n\nA nota tem ${duplicatas} duplicatas: a receita foi lançada inteira no 1º vencimento. Para lançar parcelado, use Nova Receita → Ler documento.`
            : "")
      );
      onReload();
    } catch (err) {
      console.error("[ReceitasTab] erro ao importar XML:", err);
      alert("❌ Erro ao importar o XML: " + (err?.message || "tente novamente"));
    } finally {
      setImportacao({ ativo: false, total: 0, processados: 0, erros: 0 });
      input.value = "";
    }
  };

  const handleImportarExcel = async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (evt) => {
      try {
        const bstr = evt.target.result;
        const wb = XLSX.read(bstr, { type: "binary" });
        const wsname = wb.SheetNames[0];
        const ws = wb.Sheets[wsname];
        const data = XLSX.utils.sheet_to_json(ws);

        setImportacao({ ativo: true, total: data.length, processados: 0, erros: 0 });

        // PRÉ-CARREGAR TODOS OS DADOS
        const [todosClientes, todasOportunidades, todosProjetos, todasCategorias, todasContas] =
          await Promise.all([
            sigo.entities.Cliente.filter({ empresa_id: empresaAtiva.id }),
            sigo.entities.Oportunidade.filter({ empresa_id: empresaAtiva.id }),
            sigo.entities.Projeto.filter({ empresa_id: empresaAtiva.id }),
            sigo.entities.CategoriaFinanceira.filter({
              empresa_id: empresaAtiva.id,
              tipo: "Receita",
            }),
            sigo.entities.ContaFinanceira.filter({ empresa_id: empresaAtiva.id }),
          ]);

        // Criar mapas para busca rápida
        const clientesMap = new Map(todosClientes.map((c) => [c.nome_razao, c]));
        const oportunidadesMap = new Map(todasOportunidades.map((o) => [o.nome, o]));
        const projetosMap = new Map(todosProjetos.map((p) => [p.nome, p]));
        const categoriasMap = new Map(todasCategorias.map((c) => [c.nome, c]));
        const contasMap = new Map(todasContas.map((c) => [c.nome, c]));

        // Carregar apenas as últimas 1000 transações para verificar duplicidade (otimização)
        // banco tem caixa mista ("Receita"/"receita") — eq exato não achava nada
        const transacoesExistentes = await sigo.entities.TransacaoFinanceira.filter(
          {
            empresa_id: empresaAtiva.id,
            tipo: { $in: ["Receita", "receita"] },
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

        // PROCESSAR DADOS E PREPARAR CRIAÇÕES
        for (let index = 0; index < data.length; index++) {
          const row = data[index];

          try {
            const cliente = row.Cliente ? clientesMap.get(row.Cliente) : null;
            const oportunidade = row.Oportunidade ? oportunidadesMap.get(row.Oportunidade) : null;
            const projeto = row.Projeto ? projetosMap.get(row.Projeto) : null;
            const categoria = row.Categoria ? categoriasMap.get(row.Categoria) : null;
            const conta = row.Conta ? contasMap.get(row.Conta) : null;

            if (!conta) {
              erros++;
              setImportacao((prev) => ({ ...prev, processados: index + 1, erros: prev.erros + 1 }));
              continue;
            }

            const status =
              row.Status === "Recebido"
                ? "pago"
                : row.Status === "Atrasado"
                  ? "atrasado"
                  : "em_aberto";
            const dataVencimento = parseData(row["Data Vencimento"]);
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
              tipo: "Receita",
              descricao: row["Descrição"] || "",
              cliente_id: cliente?.id || null,
              cliente_nome: cliente?.nome_razao || null,
              oportunidade_id: oportunidade?.id || null,
              oportunidade_nome: oportunidade?.nome || null,
              projeto_id: projeto?.id || null,
              projeto_nome: projeto?.nome || null,
              categoria_id: categoria?.id || null,
              categoria_nome: categoria?.nome || null,
              conta_id: conta.id,
              conta_nome: conta.nome,
              valor: valorParsed,
              data_vencimento: dataVencimento,
              data: dataVencimento,
              status: status,
              data_pagamento: dataPagamento,
              observacoes: row["Observações"] || null,
            });

            setImportacao((prev) => ({ ...prev, processados: index + 1 }));
          } catch (err) {
            erros++;
            setImportacao((prev) => ({ ...prev, processados: index + 1, erros: prev.erros + 1 }));
          }
        }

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
          alert(
            `Importação concluída!\n${importadas} receitas importadas\n${duplicadas} duplicadas ignoradas\n${erros} erros`
          );
          onReload();
        }, 500);
      } catch {
        setImportacao({ ativo: false, total: 0, processados: 0, erros: 0 });
        alert("Erro ao processar arquivo Excel");
      } finally {
        e.target.value = "";
      }
    };
    reader.readAsBinaryString(file);
  };

  // Filtro extraído p/ lib/filtros-transacao (testado, inclui período).
  const receitasFiltradas = useMemo(
    () => filtrarTransacoes(transacoesIniciais, filtros, { tipo: "receita" }),
    [transacoesIniciais, filtros]
  );

  // Paginação
  const totalPaginas = Math.ceil(receitasFiltradas.length / itensPorPagina);

  // Página atual fora do intervalo (filtro encolheu a lista) → tabela vazia
  // com contador cheio. Volta pra página 1.
  React.useEffect(() => {
    if (paginaAtual > 1 && paginaAtual > Math.max(1, totalPaginas)) {
      setPaginaAtual(1);
    }
  }, [paginaAtual, totalPaginas]);

  const indiceInicio = (paginaAtual - 1) * itensPorPagina;
  const indiceFim = indiceInicio + itensPorPagina;

  const receitas = useMemo(() => {
    const sorted = [...receitasFiltradas].sort((a, b) => {
      let aVal, bVal;

      if (
        sortConfig.field === "data_vencimento" ||
        sortConfig.field === "data_pagamento" ||
        sortConfig.field === "created_date"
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

    return sorted.slice(indiceInicio, indiceFim);
  }, [receitasFiltradas, sortConfig, indiceInicio, indiceFim]);

  const handleBaixarEmLote = async () => {
    if (itensSelecionados.length === 0) {
      alert("Selecione pelo menos uma receita");
      return;
    }

    // Só a transação (status + data de hoje): o banco (0155) lança no extrato.
    // Parcelada (JSON de parcelas) e já recebida ficam de fora.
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
      resumoBaixaEmLote(
        { baixadas, parceladas: parceladas.length, jaPagas: jaPagas.length, falhas },
        { itens: "receita(s)", baixadasRotulo: "recebida(s)", pagasRotulo: "recebida(s)" }
      )
    );
    setItensSelecionados([]);
    onReload();
  };

  const handleExcluirEmLote = async () => {
    if (itensSelecionados.length === 0) {
      alert("Selecione pelo menos uma receita");
      return;
    }

    if (!confirm(`Excluir ${itensSelecionados.length} receitas selecionadas?`)) return;

    setImportacao({ ativo: true, total: itensSelecionados.length, processados: 0, erros: 0 });

    let excluidas = 0;
    let erros = 0;
    // conciliada com o extrato do banco: o banco recusa (0155) — não adianta repetir
    let recusadasConciliadas = 0;

    // Processar em lotes de 50
    const idsComErro = [];
    const LOTE_SIZE = 50;
    for (let i = 0; i < itensSelecionados.length; i += LOTE_SIZE) {
      const lote = itensSelecionados.slice(i, i + LOTE_SIZE);

      for (const id of lote) {
        let tentativas = 0;
        let sucesso = false;

        while (tentativas < 3 && !sucesso) {
          try {
            await sigo.entities.TransacaoFinanceira.delete(id);
            excluidas++;
            sucesso = true;
          } catch (error) {
            tentativas++;
            if (ehErroConciliacao(error)) {
              idsComErro.push(id);
              erros++;
              recusadasConciliadas++;
              break;
            }
            if (tentativas < 3) {
              await new Promise((resolve) => setTimeout(resolve, 1000));
            } else {
              console.error(`Erro ao excluir receita ${id}:`, error);
              idsComErro.push(id);
              erros++;
            }
          }
        }

        setImportacao((prev) => ({
          ...prev,
          processados: i + lote.indexOf(id) + 1,
          erros: idsComErro.length,
        }));
        await new Promise((resolve) => setTimeout(resolve, 100));
      }

      // Delay maior entre lotes
      if (i + LOTE_SIZE < itensSelecionados.length) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
    }

    setTimeout(() => {
      setImportacao({ ativo: false, total: 0, processados: 0, erros: 0 });
      setItensSelecionados([]);

      if (recusadasConciliadas > 0) {
        alert(
          `Exclusão concluída!\n${excluidas} receitas excluídas\n${erros} erros\n\n${recusadasConciliadas} está(ão) conciliada(s) com o extrato do banco: desfaça a conciliação antes de excluir.`
        );
      } else if (erros > 0) {
        alert(
          `Exclusão concluída!\n${excluidas} receitas excluídas\n${erros} erros\n\nDica: Tente excluir os itens restantes novamente.`
        );
      } else {
        alert(`Exclusão concluída!\n${excluidas} receitas excluídas com sucesso!`);
      }
      onReload();
    }, 500);
  };

  const handleOpen = (item = null) => {
    setLeitura(null);
    if (item) {
      setForm({
        conta_id: item.conta_id || "",
        categoria_id: item.categoria_id || "",
        projeto_id: item.projeto_id || filtroProjetoInicial || "",
        oportunidade_id: item.oportunidade_id || "",
        cliente_id: item.cliente_id || "",
        cliente_nome: item.cliente_nome || "",
        ...centroCustoDoItem(item),
        valor: item.valor?.toString() || "",
        data_competencia: item.data || new Date().toLocaleDateString("en-CA"),
        data_vencimento: item.data_vencimento || "",
        data_pagamento: item.data_pagamento || "",
        descricao: item.descricao || "",
        status: item.status || "em_aberto",
        forma_pagamento: item.forma_pagamento || "",
        observacoes: item.observacoes || "",
      });
      setSelectedItem(item);
      // Edição grava UM registro (update): zera o parcelamento que sobrou de
      // outro formulário — com parcelas no estado, salvar CRIAVA novas
      // transações em vez de atualizar esta (vale também p/ "Parcela N/T").
      setNumeroParcelas(1);
      setParcelas([]);
      // Anexos e tipo DESTA receita (antes ficavam os do registro anterior e
      // o salvar gravava anexos de uma receita na outra / apagava os dela).
      setAnexos(anexosDaReceita(item));
      setTipoReceita(item.tipo_receita || "servico");
    } else {
      setForm({
        conta_id: contas[0]?.id || "",
        categoria_id: "",
        projeto_id: filtroProjetoInicial || "",
        oportunidade_id: "",
        cliente_id: "",
        cliente_nome: "",
        centro_custo_id: "",
        centro_custo_nome: "",
        valor: "",
        data_competencia: new Date().toLocaleDateString("en-CA"),
        data_vencimento: "",
        data_pagamento: "",
        descricao: "",
        status: "em_aberto",
        forma_pagamento: "",
        observacoes: "",
      });
      // Reset parcelas/anexos no Novo (evita lixo do registro anterior)
      setNumeroParcelas(1);
      setParcelas([]);
      setAnexos([]);
      setTipoReceita("servico");
      setSelectedItem(null);
    }
    setShowModal(true);
  };

  const handleSave = async () => {
    // Validação: campos obrigatórios para o backend gravar corretamente.
    // Antes só checava valor — perdia descricao/conta/vencimento silenciosamente.
    if (!form.valor || parseFloat(form.valor) <= 0) {
      alert("Informe um valor válido.");
      return;
    }
    if (!form.conta_id) {
      alert("Selecione uma conta financeira.");
      return;
    }
    if (!form.data_vencimento) {
      alert("Informe a data de vencimento.");
      return;
    }
    if (!form.descricao || !form.descricao.trim()) {
      alert("Informe a descrição.");
      return;
    }

    setSaving(true);
    // Um id só para os dois campos. O projeto da página só completa a receita NOVA: ao editar, o
    // campo já abre preenchido e "Nenhum" é escolha do usuário (antes ficava o id sem o nome).
    const projetoId = form.projeto_id || (selectedItem ? null : filtroProjetoInicial) || null;
    const cliente = clientes.find((c) => c.id === form.cliente_id);

    const dataBase = {
      empresa_id: empresaAtiva.id,
      tipo: "receita",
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
      cliente_id: form.cliente_id || null,
      cliente_nome: form.cliente_nome || cliente?.nome_razao || null,
      // vale para criar, editar e cada parcela (todas partem de dataBase)
      ...centroCustoParaGravar(form),
      valor: parseFloat(form.valor) || 0,
      data_vencimento: form.data_vencimento,
      data: form.data_competencia || form.data_vencimento,
      data_pagamento: form.data_pagamento || null,
      descricao: form.descricao,
      status: form.status,
      forma_pagamento: form.forma_pagamento || null,
      tipo_receita: tipoReceita,
      anexos: JSON.stringify(anexos),
      observacoes: form.observacoes || null,
    };

    try {
      // Parcelar só na criação: na edição, criaria N receitas novas e deixaria
      // a original intacta (valor a receber em dobro)
      if (!selectedItem && numeroParcelas > 1 && parcelas.length > 0) {
        // Criar uma transação para cada parcela
        for (const parcela of parcelas) {
          await sigo.entities.TransacaoFinanceira.create({
            ...dataBase,
            valor: parcela.valor,
            data_vencimento: parcela.data_vencimento,
            status: parcela.status,
            // parcela já recebida: a data DELA é a do extrato (0155); antes ia a
            // data do formulário. Em aberto: sem data de recebimento.
            data_pagamento: isStatusPago(parcela.status)
              ? parcela.data_pagamento || dataBase.data_pagamento || hojeLocalISO()
              : null,
            descricao: `${form.descricao} - Parcela ${parcela.numero}/${parcelas.length}`,
          });
        }
      } else {
        if (selectedItem) {
          await sigo.entities.TransacaoFinanceira.update(selectedItem.id, dataBase);
        } else {
          await sigo.entities.TransacaoFinanceira.create(dataBase);
        }
      }

      // Reset só se gravou com sucesso
      setShowModal(false);
      setNumeroParcelas(1);
      setParcelas([]);
      setAnexos([]);
      setTipoReceita("servico");
      onReload();
    } catch (err) {
      console.error("[ReceitasTab] erro ao salvar:", err);
      alert("❌ Erro ao salvar receita: " + (err?.message || "desconhecido"));
      // NÃO fechar o modal — usuário pode corrigir e tentar de novo
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id) => {
    if (!confirm("Excluir esta receita?")) return;
    try {
      // Só a transação: o banco (0155) retira a linha do extrato na mesma
      // gravação (a tela não apaga mais extrato) e recusa se estiver conciliada.
      await sigo.entities.TransacaoFinanceira.delete(id);
      onReload();
    } catch (err) {
      console.error("[ReceitasTab] erro ao excluir:", err);
      if (ehErroConciliacao(err)) {
        alert(
          "❌ Esta receita está conciliada com o extrato do banco e não pode ser excluída.\n\nDesfaça a conciliação (Conciliação Bancária) antes de excluir."
        );
        return;
      }
      alert("❌ Erro ao excluir: " + (err?.message || "desconhecido"));
      // Não chama onReload se falhou — registro continua na lista
    }
  };

  // Set de ids sendo togglados — bloqueia clique duplo que criava 2 ExtratoBancario.
  // useState ficaria mais idiomático mas como precisamos de Set mutável referenciável
  // entre cliques rápidos, usamos useRef através de um state-set.
  // `opcoes.pagar` explícito + `opcoes.dataPagamento` = data do recebimento
  // informada pelo usuário (antes era sempre "hoje").
  // Grava SÓ a transação: o banco (0155) lança/retira a linha do extrato na
  // mesma gravação. Estorno de receita conciliada com o extrato do banco: o
  // banco recusa, então pergunta, desfaz a conciliação (0156) e só depois estorna.
  const handleToggleStatus = async (item, opcoes = {}) => {
    if (togglingIds.has(item.id)) return; // já está em processamento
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
      console.error("[ReceitasTab] erro toggle status:", err);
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

  return (
    <div className="space-y-4">
      {/* Barra de Progresso */}
      <BarraProgressoImportacao
        ativo={importacao.ativo}
        total={importacao.total}
        processados={importacao.processados}
        erros={importacao.erros}
        titulo="Importando receitas..."
      />

      {/* Cards de Resumo */}
      <CardsResumo transacoes={receitasFiltradas} tipo="receitas" />

      {/* Filtros */}
      <FiltroRapido
        filtros={filtros}
        onFiltrosChange={setFiltros}
        categorias={categorias.filter((c) => c.tipo === "Receita")}
        projetos={projetos}
        contas={contas}
        tipo="receitas"
      />

      <div className="flex justify-between items-center">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-3">
            <h2 className="text-xl font-semibold text-slate-800">
              Receitas ({receitasFiltradas.length})
            </h2>
          </div>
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
          <SortButton
            sortOptions={[
              { label: "Data Vencimento", value: "data_vencimento", defaultDirection: "desc" },
              { label: "Data Pagamento", value: "data_pagamento", defaultDirection: "desc" },
              { label: "Valor", value: "valor", defaultDirection: "desc" },
              { label: "Descrição", value: "descricao", defaultDirection: "asc" },
              { label: "Cliente", value: "cliente_nome", defaultDirection: "asc" },
            ]}
            currentSort={sortConfig}
            onSortChange={setSortConfig}
          />
          <Button onClick={() => handleOpen()} className="gap-2 bg-green-600 hover:bg-green-700">
            <Plus className="w-4 h-4" />
            Nova Receita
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
              <DropdownMenuItem onClick={() => document.getElementById("importar-excel").click()}>
                <Upload className="w-4 h-4 mr-2" />
                Importar Excel
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => document.getElementById("importar-xml-receitas")?.click()}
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
        </div>
      </div>
      <input
        type="file"
        id="importar-excel"
        accept=".xlsx,.xls"
        onChange={handleImportarExcel}
        className="hidden"
      />
      <input
        type="file"
        id="importar-xml-receitas"
        accept=".xml"
        onChange={handleImportarXML}
        className="hidden"
      />

      <div className="border rounded-lg overflow-x-auto">
        <table className="w-full min-w-[1000px]">
          <thead className="bg-slate-100 border-b group">
            <tr>
              <th className="w-12 px-4 py-3">
                <Checkbox
                  checked={itensSelecionados.length === receitas.length && receitas.length > 0}
                  onCheckedChange={(checked) => {
                    if (checked) {
                      setItensSelecionados(receitas.map((r) => r.id));
                    } else {
                      setItensSelecionados([]);
                    }
                  }}
                />
              </th>
              <SortableTableHeader
                field="descricao"
                label="Descrição"
                currentSort={sortConfig}
                onSortChange={setSortConfig}
              />
              <SortableTableHeader
                field="cliente_nome"
                label="Cliente"
                currentSort={sortConfig}
                onSortChange={setSortConfig}
              />
              <SortableTableHeader
                field="categoria_nome"
                label="Categoria"
                currentSort={sortConfig}
                onSortChange={setSortConfig}
              />
              <SortableTableHeader
                field="data_vencimento"
                label="Vencimento"
                currentSort={sortConfig}
                onSortChange={setSortConfig}
              />
              <SortableTableHeader
                field="valor"
                label="Valor"
                currentSort={sortConfig}
                onSortChange={setSortConfig}
                align="right"
              />
              <SortableTableHeader
                field="status"
                label="Status"
                currentSort={sortConfig}
                onSortChange={setSortConfig}
              />
              <th className="text-center px-4 py-3 text-sm font-semibold text-slate-700">Ações</th>
            </tr>
          </thead>
          <tbody>
            {receitas.length === 0 ? (
              <tr>
                <td colSpan="8" className="px-4 py-8 text-center text-slate-500">
                  Nenhuma receita encontrada
                </td>
              </tr>
            ) : (
              receitas.map((r) => (
                <tr
                  key={r.id}
                  className="border-b hover:bg-slate-50 cursor-pointer"
                  onClick={() => {
                    setReceitaDetalhes(r);
                    setShowDetalhes(true);
                  }}
                >
                  <td className="px-4 py-3">
                    <Checkbox
                      checked={itensSelecionados.includes(r.id)}
                      onCheckedChange={(checked, event) => {
                        // Seleção em lote com Shift
                        if (event?.nativeEvent?.shiftKey && ultimoItemClicado) {
                          const todasReceitas = [...receitasFiltradas].sort((a, b) => {
                            let aVal, bVal;
                            if (
                              sortConfig.field === "data_vencimento" ||
                              sortConfig.field === "data_pagamento" ||
                              sortConfig.field === "created_date"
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
                          const indiceUltimo = todasReceitas.findIndex(
                            (item) => item.id === ultimoItemClicado
                          );
                          const indiceAtual = todasReceitas.findIndex((item) => item.id === r.id);
                          const inicio = Math.min(indiceUltimo, indiceAtual);
                          const fim = Math.max(indiceUltimo, indiceAtual);
                          const idsNoIntervalo = todasReceitas
                            .slice(inicio, fim + 1)
                            .map((item) => item.id);
                          setItensSelecionados([
                            ...new Set([...itensSelecionados, ...idsNoIntervalo]),
                          ]);
                        } else {
                          if (checked) {
                            setItensSelecionados([...itensSelecionados, r.id]);
                          } else {
                            setItensSelecionados(itensSelecionados.filter((id) => id !== r.id));
                          }
                        }
                        setUltimoItemClicado(r.id);
                      }}
                    />
                  </td>
                  <td className="px-4 py-3 text-sm">{r.descricao || "-"}</td>
                  <td className="px-4 py-3 text-sm">{r.cliente_nome || "-"}</td>
                  <td className="px-4 py-3 text-sm">
                    {r.categoria_nome && (
                      <Badge variant="outline" className="text-xs">
                        {r.categoria_nome}
                      </Badge>
                    )}
                  </td>
                  <td className="px-4 py-3 text-sm">
                    {r.data_vencimento
                      ? new Date(r.data_vencimento).toLocaleDateString("pt-BR")
                      : "-"}
                  </td>
                  <td className="px-4 py-3 text-sm font-semibold text-green-600">
                    {formatCurrency(r.valor)}
                  </td>
                  <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                    <Badge
                      className={
                        isStatusPago(r.status)
                          ? "bg-green-100 text-green-700 cursor-pointer"
                          : "bg-blue-100 text-blue-700 cursor-pointer"
                      }
                      onClick={(e) => {
                        e.stopPropagation();
                        handleToggleStatus(r);
                      }}
                    >
                      {/* "Realizado" (legado) também é recebido */}
                      {isStatusPago(r.status) ? "Recebido" : "Em aberto"}
                    </Badge>
                  </td>
                  <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                    <div className="flex justify-center gap-1">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        onClick={() => handleOpen(r)}
                      >
                        <Edit className="w-4 h-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        onClick={() => handleDelete(r.id)}
                      >
                        <Trash2 className="w-4 h-4 text-red-500" />
                      </Button>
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
        <div className="flex items-center justify-between px-4 py-3 border rounded-lg bg-white">
          <div className="text-sm text-slate-600">
            Mostrando {indiceInicio + 1} a {Math.min(indiceFim, receitasFiltradas.length)} de{" "}
            {receitasFiltradas.length} receitas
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

      <Sheet open={showModal} onOpenChange={setShowModal}>
        <SheetContent
          side="right"
          className="h-full overflow-y-auto p-0 flex flex-col lg:!inset-[auto_0_0_256px] lg:!w-[calc(100%-256px)] lg:!max-w-none"
          data-fullscreen-modal
        >
          <SheetHeader>
            <SheetTitle>{selectedItem ? "Editar Receita" : "Nova Receita"}</SheetTitle>
            <p className="text-sm text-slate-500">Registre uma nova receita do sistema</p>
          </SheetHeader>

          {/* LER DOCUMENTO — só na receita nova; preenche para conferir, não salva */}
          {!selectedItem && (
            <div className="my-4 space-y-2">
              <LerDocumentoButton
                tipo="receita"
                onLido={aplicarDocumentoLido}
                disabled={saving}
                className="w-full border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100"
              />
              <ConferirLeitura duvidosos={leitura?.duvidosos} avisos={leitura?.avisos} />
            </div>
          )}

          <div className="space-y-6 py-4">
            <div>
              <h3 className="text-xs font-semibold text-slate-500 uppercase mb-4">
                Informações da Receita
              </h3>

              <div className="space-y-4">
                <div>
                  <Label>Descrição *</Label>
                  <Input
                    value={form.descricao}
                    onChange={(e) => setForm({ ...form, descricao: e.target.value })}
                    placeholder="Ex: Pagamento da obra X"
                    className="mt-1.5"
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
                    />
                  </div>
                  <div>
                    <Label>Conta *</Label>
                    <Select
                      value={form.conta_id}
                      onValueChange={(v) => setForm({ ...form, conta_id: v })}
                    >
                      <SelectTrigger className="mt-1.5">
                        <SelectValue placeholder="Digite para buscar conta..." />
                      </SelectTrigger>
                      <SelectContent>
                        {comContaGravada(contas, selectedItem).map((c) => (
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
                    <EntityCombobox
                      className="mt-1.5"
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
                        className="bg-green-600 hover:bg-green-700 shrink-0"
                        onClick={() => setShowNovoCentroCusto(true)}
                      >
                        <Plus className="w-4 h-4" />
                      </Button>
                    </div>
                  </div>
                </div>

                <div>
                  <Label>Cliente</Label>
                  <div className="flex gap-2 mt-1.5">
                    <EntityCombobox
                      items={clientesOrdenados}
                      value={form.cliente_id}
                      onValueChange={(id, c) =>
                        setForm({
                          ...form,
                          cliente_id: id || null,
                          cliente_nome: c?.nome_razao || null,
                        })
                      }
                      getLabel={(c) => c.nome_razao}
                      getSearchText={(c) => c.documento}
                      renderItem={(c) => (
                        <div className="flex flex-col">
                          <span className="font-medium">{c.nome_razao}</span>
                          {c.documento && (
                            <span className="text-xs text-slate-500">{c.documento}</span>
                          )}
                        </div>
                      )}
                      placeholder="Selecione o cliente"
                      searchPlaceholder="Buscar cliente..."
                      emptyText="Nenhum cliente encontrado"
                      contentClassName="w-[400px]"
                    />
                    <Button
                      size="icon"
                      className="bg-green-600 hover:bg-green-700 shrink-0"
                      onClick={() => {
                        setDadosNovoCliente(null);
                        setShowNovoCliente(true);
                      }}
                    >
                      <Plus className="w-4 h-4" />
                    </Button>
                  </div>
                  {!form.cliente_id && (
                    <PessoaNaoCadastrada
                      rotulo="Cliente"
                      pessoa={leitura?.pessoaSugerida}
                      onCadastrar={() => {
                        setDadosNovoCliente(
                          dadosIniciaisCadastro(leitura.pessoaSugerida, "documento")
                        );
                        setShowNovoCliente(true);
                      }}
                    />
                  )}
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <Label>Oportunidade</Label>
                    <Select
                      value={form.oportunidade_id || "__none__"}
                      onValueChange={(v) =>
                        setForm({ ...form, oportunidade_id: v === "__none__" ? null : v })
                      }
                    >
                      <SelectTrigger className="mt-1.5">
                        <SelectValue placeholder="Selecione..." />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none__">Nenhuma</SelectItem>
                        {oportunidades.map((o) => (
                          <SelectItem key={o.id} value={o.id}>
                            {o.nome}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label>Projeto</Label>
                    <Select
                      value={form.projeto_id || "__none__"}
                      onValueChange={(v) =>
                        setForm({ ...form, projeto_id: v === "__none__" ? null : v })
                      }
                    >
                      <SelectTrigger className="mt-1.5">
                        <SelectValue placeholder="Selecione..." />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none__">Nenhum</SelectItem>
                        {projetos.map((p) => (
                          <SelectItem key={p.id} value={p.id}>
                            {p.nome}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-4">
                  <div>
                    <Label>Data de Competência</Label>
                    <Input
                      type="date"
                      value={form.data_competencia || ""}
                      onChange={(e) => setForm({ ...form, data_competencia: e.target.value })}
                      className="mt-1.5"
                    />
                  </div>
                  <div>
                    <Label>Data de Vencimento *</Label>
                    <Input
                      type="date"
                      value={form.data_vencimento}
                      onChange={(e) => setForm({ ...form, data_vencimento: e.target.value })}
                      className="mt-1.5"
                    />
                  </div>
                  <div>
                    <Label>Data de Recebimento</Label>
                    <Input
                      type="date"
                      value={form.data_pagamento || ""}
                      onChange={(e) => setForm({ ...form, data_pagamento: e.target.value })}
                      className="mt-1.5"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <Label>Status *</Label>
                    <Select
                      value={form.status}
                      onValueChange={(v) => setForm({ ...form, status: v })}
                    >
                      <SelectTrigger className="mt-1.5">
                        <SelectValue placeholder="Selecione..." />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="em_aberto">Pendente</SelectItem>
                        <SelectItem value="pago">Recebido</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label>Forma de Recebimento</Label>
                    <Select
                      value={form.forma_pagamento || "__none__"}
                      onValueChange={(v) =>
                        setForm({ ...form, forma_pagamento: v === "__none__" ? null : v })
                      }
                    >
                      <SelectTrigger className="mt-1.5">
                        <SelectValue placeholder="Selecione..." />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none__">Nenhuma</SelectItem>
                        <SelectItem value="dinheiro">Dinheiro</SelectItem>
                        <SelectItem value="pix">PIX</SelectItem>
                        <SelectItem value="transferencia">Transferência</SelectItem>
                        <SelectItem value="boleto">Boleto</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <Label>Tipo de Receita</Label>
                    <Select value={tipoReceita} onValueChange={setTipoReceita}>
                      <SelectTrigger className="mt-1.5">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="servico">Serviço</SelectItem>
                        <SelectItem value="material">Material (Entrada Estoque)</SelectItem>
                        <SelectItem value="outros">Outros</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label>Número de Parcelas</Label>
                    <Input
                      type="number"
                      value={numeroParcelas}
                      onChange={(e) => handleNumeroParcelasChange(parseInt(e.target.value) || 1)}
                      min="1"
                      disabled={!!selectedItem}
                      title={selectedItem ? "Parcelamento só ao criar a receita" : undefined}
                      className="mt-1.5"
                    />
                  </div>
                </div>

                {numeroParcelas > 1 && parcelas.length > 0 && (
                  <div className="border rounded-lg p-4 bg-slate-50 space-y-3">
                    <div className="flex items-center justify-between mb-3">
                      <Label className="text-sm font-semibold">Gerenciar Parcelas</Label>
                      <div className="flex items-center gap-4 text-xs">
                        <span className="flex items-center gap-1 text-green-600">
                          <CheckCircle2 className="w-3 h-3" />
                          {parcelas.filter((p) => p.status === "pago").length} Recebidas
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
                            parcela.status === "pago"
                              ? "bg-green-50 border-green-200"
                              : "bg-white border-slate-200 hover:border-slate-300"
                          }`}
                        >
                          <div className="col-span-2 flex items-center">
                            <div className="flex flex-col">
                              <Label className="text-xs text-slate-500 mb-1">Parcela</Label>
                              <div className="flex items-center gap-2">
                                {parcela.status === "pago" ? (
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
                                const novasParcelas = [...parcelas];
                                novasParcelas[index].data_vencimento = e.target.value;
                                setParcelas(novasParcelas);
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
                                const novasParcelas = [...parcelas];
                                novasParcelas[index].valor = parseFloat(e.target.value) || 0;
                                setParcelas(novasParcelas);
                              }}
                              className="h-9 text-sm mt-1"
                              step="0.01"
                            />
                          </div>
                          <div className="col-span-3">
                            <Label className="text-xs text-slate-500">Data Recebimento</Label>
                            <Input
                              type="date"
                              value={parcela.data_pagamento || ""}
                              onChange={(e) => {
                                const novasParcelas = [...parcelas];
                                novasParcelas[index].data_pagamento = e.target.value;
                                setParcelas(novasParcelas);
                              }}
                              className="h-9 text-sm mt-1"
                              disabled={parcela.status !== "pago"}
                            />
                          </div>
                          <div className="col-span-2">
                            <Label className="text-xs text-slate-500">Status</Label>
                            <Select
                              value={parcela.status}
                              onValueChange={(v) => {
                                const novasParcelas = [...parcelas];
                                novasParcelas[index].status = v;
                                if (v === "pago" && !novasParcelas[index].data_pagamento) {
                                  novasParcelas[index].data_pagamento = new Date()
                                    .toISOString()
                                    .split("T")[0];
                                }
                                setParcelas(novasParcelas);
                              }}
                            >
                              <SelectTrigger className="h-9 text-sm mt-1">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="em_aberto">
                                  <div className="flex items-center gap-2">
                                    <Clock className="w-3 h-3 text-orange-500" />
                                    Pendente
                                  </div>
                                </SelectItem>
                                <SelectItem value="pago">
                                  <div className="flex items-center gap-2">
                                    <CheckCircle2 className="w-3 h-3 text-green-600" />
                                    Recebido
                                  </div>
                                </SelectItem>
                              </SelectContent>
                            </Select>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div>
                  <Label>Anexos (Recibo, NF, Comprovante)</Label>
                  <div className="mt-1.5 space-y-2">
                    <div className="border-2 border-dashed rounded-lg p-4 text-center">
                      <input
                        type="file"
                        multiple
                        accept=".pdf,.jpg,.jpeg,.png,.xml"
                        onChange={handleAnexoUpload}
                        className="hidden"
                        id="anexo-upload"
                      />
                      <label htmlFor="anexo-upload" className="cursor-pointer">
                        <Upload className="w-8 h-8 mx-auto text-slate-400 mb-2" />
                        <p className="text-sm text-slate-600">Clique para anexar arquivos</p>
                        <p className="text-xs text-slate-400">PDF, XML, JPG, PNG</p>
                      </label>
                    </div>
                    {anexos.length > 0 && (
                      <div className="space-y-1">
                        {anexos.map((anexo, index) => (
                          <div
                            key={index}
                            className="flex items-center justify-between p-2 bg-slate-50 rounded"
                          >
                            <div className="flex items-center gap-2">
                              <FileText className="w-4 h-4 text-slate-400" />
                              <span className="text-sm text-slate-700">{anexo.nome}</span>
                            </div>
                            <div className="flex gap-1">
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => {
                                  setAnexoSelecionado(anexo);
                                  setShowAnexoViewer(true);
                                }}
                              >
                                <Eye className="w-4 h-4" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => handleRemoverAnexo(index)}
                              >
                                <Trash2 className="w-4 h-4 text-red-500" />
                              </Button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div>
                  <Label>Observação</Label>
                  <Textarea
                    placeholder="Observações adicionais..."
                    className="mt-1.5"
                    rows={3}
                    value={form.observacoes || ""}
                    onChange={(e) => setForm({ ...form, observacoes: e.target.value })}
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-3 border-t pt-4">
            <Button
              variant="outline"
              onClick={() => {
                // Reset completo no Cancelar: antes só fechava o modal e
                // estados auxiliares (anexos, parcelas, selectedItem)
                // persistiam — podia vazar pra outro fluxo se o usuário
                // abrir Novo logo em seguida e algo lesse esse estado
                // antes do handleOpen reescrever.
                setShowModal(false);
                setSelectedItem(null);
                setAnexos([]);
                setParcelas([]);
                setNumeroParcelas(1);
              }}
              disabled={saving}
            >
              Cancelar
            </Button>
            <Button
              onClick={handleSave}
              disabled={
                saving ||
                !form.valor ||
                !form.conta_id ||
                !form.data_vencimento ||
                !form.descricao?.trim()
              }
              className="bg-green-600 hover:bg-green-700"
            >
              {saving ? "Salvando..." : "Salvar"}
            </Button>
          </div>
        </SheetContent>
      </Sheet>

      {/* Modal Novo Cliente - via portal para z-index correto */}
      {showNovoCliente &&
        createPortal(
          <NovoClienteModal
            open={showNovoCliente}
            onOpenChange={setShowNovoCliente}
            empresaAtiva={empresaAtiva}
            dadosIniciais={dadosNovoCliente}
            onClienteCriado={(cliente) => {
              setClientesLocais((prev) => [...prev, cliente]);
              setLeitura((prev) => (prev ? { ...prev, pessoaSugerida: null } : prev));
              setForm((prev) => ({
                ...prev,
                cliente_id: cliente.id,
                cliente_nome: cliente.nome_razao,
              }));
              onReload();
            }}
          />,
          document.body
        )}

      {/* Modal Novo Centro de Custo */}
      <Sheet open={showNovoCentroCusto} onOpenChange={setShowNovoCentroCusto}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>Novo Centro de Custo</SheetTitle>
          </SheetHeader>
          <div className="space-y-4 py-4">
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
                onChange={(e) => setNovoCentroCusto({ ...novoCentroCusto, codigo: e.target.value })}
                placeholder="Código do centro"
                className="mt-1.5"
              />
            </div>
          </div>
          <div className="flex justify-end gap-3">
            <Button variant="outline" onClick={() => setShowNovoCentroCusto(false)}>
              Cancelar
            </Button>
            <Button onClick={handleSalvarCentroCusto} disabled={!novoCentroCusto.nome}>
              Salvar Centro de Custo
            </Button>
          </div>
        </SheetContent>
      </Sheet>

      <AnexoViewer
        anexo={anexoSelecionado}
        open={showAnexoViewer}
        onOpenChange={setShowAnexoViewer}
      />

      <DetalheReceitaModal
        open={showDetalhes}
        onOpenChange={setShowDetalhes}
        receita={receitaDetalhes}
        podeEditar={true}
        empresaAtiva={empresaAtiva}
        onEditar={(r) => {
          setShowDetalhes(false);
          handleOpen(r);
        }}
        onBaixar={handleToggleStatus}
      />
    </div>
  );
}

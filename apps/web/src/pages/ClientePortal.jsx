import React, { useState, useEffect } from "react";
import { sigo, supabase } from "@/api/sigoClient";
import { safeParseJSON } from "@/lib/json-utils";
import { ehBase44, refDoUpload } from "@/lib/anexo-ref";
import { baixarAnexo, baixarUrlPronta } from "@/lib/baixar-anexo";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Calendar,
  DollarSign,
  Building2,
  AlertCircle,
  LayoutDashboard,
  FileText,
  MessageSquare,
  Folder,
  StickyNote,
  BookOpen,
  LogOut,
  Upload,
  Eye,
  Download,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import RelatorioObra from "@/components/cliente/RelatorioObra";
import ImgPortal, { LogoEmpresa } from "@/components/cliente/ImgPortal";
import AnexoViewer from "@/components/shared/AnexoViewer";
import { dataPorExtenso } from "@/lib/data-calendario";

export default function ClientePortal() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tokenData, setTokenData] = useState(null);
  const [oportunidade, setOportunidade] = useState(null);
  const [empresa, setEmpresa] = useState(null);
  const [orcamentoItens, setOrcamentoItens] = useState([]);
  const [cronogramaEtapas, setCronogramaEtapas] = useState([]);
  const [abasLiberadas, setAbasLiberadas] = useState({ orcamento: false, obra: false });
  const [activeTab, setActiveTab] = useState("obra");
  const [arquivos, setArquivos] = useState([]);
  const [anotacoes, setAnotacoes] = useState([]);
  const [novaAnotacao, setNovaAnotacao] = useState("");
  const [uploadingFile, setUploadingFile] = useState(false);
  const [diarios, setDiarios] = useState([]);
  const [showBanner, setShowBanner] = useState(true);
  const [anexoVisualizacao, setAnexoVisualizacao] = useState(null);
  // Credencial do portal para as ESCRITAS (token magic-link OU portal_token de
  // login). null = modo preview (admin logado escreve direto).
  const [credencial, setCredencial] = useState(null);

  useEffect(() => {
    loadData();
  }, []);

  const loadData = async () => {
    setLoading(true);
    try {
      const urlParams = new URLSearchParams(window.location.hash.split("?")[1]);
      const token = urlParams.get("token");

      // MODO 1: Preview interno — o admin logado vê "como o cliente vê". Lê
      // direto das entidades; sob RLS isso funciona porque o admin tem sessão
      // da própria empresa (não é usuário externo).
      if (token && token.startsWith("preview_")) {
        await carregarPreviewDireto(token.replace("preview_", ""));
        return;
      }

      // MODO 2 (link) e MODO 3 (login do cliente): usuário EXTERNO = `anon`.
      // Tudo passa pela Edge Function service-role, que valida a credencial e
      // devolve só o escopo permitido.
      let payload;
      if (token) {
        payload = { token };
        setCredencial({ token });
        setShowBanner(true);
      } else {
        const customAuth = sessionStorage.getItem("custom_auth");
        const userData = customAuth ? safeParseJSON(customAuth, {}) : null;
        if (!userData || userData.perfil !== "Cliente" || !userData.portal_token) {
          setError("Você precisa fazer login para acessar o portal.");
          setLoading(false);
          return;
        }
        payload = { portal_token: userData.portal_token };
        setCredencial({ portal_token: userData.portal_token });
        setShowBanner(false);
      }

      const { data } = await sigo.functions.invoke("portalClienteDados", payload);
      if (!data?.success) {
        setError(data?.error || "Link inválido ou expirado.");
        setLoading(false);
        return;
      }

      setTokenData({
        empresa_id: data.empresa?.id,
        oportunidade_id: data.oportunidade?.id,
        email_cliente: data.email_cliente,
      });
      setEmpresa(data.empresa);
      setOportunidade(data.oportunidade);
      setAbasLiberadas(data.abas_liberadas || { orcamento: false, obra: false });
      setOrcamentoItens(data.orcamento_itens || []);
      setCronogramaEtapas(data.cronograma_etapas || []);
      setArquivos(data.arquivos || []);
      setAnotacoes(data.anotacoes || []);
      setDiarios(data.diarios || []);
    } catch (error) {
      console.error("Erro ao carregar dados:", error);
      setError("Erro ao carregar informações. Tente novamente mais tarde.");
    } finally {
      setLoading(false);
    }
  };

  // Preview interno (admin) — leitura direta das entidades (RLS-safe via sessão
  // do admin). Mantém o comportamento "sem restrições" da visualização interna.
  const carregarPreviewDireto = async (projetoId) => {
    const projetos = await sigo.entities.Projeto.filter({ id: projetoId });
    let empresaId;
    if (projetos.length === 0) {
      const ops = await sigo.entities.Oportunidade.filter({ id: projetoId });
      if (ops.length === 0) {
        setError("Projeto não encontrado.");
        return;
      }
      empresaId = ops[0].empresa_id;
    } else {
      empresaId = projetos[0].empresa_id;
    }

    const clienteInfo = {
      empresa_id: empresaId,
      oportunidade_id: projetoId,
      email_cliente: "preview@sistema.com",
    };
    setAbasLiberadas({ orcamento: true, obra: true });
    setShowBanner(true);
    setTokenData(clienteInfo);
    setCredencial(null); // preview não escreve via function

    const emp = await sigo.entities.Empresa.filter({ id: empresaId });
    if (emp.length === 0) {
      setError("Empresa não encontrada.");
      return;
    }
    setEmpresa(emp[0]);

    let projeto = await sigo.entities.Projeto.filter({ id: projetoId });
    let oportunidadeData = projeto.length > 0 ? projeto[0] : null;
    if (!oportunidadeData) {
      const op = await sigo.entities.Oportunidade.filter({ id: projetoId });
      if (op.length === 0) {
        setError("Projeto não encontrado.");
        return;
      }
      oportunidadeData = op[0];
    }
    setOportunidade(oportunidadeData);

    let itens = await sigo.entities.OrcamentoItem.filter({
      empresa_id: empresaId,
      projeto_id: projetoId,
    });
    if (itens.length === 0) {
      itens = await sigo.entities.OrcamentoItem.filter({
        empresa_id: empresaId,
        oportunidade_id: projetoId,
      });
    }
    setOrcamentoItens(itens.sort((a, b) => a.ordem - b.ordem));

    let etapas = await sigo.entities.CronogramaEtapa.filter({
      empresa_id: empresaId,
      projeto_id: projetoId,
    });
    if (etapas.length === 0) {
      etapas = await sigo.entities.CronogramaEtapa.filter({
        empresa_id: empresaId,
        oportunidade_id: projetoId,
      });
    }
    setCronogramaEtapas(etapas.sort((a, b) => a.ordem - b.ordem));

    let arqs = await sigo.entities.ArquivoOportunidade.filter({
      empresa_id: empresaId,
      projeto_id: projetoId,
    });
    if (arqs.length === 0) {
      arqs = await sigo.entities.ArquivoOportunidade.filter({
        empresa_id: empresaId,
        oportunidade_id: projetoId,
      });
    }
    setArquivos(arqs.sort((a, b) => new Date(b.created_date) - new Date(a.created_date)));

    let notas = await sigo.entities.OportunidadeAtualizacao.filter({
      empresa_id: empresaId,
      projeto_id: projetoId,
      tipo: "Nota",
    });
    if (notas.length === 0) {
      notas = await sigo.entities.OportunidadeAtualizacao.filter({
        empresa_id: empresaId,
        oportunidade_id: projetoId,
        tipo: "Nota",
      });
    }
    setAnotacoes(notas.sort((a, b) => new Date(b.created_date) - new Date(a.created_date)));

    const diario = await sigo.entities.DiarioObra.filter({
      empresa_id: empresaId,
      projeto_id: projetoId,
    });
    setDiarios(diario.sort((a, b) => new Date(b.data) - new Date(a.data)));
  };

  const handleUploadFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadingFile(true);
    try {
      // Grava a ref "bucket/caminho" (a URL assinada expira em 1h)
      if (credencial) {
        // Externo (anon): sem sessão da empresa o UploadFile não tem permissão
        // no Storage. A Edge Function prepara um upload assinado na pasta da
        // empresa do token; o arquivo vai direto ao Storage e depois a função
        // grava a ref no escopo do token.
        const { data: prep } = await sigo.functions.invoke("portalClienteAcao", {
          ...credencial,
          action: "preparar_upload",
          nome: file.name,
        });
        if (!prep?.success) throw new Error(prep?.error || "Não foi possível preparar o envio");
        const { error: upErr } = await supabase.storage
          .from(prep.bucket)
          .uploadToSignedUrl(prep.path, prep.token, file, {
            contentType: file.type || "application/octet-stream",
          });
        if (upErr) throw upErr;
        const { data: salvo } = await sigo.functions.invoke("portalClienteAcao", {
          ...credencial,
          action: "upload_arquivo",
          arquivo: { nome: file.name, url: prep.ref, tipo: file.type, tamanho: file.size },
        });
        if (!salvo?.success) throw new Error(salvo?.error || "Erro ao salvar arquivo");
      } else {
        // Preview (admin logado): upload com a sessão e grava direto
        const ref = refDoUpload(await sigo.integrations.Core.UploadFile({ file }));
        if (!ref) throw new Error("Upload sem referência do arquivo");
        await sigo.entities.ArquivoOportunidade.create({
          empresa_id: tokenData.empresa_id,
          oportunidade_id: tokenData.oportunidade_id,
          nome: file.name,
          url: ref,
          tipo: file.type,
          tamanho: file.size,
          usuario_nome: tokenData.email_cliente || "Cliente",
          enviado_por_cliente: true,
        });
      }

      await loadData();
      e.target.value = "";
    } catch (error) {
      console.error("Erro ao fazer upload:", error);
      alert("Erro ao fazer upload do arquivo");
    } finally {
      setUploadingFile(false);
    }
  };

  // Arquivos/fotos: no banco fica a ref "bucket/caminho". Externo (anon) usa a
  // URL que a Edge Function já assinou — AnexoViewer/ImgStorage assinariam de
  // novo com a sessão do visitante, que não tem acesso. Preview (admin) assina
  // com a própria sessão.
  const avisarIndisponivel = (ref) => {
    alert(ehBase44(ref) ? "Arquivo do sistema antigo, indisponível" : "Arquivo indisponível");
  };

  const handleVisualizarArquivo = (arquivo) => {
    if (credencial) {
      if (arquivo.url_assinada) window.open(arquivo.url_assinada, "_blank", "noopener");
      else avisarIndisponivel(arquivo.url);
    } else if (arquivo.tipo === "link") {
      window.open(arquivo.url, "_blank", "noopener");
    } else {
      setAnexoVisualizacao(arquivo);
    }
  };

  const handleBaixarArquivo = async (arquivo) => {
    const baixou = credencial
      ? baixarUrlPronta(arquivo.url_assinada, arquivo.nome)
      : await baixarAnexo(arquivo.url, arquivo.nome);
    if (!baixou) avisarIndisponivel(arquivo.url);
  };

  const handleVisualizarFoto = (diario, foto, idx) => {
    if (credencial) {
      const url = diario.fotos_assinadas?.[idx];
      if (url) window.open(url, "_blank", "noopener");
      else avisarIndisponivel(foto);
    } else {
      setAnexoVisualizacao({ url: foto, nome: `Foto ${idx + 1}`, tipo: "image/jpeg" });
    }
  };

  const handleAddAnotacao = async () => {
    if (!novaAnotacao.trim()) return;

    try {
      if (credencial) {
        await sigo.functions.invoke("portalClienteAcao", {
          ...credencial,
          action: "add_nota",
          descricao: novaAnotacao,
        });
      } else {
        await sigo.entities.OportunidadeAtualizacao.create({
          empresa_id: tokenData.empresa_id,
          oportunidade_id: tokenData.oportunidade_id,
          usuario_id: null,
          usuario_nome: tokenData.email_cliente || "Cliente",
          tipo: "Nota",
          descricao: novaAnotacao,
        });
      }

      setNovaAnotacao("");
      await loadData();
    } catch (error) {
      console.error("Erro ao adicionar anotação:", error);
      alert("Erro ao adicionar anotação");
    }
  };

  const handleSairModo = () => {
    if (confirm("Deseja sair do portal?")) {
      sessionStorage.clear();
      window.location.href = "/EntrarSistema";
    }
  };

  const formatCurrency = (value) => {
    return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(
      value || 0
    );
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="text-center">
          <div className="w-12 h-12 border-4 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto mb-4" />
          <p className="text-slate-600">Carregando informações...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <Card className="max-w-md w-full">
          <CardContent className="p-8 text-center">
            <AlertCircle className="w-16 h-16 mx-auto text-red-500 mb-4" />
            <h2 className="text-xl font-bold text-slate-800 mb-2">Acesso Negado</h2>
            <p className="text-slate-600">{error}</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const menuItems = [
    { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
    { id: "orcamento", label: "Orçamento", icon: DollarSign },
    { id: "obra", label: "Obra", icon: Calendar },
    { id: "diario", label: "Diário de Obra", icon: BookOpen },
    { id: "arquivos", label: "Arquivos", icon: Folder },
    { id: "anotacoes", label: "Anotações", icon: StickyNote },
    { id: "chat", label: "Chat", icon: MessageSquare },
  ];

  const getClimaIcon = (clima) => {
    const emojis = {
      Sol: "☀️",
      Nublado: "☁️",
      Chuva: "🌧️",
      Vento: "💨",
    };
    return emojis[clima] || "☀️";
  };

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Sidebar */}
      <aside className="w-64 bg-white border-r border-slate-200 flex flex-col">
        <div className="p-6 border-b">
          {/* sem logo exibível (ex.: Base44) → só o nome da empresa */}
          <LogoEmpresa
            empresa={empresa}
            className="h-10 object-contain"
            fallback={
              <h2 className="text-xl font-bold text-blue-600">
                {empresa?.nome_fantasia || empresa?.nome || "Portal do Cliente"}
              </h2>
            }
          />
        </div>

        <nav className="flex-1 p-4 space-y-1">
          {menuItems.map((item) => (
            <button
              key={item.id}
              onClick={() => setActiveTab(item.id)}
              className={cn(
                "w-full flex items-center gap-3 px-3 py-2.5 rounded-lg transition-colors text-left",
                activeTab === item.id
                  ? "bg-blue-50 text-blue-700 font-medium"
                  : "text-slate-600 hover:bg-slate-50"
              )}
            >
              <item.icon
                className={cn(
                  "w-5 h-5",
                  activeTab === item.id ? "text-blue-600" : "text-slate-400"
                )}
              />
              {item.label}
            </button>
          ))}
        </nav>

        <div className="p-4 border-t">
          <p className="text-xs text-slate-500 mb-2">Projeto</p>
          <p className="text-sm font-medium text-slate-800 truncate">{oportunidade?.nome}</p>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 flex flex-col">
        {/* Top Banner */}
        {showBanner ? (
          <div className="bg-blue-600 text-white px-6 py-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-5 h-5" />
              <span className="text-sm">
                Você está visualizando como seu cliente vê. Saia desse modo para poder fazer
                alterações no projeto
              </span>
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                className="bg-white/10 border-white/30 text-white hover:bg-white/20"
                onClick={() => window.close()}
              >
                Sair deste modo
              </Button>
              <button
                onClick={() => setShowBanner(false)}
                className="text-white/80 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>
        ) : (
          <div className="bg-blue-600 text-white px-6 py-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Building2 className="w-5 h-5" />
              <span className="text-sm font-medium">Portal do Cliente - {oportunidade?.nome}</span>
            </div>
            <Button
              variant="outline"
              size="sm"
              className="bg-white/10 border-white/30 text-white hover:bg-white/20"
              onClick={handleSairModo}
            >
              <LogOut className="w-4 h-4 mr-2" />
              Sair
            </Button>
          </div>
        )}

        {/* Header */}
        <header className="bg-white border-b px-6 py-4">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-xl font-bold text-slate-800">
                {activeTab === "dashboard" && "Dashboard"}
                {activeTab === "orcamento" && "Orçamento"}
                {activeTab === "obra" && "Obra"}
                {activeTab === "diario" && "Diário de Obra"}
                {activeTab === "arquivos" && "Arquivos"}
                {activeTab === "anotacoes" && "Anotações"}
                {activeTab === "chat" && "Chat"}
              </h1>
            </div>
            <div className="flex items-center gap-4">
              <Button variant="ghost" size="sm" className="gap-2">
                <Eye className="w-4 h-4" />
                Como funciona
              </Button>
              <Badge variant="outline" className="text-sm">
                Primeiro passo
              </Badge>
              <Button className="bg-blue-600 hover:bg-blue-700">
                Projeto: {oportunidade?.nome}
              </Button>
            </div>
          </div>
        </header>

        {/* Content Area */}
        <div className="flex-1 p-6 overflow-auto">
          {activeTab === "dashboard" && (
            <div className="space-y-6">
              <Card>
                <CardHeader>
                  <CardTitle>Bem-vindo ao Portal do Cliente</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-3 gap-4">
                    <Card>
                      <CardContent className="p-6">
                        <p className="text-sm text-slate-500 mb-2">Valor do Projeto</p>
                        <p className="text-2xl font-bold text-green-600">
                          {formatCurrency(oportunidade?.valor_estimado || 0)}
                        </p>
                      </CardContent>
                    </Card>
                    <Card>
                      <CardContent className="p-6">
                        <p className="text-sm text-slate-500 mb-2">Etapas Concluídas</p>
                        <p className="text-2xl font-bold text-blue-600">
                          {cronogramaEtapas.filter((e) => e.status === "Concluída").length} /{" "}
                          {cronogramaEtapas.length}
                        </p>
                      </CardContent>
                    </Card>
                    <Card>
                      <CardContent className="p-6">
                        <p className="text-sm text-slate-500 mb-2">Progresso Geral</p>
                        <p className="text-2xl font-bold text-amber-600">
                          {cronogramaEtapas.length > 0
                            ? Math.round(
                                cronogramaEtapas.reduce(
                                  (s, e) => s + (e.percentual_conclusao || 0),
                                  0
                                ) / cronogramaEtapas.length
                              )
                            : 0}
                          %
                        </p>
                      </CardContent>
                    </Card>
                  </div>
                </CardContent>
              </Card>
            </div>
          )}

          {activeTab === "orcamento" && (
            <Card>
              <CardHeader>
                <div className="flex justify-between items-center">
                  <CardTitle>Orçamento Detalhado</CardTitle>
                  <div className="text-right">
                    <p className="text-sm text-slate-500">Valor Total</p>
                    <p className="text-2xl font-bold text-green-600">
                      {formatCurrency(orcamentoItens.reduce((s, i) => s + (i.valor_total || 0), 0))}
                    </p>
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                <div className="border rounded-lg overflow-auto">
                  <table className="w-full">
                    <thead className="bg-slate-100 border-b">
                      <tr>
                        <th className="text-left px-4 py-3 text-sm font-semibold text-slate-700">
                          Nº
                        </th>
                        <th className="text-left px-4 py-3 text-sm font-semibold text-slate-700">
                          Código
                        </th>
                        <th className="text-left px-4 py-3 text-sm font-semibold text-slate-700">
                          Descrição
                        </th>
                        <th className="text-left px-4 py-3 text-sm font-semibold text-slate-700">
                          Unid.
                        </th>
                        <th className="text-right px-4 py-3 text-sm font-semibold text-slate-700">
                          Qtd
                        </th>
                        <th className="text-right px-4 py-3 text-sm font-semibold text-slate-700">
                          Vlr Total
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {orcamentoItens.map((item, index) => (
                        <tr key={item.id} className="border-b last:border-b-0 hover:bg-slate-50">
                          <td className="px-4 py-3 text-sm text-slate-500">{index + 1}</td>
                          <td className="px-4 py-3 text-sm font-mono text-blue-600">
                            {item.codigo || "-"}
                          </td>
                          <td className="px-4 py-3 text-sm text-slate-800">{item.descricao}</td>
                          <td className="px-4 py-3 text-sm text-slate-600">{item.unidade}</td>
                          <td className="px-4 py-3 text-sm text-slate-600 text-right">
                            {item.quantidade}
                          </td>
                          <td className="px-4 py-3 text-sm font-medium text-green-600 text-right">
                            {formatCurrency(item.valor_total)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="bg-slate-50 border-t-2">
                      <tr>
                        <td
                          colSpan={5}
                          className="px-4 py-4 text-right font-semibold text-slate-800"
                        >
                          Total Geral:
                        </td>
                        <td className="px-4 py-4 text-right font-bold text-green-600 text-lg">
                          {formatCurrency(
                            orcamentoItens.reduce((s, i) => s + (i.valor_total || 0), 0)
                          )}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </CardContent>
            </Card>
          )}

          {activeTab === "obra" && (
            <RelatorioObra
              etapas={cronogramaEtapas}
              oportunidade={oportunidade}
              empresa={empresa}
            />
          )}

          {activeTab === "diario" && (
            <div className="space-y-4">
              {diarios.map((diario) => {
                const fotosData = safeParseJSON(diario.fotos, []);
                const maoDeObraData = safeParseJSON(diario.mao_de_obra, []);

                return (
                  <Card key={diario.id}>
                    <CardContent className="p-6">
                      <div className="flex items-start gap-4 mb-4">
                        <div className="w-12 h-12 rounded-lg bg-blue-100 flex items-center justify-center">
                          <Calendar className="w-6 h-6 text-blue-600" />
                        </div>
                        <div className="flex-1">
                          <h4 className="font-semibold text-slate-800">
                            {dataPorExtenso(diario.data, {
                              weekday: "long",
                              year: "numeric",
                              month: "long",
                              day: "numeric",
                            })}
                          </h4>
                          <div className="flex items-center gap-2 mt-1">
                            <span className="text-2xl">{getClimaIcon(diario.clima)}</span>
                            <span className="text-sm text-slate-600">{diario.clima}</span>
                            {diario.temperatura && (
                              <Badge variant="outline">{diario.temperatura}°C</Badge>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="space-y-3">
                        <div>
                          <p className="text-sm font-medium text-slate-600 mb-1">
                            Atividades Realizadas
                          </p>
                          <p className="text-slate-800 whitespace-pre-wrap">{diario.atividades}</p>
                        </div>

                        {diario.observacoes && (
                          <div>
                            <p className="text-sm font-medium text-slate-600 mb-1">Observações</p>
                            <p className="text-slate-700">{diario.observacoes}</p>
                          </div>
                        )}

                        {maoDeObraData.length > 0 && (
                          <div>
                            <p className="text-sm font-medium text-slate-600 mb-2">Mão de Obra</p>
                            <div className="flex flex-wrap gap-2">
                              {maoDeObraData.map((m, idx) => (
                                <Badge key={idx} variant="outline" className="bg-blue-50">
                                  {m.nome} - {m.quantidade}{" "}
                                  {m.quantidade > 1 ? "pessoas" : "pessoa"}
                                </Badge>
                              ))}
                            </div>
                          </div>
                        )}

                        {fotosData.length > 0 && (
                          <div>
                            <p className="text-sm font-medium text-slate-600 mb-2">Fotos</p>
                            <div className="grid grid-cols-4 gap-2">
                              {fotosData.map((foto, idx) => (
                                <ImgPortal
                                  key={idx}
                                  externo={!!credencial}
                                  referencia={foto}
                                  assinada={diario.fotos_assinadas?.[idx]}
                                  alt={`Foto ${idx + 1}`}
                                  className="w-full h-32 object-cover rounded cursor-pointer hover:opacity-80 transition-opacity"
                                  onClick={() => handleVisualizarFoto(diario, foto, idx)}
                                />
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                );
              })}

              {diarios.length === 0 && (
                <Card>
                  <CardContent className="text-center py-12 text-slate-500">
                    <BookOpen className="w-12 h-12 mx-auto mb-3 opacity-30" />
                    <p>Nenhum registro no diário de obra</p>
                  </CardContent>
                </Card>
              )}
            </div>
          )}

          {activeTab === "arquivos" && (
            <div className="space-y-4">
              <div className="flex justify-end">
                <input
                  type="file"
                  className="hidden"
                  id="upload-arquivo-cliente"
                  onChange={handleUploadFile}
                />
                <Button
                  onClick={() => document.getElementById("upload-arquivo-cliente").click()}
                  disabled={uploadingFile}
                  className="gap-2 bg-blue-600 hover:bg-blue-700"
                >
                  <Upload className="w-4 h-4" />
                  {uploadingFile ? "Enviando..." : "Adicionar arquivo"}
                </Button>
              </div>

              <div className="grid grid-cols-1 gap-3">
                {arquivos.map((arquivo) => (
                  <Card key={arquivo.id} className="hover:shadow-md transition-shadow">
                    <CardContent className="p-4">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-3">
                          <div className="w-10 h-10 rounded-lg bg-blue-100 flex items-center justify-center">
                            <FileText className="w-5 h-5 text-blue-600" />
                          </div>
                          <div>
                            <p className="font-medium text-slate-800">{arquivo.nome}</p>
                            <p className="text-xs text-slate-500">
                              {arquivo.usuario_nome} •{" "}
                              {new Date(arquivo.created_date).toLocaleDateString("pt-BR")}
                            </p>
                          </div>
                        </div>
                        <div className="flex gap-2">
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => handleVisualizarArquivo(arquivo)}
                            title="Visualizar"
                          >
                            <Eye className="w-4 h-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => handleBaixarArquivo(arquivo)}
                            title="Baixar"
                          >
                            <Download className="w-4 h-4" />
                          </Button>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                ))}

                {arquivos.length === 0 && (
                  <Card>
                    <CardContent className="text-center py-12 text-slate-500">
                      <Folder className="w-12 h-12 mx-auto mb-3 opacity-30" />
                      <p>Nenhum arquivo disponível</p>
                    </CardContent>
                  </Card>
                )}
              </div>
            </div>
          )}

          {activeTab === "anotacoes" && (
            <div className="space-y-4">
              <Card>
                <CardContent className="p-4">
                  <div className="flex gap-2">
                    <Textarea
                      value={novaAnotacao}
                      onChange={(e) => setNovaAnotacao(e.target.value)}
                      placeholder="Escreva uma anotação..."
                      rows={3}
                      className="flex-1"
                    />
                    <Button
                      onClick={handleAddAnotacao}
                      disabled={!novaAnotacao.trim()}
                      className="shrink-0 bg-blue-600 hover:bg-blue-700"
                    >
                      Adicionar
                    </Button>
                  </div>
                </CardContent>
              </Card>

              <div className="space-y-3">
                {anotacoes.map((nota) => (
                  <Card key={nota.id} className="bg-yellow-50 border-yellow-200">
                    <CardContent className="p-4">
                      <p className="text-slate-800 whitespace-pre-wrap">{nota.descricao}</p>
                      <p className="text-xs text-slate-500 mt-2">
                        {nota.usuario_nome} •{" "}
                        {new Date(nota.created_date).toLocaleDateString("pt-BR")} às{" "}
                        {new Date(nota.created_date).toLocaleTimeString("pt-BR", {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </p>
                    </CardContent>
                  </Card>
                ))}

                {anotacoes.length === 0 && (
                  <Card>
                    <CardContent className="text-center py-12 text-slate-500">
                      <StickyNote className="w-12 h-12 mx-auto mb-3 opacity-30" />
                      <p>Nenhuma anotação criada</p>
                    </CardContent>
                  </Card>
                )}
              </div>
            </div>
          )}

          {activeTab === "chat" && (
            <Card>
              <CardContent className="p-6 text-center py-12 text-slate-500">
                <MessageSquare className="w-12 h-12 mx-auto mb-3 opacity-30" />
                <p>Funcionalidade de chat em desenvolvimento</p>
              </CardContent>
            </Card>
          )}
        </div>
      </main>

      {/* Visualizador de Anexos */}
      {anexoVisualizacao && (
        <AnexoViewer
          anexo={anexoVisualizacao}
          open={!!anexoVisualizacao}
          onOpenChange={() => setAnexoVisualizacao(null)}
        />
      )}
    </div>
  );
}

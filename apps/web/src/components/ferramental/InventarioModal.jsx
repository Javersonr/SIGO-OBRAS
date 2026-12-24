import React, { useEffect, useRef, useState } from "react";
import { sigo } from "@/api/sigoClient";
import { hojeLocalISO } from "@/lib/data-calendario";
import { gravar, porQueNaoGravou, proximoCodigo } from "@/lib/ferramental-movimento";
import { codigoRepetido, unidades } from "@/lib/ferramental-peca";
import { mesmoNome } from "@/lib/ferramental-pedido";
import ImgStorage from "@/components/ImgStorage";
import jsQR from "jsqr";
import SheetModalComponent from "@/components/ui/sheet-modal";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { Checkbox } from "@/components/ui/checkbox";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { CheckCircle2, AlertCircle, QrCode, RotateCcw, Save, Trash2, Plus } from "lucide-react";
import { toast } from "sonner";
import CadastroNovaFerramentaModal from "./CadastroNovaFerramentaModal";

/** O que separa duas ferramentas com o mesmo código. */
const DadosDaPeca = ({ ferramenta }) => (
  <div className="text-xs text-slate-600 mt-1">
    <p>Local: {ferramenta.localizacao || "sem local"}</p>
    <p>Com quem está: {ferramenta.funcionario_nome || "ninguém"}</p>
    <p>Número de série: {ferramenta.numero_serie || "sem número"}</p>
  </div>
);

/** A câmera liga quando este pedaço entra na tela e desliga quando ele sai, também ao fechar a janela. */
function LeitorQR({ onLer }) {
  const videoRef = useRef(null);

  useEffect(() => {
    const video = videoRef.current;
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    let camera;
    let saiu = false;

    const desligar = () => {
      saiu = true;
      camera?.getTracks().forEach((t) => t.stop());
    };
    const ler = () => {
      if (saiu) return;
      if (video.videoWidth) {
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        ctx.drawImage(video, 0, 0);
        const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const code = jsQR(data, canvas.width, canvas.height);
        if (code?.data) {
          onLer(code.data);
          return;
        }
      }
      requestAnimationFrame(ler);
    };
    const ligar = async () => {
      try {
        camera = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment" },
        });
        if (saiu) {
          desligar();
          return;
        }
        video.srcObject = camera;
        await video.play();
        ler();
      } catch (error) {
        if (saiu) return;
        console.error("Erro ao abrir a câmera:", error);
        toast.error("Não deu para abrir a câmera. Confira se o navegador pode usar a câmera.");
      }
    };

    ligar();
    return desligar;
  }, []);

  return (
    <video
      ref={videoRef}
      autoPlay
      playsInline
      muted
      controls={false}
      className="absolute inset-0 w-full h-full object-cover bg-black"
    />
  );
}

export default function InventarioModal({
  open,
  onOpenChange,
  almoxarifados,
  ferramentas,
  empresaAtiva,
  user,
  onCadastrou,
}) {
  const [step, setStep] = useState("selecionar_local"); // selecionar_local, selecionar_modo, camera, resultado
  const [localizacaoSelecionada, setLocalizacaoSelecionada] = useState("");
  const [itensInventario, setItensInventario] = useState([]);
  const [ferramentaIdentificada, setFerramentaIdentificada] = useState(null);
  const [quantidadeConfirmada, setQuantidadeConfirmada] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [perguntando, setPerguntando] = useState(false); // se a contagem é toda deste código
  const [codigoLido, setCodigoLido] = useState("");
  const [ferramentasEncontradas, setFerramentasEncontradas] = useState([]);
  const [showCadastroNova, setShowCadastroNova] = useState(false);

  // o mesmo nome neste local, em outro cadastro: cada um tem a sua contagem
  const outras = ferramentas
    .filter(
      (f) =>
        ferramentaIdentificada &&
        f.id !== ferramentaIdentificada.id &&
        f.localizacao === localizacaoSelecionada &&
        mesmoNome(f, ferramentaIdentificada)
    )
    .reduce((soma, f) => soma + unidades(f), 0);
  const contada = itensInventario.find((item) => item.id === ferramentaIdentificada?.id);
  const jaContadas = contada?.quantidade ?? 0;
  const total = jaContadas + parseInt(quantidadeConfirmada);

  const escolher = (ferramenta) => {
    setFerramentaIdentificada(ferramenta);
    setQuantidadeConfirmada("");
    setPerguntando(false);
  };

  const buscarFerramentaPorQR = (qrCode) => {
    const achadas = ferramentas.filter((f) => f.qrcode_data === qrCode || f.codigo === qrCode);
    setCodigoLido(qrCode);
    setFerramentasEncontradas(achadas);
    escolher(achadas.length === 1 ? achadas[0] : null);
    setStep("resultado");
  };

  const adicionarItemInventario = async () => {
    if (!(parseInt(quantidadeConfirmada) >= 0)) {
      toast.error("Preencha a quantidade");
      return;
    }
    // passou do que o cadastro diz: pode ter contado junto as outras do mesmo nome
    if (!perguntando && outras > 0 && total > unidades(ferramentaIdentificada)) {
      setPerguntando(true);
      return;
    }
    // como ela está no cadastro na hora da contagem
    const peca =
      contada ??
      (await sigo.entities.Ferramenta.get(ferramentaIdentificada.id).catch((error) =>
        console.error("Erro ao ler a ferramenta:", error)
      ));
    if (!peca) {
      toast.error("Não deu para ler esta ferramenta. Confira a internet e tente de novo.");
      return;
    }
    setItensInventario([
      ...itensInventario.filter((item) => item.id !== peca.id),
      { ...peca, quantidade: total, localizacao: localizacaoSelecionada },
    ]);
    setStep("selecionar_modo");
    toast.success("Item adicionado ao inventário");
  };

  /** Cadastrou: diz quantas são, como em qualquer outra. Não cadastrou: a janela fica com o que foi digitado. */
  const cadastrarNova = async (dados) => {
    try {
      const cadastro = await sigo.entities.Ferramenta.filter({ empresa_id: empresaAtiva.id });
      const codigo = dados.codigo.trim() || proximoCodigo(cadastro, "Ferramenta", dados.descricao);
      const repetido = codigoRepetido(cadastro, codigo);
      if (repetido) {
        toast.error(repetido);
        return false;
      }
      const nova = await sigo.entities.Ferramenta.create({
        ...dados,
        empresa_id: empresaAtiva.id,
        codigo,
        qrcode_data: codigoLido,
        status: "Disponível",
        localizacao: localizacaoSelecionada,
        quantidade_estoque: 1,
        ativo: true,
      });
      toast.success("Ferramenta cadastrada. Agora diga quantas você contou.");
      setFerramentasEncontradas([nova]);
      escolher(nova);
      await onCadastrou();
      return true;
    } catch (error) {
      console.error("Erro ao cadastrar ferramenta:", error);
      toast.error(porQueNaoGravou(error));
      return false;
    }
  };

  const removerItem = (id) => {
    setItensInventario(itensInventario.filter((item) => item.id !== id));
    toast.success("Item removido");
  };

  const registrarHistorico = async (itens) => {
    try {
      await sigo.entities.InventarioHistorico.bulkCreate(
        itens.map((item) => ({
          empresa_id: empresaAtiva.id,
          ferramenta_id: item.id,
          ferramenta_codigo: item.codigo,
          ferramenta_descricao: item.descricao,
          quantidade: item.quantidade,
          localizacao: item.localizacao,
          usuario_email: user.email,
          usuario_nome: user.full_name,
          tipo_operacao: "Entrada",
          metodo_identificacao: "QR Code",
          timestamp_operacao: new Date().toISOString(),
          ativo: true,
        }))
      );
    } catch (error) {
      console.error("Erro ao registrar histórico:", error);
      toast.error("A contagem foi gravada, mas não entrou no histórico do inventário.");
    }
  };

  const salvarInventario = async () => {
    if (itensInventario.length === 0) {
      toast.error("Nenhum item para salvar");
      return;
    }

    setSalvando(true);
    try {
      const cadastro = await sigo.entities.Ferramenta.filter({
        empresa_id: empresaAtiva.id,
        ativo: true,
      });
      const noCadastro = ({ id }) => cadastro.find((f) => f.id === id);
      // alguém entregou, devolveu ou apagou depois da contagem: a conta já não vale
      const contados = itensInventario.filter(
        (item) => noCadastro(item)?.updated_at === item.updated_at
      );
      const mudaram = itensInventario.filter((item) => !contados.includes(item));
      const contagem = (item) => {
        const { localizacao, funcionario_id } = noCadastro(item);
        return {
          quantidade_estoque: item.quantidade,
          // estava sem lugar no cadastro: o lugar dela é onde foi contada
          ...(!localizacao && !funcionario_id && { localizacao: item.localizacao }),
        };
      };

      if (contados.length > 0) {
        await gravar(
          contados.flatMap((item) => [
            {
              tabela: "ferramenta",
              id: item.id,
              antes: { updated_at: item.updated_at },
              dados: contagem(item),
            },
            {
              tabela: "movimentacao_ferramenta",
              dados: {
                empresa_id: empresaAtiva.id,
                ferramenta_id: item.id,
                ferramenta_codigo: item.codigo,
                ferramenta_descricao: item.descricao,
                tipo_movimentacao: "Inventário",
                quantidade: item.quantidade,
                usuario_nome: user.full_name,
                destino: item.localizacao,
                observacoes: `Inventário - ${item.quantidade} unidades`,
                data_movimentacao: hojeLocalISO(),
                status: "Realizada",
              },
            },
          ])
        );
        toast.success(`Inventário salvo com ${contados.length} item(ns)`);
        await registrarHistorico(contados);
      }

      setItensInventario(mudaram);
      if (mudaram.length > 0) {
        const nomes = mudaram.map((item) => `${item.descricao} (${item.codigo})`).join(", ");
        toast.error(
          `Alguém mexeu depois da contagem: ${nomes}. Não entrou. Tire da lista e conte de novo.`
        );
      } else {
        onOpenChange(false);
      }
    } catch (error) {
      console.error("Erro ao salvar:", error);
      toast.error(porQueNaoGravou(error));
    } finally {
      setSalvando(false);
    }
  };

  return (
    <SheetModalComponent
      open={open}
      onOpenChange={onOpenChange}
      title="Inventário de Ferramental"
      subtitle={`${itensInventario.length} item(ns) no inventário`}
      footer={
        <div className="flex justify-end gap-3">
          <Button
            variant="outline"
            onClick={() => {
              onOpenChange(false);
              setItensInventario([]);
              setStep("selecionar_local");
              setLocalizacaoSelecionada("");
            }}
          >
            Cancelar
          </Button>
          {itensInventario.length > 0 && (
            <Button
              onClick={salvarInventario}
              disabled={salvando}
              className="bg-green-600 hover:bg-green-700 gap-2"
            >
              <Save className="w-4 h-4" />
              {salvando ? "Salvando..." : `Salvar Inventário (${itensInventario.length})`}
            </Button>
          )}
        </div>
      }
    >
      <div className="space-y-6">
        {/* Step: Selecionar Local */}
        {step === "selecionar_local" && (
          <div className="space-y-4">
            <Card className="p-4 bg-blue-50 border-blue-200">
              <p className="text-sm font-semibold text-blue-800 mb-3">
                Passo 1: Selecione o Local do Almoxarifado
              </p>
            </Card>

            <div className="space-y-3">
              <Label className="text-sm font-semibold">Locais disponíveis *</Label>
              {almoxarifados.length === 0 ? (
                <Card className="p-3 bg-slate-50 text-center">
                  <p className="text-sm text-slate-600">Nenhum almoxarifado cadastrado</p>
                </Card>
              ) : (
                almoxarifados.map((local) => (
                  <div
                    key={local}
                    className="flex items-center gap-3 p-3 border border-slate-200 rounded-lg cursor-pointer hover:bg-blue-50 transition"
                    onClick={() => setLocalizacaoSelecionada(local)}
                  >
                    <Checkbox
                      checked={localizacaoSelecionada === local}
                      onChange={() => setLocalizacaoSelecionada(local)}
                    />
                    <Label className="flex-1 cursor-pointer font-medium text-slate-800">
                      {local}
                    </Label>
                  </div>
                ))
              )}
            </div>

            {localizacaoSelecionada && (
              <Button
                onClick={() => setStep("selecionar_modo")}
                className="w-full bg-blue-600 hover:bg-blue-700 mt-4"
              >
                Continuar
              </Button>
            )}

            <Button
              variant="outline"
              onClick={() => {
                onOpenChange(false);
                setItensInventario([]);
                setStep("selecionar_local");
                setLocalizacaoSelecionada("");
              }}
              className="w-full"
            >
              Cancelar
            </Button>
          </div>
        )}

        {/* Step: Selecionar Modo */}
        {step === "selecionar_modo" && localizacaoSelecionada && (
          <div className="space-y-4">
            <Card className="p-4 bg-blue-50 border-blue-200">
              <p className="text-sm font-semibold text-blue-800 mb-2">
                Passo 2: Leia o QR Code de cada ferramenta
              </p>
              <p className="text-xs text-blue-700">
                Local: <span className="font-semibold">{localizacaoSelecionada}</span>
              </p>
              <div className="space-y-2">
                <Button
                  variant="outline"
                  onClick={() => setStep("camera")}
                  className="w-full justify-start gap-2 h-auto py-3"
                >
                  <QrCode className="w-5 h-5 text-amber-600" />
                  <div className="text-left">
                    <p className="font-semibold">Ler QR Code</p>
                    <p className="text-xs text-slate-600">Digitalize o QR code da ferramenta</p>
                  </div>
                </Button>
              </div>
            </Card>
          </div>
        )}

        {/* Step: Câmera - QR Code */}
        {step === "camera" && (
          <div className="space-y-4">
            <Card className="p-4 bg-amber-50 border-amber-200">
              <div className="flex items-center gap-3">
                <QrCode className="w-6 h-6 text-amber-600 animate-pulse" />
                <div>
                  <p className="font-semibold text-amber-800">Procurando QR Code...</p>
                  <p className="text-xs text-amber-700">Aponte a câmera para o código</p>
                </div>
              </div>
            </Card>

            <Card className="overflow-hidden bg-slate-900">
              <div className="relative w-full" style={{ paddingBottom: "75%" }}>
                <LeitorQR onLer={buscarFerramentaPorQR} />
              </div>
            </Card>

            <Button variant="outline" onClick={() => setStep("selecionar_modo")} className="w-full">
              Voltar
            </Button>
          </div>
        )}

        {/* Step: Resultado - Código de mais de uma ferramenta */}
        {step === "resultado" && ferramentasEncontradas.length > 0 && !ferramentaIdentificada && (
          <div className="space-y-4">
            <Card className="p-4 bg-amber-50 border-amber-200">
              <div className="flex items-start gap-3">
                <AlertCircle className="w-6 h-6 text-amber-600 flex-shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold text-amber-800">
                    Este código é de {ferramentasEncontradas.length} ferramentas
                  </p>
                  <p className="text-sm text-amber-700 mt-1">Toque na que você está contando.</p>
                </div>
              </div>
            </Card>

            <div className="space-y-2">
              {ferramentasEncontradas.map((ferr) => (
                <Card
                  key={ferr.id}
                  onClick={() => escolher(ferr)}
                  className="p-3 cursor-pointer border-2 hover:border-blue-500 transition"
                >
                  <div className="flex gap-3">
                    {ferr.foto_url && (
                      <ImgStorage
                        referencia={ferr.foto_url}
                        alt={ferr.descricao}
                        className="w-16 h-16 object-contain rounded border"
                      />
                    )}
                    <div className="flex-1">
                      <p className="font-semibold text-slate-800">{ferr.descricao}</p>
                      <p className="text-xs text-slate-600">{ferr.codigo}</p>
                      {ferr.marca && <p className="text-xs text-slate-600">{ferr.marca}</p>}
                      <DadosDaPeca ferramenta={ferr} />
                    </div>
                  </div>
                </Card>
              ))}
            </div>

            <Button
              variant="outline"
              onClick={() => setStep("selecionar_modo")}
              className="w-full gap-2"
            >
              <RotateCcw className="w-4 h-4" />
              Tentar Novamente
            </Button>
          </div>
        )}

        {/* Step: Resultado - Confirmar Item Selecionado */}
        {step === "resultado" && ferramentaIdentificada && (
          <div className="space-y-4">
            <Card className="p-4 bg-green-50 border-green-200">
              <div className="flex items-start gap-3">
                <CheckCircle2 className="w-6 h-6 text-green-600 flex-shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold text-green-800">Ferramenta Identificada</p>
                  <p className="text-sm text-slate-600 mt-1">{ferramentaIdentificada.descricao}</p>
                  <div className="flex gap-2 mt-2">
                    <Badge className="bg-green-200 text-green-800">
                      {ferramentaIdentificada.codigo}
                    </Badge>
                  </div>
                  <DadosDaPeca ferramenta={ferramentaIdentificada} />
                </div>
              </div>
            </Card>

            <div>
              <Label>Quantas com o código {ferramentaIdentificada.codigo}? *</Label>
              <Input
                type="number"
                min="0"
                value={quantidadeConfirmada}
                onChange={(e) => {
                  setQuantidadeConfirmada(e.target.value);
                  setPerguntando(false);
                }}
                placeholder="Ex: 5"
                className="mt-1.5"
              />
              {jaContadas > 0 && (
                <p className="text-sm text-amber-700 mt-2">
                  Você já contou {jaContadas} desta. O número de agora soma com o de antes.
                </p>
              )}
              {outras > 0 && (
                <p className="text-sm text-amber-700 mt-2">
                  Neste local há mais {outras} com este nome em outro cadastro. Conte só as deste
                  código.
                </p>
              )}
            </div>

            {perguntando ? (
              <Card className="p-4 bg-amber-50 border-amber-200 space-y-3">
                <p className="font-semibold text-amber-800">
                  As {total} são todas do código {ferramentaIdentificada.codigo}?
                </p>
                <Button
                  variant="outline"
                  onClick={() => escolher(ferramentaIdentificada)}
                  className="w-full"
                >
                  Não, contei todas juntas
                </Button>
                <Button
                  onClick={adicionarItemInventario}
                  className="w-full bg-green-600 hover:bg-green-700"
                >
                  Sim, são todas deste código
                </Button>
              </Card>
            ) : (
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  onClick={() =>
                    ferramentasEncontradas.length > 1 ? escolher(null) : setStep("selecionar_modo")
                  }
                  className="flex-1 gap-2"
                >
                  <RotateCcw className="w-4 h-4" />
                  Outra Ferramenta
                </Button>
                <Button
                  onClick={adicionarItemInventario}
                  className="flex-1 bg-green-600 hover:bg-green-700 gap-2"
                >
                  <Plus className="w-4 h-4" />
                  Adicionar ao Inventário
                </Button>
              </div>
            )}
          </div>
        )}

        {/* Resultado - Nenhuma encontrada */}
        {step === "resultado" && ferramentasEncontradas.length === 0 && (
          <div className="space-y-4">
            <Card className="p-4 bg-amber-50 border-amber-200">
              <div className="flex items-start gap-3">
                <AlertCircle className="w-6 h-6 text-amber-600 flex-shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="font-semibold text-amber-800">Ferramenta Não Encontrada</p>
                  <p className="text-sm text-amber-700 mt-1 break-words">
                    O código {codigoLido} não está no cadastro.
                  </p>
                </div>
              </div>
            </Card>

            <div className="flex flex-col gap-2">
              <Button
                onClick={() => setShowCadastroNova(true)}
                className="w-full bg-green-600 hover:bg-green-700 gap-2"
              >
                <Plus className="w-4 h-4" />
                Cadastrar Como Nova Ferramenta
              </Button>

              <Button
                variant="outline"
                onClick={() => setStep("selecionar_modo")}
                className="w-full gap-2"
              >
                <RotateCcw className="w-4 h-4" />
                Tentar Novamente
              </Button>
            </div>
          </div>
        )}

        {/* Tabela de Items no Inventário */}
        {itensInventario.length > 0 && (
          <div className="space-y-3">
            <h3 className="font-semibold text-slate-800">
              Itens no Inventário ({itensInventario.length})
            </h3>
            <Card>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Descrição</TableHead>
                    <TableHead>Código</TableHead>
                    <TableHead className="text-center">Qtd.</TableHead>
                    <TableHead>Local</TableHead>
                    <TableHead className="w-12">Ações</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {itensInventario.map((item) => (
                    <TableRow key={item.id} className="hover:bg-slate-50">
                      <TableCell className="font-medium text-sm">{item.descricao}</TableCell>
                      <TableCell className="font-mono text-sm">{item.codigo}</TableCell>
                      <TableCell className="text-center">
                        <Badge variant="secondary">{item.quantidade}</Badge>
                      </TableCell>
                      <TableCell className="text-sm">{item.localizacao}</TableCell>
                      <TableCell>
                        <Button
                          size="icon"
                          variant="ghost"
                          onClick={() => removerItem(item.id)}
                          className="h-7 w-7"
                        >
                          <Trash2 className="w-3 h-3 text-red-500" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
          </div>
        )}

        <CadastroNovaFerramentaModal
          open={showCadastroNova}
          onOpenChange={setShowCadastroNova}
          onCadastrar={cadastrarNova}
          onCancelar={() => setStep("selecionar_modo")}
        />
      </div>
    </SheetModalComponent>
  );
}

import React, { useState, useEffect } from "react";
import { Download, Search, CheckCircle2, Loader2 } from "lucide-react";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { sigo } from "@/api/sigoClient";
import ImgStorage from "@/components/ImgStorage";
import { toast } from "sonner";
import { format } from "date-fns";
import { matchBusca } from "@/lib/busca";
import { vazioENulo } from "@/lib/campos-vazios";
import { hojeLocalISO } from "@/lib/data-calendario";
import { recebimentoDeEPI } from "@/lib/declaracao-epi";
import { gravar, planejar, porQueNaoGravou } from "@/lib/ferramental-movimento";
import { estaLivre, semPeca } from "@/lib/ferramental-peca";
import {
  caDoItem,
  entregar,
  itensDoPedido,
  jaSaiu,
  porEntregar,
  separarPecas,
  sobras,
  trocarPeca,
} from "@/lib/ferramental-pedido";
import { formatarDataBR } from "@/lib/financeiro-utils";
import { escaparHtml } from "@/lib/html-seguro";
import CampoQuantidade from "./CampoQuantidade";
import { PecaDaLinha } from "./EscolherPeca";

const NUMEROS = ["numero_serie", "numero_laudo", "ca"];
const ABAS = [
  {
    tipo: "Ferramenta",
    rotulo: "⚙️ Ferramentas",
    cor: "bg-blue-600 hover:bg-blue-700",
    numero: ["numero_laudo", "Nº de Laudo"],
    vazia: "Nenhuma ferramenta",
  },
  {
    tipo: "EPI",
    rotulo: "🛡️ EPIs",
    cor: "bg-green-600 hover:bg-green-700",
    numero: ["ca", "Nº do C.A."],
    vazia: "Nenhum EPI",
  },
];
const CAMPO =
  "w-full border border-slate-300 rounded px-2 py-1 text-xs focus:outline-none focus:border-blue-400";

export default function ConfirmarEntregaModal({
  open,
  onOpenChange,
  entrega,
  user,
  onConfirmed,
  empresaAtiva,
}) {
  const [lido, setLido] = useState(null); // o pedido e o estoque, como estavam na última leitura
  const [sairam, setSairam] = useState([]);
  const [faltam, setFaltam] = useState([]);
  const [observacoes, setObservacoes] = useState("");
  const [aba, setAba] = useState(ABAS[0]);
  const [vendo, setVendo] = useState("pendentes");
  const [busca, setBusca] = useState("");
  const [aoFaltar, setAoFaltar] = useState("pendente");
  const [salvando, setSalvando] = useState(false);

  const vao = faltam.filter(jaSaiu);
  const trocarLinha = (linha, novas) =>
    setFaltam(faltam.flatMap((outra) => (outra === linha ? novas : [outra])));

  const ler = async () => {
    const { Ferramenta, Caminhao, EntregaFerramental, Funcionario } = sigo.entities;
    const { id, empresa_id, funcionario_id } = entrega;
    const [pedido, pecas, caminhoes, funcionario] = await Promise.all([
      EntregaFerramental.get(id),
      Ferramenta.filter({ empresa_id }),
      Caminhao.filter({ empresa_id, ativo: true }),
      funcionario_id && Funcionario.get(funcionario_id),
    ]);
    return {
      pedido,
      pecas,
      livres: pecas.filter((peca) => peca.ativo && estaLivre(peca, caminhoes)),
      registro: funcionario?.numero_registro || funcionario?.cpf,
    };
  };

  const mostrar = (leitura) => {
    if (leitura.pedido?.status !== "Pendente") {
      toast.error("Este pedido já foi entregue ou cancelado.");
      onConfirmed?.();
      onOpenChange(false);
      return;
    }
    const linhas = separarPecas(itensDoPedido(leitura.pedido), leitura.livres);
    setLido(leitura);
    setSairam(linhas.filter(jaSaiu));
    setFaltam(linhas.filter((linha) => !jaSaiu(linha)));
    setObservacoes(leitura.pedido.observacoes || "");
  };

  useEffect(() => {
    if (!open || !entrega?.id) return;
    let aberta = true;
    setLido(null);
    setSairam([]);
    setFaltam([]);
    setAba(ABAS[0]);
    setVendo("pendentes");
    setBusca("");
    setAoFaltar("pendente");
    ler()
      .then((leitura) => {
        if (!aberta) return;
        mostrar(leitura);
        const esperam = itensDoPedido(leitura.pedido ?? {}).filter((item) => !jaSaiu(item));
        if (esperam.length > 0 && esperam.every(({ tipo }) => tipo === "EPI")) setAba(ABAS[1]);
      })
      .catch((erro) => {
        console.error("Erro ao carregar as ferramentas:", erro);
        toast.error("Não deu para carregar. Confira a internet, feche e abra de novo.");
      });
    return () => {
      aberta = false;
    };
  }, [open, entrega?.id]);

  const handleConfirmar = async () => {
    setSalvando(true);
    try {
      const { pedido } = lido;
      const agora = await ler();
      if (agora.pedido?.updated_at !== pedido.updated_at) {
        toast.error("Outra pessoa acabou de mexer neste pedido. Confira de novo.");
        mostrar(agora);
        return;
      }

      const hoje = hojeLocalISO();
      const quando = { data_entrega: hoje, responsavel_entrega: user?.full_name };
      const prontas = vao.map((linha) => ({ linha, ...entregar(linha, quando) }));
      const daPeca = prontas.map(({ saiu }) => saiu).filter((saiu) => saiu.ferramenta_id);
      const ocupadas = semPeca(daPeca, agora.livres);
      if (ocupadas.length > 0) {
        const soltas = prontas.filter(({ saiu }) => ocupadas.includes(saiu)).map((p) => p.linha);
        const firmes = faltam.filter((linha) => !soltas.includes(linha));
        setLido(agora);
        setFaltam([...separarPecas(porEntregar(soltas), sobras(agora.livres, firmes)), ...firmes]);
        const nomes = soltas.map((linha) => linha.descricao).join(", ");
        toast.error(`A peça marcada já saiu do estoque. Confira de novo: ${nomes}`);
        return;
      }

      const destino = pedido.caminhao_id
        ? {
            tipo_movimentacao: "Movimentação para Caminhão",
            caminhao_id: pedido.caminhao_id,
            caminhao_placa: pedido.caminhao_placa,
          }
        : {
            tipo_movimentacao: "Entrega para Funcionário",
            funcionario_id: pedido.funcionario_id,
            funcionario_nome: pedido.funcionario_nome,
          };
      const { lista, pecas } = await planejar(
        sigo.entities,
        pedido.empresa_id,
        daPeca.map(({ ferramenta_id, quantidade }) => ({
          ...destino,
          ferramenta_id,
          quantidade,
          data_movimentacao: hoje,
          usuario_id: user?.id,
          usuario_nome: user?.full_name,
          observacoes: `Entrega confirmada - ${pedido.solicitante_nome || "Sem solicitante"}`,
        })),
        agora.pecas
      );
      // o número corrigido no pedido ou aqui vai também para o cadastro da peça
      daPeca.forEach((saiu, i) => {
        const vista = lido.pecas.find(({ id }) => id === saiu.ferramenta_id);
        const novos = NUMEROS.filter((campo) => saiu[campo] !== (vista[campo] ?? ""));
        if (novos.length > 0)
          lista.push({
            tabela: "ferramenta",
            id: pecas[i].id,
            dados: vazioENulo(Object.fromEntries(novos.map((campo) => [campo, saiu[campo]]))),
          });
      });

      const restam = [
        ...prontas.flatMap(({ falta }) => falta),
        ...faltam.filter((linha) => !jaSaiu(linha)),
      ];
      const status = restam.length === 0 || aoFaltar === "concluir" ? "Entregue" : "Pendente";
      lista.push({
        tabela: "entrega_ferramental",
        id: pedido.id,
        antes: { updated_at: pedido.updated_at },
        dados: {
          itens: [
            ...sairam,
            // do lote sai outra peça, com código próprio
            ...prontas.map(({ saiu }) => ({
              ...saiu,
              ferramenta_id: pecas[daPeca.indexOf(saiu)]?.id ?? null,
            })),
            ...restam,
          ],
          status,
          observacoes,
          ...(vao.length > 0 && {
            responsavel_entrega_nome: user?.full_name,
            responsavel_entrega_email: user?.email,
            data_entrega: hoje,
          }),
        },
      });
      await gravar(lista);

      toast.success(vao.length > 0 ? "Entrega confirmada com sucesso!" : "Pedido encerrado.");
      const semBaixa = vao.filter((linha) => !linha.ferramenta_id).map((linha) => linha.descricao);
      if (semBaixa.length > 0)
        toast.warning(`Saiu sem baixa no estoque, por não ter peça ligada: ${semBaixa.join(", ")}`);
      onConfirmed?.(status);
      onOpenChange(false);
    } catch (erro) {
      console.error("Erro ao confirmar entrega:", erro);
      toast.error(porQueNaoGravou(erro));
    } finally {
      setSalvando(false);
    }
  };

  const handleImprimir = () => {
    const printElement = document.getElementById("epi-print-content-entrega");
    const printWindow = window.open("", "", "height=800,width=1200");
    printWindow.document.write(`
      <html>
        <head>
          <title>Ficha de Entrega - ${escaparHtml(entrega.funcionario_nome || entrega.caminhao_placa)}</title>
          <style>
            @page { size: A4 landscape; margin: 10mm; }
            * { margin: 0; padding: 0; box-sizing: border-box; }
            html, body { font-family: Arial, sans-serif; background: white; }
            table { border-collapse: collapse; width: 100%; font-size: 11px; }
            table td, table th { border: 1px solid #000; padding: 6px; text-align: left; }
            table th { background-color: #e5e5e5; font-weight: bold; }
            h1 { font-size: 14px; font-weight: bold; text-align: center; margin: 10px 0; }
            .border-b { border-bottom: 2px solid #1f2937; padding-bottom: 8px; }
          </style>
        </head>
        <body>${printElement.innerHTML}</body>
      </html>
    `);
    printWindow.document.close();
    setTimeout(() => {
      printWindow.focus();
      printWindow.print();
      printWindow.close();
    }, 500);
  };

  const episDaFicha = [...sairam, ...vao]
    .filter((linha) => linha.tipo === "EPI")
    .sort((a, b) => a.descricao.localeCompare(b.descricao, "pt-BR"));

  const renderFichaEPI = () => (
    <div
      style={{
        fontFamily: "Arial, sans-serif",
        width: "100%",
        maxWidth: "1200px",
        margin: "0 auto",
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: "12px",
          paddingBottom: "12px",
          borderBottom: "3px solid #000",
          gap: "20px",
        }}
      >
        <div style={{ minWidth: "80px" }}>
          {/* logo_url = ref "bucket/caminho": o ImgStorage assina; a impressão copia o
              innerHTML já com a URL assinada */}
          {empresaAtiva?.logo_url && (
            <ImgStorage
              referencia={empresaAtiva.logo_url}
              alt="Logo"
              style={{ maxHeight: "140px", maxWidth: "300px", objectFit: "contain" }}
              fallback={null}
            />
          )}
        </div>
        <div style={{ textAlign: "center", flex: 1 }}>
          <h1
            style={{
              fontSize: "14px",
              fontWeight: "bold",
              margin: "0",
              lineHeight: "1.4",
              letterSpacing: "0.5px",
            }}
          >
            FICHA DE CONTROLE E ENTREGA DE EQUIPAMENTO DE PROTEÇÃO INDIVIDUAL (EPI) E UNIFORME
          </h1>
        </div>
      </div>
      <div style={{ marginBottom: "8px", fontSize: "10px" }}>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr 1fr",
            gap: "0",
            marginBottom: "4px",
          }}
        >
          <div style={{ borderBottom: "1px solid #000", paddingBottom: "2px" }}>
            <div style={{ fontWeight: "bold" }}>NOME:</div>
            <div style={{ marginTop: "2px" }}>
              {entrega.funcionario_nome || `Caminhão ${entrega.caminhao_placa}`}
            </div>
          </div>
          <div
            style={{ borderBottom: "1px solid #000", paddingBottom: "2px", paddingLeft: "20px" }}
          >
            <div style={{ fontWeight: "bold" }}>Nº DE REGISTRO:</div>
            <div style={{ marginTop: "2px" }}>{lido?.registro}</div>
          </div>
          <div
            style={{ borderBottom: "1px solid #000", paddingBottom: "2px", paddingLeft: "20px" }}
          >
            <div style={{ fontWeight: "bold" }}>DATA DE EMISSÃO:</div>
            <div style={{ marginTop: "2px" }}>{format(new Date(), "dd/MM/yyyy")}</div>
          </div>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "0" }}>
          <div style={{ borderBottom: "1px solid #000", paddingBottom: "2px" }}>
            <div style={{ fontWeight: "bold" }}>FUNÇÃO/TIPO:</div>
            <div style={{ marginTop: "2px" }}>
              {entrega.funcao_nome || entrega.caminhao_modelo || ""}
            </div>
          </div>
          <div
            style={{ borderBottom: "1px solid #000", paddingBottom: "2px", paddingLeft: "20px" }}
          >
            <div style={{ fontWeight: "bold" }}>SEÇÃO: OPERACIONAL</div>
          </div>
          <div
            style={{ borderBottom: "1px solid #000", paddingBottom: "2px", paddingLeft: "20px" }}
          >
            <div style={{ fontWeight: "bold" }}>DATA DE EMISSÃO:</div>
          </div>
        </div>
      </div>
      <div
        style={{
          marginBottom: "12px",
          fontSize: "9px",
          backgroundColor: "#f5f5f5",
          padding: "8px",
          border: "1px solid #ccc",
        }}
      >
        <p style={{ textAlign: "justify", marginBottom: "8px", lineHeight: "1.4" }}>
          {recebimentoDeEPI(empresaAtiva)}.
        </p>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "20px" }}>
          <div style={{ borderBottom: "1px solid #000", paddingBottom: "2px" }}>
            <div style={{ fontWeight: "bold", fontSize: "10px" }}>LOCAL:</div>
          </div>
          <div style={{ borderBottom: "1px solid #000", paddingBottom: "2px" }}>
            <div style={{ fontWeight: "bold", fontSize: "10px" }}>DATA DA EMISSÃO: __/__/____</div>
          </div>
        </div>
      </div>
      <table style={{ fontSize: "11px", marginBottom: "12px" }}>
        <thead>
          <tr style={{ backgroundColor: "#e5e5e5" }}>
            <th style={{ width: "7%", padding: "6px" }}>RETIRADA</th>
            <th style={{ width: "7%", padding: "6px" }}>DEVOLUÇÃO</th>
            <th style={{ width: "5%", padding: "6px", textAlign: "center" }}>QUANT.</th>
            <th style={{ width: "5%", padding: "6px", textAlign: "center" }}>ENTREGUE</th>
            <th style={{ width: "15%", padding: "6px" }}>DESCRIÇÃO DO EQUIPAMENTO</th>
            <th style={{ width: "8%", padding: "6px", textAlign: "center" }}>Nº DO C.A.</th>
            <th style={{ width: "23%", padding: "6px", textAlign: "center" }}>
              ASSINATURA DO FUNCIONÁRIO
            </th>
            <th style={{ width: "20%", padding: "6px", textAlign: "center" }}>
              RESPONSÁVEL PELA ENTREGA
            </th>
          </tr>
        </thead>
        <tbody>
          {episDaFicha.map((epi, idx) => (
            <tr key={idx} style={{ height: "20px" }}>
              <td style={{ padding: "6px" }}>
                {formatarDataBR(epi.data_entrega ?? hojeLocalISO())}
              </td>
              <td style={{ padding: "6px" }}>__/__/____</td>
              <td style={{ padding: "6px", textAlign: "center" }}>{epi.quantidade}</td>
              <td style={{ padding: "6px", textAlign: "center" }}>{epi.quantidade_entregue}</td>
              <td style={{ padding: "6px", fontSize: "10px" }}>{epi.descricao}</td>
              <td style={{ padding: "6px" }}>{caDoItem(epi)}</td>
              <td style={{ padding: "6px" }}></td>
              <td style={{ padding: "6px" }}></td>
            </tr>
          ))}
          {[...Array(Math.max(0, 30 - episDaFicha.length))].map((_, idx) => (
            <tr key={`empty-${idx}`} style={{ height: "20px" }}>
              <td style={{ padding: "6px" }}>__/__/____</td>
              <td style={{ padding: "6px" }}>__/__/____</td>
              <td style={{ padding: "6px" }}></td>
              <td style={{ padding: "6px" }}></td>
              <td style={{ padding: "6px" }}></td>
              <td style={{ padding: "6px" }}></td>
              <td style={{ padding: "6px" }}></td>
              <td style={{ padding: "6px" }}></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div style={{ marginTop: "24px", paddingTop: "8px", borderTop: "1px solid #1f2937" }}>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: "30px",
            fontSize: "10px",
            marginTop: "8px",
          }}
        >
          <div>
            <div
              style={{ borderBottom: "1px solid #1f2937", height: "35px", marginBottom: "2px" }}
            ></div>
            <div style={{ textAlign: "center", fontWeight: "bold" }}>Assinatura do Funcionário</div>
          </div>
          <div>
            <div
              style={{ borderBottom: "1px solid #1f2937", height: "35px", marginBottom: "2px" }}
            ></div>
            <div style={{ textAlign: "center", fontWeight: "bold" }}>Responsável pela Entrega</div>
          </div>
        </div>
      </div>
    </div>
  );

  if (!entrega) return null;

  const daAba = (linhas) => linhas.filter((l) => (l.tipo === "EPI") === (aba.tipo === "EPI"));
  const naTela = daAba(vendo === "entregues" ? sairam : faltam).filter((linha) =>
    matchBusca(busca, linha.descricao)
  );
  const [campoNumero, tituloNumero] = aba.numero;
  // o que já saiu antes pode ser encerrado sem entregar mais nada
  const podeConfirmar =
    vao.length > 0 || (sairam.length > 0 && (aoFaltar === "concluir" || faltam.length === 0));

  const renderLinha = (linha) => {
    const i = faltam.indexOf(linha);
    const peca = lido.pecas.find((p) => p.id === linha.ferramenta_id);
    const mudar = (dados) => trocarLinha(linha, [{ ...linha, ...dados }]);
    const campo = (nome, dica) => (
      <td className="px-3 py-2">
        <input
          type="text"
          value={linha[nome] || ""}
          disabled={i < 0}
          onChange={(e) => mudar({ [nome]: e.target.value })}
          placeholder={dica}
          className={CAMPO}
        />
      </td>
    );
    return (
      <tr
        key={i < 0 ? `saiu-${sairam.indexOf(linha)}` : i}
        className={
          jaSaiu(linha)
            ? "bg-green-50 border-l-4 border-green-500"
            : "bg-red-50 border-l-4 border-red-400"
        }
      >
        <td className="px-3 py-2 text-center">
          <input
            type="checkbox"
            checked={jaSaiu(linha)}
            disabled={i < 0}
            onChange={(e) =>
              mudar({ quantidade_entregue: e.target.checked ? linha.quantidade : 0 })
            }
            className="w-4 h-4 cursor-pointer accent-green-600"
          />
        </td>
        <td className="px-3 py-2">
          <div className="font-medium text-slate-800 text-sm">{linha.descricao}</div>
          {i < 0 ? (
            <span className="text-xs text-slate-500">
              {[peca?.codigo, `Entregue em ${formatarDataBR(linha.data_entrega)}`]
                .filter(Boolean)
                .join(" · ")}
            </span>
          ) : (
            <PecaDaLinha
              nome={linha.descricao}
              peca={peca}
              opcoes={() =>
                sobras(
                  lido.livres,
                  faltam.filter((outra) => outra !== linha)
                )
              }
              onEscolher={(escolhida) => trocarLinha(linha, trocarPeca(linha, escolhida))}
            />
          )}
        </td>
        <td className="px-3 py-2 text-center">
          <span className="inline-flex items-center justify-center w-10 h-7 bg-slate-100 border border-slate-200 rounded text-slate-500 font-semibold text-xs">
            {linha.quantidade}
          </span>
        </td>
        <td className="px-3 py-2">
          <CampoQuantidade
            min={0}
            max={linha.quantidade}
            aviso={`O pedido é de ${linha.quantidade}. Para levar mais, faça outro pedido.`}
            valor={linha.quantidade_entregue}
            disabled={i < 0}
            onChange={(quantidade_entregue) => mudar({ quantidade_entregue })}
            className={`${CAMPO} text-center`}
          />
        </td>
        {campo(campoNumero, "Ex: 12345")}
        {campo("numero_serie", "Nº série (opcional)")}
      </tr>
    );
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-full h-full overflow-y-auto p-0 flex flex-col"
        data-fullscreen-modal
      >
        <SheetHeader className="sticky top-0 bg-white z-10 space-y-3 border-b">
          <SheetTitle className="sr-only">
            Confirmar Entrega - {entrega.funcionario_nome || entrega.caminhao_placa}
          </SheetTitle>
          <div className="px-6 pt-4 flex items-center gap-2">
            <Search className="w-4 h-4 text-slate-400 flex-shrink-0" />
            <span className="text-sm font-semibold text-slate-800">
              {entrega.funcionario_nome || entrega.caminhao_placa || "Entrega"}
            </span>
          </div>

          <div className="px-6 flex flex-wrap items-center justify-between w-full gap-4">
            <div className="flex gap-2 flex-1">
              {ABAS.map((opcao) => (
                <button
                  key={opcao.tipo}
                  onClick={() => setAba(opcao)}
                  className={`px-4 py-2 rounded-lg font-medium text-sm transition-all text-white ${aba === opcao ? opcao.cor : "bg-slate-400 hover:bg-slate-500"}`}
                >
                  {opcao.rotulo}
                </button>
              ))}
            </div>
            <div className="flex gap-2 border-l pl-4">
              <div className="text-xs space-y-1">
                <div className="text-slate-600">
                  <span className="font-semibold text-green-600">{sairam.length}</span> Entregues
                </div>
                <div className="text-slate-600">
                  <span className="font-semibold text-red-600">{faltam.length}</span> Pendentes
                </div>
              </div>
            </div>
            {episDaFicha.length > 0 && (
              <Button variant="outline" size="sm" onClick={handleImprimir} className="gap-2">
                <Download className="w-4 h-4" />
                Ficha de EPI
              </Button>
            )}
          </div>
        </SheetHeader>

        <div
          className="px-5 flex-1 overflow-y-auto"
          style={{ scrollbarWidth: "none", msOverflowStyle: "none" }}
        >
          <style>{`div::-webkit-scrollbar { display: none; }`}</style>

          <div className="sticky top-0 bg-white pt-4 pb-3 space-y-3 z-10">
            <div className="mx-1 flex gap-2 border-b">
              <button
                onClick={() => setVendo("entregues")}
                className={`px-4 py-2 font-medium text-sm border-b-2 transition-all ${vendo === "entregues" ? "border-green-600 text-green-700" : "border-transparent text-slate-600 hover:text-slate-800"}`}
              >
                ✓ Entregues ({daAba(sairam).length})
              </button>
              <button
                onClick={() => setVendo("pendentes")}
                className={`px-4 py-2 font-medium text-sm border-b-2 transition-all ${vendo === "pendentes" ? "border-red-600 text-red-700" : "border-transparent text-slate-600 hover:text-slate-800"}`}
              >
                ⏳ Pendentes ({daAba(faltam).length})
              </button>
            </div>
            <input
              type="text"
              placeholder="Buscar pelo nome..."
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
            <p className="text-sm text-slate-500">
              Marque o que está saindo. Se for outra peça, toque em trocar.
            </p>
          </div>

          <div className="border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-3 py-2 text-center text-xs font-semibold text-slate-600 w-10">
                    ✓
                  </th>
                  <th className="px-3 py-2 text-left text-xs font-semibold text-slate-600">
                    Descrição / Peça
                  </th>
                  <th className="px-3 py-2 text-center text-xs font-semibold text-slate-600 w-24">
                    Qtd. Solicitada
                  </th>
                  <th className="px-3 py-2 text-center text-xs font-semibold text-slate-600 w-28">
                    Qtd. Entregue
                  </th>
                  <th className="px-3 py-2 text-center text-xs font-semibold text-slate-600 w-32">
                    {tituloNumero}
                  </th>
                  <th className="px-3 py-2 text-center text-xs font-semibold text-slate-600 w-32">
                    Nº de Série
                  </th>
                </tr>
              </thead>
              <tbody>
                {naTela.map(renderLinha)}
                {naTela.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-3 py-4 text-center text-slate-500 text-sm">
                      {lido ? aba.vazia : "Carregando..."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Observações */}
        <div className="px-6 border-t space-y-3 pt-3">
          <div className="mx-1 space-y-2">
            <label className="text-sm font-medium text-slate-700">Observações:</label>
            <textarea
              value={observacoes}
              onChange={(e) => setObservacoes(e.target.value)}
              placeholder="Adicione observações adicionais se necessário..."
              className="px-1 text-sm rounded-lg w-full border border-slate-300 focus:outline-none focus:border-blue-400 focus:ring-1 focus:ring-blue-400"
              rows={3}
            />
          </div>
        </div>

        {/* Opção de entrega parcial */}
        {(sairam.length > 0 || vao.length > 0) &&
          faltam.some((linha) => linha.quantidade_entregue < linha.quantidade) && (
            <div className="px-6 py-3 bg-amber-50 border-t border-amber-200">
              <p className="text-xs font-semibold text-amber-800 mb-2">
                ⚠️ Vai ficar item sem entregar. O que fazer com o pedido?
              </p>
              <div className="flex gap-3">
                <label
                  className={`flex-1 flex items-center gap-2 p-2 rounded-lg border-2 cursor-pointer transition-all ${aoFaltar === "pendente" ? "border-amber-500 bg-amber-100" : "border-slate-200 bg-white"}`}
                >
                  <input
                    type="radio"
                    name="acao_parcial"
                    value="pendente"
                    checked={aoFaltar === "pendente"}
                    onChange={() => setAoFaltar("pendente")}
                    className="accent-amber-600"
                  />
                  <div>
                    <div className="text-xs font-semibold text-amber-800">Deixar Pendente</div>
                    <div className="text-xs text-amber-600">O pedido continua aberto</div>
                  </div>
                </label>
                <label
                  className={`flex-1 flex items-center gap-2 p-2 rounded-lg border-2 cursor-pointer transition-all ${aoFaltar === "concluir" ? "border-green-600 bg-green-50" : "border-slate-200 bg-white"}`}
                >
                  <input
                    type="radio"
                    name="acao_parcial"
                    value="concluir"
                    checked={aoFaltar === "concluir"}
                    onChange={() => setAoFaltar("concluir")}
                    className="accent-green-600"
                  />
                  <div>
                    <div className="text-xs font-semibold text-green-800">Concluir Entrega</div>
                    <div className="text-xs text-green-600">Encerra sem entregar o que falta</div>
                  </div>
                </label>
              </div>
            </div>
          )}

        {/* Ações */}
        <div className="px-6 py-2 border-t space-y-2">
          <div className="flex gap-3">
            <Button variant="outline" onClick={() => onOpenChange(false)} className="flex-1">
              Cancelar
            </Button>
            <Button
              onClick={handleConfirmar}
              disabled={salvando || !open || !podeConfirmar}
              className="flex-1 bg-green-600 hover:bg-green-700 text-white gap-2"
            >
              {salvando ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <CheckCircle2 className="w-4 h-4" />
              )}
              {salvando
                ? "Salvando..."
                : podeConfirmar && vao.length === 0
                  ? "Encerrar Pedido"
                  : `Confirmar Entrega (${vao.length})`}
            </Button>
          </div>
        </div>

        {/* Ficha para impressão (hidden) */}
        <div id="epi-print-content-entrega" style={{ display: "none" }}>
          {renderFichaEPI()}
        </div>
      </SheetContent>
    </Sheet>
  );
}

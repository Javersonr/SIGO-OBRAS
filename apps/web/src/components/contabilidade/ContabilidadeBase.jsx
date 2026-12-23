import React, { useCallback, useEffect, useMemo, useState } from "react";
import { CheckCircle2, AlertTriangle, RefreshCw, Lock, Unlock, CircleDashed } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatBRL } from "@/lib/formatters";
import { hojeLocalISO } from "@/lib/data-calendario";
import {
  carregarBase,
  carregarMes,
  sincronizarMes,
  fecharMes,
  reabrirMes,
  ligarContabilidade,
  moduloNaoInstalado,
} from "@/lib/contabil/dados";
import { planejarSincronizacao } from "@/lib/contabil/sincronizacao";
import ConferenciaDocumentos from "./ConferenciaDocumentos";
import PlanoEMapeamento from "./PlanoEMapeamento";
import RelatoriosContabeis from "./RelatoriosContabeis";

const mesAtual = () => hojeLocalISO().slice(0, 7);
export const mesBR = (mes) => `${mes.slice(5, 7)}/${mes.slice(0, 4)}`;

/**
 * Contabilidade por partidas dobradas, alimentada pelo Financeiro.
 * A aba "Fechamento" é o passo a passo do mês: quem não é contador segue a
 * lista de cima para baixo e o sistema diz o que falta.
 */
export default function ContabilidadeBase({ empresaAtiva }) {
  const empresaId = empresaAtiva?.id;
  const [aba, setAba] = useState("fechamento");
  const [mes, setMes] = useState(mesAtual());
  const [base, setBase] = useState(null);
  const [dados, setDados] = useState(null);
  const [carregando, setCarregando] = useState(true);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState(null);
  const [aviso, setAviso] = useState(null);
  const [naoInstalado, setNaoInstalado] = useState(false);
  const [motivo, setMotivo] = useState("");

  const recarregar = useCallback(async () => {
    if (!empresaId) return;
    setCarregando(true);
    setErro(null);
    try {
      const b = await carregarBase(empresaId);
      setBase(b);
      setDados(b.planoCompleto ? await carregarMes(empresaId, mes, b) : null);
      setNaoInstalado(false);
    } catch (e) {
      if (moduloNaoInstalado(e)) setNaoInstalado(true);
      else setErro(e.message || String(e));
    } finally {
      setCarregando(false);
    }
  }, [empresaId, mes]);

  useEffect(() => {
    recarregar();
  }, [recarregar]);

  const executar = async (fn, mensagem) => {
    setOcupado(true);
    setErro(null);
    setAviso(null);
    try {
      const r = await fn();
      if (mensagem) setAviso(typeof mensagem === "function" ? mensagem(r) : mensagem);
      await recarregar();
    } catch (e) {
      setErro(e.message || String(e));
    } finally {
      setOcupado(false);
    }
  };

  const fechado = base?.mesesFechados?.has(mes) ?? false;

  // O que ainda falta levar do Financeiro para a contabilidade
  const aSincronizar = useMemo(() => {
    if (!dados || !base) return 0;
    const { resumo } = planejarSincronizacao({
      desejados: dados.desejados,
      gravados: dados.gravados,
      mesesFechados: base.mesesFechados,
      dataAjuste: hojeLocalISO(),
    });
    return resumo.novos + resumo.alterados + resumo.removidos + resumo.so_situacao;
  }, [dados, base]);

  if (naoInstalado) {
    return (
      <Card>
        <CardContent className="p-6 text-sm text-slate-600">
          O módulo de contabilidade ainda não foi instalado neste banco (migrações 0193 e 0194
          pendentes).
        </CardContent>
      </Card>
    );
  }
  if (carregando && !base)
    return <p className="text-sm text-slate-500 p-4">Carregando contabilidade...</p>;

  if (base && !base.ativa) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Contabilidade desligada para esta empresa</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm text-slate-600">
          <p>
            Ao ligar, o sistema passa a montar a contabilidade (partidas dobradas, balancete, DRE e
            balanço) a partir do Financeiro. Nada é enviado ao governo e nenhum lançamento do
            Financeiro é alterado.
          </p>
          {erro && <p className="text-red-600">{erro}</p>}
          <Button
            disabled={ocupado}
            onClick={() => executar(() => ligarContabilidade(empresaId, true))}
          >
            Ligar contabilidade
          </Button>
        </CardContent>
      </Card>
    );
  }

  const r = dados?.resumo;
  const pagamentosPendentes = r ? r.sem_documento + r.divergentes : 0;
  const pendentes = r ? pagamentosPendentes + r.recebimentos_pendentes : 0;
  const passos = [
    {
      titulo: "1. Plano de contas",
      ok: base?.planoCompleto,
      texto: base?.planoCompleto
        ? `${base.contas.length} contas cadastradas.`
        : base?.contas?.length
          ? "O plano está incompleto: faltam contas que o sistema usa. Abra o plano e acrescente."
          : "Cadastre o plano de contas. Dá para começar pelo modelo de construtora e trocar depois.",
      acao: { rotulo: "Abrir plano de contas", ir: "plano" },
    },
    {
      titulo: "2. Ligar o Financeiro às contas",
      ok: r ? r.sem_categoria_mapeada === 0 && r.sem_banco_mapeado === 0 : false,
      texto: r
        ? r.sem_categoria_mapeada + r.sem_banco_mapeado === 0
          ? "Todas as categorias e contas bancárias usadas no mês têm conta contábil."
          : `${r.sem_categoria_mapeada} movimento(s) ou nota(s) sem categoria ligada a uma conta contábil e ${r.sem_banco_mapeado} com banco sem conta. Eles vão para "a classificar" até você ligar.`
        : "Depende do passo 1.",
      acao: { rotulo: "Abrir mapeamento", ir: "plano" },
    },
    {
      titulo: "3. Trazer o Financeiro e as notas do mês",
      ok: dados ? aSincronizar === 0 : false,
      texto: dados
        ? aSincronizar === 0
          ? `${r.movimentos} movimento(s) do Financeiro e ${r.notas} nota(s) já estão na contabilidade.`
          : `${aSincronizar} movimento(s) ou nota(s) para lançar ou atualizar.`
        : "Depende do passo 1.",
      botao:
        dados && aSincronizar > 0
          ? {
              rotulo: "Lançar agora",
              fazer: () =>
                executar(
                  () => sincronizarMes(empresaId, mes, base, dados),
                  (s) =>
                    `Lançados: ${s.novos} novo(s), ${s.alterados} alterado(s), ${s.removidos} estornado(s).` +
                    (s.ajustes_em_mes_fechado
                      ? ` ${s.ajustes_em_mes_fechado} ajuste(s) de mês fechado entraram na data de hoje.`
                      : "")
                ),
            }
          : null,
    },
    {
      titulo: "4. Conferir os documentos",
      ok: r ? pendentes === 0 : false,
      texto: r
        ? pendentes === 0
          ? `Todo pagamento e recebimento do mês está identificado${r.justificados ? ` (${r.justificados} justificado(s))` : ""}.`
          : [
              pagamentosPendentes &&
                `${pagamentosPendentes} pagamento(s) sem documento ou divergente(s), somando ${formatBRL(r.valor_pendente)}: vincule a nota, anexe o documento ou justifique.`,
              r.recebimentos_pendentes &&
                `${r.recebimentos_pendentes} recebimento(s) sem nota: diga de onde veio cada um.`,
            ]
              .filter(Boolean)
              .join(" ")
        : "Depende do passo 1.",
      acao: { rotulo: "Abrir conferência", ir: "documentos" },
    },
    {
      titulo: "5. Conferir o balancete",
      ok: null,
      texto:
        "Veja o balancete do mês: o total de débitos tem de ser igual ao de créditos, e os saldos de banco devem bater com o extrato.",
      acao: { rotulo: "Abrir relatórios", ir: "relatorios" },
    },
  ];
  const podeFechar = base?.planoCompleto && dados && aSincronizar === 0 && pendentes === 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <label className="text-sm text-slate-600" htmlFor="contabil-mes">
          Mês
        </label>
        <Input
          id="contabil-mes"
          type="month"
          className="w-44"
          value={mes}
          onChange={(e) => e.target.value && setMes(e.target.value)}
        />
        <span className={`text-sm font-medium ${fechado ? "text-emerald-700" : "text-amber-700"}`}>
          {fechado ? "Mês fechado" : "Mês aberto"}
        </span>
        <Button variant="outline" size="sm" disabled={carregando || ocupado} onClick={recarregar}>
          <RefreshCw className="w-4 h-4 mr-1" /> Atualizar
        </Button>
      </div>

      {erro && (
        <div
          className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700"
          role="alert"
        >
          {erro}
        </div>
      )}
      {aviso && (
        <div className="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
          {aviso}
        </div>
      )}

      <Tabs value={aba} onValueChange={setAba}>
        <TabsList>
          <TabsTrigger value="fechamento">Fechamento do mês</TabsTrigger>
          <TabsTrigger value="documentos">
            Documentos{pendentes ? ` (${pendentes})` : ""}
          </TabsTrigger>
          <TabsTrigger value="plano">Plano de contas</TabsTrigger>
          <TabsTrigger value="relatorios">Relatórios</TabsTrigger>
        </TabsList>

        <TabsContent value="fechamento" className="space-y-3 pt-4">
          {passos.map((p) => (
            <Card key={p.titulo}>
              <CardContent className="flex flex-wrap items-center gap-3 p-4">
                {p.ok === true ? (
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                ) : p.ok === false ? (
                  <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
                ) : (
                  <CircleDashed className="w-5 h-5 text-slate-400 shrink-0" />
                )}
                <div className="flex-1 min-w-[16rem]">
                  <p className="font-medium">{p.titulo}</p>
                  <p className="text-sm text-slate-600">{p.texto}</p>
                </div>
                {p.botao && (
                  <Button disabled={ocupado || fechado} onClick={p.botao.fazer}>
                    {p.botao.rotulo}
                  </Button>
                )}
                {p.acao && (
                  <Button variant="outline" onClick={() => setAba(p.acao.ir)}>
                    {p.acao.rotulo}
                  </Button>
                )}
              </CardContent>
            </Card>
          ))}

          <Card>
            <CardContent className="space-y-3 p-4">
              <p className="font-medium">6. Fechar o mês de {mesBR(mes)}</p>
              {fechado ? (
                <>
                  <p className="text-sm text-slate-600">
                    Mês fechado: não recebe mais lançamento. Se algo do Financeiro mudar, o ajuste
                    entra no mês aberto, na data em que for lançado. Para reabrir, escreva o motivo.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Input
                      className="max-w-md"
                      placeholder="Motivo da reabertura"
                      value={motivo}
                      onChange={(e) => setMotivo(e.target.value)}
                    />
                    <Button
                      variant="outline"
                      disabled={ocupado || motivo.trim().length < 10}
                      onClick={() =>
                        executar(
                          () => reabrirMes(empresaId, mes, motivo).then(() => setMotivo("")),
                          "Mês reaberto."
                        )
                      }
                    >
                      <Unlock className="w-4 h-4 mr-1" /> Reabrir
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  <p className="text-sm text-slate-600">
                    {podeFechar
                      ? "Tudo conferido. Depois de fechado, o mês não recebe mais lançamento."
                      : "O mês só fecha depois dos passos 1, 3 e 4."}
                  </p>
                  <Button
                    disabled={ocupado || !podeFechar}
                    onClick={() => executar(() => fecharMes(empresaId, mes), "Mês fechado.")}
                  >
                    <Lock className="w-4 h-4 mr-1" /> Fechar o mês
                  </Button>
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="documentos" className="pt-4">
          <ConferenciaDocumentos
            empresaId={empresaId}
            dados={dados}
            base={base}
            fechado={fechado}
            executar={executar}
            ocupado={ocupado}
            recarregar={recarregar}
          />
        </TabsContent>

        <TabsContent value="plano" className="pt-4">
          <PlanoEMapeamento
            empresaId={empresaId}
            base={base}
            executar={executar}
            ocupado={ocupado}
          />
        </TabsContent>

        <TabsContent value="relatorios" className="pt-4">
          <RelatoriosContabeis empresaId={empresaId} base={base} mes={mes} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

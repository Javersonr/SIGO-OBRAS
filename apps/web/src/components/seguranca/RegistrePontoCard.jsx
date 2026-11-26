import React, { useCallback, useEffect, useState } from "react";
import { sigo, supabase } from "@/api/sigoClient";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { ChevronDown, ChevronUp, Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { dataHoraCurtaBrasilia } from "@/lib/data-brasilia";
import { chaveRegistrePontoValida, resumoDaSincronizacao } from "@/lib/registreponto";

/**
 * Cartão "Integração com o Registre Ponto" (aba Funcionários): liga a integração com a chave gerada no
 * ponto, mostra a última sincronização e permite sincronizar na hora. A chave vai direto para o servidor
 * (Vault) e não volta: a tela só conhece os 4 últimos caracteres. O que protege é a RPC e a função do
 * servidor; `podeEditar` só esconde os botões.
 */
export default function RegistrePontoCard({ empresaAtiva, podeEditar }) {
  const empresaId = empresaAtiva?.id;
  const [estado, setEstado] = useState(null);
  const [aberto, setAberto] = useState(false);
  const [trocando, setTrocando] = useState(false);
  const [chave, setChave] = useState("");
  const [ocupado, setOcupado] = useState(false);

  const carregar = useCallback(async () => {
    if (!empresaId) return;
    const { data, error } = await supabase.rpc("integracao_registreponto_estado", {
      p_empresa_id: empresaId,
    });
    // sem permissão ou migração ainda não aplicada: o cartão simplesmente não aparece
    setEstado(error ? null : data);
  }, [empresaId]);

  useEffect(() => {
    carregar();
  }, [carregar]);

  if (!empresaId || !estado) return null;

  const ligada = estado.ativo === true;
  const resumo = resumoDaSincronizacao(estado.ultimo_resultado);
  const problemas = Array.isArray(estado.problemas) ? estado.problemas : [];
  const chaveOk = chaveRegistrePontoValida(chave);

  const executar = async (acao) => {
    setOcupado(true);
    try {
      await acao();
    } catch (e) {
      toast.error(e.message || "Não foi possível concluir");
    } finally {
      setOcupado(false);
    }
  };

  const ligar = () =>
    executar(async () => {
      const { data, error } = await supabase.rpc("integracao_registreponto_configurar", {
        p_empresa_id: empresaId,
        p_chave: chave.trim(),
      });
      if (error) throw error;
      setEstado(data);
      setChave("");
      setTrocando(false);
      toast.success(
        "Integração ligada. O primeiro envio sai em até 15 minutos, ou use Sincronizar agora."
      );
    });

  const desligar = () => {
    if (
      !window.confirm(
        "Desligar a integração com o Registre Ponto? O envio para na hora. As fichas que já estão no ponto continuam como estão."
      )
    ) {
      return;
    }
    executar(async () => {
      const { data, error } = await supabase.rpc("integracao_registreponto_desligar", {
        p_empresa_id: empresaId,
      });
      if (error) throw error;
      setEstado(data);
      setTrocando(false);
      toast.success("Integração desligada");
    });
  };

  const sincronizar = () =>
    executar(async () => {
      const { data } = await sigo.functions.invoke("registrepontoSync", { acao: "sincronizar" });
      if (data?.success === false) throw new Error(data.error || "Não foi possível sincronizar");
      await carregar();
      if (data?.sincronizado === false)
        throw new Error(data.erro || "O Registre Ponto recusou o envio");
      toast.success(`Sincronizado: ${resumoDaSincronizacao(data?.contagens).join(" · ")}`);
    });

  const campoDaChave = (
    <div className="space-y-2">
      <Label htmlFor="registreponto-chave">Chave gerada no Registre Ponto</Label>
      <div className="flex flex-col sm:flex-row gap-2">
        <Input
          id="registreponto-chave"
          type="password"
          autoComplete="off"
          placeholder="rps_…"
          value={chave}
          disabled={ocupado}
          onChange={(e) => setChave(e.target.value)}
          className="font-mono"
        />
        <Button onClick={ligar} disabled={ocupado || !chaveOk}>
          {ocupado && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
          {ligada ? "Salvar chave" : "Ligar"}
        </Button>
      </div>
      <p className="text-xs text-slate-500">
        Onde pegar: no Registre Ponto, em Empresa → Empregador / REP → Integração com o SIGO Obras →
        Ligar e gerar chave. Ela aparece uma única vez lá.
        {chave.trim() && !chaveOk ? " A chave colada está incompleta." : ""}
      </p>
    </div>
  );

  return (
    <Card className="mb-3">
      <CardHeader className="py-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <CardTitle className="text-base flex items-center gap-2 flex-wrap">
            Integração com o Registre Ponto
            {ligada ? (
              <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100">ligada</Badge>
            ) : (
              <Badge variant="outline">desligada</Badge>
            )}
            {ligada && (estado.ultimo_erro || problemas.length > 0) && (
              <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100">
                precisa de atenção
              </Badge>
            )}
          </CardTitle>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setAberto((v) => !v)}
            aria-expanded={aberto}
          >
            {aberto ? (
              <ChevronUp className="w-4 h-4 mr-1" />
            ) : (
              <ChevronDown className="w-4 h-4 mr-1" />
            )}
            {aberto ? "Fechar" : ligada ? "Ver" : "Configurar"}
          </Button>
        </div>
      </CardHeader>
      {aberto && (
        <CardContent className="space-y-4 pt-0">
          <p className="text-sm text-slate-600">
            Com a integração ligada, o cadastro de funcionários vai sozinho para o Registre Ponto a
            cada 15 minutos: quem já existe lá é ligado pelo CPF, quem é novo ganha ficha e quem é
            desligado aqui é desativado lá.
          </p>

          {!ligada && podeEditar && campoDaChave}
          {!ligada && !podeEditar && (
            <p className="text-sm text-slate-500">
              Para ligar é preciso a permissão Segurança do Trabalho → RH → Editar.
            </p>
          )}

          {ligada && (
            <>
              <dl className="text-sm text-slate-700 space-y-1">
                <div>
                  <dt className="inline text-slate-500">Chave: </dt>
                  <dd className="inline font-mono">rps_…{estado.chave_final || "????"}</dd>
                  {estado.configurado_por && (
                    <span className="text-slate-500"> · ligada por {estado.configurado_por}</span>
                  )}
                </div>
                <div>
                  <dt className="inline text-slate-500">Última sincronização: </dt>
                  <dd className="inline">
                    {estado.ultimo_sync_em
                      ? `${dataHoraCurtaBrasilia(estado.ultimo_sync_em)} · ${resumo.join(" · ")}`
                      : "ainda não rodou"}
                  </dd>
                </div>
              </dl>

              {estado.ultimo_erro && (
                <p
                  role="alert"
                  className="text-sm rounded-md border border-red-200 bg-red-50 text-red-800 px-3 py-2"
                >
                  {estado.ultimo_erro}
                </p>
              )}

              {problemas.length > 0 && (
                <div className="text-sm rounded-md border border-amber-200 bg-amber-50 text-amber-900 px-3 py-2">
                  <div className="font-medium">Funcionários que precisam de atenção</div>
                  <ul className="list-disc pl-5 mt-1 space-y-0.5">
                    {problemas.map((p, i) => (
                      <li key={`${p.nome}-${i}`}>
                        <span className="font-medium">{p.nome}</span>:{" "}
                        {p.mensagem || "não foi possível gravar"}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {podeEditar && (
                <div className="flex flex-wrap gap-2">
                  <Button onClick={sincronizar} disabled={ocupado}>
                    {ocupado ? (
                      <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                    ) : (
                      <RefreshCw className="w-4 h-4 mr-2" />
                    )}
                    Sincronizar agora
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => setTrocando((v) => !v)}
                    disabled={ocupado}
                  >
                    {trocando ? "Cancelar troca" : "Trocar chave"}
                  </Button>
                  <Button
                    variant="outline"
                    onClick={desligar}
                    disabled={ocupado}
                    className="text-red-700"
                  >
                    Desligar
                  </Button>
                </div>
              )}
              {podeEditar && trocando && campoDaChave}
            </>
          )}
        </CardContent>
      )}
    </Card>
  );
}

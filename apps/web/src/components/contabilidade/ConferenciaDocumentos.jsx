import React, { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatBRL } from "@/lib/formatters";
import { chaveDoEvento } from "@/lib/contabil/eventos";
import { SITUACOES } from "@/lib/contabil/documentos";
import { soTemAnexo } from "@/lib/contabil/montagem";
import { soDigitos } from "@/lib/contabil/dinheiro";
import { direcaoDaNota } from "@/lib/contabil/competencia";
import {
  garantirEvento,
  vincularNotas,
  vincularOutroDocumento,
  justificar,
  removerVinculos,
  sincronizarComNotas,
  buscarNotasNaReceita,
  sugerirNotaPorIA,
} from "@/lib/contabil/dados";
import RecebimentosENotas from "./RecebimentosENotas";

const dataBR = (d) => (d ? String(d).slice(0, 10).split("-").reverse().join("/") : "—");
const COR = {
  sem_documento: "bg-red-100 text-red-700",
  divergente: "bg-amber-100 text-amber-800",
  justificado: "bg-slate-100 text-slate-700",
  com_nota: "bg-emerald-100 text-emerald-700",
  com_outro_documento: "bg-emerald-100 text-emerald-700",
  nao_exige: "bg-slate-100 text-slate-500",
};
const CONFIANCA = { alta: "Confiança alta", media: "Confiança média", baixa: "Confiança baixa" };

/**
 * Conferência pagamento × documento, nos dois sentidos:
 *  - pagamento sem nota (ou com nota que não bate);
 *  - nota emitida contra a empresa sem pagamento lançado.
 */
export default function ConferenciaDocumentos({
  empresaId,
  dados,
  base,
  fechado,
  executar,
  ocupado,
}) {
  const [filtro, setFiltro] = useState("pendentes");
  const [aberto, setAberto] = useState(null); // chave do evento em edição
  const [modo, setModo] = useState(null); // 'nota' | 'outro' | 'justificar'
  const [texto, setTexto] = useState("");
  const [busca, setBusca] = useState("");
  const [sugestoesIA, setSugestoesIA] = useState({}); // chave do evento -> sugestão da IA
  const [pensando, setPensando] = useState(null);
  const [erroIA, setErroIA] = useState(null);

  const linhas = useMemo(() => {
    if (!dados) return [];
    const despesas = dados.desejados.filter((d) => d.evento.tipo === "despesa");
    const escolhidas =
      filtro === "pendentes"
        ? despesas.filter((d) => d.situacao === "sem_documento" || d.situacao === "divergente")
        : filtro === "justificados"
          ? despesas.filter((d) => d.situacao === "justificado")
          : despesas;
    return [...escolhidas].sort((a, b) =>
      String(a.evento.data).localeCompare(String(b.evento.data))
    );
  }, [dados, filtro]);

  if (!base?.planoCompleto) {
    return (
      <p className="text-sm text-slate-600">
        Cadastre o plano de contas primeiro (aba Plano de contas).
      </p>
    );
  }
  if (!dados) return <p className="text-sm text-slate-500">Carregando...</p>;

  const fechar = () => {
    setAberto(null);
    setModo(null);
    setTexto("");
    setBusca("");
  };
  const abrir = (chave, m) => {
    setAberto(chave);
    setModo(m);
    setTexto("");
    setBusca("");
  };

  const comEvento = (d, fn, mensagem, notaIds = []) =>
    executar(async () => {
      const eventoId = await garantirEvento(empresaId, d);
      await fn(eventoId);
      // o documento muda a conta do lançamento: já atualiza a contabilidade
      await sincronizarComNotas(empresaId, dados.mes, base, notaIds);
      fechar();
    }, mensagem);

  const ligarNotas = (d, vinculos, origem, extra) =>
    comEvento(
      d,
      (id) => vincularNotas(empresaId, id, vinculos, origem, extra),
      "Nota vinculada.",
      vinculos.map((v) => v.nota_id)
    );
  const ligarUma = (d, nota, origem, extra) => {
    const saldo = dados.saldoDaNota.get(nota.id) ?? Number(nota.valor_total ?? nota.valor);
    return ligarNotas(
      d,
      [{ nota_id: nota.id, valor: Math.min(saldo, Number(d.evento.valor)) }],
      origem,
      extra
    );
  };

  const candidatas = (d) => {
    const cnpj = soDigitos(d.evento.contraparte_cnpj);
    const termo = busca.trim().toLowerCase();
    return dados.notas
      .filter((n) => direcaoDaNota(n) === "despesa" && dados.saldoDaNota.get(n.id) > 0)
      .filter((n) =>
        termo
          ? `${n.emit_nome || ""} ${n.numero || ""} ${n.emit_cnpj || ""}`
              .toLowerCase()
              .includes(termo)
          : cnpj
            ? soDigitos(n.emit_cnpj) === cnpj
            : dados.saldoDaNota.get(n.id) === Number(d.evento.valor)
      )
      .slice(0, 12);
  };

  const aceitarAltas = () =>
    executar(
      async () => {
        let n = 0;
        const notaIds = [];
        for (const d of linhas) {
          const s = dados.sugestoes.get(chaveDoEvento(d.evento));
          if (!s || s.confianca !== "alta") continue;
          const eventoId = await garantirEvento(empresaId, d);
          await vincularNotas(empresaId, eventoId, s.vinculos, "regra", {
            confianca: s.confianca,
            motivo: s.motivo,
          });
          notaIds.push(...s.vinculos.map((v) => v.nota_id));
          n++;
        }
        if (n > 0) await sincronizarComNotas(empresaId, dados.mes, base, notaIds);
        return n;
      },
      (n) => `${n} nota(s) vinculada(s) e contabilidade atualizada.`
    );

  // A IA só sugere: a sugestão aparece na linha e a pessoa decide se aceita.
  const pedirIA = async (d) => {
    const chave = chaveDoEvento(d.evento);
    setPensando(chave);
    setErroIA(null);
    try {
      const eventoId = await garantirEvento(empresaId, d);
      const s = await sugerirNotaPorIA(eventoId);
      setSugestoesIA((atual) => ({ ...atual, [chave]: s }));
    } catch (e) {
      setErroIA(e.message || String(e));
    } finally {
      setPensando(null);
    }
  };

  const buscarNaReceita = () =>
    executar(
      () => buscarNotasNaReceita(),
      (r) =>
        `Receita consultada: ${r.notas_novas} nota(s) nova(s)` +
        (r.notas_canceladas ? `, ${r.notas_canceladas} cancelada(s)` : "") +
        (r.ha_mais
          ? ". Ainda há mais documentos: consulte de novo."
          : ". Próxima consulta liberada em 1 hora.")
    );

  const altas = linhas.filter(
    (d) => dados.sugestoes.get(chaveDoEvento(d.evento))?.confianca === "alta"
  ).length;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">Pagamentos do mês</CardTitle>
          <div className="flex flex-wrap gap-2">
            {[
              ["pendentes", "Pendentes"],
              ["justificados", "Justificados"],
              ["todos", "Todos"],
            ].map(([v, rotulo]) => (
              <Button
                key={v}
                size="sm"
                variant={filtro === v ? "default" : "outline"}
                onClick={() => setFiltro(v)}
              >
                {rotulo}
              </Button>
            ))}
            <Button
              size="sm"
              variant="outline"
              disabled={ocupado}
              title="Consulta as notas emitidas contra o CNPJ da empresa. Não envia nem declara nada."
              onClick={buscarNaReceita}
            >
              Buscar notas na Receita
            </Button>
            {altas > 0 && !fechado && (
              <Button size="sm" variant="outline" disabled={ocupado} onClick={aceitarAltas}>
                Aceitar {altas} sugestão(ões) de confiança alta
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent>
          {erroIA && (
            <p className="mb-3 text-sm text-red-700" role="alert">
              {erroIA}
            </p>
          )}
          {fechado && (
            <p className="mb-3 text-sm text-slate-600">
              Mês fechado: documentos vinculados agora geram ajuste no mês aberto.
            </p>
          )}
          {linhas.length === 0 ? (
            <p className="text-sm text-slate-500">
              {filtro === "pendentes"
                ? "Nenhum pagamento pendente de documento neste mês."
                : "Nada para mostrar."}
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Data</TableHead>
                  <TableHead>Fornecedor / descrição</TableHead>
                  <TableHead className="text-right">Valor</TableHead>
                  <TableHead>Situação</TableHead>
                  <TableHead>O que fazer</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {linhas.map((d) => {
                  const chave = chaveDoEvento(d.evento);
                  const sugestao = dados.sugestoes.get(chave);
                  const gravado = dados.eventoPorChave.get(chave);
                  const justificativa = gravado ? dados.justificativas.get(gravado.id) : null;
                  const pendente = d.situacao === "sem_documento" || d.situacao === "divergente";
                  return (
                    <React.Fragment key={chave}>
                      <TableRow>
                        <TableCell className="whitespace-nowrap">{dataBR(d.evento.data)}</TableCell>
                        <TableCell>
                          <p className="font-medium">
                            {d.evento.contraparte_nome || "Sem fornecedor"}
                          </p>
                          <p className="text-xs text-slate-500">{d.evento.descricao || "—"}</p>
                          {justificativa && (
                            <p className="mt-1 text-xs text-slate-600">
                              Justificativa
                              {justificativa.autor_nome
                                ? ` de ${justificativa.autor_nome}`
                                : ""}: {justificativa.texto}
                            </p>
                          )}
                        </TableCell>
                        <TableCell className="text-right whitespace-nowrap">
                          {formatBRL(d.evento.valor)}
                        </TableCell>
                        <TableCell>
                          <Badge className={COR[d.situacao]}>{SITUACOES[d.situacao]}</Badge>
                        </TableCell>
                        <TableCell>
                          {pendente && (
                            <div className="flex flex-wrap gap-2">
                              {sugestao && (
                                <Button
                                  size="sm"
                                  disabled={ocupado}
                                  title={`${sugestao.motivo}. ${CONFIANCA[sugestao.confianca]}.`}
                                  onClick={() =>
                                    ligarNotas(d, sugestao.vinculos, "regra", sugestao)
                                  }
                                >
                                  Aceitar nota sugerida
                                </Button>
                              )}
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => abrir(chave, "nota")}
                              >
                                Escolher nota
                              </Button>
                              {!sugestao && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={pensando === chave}
                                  onClick={() => pedirIA(d)}
                                >
                                  {pensando === chave
                                    ? "Consultando a IA..."
                                    : "Pedir sugestão à IA"}
                                </Button>
                              )}
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => abrir(chave, "outro")}
                              >
                                Outro documento
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => abrir(chave, "justificar")}
                              >
                                Justificar
                              </Button>
                            </div>
                          )}
                          {d.vinculos.some((v) => v.id) && (
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={ocupado}
                              onClick={() =>
                                comEvento(
                                  d,
                                  (id) => removerVinculos(empresaId, id),
                                  "Documento desligado do pagamento.",
                                  d.vinculos.map((v) => v.nota_id)
                                )
                              }
                            >
                              Desligar documento
                            </Button>
                          )}
                          {pendente && soTemAnexo(d) && (
                            <p className="mt-1 text-xs text-amber-800">
                              A nota anexada parece já estar cadastrada. Aceite a sugestão para não
                              contar o custo duas vezes; se forem notas diferentes, justifique.
                            </p>
                          )}
                          {pendente && sugestoesIA[chave] && (
                            <div className="mt-2 rounded-md border border-slate-200 bg-slate-50 p-2 text-xs text-slate-700">
                              {sugestoesIA[chave].nota ? (
                                <>
                                  <p>
                                    Sugestão da IA: nota nº {sugestoesIA[chave].nota.numero || "—"}{" "}
                                    de {sugestoesIA[chave].nota.emitente || "—"},{" "}
                                    {formatBRL(sugestoesIA[chave].nota.valor)}, emitida em{" "}
                                    {dataBR(sugestoesIA[chave].nota.data_emissao)}.
                                  </p>
                                  <p>
                                    {sugestoesIA[chave].motivo} (
                                    {CONFIANCA[sugestoesIA[chave].confianca].toLowerCase()}).
                                  </p>
                                  <Button
                                    size="sm"
                                    className="mt-1"
                                    disabled={ocupado}
                                    onClick={() =>
                                      ligarUma(d, sugestoesIA[chave].nota, "ia", sugestoesIA[chave])
                                    }
                                  >
                                    Aceitar sugestão da IA
                                  </Button>
                                </>
                              ) : (
                                <p>IA: {sugestoesIA[chave].motivo}</p>
                              )}
                            </div>
                          )}
                          {sugestao && pendente && (
                            <p className="mt-1 text-xs text-slate-500">
                              Sugestão: {sugestao.motivo} (
                              {CONFIANCA[sugestao.confianca].toLowerCase()}).
                            </p>
                          )}
                        </TableCell>
                      </TableRow>

                      {aberto === chave && (
                        <TableRow>
                          <TableCell colSpan={5} className="bg-slate-50">
                            {modo === "nota" && (
                              <div className="space-y-2">
                                <Input
                                  className="max-w-md"
                                  placeholder="Buscar por fornecedor, número ou CNPJ"
                                  value={busca}
                                  onChange={(e) => setBusca(e.target.value)}
                                />
                                {candidatas(d).length === 0 ? (
                                  <p className="text-sm text-slate-500">
                                    Nenhuma nota livre encontrada. Importe o XML da nota no
                                    Financeiro ou busque as notas na Receita.
                                  </p>
                                ) : (
                                  candidatas(d).map((n) => (
                                    <div
                                      key={n.id}
                                      className="flex flex-wrap items-center gap-3 text-sm"
                                    >
                                      <span className="w-24">{dataBR(n.data_emissao)}</span>
                                      <span className="flex-1 min-w-[12rem]">
                                        {n.emit_nome || "—"} · nº {n.numero || "—"}
                                      </span>
                                      <span className="w-28 text-right">
                                        {formatBRL(dados.saldoDaNota.get(n.id))}
                                        {dados.saldoDaNota.get(n.id) < Number(n.valor_total) && (
                                          <span className="block text-xs text-slate-500">
                                            de {formatBRL(n.valor_total)}
                                          </span>
                                        )}
                                      </span>
                                      <Button
                                        size="sm"
                                        disabled={ocupado}
                                        onClick={() => ligarUma(d, n)}
                                      >
                                        Vincular
                                      </Button>
                                    </div>
                                  ))
                                )}
                              </div>
                            )}
                            {modo === "outro" && (
                              <div className="space-y-2">
                                <p className="text-sm text-slate-600">
                                  Descreva o documento (recibo, contrato, guia). Ele só resolve a
                                  pendência nas categorias que aceitam outro documento; nas que
                                  exigem nota, use a justificativa.
                                </p>
                                <Input
                                  className="max-w-md"
                                  placeholder="Ex.: recibo de aluguel de março"
                                  value={texto}
                                  onChange={(e) => setTexto(e.target.value)}
                                />
                                <Button
                                  size="sm"
                                  disabled={ocupado || texto.trim().length < 5}
                                  onClick={() =>
                                    comEvento(
                                      d,
                                      (id) =>
                                        vincularOutroDocumento(empresaId, id, {
                                          valor: d.evento.valor,
                                          descricao: texto.trim(),
                                        }),
                                      "Documento registrado."
                                    )
                                  }
                                >
                                  Registrar documento
                                </Button>
                              </div>
                            )}
                            {modo === "justificar" && (
                              <div className="space-y-2">
                                <p className="text-sm text-slate-600">
                                  Explique por que não há documento. Fica gravado quem justificou e
                                  quando.
                                </p>
                                <Textarea
                                  className="max-w-xl"
                                  rows={2}
                                  value={texto}
                                  onChange={(e) => setTexto(e.target.value)}
                                />
                                <Button
                                  size="sm"
                                  disabled={ocupado || texto.trim().length < 10}
                                  onClick={() =>
                                    comEvento(
                                      d,
                                      (id) => justificar(empresaId, id, texto.trim()),
                                      "Justificativa gravada."
                                    )
                                  }
                                >
                                  Gravar justificativa
                                </Button>
                              </div>
                            )}
                            <Button size="sm" variant="ghost" className="mt-2" onClick={fechar}>
                              Cancelar
                            </Button>
                          </TableCell>
                        </TableRow>
                      )}
                    </React.Fragment>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <RecebimentosENotas
        empresaId={empresaId}
        dados={dados}
        base={base}
        executar={executar}
        ocupado={ocupado}
      />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            Notas contra a empresa sem pagamento lançado ({dados.notasSemPagamento.length})
          </CardTitle>
        </CardHeader>
        <CardContent>
          {dados.notasSemPagamento.length === 0 ? (
            <p className="text-sm text-slate-500">Nenhuma nota do mês sem pagamento.</p>
          ) : (
            <>
              <p className="mb-3 text-sm text-slate-600">
                Pode ser conta a pagar ainda não lançada, compra que ninguém reconhece ou nota
                emitida por engano.
              </p>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Emissão</TableHead>
                    <TableHead>Fornecedor</TableHead>
                    <TableHead>Número</TableHead>
                    <TableHead className="text-right">Valor</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {dados.notasSemPagamento.map((n) => (
                    <TableRow key={n.id}>
                      <TableCell>{dataBR(n.data_emissao)}</TableCell>
                      <TableCell>{n.emit_nome || n.emit_cnpj || "—"}</TableCell>
                      <TableCell>{n.numero || "—"}</TableCell>
                      <TableCell className="text-right">{formatBRL(n.valor_total)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

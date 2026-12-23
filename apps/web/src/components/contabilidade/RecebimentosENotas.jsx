import React, { useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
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
import { situacaoPendente } from "@/lib/contabil/documentos";
import { antesDaAbertura, direcaoDaNota, notaLancavel } from "@/lib/contabil/competencia";
import {
  definirRecebimento,
  garantirEvento,
  removerVinculos,
  salvarTratamentoNota,
  sincronizarComNotas,
  vincularNotas,
} from "@/lib/contabil/dados";

const dataBR = (d) => (d ? String(d).slice(0, 10).split("-").reverse().join("/") : "—");

function rotuloDoRecebimento(d, destino) {
  if (situacaoPendente(d.situacao)) {
    return d.situacao === "divergente" ? "Nota não bate com o valor" : "Falta identificar";
  }
  if (d.vinculos.some((v) => v.nota_id)) return "Com nota emitida";
  if (destino === "saldo_anterior") return "Nota de antes da abertura";
  if (destino === "receita") return "Receita nova, sem nota";
  return d.situacao === "nao_exige" ? "Não exige nota" : "Com documento";
}

/**
 * Em competência, a receita nasce na nota emitida. Por isso todo recebimento
 * precisa dizer de onde veio, senão a mesma receita entraria duas vezes.
 */
export default function RecebimentosENotas({ empresaId, dados, base, executar, ocupado }) {
  const [escolhendo, setEscolhendo] = useState(null); // chave do recebimento
  const [busca, setBusca] = useState("");

  const recebimentos = dados.desejados
    .filter((d) => d.evento.tipo === "receita")
    .sort((a, b) => String(a.evento.data).localeCompare(String(b.evento.data)));

  const comEvento = (d, fn, mensagem, notaIds) =>
    executar(async () => {
      const eventoId = await garantirEvento(empresaId, d);
      await fn(eventoId);
      await sincronizarComNotas(empresaId, dados.mes, base, notaIds);
      setEscolhendo(null);
      setBusca("");
    }, mensagem);

  const ligar = (d, vinculos, origem, extra) =>
    comEvento(
      d,
      (id) => vincularNotas(empresaId, id, vinculos, origem, extra),
      "Nota ligada ao recebimento.",
      vinculos.map((v) => v.nota_id)
    );

  const emitidas = () => {
    const termo = busca.trim().toLowerCase();
    return dados.notas
      .filter((n) => direcaoDaNota(n) === "receita" && dados.saldoDaNota.get(n.id) > 0)
      .filter((n) => `${n.dest_nome || ""} ${n.numero || ""}`.toLowerCase().includes(termo))
      .slice(0, 12);
  };

  const tratar = (nota, mudanca) =>
    executar(async () => {
      const atual = dados.tratamentoPorNota.get(nota.id) || {};
      await salvarTratamentoNota(empresaId, nota.id, { ...atual, ...mudanca });
      await sincronizarComNotas(empresaId, dados.mes, base);
    }, "Nota atualizada.");

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            Recebimentos do mês ({dados.resumo.recebimentos_pendentes} para identificar)
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="mb-3 text-sm text-slate-600">
            A receita entra na data da nota emitida. O dinheiro que chega depois só baixa o que o
            cliente devia. Diga de onde veio cada recebimento.
          </p>
          {recebimentos.length === 0 ? (
            <p className="text-sm text-slate-500">Nenhum recebimento neste mês.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Data</TableHead>
                  <TableHead>Cliente / descrição</TableHead>
                  <TableHead className="text-right">Valor</TableHead>
                  <TableHead>Situação</TableHead>
                  <TableHead>De onde veio</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {recebimentos.map((d) => {
                  const chave = chaveDoEvento(d.evento);
                  const destino = dados.eventoPorChave.get(chave)?.recebimento_destino;
                  const sugestao = dados.sugestoes.get(chave);
                  const pendente = situacaoPendente(d.situacao);
                  const ligadas = d.vinculos.filter((v) => v.id);
                  return (
                    <React.Fragment key={chave}>
                      <TableRow>
                        <TableCell className="whitespace-nowrap">{dataBR(d.evento.data)}</TableCell>
                        <TableCell>
                          <p className="font-medium">
                            {d.evento.contraparte_nome || "Sem cliente"}
                          </p>
                          <p className="text-xs text-slate-500">{d.evento.descricao || "—"}</p>
                        </TableCell>
                        <TableCell className="text-right whitespace-nowrap">
                          {formatBRL(d.evento.valor)}
                        </TableCell>
                        <TableCell>
                          <Badge
                            className={
                              pendente
                                ? "bg-amber-100 text-amber-800"
                                : "bg-emerald-100 text-emerald-700"
                            }
                          >
                            {rotuloDoRecebimento(d, destino)}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-2">
                            {pendente && sugestao && (
                              <Button
                                size="sm"
                                disabled={ocupado}
                                title={sugestao.motivo}
                                onClick={() => ligar(d, sugestao.vinculos, "regra", sugestao)}
                              >
                                Aceitar nota sugerida
                              </Button>
                            )}
                            {pendente && (
                              <>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => {
                                    setBusca("");
                                    setEscolhendo(escolhendo === chave ? null : chave);
                                  }}
                                >
                                  Escolher nota emitida
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={ocupado}
                                  title="Baixa o saldo de Clientes que veio no balanço"
                                  onClick={() =>
                                    comEvento(
                                      d,
                                      (id) => definirRecebimento(empresaId, id, "saldo_anterior"),
                                      "Recebimento baixado do saldo de Clientes."
                                    )
                                  }
                                >
                                  Nota de antes da abertura
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={ocupado}
                                  title="Lança como receita na data do recebimento"
                                  onClick={() =>
                                    comEvento(
                                      d,
                                      (id) => definirRecebimento(empresaId, id, "receita"),
                                      "Recebimento lançado como receita."
                                    )
                                  }
                                >
                                  Receita nova, sem nota
                                </Button>
                              </>
                            )}
                            {(destino || ligadas.length > 0) && (
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={ocupado}
                                onClick={() =>
                                  comEvento(
                                    d,
                                    async (id) => {
                                      if (ligadas.length > 0) await removerVinculos(empresaId, id);
                                      if (destino) await definirRecebimento(empresaId, id, null);
                                    },
                                    "Identificação desfeita.",
                                    ligadas.map((v) => v.nota_id)
                                  )
                                }
                              >
                                Desfazer
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                      {escolhendo === chave && (
                        <TableRow>
                          <TableCell colSpan={5} className="space-y-2 bg-slate-50">
                            <Input
                              className="max-w-md"
                              placeholder="Buscar por cliente ou número"
                              aria-label="Buscar nota emitida"
                              value={busca}
                              onChange={(e) => setBusca(e.target.value)}
                            />
                            {emitidas().length === 0 && (
                              <p className="text-sm text-slate-500">
                                Nenhuma nota emitida em aberto nos últimos 120 dias. Importe o XML
                                da nota no Financeiro.
                              </p>
                            )}
                            {emitidas().map((n) => (
                              <div key={n.id} className="flex flex-wrap items-center gap-3 text-sm">
                                <span className="w-24">{dataBR(n.data_emissao)}</span>
                                <span className="flex-1 min-w-[12rem]">
                                  {n.dest_nome || "—"} · nº {n.numero || "—"}
                                </span>
                                <span className="w-36 text-right">
                                  {formatBRL(dados.saldoDaNota.get(n.id))} em aberto
                                </span>
                                <Button
                                  size="sm"
                                  disabled={ocupado}
                                  onClick={() =>
                                    ligar(d, [
                                      {
                                        nota_id: n.id,
                                        valor: Math.min(
                                          dados.saldoDaNota.get(n.id),
                                          Number(d.evento.valor)
                                        ),
                                      },
                                    ])
                                  }
                                >
                                  Ligar
                                </Button>
                              </div>
                            ))}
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

      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            Notas emitidas no mês ({dados.notasDoMes.length})
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="mb-3 text-sm text-slate-600">
            Cada nota lança o custo ou a receita na data de emissão. A categoria vem do pagamento
            ligado a ela; sem pagamento, escolha aqui. Remessa e devolução ficam de fora.
          </p>
          {dados.notasDoMes.length === 0 ? (
            <p className="text-sm text-slate-500">Nenhuma nota com emissão neste mês.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Emissão</TableHead>
                  <TableHead>Nota</TableHead>
                  <TableHead className="text-right">Valor</TableHead>
                  <TableHead className="text-right">Em aberto</TableHead>
                  <TableHead>Categoria</TableHead>
                  <TableHead>Lançar?</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {dados.notasDoMes.map(({ nota, classificacao }) => {
                  const compra = direcaoDaNota(nota) === "despesa";
                  const lanca = notaLancavel(nota, dados.tratamentoPorNota.get(nota.id));
                  const anterior = antesDaAbertura(nota, base.abertura?.data);
                  return (
                    <TableRow key={nota.id}>
                      <TableCell className="whitespace-nowrap">
                        {dataBR(nota.data_emissao)}
                      </TableCell>
                      <TableCell>
                        <p className="font-medium">
                          {compra ? "Compra" : "Venda"} · nº {nota.numero || "—"}
                        </p>
                        <p className="text-xs text-slate-500">
                          {(compra ? nota.emit_nome : nota.dest_nome) || "—"}
                          {nota.natureza_operacao ? ` · ${nota.natureza_operacao}` : ""}
                        </p>
                      </TableCell>
                      <TableCell className="text-right whitespace-nowrap">
                        {formatBRL(nota.valor_total)}
                      </TableCell>
                      <TableCell className="text-right whitespace-nowrap">
                        {lanca ? formatBRL(dados.saldoDaNota.get(nota.id)) : "—"}
                      </TableCell>
                      <TableCell>
                        <select
                          className="h-9 w-full max-w-xs rounded-md border border-slate-300 bg-white px-2 text-sm"
                          aria-label={`Categoria da nota ${nota.numero || ""}`}
                          value={classificacao.categoria_id || ""}
                          disabled={ocupado || !lanca || anterior}
                          onChange={(e) => tratar(nota, { categoria_id: e.target.value || null })}
                        >
                          <option value="">A classificar</option>
                          {base.categorias
                            .filter((c) => (c.tipo === "Receita") === !compra)
                            .map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.nome}
                              </option>
                            ))}
                        </select>
                      </TableCell>
                      <TableCell>
                        {anterior ? (
                          <span className="text-xs text-slate-500">Já está no balanço</span>
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={ocupado}
                            onClick={() => tratar(nota, { lancar: !lanca })}
                          >
                            {lanca
                              ? compra
                                ? "Não é compra"
                                : "Não é venda"
                              : compra
                                ? "Lançar como compra"
                                : "Lançar como venda"}
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </>
  );
}

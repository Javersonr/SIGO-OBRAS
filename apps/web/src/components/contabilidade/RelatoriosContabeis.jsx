import React, { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatBRL } from "@/lib/formatters";
import { balancete, conferirBalancete, dre, balanco, razao } from "@/lib/contabil/relatorios";
import { carregarPartidasAte, limitesDoMes } from "@/lib/contabil/dados";

const dataBR = (d) => (d ? String(d).slice(0, 10).split("-").reverse().join("/") : "—");
const recuo = (nivel) => ({ paddingLeft: `${(nivel - 1) * 14 + 8}px` });

function LinhasDeGrupo({ titulo, linhas, campo, total }) {
  return (
    <>
      <TableRow className="bg-slate-50">
        <TableCell className="font-semibold">{titulo}</TableCell>
        <TableCell className="text-right font-semibold">{formatBRL(total)}</TableCell>
      </TableRow>
      {linhas.map((l) => (
        <TableRow key={l.conta_id}>
          <TableCell
            style={recuo(l.nivel + 1)}
            className={l.tipo === "sintetica" ? "font-medium" : ""}
          >
            <span className="mr-2 font-mono text-xs text-slate-500">{l.codigo}</span>
            {l.nome}
          </TableCell>
          <TableCell className="text-right">{formatBRL(l[campo])}</TableCell>
        </TableRow>
      ))}
    </>
  );
}

export default function RelatoriosContabeis({ empresaId, base, mes }) {
  const [qual, setQual] = useState("balancete");
  const [partidas, setPartidas] = useState(null);
  const [erro, setErro] = useState(null);
  const [acumulado, setAcumulado] = useState(false);
  const [contaRazao, setContaRazao] = useState("");
  const { inicio, fim } = limitesDoMes(mes);

  useEffect(() => {
    let vivo = true;
    setPartidas(null);
    setErro(null);
    carregarPartidasAte(empresaId, fim)
      .then((p) => vivo && setPartidas(p))
      .catch((e) => vivo && setErro(e.message || String(e)));
    return () => {
      vivo = false;
    };
  }, [empresaId, fim]);

  const contas = base?.contas || [];
  const inicioDre = acumulado ? `${mes.slice(0, 4)}-01-01` : inicio;
  const rel = useMemo(() => {
    if (!partidas) return null;
    const linhas = balancete(contas, partidas, { inicio, fim });
    return {
      balancete: linhas,
      conferencia: conferirBalancete(linhas),
      dre: dre(contas, partidas, { inicio: inicioDre, fim }),
      balanco: balanco(contas, partidas, { ate: fim }),
    };
  }, [contas, partidas, inicio, fim, inicioDre]);

  const conta = contas.find((c) => c.id === contaRazao);
  const linhasRazao = useMemo(
    () => (conta && partidas ? razao(conta, partidas, { inicio, fim }) : null),
    [conta, partidas, inicio, fim]
  );

  if (erro) return <p className="text-sm text-red-700">{erro}</p>;
  if (!rel) return <p className="text-sm text-slate-500">Calculando...</p>;
  if (partidas.length === 0) {
    return (
      <p className="text-sm text-slate-600">
        Ainda não há lançamentos. Use o passo 3 do Fechamento para trazer o Financeiro.
      </p>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {[
          ["balancete", "Balancete"],
          ["dre", "DRE"],
          ["balanco", "Balanço"],
          ["razao", "Razão"],
        ].map(([v, rotulo]) => (
          <Button
            key={v}
            size="sm"
            variant={qual === v ? "default" : "outline"}
            onClick={() => setQual(v)}
          >
            {rotulo}
          </Button>
        ))}
        <Button size="sm" variant="ghost" onClick={() => window.print()}>
          Imprimir
        </Button>
      </div>

      {qual === "balancete" && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Balancete de {dataBR(inicio)} a {dataBR(fim)}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p
              className={`mb-3 text-sm ${rel.conferencia.confere ? "text-emerald-700" : "text-red-700"}`}
            >
              {rel.conferencia.confere
                ? `Confere: débitos e créditos do mês somam ${formatBRL(rel.conferencia.debitos)}.`
                : `NÃO confere: débitos ${formatBRL(rel.conferencia.debitos)} e créditos ${formatBRL(rel.conferencia.creditos)}.`}
            </p>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Conta</TableHead>
                  <TableHead className="text-right">Saldo anterior</TableHead>
                  <TableHead className="text-right">Débitos</TableHead>
                  <TableHead className="text-right">Créditos</TableHead>
                  <TableHead className="text-right">Saldo final</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rel.balancete.map((l) => (
                  <TableRow
                    key={l.conta_id}
                    className={l.tipo === "sintetica" ? "bg-slate-50 font-medium" : ""}
                  >
                    <TableCell style={recuo(l.nivel)}>
                      <span className="mr-2 font-mono text-xs text-slate-500">{l.codigo}</span>
                      {l.nome}
                    </TableCell>
                    <TableCell className="text-right">{formatBRL(l.saldo_anterior)}</TableCell>
                    <TableCell className="text-right">{formatBRL(l.debitos)}</TableCell>
                    <TableCell className="text-right">{formatBRL(l.creditos)}</TableCell>
                    <TableCell className="text-right">{formatBRL(l.saldo_final)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {qual === "dre" && (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-base">
              Resultado de {dataBR(inicioDre)} a {dataBR(fim)}
            </CardTitle>
            <Button size="sm" variant="outline" onClick={() => setAcumulado((a) => !a)}>
              {acumulado ? "Ver só o mês" : "Ver acumulado no ano"}
            </Button>
          </CardHeader>
          <CardContent>
            <Table>
              <TableBody>
                <LinhasDeGrupo
                  titulo="Receitas"
                  linhas={rel.dre.receitas}
                  campo="valor"
                  total={rel.dre.total_receitas}
                />
                <LinhasDeGrupo
                  titulo="Custos e despesas"
                  linhas={rel.dre.despesas}
                  campo="valor"
                  total={rel.dre.total_despesas}
                />
                <TableRow className="bg-slate-100">
                  <TableCell className="font-semibold">
                    {rel.dre.resultado >= 0 ? "Lucro do período" : "Prejuízo do período"}
                  </TableCell>
                  <TableCell className="text-right font-semibold">
                    {formatBRL(rel.dre.resultado)}
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>
            <p className="mt-3 text-xs text-slate-500">
              Resultado antes da apuração dos impostos sobre o lucro, pelo que foi pago e recebido
              no período.
            </p>
          </CardContent>
        </Card>
      )}

      {qual === "balanco" && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Balanço em {dataBR(fim)}</CardTitle>
          </CardHeader>
          <CardContent>
            <p
              className={`mb-3 text-sm ${rel.balanco.confere ? "text-emerald-700" : "text-red-700"}`}
            >
              {rel.balanco.confere
                ? "Confere: ativo = passivo + patrimônio líquido + resultado."
                : "NÃO confere: o ativo difere do passivo + patrimônio líquido + resultado."}
            </p>
            <Table>
              <TableBody>
                <LinhasDeGrupo
                  titulo="Ativo"
                  linhas={rel.balanco.ativo}
                  campo="saldo"
                  total={rel.balanco.total_ativo}
                />
                <LinhasDeGrupo
                  titulo="Passivo"
                  linhas={rel.balanco.passivo}
                  campo="saldo"
                  total={rel.balanco.total_passivo}
                />
                <LinhasDeGrupo
                  titulo="Patrimônio líquido"
                  linhas={rel.balanco.patrimonioLiquido}
                  campo="saldo"
                  total={rel.balanco.total_patrimonio_liquido}
                />
                <TableRow className="bg-slate-50">
                  <TableCell className="font-semibold">
                    Resultado acumulado ainda não transferido
                  </TableCell>
                  <TableCell className="text-right font-semibold">
                    {formatBRL(rel.balanco.resultado)}
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {qual === "razao" && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Razão da conta</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <select
              className="h-9 w-full max-w-md rounded-md border border-slate-300 bg-white px-2 text-sm"
              value={contaRazao}
              aria-label="Conta"
              onChange={(e) => setContaRazao(e.target.value)}
            >
              <option value="">Escolha a conta</option>
              {contas
                .filter((c) => c.tipo === "analitica")
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.codigo} · {c.nome}
                  </option>
                ))}
            </select>
            {linhasRazao && (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Data</TableHead>
                    <TableHead>Histórico</TableHead>
                    <TableHead className="text-right">Débito</TableHead>
                    <TableHead className="text-right">Crédito</TableHead>
                    <TableHead className="text-right">Saldo</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <TableRow className="bg-slate-50">
                    <TableCell colSpan={4}>Saldo anterior</TableCell>
                    <TableCell className="text-right">
                      {formatBRL(linhasRazao.saldo_anterior)}
                    </TableCell>
                  </TableRow>
                  {linhasRazao.linhas.map((l) => (
                    <TableRow key={l.id}>
                      <TableCell className="whitespace-nowrap">{dataBR(l.data)}</TableCell>
                      <TableCell>{l.historico}</TableCell>
                      <TableCell className="text-right">
                        {l.natureza === "D" ? formatBRL(l.valor) : ""}
                      </TableCell>
                      <TableCell className="text-right">
                        {l.natureza === "C" ? formatBRL(l.valor) : ""}
                      </TableCell>
                      <TableCell className="text-right">{formatBRL(l.saldo)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

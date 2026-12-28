import React, { useMemo, useState } from "react";
import { Link2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { criarDespesaDaNota, emSequencia, ligarNota } from "@/lib/notas-despesas-dados";
import { formatCurrency, formatarDataBR } from "./utils";

const nomeDaNota = (n) =>
  `NF ${n.numero || "S/N"} · ${n.emit_nome || n.emit_cnpj || "sem emitente"} · ${formatCurrency(n.valor_total)} · ${formatarDataBR(n.data_emissao)}`;

/** Quadro "notas × despesas" no topo das Despesas. */
export default function ConciliarNotas({
  empresaId,
  notas,
  transacoes,
  contas,
  categorias,
  soSemNota,
  onSoSemNota,
  onReload,
}) {
  const { dados, plano, erro, recarregar } = notas;
  const [aberto, setAberto] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [andamento, setAndamento] = useState("");
  const [resultado, setResultado] = useState(null);
  const [marcadas, setMarcadas] = useState([]);
  const [contaId, setContaId] = useState("");
  const [categoriaId, setCategoriaId] = useState("");
  const [vencimento, setVencimento] = useState("");
  const porId = useMemo(() => new Map((transacoes || []).map((t) => [t.id, t])), [transacoes]);

  if (erro) {
    return (
      <p className="text-sm text-red-700" role="alert">
        Não consegui conferir as notas das despesas: {erro}
      </p>
    );
  }
  if (!dados || !plano) return null;

  const fazer = async (itens, acao, feito) => {
    setOcupado(true);
    setResultado(null);
    try {
      const r = await emSequencia(itens, acao, (i, total) => setAndamento(`${i} de ${total}`));
      setResultado({
        texto: `${r.feitos} ${feito}.`,
        falhas: r.falhas,
      });
      setMarcadas([]);
      await recarregar();
      await onReload?.();
    } finally {
      setOcupado(false);
      setAndamento("");
    }
  };
  const ligar = (itens) =>
    fazer(
      itens,
      (i) => ligarNota(empresaId, i.notas[0].id, i.transacao_id),
      "nota(s) ligada(s) às despesas"
    );
  const criar = () =>
    fazer(
      marcadas,
      (id) => criarDespesaDaNota(empresaId, id, { contaId, categoriaId, vencimento }),
      "despesa(s) criada(s) em aberto"
    );
  const visiveis = plano.criar.slice(0, 200);

  return (
    <div className="rounded-lg border border-red-200 bg-red-50/50 p-4 flex flex-wrap items-center gap-3">
      <p className="flex-1 min-w-[16rem] text-sm">
        <strong className="text-red-700">{plano.pendentes.length} despesa(s) sem nota</strong>
        <span className="text-slate-600">
          {" "}
          · {plano.ligar.length} com nota certa para ligar · {plano.revisar.length} para conferir ·{" "}
          {plano.criar.length} nota(s) sem despesa
        </span>
      </p>
      <Button
        size="sm"
        variant={soSemNota ? "default" : "outline"}
        onClick={() => onSoSemNota(!soSemNota)}
      >
        {soSemNota ? "Mostrar todas" : "Ver só as sem nota"}
      </Button>
      <Button
        size="sm"
        disabled={!dados.instalada}
        title={dados.instalada ? undefined : "Falta aplicar a migração 0205 no banco"}
        onClick={() => {
          setResultado(null);
          setAberto(true);
        }}
      >
        <Link2 className="w-4 h-4 mr-1" /> Conciliar com as notas
      </Button>

      <Dialog open={aberto} onOpenChange={(v) => !ocupado && setAberto(v)}>
        <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Conciliar notas com despesas</DialogTitle>
          </DialogHeader>
          <div className="space-y-6">
            {andamento && (
              <p className="text-sm text-slate-600" role="status">
                Gravando {andamento}. Não feche esta página.
              </p>
            )}
            {resultado && (
              <div role="status" className="text-sm">
                <p className="text-emerald-700">{resultado.texto}</p>
                {resultado.falhas.map((f, i) => (
                  <p key={i} className="text-red-700">
                    Não gravou: {f}
                  </p>
                ))}
              </div>
            )}

            <section className="space-y-2">
              <h3 className="font-semibold">1. Certas: mesmo CNPJ e mesmo valor</h3>
              {plano.ligar.length === 0 ? (
                <p className="text-sm text-slate-500">Nenhuma no momento.</p>
              ) : (
                <>
                  <ul className="max-h-48 overflow-y-auto text-sm divide-y">
                    {plano.ligar.map((i) => (
                      <li key={i.transacao_id} className="py-1">
                        {porId.get(i.transacao_id)?.descricao || "Despesa"} ←{" "}
                        {nomeDaNota(i.notas[0])}
                      </li>
                    ))}
                  </ul>
                  <Button size="sm" disabled={ocupado} onClick={() => ligar(plano.ligar)}>
                    Ligar todas ({plano.ligar.length})
                  </Button>
                </>
              )}
            </section>

            <section className="space-y-2">
              <h3 className="font-semibold">2. Confira uma por uma</h3>
              {plano.revisar.length === 0 ? (
                <p className="text-sm text-slate-500">Nenhuma no momento.</p>
              ) : (
                <ul className="max-h-72 overflow-y-auto text-sm divide-y">
                  {plano.revisar.map((i) => {
                    const d = porId.get(i.transacao_id);
                    const inteira =
                      i.notas.length === 1 &&
                      Math.round(Number(i.notas[0].valor_total) * 100) ===
                        Math.round(Number(d?.valor) * 100);
                    return (
                      <li key={i.transacao_id} className="py-2 flex flex-wrap gap-2 items-center">
                        <div className="flex-1 min-w-[16rem]">
                          <p>
                            {d?.descricao || "Despesa"} · {formatCurrency(d?.valor)} ·{" "}
                            {formatarDataBR(d?.data)}
                          </p>
                          {i.notas.map((n) => (
                            <p key={n.id} className="text-slate-600">
                              {nomeDaNota(n)}
                            </p>
                          ))}
                          <p className="text-xs text-slate-500">{i.motivo}.</p>
                        </div>
                        {inteira ? (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={ocupado}
                            onClick={() => ligar([i])}
                          >
                            É esta, ligar
                          </Button>
                        ) : (
                          <span className="text-xs text-slate-500 max-w-[12rem]">
                            Valores diferentes: vincule em Contabilidade &gt; Livros contábeis &gt;
                            Documentos.
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <section className="space-y-2">
              <h3 className="font-semibold">3. Notas sem despesa lançada</h3>
              <p className="text-sm text-slate-600">
                Marque as que faltam lançar. A despesa entra em aberto. Nota já paga e lançada com
                outro valor não deve ser marcada: criaria a despesa duas vezes.
              </p>
              {visiveis.length === 0 ? (
                <p className="text-sm text-slate-500">Nenhuma no momento.</p>
              ) : (
                <>
                  <div className="flex items-center gap-2 text-sm">
                    <Checkbox
                      id="todas-as-notas"
                      disabled={ocupado}
                      checked={
                        marcadas.length > 0 &&
                        marcadas.length === visiveis.filter((c) => !c.parecidas).length
                      }
                      onCheckedChange={(v) =>
                        setMarcadas(
                          v === true
                            ? visiveis.filter((c) => !c.parecidas).map((c) => c.nota.id)
                            : []
                        )
                      }
                    />
                    <label htmlFor="todas-as-notas">Marcar todas sem despesa parecida</label>
                  </div>
                  <ul className="max-h-72 overflow-y-auto text-sm divide-y">
                    {visiveis.map(({ nota, parecidas }) => (
                      <li key={nota.id} className="py-1 flex items-start gap-2">
                        <Checkbox
                          id={`nota-${nota.id}`}
                          disabled={ocupado}
                          checked={marcadas.includes(nota.id)}
                          onCheckedChange={(v) =>
                            setMarcadas((m) =>
                              v === true ? [...m, nota.id] : m.filter((x) => x !== nota.id)
                            )
                          }
                        />
                        <label htmlFor={`nota-${nota.id}`}>
                          {nomeDaNota(nota)}
                          {parecidas > 0 && (
                            <span className="block text-xs text-amber-800">
                              Já existe despesa de mesmo valor: confira antes de criar.
                            </span>
                          )}
                        </label>
                      </li>
                    ))}
                  </ul>
                  {plano.criar.length > visiveis.length && (
                    <p className="text-xs text-slate-500">
                      Mostrando {visiveis.length} de {plano.criar.length}. As outras aparecem depois
                      destas.
                    </p>
                  )}
                  <div className="grid sm:grid-cols-3 gap-3">
                    <div>
                      <Label htmlFor="nota-conta">Conta *</Label>
                      <select
                        id="nota-conta"
                        className="w-full h-9 rounded-md border px-2 text-sm bg-white"
                        value={contaId}
                        onChange={(e) => setContaId(e.target.value)}
                      >
                        <option value="">Escolha</option>
                        {contas.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.nome}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <Label htmlFor="nota-categoria">Categoria</Label>
                      <select
                        id="nota-categoria"
                        className="w-full h-9 rounded-md border px-2 text-sm bg-white"
                        value={categoriaId}
                        onChange={(e) => setCategoriaId(e.target.value)}
                      >
                        <option value="">Definir depois</option>
                        {categorias
                          .filter((c) => c.tipo === "Despesa")
                          .map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.nome}
                            </option>
                          ))}
                      </select>
                    </div>
                    <div>
                      <Label htmlFor="nota-vencimento">Vencimento</Label>
                      <Input
                        id="nota-vencimento"
                        type="date"
                        value={vencimento}
                        onChange={(e) => setVencimento(e.target.value)}
                      />
                      <p className="text-xs text-slate-500">Vazio = data da emissão.</p>
                    </div>
                  </div>
                  <Button
                    size="sm"
                    disabled={ocupado || !contaId || marcadas.length === 0}
                    onClick={criar}
                  >
                    Criar {marcadas.length} despesa(s)
                  </Button>
                </>
              )}
            </section>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

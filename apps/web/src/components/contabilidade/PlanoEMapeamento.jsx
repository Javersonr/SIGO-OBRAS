import React, { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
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
import {
  CONTAS_TRANSITORIAS,
  codigoDoPai,
  contasQueFaltam,
  planoModeloConstrutora,
  validarPlano,
} from "@/lib/contabil/plano-modelo";
import { NATUREZAS, naturezaDevedora } from "@/lib/contabil/relatorios";
import { centavos, reais } from "@/lib/contabil/dinheiro";
import {
  importarPlano,
  salvarMapaCategoria,
  salvarMapaBanco,
  gravarAbertura,
  desfazerAbertura,
  definirContaDaFuncao,
} from "@/lib/contabil/dados";

const REGRAS = {
  exige_nota: "Exige nota fiscal",
  aceita_outro: "Aceita recibo ou outro documento",
  nao_exige: "Não exige documento",
};
const NATUREZA_POR_PALAVRA = {
  ativo: "ativo",
  passivo: "passivo",
  pl: "patrimonio_liquido",
  "patrimonio liquido": "patrimonio_liquido",
  patrimonio_liquido: "patrimonio_liquido",
  receita: "receita",
  despesa: "despesa",
  custo: "despesa",
};
const semAcento = (t) =>
  String(t)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();

// Uma conta por linha: codigo;nome;natureza;tipo  (tipo: S = sintética, A = analítica)
export function lerPlanoColado(texto) {
  const contas = [];
  const erros = [];
  String(texto)
    .split(/\r?\n/)
    .forEach((linha, i) => {
      if (!linha.trim()) return;
      const [codigo, nome, natureza, tipo] = linha.split(/[;\t]/).map((p) => p.trim());
      const nat = NATUREZA_POR_PALAVRA[semAcento(natureza || "")];
      const tp = /^s/i.test(tipo || "") ? "sintetica" : /^a/i.test(tipo || "") ? "analitica" : null;
      if (!codigo || !nome || !nat || !tp) {
        erros.push(`Linha ${i + 1}: use "código;nome;natureza;S ou A"`);
        return;
      }
      contas.push({ codigo, nome, natureza: nat, tipo: tp, funcao: null });
    });
  const codigos = new Set(contas.map((c) => c.codigo));
  for (const c of contas) c.codigo_pai = codigoDoPai(c.codigo, codigos);
  return { contas, erros };
}

function SeletorConta({ contas, valor, onChange, disabled, id, vazio }) {
  return (
    <select
      id={id}
      className="h-9 w-full max-w-sm rounded-md border border-slate-300 bg-white px-2 text-sm"
      value={valor || ""}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value || null)}
    >
      <option value="">{vazio || '— sem conta (vai para "a classificar") —'}</option>
      {contas.map((c) => (
        <option key={c.id} value={c.id}>
          {c.codigo} · {c.nome}
        </option>
      ))}
    </select>
  );
}

export default function PlanoEMapeamento({ empresaId, base, executar, ocupado }) {
  const [colado, setColado] = useState("");
  const [errosImport, setErrosImport] = useState([]);
  const [dataAbertura, setDataAbertura] = useState(`${new Date().getFullYear()}-01-01`);
  const [saldos, setSaldos] = useState({});
  const [motivoAbertura, setMotivoAbertura] = useState("");

  const analiticas = useMemo(
    () => (base?.contas || []).filter((c) => c.tipo === "analitica" && c.ativo),
    [base]
  );
  const patrimoniais = useMemo(
    () =>
      analiticas.filter(
        (c) =>
          ["ativo", "passivo", "patrimonio_liquido"].includes(c.natureza) &&
          !CONTAS_TRANSITORIAS.includes(c.funcao)
      ),
    [analiticas]
  );
  const novas = useMemo(() => (base?.contas?.length ? contasQueFaltam(base.contas) : []), [base]);
  if (!base) return null;

  const usarModelo = () =>
    executar(
      () => importarPlano(empresaId, planoModeloConstrutora()),
      "Plano de contas modelo gravado."
    );

  const importarColado = () => {
    const { contas, erros } = lerPlanoColado(colado);
    // quem importa o plano do contador mantém as contas de apoio do sistema
    const depois = new Map((base.contas || []).map((c) => [c.codigo, c]));
    for (const c of contas) {
      depois.set(c.codigo, { ...c, funcao: depois.get(c.codigo)?.funcao ?? null });
    }
    const todos = [...contas, ...contasQueFaltam([...depois.values()])];
    const problemas = [
      ...erros,
      ...validarPlano(todos).filter((e) => !e.includes("conta de apoio")),
    ];
    setErrosImport(problemas);
    if (problemas.length === 0 && contas.length > 0) {
      executar(
        () => importarPlano(empresaId, todos),
        `${contas.length} conta(s) importada(s).`
      ).then(() => setColado(""));
    }
  };

  // Saldos de abertura: ativo a débito; passivo e PL a crédito. Tem de fechar.
  const totais = patrimoniais.reduce(
    (t, c) => {
      const v = centavos(
        String(saldos[c.id] || "")
          .replace(/\./g, "")
          .replace(",", ".")
      );
      if (naturezaDevedora(c.natureza)) t.debito += v;
      else t.credito += v;
      return t;
    },
    { debito: 0, credito: 0 }
  );
  const aberturaFecha = totais.debito > 0 && totais.debito === totais.credito;
  const gravarSaldos = () => {
    const partidas = patrimoniais
      .map((c) => ({
        conta_id: c.id,
        natureza: naturezaDevedora(c.natureza) ? "D" : "C",
        valor: reais(
          centavos(
            String(saldos[c.id] || "")
              .replace(/\./g, "")
              .replace(",", ".")
          )
        ),
      }))
      .filter((p) => p.valor > 0);
    executar(
      () => gravarAbertura(empresaId, dataAbertura, partidas),
      "Saldos de abertura gravados."
    ).then(() => setSaldos({}));
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Plano de contas ({base.contas.length})</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {base.contas.length === 0 && (
            <div className="space-y-2">
              <p className="text-sm text-slate-600">
                Comece pelo modelo de construtora (cerca de 90 contas) ou cole abaixo o plano que o
                contador enviou.
              </p>
              <Button disabled={ocupado} onClick={usarModelo}>
                Usar o modelo de construtora
              </Button>
            </div>
          )}
          {novas.length > 0 && (
            <div className="space-y-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              <p>
                Faltam {novas.length} conta(s) que o sistema usa:{" "}
                {novas.map((c) => c.nome).join(", ")}. As contas que você já tem não mudam.
              </p>
              <Button
                size="sm"
                disabled={ocupado}
                onClick={() =>
                  executar(() => importarPlano(empresaId, novas), "Contas acrescentadas.")
                }
              >
                Acrescentar as contas que faltam
              </Button>
            </div>
          )}
          {novas.length === 0 &&
            base.contas.length > 0 &&
            [
              ["fornecedores", "passivo", "Qual conta é a de Fornecedores a pagar?"],
              ["clientes", "ativo", "Qual conta é a de Clientes a receber?"],
            ]
              .filter(([funcao]) => base.funcoesQueFaltam.includes(funcao))
              .map(([funcao, natureza, pergunta]) => (
                <div key={funcao} className="space-y-1">
                  <label className="text-sm font-medium" htmlFor={`funcao-${funcao}`}>
                    {pergunta}
                  </label>
                  <SeletorConta
                    id={`funcao-${funcao}`}
                    vazio="Escolha a conta"
                    contas={analiticas.filter((c) => c.natureza === natureza && !c.funcao)}
                    disabled={ocupado}
                    onChange={(contaId) =>
                      contaId &&
                      executar(
                        () => definirContaDaFuncao(empresaId, funcao, contaId),
                        "Conta definida."
                      )
                    }
                  />
                </div>
              ))}

          <details>
            <summary className="cursor-pointer text-sm font-medium">
              Importar o plano do contador (colar)
            </summary>
            <div className="mt-2 space-y-2">
              <p className="text-sm text-slate-600">
                Uma conta por linha, no formato <code>código;nome;natureza;S ou A</code>. Natureza:
                ativo, passivo, PL, receita ou despesa. S = sintética (grupo), A = analítica (recebe
                lançamento). Copiar de uma planilha também funciona.
              </p>
              <Textarea
                rows={6}
                value={colado}
                onChange={(e) => setColado(e.target.value)}
                placeholder={"1;ATIVO;ativo;S\n1.1.1.01;Caixa;ativo;A"}
              />
              {errosImport.length > 0 && (
                <ul className="list-disc pl-5 text-sm text-red-700">
                  {errosImport.slice(0, 8).map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
              )}
              <Button
                variant="outline"
                disabled={ocupado || !colado.trim()}
                onClick={importarColado}
              >
                Importar
              </Button>
            </div>
          </details>

          {base.contas.length > 0 && (
            <div className="max-h-96 overflow-auto rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Código</TableHead>
                    <TableHead>Conta</TableHead>
                    <TableHead>Natureza</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {base.contas.map((c) => (
                    <TableRow key={c.id}>
                      <TableCell className="whitespace-nowrap font-mono text-xs">
                        {c.codigo}
                      </TableCell>
                      <TableCell className={c.tipo === "sintetica" ? "font-semibold" : ""}>
                        {c.nome}
                        {c.funcao && (
                          <span className="ml-2 text-xs text-slate-500">
                            (conta de apoio do sistema)
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-sm text-slate-600">
                        {NATUREZAS[c.natureza]}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {base.contas.length > 0 && (
        <>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                Categorias do Financeiro → conta contábil e documento exigido
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="mb-3 text-sm text-slate-600">
                Diga em qual conta cada categoria é lançada e que documento ela exige. Folha,
                impostos e tarifas bancárias normalmente aceitam outro documento; empréstimos,
                aportes e rendimentos de aplicação não exigem. Receita de obra ou de venda exige
                nota: é a nota que lança a receita.
              </p>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Categoria</TableHead>
                    <TableHead>Conta contábil</TableHead>
                    <TableHead>Documento</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {base.categorias.map((cat) => {
                    const mapa = base.mapaCategorias.find((m) => m.categoria_id === cat.id);
                    const natureza = cat.tipo === "Receita" ? "receita" : "despesa";
                    const regra = mapa?.regra_documento || "exige_nota";
                    const opcoes = analiticas.filter(
                      (c) =>
                        c.natureza === natureza ||
                        c.natureza === "ativo" ||
                        c.natureza === "passivo"
                    );
                    return (
                      <TableRow key={cat.id}>
                        <TableCell>
                          {cat.nome} <span className="text-xs text-slate-500">({cat.tipo})</span>
                        </TableCell>
                        <TableCell>
                          <SeletorConta
                            contas={opcoes}
                            valor={mapa?.conta_id}
                            disabled={ocupado}
                            onChange={(conta_id) =>
                              executar(() =>
                                salvarMapaCategoria(empresaId, cat.id, {
                                  conta_id,
                                  regra_documento: regra,
                                })
                              )
                            }
                          />
                        </TableCell>
                        <TableCell>
                          <select
                            className="h-9 rounded-md border border-slate-300 bg-white px-2 text-sm"
                            value={regra}
                            disabled={ocupado}
                            aria-label={`Documento exigido para ${cat.nome}`}
                            onChange={(e) =>
                              executar(() =>
                                salvarMapaCategoria(empresaId, cat.id, {
                                  conta_id: mapa?.conta_id,
                                  regra_documento: e.target.value,
                                })
                              )
                            }
                          >
                            {Object.entries(REGRAS).map(([v, rotulo]) => (
                              <option key={v} value={v}>
                                {rotulo}
                              </option>
                            ))}
                          </select>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                Bancos e caixas do Financeiro → conta contábil
              </CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Conta do Financeiro</TableHead>
                    <TableHead>Conta contábil</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {base.bancos.map((b) => (
                    <TableRow key={b.id}>
                      <TableCell>
                        {b.nome} <span className="text-xs text-slate-500">({b.tipo})</span>
                      </TableCell>
                      <TableCell>
                        <SeletorConta
                          contas={analiticas.filter(
                            (c) => c.natureza === "ativo" || c.natureza === "passivo"
                          )}
                          valor={
                            base.mapaBancos.find((m) => m.conta_financeira_id === b.id)?.conta_id
                          }
                          disabled={ocupado}
                          onChange={(contaId) =>
                            executar(() => salvarMapaBanco(empresaId, b.id, contaId))
                          }
                        />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Saldos de abertura</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {base.abertura ? (
                <>
                  <p className="text-sm text-slate-600">
                    Saldos gravados com data de{" "}
                    {String(base.abertura.data).slice(0, 10).split("-").reverse().join("/")}. Se
                    houver erro, desfaça e digite de novo: o sistema estorna os saldos e guarda o
                    motivo. Só dá para desfazer com todos os meses abertos.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Input
                      className="max-w-md"
                      placeholder="Motivo para desfazer"
                      aria-label="Motivo para desfazer os saldos de abertura"
                      value={motivoAbertura}
                      onChange={(e) => setMotivoAbertura(e.target.value)}
                    />
                    <Button
                      variant="outline"
                      disabled={ocupado || motivoAbertura.trim().length < 10}
                      onClick={() =>
                        executar(
                          () =>
                            desfazerAbertura(empresaId, motivoAbertura.trim()).then(() =>
                              setMotivoAbertura("")
                            ),
                          "Saldos de abertura desfeitos."
                        )
                      }
                    >
                      Desfazer saldos de abertura
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  <p className="text-sm text-slate-600">
                    Digite os saldos do último balanço (ex.: 31/12 do ano anterior). O total do
                    ativo tem de ser igual ao do passivo mais o patrimônio líquido. A data é o
                    primeiro dia da contabilidade: nota emitida antes dela não vira custo nem
                    receita, porque já está no balanço.
                  </p>
                  <div className="flex items-center gap-2">
                    <label className="text-sm" htmlFor="data-abertura">
                      Data da abertura
                    </label>
                    <Input
                      id="data-abertura"
                      type="date"
                      className="w-44"
                      value={dataAbertura}
                      onChange={(e) => setDataAbertura(e.target.value)}
                    />
                  </div>
                  <div className="max-h-80 overflow-auto rounded-md border">
                    <Table>
                      <TableBody>
                        {patrimoniais.map((c) => (
                          <TableRow key={c.id}>
                            <TableCell className="font-mono text-xs">{c.codigo}</TableCell>
                            <TableCell>
                              {c.nome}{" "}
                              <span className="text-xs text-slate-500">
                                ({NATUREZAS[c.natureza]})
                              </span>
                            </TableCell>
                            <TableCell className="w-44">
                              <Input
                                inputMode="decimal"
                                placeholder="0,00"
                                aria-label={`Saldo de ${c.nome}`}
                                value={saldos[c.id] || ""}
                                onChange={(e) =>
                                  setSaldos((s) => ({ ...s, [c.id]: e.target.value }))
                                }
                              />
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                  <p className={`text-sm ${aberturaFecha ? "text-emerald-700" : "text-slate-600"}`}>
                    Ativo: {formatBRL(reais(totais.debito))} · Passivo + PL:{" "}
                    {formatBRL(reais(totais.credito))}
                    {totais.debito !== totais.credito &&
                      ` · Diferença: ${formatBRL(reais(Math.abs(totais.debito - totais.credito)))}`}
                  </p>
                  <Button
                    disabled={ocupado || !aberturaFecha || !dataAbertura}
                    onClick={gravarSaldos}
                  >
                    Gravar saldos de abertura
                  </Button>
                </>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

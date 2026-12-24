import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Loader2,
  Minus,
  PackageCheck,
  Plus,
  Shield,
  ShieldCheck,
  Wrench,
} from "lucide-react";
import { toast } from "sonner";
import { sigo, supabase } from "@/api/sigoClient";
import CampoQuantidade from "@/components/ferramental/CampoQuantidade";
import EscolherPeca, { PecaDaLinha } from "@/components/ferramental/EscolherPeca";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { vazioENulo } from "@/lib/campos-vazios";
import { hojeLocalISO } from "@/lib/data-calendario";
import { gravar, porQueNaoGravou } from "@/lib/ferramental-movimento";
import { estaLivre, estaNoCaminhao, somarUnidades, unidades } from "@/lib/ferramental-peca";
import {
  aindaPodeMudar,
  itensDaFuncao,
  itensDoPedido,
  itensMarcados,
  jaSaiu,
  montarPedido,
  resumoDoPedido,
  separarPecas,
  sobras,
  tipoDoPedido,
  trocarPeca,
} from "@/lib/ferramental-pedido";
import { listaDoCaminhao } from "@/lib/ferramentas-do-caminhao";
import { formatarDataBR } from "@/lib/financeiro-utils";

const ABAS = [
  {
    tipo: "Ferramenta",
    rotulo: "Ferramentas",
    icone: Wrench,
    aberta: "text-blue-700 border-blue-200",
    contagem: "bg-blue-100 text-blue-700",
    numeros: { numero_laudo: "Nº Laudo", numero_serie: "Nº Série" },
    titulo: "Laudo/Série",
    avulso: "Nome da ferramenta...",
  },
  {
    tipo: "EPI",
    rotulo: "EPIs",
    icone: Shield,
    aberta: "text-green-700 border-green-200",
    contagem: "bg-green-100 text-green-700",
    numeros: { ca: "Nº do C.A.", numero_serie: "Nº Série" },
    titulo: "C.A./Série",
    avulso: "Nome do EPI...",
  },
];
const abaDe = ({ tipo }) => ABAS[tipo === "EPI" ? 1 : 0];
const AVULSO = { descricao: "", quantidade: 1 };
const CAMPO =
  "w-full border border-slate-300 rounded px-1.5 py-0.5 text-xs bg-white outline-none focus:border-blue-400";

/**
 * O pedido de entrega, para um funcionário ou para um caminhão (`caminhao`). Quem pede confere a lista; quem entrega é
 * o almoxarife. `entregaExistente`: o pedido que está sendo mudado.
 */
export default function SolicitarEntregaFerramentasModal({
  open,
  onOpenChange,
  funcionario,
  funcao,
  caminhao,
  onTrocarCaminhao,
  empresaAtiva,
  user,
  onSuccess,
  entregaExistente,
}) {
  const [aba, setAba] = useState(ABAS[0]);
  const [estoque, setEstoque] = useState(null); // { pecas, livres, jaTem, pedido, esperando }, como estava ao abrir
  const [itens, setItens] = useState([]);
  const [avulso, setAvulso] = useState(AVULSO);
  const [observacoes, setObservacoes] = useState("");
  const [salvando, setSalvando] = useState(false);

  // ── Bloqueio operacional SST (ASO) ────────────────────────────────────────
  const [aptidao, setAptidao] = useState(null); // {apto, motivos, liberado_excepcionalmente, liberacao}
  const [mostrarLiberar, setMostrarLiberar] = useState(false);
  const [motivoLiberacao, setMotivoLiberacao] = useState("");
  const [liberando, setLiberando] = useState(false);

  const perfilUsuario = user?.perfil || (user?.role === "admin" ? "Admin" : "");
  const podeLiberar = ["Admin", "Admin Holding", "Gestor"].includes(perfilUsuario);

  const checarAptidao = useCallback(async () => {
    if (!funcionario?.id || !supabase) return;
    try {
      const { data, error } = await supabase.rpc("funcionario_apto_campo", {
        p_funcionario_id: funcionario.id,
      });
      if (error) throw error;
      setAptidao(data);
    } catch (err) {
      // falha técnica não trava a operação (fail-open); o trigger airtight é fase 2
      console.error("Erro ao checar aptidão SST:", err);
      setAptidao(null);
    }
  }, [funcionario?.id]);

  const handleLiberar = async () => {
    if (motivoLiberacao.trim().length < 5) {
      toast.error("Justifique a liberação (mín. 5 caracteres)");
      return;
    }
    setLiberando(true);
    try {
      const { error } = await supabase.rpc("liberar_sst", {
        p_funcionario_id: funcionario.id,
        p_motivo: motivoLiberacao.trim(),
        p_liberado_por_email: user?.email || "",
        p_liberado_por_nome: user?.full_name || user?.email || "",
        p_perfil: perfilUsuario,
        p_dias_validade: 30,
      });
      if (error) throw error;
      toast.success("Liberado excepcionalmente. Entrega permitida por 30 dias.");
      setMostrarLiberar(false);
      setMotivoLiberacao("");
      await checarAptidao();
    } catch (err) {
      toast.error("Erro ao liberar: " + (err?.message || "tente de novo"));
    } finally {
      setLiberando(false);
    }
  };

  useEffect(() => {
    if (open && funcionario?.id) {
      setMostrarLiberar(false);
      setMotivoLiberacao("");
      checarAptidao();
    } else {
      setAptidao(null);
    }
  }, [open, funcionario?.id, checarAptidao]);

  const ler = async () => {
    const { Ferramenta, Caminhao, CaminhaoCampoObrigatorio, EntregaFerramental } = sigo.entities;
    const empresa_id = empresaAtiva.id;
    const deQuem = caminhao ? { caminhao_id: caminhao.id } : { funcionario_id: funcionario.id };
    const [pecas, caminhoes, pedido, campos, esperando] = await Promise.all([
      Ferramenta.filter({ empresa_id, ativo: true }),
      Caminhao.filter({ empresa_id, ativo: true }),
      entregaExistente && EntregaFerramental.get(entregaExistente.id),
      caminhao && !entregaExistente
        ? CaminhaoCampoObrigatorio.filter({ caminhao_id: caminhao.id })
        : [],
      entregaExistente
        ? []
        : EntregaFerramental.filter({ empresa_id, ...deQuem, status: "Pendente" }),
    ]);
    const livres = pecas.filter((peca) => estaLivre(peca, caminhoes));
    const jaTem = pecas.filter((peca) =>
      caminhao ? estaNoCaminhao(peca, caminhao) : peca.funcionario_id === funcionario.id
    );
    const pede = caminhao ? listaDoCaminhao(campos, pecas) : itensDaFuncao(funcao);
    const jaPedido = esperando.flatMap(itensDoPedido).filter((item) => !jaSaiu(item));
    return {
      estoque: { pecas, livres, jaTem, pedido, esperando },
      itens: pedido
        ? separarPecas(itensDoPedido(pedido), livres).map((l) => ({ ...l, selecionado: true }))
        : montarPedido(pede, [...jaTem, ...jaPedido], livres),
    };
  };

  useEffect(() => {
    if (!open || !empresaAtiva?.id) return;
    let aberta = true;
    setAba(ABAS[0]);
    setEstoque(null);
    setItens([]);
    setAvulso(AVULSO);
    setObservacoes("");
    ler()
      .then((lido) => {
        if (!aberta) return;
        if (entregaExistente && !aindaPodeMudar(lido.estoque.pedido)) {
          toast.error("O almoxarife já mexeu neste pedido. Para pedir mais, faça outro.");
          onOpenChange(false);
          return;
        }
        setEstoque(lido.estoque);
        setItens(lido.itens);
        setObservacoes(lido.estoque.pedido?.observacoes || "");
        // só tem EPI: abre na aba deles
        if (lido.itens.length > 0) setAba(ABAS.find((a) => lido.itens.some((l) => abaDe(l) === a)));
      })
      .catch((erro) => {
        console.error("Erro ao carregar ferramentas/EPIs:", erro);
        toast.error("Não deu para carregar. Confira a internet, feche e abra de novo.");
      });
    return () => {
      aberta = false;
    };
  }, [open, empresaAtiva?.id, entregaExistente?.id, funcionario?.id, caminhao?.id]);

  const linhasDa = (qual) => itens.filter((linha) => abaDe(linha) === qual);
  const marcados = itens.filter((linha) => linha.selecionado);
  // o exame vencido barra a ferramenta; o EPI protege a pessoa e pode sair
  const bloqueado = aptidao?.apto === false && marcados.some((linha) => linha.tipo !== "EPI");

  const mudar = (linha, dados) =>
    setItens(itens.map((outra) => (outra === linha ? { ...linha, ...dados } : outra)));
  const marcarTodos = (selecionado) =>
    setItens(itens.map((linha) => (abaDe(linha) === aba ? { ...linha, selecionado } : linha)));

  const adicionar = (item) => {
    const novas = separarPecas([item], sobras(estoque.livres, itens));
    setItens([...novas.map((linha) => ({ ...linha, selecionado: true })), ...itens]);
    setAba(abaDe(novas[0]));
  };
  const adicionarAvulso = () => {
    if (!avulso.descricao.trim() || !estoque) return;
    adicionar({ ...avulso, descricao: avulso.descricao.trim(), tipo: aba.tipo });
    setAvulso(AVULSO);
  };

  const handleSolicitar = async () => {
    if (marcados.some((linha) => !linha.descricao.trim())) {
      toast.error("Há um item sem nome. Escreva o nome ou desmarque.");
      return;
    }
    setSalvando(true);
    try {
      const dados = {
        tipo: tipoDoPedido(marcados),
        itens: itensMarcados(itens, estoque.pecas),
        observacoes,
      };
      if (entregaExistente) {
        const { id, updated_at } = estoque.pedido;
        await gravar([
          {
            tabela: "entrega_ferramental",
            id,
            antes: { updated_at },
            dados: { ...dados, status: "Pendente" },
          },
        ]);
        toast.success("Solicitação atualizada!");
      } else {
        const destino = caminhao
          ? {
              tipo_destinatario: "Caminhão",
              caminhao_id: caminhao.id,
              caminhao_placa: caminhao.placa,
              caminhao_modelo: caminhao.modelo,
            }
          : {
              funcionario_id: funcionario.id,
              funcionario_nome: funcionario.nome_completo,
              funcao_id: funcionario.funcao_id,
              funcao_nome: funcionario.funcao_nome || funcao?.nome,
            };
        const novo = vazioENulo({
          ...dados,
          ...destino,
          empresa_id: empresaAtiva.id,
          status: "Pendente",
          solicitante_nome: user?.full_name,
          solicitante_email: user?.email,
          data_solicitacao: hojeLocalISO(),
        });
        await gravar([{ tabela: "entrega_ferramental", dados: novo }]);
        toast.success("Solicitação criada! O almoxarife verá no módulo Ferramental.");
      }
      onSuccess ? onSuccess() : onOpenChange(false);
    } catch (erro) {
      console.error("Erro ao gravar a solicitação:", erro);
      toast.error(porQueNaoGravou(erro));
    } finally {
      setSalvando(false);
    }
  };

  const renderLinha = (linha) => {
    const idx = itens.indexOf(linha);
    const peca = estoque.pecas.find((p) => p.id === linha.ferramenta_id);
    return (
      <tr
        key={idx}
        className={`border-t border-slate-100 ${linha.selecionado ? "bg-white" : "bg-slate-50"}`}
      >
        <td className="px-3 py-2 align-top">
          <input
            type="checkbox"
            checked={linha.selecionado}
            onChange={(e) => mudar(linha, { selecionado: e.target.checked })}
            className="w-4 h-4 accent-blue-600 cursor-pointer"
          />
        </td>
        <td className="px-3 py-2 align-top">
          {peca ? (
            <div className="px-1 py-0.5 text-sm font-medium text-slate-800">{linha.descricao}</div>
          ) : (
            <input
              type="text"
              value={linha.descricao}
              onChange={(e) => mudar(linha, { descricao: e.target.value })}
              className="w-full text-sm font-medium text-slate-800 border border-transparent hover:border-slate-300 focus:border-blue-400 rounded px-1 py-0.5 bg-transparent focus:bg-white outline-none"
              title="Clique para editar"
            />
          )}
          <PecaDaLinha
            nome={linha.descricao}
            peca={peca}
            opcoes={() =>
              sobras(
                estoque.livres,
                itens.filter((outra) => outra !== linha)
              )
            }
            onEscolher={(escolhida) => {
              const novas = trocarPeca(linha, escolhida).map((l) => ({
                ...l,
                selecionado: true,
                aParte: !l.ferramenta_id,
              }));
              setItens(itens.flatMap((outra) => (outra === linha ? novas : [outra])));
              setAba(abaDe(escolhida));
            }}
          />
        </td>
        <td className="px-3 py-2 align-top space-y-1">
          {Object.entries(aba.numeros).map(([campo, dica]) => (
            <input
              key={campo}
              type="text"
              placeholder={dica}
              value={linha[campo] || ""}
              onChange={(e) => mudar(linha, { [campo]: e.target.value })}
              className={CAMPO}
            />
          ))}
        </td>
        <td className="px-3 py-2 align-top">
          <div className="flex items-center justify-center gap-1">
            <button
              type="button"
              aria-label="Menos um"
              onClick={() => mudar(linha, { quantidade: linha.quantidade - 1 })}
              disabled={!linha.selecionado || linha.quantidade <= 1}
              className="w-6 h-6 flex items-center justify-center rounded border border-slate-300 hover:bg-slate-100 disabled:opacity-30 disabled:cursor-not-allowed"
            >
              <Minus className="w-3 h-3" />
            </button>
            <CampoQuantidade
              valor={linha.quantidade}
              onChange={(quantidade) => mudar(linha, { quantidade })}
              disabled={!linha.selecionado}
              className="w-12 text-center text-sm border border-slate-300 rounded px-1 py-0.5 disabled:opacity-30 disabled:cursor-not-allowed"
            />
            <button
              type="button"
              aria-label="Mais um"
              onClick={() => mudar(linha, { quantidade: linha.quantidade + 1 })}
              disabled={!linha.selecionado}
              className="w-6 h-6 flex items-center justify-center rounded border border-slate-300 hover:bg-slate-100 disabled:opacity-30 disabled:cursor-not-allowed"
            >
              <Plus className="w-3 h-3" />
            </button>
          </div>
        </td>
      </tr>
    );
  };

  const renderTabela = (linhas) => (
    <div className="border border-slate-200 rounded-lg overflow-hidden">
      <table className="w-full text-sm">
        <thead className="bg-slate-50">
          <tr>
            <th className="px-3 py-2 w-8"></th>
            <th className="px-3 py-2 text-left text-xs font-semibold text-slate-600">Item</th>
            <th className="px-3 py-2 text-left text-xs font-semibold text-slate-600 w-32">
              {aba.titulo}
            </th>
            <th className="px-3 py-2 text-center text-xs font-semibold text-slate-600 w-36">
              Qtd. Solicitada
            </th>
          </tr>
        </thead>
        <tbody>{linhas.map(renderLinha)}</tbody>
      </table>
    </div>
  );

  const daAba = linhasDa(aba);
  const principais = daAba.filter((linha) => !linha.aParte);
  const aParte = daAba.filter((linha) => linha.aParte);
  const jaTem = (estoque?.jaTem ?? []).filter((peca) => abaDe(peca) === aba);
  const [ferr, epis] = ABAS.map((qual) => marcados.filter((l) => abaDe(l) === qual).length);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-full h-full overflow-y-auto p-0"
        data-fullscreen-modal
      >
        <SheetHeader className="px-6 py-4 border-b sticky top-0 bg-white z-10">
          <SheetTitle>
            {entregaExistente
              ? "Editar Solicitação de Entrega"
              : caminhao
                ? "Solicitar Entrega para Caminhão"
                : "Solicitar Entrega de Ferramentas/EPIs"}
          </SheetTitle>
          {caminhao ? (
            <p className="text-sm text-slate-500">
              Caminhão: <strong>{caminhao.placa}</strong>
              {caminhao.modelo && ` — ${caminhao.modelo}`}
              {onTrocarCaminhao && (
                <button onClick={onTrocarCaminhao} className="ml-3 text-xs text-blue-600 underline">
                  Trocar
                </button>
              )}
            </p>
          ) : (
            <p className="text-sm text-slate-500">
              Funcionário: <strong>{funcionario?.nome_completo}</strong> — Função:{" "}
              <strong>{funcao?.nome}</strong>
            </p>
          )}
        </SheetHeader>

        <div className="p-6 space-y-5">
          {/* Bloqueio operacional SST (ASO vencido) */}
          {aptidao && !aptidao.apto && (
            <div className="bg-red-50 border border-red-300 rounded-lg p-4 space-y-3">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-5 h-5 text-red-600 flex-shrink-0 mt-0.5" />
                <div className="text-sm text-red-800">
                  <p className="font-semibold">
                    Funcionário não pode receber ferramenta / ir a campo
                  </p>
                  <ul className="list-disc list-inside mt-1">
                    {(Array.isArray(aptidao.motivos) ? aptidao.motivos : []).map((m, i) => (
                      <li key={i}>{m}</li>
                    ))}
                  </ul>
                  <p className="mt-1">Os EPIs podem sair: deixe só eles marcados.</p>
                </div>
              </div>
              {podeLiberar && !mostrarLiberar && (
                <Button
                  size="sm"
                  variant="outline"
                  className="border-red-300 text-red-700 hover:bg-red-100"
                  onClick={() => setMostrarLiberar(true)}
                >
                  Liberar excepcionalmente (Admin)
                </Button>
              )}
              {podeLiberar && mostrarLiberar && (
                <div className="space-y-2">
                  <textarea
                    value={motivoLiberacao}
                    onChange={(e) => setMotivoLiberacao(e.target.value)}
                    rows={2}
                    placeholder="Justificativa da liberação (obrigatória, fica registrada)..."
                    className="w-full border border-red-300 rounded-lg px-3 py-2 text-sm"
                  />
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      onClick={handleLiberar}
                      disabled={liberando}
                      className="bg-red-600 hover:bg-red-700 text-white gap-2"
                    >
                      {liberando && <Loader2 className="w-4 h-4 animate-spin" />}
                      Confirmar liberação (30 dias)
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setMostrarLiberar(false)}>
                      Cancelar
                    </Button>
                  </div>
                </div>
              )}
              {!podeLiberar && (
                <p className="text-xs text-red-600">
                  Apenas Admin/Gestor pode liberar excepcionalmente.
                </p>
              )}
            </div>
          )}
          {aptidao && aptidao.apto && aptidao.liberado_excepcionalmente && (
            <div className="bg-amber-50 border border-amber-300 rounded-lg p-3 flex items-start gap-2">
              <ShieldCheck className="w-5 h-5 text-amber-600 flex-shrink-0 mt-0.5" />
              <div className="text-sm text-amber-800">
                <p className="font-semibold">Liberado excepcionalmente</p>
                <p className="text-xs">
                  {aptidao.liberacao?.motivo} — por {aptidao.liberacao?.liberado_por}
                </p>
              </div>
            </div>
          )}

          {estoque?.esperando.length > 0 && (
            <div className="bg-amber-50 border border-amber-300 rounded-lg p-3 text-sm text-amber-800">
              <p className="font-semibold">Já há pedido esperando a entrega</p>
              {estoque.esperando.map((outro) => (
                <p key={outro.id}>
                  De {formatarDataBR(outro.data_solicitacao)}: {resumoDoPedido(outro)}
                </p>
              ))}
              <p>A lista abaixo já vem sem o que foi pedido.</p>
            </div>
          )}

          {/* Abas Ferramentas / EPIs */}
          <div className="flex gap-1 bg-slate-100 p-1 rounded-lg">
            {ABAS.map((qual) => {
              const linhas = linhasDa(qual);
              const aberta = qual === aba;
              return (
                <button
                  key={qual.tipo}
                  onClick={() => setAba(qual)}
                  className={`flex-1 flex items-center justify-center gap-2 py-2 px-3 rounded-md text-sm font-medium transition-all ${aberta ? `bg-white shadow-sm border ${qual.aberta}` : "text-slate-600 hover:text-slate-800"}`}
                >
                  <qual.icone className="w-4 h-4" />
                  {qual.rotulo}
                  {linhas.length > 0 && (
                    <span
                      className={`text-xs rounded-full px-1.5 py-0.5 font-semibold ${aberta ? qual.contagem : "bg-slate-200 text-slate-600"}`}
                    >
                      {linhas.filter((l) => l.selecionado).length}/{linhas.length}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {!estoque ? (
            <p className="py-8 text-center text-sm text-slate-500">Carregando...</p>
          ) : (
            <div className="space-y-4">
              <div>
                <label className="text-sm font-semibold text-slate-700 block">
                  Buscar no estoque
                </label>
                <EscolherPeca
                  pecas={sobras(estoque.livres, itens)}
                  onEscolher={({ id, descricao, tipo }) =>
                    adicionar({ ferramenta_id: id, descricao, tipo, quantidade: 1 })
                  }
                />
              </div>

              {estoque.pedido?.status === "Cancelada" && (
                <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                  Este pedido foi cancelado. Ao salvar, ele volta para a fila do almoxarife.
                </p>
              )}

              {jaTem.length > 0 && (
                <details className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-600">
                  <summary className="cursor-pointer font-medium">
                    {caminhao ? "Já está neste caminhão" : "Já está com o funcionário"} (
                    {somarUnidades(jaTem)})
                  </summary>
                  <ul className="mt-2 space-y-1 text-xs">
                    {jaTem.map((peca) => (
                      <li key={peca.id}>
                        {unidades(peca) > 1 && `${unidades(peca)} x `}
                        {peca.descricao} <span className="text-slate-400">{peca.codigo}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-slate-700">O que vai</span>
                  {daAba.length > 0 && (
                    <div className="flex gap-2">
                      <button
                        onClick={() => marcarTodos(true)}
                        className="text-xs text-blue-600 hover:underline"
                      >
                        Todos
                      </button>
                      <button
                        onClick={() => marcarTodos(false)}
                        className="text-xs text-slate-500 hover:underline"
                      >
                        Nenhum
                      </button>
                    </div>
                  )}
                </div>
                {principais.length > 0 && renderTabela(principais)}
                {aParte.length > 0 && (
                  <>
                    <p className="pt-2 text-sm text-amber-700">
                      Faltam, mas não há peça livre no cadastro ({aParte.length}). Marque o que
                      precisa ir mesmo assim.
                    </p>
                    {renderTabela(aParte)}
                  </>
                )}
                {daAba.length === 0 && (
                  <div className="p-4 bg-amber-50 border border-amber-200 rounded-lg text-sm text-amber-700 text-center">
                    Nada nesta lista. Busque no estoque ou adicione um item avulso.
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Resumo */}
          {marcados.length > 0 && (
            <div className="bg-blue-50 border border-blue-200 rounded-lg px-4 py-2 flex items-center gap-2">
              <PackageCheck className="w-4 h-4 text-blue-600 flex-shrink-0" />
              <span className="text-sm text-blue-700">
                <strong>{marcados.length}</strong> item(ns) selecionado(s) para entrega
                {ferr > 0 && epis > 0 && (
                  <span className="text-blue-500 ml-1">
                    ({ferr} ferr. + {epis} EPIs)
                  </span>
                )}
              </span>
            </div>
          )}

          {/* Adicionar item avulso */}
          <div>
            <label className="text-sm font-semibold text-slate-700 mb-2 block">
              Adicionar item avulso
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                placeholder={aba.avulso}
                value={avulso.descricao}
                onChange={(e) => setAvulso({ ...avulso, descricao: e.target.value })}
                onKeyDown={(e) => e.key === "Enter" && adicionarAvulso()}
                className="flex-1 border border-slate-300 rounded-lg px-3 py-1.5 text-sm"
              />
              <CampoQuantidade
                valor={avulso.quantidade}
                onChange={(quantidade) => setAvulso({ ...avulso, quantidade })}
                className="w-16 border border-slate-300 rounded-lg px-2 py-1.5 text-sm text-center"
              />
              <Button
                size="sm"
                aria-label="Adicionar item avulso"
                onClick={adicionarAvulso}
                disabled={!avulso.descricao.trim() || !estoque}
                className="bg-blue-600 hover:bg-blue-700 text-white px-3"
              >
                <Plus className="w-4 h-4" />
              </Button>
            </div>
          </div>

          {/* Observações */}
          <div>
            <label className="text-sm font-semibold text-slate-700 mb-1 block">
              Observações (opcional)
            </label>
            <textarea
              value={observacoes}
              onChange={(e) => setObservacoes(e.target.value)}
              rows={3}
              placeholder="Ex: Funcionário iniciando na obra X, entregar com urgência..."
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm resize-none"
            />
          </div>

          {/* Ações */}
          <div className="flex gap-3 pt-2">
            <Button variant="outline" onClick={() => onOpenChange(false)} className="flex-1">
              Cancelar
            </Button>
            <Button
              onClick={handleSolicitar}
              disabled={salvando || !open || marcados.length === 0 || bloqueado}
              className="flex-1 bg-blue-600 hover:bg-blue-700 text-white gap-2"
            >
              {salvando ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <PackageCheck className="w-4 h-4" />
              )}
              {salvando
                ? "Salvando..."
                : entregaExistente
                  ? `Salvar Alterações (${marcados.length})`
                  : `Solicitar Entrega (${marcados.length})`}
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}

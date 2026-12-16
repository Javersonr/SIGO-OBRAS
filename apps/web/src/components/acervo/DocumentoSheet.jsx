import React, { useEffect, useRef, useState } from "react";
import { sigo } from "@/api/sigoClient";
import { refDoUpload, nomeDoArquivo } from "@/lib/anexo-ref";
import AnexoViewer from "@/components/shared/AnexoViewer";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import { FileText, Loader2, Plus, Sparkles, Trash2, Upload, X, AlertTriangle } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  ATIVIDADES,
  CATEGORIAS,
  TIPOS_DOC,
  fmtMoeda,
  numeroOuNull,
  rotuloDocumento,
} from "./acervo-utils";
import {
  BUCKET_ACERVO,
  LIMITE_PDF,
  gravarDocumentoAcervo,
  novaChave,
  paraForm,
  quantParaForm,
  quantVazia,
  validarFormAcervo,
} from "./documento-form";
import { aplicarLeituraAtestado, catJaNoAcervo } from "./leitura-atestado";
import { lerComIA } from "@/lib/leitura-ia";

export { BUCKET_ACERVO, LIMITE_PDF };
const SEM_PROFISSIONAL = "__nenhum";

function Secao({ titulo, children, className }) {
  return (
    <section className={cn("space-y-3", className)}>
      <h3 className="border-b border-slate-200 pb-1 text-sm font-semibold text-slate-700">
        {titulo}
      </h3>
      {children}
    </section>
  );
}

function CampoForm({ label, children, className }) {
  return (
    <div className={cn("space-y-1", className)}>
      <Label className="text-xs text-slate-600">{label}</Label>
      {children}
    </div>
  );
}

/**
 * Criar/editar um documento do acervo (CAT, atestado, CAO, CAT profissional)
 * com códigos CREA e quantitativos. Grava só o que mudou.
 *
 * IA (16/12): ao anexar o PDF de um documento NOVO a IA lê sozinha e preenche os campos vazios e
 * os quantitativos (função ler-documento-ia); em qualquer documento com arquivo, "Ler com IA".
 * Nada é gravado sem a pessoa clicar em Salvar.
 *  - atestados: o acervo da empresa, para avisar "esta CAT já está no acervo";
 *  - inicial: { form, linhas, avisos } já lidos (o "Enviar vários" abre o formulário assim);
 *  - onRascunho: recebe { form, linhas, avisos } ao fechar sem salvar (o "Enviar vários" guarda o
 *    que foi corrigido para gravar depois).
 */
export default function DocumentoSheet({
  open,
  onOpenChange,
  documento,
  quantitativos = [],
  profissionais = [],
  atestados = [],
  inicial = null,
  empresaId,
  onSalvo,
  onRascunho,
}) {
  const [form, setForm] = useState(() => inicial?.form || paraForm(documento));
  const [linhas, setLinhas] = useState(() => inicial?.linhas || quantitativos.map(quantParaForm));
  const [salvando, setSalvando] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [lendoIA, setLendoIA] = useState(false);
  const [avisosIA, setAvisosIA] = useState(() => inicial?.avisos || []);
  const [verPdf, setVerPdf] = useState(false);
  const inputPdf = useRef(null);
  // o estado de agora para a leitura que volta depois de 20–60 s (a pessoa pode ter digitado)
  const atual = useRef({ form, linhas });
  atual.current = { form, linhas };
  // cada abertura é uma sessão: leitura de uma sessão antiga não cai no formulário novo
  const sessao = useRef(0);

  // (re)carrega o formulário a cada abertura
  useEffect(() => {
    if (!open) return;
    sessao.current += 1;
    setForm(inicial?.form || paraForm(documento));
    setLinhas(inicial?.linhas || quantitativos.map(quantParaForm));
    setAvisosIA(inicial?.avisos || []);
    setLendoIA(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, documento?.id, inicial]);

  const set = (campo, valor) => setForm((f) => ({ ...f, [campo]: valor }));

  const alternarAtividade = (id) =>
    setForm((f) => ({
      ...f,
      atividades: f.atividades.includes(id)
        ? f.atividades.filter((a) => a !== id)
        : [...f.atividades, id],
    }));

  const setCodigo = (k, campo, valor) =>
    setForm((f) => ({
      ...f,
      codigos_crea: f.codigos_crea.map((c) => (c._k === k ? { ...c, [campo]: valor } : c)),
    }));

  const setLinha = (k, campo, valor) =>
    setLinhas((ls) => ls.map((l) => (l._k === k ? { ...l, [campo]: valor } : l)));

  const novaLinha = () =>
    setLinhas((ls) => [
      ...ls,
      quantParaForm({ categoria: "outro", observacao: "detalhe", quantidade: "" }),
    ]);

  const escolherCategoria = (k, categoria) =>
    setLinhas((ls) =>
      ls.map((l) => {
        if (l._k !== k) return l;
        const un = CATEGORIAS.find((c) => c.id === categoria)?.unidade;
        return { ...l, categoria, unidade: l.unidade || un || "" };
      })
    );

  /** a IA lê o arquivo e preenche os vazios (e os quantitativos, perguntando se já houver) */
  const lerComIa = async (ref, tamanho) => {
    if (!ref || lendoIA) return;
    const minhaSessao = sessao.current;
    setLendoIA(true);
    setAvisosIA([]);
    try {
      const r = await lerComIA(sigo.functions.invoke, { molde: "atestado", ref, tamanho });
      if (sessao.current !== minhaSessao) return;
      if (!r.ok) {
        setAvisosIA([r.mensagem]);
        toast.error(r.mensagem);
        return;
      }
      const agora = atual.current;
      // trocaram o arquivo enquanto a IA lia: o resultado é de outro PDF
      if (agora.form.arquivo_ref !== ref) return;
      const m = aplicarLeituraAtestado(agora.form, agora.linhas, r.resultado, profissionais, {
        novo: !documento?.id,
      });
      let novasLinhas = m.linhas;
      if (
        m.conflito &&
        window.confirm(
          `Substituir os ${m.conflito.atuais} quantitativo(s) da tabela pelos ${m.conflito.lidos} lidos pela IA?`
        )
      ) {
        novasLinhas = m.linhasLidas;
      }
      setForm(m.form);
      setLinhas(novasLinhas);
      const avisos = [...r.avisos];
      const repetida = catJaNoAcervo(m.form.numero, atestados, documento?.id);
      if (repetida) {
        const de = repetida.contratante ? ` — ${repetida.contratante}` : "";
        avisos.unshift(
          `Já existe no acervo: ${rotuloDocumento(repetida)}${de}. Confira para não cadastrar duas vezes.`
        );
      }
      setAvisosIA(avisos);
      if (m.preenchidos.length || novasLinhas !== m.linhas) {
        toast.success("Documento lido pela IA — confira os campos antes de salvar.");
      } else {
        toast.info("A IA não achou nada novo para preencher.");
      }
    } finally {
      if (sessao.current === minhaSessao) setLendoIA(false);
    }
  };

  const enviarPdf = async (file) => {
    if (!file) return;
    if (file.size > LIMITE_PDF) {
      toast.error("Arquivo acima de 25 MB");
      return;
    }
    setEnviando(true);
    const minhaSessao = sessao.current;
    let ref = null;
    try {
      // grava a referência "bucket/path" (a URL assinada expira em 1h)
      ref = refDoUpload(await sigo.integrations.Core.UploadFile({ file, bucket: BUCKET_ACERVO }));
      if (!ref) throw new Error("Upload sem referência");
      // fecharam (ou abriram outro documento) durante o envio: o arquivo não é deste formulário
      if (sessao.current !== minhaSessao) return;
      set("arquivo_ref", ref);
      toast.success("Arquivo anexado — salve para gravar");
    } catch (e) {
      ref = null;
      console.error("[Acervo] upload:", e);
      toast.error("Erro ao enviar o arquivo" + (e?.message ? `: ${e.message}` : ""));
    } finally {
      setEnviando(false);
      if (inputPdf.current) inputPdf.current.value = "";
    }
    // documento novo: a IA lê o arquivo na hora (no já cadastrado, só pelo botão "Ler com IA")
    if (ref && !documento?.id) await lerComIa(ref, file.size);
  };

  /** fechar sem salvar: o rascunho (o que foi corrigido) volta para quem abriu */
  const fecharSemSalvar = () => {
    if (salvando) return;
    onRascunho?.({ form: atual.current.form, linhas: atual.current.linhas, avisos: avisosIA });
    onOpenChange(false);
  };

  const salvar = async () => {
    if (!empresaId) return;
    const erro = validarFormAcervo(form, linhas);
    if (erro) {
      toast.error(erro);
      return;
    }
    setSalvando(true);
    try {
      const { doc, erroQuantitativos } = await gravarDocumentoAcervo(sigo.entities, {
        empresaId,
        documento,
        quantitativos,
        form,
        linhas,
      });
      if (erroQuantitativos) {
        // o documento já foi gravado: recarrega e fecha (tentar de novo duplicaria linhas)
        console.error("[Acervo] salvar quantitativos:", erroQuantitativos);
        const det = erroQuantitativos?.message ? `: ${erroQuantitativos.message}` : "";
        toast.error(
          "Documento salvo, mas houve erro em parte dos quantitativos — confira e edite de novo" +
            det
        );
      } else {
        toast.success(documento?.id ? "Documento atualizado" : "Documento criado");
      }
      onSalvo?.(doc.id, doc);
      onOpenChange(false);
    } catch (e) {
      console.error("[Acervo] salvar documento:", e);
      toast.error("Erro ao salvar" + (e?.message ? `: ${e.message}` : ""));
    } finally {
      setSalvando(false);
    }
  };

  const profAtual = profissionais.find((p) => p.id === form.profissional_id);
  const execucaoIncoerente = form.com_execucao === "nao" && form.atividades.includes("execucao");
  const nSinteses = linhas.filter((l) => l.sintese && !quantVazia(l)).length;

  return (
    <Sheet open={open} onOpenChange={(v) => (v ? onOpenChange(true) : fecharSemSalvar())}>
      <SheetContent className="flex flex-col gap-0 p-0">
        <SheetHeader className="flex-shrink-0 border-b px-6 py-4">
          <SheetTitle>
            {documento?.id ? `Editar ${rotuloDocumento(documento)}` : "Novo documento do acervo"}
          </SheetTitle>
        </SheetHeader>

        <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5">
          {!documento?.id && !form.arquivo_ref && !lendoIA && (
            <div className="flex flex-wrap items-center gap-3 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">
              <Sparkles className="h-4 w-4 flex-shrink-0 text-amber-500" />
              <span className="min-w-0 flex-1">
                Comece pelo PDF: a IA lê o documento e preenche os campos e os quantitativos para
                você conferir.
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={enviando || lendoIA}
                onClick={() => inputPdf.current?.click()}
              >
                {enviando ? (
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                ) : (
                  <Upload className="mr-1.5 h-4 w-4" />
                )}
                Enviar PDF
              </Button>
            </div>
          )}
          {lendoIA && (
            <p
              role="status"
              className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900"
            >
              <Loader2 className="h-4 w-4 flex-shrink-0 animate-spin" />
              Lendo o documento com IA… (de 20 a 60 segundos)
            </p>
          )}
          {!lendoIA && avisosIA.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              <p className="mb-1 flex items-center gap-1.5 font-medium">
                <AlertTriangle className="h-4 w-4" /> Confira antes de salvar
              </p>
              <ul className="list-disc space-y-0.5 pl-5">
                {avisosIA.map((a, i) => (
                  <li key={i}>{a}</li>
                ))}
              </ul>
            </div>
          )}

          <Secao titulo="Identificação">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <CampoForm label="Tipo">
                <Select value={form.tipo} onValueChange={(v) => set("tipo", v)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {TIPOS_DOC.map((t) => (
                      <SelectItem key={t.id} value={t.id}>
                        {t.label} — {t.descricao}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </CampoForm>
              <CampoForm label="Número (CAT/CAO)">
                <Input value={form.numero} onChange={(e) => set("numero", e.target.value)} />
              </CampoForm>
              <CampoForm label="Conselho">
                <Input
                  value={form.conselho}
                  placeholder="CREA-MG"
                  onChange={(e) => set("conselho", e.target.value)}
                />
              </CampoForm>
              <CampoForm label="Situação da obra">
                <Select value={form.situacao} onValueChange={(v) => set("situacao", v)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="concluida">Concluída</SelectItem>
                    <SelectItem value="em_andamento">Em andamento</SelectItem>
                  </SelectContent>
                </Select>
              </CampoForm>
              <CampoForm label="ART nº">
                <Input
                  value={form.art_numero}
                  onChange={(e) => set("art_numero", e.target.value)}
                />
              </CampoForm>
              <CampoForm label="Observação da ART" className="col-span-2">
                <Input
                  value={form.art_observacao}
                  placeholder="ex.: ART de substituição, baixada em…"
                  onChange={(e) => set("art_observacao", e.target.value)}
                />
              </CampoForm>
              <CampoForm label="Ordem na lista">
                <Input
                  type="number"
                  value={form.ordem}
                  onChange={(e) => set("ordem", e.target.value)}
                />
              </CampoForm>
            </div>
          </Secao>

          <Secao titulo="Contrato">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <CampoForm label="Contratante" className="col-span-2">
                <Input
                  value={form.contratante}
                  onChange={(e) => set("contratante", e.target.value)}
                />
              </CampoForm>
              <CampoForm label="CNPJ do contratante">
                <Input
                  value={form.contratante_cnpj}
                  onChange={(e) => set("contratante_cnpj", e.target.value)}
                />
              </CampoForm>
              <CampoForm label="Contrato nº">
                <Input value={form.contrato} onChange={(e) => set("contrato", e.target.value)} />
              </CampoForm>
              <CampoForm label="Valor do contrato (R$)">
                <Input
                  type="number"
                  step="0.01"
                  value={form.valor}
                  onChange={(e) => set("valor", e.target.value)}
                />
                {form.valor !== "" && (
                  <p className="text-[11px] text-slate-500">{fmtMoeda(numeroOuNull(form.valor))}</p>
                )}
              </CampoForm>
              <CampoForm label="Início">
                <Input
                  type="date"
                  value={form.data_inicio}
                  onChange={(e) => set("data_inicio", e.target.value)}
                />
              </CampoForm>
              <CampoForm label="Fim">
                <Input
                  type="date"
                  value={form.data_fim}
                  onChange={(e) => set("data_fim", e.target.value)}
                />
              </CampoForm>
              <div className="grid grid-cols-[1fr_4.5rem] gap-2">
                <CampoForm label="Cidade">
                  <Input value={form.cidade} onChange={(e) => set("cidade", e.target.value)} />
                </CampoForm>
                <CampoForm label="UF">
                  <Input
                    value={form.uf}
                    maxLength={2}
                    onChange={(e) => set("uf", e.target.value.toUpperCase())}
                  />
                </CampoForm>
              </div>
              <CampoForm label="Objeto" className="col-span-2 md:col-span-4">
                <Textarea
                  rows={3}
                  value={form.objeto}
                  onChange={(e) => set("objeto", e.target.value)}
                />
              </CampoForm>
            </div>
          </Secao>

          <Secao titulo="Atividade técnica e profissional">
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                {ATIVIDADES.map((a) => {
                  const ativo = form.atividades.includes(a.id);
                  return (
                    <button
                      key={a.id}
                      type="button"
                      aria-pressed={ativo}
                      onClick={() => alternarAtividade(a.id)}
                      className={cn(
                        "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                        ativo
                          ? a.id === "execucao"
                            ? "border-emerald-600 bg-emerald-600 text-white"
                            : "border-slate-700 bg-slate-700 text-white"
                          : "border-slate-300 bg-white text-slate-600 hover:border-amber-400"
                      )}
                    >
                      {a.label}
                    </button>
                  );
                })}
                {form.atividades
                  .filter((a) => !ATIVIDADES.some((x) => x.id === a))
                  .map((a) => (
                    <span
                      key={a}
                      className="rounded-full border border-slate-300 bg-slate-100 px-3 py-1 text-xs text-slate-600"
                    >
                      {a}
                    </span>
                  ))}
              </div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                <CampoForm label="A ART registra “Execução de obra”?">
                  <Select value={form.com_execucao} onValueChange={(v) => set("com_execucao", v)}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="sim">Sim — com execução</SelectItem>
                      <SelectItem value="nao">Não — sem execução</SelectItem>
                      <SelectItem value="ni">Não informado</SelectItem>
                    </SelectContent>
                  </Select>
                  {execucaoIncoerente && (
                    <p className="flex items-center gap-1 text-[11px] text-amber-700">
                      <AlertTriangle className="h-3 w-3" /> Atividade “Execução” marcada, mas ART
                      sem execução
                    </p>
                  )}
                </CampoForm>
                <CampoForm label="Profissional (quadro técnico)">
                  <Select
                    value={form.profissional_id || SEM_PROFISSIONAL}
                    onValueChange={(v) => {
                      if (v === SEM_PROFISSIONAL) {
                        set("profissional_id", "");
                        return;
                      }
                      const p = profissionais.find((x) => x.id === v);
                      setForm((f) => ({
                        ...f,
                        profissional_id: v,
                        profissional_nome: p?.nome || f.profissional_nome,
                      }));
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={SEM_PROFISSIONAL}>— não vinculado —</SelectItem>
                      {profissionais
                        .filter((p) => p.ativo !== false || p.id === form.profissional_id)
                        .map((p) => (
                          <SelectItem key={p.id} value={p.id}>
                            {p.nome}
                          </SelectItem>
                        ))}
                      {form.profissional_id && !profAtual && (
                        <SelectItem value={form.profissional_id}>
                          (profissional excluído)
                        </SelectItem>
                      )}
                    </SelectContent>
                  </Select>
                </CampoForm>
                <CampoForm label="Nome do profissional (como na CAT)">
                  <Input
                    value={form.profissional_nome}
                    onChange={(e) => set("profissional_nome", e.target.value)}
                  />
                </CampoForm>
                {(form.tipo === "cat_profissional" || form.empresa_executora) && (
                  <CampoForm label="Empresa executora" className="md:col-span-3">
                    <Input
                      value={form.empresa_executora}
                      placeholder="quem executou a obra (CAT profissional)"
                      onChange={(e) => set("empresa_executora", e.target.value)}
                    />
                  </CampoForm>
                )}
                {(form.tipo === "cao" || form.cobre_arts) && (
                  <CampoForm
                    label="ARTs cobertas pela CAO (uma por linha)"
                    className="md:col-span-3"
                  >
                    <Textarea
                      rows={3}
                      value={form.cobre_arts}
                      onChange={(e) => set("cobre_arts", e.target.value)}
                    />
                  </CampoForm>
                )}
              </div>
            </div>
          </Secao>

          <Secao titulo="Riscos e observações">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <CampoForm label="Riscos (divergências a citar sempre que usar)">
                <Textarea
                  rows={5}
                  className="border-amber-300 focus-visible:ring-amber-400"
                  value={form.riscos}
                  onChange={(e) => set("riscos", e.target.value)}
                />
              </CampoForm>
              <CampoForm label="Observações">
                <Textarea
                  rows={5}
                  value={form.observacoes}
                  onChange={(e) => set("observacoes", e.target.value)}
                />
              </CampoForm>
            </div>
          </Secao>

          <Secao titulo="PDF da CAT / atestado">
            <div className="flex flex-wrap items-center gap-2">
              {form.arquivo_ref ? (
                <>
                  <Button type="button" variant="outline" size="sm" onClick={() => setVerPdf(true)}>
                    <FileText className="mr-1.5 h-4 w-4" />
                    {nomeDoArquivo(form.arquivo_ref, "Abrir arquivo")}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="text-slate-500"
                    onClick={() => set("arquivo_ref", null)}
                  >
                    <X className="mr-1 h-4 w-4" /> Remover
                  </Button>
                </>
              ) : (
                <span className="text-sm text-slate-500">Nenhum arquivo anexado.</span>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={enviando || lendoIA}
                onClick={() => inputPdf.current?.click()}
              >
                {enviando ? (
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                ) : (
                  <Upload className="mr-1.5 h-4 w-4" />
                )}
                {form.arquivo_ref ? "Substituir" : "Enviar PDF"}
              </Button>
              {form.arquivo_ref && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={enviando || lendoIA}
                  onClick={() => lerComIa(form.arquivo_ref, null)}
                  title="A IA lê o arquivo e preenche só os campos vazios"
                >
                  {lendoIA ? (
                    <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                  ) : (
                    <Sparkles className="mr-1.5 h-4 w-4 text-amber-500" />
                  )}
                  Ler com IA
                </Button>
              )}
              <input
                ref={inputPdf}
                type="file"
                accept="application/pdf,image/*"
                className="hidden"
                onChange={(e) => enviarPdf(e.target.files?.[0])}
              />
            </div>
          </Secao>

          <Secao titulo={`Códigos CREA da atividade técnica (${form.codigos_crea.length})`}>
            {form.codigos_crea.length > 0 && (
              <div className="space-y-2">
                {form.codigos_crea.map((c) => (
                  <div
                    key={c._k}
                    className="grid grid-cols-[7rem_1fr_6rem_5rem_2rem] items-center gap-2"
                  >
                    <Input
                      className="h-8 text-sm"
                      placeholder="11.9.12.1"
                      value={c.codigo}
                      onChange={(e) => setCodigo(c._k, "codigo", e.target.value)}
                    />
                    <Input
                      className="h-8 text-sm"
                      placeholder="Descrição"
                      value={c.descricao}
                      onChange={(e) => setCodigo(c._k, "descricao", e.target.value)}
                    />
                    <Input
                      className="h-8 text-sm"
                      type="number"
                      step="any"
                      placeholder="Qtd."
                      value={c.quantidade}
                      onChange={(e) => setCodigo(c._k, "quantidade", e.target.value)}
                    />
                    <Input
                      className="h-8 text-sm"
                      placeholder="Unid."
                      value={c.unidade}
                      onChange={(e) => setCodigo(c._k, "unidade", e.target.value)}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 text-slate-400 hover:text-red-600"
                      title="Remover código"
                      onClick={() =>
                        setForm((f) => ({
                          ...f,
                          codigos_crea: f.codigos_crea.filter((x) => x._k !== c._k),
                        }))
                      }
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                setForm((f) => ({
                  ...f,
                  codigos_crea: [
                    ...f.codigos_crea,
                    { _k: novaChave(), codigo: "", descricao: "", quantidade: "", unidade: "" },
                  ],
                }))
              }
            >
              <Plus className="mr-1 h-4 w-4" /> Código CREA
            </Button>
          </Secao>

          <Secao
            titulo={`Quantitativos (${linhas.filter((l) => !quantVazia(l)).length} · ${nSinteses} síntese(s))`}
          >
            <p className="text-xs text-slate-500">
              Marque <strong>Síntese</strong> na linha que totaliza a categoria nesta obra — só ela
              entra nos totais e tetos do Resumo (uma por categoria). As demais são detalhe.
            </p>
            {linhas.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[920px] text-sm">
                  <thead className="text-left text-[11px] uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="w-16 px-1 py-1 font-medium">Síntese</th>
                      <th className="w-48 px-1 py-1 font-medium">Categoria</th>
                      <th className="px-1 py-1 font-medium">Descrição</th>
                      <th className="w-28 px-1 py-1 font-medium">Qtd.</th>
                      <th className="w-20 px-1 py-1 font-medium">Unid.</th>
                      <th className="w-52 px-1 py-1 font-medium">Especificação</th>
                      <th
                        className="w-16 px-1 py-1 font-medium"
                        title="Consta na atividade técnica da ART"
                      >
                        Na ART
                      </th>
                      <th className="w-9" />
                    </tr>
                  </thead>
                  <tbody>
                    {linhas.map((l) => (
                      <tr key={l._k} className={cn(l.sintese && "bg-amber-50/70")}>
                        <td className="px-1 py-1 text-center">
                          <Checkbox
                            checked={l.sintese}
                            onCheckedChange={(v) => setLinha(l._k, "sintese", v === true)}
                            aria-label="Síntese"
                          />
                        </td>
                        <td className="px-1 py-1">
                          <Select
                            value={l.categoria}
                            onValueChange={(v) => escolherCategoria(l._k, v)}
                          >
                            <SelectTrigger className="h-8 text-xs">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {CATEGORIAS.map((c) => (
                                <SelectItem key={c.id} value={c.id}>
                                  {c.label}
                                </SelectItem>
                              ))}
                              {!CATEGORIAS.some((c) => c.id === l.categoria) && (
                                <SelectItem value={l.categoria}>{l.categoria}</SelectItem>
                              )}
                            </SelectContent>
                          </Select>
                        </td>
                        <td className="px-1 py-1">
                          <Input
                            className="h-8 text-sm"
                            value={l.descricao}
                            onChange={(e) => setLinha(l._k, "descricao", e.target.value)}
                          />
                        </td>
                        <td className="px-1 py-1">
                          <Input
                            className="h-8 text-right text-sm"
                            type="number"
                            step="any"
                            value={l.quantidade}
                            onChange={(e) => setLinha(l._k, "quantidade", e.target.value)}
                          />
                        </td>
                        <td className="px-1 py-1">
                          <Input
                            className="h-8 text-sm"
                            value={l.unidade}
                            onChange={(e) => setLinha(l._k, "unidade", e.target.value)}
                          />
                        </td>
                        <td className="px-1 py-1">
                          <Input
                            className="h-8 text-sm"
                            value={l.especificacao}
                            onChange={(e) => setLinha(l._k, "especificacao", e.target.value)}
                          />
                        </td>
                        <td className="px-1 py-1 text-center">
                          <Checkbox
                            checked={l.na_atividade_tecnica}
                            onCheckedChange={(v) =>
                              setLinha(l._k, "na_atividade_tecnica", v === true)
                            }
                            aria-label="Consta na atividade técnica da ART"
                          />
                        </td>
                        <td className="px-1 py-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-slate-400 hover:text-red-600"
                            title="Remover linha"
                            onClick={() => setLinhas((ls) => ls.filter((x) => x._k !== l._k))}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <Button type="button" variant="outline" size="sm" onClick={novaLinha}>
              <Plus className="mr-1 h-4 w-4" /> Quantitativo
            </Button>
          </Secao>
        </div>

        <div className="flex flex-shrink-0 justify-end gap-3 border-t px-6 py-4">
          <Button variant="outline" disabled={salvando} onClick={fecharSemSalvar}>
            Cancelar
          </Button>
          <Button
            className="bg-amber-500 hover:bg-amber-600"
            disabled={salvando || enviando || lendoIA}
            onClick={salvar}
          >
            {salvando && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            {salvando ? "Salvando..." : "Salvar documento"}
          </Button>
        </div>

        <AnexoViewer
          anexo={{ url: form.arquivo_ref, nome: nomeDoArquivo(form.arquivo_ref, "Documento") }}
          open={verPdf && !!form.arquivo_ref}
          onOpenChange={setVerPdf}
        />
      </SheetContent>
    </Sheet>
  );
}

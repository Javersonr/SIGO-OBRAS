import React, { useRef, useState } from "react";
import { sigo } from "@/api/sigoClient";
import { refDoUpload } from "@/lib/anexo-ref";
import { lerComIA } from "@/lib/leitura-ia";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "sonner";
import {
  AlertTriangle,
  CheckCircle2,
  Files,
  Loader2,
  Pencil,
  Sparkles,
  Trash2,
  XCircle,
} from "lucide-react";
import DocumentoSheet from "./DocumentoSheet";
import {
  BUCKET_ACERVO,
  LIMITE_PDF,
  gravarDocumentoAcervo,
  paraForm,
  quantVazia,
  validarFormAcervo,
} from "./documento-form";
import { aplicarLeituraAtestado, catJaNoAcervo, numeroCat } from "./leitura-atestado";
import { rotuloDocumento } from "./acervo-utils";

/**
 * "Enviar vários" da aba Documentos do Acervo Técnico (pedido do dono, 16/12): escolhe várias
 * CATs/atestados, cada arquivo sobe para o bucket certificados e a IA lê um de cada vez
 * (ler-documento-ia, molde atestado). A lista mostra o que foi lido; "Conferir" abre o formulário
 * completo já preenchido e "Gravar marcados" grava pelo mesmo caminho do formulário
 * (gravarDocumentoAcervo). Nada é gravado sem a pessoa mandar.
 * Desenho: docs/superpowers/specs/2026-12-16-leitura-ia-habilitacao-design.md
 */

export const LIMITE_ARQUIVOS_ATESTADOS = 20;
const EXTENSOES = /\.(pdf|jpe?g|png)$/i;
const TIPOS = ["application/pdf", "image/jpeg", "image/png"];
const MIME_PELA_EXTENSAO = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
};
const mimeDo = (file) =>
  file.type ||
  MIME_PELA_EXTENSAO[(file.name.split(".").pop() || "").toLowerCase()] ||
  "application/pdf";

let sequencia = 0;
const novaChave = () => `cat-${Date.now().toString(36)}-${(sequencia += 1)}`;

const OCUPADAS = ["enviando", "lendo", "gravando"];

function IconeSituacao({ status }) {
  if (OCUPADAS.includes(status)) {
    return <Loader2 className="h-4 w-4 flex-shrink-0 animate-spin text-amber-600" />;
  }
  if (status === "gravado")
    return <CheckCircle2 className="h-4 w-4 flex-shrink-0 text-green-600" />;
  if (status === "erro") return <XCircle className="h-4 w-4 flex-shrink-0 text-red-600" />;
  return <Files className="h-4 w-4 flex-shrink-0 text-slate-400" />;
}

const TEXTO_SITUACAO = {
  na_fila: "Na fila",
  enviando: "Enviando o arquivo…",
  lendo: "Lendo com IA…",
  gravando: "Gravando…",
  gravado: "Gravado",
};

export default function EnvioAtestadosEmLoteSheet({
  open,
  onOpenChange,
  empresaId,
  atestados = [],
  profissionais = [],
  onGravado,
}) {
  const [linhas, setLinhas] = useState([]);
  const [lendo, setLendo] = useState(null); // { atual, total }
  const [gravando, setGravando] = useState(null); // { atual, total }
  const [conferindo, setConferindo] = useState(null); // chave da linha aberta no formulário
  const input = useRef(null);
  const ocupado = !!lendo || !!gravando;

  const alterar = (chave, campos) =>
    setLinhas((ls) => ls.map((l) => (l.chave === chave ? { ...l, ...campos } : l)));

  const naoGravadas = linhas.filter((l) => l.status !== "gravado");
  const marcadas = naoGravadas.filter((l) => l.marcada && l.inicial);
  const linhaConferida = linhas.find((l) => l.chave === conferindo) || null;

  const fechar = (v) => {
    if (v) return onOpenChange(true);
    if (ocupado) return;
    if (
      naoGravadas.length &&
      !window.confirm(
        `${naoGravadas.length} documento(s) ainda não foram gravados e serão descartados. Fechar mesmo assim?`
      )
    ) {
      return;
    }
    setLinhas([]);
    onOpenChange(false);
  };

  /** sobe e lê um arquivo; devolve o rascunho do formulário ({ form, linhas, avisos }) */
  const processar = async (l, jaLidas) => {
    alterar(l.chave, { status: "enviando" });
    let ref;
    try {
      ref = refDoUpload(
        await sigo.integrations.Core.UploadFile({
          file: l.file,
          bucket: BUCKET_ACERVO,
          mimeType: mimeDo(l.file),
        })
      );
      if (!ref) throw new Error("o envio não devolveu a referência do arquivo");
    } catch (e) {
      console.error("[Acervo] envio de vários:", e);
      alterar(l.chave, {
        status: "erro",
        marcada: false,
        erro: "Erro ao enviar o arquivo" + (e?.message ? `: ${e.message}` : ""),
      });
      return null;
    }

    const base = { ...paraForm(null), arquivo_ref: ref };
    alterar(l.chave, { status: "lendo", ref });
    const r = await lerComIA(sigo.functions.invoke, {
      molde: "atestado",
      ref,
      tamanho: l.file.size,
    });
    if (!r.ok) {
      const inicial = { form: base, linhas: [], avisos: [r.mensagem] };
      alterar(l.chave, { status: "pronto", inicial, marcada: false });
      return inicial;
    }
    const m = aplicarLeituraAtestado(base, [], r.resultado, profissionais, { novo: true });
    const avisos = [...r.avisos];
    let marcada = true;
    const repetida = catJaNoAcervo(m.form.numero, atestados);
    const numeroLido = numeroCat(m.form.numero);
    if (repetida) {
      avisos.unshift(`Já está no acervo: ${rotuloDocumento(repetida)}. Não será gravada de novo.`);
      marcada = false;
    } else if (numeroLido && jaLidas.some((x) => numeroCat(x.form.numero) === numeroLido)) {
      avisos.unshift("Este nº já apareceu em outro arquivo desta lista.");
      marcada = false;
    }
    if (r.fraco) marcada = false;
    const inicial = { form: m.form, linhas: m.linhas, avisos };
    alterar(l.chave, { status: "pronto", inicial, marcada });
    return inicial;
  };

  const escolher = async (e) => {
    const arquivos = Array.from(e.target.files || []);
    e.target.value = "";
    if (!arquivos.length) return;
    const aceitos = [];
    const recusados = [];
    for (const a of arquivos) {
      const tipoOk = TIPOS.includes(a.type) || (!a.type && EXTENSOES.test(a.name));
      if (!tipoOk) recusados.push(`${a.name} (não é PDF, JPG ou PNG)`);
      else if (!(a.size > 0)) recusados.push(`${a.name} (está vazio)`);
      else if (a.size > LIMITE_PDF) recusados.push(`${a.name} (passa de 25 MB)`);
      else if (linhas.length + aceitos.length >= LIMITE_ARQUIVOS_ATESTADOS) {
        recusados.push(`${a.name} (passa de ${LIMITE_ARQUIVOS_ATESTADOS} por vez)`);
      } else aceitos.push(a);
    }
    if (recusados.length) {
      toast.error(
        `${recusados.length} arquivo(s) não entraram: ` +
          recusados.slice(0, 3).join("; ") +
          (recusados.length > 3 ? "…" : "")
      );
    }
    if (!aceitos.length) return;
    const novas = aceitos.map((file) => ({
      chave: novaChave(),
      file,
      nomeArquivo: file.name,
      status: "na_fila",
      marcada: false,
      inicial: null,
      erro: null,
      ref: null,
    }));
    setLinhas((ls) => [...ls, ...novas]);
    // o que já foi lido (desta e de escolhas anteriores), para achar nº repetido na lista
    const jaLidas = linhas.map((l) => l.inicial).filter(Boolean);
    try {
      for (let i = 0; i < novas.length; i++) {
        setLendo({ atual: i + 1, total: novas.length });
        const inicial = await processar(novas[i], jaLidas);
        if (inicial) jaLidas.push(inicial);
      }
    } finally {
      setLendo(null);
    }
  };

  const gravarMarcadas = async () => {
    const aGravar = marcadas;
    if (!aGravar.length) return;
    let certos = 0;
    let falhas = 0;
    try {
      for (let i = 0; i < aGravar.length; i++) {
        const l = aGravar[i];
        setGravando({ atual: i + 1, total: aGravar.length });
        const erro = validarFormAcervo(l.inicial.form, l.inicial.linhas);
        if (erro) {
          alterar(l.chave, { status: "erro", erro: `${erro} — use “Conferir”.` });
          falhas += 1;
          continue;
        }
        alterar(l.chave, { status: "gravando", erro: null });
        try {
          const { erroQuantitativos } = await gravarDocumentoAcervo(sigo.entities, {
            empresaId,
            form: l.inicial.form,
            linhas: l.inicial.linhas,
          });
          alterar(l.chave, {
            status: "gravado",
            erro: erroQuantitativos
              ? "Gravado, mas parte dos quantitativos falhou — confira o documento na lista."
              : null,
          });
          certos += 1;
        } catch (err) {
          console.error("[Acervo] gravar do envio de vários:", err);
          alterar(l.chave, {
            status: "erro",
            erro: "Erro ao gravar" + (err?.message ? `: ${err.message}` : ""),
          });
          falhas += 1;
        }
      }
    } finally {
      setGravando(null);
    }
    if (certos) onGravado?.();
    if (falhas) toast.error(`${certos} gravado(s); ${falhas} com problema — veja a lista.`);
    else toast.success(`${certos} documento(s) gravado(s) no acervo`);
  };

  return (
    <>
      <Sheet open={open} onOpenChange={fechar}>
        <SheetContent className="flex w-full flex-col gap-0 p-0 sm:max-w-4xl">
          <SheetHeader className="flex-shrink-0 border-b px-6 py-4">
            <SheetTitle>Enviar várias CATs e atestados</SheetTitle>
          </SheetHeader>

          <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4">
            <p className="text-sm text-slate-600">
              Escolha até {LIMITE_ARQUIVOS_ATESTADOS} arquivos (PDF, JPG ou PNG, até 25 MB cada). A
              IA lê cada um, um de cada vez, e preenche os dados e os quantitativos. Confira na
              lista; em “Conferir” você vê e corrige o formulário completo antes de gravar.
            </p>

            <div className="flex flex-wrap items-center gap-3">
              <input
                ref={input}
                type="file"
                multiple
                accept="application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png"
                className="hidden"
                onChange={escolher}
              />
              <Button
                variant="outline"
                disabled={ocupado || linhas.length >= LIMITE_ARQUIVOS_ATESTADOS}
                onClick={() => input.current?.click()}
              >
                <Files className="mr-1.5 h-4 w-4" /> Escolher arquivos
              </Button>
              {lendo && (
                <span className="flex items-center gap-2 text-sm text-slate-600" role="status">
                  <Loader2 className="h-4 w-4 animate-spin" /> Lendo com IA ({lendo.atual} de{" "}
                  {lendo.total}) — cada arquivo leva de 20 a 60 segundos…
                </span>
              )}
            </div>

            {linhas.length === 0 ? (
              <div className="rounded-xl bg-slate-50 px-4 py-10 text-center text-sm text-slate-500">
                Nenhum arquivo escolhido ainda.
              </div>
            ) : (
              <ul className="space-y-3">
                {linhas.map((l) => {
                  const f = l.inicial?.form;
                  const nQuant = (l.inicial?.linhas || []).filter((q) => !quantVazia(q)).length;
                  const avisos = l.status === "gravado" ? [] : l.inicial?.avisos || [];
                  const pronta = !!l.inicial && l.status !== "gravado";
                  return (
                    <li
                      key={l.chave}
                      className={`rounded-xl border p-3 ${
                        l.status === "gravado"
                          ? "border-green-200 bg-green-50/50"
                          : l.status === "erro"
                            ? "border-red-200 bg-red-50/40"
                            : avisos.length
                              ? "border-amber-200 bg-amber-50/40"
                              : "border-slate-200"
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        {pronta && (
                          <Checkbox
                            checked={l.marcada}
                            disabled={ocupado}
                            aria-label="Gravar este documento"
                            onCheckedChange={(v) => alterar(l.chave, { marcada: v === true })}
                          />
                        )}
                        <IconeSituacao status={l.status} />
                        <span
                          className="min-w-0 flex-1 truncate text-xs text-slate-500"
                          title={l.nomeArquivo}
                        >
                          {l.nomeArquivo}
                        </span>
                        {TEXTO_SITUACAO[l.status] && (
                          <span
                            className={`text-xs font-medium ${
                              l.status === "gravado" ? "text-green-700" : "text-amber-700"
                            }`}
                          >
                            {TEXTO_SITUACAO[l.status]}
                          </span>
                        )}
                        {pronta && (
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-7 px-2 text-xs"
                            disabled={ocupado}
                            onClick={() => setConferindo(l.chave)}
                          >
                            <Pencil className="mr-1 h-3.5 w-3.5" /> Conferir
                          </Button>
                        )}
                        {l.status !== "gravado" && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            title="Tirar da lista"
                            aria-label="Tirar da lista"
                            disabled={ocupado}
                            onClick={() => setLinhas((ls) => ls.filter((x) => x.chave !== l.chave))}
                          >
                            <Trash2 className="h-4 w-4 text-slate-500" />
                          </Button>
                        )}
                      </div>

                      {f && (
                        <div className="mt-2 space-y-0.5 pl-6 text-sm text-slate-700">
                          <p className="font-medium">
                            {rotuloDocumento({ tipo: f.tipo, numero: f.numero })}
                            {f.contratante ? ` · ${f.contratante}` : ""}
                          </p>
                          {f.objeto && <p className="line-clamp-2 text-slate-600">{f.objeto}</p>}
                          <p className="flex items-center gap-1 text-xs text-slate-500">
                            <Sparkles className="h-3 w-3 text-amber-500" />
                            {nQuant} quantitativo(s) lido(s)
                          </p>
                        </div>
                      )}
                      {avisos.length > 0 && (
                        <ul className="mt-2 space-y-0.5 pl-6 text-xs text-amber-800">
                          {avisos.map((a, i) => (
                            <li key={i} className="flex items-start gap-1.5">
                              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
                              {a}
                            </li>
                          ))}
                        </ul>
                      )}
                      {l.erro && <p className="mt-2 pl-6 text-xs text-red-700">{l.erro}</p>}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="flex flex-shrink-0 flex-wrap items-center justify-between gap-3 border-t px-6 py-4">
            <span className="text-sm text-slate-600">
              {gravando
                ? `Gravando ${gravando.atual} de ${gravando.total}…`
                : linhas.length
                  ? `${linhas.length} arquivo(s) · ${marcadas.length} marcado(s) · ${
                      linhas.length - naoGravadas.length
                    } gravado(s)`
                  : ""}
            </span>
            <div className="flex gap-2">
              <Button variant="outline" disabled={ocupado} onClick={() => fechar(false)}>
                Fechar
              </Button>
              <Button
                className="bg-amber-500 hover:bg-amber-600"
                disabled={ocupado || marcadas.length === 0}
                onClick={gravarMarcadas}
              >
                {gravando ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
                Gravar marcados{marcadas.length ? ` (${marcadas.length})` : ""}
              </Button>
            </div>
          </div>
        </SheetContent>
      </Sheet>

      <DocumentoSheet
        open={!!linhaConferida}
        onOpenChange={(v) => !v && setConferindo(null)}
        documento={null}
        inicial={linhaConferida?.inicial || null}
        profissionais={profissionais}
        atestados={atestados}
        empresaId={empresaId}
        onRascunho={(rascunho) => {
          // o que foi corrigido no formulário fica na linha para o "Gravar marcados"
          if (linhaConferida) {
            alterar(linhaConferida.chave, { inicial: rascunho, erro: null, status: "pronto" });
          }
        }}
        onSalvo={() => {
          if (linhaConferida) alterar(linhaConferida.chave, { status: "gravado", erro: null });
          onGravado?.();
        }}
      />
    </>
  );
}

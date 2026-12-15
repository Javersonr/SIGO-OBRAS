import React, { useRef, useState } from "react";
import { sigo } from "@/api/sigoClient";
import { refDoUpload } from "@/lib/anexo-ref";
import { hojeEmBrasilia } from "@/lib/ead-vencimentos";
import {
  GRUPOS_DOCUMENTO,
  TIPOS_DOCUMENTO,
  mensagemDeErroAoSalvar,
  validarDocumento,
} from "@/lib/habilitacao-documentos";
import {
  LIMITE_ARQUIVOS_LOTE,
  alvoDaNovaVersao,
  avisosDaLinha,
  errosDaLinha,
  filtrarArquivosDoLote,
  sugestaoDoArquivo,
} from "@/lib/habilitacao-lote";
import { textoDoPdf } from "@/lib/habilitacao-lote-pdf";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "sonner";
import { AlertTriangle, CheckCircle2, Files, Loader2, Trash2, XCircle } from "lucide-react";
import { BUCKET_HABILITACAO } from "./DocumentoHabilitacaoSheet";

/**
 * Envio de vários documentos de uma vez (Documentação de Habilitação → Documentos e certidões).
 * Escolhe os arquivos, lê o tipo e as datas de cada um (nome e texto do PDF, lib/habilitacao-lote.js),
 * mostra a lista para conferir e grava um por um pelo mesmo caminho do "Novo documento": upload no
 * bucket habilitacao + AcervoDocumento.create (com substitui_id na nova versão automática).
 * Desenho: docs/superpowers/specs/2026-12-15-habilitacao-envio-em-lote-design.md
 */

const MIME_PELA_EXTENSAO = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
};
// o bucket recusa application/octet-stream: tipo vazio do navegador sai pela extensão
const mimeDo = (file) =>
  file.type ||
  MIME_PELA_EXTENSAO[(file.name.split(".").pop() || "").toLowerCase()] ||
  "application/pdf";

let sequencia = 0;
const novaChave = () => `lote-${Date.now().toString(36)}-${(sequencia += 1)}`;

const OPCOES_TIPO = GRUPOS_DOCUMENTO.map((g) => ({
  ...g,
  tipos: TIPOS_DOCUMENTO.filter((t) => t.grupo === g.id),
}));

function IconeSituacao({ status }) {
  if (status === "lendo" || status === "gravando") {
    return <Loader2 className="h-4 w-4 flex-shrink-0 animate-spin text-amber-600" />;
  }
  if (status === "gravado")
    return <CheckCircle2 className="h-4 w-4 flex-shrink-0 text-green-600" />;
  if (status === "erro") return <XCircle className="h-4 w-4 flex-shrink-0 text-red-600" />;
  return <Files className="h-4 w-4 flex-shrink-0 text-slate-400" />;
}

export default function EnvioEmLoteSheet({
  open,
  onOpenChange,
  empresaId,
  documentos = [],
  onGravado,
}) {
  const [linhas, setLinhas] = useState([]);
  const [lendo, setLendo] = useState(null); // { atual, total } enquanto lê os PDFs
  const [gravando, setGravando] = useState(null); // { atual, total } enquanto grava
  const input = useRef(null);
  const hoje = hojeEmBrasilia();
  const ocupado = !!lendo || !!gravando;

  const alterar = (chave, campos) =>
    setLinhas((ls) => ls.map((l) => (l.chave === chave ? { ...l, ...campos } : l)));

  const naoGravadas = linhas.filter((l) => l.status !== "gravado");
  const gravadas = linhas.length - naoGravadas.length;

  const fechar = (v) => {
    if (v) return onOpenChange(true);
    if (ocupado) return;
    if (
      naoGravadas.length &&
      !window.confirm(
        `${naoGravadas.length} arquivo(s) ainda não foram gravados e serão descartados. Fechar mesmo assim?`
      )
    ) {
      return;
    }
    setLinhas([]);
    onOpenChange(false);
  };

  const escolher = async (e) => {
    const arquivos = Array.from(e.target.files || []);
    e.target.value = "";
    if (!arquivos.length) return;
    const { aceitos, recusados } = filtrarArquivosDoLote(arquivos, linhas.length);
    if (recusados.length) {
      toast.error(
        `${recusados.length} arquivo(s) não entraram: ` +
          recusados
            .slice(0, 3)
            .map((r) => `${r.nome} (${r.motivo})`)
            .join("; ") +
          (recusados.length > 3 ? "…" : "")
      );
    }
    if (!aceitos.length) return;
    const novas = aceitos.map((file) => ({
      chave: novaChave(),
      file,
      nomeArquivo: file.name,
      status: "lendo",
      erro: null,
      ref: null,
      novaVersao: true,
      ...sugestaoDoArquivo({ nomeArquivo: file.name }),
    }));
    setLinhas((ls) => [...ls, ...novas]);
    try {
      for (let i = 0; i < novas.length; i++) {
        setLendo({ atual: i + 1, total: novas.length });
        const l = novas[i];
        const texto = await textoDoPdf(l.file);
        alterar(l.chave, {
          ...sugestaoDoArquivo({ nomeArquivo: l.file.name, texto }),
          status: "pendente",
        });
      }
    } finally {
      setLendo(null);
    }
  };

  const gravarTodos = async () => {
    const lista = linhas; // a ordem e os tipos de agora decidem a nova versão automática
    const aGravar = lista.filter((l) => l.status !== "gravado");
    if (!aGravar.length) return;
    let certos = 0;
    let falhas = 0;
    try {
      for (let i = 0; i < aGravar.length; i++) {
        const l = aGravar[i];
        setGravando({ atual: i + 1, total: aGravar.length });
        const erros = errosDaLinha(l);
        if (erros.length) {
          alterar(l.chave, { status: "erro", erro: erros.join(". ") });
          falhas += 1;
          continue;
        }
        alterar(l.chave, { status: "gravando", erro: null });
        try {
          // arquivo que já subiu numa tentativa anterior não sobe de novo
          let ref = l.ref;
          if (!ref) {
            ref = refDoUpload(
              await sigo.integrations.Core.UploadFile({
                file: l.file,
                bucket: BUCKET_HABILITACAO,
                mimeType: mimeDo(l.file),
              })
            );
            if (!ref) throw new Error("o envio não devolveu a referência do arquivo");
            alterar(l.chave, { ref });
          }
          const { dados } = validarDocumento({ ...l, arquivo_ref: ref });
          await sigo.entities.AcervoDocumento.create({
            ...dados,
            empresa_id: empresaId,
            substitui_id: l.novaVersao ? alvoDaNovaVersao(l, lista, documentos) : null,
          });
          alterar(l.chave, { status: "gravado" });
          certos += 1;
        } catch (err) {
          console.error("[Habilitação] envio em lote:", err);
          alterar(l.chave, { status: "erro", erro: mensagemDeErroAoSalvar(err) });
          falhas += 1;
        }
      }
    } finally {
      setGravando(null);
    }
    if (certos) onGravado?.();
    if (falhas) {
      toast.error(
        `${certos} documento(s) gravado(s); ${falhas} com problema — corrija e use "Tentar de novo".`
      );
    } else {
      toast.success(`${certos} documento(s) gravado(s) na biblioteca`);
    }
  };

  return (
    // sem fechar durante a leitura nem a gravação
    <Sheet open={open} onOpenChange={fechar}>
      <SheetContent className="flex w-full flex-col gap-0 p-0 sm:max-w-5xl">
        <SheetHeader className="flex-shrink-0 border-b px-6 py-4">
          <SheetTitle>Enviar vários documentos</SheetTitle>
        </SheetHeader>

        <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4">
          <p className="text-sm text-slate-600">
            Escolha até {LIMITE_ARQUIVOS_LOTE} arquivos (PDF, JPG ou PNG, até 50 MB cada). O SIGO lê
            o nome e o texto de cada PDF e sugere o tipo, a emissão e a validade: confira e corrija
            antes de gravar.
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
              disabled={ocupado || linhas.length >= LIMITE_ARQUIVOS_LOTE}
              onClick={() => input.current?.click()}
            >
              <Files className="mr-1.5 h-4 w-4" /> Escolher arquivos
            </Button>
            {lendo && (
              <span className="flex items-center gap-2 text-sm text-slate-600">
                <Loader2 className="h-4 w-4 animate-spin" /> Lendo os arquivos ({lendo.atual} de{" "}
                {lendo.total})…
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
                const travada = ocupado || l.status === "gravado" || l.status === "lendo";
                const alvoId = alvoDaNovaVersao(l, linhas, documentos);
                const alvo = alvoId ? documentos.find((d) => d?.id === alvoId) : null;
                const avisos =
                  l.status === "gravado" ? [] : avisosDaLinha(l, linhas, documentos, hoje);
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
                    <div className="mb-2 flex items-center gap-2">
                      <IconeSituacao status={l.status} />
                      <span
                        className="min-w-0 flex-1 truncate text-xs text-slate-500"
                        title={l.nomeArquivo}
                      >
                        {l.nomeArquivo}
                      </span>
                      {l.status === "gravado" ? (
                        <span className="text-xs font-medium text-green-700">Gravado</span>
                      ) : (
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

                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                      <label className="sm:col-span-4">
                        <span className="mb-1 block text-xs text-slate-500">Tipo</span>
                        <select
                          value={l.tipo}
                          disabled={travada}
                          onChange={(e) => alterar(l.chave, { tipo: e.target.value })}
                          className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm disabled:opacity-60"
                        >
                          {OPCOES_TIPO.map((g) => (
                            <optgroup key={g.id} label={g.titulo}>
                              {g.tipos.map((t) => (
                                <option key={t.id} value={t.id}>
                                  {t.rotulo}
                                </option>
                              ))}
                            </optgroup>
                          ))}
                        </select>
                      </label>
                      <label className="sm:col-span-4">
                        <span className="mb-1 block text-xs text-slate-500">Nome</span>
                        <Input
                          value={l.nome}
                          maxLength={200}
                          disabled={travada}
                          onChange={(e) => alterar(l.chave, { nome: e.target.value })}
                        />
                      </label>
                      <label className="sm:col-span-2">
                        <span className="mb-1 block text-xs text-slate-500">Emissão</span>
                        <Input
                          type="date"
                          value={l.emissao}
                          disabled={travada}
                          onChange={(e) => alterar(l.chave, { emissao: e.target.value })}
                        />
                      </label>
                      <label className="sm:col-span-2">
                        <span className="mb-1 block text-xs text-slate-500">Validade</span>
                        <Input
                          type="date"
                          value={l.validade}
                          disabled={travada}
                          onChange={(e) => alterar(l.chave, { validade: e.target.value })}
                        />
                      </label>
                    </div>

                    {alvo && l.status !== "gravado" && (
                      <label className="mt-2 flex items-center gap-2 text-sm text-slate-700">
                        <Checkbox
                          checked={l.novaVersao}
                          disabled={travada}
                          onCheckedChange={(v) => alterar(l.chave, { novaVersao: v === true })}
                        />
                        Nova versão de “{alvo.nome}” (a anterior sai de vigor)
                      </label>
                    )}

                    {avisos.length > 0 && (
                      <p className="mt-2 flex items-start gap-1.5 text-xs text-amber-800">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
                        {avisos.join(" · ")}
                      </p>
                    )}
                    {l.status === "erro" && l.erro && (
                      <p className="mt-2 text-xs text-red-700">{l.erro}</p>
                    )}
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
                ? `${linhas.length} arquivo(s) · ${gravadas} gravado(s)`
                : ""}
          </span>
          <div className="flex gap-2">
            <Button variant="outline" disabled={ocupado} onClick={() => fechar(false)}>
              Fechar
            </Button>
            <Button
              className="bg-amber-500 hover:bg-amber-600"
              disabled={ocupado || naoGravadas.length === 0}
              onClick={gravarTodos}
            >
              {gravando ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
              {linhas.some((l) => l.status === "erro") ? "Tentar de novo" : "Gravar todos"}
              {naoGravadas.length ? ` (${naoGravadas.length})` : ""}
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}

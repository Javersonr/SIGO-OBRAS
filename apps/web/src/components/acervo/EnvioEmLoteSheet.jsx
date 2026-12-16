import React, { useRef, useState } from "react";
import { sigo } from "@/api/sigoClient";
import { refDoUpload } from "@/lib/anexo-ref";
import { hojeEmBrasilia } from "@/lib/ead-vencimentos";
import {
  GRUPOS_DOCUMENTO,
  TIPOS_DOCUMENTO,
  mensagemDeErroAoSalvar,
  tipoDocumento,
  validarDocumento,
} from "@/lib/habilitacao-documentos";
import {
  LIMITE_ARQUIVOS_LOTE,
  avisosDaLinha,
  errosDaLinha,
  filtrarArquivosDoLote,
  sugestaoDoArquivo,
} from "@/lib/habilitacao-lote";
import { textoDoPdf } from "@/lib/habilitacao-lote-pdf";
import {
  alvoDaSubstituicao,
  linhaComLeitura,
  jaNaBiblioteca,
  maisAntigaQueAtual,
} from "@/lib/habilitacao-leitura-ia";
import { lerComIA } from "@/lib/leitura-ia";
import { fmtData } from "./acervo-utils";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "sonner";
import {
  AlertTriangle,
  CheckCircle2,
  Files,
  Loader2,
  Sparkles,
  Trash2,
  XCircle,
} from "lucide-react";
import { BUCKET_HABILITACAO } from "./DocumentoHabilitacaoSheet";

/**
 * Envio de vários documentos de uma vez (Documentação de Habilitação → Documentos e certidões).
 * Escolhe os arquivos, lê o tipo e as datas de cada um (nome e texto do PDF, lib/habilitacao-lote.js)
 * e, em seguida, sobe o arquivo e a IA lê (ler-documento-ia, molde certidao: tipo, nome, nº, órgão,
 * datas, município/UF). Mostra a lista para conferir e grava as linhas marcadas pelo mesmo caminho
 * do "Novo documento": AcervoDocumento.create com substitui_id quando a certidão nova substitui a
 * em vigor (regra do dono, 16/12: lib/habilitacao-leitura-ia.js). A antiga fica no histórico.
 * Desenhos: docs/superpowers/specs/2026-12-15-habilitacao-envio-em-lote-design.md e
 * docs/superpowers/specs/2026-12-16-leitura-ia-habilitacao-design.md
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
  const marcadas = naoGravadas.filter((l) => l.marcada !== false);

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
      etapa: "texto",
      erro: null,
      ref: null,
      novaVersao: true,
      marcada: true,
      numero: "",
      orgao_emissor: "",
      avisosIA: [],
      ...sugestaoDoArquivo({ nomeArquivo: file.name }),
    }));
    setLinhas((ls) => [...ls, ...novas]);
    try {
      for (let i = 0; i < novas.length; i++) {
        setLendo({ atual: i + 1, total: novas.length });
        const l = novas[i];
        // 1. leitura local (nome e texto do PDF): instantânea, fica se a IA falhar
        const texto = await textoDoPdf(l.file);
        let linha = { ...l, ...sugestaoDoArquivo({ nomeArquivo: l.file.name, texto }) };
        alterar(l.chave, { ...linha, etapa: "ia" });
        // 2. o arquivo sobe agora (a IA lê do Storage) e a IA lê
        const avisosIA = [];
        let ref = null;
        try {
          ref = refDoUpload(
            await sigo.integrations.Core.UploadFile({
              file: l.file,
              bucket: BUCKET_HABILITACAO,
              mimeType: mimeDo(l.file),
            })
          );
        } catch (err) {
          console.error("[Habilitação] envio em lote (leitura):", err);
        }
        if (!ref) {
          avisosIA.push("A IA não leu: o arquivo não subiu agora (ele sobe de novo ao gravar).");
        } else {
          const r = await lerComIA(sigo.functions.invoke, {
            molde: "certidao",
            ref,
            tamanho: l.file.size,
          });
          if (r.ok) {
            linha = linhaComLeitura(linha, r.resultado);
            avisosIA.push(...r.avisos);
          } else {
            avisosIA.push(r.mensagem);
          }
        }
        // 3. sai desmarcada: a certidão mais antiga que a em vigor (não substitui a atual) e o
        //    arquivo que já está na biblioteca (mesmo nome e validade: enviado de novo)
        setLinhas((ls) => {
          const todas = ls.map((x) =>
            x.chave === l.chave
              ? { ...x, ...linha, ref, avisosIA, status: "pendente", etapa: null }
              : x
          );
          const nova = todas.find((x) => x.chave === l.chave);
          const alvoId = nova ? alvoDaSubstituicao(nova, todas, documentos).id : null;
          const alvo = alvoId ? documentos.find((d) => d?.id === alvoId) : null;
          const desmarcar =
            (alvo && maisAntigaQueAtual(nova, alvo)) || jaNaBiblioteca(nova, documentos);
          return desmarcar
            ? todas.map((x) => (x.chave === l.chave ? { ...x, marcada: false } : x))
            : todas;
        });
      }
    } finally {
      setLendo(null);
    }
  };

  const gravarTodos = async () => {
    const lista = linhas; // a ordem e os tipos de agora decidem a nova versão automática
    const aGravar = lista.filter((l) => l.status !== "gravado" && l.marcada !== false);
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
            substitui_id: l.novaVersao ? alvoDaSubstituicao(l, lista, documentos).id : null,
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
            Escolha até {LIMITE_ARQUIVOS_LOTE} arquivos (PDF, JPG ou PNG, até 50 MB cada). A IA lê
            cada arquivo e preenche o tipo, o nome, o número, o órgão emissor e as datas; a certidão
            nova substitui a que está em vigor (a antiga fica no histórico). Confira e corrija antes
            de gravar: só as linhas marcadas são gravadas.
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
                <Loader2 className="h-4 w-4 animate-spin" /> Lendo os arquivos com IA ({lendo.atual}{" "}
                de {lendo.total}) — de 20 a 60 segundos cada…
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
                const sub = alvoDaSubstituicao(l, linhas, documentos);
                const alvo = sub.id ? documentos.find((d) => d?.id === sub.id) : null;
                const antiga = !!alvo && maisAntigaQueAtual(l, alvo);
                const repetida = l.status !== "gravado" && !!jaNaBiblioteca(l, documentos);
                // a pessoa escolhe: vários do mesmo órgão, ou nenhum do órgão mas outros do tipo em vigor
                const precisaEscolher = l.status !== "gravado" && sub.opcoes.length > 0;
                const variosDoOrgao = sub.candidatos.length > 1;
                const avisos =
                  l.status === "gravado"
                    ? []
                    : [
                        // o documento que esta substitui não conta como "mesmo nome em vigor"
                        ...avisosDaLinha(
                          l,
                          linhas,
                          alvo && l.novaVersao
                            ? documentos.filter((d) => d?.id !== alvo.id)
                            : documentos,
                          hoje
                        ),
                        ...(repetida
                          ? [
                              "Já está na biblioteca com o mesmo nome e validade: fica desmarcada para não duplicar",
                            ]
                          : []),
                        ...(antiga
                          ? [
                              `Mais antiga que a que está em vigor (válida até ${fmtData(alvo.validade)}): deixe desmarcada se for só uma cópia antiga`,
                            ]
                          : []),
                        // tipo único já avisa "mais de um arquivo deste tipo no lote"
                        ...(sub.repetido && !tipoDocumento(l.tipo)?.unico
                          ? ["Outro arquivo desta lista já substitui o mesmo documento"]
                          : []),
                        ...(precisaEscolher && variosDoOrgao && !sub.id && !sub.escolhido
                          ? [
                              "Há mais de um documento em vigor deste órgão: escolha qual esta substitui",
                            ]
                          : []),
                        ...(l.avisosIA || []),
                      ];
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
                      {l.status !== "gravado" && (
                        <Checkbox
                          checked={l.marcada !== false}
                          disabled={travada}
                          aria-label="Gravar este documento"
                          title="Gravar este documento"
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
                      {l.etapa === "ia" && (
                        <span className="flex items-center gap-1 text-xs font-medium text-amber-700">
                          <Sparkles className="h-3.5 w-3.5" /> Lendo com IA…
                        </span>
                      )}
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
                          onChange={(e) =>
                            alterar(l.chave, {
                              tipo: e.target.value,
                              substituiEscolhido: undefined,
                            })
                          }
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
                      <label className="sm:col-span-4">
                        <span className="mb-1 block text-xs text-slate-500">Número</span>
                        <Input
                          value={l.numero || ""}
                          maxLength={120}
                          disabled={travada}
                          onChange={(e) => alterar(l.chave, { numero: e.target.value })}
                        />
                      </label>
                      <label className="sm:col-span-8">
                        <span className="mb-1 block text-xs text-slate-500">Órgão emissor</span>
                        <Input
                          value={l.orgao_emissor || ""}
                          maxLength={200}
                          disabled={travada}
                          onChange={(e) => alterar(l.chave, { orgao_emissor: e.target.value })}
                        />
                      </label>
                    </div>

                    {precisaEscolher && (
                      <label className="mt-2 flex flex-wrap items-center gap-2 text-sm text-slate-700">
                        <span>
                          {variosDoOrgao
                            ? "Esta certidão substitui:"
                            : "Não achei uma do mesmo órgão em vigor. Esta substitui:"}
                        </span>
                        <select
                          value={
                            sub.escolhido
                              ? l.substituiEscolhido || ""
                              : (sub.id ?? (variosDoOrgao ? "__escolha" : ""))
                          }
                          disabled={travada}
                          onChange={(e) =>
                            alterar(l.chave, {
                              substituiEscolhido:
                                e.target.value === "__escolha" ? undefined : e.target.value,
                            })
                          }
                          className="h-8 rounded-md border border-input bg-background px-2 text-sm disabled:opacity-60"
                        >
                          {variosDoOrgao && !sub.id && !sub.escolhido && (
                            <option value="__escolha">Escolha…</option>
                          )}
                          {sub.opcoes.map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.nome}
                              {d.validade ? ` (válida até ${fmtData(d.validade)})` : ""}
                            </option>
                          ))}
                          <option value="">Nenhuma — entra como documento novo</option>
                        </select>
                      </label>
                    )}

                    {alvo && l.status !== "gravado" && (
                      <label className="mt-2 flex items-center gap-2 text-sm text-slate-700">
                        <Checkbox
                          checked={l.novaVersao}
                          disabled={travada}
                          onCheckedChange={(v) => alterar(l.chave, { novaVersao: v === true })}
                        />
                        <span>
                          Vai substituir: “{alvo.nome}”
                          {alvo.validade ? `, válida até ${fmtData(alvo.validade)}` : ""} (fica no
                          histórico)
                        </span>
                      </label>
                    )}

                    {avisos.length > 0 && (
                      <ul className="mt-2 space-y-0.5 text-xs text-amber-800">
                        {avisos.map((a, i) => (
                          <li key={i} className="flex items-start gap-1.5">
                            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
                            {a}
                          </li>
                        ))}
                      </ul>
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
                ? `${linhas.length} arquivo(s) · ${marcadas.length} marcado(s) · ${gravadas} gravado(s)`
                : ""}
          </span>
          <div className="flex gap-2">
            <Button variant="outline" disabled={ocupado} onClick={() => fechar(false)}>
              Fechar
            </Button>
            <Button
              className="bg-amber-500 hover:bg-amber-600"
              disabled={ocupado || marcadas.length === 0}
              onClick={gravarTodos}
            >
              {gravando ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
              {linhas.some((l) => l.status === "erro") ? "Tentar de novo" : "Gravar marcados"}
              {marcadas.length ? ` (${marcadas.length})` : ""}
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}

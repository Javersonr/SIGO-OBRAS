/**
 * "Assinar digitalmente" (aba Arquivos da oportunidade): lê o PDF no navegador, acha o bloco de
 * assinatura de cada titular (nome ou CPF embaixo do traço) e pede ao servidor a assinatura A1
 * (função assinar-pdf), um certificado por pedido. Cada pedido leva o SHA-256 do PDF que a janela
 * leu (ou o que o pedido anterior devolveu): o servidor só assina esse mesmo arquivo. O
 * certificado e a senha nunca chegam ao navegador.
 */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { FileSignature, Loader2, ShieldCheck } from "lucide-react";
import { sigo, resolveStorageUrl } from "@/api/sigoClient";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { assinaturasMarcadas, linhasDaJanela, pedidoDeAssinatura } from "@/lib/assinatura-digital";
import { localizarNoPdf, sha256Hex } from "@/lib/assinatura-digital-pdf";

const TEXTO_ESTADO = {
  achado: (l) =>
    `Assina no bloco com o ${l.achado.por === "cpf" ? "CPF" : "nome"} (página ${l.achado.pagina})`,
  nao_achado: () => "Não achei o nome no documento: se marcar, assina no fim da última página",
  sem_autorizacao: () => "Você não está autorizado a usar este certificado",
  vencido: () => "Certificado vencido",
};

async function bytesDoArquivo(ref) {
  const url = await resolveStorageUrl(ref);
  if (!url) throw new Error("arquivo não encontrado no armazenamento");
  const r = await fetch(url);
  if (!r.ok) throw new Error(`não consegui baixar o arquivo (${r.status})`);
  return new Uint8Array(await r.arrayBuffer());
}

export default function AssinarDigitalDialog({ arquivo, open, onOpenChange, onAssinado }) {
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  const [linhas, setLinhas] = useState([]);
  const [marcados, setMarcados] = useState(() => new Set());
  const [assinando, setAssinando] = useState(false);
  // SHA-256 do PDF que a janela leu
  const hashRef = useRef("");

  useEffect(() => {
    if (!open || !arquivo) return;
    let vivo = true;
    setCarregando(true);
    setErro("");
    setAviso("");
    setLinhas([]);
    setMarcados(new Set());
    hashRef.current = "";
    (async () => {
      try {
        const { data } = await sigo.functions.invoke("assinarPdf", { acao: "listar" });
        if (data?.success === false) throw new Error(data.error);
        const certificados = data?.certificados || [];
        if (!vivo) return;
        if (!certificados.length) {
          setErro(
            "Nenhum certificado cadastrado. O administrador cadastra em Configurações → Empresa → Certificados para assinatura."
          );
          return;
        }
        let bytes;
        try {
          bytes = await bytesDoArquivo(arquivo.url);
        } catch (e) {
          if (vivo) setErro("Não consegui abrir o documento: " + (e?.message || "erro"));
          return;
        }
        hashRef.current = await sha256Hex(bytes);
        let achados = {};
        try {
          achados = (await localizarNoPdf(bytes, certificados)).achados;
        } catch (e) {
          console.warn("[Assinatura] leitura do PDF:", e?.message || e);
          if (vivo) {
            setAviso(
              "Não consegui ler o texto do PDF: quem você marcar assina no fim da última página."
            );
          }
        }
        if (!vivo) return;
        const l = linhasDaJanela(certificados, achados);
        setLinhas(l);
        setMarcados(new Set(l.filter((x) => x.marcadoInicial).map((x) => x.certificado.id)));
      } catch (e) {
        if (vivo) setErro("Não consegui carregar os certificados: " + (e?.message || "erro"));
      } finally {
        if (vivo) setCarregando(false);
      }
    })();
    return () => {
      vivo = false;
    };
  }, [open, arquivo]);

  const escolhidas = useMemo(() => assinaturasMarcadas(linhas, marcados), [linhas, marcados]);
  const quantos = escolhidas.length;

  const alternar = (id, marcar) =>
    setMarcados((s) => {
      const n = new Set(s);
      if (marcar) n.add(id);
      else n.delete(id);
      return n;
    });

  const nomeDe = (id) => linhas.find((l) => l.certificado.id === id)?.certificado.titular_nome;

  // um certificado por pedido, em sequência; para no primeiro erro (o que já assinou fica)
  const assinar = async () => {
    if (!quantos || assinando || !arquivo || !hashRef.current) return;
    setAssinando(true);
    let feitas = 0;
    let falha = "";
    try {
      for (const a of escolhidas) {
        try {
          const { data } = await sigo.functions.invoke(
            "assinarPdf",
            pedidoDeAssinatura(arquivo.id, hashRef.current, a)
          );
          if (data?.success === false) throw new Error(data.error);
          if (data?.sha256) hashRef.current = data.sha256;
          feitas += data?.assinados || 0;
        } catch (e) {
          falha = `${nomeDe(a.certificado_id) || "certificado"}: ${e?.message || "erro"}`;
          break;
        }
      }
      if (feitas) {
        toast.success(feitas === 1 ? "Documento assinado" : `${feitas} assinaturas feitas`);
      } else if (!falha) {
        toast.info("Este arquivo já tinha essas assinaturas");
      }
      if (falha) toast.error("Não foi possível assinar — " + falha);
      onOpenChange?.(false);
      if (feitas) {
        try {
          await onAssinado?.();
        } catch (err) {
          console.error("Erro ao recarregar os arquivos depois da assinatura:", err);
          toast.error("Documento assinado, mas a lista não atualizou. Atualize a página.");
        }
      }
    } finally {
      setAssinando(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => !assinando && onOpenChange?.(v)}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileSignature className="w-5 h-5 text-blue-600" />
            Assinar digitalmente
          </DialogTitle>
          <DialogDescription className="break-words">{arquivo?.nome}</DialogDescription>
        </DialogHeader>

        {carregando ? (
          <div className="flex items-center gap-2 text-sm text-slate-500 py-6 justify-center">
            <Loader2 className="w-4 h-4 animate-spin" /> Lendo o documento…
          </div>
        ) : erro ? (
          <p className="text-sm text-slate-600 py-2">{erro}</p>
        ) : (
          <div className="space-y-3">
            {aviso && (
              <p className="text-xs rounded border border-amber-200 bg-amber-50 text-amber-800 p-2">
                {aviso}
              </p>
            )}
            <ul className="space-y-2">
              {linhas.map((l) => {
                const pode = l.estado === "achado" || l.estado === "nao_achado";
                const id = `assinar-${l.certificado.id}`;
                return (
                  <li
                    key={l.certificado.id}
                    className={`flex items-start gap-3 rounded border p-2 ${pode ? "" : "opacity-60"}`}
                  >
                    <Checkbox
                      id={id}
                      className="mt-1"
                      disabled={!pode || assinando}
                      checked={marcados.has(l.certificado.id)}
                      onCheckedChange={(v) => alternar(l.certificado.id, v === true)}
                    />
                    <label htmlFor={id} className="text-sm leading-tight cursor-pointer">
                      <span className="font-medium text-slate-800">
                        {l.certificado.titular_nome}
                      </span>
                      <span className="text-slate-500"> · {l.certificado.papel_rotulo}</span>
                      <span
                        className={`block text-xs mt-0.5 ${l.estado === "achado" ? "text-green-700" : "text-slate-500"}`}
                      >
                        {TEXTO_ESTADO[l.estado](l)}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
            <p className="text-xs text-slate-500 flex items-start gap-1">
              <ShieldCheck className="w-3.5 h-3.5 mt-0.5 shrink-0" />
              Assinatura ICP-Brasil (PAdES). O arquivo da linha é trocado pela versão assinada;
              confira em validar.iti.gov.br.
            </p>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" disabled={assinando} onClick={() => onOpenChange?.(false)}>
            Cancelar
          </Button>
          <Button
            disabled={!quantos || assinando || carregando}
            onClick={assinar}
            className="gap-1"
          >
            {assinando ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <FileSignature className="w-4 h-4" />
            )}
            {quantos > 1 ? `Assinar (${quantos})` : "Assinar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

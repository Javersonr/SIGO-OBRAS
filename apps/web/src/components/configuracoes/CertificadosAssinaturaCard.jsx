/**
 * Configurações → Empresa → "Certificados para assinatura" (spec 2026-12-15 §1).
 * O administrador cadastra o certificado A1 (.pfx) de cada pessoa que assina pela empresa
 * (representante legal, sócio, engenheiro) e escolhe quem pode usar cada um. O arquivo e a senha
 * vão direto para o servidor (função assinar-pdf): a tela nunca recebe nenhum dos dois de volta.
 */
import React, { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { FileKey2, Loader2, Plus, ShieldAlert, ShieldCheck, Trash2, Users } from "lucide-react";
import { sigo } from "@/api/sigoClient";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  PAPEIS_ASSINATURA,
  seloDaValidade,
  validarArquivoCertificado,
} from "@/lib/assinatura-digital";

const SEM_TITULAR = "__nenhum__";

const COR_SELO = {
  red: "bg-red-100 text-red-800 border-red-200",
  amber: "bg-amber-100 text-amber-800 border-amber-200",
  green: "bg-green-100 text-green-800 border-green-200",
};

const EVENTO = {
  cadastro: "cadastrou",
  autorizados: "mudou os autorizados de",
  remocao: "removeu",
  assinatura: "assinou com",
};

async function chamar(payload) {
  const { data } = await sigo.functions.invoke("assinarPdf", payload);
  if (data?.success === false) throw new Error(data.error || "erro");
  return data;
}

function lerComoBase64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ""));
    r.onerror = () => reject(new Error("não consegui ler o arquivo"));
    r.readAsDataURL(file);
  });
}

/** Lista de usuários com caixa de marcar (quem pode usar o certificado). */
function EscolherAutorizados({ usuarios, valor, onChange, desabilitado, prefixo }) {
  if (!usuarios.length) return <p className="text-xs text-slate-500">Nenhum usuário ativo.</p>;
  return (
    <div className="max-h-44 overflow-y-auto rounded border p-2 space-y-1">
      {usuarios.map((u) => {
        const id = `${prefixo}-${u.email}`;
        return (
          <div key={u.email} className="flex items-center gap-2">
            <Checkbox
              id={id}
              disabled={desabilitado}
              checked={valor.includes(u.email)}
              onCheckedChange={(v) =>
                onChange(v === true ? [...valor, u.email] : valor.filter((e) => e !== u.email))
              }
            />
            <label htmlFor={id} className="text-sm cursor-pointer">
              {u.nome}
              {u.nome !== u.email && <span className="text-slate-400"> · {u.email}</span>}
            </label>
          </div>
        );
      })}
    </div>
  );
}

function EscolherTitular({ usuarios, valor, onChange, desabilitado }) {
  return (
    <Select
      value={valor || SEM_TITULAR}
      onValueChange={(v) => onChange(v === SEM_TITULAR ? "" : v)}
      disabled={desabilitado}
    >
      <SelectTrigger>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={SEM_TITULAR}>Não avisar ninguém</SelectItem>
        {usuarios.map((u) => (
          <SelectItem key={u.email} value={u.email}>
            {u.nome}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

const FORM_VAZIO = { papel: "", arquivo: null, senha: "", autorizados: [], titular: "" };

export default function CertificadosAssinaturaCard() {
  const [dados, setDados] = useState(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState("");
  const [form, setForm] = useState(null); // null = fechado
  const [salvando, setSalvando] = useState(false);
  const [editando, setEditando] = useState(null); // { id, autorizados, titular }
  const [inputKey, setInputKey] = useState(0);

  const carregar = useCallback(async () => {
    setCarregando(true);
    setErro("");
    try {
      setDados(await chamar({ acao: "listar" }));
    } catch (e) {
      setErro(e?.message || "erro");
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => {
    carregar();
  }, [carregar]);

  const usuarios = dados?.usuarios || [];
  const nomeDoUsuario = (email) => usuarios.find((u) => u.email === email)?.nome || email;

  const cadastrar = async () => {
    if (!form.papel) return toast.error("Escolha o papel de quem assina");
    const v = validarArquivoCertificado(form.arquivo);
    if (!v.ok) return toast.error(v.erro);
    if (!form.senha) return toast.error("Informe a senha do certificado");
    setSalvando(true);
    try {
      const r = await chamar({
        acao: "cadastrar",
        papel: form.papel,
        pfx_base64: await lerComoBase64(form.arquivo),
        senha: form.senha,
        autorizados: form.autorizados,
        titular_email: form.titular || null,
      });
      toast.success(`Certificado de ${r.certificado?.titular_nome || "titular"} cadastrado`);
      if (r.icp_brasil === false) {
        toast.warning("Este certificado não é ICP-Brasil: a assinatura não vale como oficial.");
      }
      setForm(null);
      setInputKey((k) => k + 1);
      await carregar();
    } catch (e) {
      toast.error("Não foi possível cadastrar: " + (e?.message || "erro"));
    } finally {
      setSalvando(false);
    }
  };

  const salvarAutorizados = async () => {
    setSalvando(true);
    try {
      await chamar({
        acao: "autorizados",
        certificado_id: editando.id,
        autorizados: editando.autorizados,
        titular_email: editando.titular || null,
      });
      toast.success("Autorizados atualizados");
      setEditando(null);
      await carregar();
    } catch (e) {
      toast.error("Não foi possível salvar: " + (e?.message || "erro"));
    } finally {
      setSalvando(false);
    }
  };

  const remover = async (c) => {
    if (
      !window.confirm(
        `Remover o certificado de ${c.titular_nome}? O arquivo e a senha são apagados do SIGO; os documentos já assinados continuam valendo.`
      )
    ) {
      return;
    }
    setSalvando(true);
    try {
      await chamar({ acao: "remover", certificado_id: c.id });
      toast.success("Certificado removido");
      await carregar();
    } catch (e) {
      toast.error("Não foi possível remover: " + (e?.message || "erro"));
    } finally {
      setSalvando(false);
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
        <CardTitle className="flex items-center gap-2 text-base">
          <FileKey2 className="w-5 h-5 text-blue-600" />
          Certificados para assinatura
        </CardTitle>
        {dados?.pode_gerenciar && !form && (
          <Button size="sm" className="gap-1" onClick={() => setForm({ ...FORM_VAZIO })}>
            <Plus className="w-4 h-4" /> Cadastrar certificado
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-slate-500">
          Certificado A1 (arquivo .pfx) do representante legal, dos sócios e do engenheiro. Com ele,
          o botão "Assinar digitalmente" da aba Arquivos assina procurações, declarações e planilhas
          em PDF no lugar certo. O arquivo e a senha ficam guardados só no servidor.
        </p>

        {carregando && !dados ? (
          <div className="flex items-center gap-2 text-sm text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin" /> Carregando…
          </div>
        ) : erro ? (
          <div className="text-sm text-red-700">
            Não consegui carregar os certificados: {erro}{" "}
            <Button variant="link" className="h-auto p-0" onClick={carregar}>
              Tentar de novo
            </Button>
          </div>
        ) : null}

        {form && (
          <div className="rounded border border-blue-200 bg-blue-50/40 p-3 space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label>Quem é</Label>
                <Select
                  value={form.papel}
                  onValueChange={(v) => setForm((f) => ({ ...f, papel: v }))}
                  disabled={salvando}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Escolha" />
                  </SelectTrigger>
                  <SelectContent>
                    {PAPEIS_ASSINATURA.map((p) => (
                      <SelectItem key={p.valor} value={p.valor}>
                        {p.rotulo}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="cert-arquivo">Arquivo do certificado (.pfx)</Label>
                <Input
                  key={inputKey}
                  id="cert-arquivo"
                  type="file"
                  accept=".pfx,.p12,application/x-pkcs12"
                  disabled={salvando}
                  onChange={(e) => setForm((f) => ({ ...f, arquivo: e.target.files?.[0] || null }))}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="cert-senha">Senha do certificado</Label>
                <Input
                  id="cert-senha"
                  type="password"
                  autoComplete="new-password"
                  value={form.senha}
                  disabled={salvando}
                  onChange={(e) => setForm((f) => ({ ...f, senha: e.target.value }))}
                />
              </div>
              <div className="space-y-1">
                <Label>Avisar o titular no sino (opcional)</Label>
                <EscolherTitular
                  usuarios={usuarios}
                  valor={form.titular}
                  desabilitado={salvando}
                  onChange={(v) => setForm((f) => ({ ...f, titular: v }))}
                />
              </div>
            </div>
            <div className="space-y-1">
              <Label>Quem pode assinar com este certificado</Label>
              <EscolherAutorizados
                prefixo="novo"
                usuarios={usuarios}
                valor={form.autorizados}
                desabilitado={salvando}
                onChange={(v) => setForm((f) => ({ ...f, autorizados: v }))}
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button
                variant="outline"
                disabled={salvando}
                onClick={() => {
                  setForm(null);
                  setInputKey((k) => k + 1);
                }}
              >
                Cancelar
              </Button>
              <Button disabled={salvando} onClick={cadastrar} className="gap-1">
                {salvando && <Loader2 className="w-4 h-4 animate-spin" />}
                Cadastrar
              </Button>
            </div>
          </div>
        )}

        {dados && !dados.certificados?.length && !form && (
          <p className="text-sm text-slate-500">Nenhum certificado cadastrado.</p>
        )}

        <ul className="space-y-3">
          {(dados?.certificados || []).map((c) => {
            const selo = seloDaValidade(c);
            const emEdicao = editando?.id === c.id;
            return (
              <li key={c.id} className="rounded border p-3 space-y-2">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-medium text-slate-800 break-words">{c.titular_nome}</div>
                    <div className="text-xs text-slate-500">
                      {c.papel_rotulo} · {c.tipo}
                      {c.titular_cpf_mascarado && ` · CPF ${c.titular_cpf_mascarado}`}
                    </div>
                    <div className="text-xs text-slate-500 flex items-center gap-1 mt-0.5">
                      {c.icp_brasil ? (
                        <ShieldCheck className="w-3.5 h-3.5 text-green-600" />
                      ) : (
                        <ShieldAlert className="w-3.5 h-3.5 text-amber-600" />
                      )}
                      {c.icp_brasil ? c.emissor : `${c.emissor} (não é ICP-Brasil)`}
                    </div>
                  </div>
                  <Badge variant="outline" className={COR_SELO[selo.cor]}>
                    {selo.texto}
                  </Badge>
                </div>

                {dados.pode_gerenciar && !emEdicao && (
                  <div className="text-xs text-slate-600">
                    <span className="text-slate-500">Podem assinar: </span>
                    {c.autorizados?.length
                      ? c.autorizados.map(nomeDoUsuario).join(", ")
                      : "ninguém ainda"}
                    {c.titular_email && (
                      <span className="text-slate-500">
                        {" "}
                        · avisa {nomeDoUsuario(c.titular_email)}
                      </span>
                    )}
                  </div>
                )}
                {!dados.pode_gerenciar && (
                  <div className="text-xs text-slate-600">
                    {c.posso_usar
                      ? "Você pode assinar com este certificado"
                      : "Você não está autorizado"}
                  </div>
                )}

                {emEdicao && (
                  <div className="space-y-2">
                    <EscolherAutorizados
                      prefixo={c.id}
                      usuarios={usuarios}
                      valor={editando.autorizados}
                      desabilitado={salvando}
                      onChange={(v) => setEditando((e) => ({ ...e, autorizados: v }))}
                    />
                    <div className="space-y-1">
                      <Label className="text-xs">Avisar o titular no sino</Label>
                      <EscolherTitular
                        usuarios={usuarios}
                        valor={editando.titular}
                        desabilitado={salvando}
                        onChange={(v) => setEditando((e) => ({ ...e, titular: v }))}
                      />
                    </div>
                    <div className="flex justify-end gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={salvando}
                        onClick={() => setEditando(null)}
                      >
                        Cancelar
                      </Button>
                      <Button size="sm" disabled={salvando} onClick={salvarAutorizados}>
                        Salvar
                      </Button>
                    </div>
                  </div>
                )}

                {dados.pode_gerenciar && !emEdicao && (
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      className="gap-1"
                      disabled={salvando}
                      onClick={() =>
                        setEditando({
                          id: c.id,
                          autorizados: c.autorizados || [],
                          titular: c.titular_email || "",
                        })
                      }
                    >
                      <Users className="w-3.5 h-3.5" /> Quem pode assinar
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="gap-1 text-red-700 border-red-200"
                      disabled={salvando}
                      onClick={() => remover(c)}
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Remover
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>

        {dados?.pode_gerenciar && dados.registro?.length > 0 && (
          <details className="text-sm">
            <summary className="cursor-pointer text-slate-600">Últimas ações</summary>
            <ul className="mt-2 space-y-1 text-xs text-slate-600">
              {dados.registro.map((r, i) => (
                <li key={i}>
                  {new Date(r.created_at).toLocaleString("pt-BR", {
                    timeZone: "America/Sao_Paulo",
                  })}{" "}
                  — {nomeDoUsuario(r.usuario_email)} {EVENTO[r.evento] || r.evento} o certificado de{" "}
                  {r.titular_nome || "—"}
                  {r.nome_arquivo ? `: "${r.nome_arquivo}"` : ""}
                </li>
              ))}
            </ul>
          </details>
        )}
      </CardContent>
    </Card>
  );
}

import React, { useCallback, useEffect, useState } from "react";
import { Shield, ShieldCheck, Upload } from "lucide-react";
import { sigo } from "@/api/sigoClient";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { seloDaValidade, validarArquivoCertificado } from "@/lib/assinatura-digital";

const COR_SELO = {
  red: "bg-red-100 text-red-800",
  amber: "bg-amber-100 text-amber-800",
  green: "bg-green-100 text-green-800",
};

async function chamar(payload) {
  const { data } = await sigo.functions.invoke("assinarPdf", payload);
  if (!data || data.success === false) throw new Error(data?.error || "o servidor não respondeu");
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

/**
 * Certificado e-CNPJ da empresa. É o MESMO cadastro de Configurações > Empresa > Certificados para
 * assinatura (função assinar-pdf), o único que a busca de notas na Receita usa. A validade e a
 * certificadora são lidas do próprio arquivo; arquivo e senha ficam só no servidor.
 */
export default function CertificadoTab({ empresaAtiva }) {
  const [dados, setDados] = useState(null);
  const [arquivo, setArquivo] = useState(null);
  const [senha, setSenha] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [aviso, setAviso] = useState(null);
  const [erro, setErro] = useState(null);
  const [inputKey, setInputKey] = useState(0);
  const empresaId = empresaAtiva?.id;

  const carregar = useCallback(async () => {
    try {
      setDados(await chamar({ acao: "listar" }));
    } catch (e) {
      setErro("Não consegui carregar os certificados: " + (e?.message || "erro"));
    }
  }, []);

  useEffect(() => {
    setDados(null);
    setAviso(null);
    setErro(null);
    if (empresaId) carregar();
  }, [empresaId, carregar]);

  const enviar = async () => {
    setAviso(null);
    setErro(null);
    const v = validarArquivoCertificado(arquivo);
    if (!v.ok) return setErro(v.erro);
    if (!senha) return setErro("Informe a senha do certificado");
    setEnviando(true);
    try {
      const { certificado } = await chamar({
        acao: "cadastrar",
        papel: "representante_legal",
        pfx_base64: await lerComoBase64(arquivo),
        senha,
        autorizados: [],
        titular_email: null,
      });
      setArquivo(null);
      setSenha("");
      setInputKey((k) => k + 1);
      setAviso(
        certificado?.tipo === "e-CNPJ"
          ? "Certificado salvo. A validade e a certificadora foram lidas do arquivo."
          : "Certificado salvo, mas ele não é um e-CNPJ: a busca de notas na Receita não vai usá-lo."
      );
      await carregar();
    } catch (e) {
      const msg = e?.message || "erro";
      if (/já está cadastrado/i.test(msg)) {
        setAviso("Este certificado já está cadastrado. Não precisa enviar de novo.");
      } else {
        setErro("Não foi possível salvar: " + msg);
      }
    } finally {
      setEnviando(false);
    }
  };

  const daEmpresa = (dados?.certificados || []).filter((c) => c.tipo === "e-CNPJ");

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ShieldCheck className="w-5 h-5 text-green-600" />
            Certificado da empresa (e-CNPJ)
          </CardTitle>
        </CardHeader>
        <CardContent>
          {!dados ? (
            <p className="text-sm text-slate-500">{erro ? "—" : "Carregando..."}</p>
          ) : daEmpresa.length === 0 ? (
            <p className="text-sm text-slate-500">Nenhum e-CNPJ cadastrado.</p>
          ) : (
            <ul className="divide-y">
              {daEmpresa.map((c) => {
                const selo = seloDaValidade(c);
                return (
                  <li key={c.id} className="py-3 flex flex-wrap items-start justify-between gap-2">
                    <div className="text-sm">
                      <p className="font-medium">{c.nome_no_certificado || c.titular_nome}</p>
                      <p className="text-xs text-slate-500">Certificadora: {c.emissor || "—"}</p>
                    </div>
                    <Badge className={COR_SELO[selo.cor]}>{selo.texto}</Badge>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="text-xs text-slate-500 mt-2">
            É este certificado que o botão Buscar notas na Receita usa. Para remover ou escolher
            quem assina com ele, vá em Configurações &gt; Empresa &gt; Certificados para assinatura.
          </p>
        </CardContent>
      </Card>

      {dados?.pode_gerenciar && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Shield className="w-5 h-5 text-blue-600" />
              {daEmpresa.length ? "Trocar ou renovar" : "Cadastrar"}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-slate-600">
              Escolha o arquivo e digite a senha. A validade e a certificadora são preenchidas
              sozinhas. Token físico (A3) não funciona aqui.
            </p>
            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <Label htmlFor="cert-file-input">Arquivo .pfx ou .p12</Label>
                <Input
                  key={inputKey}
                  id="cert-file-input"
                  type="file"
                  accept=".pfx,.p12"
                  disabled={enviando}
                  onChange={(e) => setArquivo(e.target.files?.[0] || null)}
                />
              </div>
              <div>
                <Label htmlFor="cert-senha-empresa">Senha do certificado</Label>
                <Input
                  id="cert-senha-empresa"
                  type="password"
                  autoComplete="new-password"
                  value={senha}
                  disabled={enviando}
                  onChange={(e) => setSenha(e.target.value)}
                />
              </div>
            </div>
            <Button onClick={enviar} disabled={enviando || !arquivo}>
              <Upload className="w-4 h-4 mr-1" />
              {enviando ? "Salvando..." : "Salvar certificado"}
            </Button>
          </CardContent>
        </Card>
      )}
      {aviso && (
        <p className="text-sm text-emerald-700" role="status">
          {aviso}
        </p>
      )}
      {erro && (
        <p className="text-sm text-red-700" role="alert">
          {erro}
        </p>
      )}
    </div>
  );
}

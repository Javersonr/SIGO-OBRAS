import React, { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { KeyRound, Loader2, Copy, MessageCircle, RefreshCw, Power } from "lucide-react";
import { toast } from "sonner";
import { copiarOuOferecer, copiarTexto, dispararModelo } from "@/lib/whatsapp";
import { MODELOS } from "@/lib/whatsapp-modelos";
import { acessoPortal, textoCredenciais, statusAcesso } from "@/lib/portal-funcionario-acesso";
import { useConfirmar } from "@/components/shared/ConfirmarDialog";

const fmtDataHora = (iso) =>
  iso
    ? new Date(iso).toLocaleString("pt-BR", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : null;

/**
 * Login do funcionário no Portal (treinamentos, ciência de entregas,
 * certificados). O RH cria/redefine com senha provisória; a senha pessoal só
 * o funcionário conhece — é o que dá valor de assinatura às confirmações dele.
 */
export default function AcessoPortalCard({ funcionario, empresaAtiva, onMudou }) {
  const [acesso, setAcesso] = useState(undefined); // undefined = carregando; null = sem acesso
  const [credenciais, setCredenciais] = useState(null); // {usuario, senha}
  const [usuarioManual, setUsuarioManual] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [confirmar, dialogoConfirmar] = useConfirmar();

  const carregar = async () => {
    try {
      const r = await acessoPortal.status(empresaAtiva.id);
      setAcesso((r.acessos || []).find((a) => a.funcionario_id === funcionario.id) || null);
    } catch (e) {
      setAcesso(null);
      toast.error(e.message);
    }
  };

  useEffect(() => {
    setCredenciais(null);
    setAcesso(undefined);
    carregar();
  }, [funcionario.id]);

  const executar = async (fn) => {
    setOcupado(true);
    try {
      await fn();
      await carregar();
      onMudou?.();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setOcupado(false);
    }
  };

  const criar = () =>
    executar(async () => {
      const r = await acessoPortal.criar(funcionario.id, usuarioManual.trim());
      setCredenciais({ usuario: r.usuario, senha: r.senha_provisoria });
      toast.success("Acesso criado");
    });

  const redefinir = async () => {
    const confirmado = await confirmar({
      titulo: "Gerar nova senha provisória?",
      texto:
        `${funcionario.nome_completo}: a senha atual deixa de abrir o portal nesta empresa até ele ` +
        "entrar com a nova senha provisória, que vale por 7 dias. Ela aparece uma única vez, para você " +
        "entregar.",
      rotuloConfirmar: "Gerar nova senha",
    });
    if (!confirmado) return;
    executar(async () => {
      const r = await acessoPortal.redefinir(funcionario.id);
      setCredenciais({ usuario: r.usuario, senha: r.senha_provisoria });
      toast.success("Senha redefinida");
    });
  };

  const alternarAtivo = async () => {
    const desativar = acesso?.ativo;
    if (desativar) {
      const confirmado = await confirmar({
        titulo: "Desativar o acesso?",
        texto: `${funcionario.nome_completo} sai do portal na hora e só volta a entrar se você reativar o acesso.`,
        rotuloConfirmar: "Desativar",
        destrutivo: true,
      });
      if (!confirmado) return;
    }
    executar(async () => {
      await acessoPortal.ativo(funcionario.id, !desativar);
      toast.success(desativar ? "Acesso desativado" : "Acesso reativado");
    });
  };

  const mensagem =
    credenciais &&
    textoCredenciais({
      nome: funcionario.nome_completo,
      usuario: credenciais.usuario,
      senha: credenciais.senha,
    });

  const enviarWhats = async () => {
    // null = sem telefone OU só lixo sem dígitos ("-", "não tem"): mesma coisa
    // o servidor lê nome e usuário do banco; a senha provisória (o banco só guarda o hash) vai no pedido
    const via = funcionario.telefone
      ? await dispararModelo({
          tipo: MODELOS.PORTAL_CREDENCIAIS,
          funcionarioId: funcionario.id,
          dados: { senha: credenciais.senha },
          telefone: funcionario.telefone,
          texto: mensagem,
        })
      : null;
    if (via === "evolution") toast.success("📲 Acesso enviado pelo WhatsApp");
    // a senha provisória não pode se perder: copia (ou oferece copiar num clique)
    else if (via === "invalido")
      await copiarOuOferecer(mensagem, "Telefone inválido (corrija o cadastro)");
    else if (via === null) await copiarOuOferecer(mensagem, "Funcionário sem telefone cadastrado");
  };

  const status = statusAcesso(acesso);

  return (
    <div className="rounded-lg border p-3 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <KeyRound className="w-4 h-4 text-slate-600" />
        <span className="font-semibold text-slate-800">Acesso ao Portal do Funcionário</span>
        {acesso === undefined ? (
          <Loader2 className="w-4 h-4 animate-spin text-slate-400" />
        ) : (
          <Badge variant="outline" className={status.classe}>
            {status.rotulo}
          </Badge>
        )}
      </div>

      {acesso && (
        <p className="text-sm text-slate-600">
          Usuário: <span className="font-mono">{acesso.usuario}</span>
          {acesso.ultimo_acesso && ` · último acesso ${fmtDataHora(acesso.ultimo_acesso)}`}
        </p>
      )}

      {/* T38: a senha mudou fora desta empresa (ou o CPF mudou): o que fazer, sem dizer onde nem por quem */}
      {status.dica && <p className="text-xs text-orange-700">{status.dica}</p>}

      {acesso === null && (
        <div className="flex flex-wrap items-end gap-2">
          {!funcionario.cpf && (
            <div className="flex-1 min-w-[200px]">
              <p className="text-xs text-slate-500 mb-1">
                Sem CPF no cadastro — informe um usuário:
              </p>
              <Input
                value={usuarioManual}
                onChange={(e) => setUsuarioManual(e.target.value)}
                placeholder="ex.: joao.silva"
                className="h-9"
              />
            </div>
          )}
          <Button
            size="sm"
            onClick={criar}
            disabled={ocupado || (!funcionario.cpf && !usuarioManual.trim())}
          >
            {ocupado ? (
              <Loader2 className="w-4 h-4 mr-1 animate-spin" />
            ) : (
              <KeyRound className="w-4 h-4 mr-1" />
            )}
            Criar acesso {funcionario.cpf ? "(usuário = CPF)" : ""}
          </Button>
        </div>
      )}

      {acesso && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={redefinir} disabled={ocupado}>
            <RefreshCw className="w-4 h-4 mr-1" /> Redefinir senha
          </Button>
          <Button size="sm" variant="outline" onClick={alternarAtivo} disabled={ocupado}>
            <Power className="w-4 h-4 mr-1" /> {acesso.ativo ? "Desativar" : "Reativar"}
          </Button>
        </div>
      )}

      {credenciais && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-3 space-y-2">
          <p className="text-xs text-amber-800 font-medium">
            Entregue agora — a senha provisória não aparece de novo e vale por 7 dias. No primeiro
            acesso o funcionário cria a senha pessoal dele (ou, se já usa o portal em outra empresa,
            confirma a senha que já usa).
          </p>
          <div className="grid grid-cols-2 gap-2 text-sm">
            <div>
              <p className="text-xs text-slate-500">Usuário</p>
              <p className="font-mono text-base">{credenciais.usuario}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Senha provisória</p>
              <p className="font-mono text-base tracking-wider">{credenciais.senha}</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={async () => {
                if (await copiarTexto(mensagem)) toast.success("Mensagem copiada");
                else toast.error("Não foi possível copiar — anote o usuário e a senha acima");
              }}
            >
              <Copy className="w-4 h-4 mr-1" /> Copiar mensagem
            </Button>
            <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700" onClick={enviarWhats}>
              <MessageCircle className="w-4 h-4 mr-1" /> Enviar pelo WhatsApp
            </Button>
          </div>
        </div>
      )}
      {dialogoConfirmar}
    </div>
  );
}

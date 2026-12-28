import React, { useCallback, useEffect, useState } from "react";
import { sigo } from "@/api/sigoClient";
import { useEmpresa } from "@/Layout";
import { enviarPedidoDeUsuario, motivoDoServidor } from "@/lib/gerenciar-usuario";
import { safeParseJSON } from "@/lib/json-utils";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Plus, Edit, Trash2, Shield } from "lucide-react";
import { toast } from "sonner";
import UsuarioEditModal from "./UsuarioEditModal";

const SEM_RESPOSTA =
  "O servidor não respondeu. Verifique a internet e, antes de repetir, confira a lista: a alteração pode ter sido gravada.";

/**
 * Usuários de uma empresa: lista, cadastro, alteração e remoção. Usada em Configurações e na Administração SaaS.
 * Tudo passa pela função gerenciar-usuario: desde a 0115 o navegador só enxerga e altera o próprio cadastro.
 */
export default function UsuariosTab({
  empresa,
  perfilInicial = "Gestor",
  mostrarRemovidos = false,
}) {
  const { user } = useEmpresa();
  const [lista, setLista] = useState([]);
  const [situacao, setSituacao] = useState("Carregando usuários...");
  const [janela, setJanela] = useState({ aberta: false, usuario: null });
  const usuarios = lista.filter((u) => !u.removido);

  const chamar = useCallback(
    async (pedido) => {
      const { data } = await sigo.functions.invoke("gerenciarUsuario", {
        empresa_id: empresa.id,
        ...pedido,
      });
      return data;
    },
    [empresa.id]
  );

  const carregar = useCallback(async () => {
    const r = await chamar({ acao: "listar", removidos: mostrarRemovidos });
    if (r?.usuarios) setLista(r.usuarios);
    setSituacao(
      r?.usuarios
        ? ""
        : motivoDoServidor(r) || "Não foi possível carregar os usuários. Verifique a internet."
    );
  }, [chamar, mostrarRemovidos]);

  useEffect(() => {
    carregar();
  }, [carregar]);

  const enviar = async (pedido) => {
    const r = await enviarPedidoDeUsuario(chamar, pedido, (pergunta) => window.confirm(pergunta));
    if (!r) return false;
    if (r.success === false) toast.error(motivoDoServidor(r) || SEM_RESPOSTA, { duration: 10000 });
    else toast.success(r.mensagem, { duration: 10000 });
    // também na recusa: o motivo costuma ser a lista estar velha (outro administrador mexeu)
    await carregar();
    return r.success !== false;
  };

  const salvar = async (form) => {
    const { usuario } = janela;
    const gravou = await enviar(
      usuario
        ? { ...form, acao: "atualizar", vinculo_id: usuario.id, versao: usuario.versao }
        : { ...form, acao: "criar" }
    );
    if (gravou) setJanela((j) => ({ ...j, aberta: false }));
  };

  const remover = (u) => {
    const nome = u.nome_completo || u.usuario_email;
    if (window.confirm(`Remover ${nome} desta empresa? O acesso termina na hora.`)) {
      enviar({ acao: "remover", vinculo_id: u.id });
    }
  };

  return (
    <>
      {/* Análise de Permissões */}
      <Card className="mb-6">
        <CardHeader>
          <CardTitle className="text-base">Análise de Permissões</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-4 bg-slate-50 rounded-lg border border-slate-200">
              <p className="text-xs text-slate-500 mb-1">Total de Usuários</p>
              <p className="text-2xl font-bold text-slate-800">{usuarios.length}</p>
            </div>
            <div className="p-4 bg-blue-50 rounded-lg border border-blue-200">
              <p className="text-xs text-slate-500 mb-1">Apenas Perfil</p>
              <p className="text-2xl font-bold text-blue-700">
                {
                  usuarios.filter((u) => {
                    const p = safeParseJSON(u.permissoes, {});
                    return Object.keys(p).length === 0;
                  }).length
                }
              </p>
              <p className="text-xs text-slate-400 mt-1">Sem permissões granulares</p>
            </div>
            <div className="p-4 bg-purple-50 rounded-lg border border-purple-200">
              <p className="text-xs text-slate-500 mb-1">Permissões Granulares</p>
              <p className="text-2xl font-bold text-purple-700">
                {
                  usuarios.filter((u) => {
                    const p = safeParseJSON(u.permissoes, {});
                    return Object.keys(p).length > 0;
                  }).length
                }
              </p>
              <p className="text-xs text-slate-400 mt-1">Com configuração detalhada</p>
            </div>
            <div className="p-4 bg-green-50 rounded-lg border border-green-200">
              <p className="text-xs text-slate-500 mb-1">Admins</p>
              <p className="text-2xl font-bold text-green-700">
                {usuarios.filter((u) => u.perfil === "Admin").length}
              </p>
              <p className="text-xs text-slate-400 mt-1">Acesso completo</p>
            </div>
          </div>
          <div className="mt-4 p-3 bg-amber-50 border border-amber-200 rounded-lg">
            <p className="text-xs text-amber-800 flex items-start gap-2">
              <Shield className="w-4 h-4 flex-shrink-0 mt-0.5" />
              <span>
                <strong>Importante:</strong> Usuários com perfil "Admin" têm acesso total
                independente das permissões granulares.
              </span>
            </p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle>Usuários da Empresa</CardTitle>
          <Button onClick={() => setJanela({ aberta: true, usuario: null })}>
            <Plus className="w-4 h-4 mr-2" /> Novo Usuário
          </Button>
        </CardHeader>
        <CardContent>
          {situacao && (
            <div className="mb-4 flex items-center gap-3 text-sm text-slate-600">
              <span>{situacao}</span>
              <Button variant="outline" size="sm" onClick={carregar}>
                Atualizar
              </Button>
            </div>
          )}
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Nome</TableHead>
                <TableHead>E-mail</TableHead>
                <TableHead>Telefone</TableHead>
                <TableHead>Perfil</TableHead>
                <TableHead>Permissões</TableHead>
                <TableHead className="w-24">Ações</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {lista.map((u) => (
                <TableRow key={u.id} className={u.removido ? "opacity-60" : undefined}>
                  <TableCell className="font-medium">
                    {u.nome_completo || "-"}
                    {u.removido && (
                      <div className="text-xs text-red-600 mt-1">Removido: sem acesso</div>
                    )}
                    {u.perfil === "Cliente" && u.projeto_nome && (
                      <div className="text-xs text-blue-600 mt-1">Projeto: {u.projeto_nome}</div>
                    )}
                    {!u.removido && u.acesso !== "ok" && (
                      <div className="text-xs text-amber-700 mt-1">
                        {u.acesso === "sem_senha"
                          ? "Sem senha: ainda não consegue entrar"
                          : "Conta desativada"}
                      </div>
                    )}
                  </TableCell>
                  <TableCell>{u.usuario_email}</TableCell>
                  <TableCell>{u.telefone || "-"}</TableCell>
                  <TableCell>
                    <Badge variant="secondary">{u.perfil}</Badge>
                  </TableCell>
                  <TableCell>
                    {u.perfil === "Admin" ? (
                      <Badge className="bg-green-100 text-green-700">Acesso Total</Badge>
                    ) : u.perfil === "Cliente" ? (
                      <Badge className="bg-blue-100 text-blue-700">Portal do Cliente</Badge>
                    ) : (
                      (() => {
                        const perms = safeParseJSON(u.permissoes, {});
                        let total = 0;
                        Object.values(perms).forEach((mod) => {
                          if (typeof mod === "object")
                            Object.values(mod).forEach((aba) => {
                              if (typeof aba === "object") total += Object.keys(aba).length;
                            });
                        });
                        return total > 0 ? (
                          <Badge className="bg-blue-100 text-blue-700">{total} funções</Badge>
                        ) : (
                          <span className="text-xs text-slate-400">Sem permissões</span>
                        );
                      })()
                    )}
                  </TableCell>
                  <TableCell>
                    {!u.removido && (
                      <div className="flex gap-2" title={u.protegido || undefined}>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label="Editar usuário"
                          disabled={!!u.protegido}
                          onClick={() => setJanela({ aberta: true, usuario: u })}
                        >
                          <Edit className="w-4 h-4" />
                        </Button>
                        {u.usuario_email !== user?.email && (
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label="Remover usuário"
                            disabled={!!u.protegido}
                            onClick={() => remover(u)}
                          >
                            <Trash2 className="w-4 h-4 text-red-500" />
                          </Button>
                        )}
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <UsuarioEditModal
        open={janela.aberta}
        onOpenChange={(aberta) => setJanela((j) => ({ ...j, aberta }))}
        usuario={janela.usuario}
        onSave={salvar}
        empresaAtiva={empresa}
        perfilInicial={perfilInicial}
      />
    </>
  );
}

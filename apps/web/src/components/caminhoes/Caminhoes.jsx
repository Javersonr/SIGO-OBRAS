// A aba "Caminhões" da Segurança do Trabalho: o dia, o que o gestor decide, os guias, o cadastro e o mês.
import React, { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { lerIrregular, lerManutencoes, lerPainel, naoInstalado } from "@/lib/caminhoes/dados";
import { gruposDe } from "@/lib/caminhoes/decisao";
import { cn } from "@/lib/utils";
import Cadastro from "./Cadastro";
import { BotaoGrande, Carregando, Faixa, useDados } from "./comum";
import Guias from "./Guias";
import Hoje from "./Hoje";
import Irregular from "./Irregular";
import Mes from "./Mes";

const PARTES = [
  ["hoje", "Hoje"],
  ["irregular", "Irregular"],
  ["guias", "Guias"],
  ["cadastro", "Cadastro"],
  ["mes", "Mês"],
];
const parteDe = (nome) => (PARTES.some(([p]) => p === nome) ? nome : "hoje");

/**
 * `ver`: a parte que o endereço pede (o link do WhatsApp manda "irregular"). `versao` muda quando o formulário do
 * caminhão grava. `onNovo()` e `onEditar(id)` abrem esse formulário, que é da página; sem eles, os botões não aparecem.
 * `aoDesativar()`: a página relê a lista de caminhões dela.
 */
export default function Caminhoes({
  empresaAtiva,
  user,
  ver,
  antiga = false,
  versao = 0,
  onNovo,
  onEditar,
  aoDesativar,
}) {
  const empresaId = empresaAtiva?.id;
  // `alvo`: o problema que a parte Irregular manda resolver em Guias
  const [{ parte, alvo }, setOnde] = useState({ parte: parteDe(ver) });
  const irPara = (parte, alvo) => setOnde({ parte, alvo });
  const [pedidos, setPedidos] = useState(0); // o botão "Atualizar" relê também os Guias, o Cadastro e o Mês
  useEffect(() => irPara(parteDe(ver)), [ver]);

  const { dados, erro, carregando, recarregar } = useDados(async () => {
    if (!empresaId) return null;
    const [painel, irregular, manutencoes] = await Promise.all([
      lerPainel(empresaId),
      lerIrregular(empresaId),
      // a função é mais nova que as outras: sem ela não aparece o que é de enviar, e o resto funciona
      lerManutencoes(empresaId).catch((e) => {
        if (!naoInstalado(e)) throw e;
      }),
    ]);
    return { painel, irregular, envios: manutencoes?.envios };
  }, [empresaId, versao]);

  // quem deixa a aba aberta o dia todo vê o que chegou ao voltar para ela
  useEffect(() => {
    const voltou = () => !document.hidden && recarregar();
    document.addEventListener("visibilitychange", voltou);
    return () => document.removeEventListener("visibilitychange", voltou);
  }, [recarregar]);

  if (erro && naoInstalado(erro))
    return <Faixa>O checklist do caminhão ainda não foi ligado no banco de dados.</Faixa>;
  if (!dados)
    return erro ? (
      <div className="space-y-3">
        <Faixa tom="erro">{erro.message}</Faixa>
        <BotaoGrande className="w-full md:w-auto" disabled={carregando} onClick={recarregar}>
          Tentar de novo
        </BotaoGrande>
      </div>
    ) : (
      <Carregando />
    );

  const { painel, irregular, envios } = dados;
  const { decidir, telefone } = gruposDe(irregular.problemas);
  const paraDecidir = decidir.length + telefone.length;

  return (
    <div className="space-y-4">
      {antiga && (
        <Faixa>
          A página antiga de inspeção saiu do ar. O checklist do caminhão agora fica aqui.
        </Faixa>
      )}
      <div className="flex items-center gap-2">
        <div
          role="tablist"
          className="grid flex-1 grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1 sm:flex"
        >
          {PARTES.map(([id, nome]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={parte === id}
              onClick={() => irPara(id)}
              className={cn(
                "flex min-h-11 items-center justify-center gap-1 rounded-lg px-1 text-sm font-semibold sm:flex-1",
                parte === id ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"
              )}
            >
              {nome}
              {id === "irregular" && paraDecidir > 0 && (
                <span className="rounded-full bg-red-600 px-1.5 text-xs leading-5 text-white">
                  {paraDecidir}
                </span>
              )}
            </button>
          ))}
        </div>
        <Button
          variant="outline"
          size="icon"
          aria-label="Atualizar"
          title="Atualizar"
          disabled={carregando}
          onClick={() => {
            setPedidos((n) => n + 1);
            recarregar();
          }}
          className="h-11 w-11 shrink-0"
        >
          <RefreshCw className={cn("h-5 w-5", carregando && "animate-spin")} />
        </Button>
      </div>
      {erro && <Faixa tom="erro">Não atualizou: {erro.message}</Faixa>}
      {!painel.ativo && parte !== "cadastro" && (
        <Faixa>O checklist está desligado nesta empresa. Complete o Cadastro e ligue por lá.</Faixa>
      )}
      {parte === "hoje" && (
        <Hoje
          empresaId={empresaId}
          painel={painel}
          irregular={irregular}
          envios={envios}
          irPara={irPara}
        />
      )}
      {parte === "irregular" && (
        <Irregular
          painel={painel}
          irregular={irregular}
          envios={envios}
          empresa={empresaAtiva}
          recarregar={recarregar}
          irPara={irPara}
        />
      )}
      {parte === "guias" && (
        <Guias
          empresaId={empresaId}
          hoje={painel.hoje}
          versao={pedidos}
          irregular={irregular}
          alvo={alvo}
          aoMudar={recarregar}
          irPara={irPara}
        />
      )}
      {parte === "cadastro" && (
        <Cadastro
          empresaAtiva={empresaAtiva}
          user={user}
          versao={`${versao}/${pedidos}`}
          aoMudar={recarregar}
          onNovo={onNovo}
          onEditar={onEditar}
          aoDesativar={aoDesativar}
        />
      )}
      {parte === "mes" && <Mes key={pedidos} empresaId={empresaId} hoje={painel.hoje} />}
    </div>
  );
}

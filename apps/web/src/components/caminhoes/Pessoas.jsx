// Quem é quem: as pessoas de cada caminhão, e o gestor e o substituto que decidem o que está irregular.
import React, { useId, useState } from "react";
import { Check, Plus, X } from "lucide-react";
import InputTelefone from "@/components/shared/InputTelefone";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select-busca";
import { matchBusca } from "@/lib/busca";
import {
  mapaDePessoas,
  papeisPossiveis,
  pessoasParaSalvar,
  semPapel,
  trocarPapel,
} from "@/lib/caminhoes/cadastro";
import { salvarGestores, salvarPessoas } from "@/lib/caminhoes/dados";
import { digitosTelefone, formatarTelefone } from "@/lib/telefone";
import { cn } from "@/lib/utils";
import { BotaoGrande, Faixa, Folha, Selo, useAcao, Vazio } from "./comum";

const NA_BUSCA = 8;

/** Procurar pelo nome e tocar para colocar. `funcionarios`: os que ainda não estão na lista. */
export function ColocarPessoa({ funcionarios, colocar }) {
  const [busca, setBusca] = useState("");
  const id = useId();
  const achadas = funcionarios.filter((f) => matchBusca(busca, f.nome, f.funcao));
  return (
    <div className="space-y-2">
      <Label htmlFor={id} className="text-base">
        Colocar pessoa
      </Label>
      <Input
        id={id}
        type="search"
        className="h-12"
        placeholder="Procurar pelo nome"
        value={busca}
        onChange={(e) => setBusca(e.target.value)}
      />
      <ul className="divide-y rounded-xl border empty:hidden">
        {achadas.slice(0, NA_BUSCA).map((f) => (
          <li key={f.id}>
            <Button
              variant="ghost"
              className="h-auto min-h-12 w-full justify-start whitespace-normal text-left text-base"
              onClick={() => {
                colocar(f);
                setBusca("");
              }}
            >
              <Plus />
              <span>
                {f.nome}
                {f.funcao && <span className="block text-sm text-slate-500">{f.funcao}</span>}
              </span>
            </Button>
          </li>
        ))}
      </ul>
      {achadas.length > NA_BUSCA && (
        <p className="text-sm text-slate-600">
          Mais {achadas.length - NA_BUSCA}. Escreva o nome para achar.
        </p>
      )}
      {busca && !achadas.length && (
        <p className="text-sm text-slate-600">
          Ninguém com esse nome. Confira na aba Funcionários.
        </p>
      )}
    </div>
  );
}

/** `equipe`: quem está em Quem inspeciona. Muda o que cada papel daqui confere. */
export default function Pessoas({ caminhao, funcionarios, equipe, aoFechar, aoSalvar }) {
  const [mapa, setMapa] = useState(() => mapaDePessoas(caminhao));
  const { fazer, ocupado, erro } = useAcao();

  const ativos = new Map(funcionarios.map((f) => [f.id, f.nome]));
  // quem ficou inativo em Funcionários continua gravado no caminhão até alguém tirar
  const nomeDe = (quem) =>
    ativos.get(quem) ?? caminhao.pessoas.find((p) => p.funcionario_id === quem)?.nome;
  const tirar = (quem) =>
    setMapa(Object.fromEntries(Object.entries(mapa).filter(([outro]) => outro !== quem)));
  const [falta] = semPapel(mapa);
  const salvar = async () => {
    if (await fazer(() => salvarPessoas(caminhao.id, pessoasParaSalvar(mapa)))) aoSalvar();
  };

  return (
    <Folha
      voltar={aoFechar}
      titulo={`Quem usa: ${caminhao.ficha.apelido}`}
      rodape={
        <>
          {falta && <Faixa>Escolha o que {nomeDe(falta)} faz, ou tire da lista.</Faixa>}
          <Faixa tom="erro">{erro}</Faixa>
          <BotaoGrande className="w-full" disabled={ocupado || Boolean(falta)} onClick={salvar}>
            Salvar
          </BotaoGrande>
        </>
      }
    >
      <div className="space-y-6">
        {equipe?.length > 0 && (
          <p>
            As ferramentas do caminhão são conferidas por quem está em Quem inspeciona. A turma não
            confere mais.
          </p>
        )}
        {Object.keys(mapa).length === 0 && (
          <Vazio>Ninguém escolhido ainda. Toque no nome da pessoa, aqui embaixo.</Vazio>
        )}
        <ul className="space-y-3">
          {Object.entries(mapa).map(([quem, papeis]) => (
            <li key={quem} className="space-y-3 rounded-xl border p-4">
              <div className="flex items-center gap-2">
                <p className="min-w-0 flex-1 text-base font-semibold">{nomeDe(quem)}</p>
                {!ativos.has(quem) && <Selo cor="amarelo">Inativo em Funcionários</Selo>}
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-12 w-12 shrink-0"
                  aria-label={`Tirar ${nomeDe(quem)}`}
                  onClick={() => tirar(quem)}
                >
                  <X />
                </Button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {papeisPossiveis(caminhao.ficha, equipe).map(([papel, nome, explica]) => {
                  const marcado = papeis.includes(papel);
                  return (
                    <Button
                      key={papel}
                      variant="outline"
                      aria-pressed={marcado}
                      onClick={() => setMapa(trocarPapel(mapa, quem, papel))}
                      className={cn(
                        "h-auto min-h-12 whitespace-normal",
                        papel === "eletricista" && "col-span-2",
                        marcado &&
                          "border-emerald-600 bg-emerald-50 text-emerald-900 hover:bg-emerald-100"
                      )}
                    >
                      {marcado && <Check />}
                      <span>
                        {nome}
                        {explica && <span className="block font-normal">{explica}</span>}
                      </span>
                    </Button>
                  );
                })}
              </div>
            </li>
          ))}
        </ul>
        <ColocarPessoa
          funcionarios={funcionarios.filter((f) => !mapa[f.id])}
          colocar={(f) => setMapa({ ...mapa, [f.id]: [] })}
        />
      </div>
    </Folha>
  );
}

const NINGUEM = "ninguem";
const mesmo = (a, b) =>
  a?.email === b?.email && digitosTelefone(a?.telefone) === digitosTelefone(b?.telefone);

function Escolha({ papel, frase, gravado, pessoa, usuarios, aoMudar }) {
  const id = useId();
  // quem perdeu o acesso ao SIGO sai de `usuarios`, mas continua gravado
  const semAcesso = gravado && !usuarios.some((u) => u.email === gravado.email);
  const escolher = (email) => {
    if (email === NINGUEM) return aoMudar(null);
    const usuario = usuarios.find((u) => u.email === email);
    aoMudar(email === gravado?.email ? gravado : { email, telefone: usuario.telefone ?? "" });
  };
  return (
    <div className="space-y-3 rounded-xl border bg-white p-4">
      <div>
        <h3 className="font-semibold">{papel}</h3>
        <p className="text-sm text-slate-600">{frase}</p>
      </div>
      <Select value={pessoa?.email ?? NINGUEM} onValueChange={escolher}>
        <SelectTrigger aria-label={papel} className="h-12 text-base">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NINGUEM}>Ninguém</SelectItem>
          {semAcesso && (
            <SelectItem value={gravado.email}>{gravado.nome} (sem acesso ao SIGO)</SelectItem>
          )}
          {usuarios.map((u) => (
            <SelectItem key={u.email} value={u.email}>
              {u.nome}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {pessoa && (
        <div className="space-y-2">
          <Label htmlFor={id}>WhatsApp, com o DDD</Label>
          <InputTelefone
            id={id}
            className="h-12"
            value={pessoa.telefone ?? ""}
            onChange={(telefone) => aoMudar({ ...pessoa, telefone })}
          />
        </div>
      )}
    </div>
  );
}

export function Gestores({ empresaId, cadastro, aoSalvar }) {
  const [gestor, setGestor] = useState(cadastro.gestor);
  const [substituto, setSubstituto] = useState(cadastro.substituto);
  const { fazer, ocupado, erro } = useAcao();
  const regra = (
    <p className="text-slate-700">Só o gestor e o substituto decidem o que está irregular.</p>
  );

  if (!cadastro.posso_editar)
    return (
      <div className="space-y-2">
        {regra}
        {[
          ["Gestor", cadastro.gestor],
          ["Substituto", cadastro.substituto],
        ].map(([papel, p]) => (
          <p key={papel}>
            <span className="font-semibold">{papel}: </span>
            {p
              ? [p.nome, formatarTelefone(p.telefone)].filter(Boolean).join(", ")
              : "ninguém escolhido"}
          </p>
        ))}
      </div>
    );

  const mudou = !mesmo(gestor, cadastro.gestor) || !mesmo(substituto, cadastro.substituto);
  return (
    <div className="space-y-3">
      {regra}
      <p className="text-sm text-slate-600">
        Para achar esta tela pelo menu, a pessoa precisa da permissão Segurança do Trabalho,
        Inspeção de Caminhão. Sem ela, só abre pelo link do aviso.
      </p>
      <div className="grid gap-3 md:grid-cols-2">
        <Escolha
          papel="Gestor"
          frase="Recebe os avisos e decide."
          gravado={cadastro.gestor}
          pessoa={gestor}
          usuarios={cadastro.usuarios}
          aoMudar={setGestor}
        />
        <Escolha
          papel="Substituto"
          frase="Decide quando o gestor não pode."
          gravado={cadastro.substituto}
          pessoa={substituto}
          usuarios={cadastro.usuarios}
          aoMudar={setSubstituto}
        />
      </div>
      <Faixa tom="erro">{erro}</Faixa>
      <BotaoGrande
        className="w-full md:w-auto"
        disabled={ocupado || !mudou}
        onClick={() =>
          fazer(async () => {
            await salvarGestores(empresaId, gestor, substituto);
            await aoSalvar();
          })
        }
      >
        Salvar gestor e substituto
      </BotaoGrande>
    </div>
  );
}

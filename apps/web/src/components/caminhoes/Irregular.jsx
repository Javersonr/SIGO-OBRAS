// Irregular: o gestor decide. O que espera por ele vem primeiro; quem não decide vê tudo.
import React, { useState } from "react";
import { ChevronRight } from "lucide-react";
import { Textarea } from "@/components/ui/textarea";
import { decidirEnvio, resolverFerramenta } from "@/lib/caminhoes/dados";
import {
  COMO_RESOLVEU,
  comoEsta,
  comoResolveu,
  descreverSeparado,
  gruposDe,
  linhasDaFerramenta,
  marcasDe,
  porCaminhao,
  porQueSeparado,
  quemDecide,
  resumoDaFerramenta,
  seloDe,
} from "@/lib/caminhoes/decisao";
import {
  nomeDaFoto,
  quando,
  respostaDaFerramenta,
  textoAoLadoDoNome,
} from "@/lib/caminhoes/semaforo";
import { cn } from "@/lib/utils";
import ChecklistDetalhe from "./ChecklistDetalhe";
import {
  Arquivos,
  BotaoGrande,
  ComOAlmoxarife,
  Faixa,
  Folha,
  Gravar,
  Opcao,
  Selo,
  useAcao,
  Vazio,
} from "./comum";
import Problema from "./Problema";
import { FotosDaFerramenta } from "./VistoriaDetalhe";

const Grupo = ({ titulo, itens, total = itens.length, children }) =>
  itens.length > 0 && (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold">
        {titulo} <span className="font-normal text-slate-600">({total})</span>
      </h2>
      <ul className="space-y-2">{itens.map(children)}</ul>
    </section>
  );

function CartaoDoProblema({ p, hoje, abrir }) {
  const { cor, palavra } = seloDe(p, hoje);
  return (
    <li>
      <button
        type="button"
        onClick={() => abrir(p)}
        className={cn(
          "flex w-full items-center gap-2 rounded-xl border bg-white p-4 text-left text-sm hover:border-slate-400",
          p.vence_amanha && "border-amber-300 bg-amber-50",
          p.vencida && "border-red-300 bg-red-50"
        )}
      >
        <span className="min-w-0 flex-1 space-y-1.5">
          <span className="block text-base font-semibold">
            {p.titulo}: {textoAoLadoDoNome(p)}
          </span>
          <span className="block text-slate-600">
            {p.caminhao} · {quando(p.visto_em, hoje)}
          </span>
          <span className="flex flex-wrap gap-1">
            <Selo cor={cor}>{palavra}</Selo>
            <ComOAlmoxarife p={p} />
          </span>
          {marcasDe(p).map((marca) => (
            <span key={marca} className="block font-medium text-amber-800">
              {marca}
            </span>
          ))}
          {/* nos outros grupos o selo já diz tudo */}
          {["confirmar_telefone", "conserto"].includes(p.situacao) && (
            <span className="block">{comoEsta(p, hoje)}</span>
          )}
        </span>
        <ChevronRight className="h-5 w-5 shrink-0 text-slate-500" />
      </button>
    </li>
  );
}

const Cartao = ({ titulo, selo, detalhe, fotos, children }) => (
  <li className="space-y-3 rounded-xl border bg-white p-4 text-sm">
    <div className="space-y-1">
      <p className="text-base font-semibold">{titulo}</p>
      {selo}
      {detalhe.filter(Boolean).map((linha) => (
        <p key={linha} className="text-slate-600">
          {linha}
        </p>
      ))}
    </div>
    {fotos}
    <div className="flex flex-wrap gap-2 empty:hidden">{children}</div>
  </li>
);

/**
 * A pergunta que vem antes de gravar. `opcoes`: as respostas para tocar, e aí o texto não é obrigatório.
 * `resumo(opcao)` diz o que vai acontecer; `gravar(texto, opcao)` grava.
 */
export function Pergunta({
  titulo,
  detalhe,
  opcoes,
  pergunta,
  resumo,
  rotulo,
  gravar,
  recarregar,
  aoFechar,
}) {
  const [opcao, setOpcao] = useState(null);
  const [texto, setTexto] = useState("");
  const { fazer, ocupado, erro } = useAcao();
  const falta = opcoes
    ? !opcao && "Escolha como foi resolvido."
    : !texto.trim() && "Escreva o motivo.";
  const salvar = async () => {
    const deu = await fazer(async () => {
      await gravar(texto.trim() || null, opcao);
      await recarregar();
    });
    if (deu) aoFechar();
  };
  return (
    <Folha titulo={titulo} detalhe={detalhe} voltar={aoFechar}>
      {opcoes && (
        <div className="grid grid-cols-2 gap-2">
          {Object.entries(opcoes).map(([chave, nome]) => (
            <Opcao key={chave} marcada={opcao === chave} onClick={() => setOpcao(chave)}>
              {nome}
            </Opcao>
          ))}
        </div>
      )}
      <label className="block space-y-2">
        <span className="text-lg font-semibold">{pergunta}</span>
        <Textarea
          className="text-base"
          rows={3}
          maxLength={500}
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
        />
      </label>
      <Gravar falta={falta} resumo={resumo(opcao)} erro={erro} ocupado={ocupado} onClick={salvar}>
        {rotulo}
      </Gravar>
    </Folha>
  );
}

/** O botão que abre a Pergunta. */
function BotaoQuePergunta({ variant, ...pergunta }) {
  const [aberta, setAberta] = useState(false);
  return (
    <>
      <BotaoGrande
        variant={variant}
        className="flex-1 md:flex-none"
        onClick={() => setAberta(true)}
      >
        {pergunta.rotulo}
      </BotaoGrande>
      {aberta && <Pergunta {...pergunta} aoFechar={() => setAberta(false)} />}
    </>
  );
}

function Ferramenta({ f, hoje, edita, recarregar }) {
  const { cor, palavra } = respostaDaFerramenta({ resposta: f.tipo, faltam: f.faltam });
  return (
    <Cartao
      titulo={f.ferramenta}
      selo={<Selo cor={cor}>{palavra}</Selo>}
      detalhe={[f.texto, ...linhasDaFerramenta(f, hoje)]}
      fotos={<FotosDaFerramenta arquivos={f.arquivos} foto_ref={f.foto_ref} />}
    >
      {edita && (
        <BotaoQuePergunta
          rotulo="Resolver"
          titulo="Como foi resolvido?"
          detalhe={`${f.caminhao}: ${f.ferramenta}`}
          opcoes={COMO_RESOLVEU}
          pergunta="Quer anotar alguma coisa?"
          resumo={resumoDaFerramenta}
          gravar={(texto, como) => resolverFerramenta(f.id, como, texto)}
          recarregar={recarregar}
        />
      )}
    </Cartao>
  );
}

function Separado({ s, hoje, euDecido, recarregar }) {
  const { fazer, ocupado, erro } = useAcao();
  const { titulo, texto } = descreverSeparado(s);
  const detalhe = [s.caminhao, titulo].filter(Boolean).join(": ");
  const torto = s.motivo === "nao_entendido";
  const deNovo = () =>
    fazer(async () => {
      await decidirEnvio(s.id, true);
      await recarregar();
    });
  return (
    <Cartao
      titulo={titulo}
      detalhe={[texto, s.caminhao, ...porQueSeparado(s, hoje)]}
      fotos={<Arquivos arquivos={s.arquivos} nomeDe={nomeDaFoto} />}
    >
      {euDecido && (
        <>
          {torto ? (
            <BotaoGrande disabled={ocupado} className="flex-1 md:flex-none" onClick={deNovo}>
              Tentar de novo
            </BotaoGrande>
          ) : (
            <BotaoQuePergunta
              rotulo="Vale"
              titulo="Este registro vale?"
              detalhe={detalhe}
              pergunta="Por que vale?"
              resumo={() => "Entra no sistema como se o celular não estivesse cancelado."}
              gravar={(motivo) => decidirEnvio(s.id, true, motivo)}
              recarregar={recarregar}
            />
          )}
          <BotaoQuePergunta
            variant="outline"
            rotulo="Arquivar"
            titulo="Arquivar este registro?"
            detalhe={detalhe}
            pergunta="Por que não vale?"
            resumo={() => "Sai da lista e não conta. Continua guardado."}
            gravar={(motivo) => decidirEnvio(s.id, false, motivo)}
            recarregar={recarregar}
          />
          <Faixa tom="erro" className="w-full">
            {erro}
          </Faixa>
        </>
      )}
    </Cartao>
  );
}

const Resolvidas = ({ ferramentas, hoje }) =>
  ferramentas.length > 0 && (
    <section className="space-y-1 text-sm text-slate-600">
      <h2 className="font-semibold">
        Ferramentas resolvidas nos últimos 7 dias ({ferramentas.length})
      </h2>
      <ul className="space-y-1">
        {ferramentas.map((f) => (
          <li key={f.id}>
            {f.caminhao}, {f.ferramenta}: {comoResolveu(f, hoje)}
          </li>
        ))}
      </ul>
    </section>
  );

export default function Irregular({ painel, irregular, recarregar, irPara }) {
  const [aberto, setAberto] = useState(null);
  const [checklist, setChecklist] = useState(null);
  const { hoje, problemas, ferramentas, trocados, separados, resolvidos } = irregular;
  const { decidir, documentos, telefone, conserto, programadas } = gruposDe(problemas);

  const problema = (p) => <CartaoDoProblema key={p.id} p={p} hoje={hoje} abrir={setAberto} />;
  const nada = ![problemas, ferramentas, trocados, separados].some((lista) => lista.length);

  return (
    <div className="space-y-6">
      <Faixa>{quemDecide(irregular)}</Faixa>
      {nada && <Vazio>Nada para decidir. Está tudo em dia.</Vazio>}
      <Grupo titulo="Para decidir" itens={decidir}>
        {problema}
      </Grupo>
      <Grupo titulo="Liberado por telefone" itens={telefone}>
        {problema}
      </Grupo>
      <Grupo titulo="Laudos e datas" itens={documentos}>
        {problema}
      </Grupo>
      <Grupo titulo="Em conserto" itens={conserto}>
        {problema}
      </Grupo>
      <Grupo titulo="Programadas" itens={programadas}>
        {problema}
      </Grupo>
      <Grupo
        titulo="Ferramentas que faltam ou estão com defeito"
        itens={porCaminhao(ferramentas)}
        total={ferramentas.length}
      >
        {(c) => (
          <li key={c.id} className="space-y-2">
            <h3 className="font-semibold">{c.nome}</h3>
            <ul className="space-y-2">
              {c.itens.map((f) => (
                <Ferramenta
                  key={f.id}
                  f={f}
                  hoje={hoje}
                  edita={irregular.posso_editar}
                  recarregar={recarregar}
                />
              ))}
            </ul>
          </li>
        )}
      </Grupo>
      <Grupo titulo="Trocado na hora" itens={trocados}>
        {(t) => (
          <Cartao
            key={`${t.checklist_id} ${t.pergunta}`}
            titulo={[t.pergunta, t.texto].filter(Boolean).join(": ")}
            selo={t.ainda_aberto && <Selo cor="amarelo">O defeito continua aberto</Selo>}
            detalhe={[t.caminhao, `${t.por}, ${quando(t.em, hoje)}`]}
            fotos={<Arquivos arquivos={t.arquivos} nomeDe={nomeDaFoto} />}
          >
            <BotaoGrande variant="outline" onClick={() => setChecklist(t.checklist_id)}>
              Ver o checklist
            </BotaoGrande>
          </Cartao>
        )}
      </Grupo>
      <Grupo titulo="Registros separados" itens={separados}>
        {(s) => (
          <Separado
            key={s.id}
            s={s}
            hoje={hoje}
            euDecido={irregular.eu_decido}
            recarregar={recarregar}
          />
        )}
      </Grupo>
      <Grupo titulo="Resolvidos nos últimos 7 dias" itens={resolvidos}>
        {problema}
      </Grupo>
      <Resolvidas ferramentas={irregular.ferramentas_resolvidas} hoje={hoje} />
      {aberto && (
        <Problema
          aberto={aberto}
          irregular={irregular}
          recarregar={recarregar}
          abrirGuias={() => irPara("guias", aberto)}
          aoFechar={() => setAberto(null)}
        />
      )}
      {checklist && (
        <ChecklistDetalhe
          id={checklist}
          painel={painel}
          aoAcertar={recarregar}
          aoFechar={() => setChecklist(null)}
        />
      )}
    </div>
  );
}

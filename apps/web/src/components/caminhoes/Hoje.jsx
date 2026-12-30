// O dia de cada caminhão: o checklist, o munck, as ferramentas, a KM, o abastecimento e o que está parado.
import React, { useRef, useState } from "react";
import { ChevronLeft, ChevronRight, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { lerPainel } from "@/lib/caminhoes/dados";
import { ferramentasParaResolver, seloDe } from "@/lib/caminhoes/decisao";
import {
  antesDeLigar,
  avisosDe,
  corDaResposta,
  doMotorista,
  dosEletricistas,
  hora,
  maiuscula,
  munckDoDia,
  nomeDoMunck,
  pendentesDe,
  porQueCinza,
  quemFez,
  respostaDe,
  seloDaVistoria,
  seloDoDia,
  temRegistro,
  textoAoLadoDoNome,
  textoDasFotos,
  vistoriaDoCaminhao,
} from "@/lib/caminhoes/semaforo";
import { diaDaSemana, somarDias } from "@/lib/data-calendario";
import { formatarDataBR } from "@/lib/financeiro-utils";
import { formatNumber } from "@/lib/formatters";
import { cn } from "@/lib/utils";
import Abastecimento from "./Abastecimento";
import ChecklistDetalhe from "./ChecklistDetalhe";
import { BotaoGrande, Carregando, CpfNaoConfere, Faixa, Selo, useDados, Vazio } from "./comum";
import VistoriaDetalhe from "./VistoriaDetalhe";

/** Um pedaço da linha. Com `abrir`, ele inteiro é o botão. */
function Celula({ nome, abrir, className, children }) {
  const Caixa = abrir ? "button" : "div";
  return (
    <Caixa
      {...(abrir && { type: "button", onClick: abrir })}
      className={cn(
        "relative flex flex-col items-start gap-1 rounded-lg bg-slate-50 p-3 text-left text-sm",
        abrir && "pr-8 hover:bg-slate-100",
        className
      )}
    >
      <span className="text-xs font-medium text-slate-600">{nome}</span>
      {children}
      {abrir && <ChevronRight className="absolute right-2 top-3 h-5 w-5 text-slate-500" />}
    </Caixa>
  );
}

const Feito = ({ k }) => (
  <span>
    {quemFez(k)}, às {hora(k.fim ?? k.inicio)} <CpfNaoConfere quem={k} />
  </span>
);

const Avisos = ({ k, hoje }) =>
  avisosDe(k, hoje).map((aviso) => (
    <span key={aviso} className="flex gap-1 text-amber-800">
      <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
      {aviso}
    </span>
  ));

/** O resultado de uma vistoria das ferramentas. A do eletricista já leva o nome dele no título da célula. */
function Vistoria({ v }) {
  const { cor, palavra, detalhe } = seloDaVistoria(v);
  return (
    <>
      <Selo cor={cor}>{palavra}</Selo>
      {detalhe && <span>{detalhe}</span>}
      {v.de === "eletricista" ? (
        <span>
          Às {hora(v.fim ?? v.inicio)} <CpfNaoConfere quem={v} />
        </span>
      ) : (
        <Feito k={v} />
      )}
      {v.fotos > 0 && <span>{textoDasFotos(v)}</span>}
    </>
  );
}

function Celulas({ c, painel, esperando, abrir }) {
  const { dia, hoje } = painel;
  const [k] = doMotorista(c);
  const munck = munckDoDia(c, dia === hoje);
  const vistoria = vistoriaDoCaminhao(c);
  const eletricistas = dosEletricistas(c);
  const verChecklist = (x) => x && (() => abrir({ checklist: x.id }));
  const verVistoria = (v) => v && (() => abrir({ vistoria: v.id }));
  const mostradas = [vistoria, ...eletricistas.map((e) => e.v)];
  const outros = [
    ...c.checklists
      .filter((x) => x !== k && x !== munck.k)
      .map((x) => ({
        ...x,
        nome: x.parte === "operador" ? `Outro do ${c.munck_nome}` : "Outro",
        palavra: respostaDe(x, c.munck_nome),
        ver: verChecklist(x),
      })),
    ...c.ferramentas.vistorias
      .filter((v) => !mostradas.includes(v))
      .map((v) => ({
        ...v,
        nome: v.de === "eletricista" ? `Outra vistoria de ${v.por}` : "Outra das ferramentas",
        palavra: seloDaVistoria(v).palavra,
        ver: verVistoria(v),
      })),
  ];
  const falta = antesDeLigar(painel) ? (
    <Selo cor="cinza">Sem registro</Selo>
  ) : (
    <span>Não chegou</span>
  );
  return (
    <>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <Celula
          nome="Checklist do motorista"
          abrir={verChecklist(k)}
          className={cn("col-span-2", c.tem_munck && "md:col-span-1")}
        >
          {k ? (
            <>
              <Selo cor={corDaResposta(k)}>{respostaDe(k, c.munck_nome)}</Selo>
              <Feito k={k} />
              <span>{textoDasFotos(k)}</span>
              <Avisos k={k} hoje={hoje} />
            </>
          ) : esperando ? (
            <span>Não chegou, pode estar sem internet</span>
          ) : (
            falta
          )}
        </Celula>
        {c.tem_munck && (
          <Celula nome={maiuscula(c.munck_nome)} abrir={verChecklist(munck.k)}>
            {munck.cor ? <Selo cor={munck.cor}>{munck.palavra}</Selo> : falta}
            {munck.k && <Feito k={munck.k} />}
            {munck.k && munck.k !== k && <Avisos k={munck.k} hoje={hoje} />}
          </Celula>
        )}
        {/* no celular, ao lado do munck; sem munck, a linha toda */}
        <Celula nome="KM" className={c.tem_munck ? "" : "col-span-2 md:col-span-1"}>
          {k?.km != null ? (
            <span className="text-base font-semibold">{formatNumber(k.km)}</span>
          ) : (
            (k?.km_motivo ?? falta)
          )}
        </Celula>
        {(c.ferramentas.total > 0 || vistoria) && (
          <Celula
            nome="Ferramentas do caminhão"
            abrir={verVistoria(vistoria)}
            className="col-span-2 md:col-span-1"
          >
            {vistoria ? <Vistoria v={vistoria} /> : falta}
          </Celula>
        )}
      </div>
      {eletricistas.length > 0 && (
        <section className="space-y-2">
          <h4 className="text-sm font-medium text-slate-600">Ferramentas dos eletricistas</h4>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
            {eletricistas.map(({ id, nome, v }) => (
              <Celula key={id} nome={nome} abrir={verVistoria(v)}>
                {v ? <Vistoria v={v} /> : falta}
              </Celula>
            ))}
          </div>
        </section>
      )}
      {outros.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {outros.map((x) => (
            <Button
              key={x.id}
              variant="outline"
              className="h-auto min-h-12 w-full whitespace-normal md:w-auto"
              onClick={x.ver}
            >
              {x.nome}, às {hora(x.fim ?? x.inicio)}: {x.palavra}
              <CpfNaoConfere quem={x} />
            </Button>
          ))}
        </div>
      )}
    </>
  );
}

function Caminhao({ c, painel, problemas, ferramentas, envios, abrir, aoAcertar, irPara }) {
  const { dia, hoje } = painel;
  const eHoje = dia === hoje;
  const selo = seloDoDia(c, painel, problemas);
  const cinza = selo?.cor === "cinza";
  const chegou = temRegistro(c);
  // antes de ligar, o motivo é um só, e está no alto
  const motivo = cinza && (chegou || !antesDeLigar(painel)) && porQueCinza(c, painel);
  const pendentes = eHoje ? pendentesDe(c, problemas) : [];
  const ruins = eHoje && ferramentasParaResolver(c, ferramentas, envios);
  return (
    <li className="space-y-3 rounded-xl border bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-lg font-semibold">
          {c.apelido} <span className="text-sm font-normal text-slate-600">{c.placa}</span>
        </h3>
        {selo && (
          <Selo cor={selo.cor} className="text-sm">
            {selo.palavra}
          </Selo>
        )}
      </div>
      {motivo && <p className="text-sm text-slate-600">{motivo}</p>}
      {(chegou || !cinza) && (
        <Celulas c={c} painel={painel} esperando={eHoje && !cinza} abrir={abrir} />
      )}
      {c.abastecimentos.map((a) => (
        <Abastecimento
          key={a.id}
          a={a}
          hoje={hoje}
          edita={painel.posso_editar}
          aoAcertar={aoAcertar}
        />
      ))}
      {(pendentes.length > 0 || ruins.texto) && (
        <div className="space-y-3 rounded-lg border p-3">
          {pendentes.map((p) => {
            const { cor, palavra } = seloDe(p, hoje);
            return (
              <p key={p.id} className="flex flex-wrap items-center gap-2 text-sm">
                <Selo cor={cor}>{palavra}</Selo>
                {p.titulo}: {textoAoLadoDoNome(p)}
              </p>
            );
          })}
          {ruins.texto && (
            <p className="flex flex-wrap items-center gap-2 text-sm">
              {ruins.falta && <Selo cor="amarelo">Falta resolver</Selo>}
              {ruins.texto}
            </p>
          )}
          <BotaoGrande className="w-full md:w-auto" onClick={() => irPara("irregular")}>
            Ver em Irregular
          </BotaoGrande>
        </div>
      )}
    </li>
  );
}

/** `problemas`, `ferramentas` e `envios`: o que está aberto agora em Irregular. Em dia que já passou, não entram. */
export function Dia({ painel, problemas, ferramentas, envios, abrir, aoAcertar, irPara }) {
  if (!painel.caminhoes.length)
    return (
      <div className="space-y-3">
        <Vazio>Nenhum caminhão no checklist. Escolha os caminhões no Cadastro.</Vazio>
        <BotaoGrande className="w-full md:w-auto" onClick={() => irPara("cadastro")}>
          Abrir o Cadastro
        </BotaoGrande>
      </div>
    );
  return (
    <>
      {antesDeLigar(painel) && (
        <p className="text-center text-slate-600">O checklist ainda não estava ligado neste dia.</p>
      )}
      <ul className="space-y-3">
        {painel.caminhoes.map((c) => (
          <Caminhao
            key={c.id}
            c={{ ...c, munck_nome: nomeDoMunck(c.munck_nome) }}
            painel={painel}
            problemas={problemas}
            ferramentas={ferramentas}
            envios={envios}
            abrir={abrir}
            aoAcertar={aoAcertar}
            irPara={irPara}
          />
        ))}
      </ul>
    </>
  );
}

export default function Hoje({ empresaId, painel, irregular, envios, irPara }) {
  const [atras, setAtras] = useState(0);
  const [aberto, setAberto] = useState(null);
  const acertou = useRef(false);
  const { hoje } = painel;
  const dia = somarDias(hoje, -atras);
  // `painel` na lista: o botão Atualizar da casca relê também o dia que está na tela. A casca não sabe do acerto de um
  // abastecimento, que muda a média: depois dele, hoje também é relido aqui
  const relido = useDados(
    () => (atras || acertou.current ? lerPainel(empresaId, dia) : null),
    [empresaId, dia, painel]
  );
  const aoAcertar = () => {
    acertou.current = true;
    return relido.recarregar();
  };
  const lido = relido.dados?.dia === dia ? relido.dados : painel;
  const falhou = relido.erro && !relido.carregando;
  const fechar = () => setAberto(null);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <Button
          variant="outline"
          size="icon"
          aria-label="Dia anterior"
          className="h-12 w-12 [&_svg]:size-6"
          onClick={() => setAtras(atras + 1)}
        >
          <ChevronLeft />
        </Button>
        <h2 className="text-center text-lg font-semibold">
          {atras ? maiuscula(diaDaSemana(dia)) : "Hoje"}{" "}
          <span className="block text-sm font-normal text-slate-600">{formatarDataBR(dia)}</span>
        </h2>
        <Button
          variant="outline"
          size="icon"
          aria-label="Próximo dia"
          disabled={!atras}
          className="h-12 w-12 [&_svg]:size-6"
          onClick={() => setAtras(atras - 1)}
        >
          <ChevronRight />
        </Button>
      </div>
      {falhou && <Faixa tom="erro">{relido.erro.message}</Faixa>}
      {lido.dia === dia ? (
        <Dia
          painel={lido}
          problemas={irregular.problemas}
          ferramentas={irregular.ferramentas}
          envios={envios}
          abrir={setAberto}
          aoAcertar={aoAcertar}
          irPara={irPara}
        />
      ) : (
        !falhou && <Carregando />
      )}
      {aberto?.vistoria && (
        <VistoriaDetalhe
          id={aberto.vistoria}
          hoje={hoje}
          irregular={irregular}
          envios={envios}
          irPara={irPara}
          aoFechar={fechar}
        />
      )}
      {aberto?.checklist && (
        <ChecklistDetalhe
          id={aberto.checklist}
          painel={painel}
          aoAcertar={aoAcertar}
          aoFechar={fechar}
        />
      )}
    </div>
  );
}

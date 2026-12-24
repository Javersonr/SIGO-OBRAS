// Caminhões > Guias: os guias do mês da concessionária, e os laudos e as datas que seguram cada caminhão.
import React, { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useConfirmar } from "@/components/shared/ConfirmarDialog";
import { Button } from "@/components/ui/button";
import { outroMes, primeiroDia } from "@/lib/caminhoes/cadastro";
import { lerGuias, ligarGuias, naoInstalado, verGuia } from "@/lib/caminhoes/dados";
import {
  comoResolver,
  MARCAS,
  marcasQueFaltam,
  nomeDoMes,
  oQueSegura,
  quemFezOGuia,
  ruinsDoGuia,
  seloDoControle,
  seloDoGuia,
  separarControles,
  vaiParar,
} from "@/lib/caminhoes/guias";
import { formatarDataBR } from "@/lib/financeiro-utils";
import { cn } from "@/lib/utils";
import {
  BotaoGrande,
  Carregando,
  CpfNaoConfere,
  Faixa,
  Folha,
  Selo,
  useAcao,
  useDados,
  Vazio,
} from "./comum";
import Equipamento from "./Equipamento";
import Equipe, { QuemInspeciona } from "./Equipe";
import GuiaVer, { Imprimir } from "./GuiaVer";
import Laudos from "./Laudos";

const LINHA = {
  vermelha: "border-red-200 bg-red-50",
  amarela: "border-amber-300 bg-amber-50",
};
const Lista = ({ titulo, cor, textos, children }) =>
  textos.length > 0 && (
    <section className="space-y-2">
      <h3 className="text-lg font-semibold">{titulo}</h3>
      {children}
      <ul className="space-y-2">
        {textos.map((texto) => (
          <li key={texto} className={cn("rounded-xl border p-3", LINHA[cor])}>
            {texto}
          </li>
        ))}
      </ul>
    </section>
  );

/** Antes de ligar, o que vai parar e o que falta informar. */
export function LigarGuias({ empresaId, guias, aoLigar, aoFechar }) {
  const { vai_parar, faltas } = guias;
  const { fazer, ocupado, erro } = useAcao();
  const ligar = () =>
    fazer(async () => {
      await ligarGuias(empresaId, true);
      await aoLigar();
    });
  return (
    <Folha
      titulo="Ligar os guias"
      voltar={aoFechar}
      rodape={
        <>
          <Faixa tom="erro">{erro}</Faixa>
          <BotaoGrande
            variant={vai_parar.length ? "destructive" : "default"}
            className="w-full"
            disabled={ocupado}
            onClick={ligar}
          >
            {vai_parar.length ? "Ligar assim mesmo" : "Ligar os guias"}
          </BotaoGrande>
        </>
      }
    >
      <p>
        O guia do mês aparece no celular de quem confere o caminhão, e laudo vencido passa a segurar
        o caminhão.
      </p>
      {!vai_parar.length && (
        <Faixa tom="certo" className="text-base">
          Nenhum caminhão vai parar.
        </Faixa>
      )}
      <Lista titulo="Vai parar na hora" cor="vermelha" textos={vai_parar.map(vaiParar)}>
        <p className="text-slate-600">
          Para não parar, volte e lance o que falta em Laudos e datas.
        </p>
      </Lista>
      <Lista titulo="Falta informar" cor="amarela" textos={faltas.map((f) => f.texto)}>
        <p className="text-slate-600">Não impede ligar. Pode completar depois.</p>
      </Lista>
    </Folha>
  );
}

function Alto({ guias, abrir, desligar, ocupado, erro }) {
  const { ligado, checklist_ligado, equipe, tecnicos, posso_editar: edita } = guias;
  return (
    <section className="space-y-3 rounded-xl border bg-white p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold">Guias da concessionária</h3>
        <Selo cor={ligado ? "verde" : "cinza"}>{ligado ? "Ligados" : "Desligados"}</Selo>
      </div>
      {!ligado && (
        <p className="text-sm text-slate-600">
          Uma vez por mês, quem confere o caminhão responde os guias no celular, com o técnico de
          segurança ao lado.
        </p>
      )}
      {edita && (
        <>
          <Faixa tom="erro">{erro}</Faixa>
          <BotaoGrande
            variant={ligado ? "outline" : "default"}
            className="w-full md:w-auto"
            disabled={ocupado || (!ligado && !checklist_ligado)}
            onClick={ligado ? desligar : () => abrir("ligar")}
          >
            {ligado ? "Desligar os guias" : "Ligar os guias"}
          </BotaoGrande>
          {!ligado && !checklist_ligado && (
            <p className="text-sm text-slate-600">Primeiro ligue o checklist, no Cadastro.</p>
          )}
        </>
      )}
      <div className="space-y-2 border-t pt-3">
        <div className="flex flex-wrap items-center gap-2">
          <h4 className="font-semibold">Quem inspeciona</h4>
          {!tecnicos.length && <Selo cor="amarelo">Falta o técnico de segurança</Selo>}
        </div>
        <QuemInspeciona equipe={equipe} abrir={edita && (() => abrir("equipe"))} />
      </div>
    </section>
  );
}

function GuiaDoMes({ c, guias, mes, abrir }) {
  const { guia } = c;
  const { hoje, tecnicos } = guias;
  const { cor, palavra } = seloDoGuia(c, guias, mes);
  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="font-semibold">Guia do mês</h4>
        <Selo cor={cor} className="text-sm">
          {palavra}
        </Selo>
      </div>
      {guia && (
        <>
          <p className="text-sm">
            {quemFezOGuia(guia, tecnicos, hoje)} <CpfNaoConfere quem={guia} />
          </p>
          <p className="flex flex-wrap items-center gap-2 text-sm">
            {ruinsDoGuia(guia)}
            {guia.rapido && <Selo cor="amarelo">Respondeu rápido demais</Selo>}
          </p>
          <BotaoGrande className="w-full" onClick={() => abrir("ver")}>
            Ver o guia
          </BotaoGrande>
          <Imprimir anexos={guia.anexos} ler={() => verGuia(guia.id)} />
        </>
      )}
    </section>
  );
}

/** Só o gestor marca a troca, e em Irregular: `marcada` é a data que ele deu. */
const irATroca = (marcada, euDecido) => {
  if (!euDecido) return "Ver em Irregular";
  return marcada ? "Mudar a data da troca" : "Marcar a troca";
};

/** Um laudo ou uma data. `abrir(tela, resto)` e `irPara(parte)` levam aonde ele se resolve. */
function Controle({ controle, caminhaoId, emUso, guias, irregular, abrir, irPara }) {
  const { hoje, ligado, posso_editar: edita } = guias;
  const { cor, palavra } = seloDoControle(controle, hoje);
  const { chave, situacao } = controle;
  const resolve = comoResolver(controle);
  const marcas = marcasQueFaltam(controle);
  const emDia = cor === "verde";
  // o Sistema só avisa em Irregular do caminhão em uso: nos outros não há o que marcar
  const troca = resolve === "troca" && ligado && emUso;
  const doControle = (p) => p.caminhao_id === caminhaoId && p.item === `doc:${chave}`;
  const marcada = troca && irregular.problemas.find(doControle)?.data_limite;
  const botoes = [
    edita && resolve === "documento" && !emDia && ["Lançar", () => abrir("lancar", chave)],
    resolve === "documento" &&
      (emDia || controle.documento_id) && [
        edita && marcas.length ? "Marcar" : "Ver",
        () => abrir("laudos", chave),
      ],
    edita &&
      resolve === "equipamento" &&
      !emDia && [
        situacao === "falta" ? "Preencher" : "Corrigir",
        () => abrir("equipamento", chave),
      ],
    troca && [irATroca(marcada, irregular.eu_decido), () => irPara("irregular")],
  ].filter(Boolean);
  return (
    <li className="space-y-2 py-3">
      <div className="flex items-start justify-between gap-2">
        <p className="font-medium">{controle.nome}</p>
        <Selo cor={cor} className="shrink-0">
          {palavra}
        </Selo>
      </div>
      <p className="text-sm text-slate-600">{controle.texto}</p>
      {marcada && (
        <p className="text-sm font-medium">Troca marcada para {formatarDataBR(marcada)}</p>
      )}
      <p className="text-sm font-medium text-red-800 empty:hidden">
        {ligado && oQueSegura(controle)}
      </p>
      {marcas.map((marca) => (
        <p key={marca} className="text-sm font-medium text-amber-800">
          {MARCAS[marca].falta}
        </p>
      ))}
      <div className="flex gap-2 empty:hidden">
        {botoes.map(([nome, ir]) => (
          <Button
            key={nome}
            variant="outline"
            className="h-11 flex-1"
            aria-label={`${nome}: ${controle.nome}`}
            onClick={ir}
          >
            {nome}
          </Button>
        ))}
      </div>
    </li>
  );
}

function LaudosEDatas({ c, ...resto }) {
  const { atencao, emDia } = separarControles(c.controles, resto.guias.hoje);
  const doCaminhao = { caminhaoId: c.id, emUso: !c.sem_uso && c.ficha.no_checklist, ...resto };
  return (
    <section>
      <h4 className="font-semibold">Laudos e datas</h4>
      <ul className="divide-y empty:hidden">
        {atencao.map((k) => (
          <Controle key={k.chave} controle={k} {...doCaminhao} />
        ))}
      </ul>
      {emDia.length > 0 && (
        <details className="group border-t">
          <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 [&::-webkit-details-marker]:hidden">
            <ChevronRight className="h-5 w-5 transition-transform group-open:rotate-90" />
            <Selo cor="verde">{emDia.length} em dia</Selo>
          </summary>
          <ul className="divide-y">
            {emDia.map((k) => (
              <Controle key={k.chave} controle={k} {...doCaminhao} />
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function Caminhao({ c, guias, irregular, mes, abrir, irPara }) {
  const abrirNele = (tela, chave) => abrir(tela, { id: c.id, chave });
  const faltam = guias.faltas.find((f) => f.tipo === "sem_dados" && f.caminhao_id === c.id);
  return (
    <li className="space-y-4 rounded-xl border bg-white p-4">
      <div>
        <h3 className="break-words text-lg font-bold">{c.apelido}</h3>
        <p className="text-sm text-slate-600">{[c.placa, c.modelo].filter(Boolean).join(" · ")}</p>
      </div>
      <GuiaDoMes c={c} guias={guias} mes={mes} abrir={abrirNele} />
      {/* a situação é a de hoje: num mês que passou, seria mentira */}
      {mes === primeiroDia(guias.hoje) && (
        <>
          <LaudosEDatas
            c={c}
            guias={guias}
            irregular={irregular}
            abrir={abrirNele}
            irPara={irPara}
          />
          {guias.posso_editar && (
            <div className="space-y-2">
              <Faixa>{faltam?.texto}</Faixa>
              <BotaoGrande
                variant="outline"
                className="w-full"
                onClick={() => abrirNele("equipamento")}
              >
                Dados do equipamento
              </BotaoGrande>
            </div>
          )}
        </>
      )}
    </li>
  );
}

/** Do problema em Irregular para a tela que resolve: a chave dele é "doc:" e o controle. */
const telaDoProblema = ({ caminhao_id: id, item }) => {
  const chave = item.replace("doc:", "");
  const equipamento = comoResolver({ chave, situacao: "falta" }) === "equipamento";
  return { tela: equipamento ? "equipamento" : "laudos", id, chave };
};

function GuiasDaEmpresa({ empresaId, hoje, versao, irregular, alvo, aoMudar, irPara }) {
  const atual = primeiroDia(hoje);
  const [mes, setMes] = useState(atual);
  const [aberta, setAberta] = useState(() => alvo && telaDoProblema(alvo)); // { tela, id do caminhão, chave }
  const [confirmar, dialogo] = useConfirmar();
  const { fazer, ocupado, erro: erroAoDesligar } = useAcao();
  const { dados, erro, carregando, recarregar } = useDados(
    () => lerGuias(empresaId, mes),
    [empresaId, mes, versao]
  );
  if (erro && naoInstalado(erro))
    return <Faixa>O guia do mês ainda não foi ligado no banco de dados.</Faixa>;

  const guias = dados?.mes === mes && dados;
  const mudou = async () => {
    await recarregar();
    aoMudar();
  };
  const abrir = (tela, resto) => setAberta({ tela, ...resto });
  const fechar = () => setAberta(null);
  const gravou = async () => {
    await mudou();
    fechar();
  };
  const desligar = async () => {
    const sim = await confirmar({
      titulo: "Desligar os guias?",
      texto:
        "O guia do mês sai dos celulares, e o que está parado por laudo ou data volta a poder ser usado.\n\n" +
        "O que já foi feito e lançado continua guardado.",
      rotuloConfirmar: "Desligar",
      destrutivo: true,
    });
    if (!sim) return;
    fazer(async () => {
      await ligarGuias(empresaId, false);
      await mudou();
    });
  };
  const caminhao = guias && aberta?.id && guias.caminhoes.find((c) => c.id === aberta.id);
  const controle = caminhao && caminhao.controles.find((k) => k.chave === aberta.chave);
  const seta = { variant: "outline", size: "icon", className: "h-12 w-12 [&_svg]:size-6" };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2 md:justify-center md:gap-6">
        <Button {...seta} aria-label="Mês anterior" onClick={() => setMes(outroMes(mes, -1))}>
          <ChevronLeft />
        </Button>
        <h2 className="text-center text-lg font-bold">{nomeDoMes(mes)}</h2>
        <Button
          {...seta}
          aria-label="Próximo mês"
          disabled={mes >= atual}
          onClick={() => setMes(outroMes(mes, 1))}
        >
          <ChevronRight />
        </Button>
      </div>
      {erro && !carregando && <Faixa tom="erro">{erro.message}</Faixa>}
      {guias ? (
        <>
          {mes === atual ? (
            <Alto
              guias={guias}
              abrir={abrir}
              desligar={desligar}
              ocupado={ocupado}
              erro={erroAoDesligar}
            />
          ) : (
            <p className="text-center text-slate-600">
              Só os guias. Os laudos e as datas ficam no mês atual.
            </p>
          )}
          {guias.caminhoes.length ? (
            <ul className="grid items-start gap-3 lg:grid-cols-2">
              {guias.caminhoes.map((c) => (
                <Caminhao
                  key={c.id}
                  c={c}
                  guias={guias}
                  irregular={irregular}
                  mes={mes}
                  abrir={abrir}
                  irPara={irPara}
                />
              ))}
            </ul>
          ) : (
            <Vazio>Nenhum caminhão no checklist. Faça a ficha dele no Cadastro.</Vazio>
          )}
        </>
      ) : (
        (carregando || !erro) && <Carregando />
      )}
      {guias && aberta?.tela === "ligar" && (
        <LigarGuias empresaId={empresaId} guias={guias} aoLigar={gravou} aoFechar={fechar} />
      )}
      {guias && aberta?.tela === "equipe" && (
        <Equipe
          empresaId={empresaId}
          equipe={guias.equipe}
          funcionarios={guias.funcionarios}
          aoSalvar={gravou}
          aoFechar={fechar}
        />
      )}
      {caminhao && aberta.tela === "ver" && (
        <GuiaVer
          id={caminhao.guia.id}
          rapido={caminhao.guia.rapido}
          tecnicos={guias.tecnicos}
          hoje={guias.hoje}
          aoFechar={fechar}
        />
      )}
      {caminhao && aberta.tela === "equipamento" && guias.posso_editar && (
        <Equipamento caminhao={caminhao} hoje={guias.hoje} aoSalvar={gravou} aoFechar={fechar} />
      )}
      {controle && ["laudos", "lancar"].includes(aberta.tela) && (
        <Laudos
          caminhao={caminhao}
          controle={controle}
          lancando={aberta.tela === "lancar"}
          guias={guias}
          aoMudar={mudou}
          aoFechar={fechar}
        />
      )}
      {dialogo}
    </div>
  );
}

/**
 * `versao` muda quando o botão "Atualizar" pede. `irregular`: o que a parte Irregular mostra; daqui sai a troca que já
 * tem data. `alvo`: o problema que ela mandou resolver aqui.
 * `aoMudar()`: laudo novo e data nova abrem e fecham avisos em Irregular.
 * Outra empresa, outra tela: nada do que estava aberto ou digitado passa de uma para a outra.
 */
export default function Guias(props) {
  return <GuiasDaEmpresa key={props.empresaId} {...props} />;
}

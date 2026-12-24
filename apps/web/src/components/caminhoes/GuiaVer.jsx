// Um guia do mês, item a item: o que está Não Conforme no alto, depois o resto de cada anexo.
import React from "react";
import { ChevronRight, Printer } from "lucide-react";
import { verGuia } from "@/lib/caminhoes/dados";
import { baixarFolha } from "@/lib/caminhoes/guia-pdf";
import { comoEstaOProblema, nomeDoMes, quemFezOGuia, tempoDoGuia } from "@/lib/caminhoes/guias";
import { avisosDe, nomeDaFoto } from "@/lib/caminhoes/semaforo";
import {
  Arquivos,
  BotaoGrande,
  Carregando,
  CpfNaoConfere,
  Faixa,
  Folha,
  Selo,
  useAcao,
  useDados,
} from "./comum";

/** Um botão por anexo. `ler()`: o guia inteiro, que é o que a folha usa. */
export function Imprimir({ anexos, ler }) {
  const { fazer, ocupado, erro } = useAcao();
  return (
    <div className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-2">
        {anexos.map((anexo) => (
          <BotaoGrande
            key={anexo}
            variant="outline"
            disabled={ocupado}
            onClick={() => fazer(async () => baixarFolha(await ler(), anexo))}
          >
            <Printer />
            Imprimir Anexo {anexo}
          </BotaoGrande>
        ))}
      </div>
      <Faixa tom="erro">{erro}</Faixa>
    </div>
  );
}

const ANEXO = { 10: "Anexo 10, guindauto", 16: "Anexo 16, veículo" };
const RESPOSTA = {
  conforme: ["verde", "Conforme"],
  nao_se_aplica: ["cinza", "Não se aplica"],
  sem_resposta: ["amarelo", "Sem resposta"],
};

function NaoConforme({ i }) {
  const estado = i.problema && comoEstaOProblema(i.problema);
  return (
    <li className="space-y-2 rounded-xl border border-red-200 bg-red-50 p-4">
      <p className="text-sm text-slate-600">
        Anexo {i.anexo}, item {i.n}
      </p>
      <p className="font-medium">{i.texto}</p>
      <p className="empty:hidden">{i.observacao ?? i.problema?.texto}</p>
      {estado && <Selo cor={estado.cor}>{estado.palavra}</Selo>}
      <Arquivos arquivos={i.arquivos} nomeDe={nomeDaFoto} />
    </li>
  );
}

const Resto = ({ anexo, itens }) => (
  <details className="group border-t">
    <summary className="flex min-h-12 cursor-pointer list-none items-center gap-1 font-medium [&::-webkit-details-marker]:hidden">
      <ChevronRight className="h-5 w-5 transition-transform group-open:rotate-90" />
      {ANEXO[anexo]}: {itens.length === 1 ? "1 item" : `${itens.length} itens`}
    </summary>
    <ul className="divide-y text-sm">
      {itens.map((i) => {
        const [cor, palavra] = RESPOSTA[i.resposta];
        return (
          <li key={i.chave} className="flex items-center justify-between gap-3 py-2">
            <span>
              {i.texto}
              {i.observacao && <span className="block text-slate-600">{i.observacao}</span>}
            </span>
            <Selo cor={cor} className="shrink-0">
              {palavra}
            </Selo>
          </li>
        );
      })}
    </ul>
  </details>
);

function Conteudo({ g, rapido, hoje }) {
  const ruins = g.itens.filter((i) => i.resposta === "nao_conforme");
  const outros = g.itens.filter((i) => !ruins.includes(i));
  const avisos = [
    rapido && "Respondeu rápido demais: menos de 3 segundos por item",
    g.terminado && !g.vale && "Outro guia deste mês chegou antes, e é ele que vale",
    ...avisosDe(g, hoje),
  ].filter(Boolean);
  return (
    <>
      <p className="flex flex-wrap items-center gap-3">
        <Selo cor={g.terminado ? "verde" : "amarelo"} className="text-sm">
          {g.terminado ? "Feito" : "Não terminado"}
        </Selo>
        <span>{tempoDoGuia(g)}</span>
      </p>
      <Faixa className="text-base">{avisos.join(". ")}</Faixa>
      <Imprimir anexos={g.anexos} ler={() => g} />
      {ruins.length ? (
        <section className="space-y-3">
          <h3 className="text-lg font-semibold">Não Conforme: {ruins.length}</h3>
          <ul className="space-y-3">
            {ruins.map((i) => (
              <NaoConforme key={i.chave} i={i} />
            ))}
          </ul>
        </section>
      ) : (
        <Faixa tom="certo" className="text-base">
          Nenhum item Não Conforme.
        </Faixa>
      )}
      <section>
        <h3 className="mb-2 text-lg font-semibold">O resto do guia</h3>
        {g.anexos.map((anexo) => (
          <Resto key={anexo} anexo={anexo} itens={outros.filter((i) => i.anexo === anexo)} />
        ))}
      </section>
    </>
  );
}

/** `rapido` vem da lista: o cam_guia_ver não traz. */
export default function GuiaVer({ id, rapido, tecnicos, hoje, aoFechar }) {
  const { dados: g, erro } = useDados(() => verGuia(id), [id]);
  return (
    <Folha
      titulo={g ? `${g.caminhao}: guia de ${nomeDoMes(g.mes)}` : "Guia do mês"}
      detalhe={
        g && (
          <>
            {quemFezOGuia(g, tecnicos, hoje)} <CpfNaoConfere quem={g} />
          </>
        )
      }
      voltar={aoFechar}
    >
      <Faixa tom="erro">{erro?.message}</Faixa>
      {g ? <Conteudo g={g} rapido={rapido} hoje={hoje} /> : !erro && <Carregando />}
    </Folha>
  );
}

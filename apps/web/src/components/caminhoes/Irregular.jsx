// Irregular: no alto, mandar para manutenção e o que está fora; depois, o que o gestor decide. Quem não decide vê tudo.
import React, { useState } from "react";
import { ChevronRight } from "lucide-react";
import { decidirEnvio, resolverFerramenta } from "@/lib/caminhoes/dados";
import {
  comoEsta,
  comoResolveu,
  descreverSeparado,
  gruposDe,
  iguaisNoLaboratorio,
  linhasDaFerramenta,
  marcasDe,
  opcoesDaFerramenta,
  oQueDisse,
  porCaminhao,
  porQueSeparado,
  quemDecide,
  resumoDaFerramenta,
  seloDe,
  voltasRuins,
} from "@/lib/caminhoes/decisao";
import { foramPelaLista, podeIr, separarFerramentas } from "@/lib/caminhoes/manutencao";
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
  Selo,
  soUmToque,
  useAcao,
  Vazio,
} from "./comum";
import Enviar, { Dobra } from "./Enviar";
import Manutencao, { BotaoQuePergunta, Encerrados } from "./Manutencao";
import Problema from "./Problema";
import { FotosDaFerramenta } from "./VistoriaDetalhe";

const Grupo = ({ titulo, itens, children }) =>
  itens.length > 0 && (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold">
        {titulo} <span className="font-normal text-slate-600">({itens.length})</span>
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
 * `parte`: laudo, conserto ou falta, o grupo em que ela está. `enviar()`: abre a folha Enviar só com ela marcada. Sem
 * ele o botão não aparece: a FALTA do celular não vai. `envios`: para dizer se ela já foi e voltou reprovada. `pelaLista`:
 * para dizer se alguma igual a ela foi pela lista de vencimentos.
 */
function Ferramenta({ f, parte, hoje, edita, envios, pelaLista, enviar, recarregar }) {
  // o selo diz o que a parte diz: "Com defeito" na de laudo vencido parecia ferramenta quebrada
  const { cor, palavra } =
    parte === "laudo"
      ? { cor: "vermelho", palavra: "Laudo vencido" }
      : respostaDaFerramenta({ resposta: parte === "falta" ? "falta" : f.tipo, faltam: f.faltam });
  return (
    <Cartao
      titulo={f.ferramenta}
      selo={
        <>
          <Selo cor={cor}>{palavra}</Selo>
          {[...voltasRuins(f, envios), ...iguaisNoLaboratorio(f, pelaLista)].map((aviso) => (
            <p key={aviso} className="break-words font-medium text-amber-800">
              {aviso}
            </p>
          ))}
        </>
      }
      detalhe={[oQueDisse(f), ...linhasDaFerramenta(f, hoje)]}
      fotos={<FotosDaFerramenta arquivos={f.arquivos} foto_ref={f.foto_ref} />}
    >
      {edita && (
        <BotaoQuePergunta
          // onde dá para enviar, o botão escuro é o de enviar: é o que mais se procura. Nas que faltam, é este
          variant={enviar && parte !== "falta" ? "outline" : undefined}
          rotulo="Resolver"
          titulo="Como foi resolvido?"
          detalhe={`${f.caminhao}: ${f.ferramenta}`}
          opcoes={opcoesDaFerramenta(f)}
          pergunta="Quer anotar alguma coisa?"
          resumo={resumoDaFerramenta}
          gravar={(texto, como) => resolverFerramenta(f.id, como, texto)}
          recarregar={recarregar}
        />
      )}
      {enviar && (
        <BotaoGrande
          variant={parte === "falta" ? "outline" : undefined}
          className="flex-1 md:flex-none"
          onClick={enviar}
        >
          Enviar para manutenção
        </BotaoGrande>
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

/** As ferramentas pelo que se faz com elas: laboratório, conserto, ou achar e comprar. */
const FERRAMENTAS = {
  laudo: "Ferramentas com laudo vencido",
  conserto: "Ferramentas quebradas ou para manutenção",
  falta: "Ferramentas que faltam",
};
/** Para onde vai a ferramenta de cada parte, pelo botão dela. */
const ENVIO = { laudo: "laboratorio", conserto: "conserto", falta: "conserto" };

/** `envios`: os do cam_manutencoes. Sem eles, o banco ainda não tem a função, e a tela não oferece enviar. */
export default function Irregular({ painel, irregular, envios, empresa, recarregar, irPara }) {
  const [aberto, setAberto] = useState(null);
  const [checklist, setChecklist] = useState(null);
  // { tipo, caminhao, so }: a folha Enviar. Abre daqui, e não do cartão, que some quando a lista muda
  const [enviando, setEnviando] = useState(null);
  const { hoje, problemas, ferramentas, trocados, separados, resolvidos } = irregular;
  const { decidir, documentos, telefone, conserto, programadas } = gruposDe(problemas);
  const partes = separarFerramentas(ferramentas, envios);
  const pelaLista = foramPelaLista(envios);
  const manutencao = { painel, irregular, envios, empresa, recarregar };
  const edita = irregular.posso_editar;

  const problema = (p) => <CartaoDoProblema key={p.id} p={p} hoje={hoje} abrir={setAberto} />;
  /** O botão de cada ferramenta: a mesma folha do cartão do caminhão, só com ela marcada. */
  const enviarSo = (parte, caminhao, f) =>
    envios && edita && podeIr(f)
      ? () => setEnviando({ tipo: ENVIO[parte], caminhao, so: f.id })
      : null;
  const fora = envios?.filter((envio) => envio.aberto) ?? [];
  const nada = ![problemas, ferramentas, trocados, separados, fora].some((lista) => lista.length);

  return (
    <div className="space-y-6" {...soUmToque}>
      <Faixa>{quemDecide(irregular)}</Faixa>
      {nada && <Vazio>Nada para decidir. Está tudo em dia.</Vazio>}
      {envios && <Manutencao {...manutencao} enviar={setEnviando} irPara={irPara} />}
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
      {Object.entries(FERRAMENTAS).map(
        ([parte, titulo]) =>
          partes[parte].length > 0 && (
            <Dobra key={parte} titulo={titulo} total={partes[parte].length}>
              {porCaminhao(partes[parte]).map(({ id, nome, itens }) => (
                <section key={id} className="space-y-2">
                  <h3 className="font-semibold">{nome}</h3>
                  <ul className="space-y-2">
                    {itens.map((f) => (
                      <Ferramenta
                        key={f.id}
                        f={f}
                        parte={parte}
                        hoje={hoje}
                        edita={edita}
                        envios={envios}
                        pelaLista={pelaLista}
                        enviar={enviarSo(parte, { id, nome }, f)}
                        recarregar={recarregar}
                      />
                    ))}
                  </ul>
                </section>
              ))}
            </Dobra>
          )
      )}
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
      {envios && <Encerrados {...manutencao} />}
      {enviando && <Enviar {...enviando} {...manutencao} aoFechar={() => setEnviando(null)} />}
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

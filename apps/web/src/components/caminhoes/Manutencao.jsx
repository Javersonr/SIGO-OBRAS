// O alto de Irregular: o que dá para mandar de cada caminhão, e o que está fora. No fim da tela, os envios que acabaram.
import React, { useState } from "react";
import { Download } from "lucide-react";
import { Textarea } from "@/components/ui/textarea";
import { cancelarManutencao } from "@/lib/caminhoes/dados";
import {
  avisoDaEquipe,
  comoVoltou,
  faltaVoltar,
  linhasParaEnviar,
  paraEnviar,
} from "@/lib/caminhoes/decisao";
import { contadas } from "@/lib/caminhoes/ferramentas";
import { ganhamLaudo } from "@/lib/caminhoes/laboratorio";
import {
  linhasDoEnvio,
  nomeDoCaminhao,
  prazoDoEnvio,
  quantasVao,
} from "@/lib/caminhoes/manutencao";
import { baixarEnvio, baixarPendencias } from "@/lib/caminhoes/manutencao-pdf";
import { quando } from "@/lib/caminhoes/semaforo";
import { formatarDataBR } from "@/lib/financeiro-utils";
import { cn } from "@/lib/utils";
import Chegou, { Anexar, Anexos } from "./Chegou";
import { BotaoGrande, Faixa, Folha, Gravar, Opcao, Selo, useAcao } from "./comum";
import { Dobra, MUITAS, TITULO } from "./Enviar";
import LaudosNovos from "./LaudosNovos";

const noPainel = (painel, id) => painel.caminhoes.find((c) => c.id === id);

/** O botão que baixa um papel. Ele não grava nada: se falhar, é só tocar de novo. */
function Baixar({ papel, children }) {
  const { fazer, ocupado, erro } = useAcao();
  return (
    <>
      <BotaoGrande variant="outline" disabled={ocupado} onClick={() => fazer(papel)}>
        <Download /> {children}
      </BotaoGrande>
      <Faixa tom="erro" className="w-full">
        {erro}
      </Faixa>
    </>
  );
}

function CartaoDoCaminhao({ c, edita, enviar, papel }) {
  return (
    <li className="flex flex-col gap-3 rounded-xl border bg-white p-4">
      <h3 className="text-base font-semibold">{c.nome}</h3>
      <ul className="flex-1 divide-y">
        {linhasParaEnviar(c).map(({ tipo, texto }) => (
          <li key={texto} className="space-y-2 py-3 first:pt-0">
            <p>{texto}</p>
            {edita && tipo && (
              <BotaoGrande className="w-full" onClick={() => enviar(tipo)}>
                {TITULO[tipo]}
              </BotaoGrande>
            )}
          </li>
        ))}
      </ul>
      <Baixar papel={papel}>Baixar a lista de tudo</Baixar>
    </li>
  );
}

// vermelho é o que está pendente
const AVISO = { vermelho: "font-medium text-red-800", amarelo: "text-amber-900" };

/**
 * Os nomes do que foi, com o caminhão quando são de mais de um, e como cada linha voltou. Debaixo da que está fora, o
 * que a equipe disse dela depois do envio; da que veio pela lista de vencimentos, qual é ela e o laudo novo.
 */
function Nomes({ envio, hoje }) {
  const quantas = envio.itens.length;
  const lista = (
    <ul className="space-y-1">
      {linhasDoEnvio(envio).map((item) => {
        const volta = comoVoltou(item, envio.tipo);
        const aviso = avisoDaEquipe(item, hoje);
        return (
          <li key={item.id} className="break-words">
            {item.faixa && <span className="block pt-1 font-semibold">{item.faixa}</span>}
            {item.nome}
            {item.quantidade > 1 && ` (${item.quantidade})`}
            {item.quem && `, do eletricista ${item.quem}`}
            {item.cadastro_id && item.serie && `, ${item.serie}`}
            {item.com && `, com ${item.com}`}
            {volta && <span className="font-medium">: {volta}</span>}
            {aviso && <span className={cn("block", AVISO[aviso.cor])}>{aviso.texto}</span>}
            {item.laudo_vence && (
              <span className="block text-emerald-800">
                Laudo novo{item.laudo_numero && ` ${item.laudo_numero}`}, vence em{" "}
                {formatarDataBR(item.laudo_vence)}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
  if (quantas <= MUITAS) return lista;
  return (
    // o aviso da equipe não fica escondido na dobra
    <details open={envio.itens.some((item) => avisoDaEquipe(item, hoje))}>
      <summary className="flex min-h-11 cursor-pointer items-center underline">
        Ver {envio.tipo === "oficina" ? `os ${quantasVao(envio)}` : `as ${contadas(quantas)}`}
      </summary>
      {lista}
    </details>
  );
}

/**
 * A pergunta que vem antes de gravar. `opcoes`: as respostas para tocar, e aí o texto não é obrigatório.
 * `resumo(opcao)` diz o que vai acontecer; `gravar(texto, opcao)` grava. `maximo`: quantas letras o banco guarda.
 */
export function Pergunta({
  titulo,
  detalhe,
  opcoes,
  pergunta,
  resumo,
  rotulo,
  gravar,
  maximo = 500,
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
          maxLength={maximo}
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
export function BotaoQuePergunta({ variant, className, ...pergunta }) {
  const [aberta, setAberta] = useState(false);
  return (
    <>
      <BotaoGrande
        variant={variant}
        className={cn("flex-1 md:flex-none", className)}
        onClick={() => setAberta(true)}
      >
        {pergunta.rotulo}
      </BotaoGrande>
      {aberta && <Pergunta {...pergunta} aoFechar={() => setAberta(false)} />}
    </>
  );
}

/**
 * Um envio, aberto ou não. `chegou`: abre a folha da volta. `aprovadas`: as que voltaram com laudo novo para escrever ou
 * corrigir em `laudos`.
 */
function CartaoDoEnvio({
  envio,
  painel,
  hoje,
  edita,
  empresa,
  chegou,
  aprovadas,
  laudos,
  recarregar,
}) {
  const { itens, aberto } = envio;
  const { cor, palavra } = prazoDoEnvio(envio, hoje);
  const oficina = envio.tipo === "oficina";
  const caminhoes = new Set([envio.caminhao, ...itens.map((i) => i.caminhao)].filter(Boolean));
  const voltou = itens.some((i) => i.boas + i.sem_conserto > 0);
  const fora = itens.reduce((soma, i) => soma + i.fora, 0);
  return (
    <li className="space-y-3 rounded-xl border bg-white p-4 text-sm">
      <div className="space-y-1.5">
        <h3 className="break-words text-base font-semibold">
          Envio {envio.numero}: {envio.fornecedor}
        </h3>
        <Selo cor={cor}>{palavra}</Selo>
        <p className="text-slate-600">{[...caminhoes].map(nomeDoCaminhao).join(", ")}</p>
        <p className="text-slate-600">
          {quantasVao(envio)}. Saiu em {formatarDataBR(envio.saiu_em)}.{" "}
          {voltou && !oficina && faltaVoltar(fora)}
        </p>
        {envio.cancelado_em && (
          <p>
            Cancelado por {envio.cancelado_por}, {quando(envio.cancelado_em, hoje)}:{" "}
            {envio.cancelado_motivo}
          </p>
        )}
      </div>
      <Nomes envio={envio} hoje={hoje} />
      <Anexos arquivos={envio.arquivos} />
      <div className="flex flex-wrap gap-2 [&>*]:grow md:[&>*]:grow-0">
        {edita && aberto && (
          <BotaoGrande onClick={chegou}>{oficina ? "O caminhão voltou" : "Chegou"}</BotaoGrande>
        )}
        {edita &&
          aprovadas.length > 0 &&
          (aprovadas.some((i) => !i.laudo_vence) ? (
            <BotaoGrande onClick={laudos}>Escrever os laudos novos</BotaoGrande>
          ) : (
            <BotaoGrande variant="outline" onClick={laudos}>
              Corrigir os laudos novos
            </BotaoGrande>
          ))}
        <Baixar papel={() => baixarEnvio(envio, empresa, noPainel(painel, envio.caminhao_id))}>
          Baixar a lista
        </Baixar>
        {edita && !envio.cancelado_em && <Anexar envio={envio} recarregar={recarregar} />}
        {edita && aberto && !voltou && (
          <BotaoQuePergunta
            variant="ghost"
            className="text-sm text-slate-600"
            rotulo="Cancelar envio"
            titulo={`Cancelar o envio ${envio.numero}?`}
            detalhe={envio.fornecedor}
            pergunta="Por que está cancelando?"
            resumo={() => "O que saiu da lista volta para ela. O envio continua guardado."}
            maximo={200}
            gravar={(motivo) => cancelarManutencao(envio.id, motivo)}
            recarregar={recarregar}
          />
        )}
      </div>
    </li>
  );
}

const DOIS = "grid gap-2 lg:grid-cols-2";

/**
 * Os cartões dos envios da `lista`, dentro do que `children(cartoes)` desenha, e a folha que eles abrem: a da volta ou a
 * dos laudos novos. Ela abre daqui, e não de dentro de um cartão, que some quando a lista muda. `envios`: todos os do
 * cam_manutencoes.
 */
export function Envios({
  lista,
  painel,
  irregular,
  envios,
  empresa,
  recarregar,
  irPara,
  children,
}) {
  const [aberta, setAberta] = useState(null); // { folha, envio }
  const { hoje, posso_editar: edita } = irregular;
  const abrir = (folha, envio) => () => setAberta({ folha, envio });
  const agora = aberta && (envios.find(({ id }) => id === aberta.envio.id) ?? aberta.envio);
  const folha = { envio: agora, recarregar, aoFechar: () => setAberta(null) };
  return (
    <>
      {lista.length > 0 &&
        children(
          <ul className={DOIS}>
            {lista.map((envio) => (
              <CartaoDoEnvio
                key={envio.id}
                {...{ envio, painel, hoje, edita, empresa, recarregar }}
                chegou={abrir("volta", envio)}
                aprovadas={ganhamLaudo(envio, envios)}
                laudos={abrir("laudos", envio)}
              />
            ))}
          </ul>
        )}
      {aberta?.folha === "volta" && (
        <Chegou {...folha} {...{ irregular, irPara }} laudos={abrir("laudos", agora)} />
      )}
      {aberta?.folha === "laudos" && <LaudosNovos {...folha} envios={envios} />}
    </>
  );
}

/**
 * `envios`: os do cam_manutencoes. `enviar({ tipo, caminhao })` abre a folha Enviar, que é de Irregular: o botão de cada
 * ferramenta, lá embaixo, abre a mesma.
 */
export default function Manutencao({
  painel,
  irregular,
  envios,
  empresa,
  enviar,
  recarregar,
  irPara,
}) {
  const { posso_editar: edita } = irregular;
  const caminhoes = paraEnviar(irregular, envios);
  const abertos = envios.filter((e) => e.aberto);
  return (
    <>
      {caminhoes.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-lg font-semibold">
            {edita ? "Enviar para manutenção" : "O que falta resolver"}
          </h2>
          <ul className={DOIS}>
            {caminhoes.map((c) => (
              <CartaoDoCaminhao
                key={c.id}
                c={c}
                edita={edita}
                enviar={(tipo) => enviar({ tipo, caminhao: c })}
                papel={() =>
                  // o que saiu do checklist e ainda tem defeito aberto não está no painel
                  baixarPendencias(noPainel(painel, c.id) ?? { id: c.id, apelido: c.nome }, {
                    irregular,
                    envios,
                    empresa,
                  })
                }
              />
            ))}
          </ul>
        </section>
      )}
      <Envios lista={abertos} {...{ painel, irregular, envios, empresa, recarregar, irPara }}>
        {(cartoes) => (
          <section className="space-y-2">
            <h2 className="text-lg font-semibold">
              Na manutenção <span className="font-normal text-slate-600">({abertos.length})</span>
            </h2>
            {cartoes}
          </section>
        )}
      </Envios>
    </>
  );
}

export function Encerrados(tela) {
  const acabados = tela.envios.filter((e) => !e.aberto);
  return (
    <Envios lista={acabados} {...tela}>
      {(cartoes) => (
        <Dobra titulo="Envios encerrados" total={acabados.length} dobrada>
          {cartoes}
        </Dobra>
      )}
    </Envios>
  );
}

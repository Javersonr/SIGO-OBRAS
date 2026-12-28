// Caminhões > Cadastro: o que falta, os caminhões, as ferramentas, quem decide, quem inspeciona, os celulares, os dias e a chave.
import React, { useState } from "react";
import { CheckCircle2, Package, Plus } from "lucide-react";
import { sigo } from "@/api/sigoClient";
import SolicitarEntregaCaminhaoModal from "@/components/seguranca/SolicitarEntregaCaminhaoModal";
import { useConfirmar } from "@/components/shared/ConfirmarDialog";
import { Button } from "@/components/ui/button";
import {
  faltasEmOrdem,
  lugarDaFalta,
  oQueTem,
  quemFazOQue,
  situacaoDoCaminhao,
} from "@/lib/caminhoes/cadastro";
import { lerCadastro } from "@/lib/caminhoes/dados";
import { etiqueta, nomeDaEtiqueta } from "@/lib/caminhoes/etiqueta";
import { formatarDataBR } from "@/lib/financeiro-utils";
import { cn } from "@/lib/utils";
import Celulares from "./Celulares";
import { Carregando, Faixa, Selo, useAcao, useDados, Vazio } from "./comum";
import Equipe, { QuemInspeciona } from "./Equipe";
import Ferramentas from "./Ferramentas";
import Ficha from "./Ficha";
import { Dias, Ligar } from "./Ligar";
import Pessoas, { Gestores } from "./Pessoas";

const lugar = (nome) => `cadastro-${nome}`;

const Secao = ({ nome, titulo, children }) => (
  <section id={lugar(nome)} className="scroll-mt-20 space-y-3">
    <h2 className="text-lg font-bold text-slate-800">{titulo}</h2>
    {children}
  </section>
);

function Faltas({ cadastro, irPara }) {
  const { config, faltas, posso_editar: edita } = cadastro;
  if (!faltas.length)
    return (
      <Faixa tom="certo" className="flex items-center gap-2 text-base font-semibold">
        <CheckCircle2 className="h-5 w-5 shrink-0" />
        {config.ativo
          ? "Cadastro completo. O checklist está ligado."
          : "Não falta nada. Já pode ligar, no fim desta página."}
      </Faixa>
    );
  return (
    <Secao nome="faltas" titulo={config.ativo ? "Falta completar" : "Falta para ligar"}>
      <ul className="space-y-2">
        {faltasEmOrdem(cadastro).map((falta, i) => {
          const { grave, texto } = falta;
          const { dica, ...destino } = edita ? lugarDaFalta(falta, cadastro) : {};
          return (
            <li
              key={i}
              className={cn(
                "space-y-2 rounded-xl border p-3 md:flex md:items-center md:gap-3 md:space-y-0",
                grave ? "border-red-200 bg-red-50" : "border-amber-300 bg-amber-50"
              )}
            >
              <Selo cor={grave ? "vermelho" : "amarelo"} className="shrink-0 bg-white">
                {!grave ? "Pode esperar" : config.ativo ? "Resolver já" : "Impede ligar"}
              </Selo>
              <p className="flex-1 text-base">
                {texto}
                {dica && <span className="block text-sm text-slate-600">{dica}</span>}
              </p>
              {destino.ir && (
                <Button
                  variant="outline"
                  className="h-12 w-full bg-white md:w-auto"
                  onClick={() => irPara(destino)}
                >
                  Resolver
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </Secao>
  );
}

function Cartao({ caminhao, edita, abrir, onEditar, confirmar, aoDesativar }) {
  const { fazer, ocupado, erro } = useAcao();
  const { id, placa, modelo, km_atual, ficha } = caminhao;
  const [cor, situacao] = situacaoDoCaminhao(ficha);
  const naLista = Boolean(ficha?.no_checklist);
  const nome = ficha?.apelido ?? placa ?? "Caminhão sem placa";
  const km = km_atual ? `${Number(km_atual).toLocaleString("pt-BR")} km` : "KM não informada";

  const imprimir = () =>
    fazer(async () => {
      const folha = await etiqueta({ id, apelido: ficha.apelido, placa });
      folha.save(nomeDaEtiqueta(placa));
    });
  const desativar = async () => {
    const sim = await confirmar({
      titulo: `Desativar ${nome}?`,
      texto:
        "Ele sai desta lista e do checklist nos celulares. O que já foi feito continua guardado.\n\n" +
        "Se tiver defeito em aberto, o defeito continua na lista do gestor.",
      rotuloConfirmar: "Desativar",
      destrutivo: true,
    });
    if (!sim) return;
    fazer(async () => {
      await sigo.entities.Caminhao.update(id, { ativo: false }).catch((e) => {
        throw new Error(`O caminhão não foi desativado. ${e.message}`);
      });
      await aoDesativar();
    });
  };

  const botao = { variant: "outline", disabled: ocupado };
  return (
    <li className="flex flex-col gap-3 rounded-xl border bg-white p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="break-words text-lg font-bold">{nome}</h3>
          <p className="text-sm text-slate-600">
            {[ficha && placa, modelo, km].filter(Boolean).join(" · ")}
          </p>
        </div>
        <Selo cor={cor} className="shrink-0">
          {situacao}
        </Selo>
      </div>
      {ficha && <p className="text-sm">{oQueTem(ficha)}</p>}
      {ficha?.sem_uso_desde && (
        <p className="text-sm">
          Sem uso desde {formatarDataBR(ficha.sem_uso_desde)}: {ficha.sem_uso_motivo}
        </p>
      )}
      {naLista && (
        <dl className="space-y-1 text-sm">
          {quemFazOQue(caminhao).map(([papel, nomes]) => (
            <div key={papel} className="flex items-center gap-2">
              <dt className="shrink-0 text-slate-500">{papel}</dt>
              <dd className="font-medium">{nomes ?? <Selo cor="amarelo">Falta escolher</Selo>}</dd>
            </div>
          ))}
        </dl>
      )}
      <Faixa tom="erro">{erro}</Faixa>
      {edita && (
        <div className="mt-auto grid grid-cols-2 gap-2 [&>button]:h-12 [&>button]:whitespace-normal [&>button]:px-2 [&>button]:leading-tight">
          <Button
            {...botao}
            variant={ficha ? "outline" : "default"}
            onClick={() => abrir("ficha", id)}
          >
            {ficha ? "Ficha" : "Fazer a ficha"}
          </Button>
          {naLista && (
            <>
              <Button {...botao} onClick={() => abrir("pessoas", id)}>
                Quem usa
              </Button>
              <Button {...botao} onClick={imprimir}>
                QR para imprimir
              </Button>
            </>
          )}
          {onEditar && (
            <Button {...botao} onClick={() => onEditar(id)}>
              Editar
            </Button>
          )}
          <Button {...botao} className="text-red-700" onClick={desativar}>
            Desativar
          </Button>
        </div>
      )}
    </li>
  );
}

function CadastroDaEmpresa(props) {
  const { empresaAtiva, user, versao, aoMudar, aoDesativar, onNovo, onEditar } = props;
  const empresaId = empresaAtiva.id;
  const { dados, erro, recarregar } = useDados(() => lerCadastro(empresaId), [empresaId, versao]);
  const [trocas, setTrocas] = useState(0);
  const [aberta, setAberta] = useState(null);
  const [entrega, setEntrega] = useState(false);
  const [confirmar, dialogo] = useConfirmar();

  if (!dados) return erro ? <Faixa tom="erro">{erro.message}</Faixa> : <Carregando />;

  const edita = dados.posso_editar;
  const mudou = async () => {
    await recarregar();
    aoMudar();
  };
  // as Ferramentas mostram quais caminhões estão no checklist e quantos são eletricistas: leem de novo também
  const mudouCaminhao = () => {
    setTrocas((n) => n + 1);
    return mudou();
  };
  const abrir = (tela, id) => setAberta({ tela, id });
  const fechar = () => setAberta(null);
  const folha = {
    caminhao: aberta && dados.caminhoes.find((c) => c.id === aberta.id),
    aoFechar: fechar,
    aoSalvar: () => {
      fechar();
      mudouCaminhao();
    },
  };
  const irPara = ({ ir, id }) => {
    if (ir === "pessoas" || ir === "ferramentas") return abrir(ir, id);
    if (ir === "editar") return onEditar?.(id);
    document.getElementById(lugar(ir))?.scrollIntoView({ behavior: "smooth" });
  };
  const daEmpresa = { empresaId, cadastro: dados };

  return (
    <div className="space-y-8">
      {erro && <Faixa tom="erro">Não atualizou: {erro.message}</Faixa>}
      <Faltas cadastro={dados} irPara={irPara} />
      <Secao nome="caminhoes" titulo="Caminhões">
        {edita && (
          <div className="flex flex-col gap-2 sm:flex-row">
            {onNovo && (
              <Button className="h-12" onClick={() => onNovo()}>
                <Plus />
                Novo caminhão
              </Button>
            )}
            <Button variant="outline" className="h-12" onClick={() => setEntrega(true)}>
              <Package />
              Solicitar entrega de itens
            </Button>
          </div>
        )}
        {dados.caminhoes.length ? (
          <ul className="grid gap-3 md:grid-cols-2">
            {dados.caminhoes.map((c) => (
              <Cartao
                key={c.id}
                caminhao={c}
                edita={edita}
                abrir={abrir}
                onEditar={onEditar}
                confirmar={confirmar}
                aoDesativar={() => {
                  aoDesativar?.();
                  return mudouCaminhao();
                }}
              />
            ))}
          </ul>
        ) : (
          <Vazio>Nenhum caminhão cadastrado.</Vazio>
        )}
      </Secao>
      <Secao nome="ferramentas" titulo="Ferramentas">
        <Ferramentas
          empresaId={empresaId}
          versao={`${versao}/${trocas}`}
          filtro={aberta?.tela === "ferramentas" ? aberta.id : null}
          abrir={(filtro) => abrir("ferramentas", filtro)}
          aoFechar={fechar}
          aoGravar={mudou}
        />
      </Secao>
      <Secao nome="gestor" titulo="Gestor e substituto">
        {/* a chave refaz os campos quando o que está gravado muda, e só então */}
        <Gestores
          key={JSON.stringify([dados.gestor, dados.substituto])}
          {...daEmpresa}
          aoSalvar={mudou}
        />
      </Secao>
      {/* o banco sem a 0199 não manda a equipe */}
      {dados.equipe && (
        <Secao nome="equipe" titulo="Quem inspeciona">
          <QuemInspeciona equipe={dados.equipe} abrir={edita && (() => abrir("equipe"))} />
        </Secao>
      )}
      {edita && (
        <Secao nome="celulares" titulo="Celulares">
          <Celulares {...daEmpresa} recarregar={recarregar} />
        </Secao>
      )}
      <Secao nome="dias" titulo="Dias sem trabalho">
        <Dias {...daEmpresa} aoMudar={mudou} />
      </Secao>
      <Secao nome="ligar" titulo="Ligar">
        <Ligar {...daEmpresa} aoMudar={mudou} />
      </Secao>
      {folha.caminhao && aberta.tela === "ficha" && <Ficha {...folha} />}
      {folha.caminhao && aberta.tela === "pessoas" && (
        <Pessoas {...folha} funcionarios={dados.funcionarios} equipe={dados.equipe} />
      )}
      {aberta?.tela === "equipe" && (
        <Equipe
          empresaId={empresaId}
          equipe={dados.equipe}
          funcionarios={dados.funcionarios}
          aoFechar={fechar}
          aoSalvar={async () => {
            await mudou();
            fechar();
          }}
        />
      )}
      <SolicitarEntregaCaminhaoModal
        open={entrega}
        onOpenChange={setEntrega}
        empresaAtiva={empresaAtiva}
        user={user}
        onSuccess={() => setEntrega(false)}
      />
      {dialogo}
    </div>
  );
}

/**
 * `aoDesativar()`: a página relê a lista de caminhões dela, que também serve a outras abas.
 * Outra empresa, outra tela: nada do que estava aberto ou digitado passa de uma para a outra.
 */
export default function Cadastro(props) {
  return <CadastroDaEmpresa key={props.empresaAtiva.id} {...props} />;
}

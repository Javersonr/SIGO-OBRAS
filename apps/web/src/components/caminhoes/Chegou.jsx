// A volta: tudo certo num toque, ou linha por linha. Na oficina, cada defeito com o conserto dele, e o caminhão. E os
// arquivos do envio: o laudo novo, a nota ou a lista assinada.
import React, { useRef, useState } from "react";
import { FileText, Loader2, Paperclip } from "lucide-react";
import { sigo } from "@/api/sigoClient";
import AnexoViewer from "@/components/shared/AnexoViewer";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { refDoUpload } from "@/lib/anexo-ref";
import { anexarNaManutencao, voltouDaManutencao } from "@/lib/caminhoes/dados";
import {
  asOutrasCertas,
  COMO_VOLTA,
  comoVoltou,
  conferirVolta,
  deQuem,
  FALTA_LAUDO,
  itensDaVolta,
  jaGravou,
  marcouAlgo,
  mudouDesde,
  outrosParados,
  porQueNao,
  quemDecide,
  resumoDaOficina,
  resumoDaVolta,
} from "@/lib/caminhoes/decisao";
import { soNumeros } from "@/lib/caminhoes/ferramentas";
import { conferirArquivo, tiposDeArquivo } from "@/lib/caminhoes/guias";
import { linhasDoEnvio, nomeDoCaminhao } from "@/lib/caminhoes/manutencao";
import { doSistema, maiuscula } from "@/lib/caminhoes/semaforo";
import { criarCalma } from "@/lib/caminhoes/voltar";
import { cn } from "@/lib/utils";
import {
  BotaoGrande,
  Campo,
  Faixa,
  Folha,
  Gravar,
  Opcao,
  Selo,
  semToqueDobrado,
  useAcao,
} from "./comum";
import Conserto from "./Conserto";
import { PedirFoto } from "./TirarFoto";

// ─── Os arquivos do envio ───────────────────────────────────────────────────

/** Devolve "bucket/caminho". O erro do armazenamento vem em inglês: a tela diz o que conferir. */
async function guardar(file) {
  const envio = sigo.integrations.Core.UploadFile({ file, bucket: "laudos" });
  const ref = await envio.then(refDoUpload, () => null);
  if (!ref) throw new Error("O arquivo não foi enviado. Confira a internet e tente de novo.");
  return ref;
}

/** Escolheu, já vai. O arquivo guardado não se apaga: tentar de novo usa o mesmo. */
export function Anexar({ envio, recarregar }) {
  const [escolhido, setEscolhido] = useState(null);
  const guardado = useRef(null);
  const { fazer, ocupado, erro } = useAcao();
  const anexar = async (file) => {
    setEscolhido(file);
    const deu = await fazer(async () => {
      const errado = conferirArquivo(file);
      if (errado) throw new Error(errado);
      if (guardado.current?.file !== file) guardado.current = { file, ref: await guardar(file) };
      await anexarNaManutencao(envio.id, guardado.current.ref, file.name);
      await recarregar();
    });
    if (deu) setEscolhido(null);
  };
  return (
    <>
      <PedirFoto
        tipos={tiposDeArquivo("laudo_munck")}
        escolher={anexar}
        disabled={ocupado}
        className={cn(
          buttonVariants({ variant: "outline" }),
          "h-12 cursor-pointer text-base focus-within:ring-2 focus-within:ring-ring",
          ocupado && "pointer-events-none opacity-50"
        )}
      >
        {ocupado ? <Loader2 className="animate-spin" /> : <Paperclip />}
        {ocupado ? "Enviando..." : "Anexar laudo ou nota"}
      </PedirFoto>
      <Faixa tom="erro" className="w-full">
        {erro}
      </Faixa>
      {erro && escolhido && !conferirArquivo(escolhido) && (
        <BotaoGrande variant="outline" className="w-full" onClick={() => anexar(escolhido)}>
          Tentar de novo
        </BotaoGrande>
      )}
    </>
  );
}

/** Os que já chegaram. */
export function Anexos({ arquivos }) {
  const [aberto, setAberto] = useState(null);
  if (!arquivos.length) return null;
  return (
    <ul className="flex flex-wrap gap-2">
      {arquivos.map((a) => (
        <li key={a.id} className="min-w-0 max-w-full">
          <BotaoGrande
            variant="outline"
            className="h-auto min-h-11 max-w-full whitespace-normal text-left text-sm"
            onClick={() => setAberto(a)}
          >
            <FileText />
            <span className="min-w-0 break-words">{a.nome}</span>
          </BotaoGrande>
        </li>
      ))}
      <AnexoViewer
        anexo={aberto && { url: aberto.ref, nome: aberto.nome }}
        open={Boolean(aberto)}
        onOpenChange={(abrir) => !abrir && setAberto(null)}
      />
    </ul>
  );
}

// ─── As ferramentas ─────────────────────────────────────────────────────────

/** Quantas são, quando é mais de uma: "3 peças", ou "Falta voltar 1 de 3" quando as outras já vieram. */
function quantasSao({ quantidade, fora }) {
  if (quantidade === 1) return "";
  return fora === quantidade ? `${quantidade} peças` : `Falta voltar ${fora} de ${quantidade}`;
}

/** Uma só: dois botões. Mais de uma: quantas voltaram de cada jeito. */
function Ferramenta({ item, palavras, volta, ocupado, mudar }) {
  const uma = item.fora === 1;
  // de várias com o mesmo nome, qual é esta: a reprovada não pode ficar na conta da pessoa errada
  const qual = [
    deQuem(item),
    item.com && `Com ${item.com}`,
    item.serie && `Nº de série: ${item.serie}`,
  ]
    .filter(Boolean)
    .join(". ");
  const [calma] = useState(() => criarCalma());
  // tocar de novo desmarca: ela ainda não voltou. O segundo toque de quem toca duas vezes não desmarca
  const tocar = (como, marcada) => {
    if (marcada) return calma.deuParaLer() && mudar({});
    calma.mudou();
    mudar({ [como]: 1 });
  };
  return (
    <li className="space-y-2 py-3">
      {item.faixa && <h3 className="font-semibold">{item.faixa}</h3>}
      <p className="break-words font-medium">
        {item.nome} <span className="text-sm font-normal text-slate-600">{quantasSao(item)}</span>
        {qual && <span className="block text-sm font-normal text-slate-600">{qual}</span>}
      </p>
      <div className="grid grid-cols-2 gap-2">
        {Object.entries(palavras).map(([como, [sozinha, , varias]]) =>
          uma ? (
            <Opcao
              key={como}
              cor={como === "boas" ? "verde" : "vermelha"}
              marcada={Number(volta[como]) > 0}
              disabled={ocupado}
              onClick={() => tocar(como, Number(volta[como]) > 0)}
            >
              {sozinha}
            </Opcao>
          ) : (
            <Campo key={como} nome={maiuscula(varias)}>
              <Input
                inputMode="numeric"
                className="h-12 text-base"
                disabled={ocupado}
                value={volta[como] ?? ""}
                onChange={(e) => mudar({ ...volta, [como]: soNumeros(e.target.value, 3) })}
              />
            </Campo>
          )
        )}
      </div>
      {Number(volta.sem_conserto) > 0 && (
        <Campo nome="Por quê? (se souber)">
          <Input
            className="h-12 text-base"
            maxLength={500}
            disabled={ocupado}
            value={volta.texto ?? ""}
            onChange={(e) => mudar({ ...volta, texto: e.target.value })}
          />
        </Campo>
      )}
    </li>
  );
}

// ─── A oficina ──────────────────────────────────────────────────────────────

/** O defeito se resolve no registro do conserto; o laudo, em Guias; o que foi escrito à mão, aqui mesmo. */
function Servico({ item, p, decide, ocupado, consertar, feito, abrirGuias }) {
  const botao = "w-full sm:w-auto";
  const como = comoVoltou(item, "oficina");
  return (
    <li className="space-y-2 py-3">
      <p className="break-words font-medium">
        {item.nome}
        <span className="block text-sm font-normal text-slate-600">{item.porque}</span>
      </p>
      {como && <Selo cor="verde">{como}</Selo>}
      {item.fora > 0 && !item.problema_id && (
        <BotaoGrande className={botao} disabled={ocupado} onClick={feito}>
          Feito
        </BotaoGrande>
      )}
      {item.fora > 0 && p && !doSistema(p) && decide && (
        <BotaoGrande className={botao} disabled={ocupado} onClick={consertar}>
          Registrar conserto
        </BotaoGrande>
      )}
      {item.fora > 0 && p && doSistema(p) && (
        <>
          <p className="text-sm text-slate-600">{porQueNao(p)}</p>
          <BotaoGrande variant="outline" className={botao} disabled={ocupado} onClick={abrirGuias}>
            Abrir laudos e datas
          </BotaoGrande>
        </>
      )}
    </li>
  );
}

/**
 * `envio`: o da lista, que se atualiza a cada volta registrada. O que a pessoa marca nas ferramentas vale para o envio que
 * ela viu ao abrir a folha: se ele mudar, "Gravar" não pode virar "Voltou tudo certo" debaixo do dedo, nem somar de novo
 * a mesma reprovada. Enquanto grava, nada se marca: a folha diria "Pronto" pelo que foi, e não pelo que está na tela.
 * `laudos`: abre a folha dos laudos novos, para quando voltar aprovada alguma que está no cadastro.
 */
export default function Chegou({ envio, irregular, recarregar, irPara, laudos, aoFechar }) {
  const { hoje, problemas } = irregular;
  const oficina = envio.tipo === "oficina";
  const [dados, setDados] = useState({ dia: hoje, voltas: {} });
  const [visto] = useState(envio);
  const [conserto, setConserto] = useState(null); // o defeito que está sendo registrado
  const [dito, setDito] = useState(""); // o conserto que acabou de ser gravado
  const [pronto, setPronto] = useState(""); // a frase da volta que o banco disse que gravou
  const [perdida, setPerdida] = useState(null); // a volta que ficou sem resposta, com a frase dela em `resumo`
  const { fazer, ocupado, erro } = useAcao();
  const mudar = (novo) => {
    setPerdida(null); // se ela já está no banco, não é mais o que a pessoa marcou
    setDados((antes) => ({ ...antes, ...novo }));
  };
  const { dia, voltas } = dados;

  /** `resumo`: a frase do fim. Sem ela, a folha continua aberta para o resto. */
  const gravar = (volta, resumo = "") =>
    fazer(async () => {
      try {
        await voltouDaManutencao(envio.id, { dia, ...volta });
        setPronto(resumo);
      } catch (e) {
        // sem código, o banco não respondeu, e a volta pode estar gravada: quem diz é a lista relida
        if (!e.code) setPerdida({ ...volta, resumo });
        throw e;
      } finally {
        await recarregar(); // também quando não deu: outra pessoa pode ter registrado antes
      }
    });

  const folha = {
    titulo: oficina ? "O caminhão voltou" : "Chegou",
    detalhe: [
      `Envio ${envio.numero}: ${envio.fornecedor}`,
      oficina && nomeDoCaminhao(envio.caminhao),
    ]
      .filter(Boolean)
      .join(" · "),
    voltar: aoFechar,
  };
  const gravou = pronto || (perdida && jaGravou(visto, perdida, envio) && perdida.resumo);
  const escreve = laudos && gravou && gravou.includes(FALTA_LAUDO);
  if (gravou)
    return (
      <Folha {...folha}>
        <Faixa tom="certo" className="text-base">
          Pronto. {gravou}
        </Faixa>
        <Anexos arquivos={envio.arquivos} />
        <div className="grid gap-2">
          {/* já nasce no lugar dele, e espera a lista relida, que é de onde a outra folha tira as aprovadas */}
          {escreve && (
            <BotaoGrande disabled={ocupado} onClick={laudos}>
              Escrever os laudos novos
            </BotaoGrande>
          )}
          <Anexar envio={envio} recarregar={recarregar} />
          <BotaoGrande variant={escreve ? "outline" : undefined} onClick={aoFechar}>
            Fechar
          </BotaoGrande>
        </div>
      </Folha>
    );
  if (conserto)
    return (
      <Folha {...folha} titulo={conserto.titulo} voltar={() => setConserto(null)}>
        <Conserto
          p={conserto}
          outros={outrosParados(conserto, problemas)}
          hoje={hoje}
          gravou={(resumo) => {
            setDito(`Conserto registrado. ${resumo}`);
            setConserto(null);
            recarregar();
          }}
        />
      </Folha>
    );
  // na oficina, o que ainda falta muda aqui mesmo, um conserto por vez
  if (oficina ? !envio.aberto : mudouDesde(visto, envio))
    return (
      <Folha {...folha}>
        <Faixa tom="certo">{dito}</Faixa>
        <Faixa className="text-base">
          Este envio mudou depois que você abriu esta tela. Feche, confira e registre só o que
          falta.
        </Faixa>
        <BotaoGrande className="w-full" onClick={aoFechar}>
          Fechar
        </BotaoGrande>
      </Folha>
    );

  const diaDaVolta = (
    <Campo nome="Voltou em">
      <Input
        type="date"
        className="h-12 text-base"
        min={envio.saiu_em}
        max={hoje}
        disabled={ocupado}
        value={dia}
        onChange={(e) => mudar({ dia: e.target.value })}
      />
    </Campo>
  );
  if (oficina) {
    const resumo = resumoDaOficina(envio);
    return (
      <Folha
        {...folha}
        rodape={
          <Gravar
            falta={conferirVolta(envio, { dia }, hoje)}
            resumo={resumo}
            erro={erro}
            ocupado={ocupado}
            onClick={() => gravar({ encerrar: true }, resumo)}
          >
            O caminhão voltou
          </Gravar>
        }
      >
        <Faixa tom="certo">{dito}</Faixa>
        {diaDaVolta}
        <Faixa>{quemDecide(irregular)}</Faixa>
        <ul className="divide-y">
          {linhasDoEnvio(envio).map((item) => {
            const p = problemas.find(({ id }) => id === item.problema_id);
            return (
              <Servico
                key={item.id}
                item={item}
                p={p}
                decide={irregular.eu_decido}
                ocupado={ocupado}
                consertar={() => setConserto(p)}
                feito={semToqueDobrado(() =>
                  gravar({ itens: [{ id: item.id, fora: item.fora, boas: 1 }] })
                )}
                abrirGuias={() => irPara("guias", p)}
              />
            );
          })}
        </ul>
      </Folha>
    );
  }

  const fora = envio.itens.filter((i) => i.fora > 0);
  const marcou = marcouAlgo(voltas);
  const certas = asOutrasCertas(envio, voltas);
  const itens = itensDaVolta(envio, marcou ? voltas : certas);
  const resumo = resumoDaVolta(envio, itens);
  return (
    <Folha
      {...folha}
      rodape={
        <>
          {marcou && fora.some(({ id }) => certas[id] !== voltas[id]) && (
            <BotaoGrande
              variant="outline"
              className="w-full"
              disabled={ocupado}
              onClick={() => mudar({ voltas: certas })}
            >
              As outras voltaram certas
            </BotaoGrande>
          )}
          <Gravar
            falta={conferirVolta(envio, { dia, itens }, hoje)}
            resumo={
              marcou
                ? resumo
                : "Se faltou alguma, ou alguma não ficou boa, marque na lista uma por uma."
            }
            erro={erro}
            ocupado={ocupado}
            onClick={() => gravar({ itens }, resumo)}
          >
            {marcou ? "Gravar" : "Voltou tudo certo"}
          </Gravar>
        </>
      }
    >
      {diaDaVolta}
      <ul className="divide-y">
        {linhasDoEnvio({ itens: fora }).map((item) => (
          <Ferramenta
            key={item.id}
            item={item}
            palavras={COMO_VOLTA[envio.tipo]}
            volta={voltas[item.id] ?? {}}
            ocupado={ocupado}
            mudar={(volta) => mudar({ voltas: { ...voltas, [item.id]: volta } })}
          />
        ))}
      </ul>
    </Folha>
  );
}

// Caminhões > Laudos: ler, na foto que a equipe tirou, a etiqueta de cada ferramenta de uma vistoria, uma por vez. Cada
// gravação é na hora: fechar no meio não perde o que foi gravado. O que está escrito e não foi gravado, a folha pergunta
// antes de jogar fora.
import React, { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Download, ImageOff } from "lucide-react";
import ImgStorage from "@/components/ImgStorage";
import AnexoViewer from "@/components/shared/AnexoViewer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { anotarLaudo, verLaudo } from "@/lib/caminhoes/dados";
import {
  andamento,
  avisosDoQueSeLeu,
  contaDoQueSeLeu,
  doCadastro,
  faltaGravar,
  faltouVer,
  lidaPorOutra,
  naoTemLa,
  numeroEData,
  outraDataNoCadastro,
  papelDaVistoria,
  proximaQueFalta,
  unidadesDe,
  vencimento,
} from "@/lib/caminhoes/laudos";
import { baixarLista } from "@/lib/caminhoes/laudos-pdf";
import { quando, quemFez } from "@/lib/caminhoes/semaforo";
import { criarCalma } from "@/lib/caminhoes/voltar";
import { cn } from "@/lib/utils";
import {
  Arquivos,
  BotaoGrande,
  Campo,
  Carregando,
  CpfNaoConfere,
  Faixa,
  Folha,
  Selo,
  useAcao,
  useDados,
  Vazio,
} from "./comum";

/** `montar()`: o papel pronto (laudos.js), ou a promessa dele. */
export function Baixar({ montar, empresa, disabled }) {
  const { fazer, ocupado, erro } = useAcao();
  return (
    <div className="space-y-2">
      <BotaoGrande
        variant="outline"
        className="w-full"
        disabled={disabled || ocupado}
        onClick={() => fazer(async () => baixarLista(await montar(), empresa))}
      >
        <Download />
        Baixar a lista
      </BotaoGrande>
      <Faixa tom="erro">{erro}</Faixa>
    </div>
  );
}

/** Lê a vistoria de novo: as etiquetas podem ter sido lidas depois que a tela abriu. */
export const BaixarVistoria = ({ id, hoje, empresa }) => (
  <Baixar empresa={empresa} montar={async () => papelDaVistoria(await verLaudo(id), hoje)} />
);

/** O toque abre maior. Sem a foto, diz por quê. */
function Foto({ arquivo, nome, semFoto, abrir, disabled }) {
  if (!arquivo?.ref)
    return (
      <p className="flex min-h-24 flex-col items-center justify-center gap-1 rounded-lg border bg-slate-50 p-2 text-center text-slate-600">
        <ImageOff className="h-5 w-5" />
        {arquivo && !arquivo.motivo
          ? "A foto ainda não chegou do celular."
          : (arquivo?.motivo ?? semFoto)}
      </p>
    );
  return (
    <button
      type="button"
      aria-label={`Abrir maior: ${nome}`}
      disabled={disabled}
      onClick={abrir}
      className="flex min-h-24 w-full items-center justify-center overflow-hidden rounded-lg border bg-slate-100 hover:border-slate-400"
    >
      <ImgStorage
        referencia={arquivo.ref}
        alt={nome}
        className="max-h-[50vh] w-full object-contain"
      />
    </button>
  );
}

/** Uma ferramenta vista: como ela está, a etiqueta grande e ela pequena ao lado. */
function Unidade({ u, abrirFoto, disabled }) {
  const boa = u.resposta === "boa";
  const comEtiqueta = Boolean(u.etiqueta?.ref);
  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <h3 className="min-w-0 break-words text-lg font-semibold">
          {u.nome} <span className="whitespace-nowrap font-normal text-slate-600">{u.qual}</span>
        </h3>
        <Selo cor={boa ? "verde" : "vermelho"} className="shrink-0 text-sm">
          {boa ? "BOM" : "RUIM"}
        </Selo>
      </div>
      {u.texto && <p className="break-words">{u.texto}</p>}
      {u.audios.length > 0 && <Arquivos arquivos={u.audios} nomeDe={() => "Áudio"} />}
      <div
        className={cn(
          "grid items-start gap-2 text-sm",
          comEtiqueta && "grid-cols-[minmax(0,1fr)_5.5rem] [&>:last-child]:text-xs"
        )}
      >
        <Foto
          arquivo={u.etiqueta}
          nome={u.tacografo ? "Certificado do tacógrafo" : `Etiqueta: ${u.nome}`}
          semFoto={u.tacografo ? "Não tem certificado" : "Não tem etiqueta"}
          abrir={() => abrirFoto("etiqueta")}
          disabled={disabled}
        />
        <Foto
          arquivo={u.foto}
          nome={u.nome}
          semFoto="Sem foto"
          abrir={() => abrirFoto("foto")}
          disabled={disabled}
        />
      </div>
    </>
  );
}

/** As peças do cadastro que são a mesma ferramenta: um toque preenche os dois campos. */
function NoCadastro({ pecas, lugar, campos, escrever, disabled }) {
  return (
    <div className="space-y-2">
      <p className="font-medium">No cadastro:</p>
      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
        {pecas.map((p) => {
          const dela = { numero: p.numero ?? "", vence_em: p.vence_em ?? "" };
          const escolhida = dela.numero === campos.numero && dela.vence_em === campos.vence_em;
          return (
            <Button
              key={p.id}
              variant={escolhida ? "default" : "outline"}
              disabled={disabled}
              aria-pressed={escolhida}
              className="h-auto min-h-12 flex-col gap-0 whitespace-normal break-words px-2 text-base leading-tight sm:px-4"
              onClick={() => escrever(dela)}
            >
              {numeroEData(p)}
              {p.lugar !== lugar && (
                <span className="text-xs font-normal opacity-75">{p.onde}</span>
              )}
            </Button>
          );
        })}
      </div>
    </div>
  );
}

/** O que já se leu nesta. Quem só vê não tem os campos, e lê o número aqui. */
function Lida({ u, edita, hoje }) {
  const legivel = u.numero || u.vence_em;
  const { cor, texto } = legivel
    ? vencimento(u.vence_em, hoje)
    : { cor: "cinza", texto: "Não dá para ler" };
  return (
    <div className="space-y-1 text-sm">
      {!edita && legivel && (
        <p className="break-words text-base">
          {u.tacografo ? "Nº do certificado" : "Nº do laudo"}: <b>{u.numero ?? "sem número"}</b>
        </p>
      )}
      <p className="flex flex-wrap items-center gap-2 text-slate-600">
        <Selo cor={cor}>{texto}</Selo>
        Anotado por {u.lida_por}, {quando(u.lida_em, hoje)}
      </p>
    </div>
  );
}

// Quem toca duas vezes em Gravar ou em "Não dá para ler": o segundo toque cairia na etiqueta seguinte, que a pessoa
// ainda nem viu.
const calma = criarCalma();

// As leituras que saíram desta página, por peça. A resposta de uma pode se perder, ou só chegar depois de a folha fechar
// e abrir de novo: quando a última do banco é uma delas, ninguém mais leu.
const mandadas = {};

const DATA_RUIM =
  "Confira o vencimento. Falta um pedaço da data, ou esse dia não existe no calendário.";
const ANO_RUIM = "Confira o ano do vencimento. Ele tem quatro números, como 2027.";

/**
 * `pecas`: as do cadastro, de pecasComLaudo. `empresa`: o nome dela, para o papel. `reler`: a lista das vistorias, atrás
 * desta folha.
 */
export default function LaudoConferir({ id, pecas, hoje, empresa, aoFechar, reler }) {
  const { dados, erro } = useDados(() => verLaudo(id), [id]);
  const [relida, setRelida] = useState(null); // como ela voltou da última gravação
  const [escritos, setEscritos] = useState({}); // o que se digitou em cada uma: ir e voltar não apaga
  const [vez, setVez] = useState(null); // nula: abre na primeira que falta
  const [ampliada, setAmpliada] = useState(null); // "etiqueta" ou "foto", sempre da que está na tela
  const [gravando, setGravando] = useState(false);
  // Uma pergunta e uma frase por vez, sempre as do último toque. A pergunta, "apagar" ou "sair", fica no lugar dos botões
  // até a pessoa responder, escrever ou trocar de peça. A frase diz por que não deu certo.
  const [pergunta, setPergunta] = useState(null);
  const [frase, setFrase] = useState(null);
  const [metade, setMetade] = useState(false); // a data desta peça está pela metade
  const alto = useRef(null);
  const fechada = useRef(false);
  const data = useRef(null); // o campo "Vence em"
  const campoNumero = useRef(null);
  const noTeclado = useRef(null); // o último botão do rodapé, quando foi apertado pelo teclado

  const v = relida ?? dados;
  const unidades = v ? unidadesDe(v) : [];
  const onde = vez ?? Math.max(0, proximaQueFalta(unidades));
  const u = unidades[onde];
  const edita = Boolean(v?.posso_editar);
  const campos = escritos[u?.id] ?? { numero: u?.numero ?? "", vence_em: u?.vence_em ?? "" };
  const dataMudou = (aMeio) => {
    setMetade(aMeio);
    if ([DATA_RUIM, ANO_RUIM].includes(frase)) setFrase(null); // era da data de antes
  };
  const escrever = (mudou) => {
    setPergunta(null);
    if ("vence_em" in mudou) dataMudou(!mudou.vence_em && pelaMetade());
    // `sobre`: a leitura que estava na tela quando se começou a escrever nesta
    setEscritos({ ...escritos, [u.id]: { sobre: u.leitura, ...campos, ...mudou } });
  };
  // 31/11, ou sem o ano: o navegador entrega o campo vazio e não avisa. Só o próprio campo sabe que há algo escrito nele
  const pelaMetade = () => Boolean(data.current?.validity?.badInput);
  const verData = () => {
    if (pelaMetade() === metade) return;
    setPergunta(null);
    dataMudou(!metade);
  };
  const porGravar = unidades.filter(
    (x) => faltaGravar(x, escritos[x.id]) || (metade && x.id === u.id)
  ).length;
  const { texto, fim } = andamento(unidades);
  const lido = avisosDoQueSeLeu(contaDoQueSeLeu(unidades, hoje)); // a vencida não passa sem ninguém ver
  const mesmas = u && !u.tacografo ? doCadastro(pecas, u, v.lugar) : [];
  const iguais = edita ? mesmas : [];
  // quem edita compara o que está nos campos, antes mesmo de gravar; quem só vê, o que está gravado
  const outraData = u && outraDataNoCadastro(mesmas, edita ? campos : u, hoje);
  const [naoTem, faltou] = v ? [naoTemLa(v), faltouVer(v)] : [[], []];
  const comFoto = Boolean(u?.etiqueta?.ref);
  // a pergunta de apagar aponta para o que está na tela: sem a foto da etiqueta, a peça
  const deQue = u?.tacografo ? "deste certificado" : comFoto ? "desta etiqueta" : "desta peça";
  const gravado = Boolean(u?.numero || u?.vence_em);
  const escrito = Boolean(campos.numero.trim() || campos.vence_em || metade);
  const foto = u?.[ampliada];

  // quem gravou lá embaixo, nos campos, vê a foto da próxima, ou que acabou
  useEffect(() => {
    alto.current?.scrollIntoView({ block: "nearest" });
  }, [u?.id, fim?.texto]);
  // também ao abrir: o segundo toque em "Ler as etiquetas" cai onde os botões de gravar aparecem
  useEffect(() => calma.mudou(), [u?.id]);
  // O botão trava enquanto grava, e quem está no teclado perderia o lugar. Gravou: vai para o número. Não gravou: volta
  // para o botão. Para quem tocou na tela, nada: no celular o teclado abriria sozinho.
  useEffect(() => {
    if (gravando || !noTeclado.current) return;
    const volta = frase ? noTeclado.current : campoNumero.current;
    volta?.focus({ preventScroll: true });
  }, [gravando]);

  const ir = (para) => {
    setPergunta(null);
    setFrase(null);
    setMetade(false);
    setVez(para);
  };
  // ela aparece e some no lugar dos botões de gravar: o segundo de dois toques seguidos não a responde nem a refaz
  const perguntar = (sim) => {
    if (!calma.passou()) return;
    calma.mudou();
    setPergunta(sim ? "apagar" : null);
  };
  // quem grava, ou sai da peça, com a data pela metade ou o ano errado: fica nela, e vê por quê
  const dataServe = () => {
    const { valid, badInput } = data.current?.validity ?? { valid: true };
    if (!valid) setFrase(badInput ? DATA_RUIM : ANO_RUIM);
    return valid;
  };
  const gravar = async ({ numero, vence_em }) => {
    if (!calma.passou()) return;
    // com um espaço só no meio, como o banco guarda
    const novo = {
      numero: numero.trim().replace(/\s+/g, " ") || null,
      vence_em: vence_em || null,
    };
    // A que a pessoa conhece é a de quando começou a escrever nesta, e não a que está na tela: a de outra pessoa pode ter
    // entrado depois, na gravação de outra peça.
    const { sobre } = escritos[u.id] ?? { sobre: u.leitura };
    const daqui = mandadas[u.id] ?? [];
    const leitura = crypto.randomUUID();
    mandadas[u.id] = [...daqui, leitura];
    setGravando(true);
    setFrase(null);
    try {
      const { gravou, ...volta } = await anotarLaudo(
        u,
        novo,
        leitura,
        [sobre, ...daqui].filter(Boolean)
      );
      // A vistoria volta inteira: o que outra pessoa leu nas outras, a foto que acabou de chegar e a ferramenta que a
      // equipe fez de novo entram na tela.
      setRelida(volta);
      const deAgora = unidadesDe(volta);
      const aqui = deAgora.findIndex((x) => x.id === u.id);
      const agora = deAgora[aqui];
      // o que se mexeu e voltou a ser o que era não é escrito: esconderia o que ela leu
      const meus = Object.fromEntries(
        unidades.filter((x) => faltaGravar(x, escritos[x.id])).map((x) => [x.id, escritos[x.id]])
      );
      if (gravou) {
        delete meus[u.id];
        const proxima = proximaQueFalta(deAgora, aqui);
        ir(proxima < 0 ? aqui : proxima);
      } else {
        setVez(aqui);
        // avisada, a pessoa já sabe desta: o toque seguinte grava
        if (meus[u.id]) meus[u.id] = { ...meus[u.id], sobre: agora.leitura };
        if (agora.leitura !== u.leitura) setMetade(false); // o campo da data é outro
        setFrase(lidaPorOutra(agora));
      }
      setEscritos(meus);
    } catch (e) {
      setFrase(e.message);
    } finally {
      setGravando(false);
      setPergunta((qual) => (qual === "sair" ? null : qual)); // quem pediu para sair no meio vê antes o que aconteceu
      if (fechada.current)
        reler(); // quem fechou no meio leu a lista antes desta
      else calma.mudou(); // o segundo de dois toques seguidos não responde ao que acabou de aparecer
    }
  };

  const apagar = () => gravar({ numero: "", vence_em: "" });
  // Anterior e Próxima não gravam: o que se escreveu espera a volta. A data que não serve se arruma antes: pela metade,
  // ela nem tem como esperar.
  const andar = (para) => dataServe() && ir(para);

  // Fechar com algo escrito e não gravado pergunta antes, com as palavras da folha das quantidades por equipe: a seta, o
  // voltar do celular, a tecla Esc e o toque fora passam todos por aqui. A pergunta fica no lugar dos botões, como a de
  // apagar, e com os botões do mesmo tamanho.
  const fechar = () => {
    fechada.current = true;
    aoFechar();
  };
  const sair = () => (porGravar ? setPergunta("sair") : fechar());

  return (
    <Folha
      titulo={v ? [v.nome, v.placa].filter(Boolean).join(" · ") : "Vistoria dos laudos"}
      detalhe={
        v && (
          <>
            {quemFez(v)}, {quando(v.fim, hoje)} <CpfNaoConfere quem={v} />
          </>
        )
      }
      // com a foto aberta, o botão de voltar do celular fecha a foto, e não a leitura
      voltar={foto?.ref ? () => setAmpliada(null) : sair}
      rodape={
        u &&
        (pergunta === "sair" ? (
          <>
            <Faixa className="text-base">
              <b>Sair sem gravar?</b> O que você escreveu em{" "}
              {porGravar === 1 ? "1 peça" : `${porGravar} peças`} vai se perder.
            </Faixa>
            <div className="grid grid-cols-2 gap-2">
              <BotaoGrande
                variant="outline"
                className="whitespace-normal px-2 leading-tight"
                onClick={() => setPergunta(null)}
              >
                Continuar aqui
              </BotaoGrande>
              <BotaoGrande
                variant="destructive"
                className="whitespace-normal px-2 leading-tight"
                onClick={fechar}
              >
                Sair sem gravar
              </BotaoGrande>
            </div>
          </>
        ) : (
          <>
            <Faixa tom="erro">{frase}</Faixa>
            <div
              className="grid grid-cols-2 gap-2"
              onClickCapture={(e) => {
                noTeclado.current = e.detail === 0 ? e.target : null; // o clique que vem do Enter não conta toques
              }}
            >
              {edita && !pergunta && (
                <>
                  <BotaoGrande
                    disabled={gravando || !escrito}
                    className={cn(!comFoto && !gravado && "col-span-2")}
                    onClick={() => dataServe() && gravar(campos)}
                  >
                    {gravando ? "Gravando..." : "Gravar"}
                  </BotaoGrande>
                  {/* o que está gravado, e o que está escrito e ainda não foi gravado: pergunta antes de apagar */}
                  {comFoto && (
                    <BotaoGrande
                      variant="outline"
                      disabled={gravando}
                      onClick={() => (gravado || escrito ? perguntar(true) : apagar())}
                    >
                      Não dá para ler
                    </BotaoGrande>
                  )}
                  {/* sem a foto da etiqueta não há o que ler: o número gravado nela por engano sai por aqui */}
                  {!comFoto && gravado && (
                    <BotaoGrande
                      variant="outline"
                      disabled={gravando}
                      onClick={() => perguntar(true)}
                    >
                      Apagar
                    </BotaoGrande>
                  )}
                </>
              )}
              {edita && pergunta && (
                <>
                  <p className="col-span-2 text-base font-medium">
                    Apagar o número e a data {deQue}?
                  </p>
                  <BotaoGrande disabled={gravando} onClick={apagar}>
                    Apagar
                  </BotaoGrande>
                  <BotaoGrande
                    variant="outline"
                    disabled={gravando}
                    onClick={() => perguntar(false)}
                  >
                    Voltar
                  </BotaoGrande>
                </>
              )}
              <BotaoGrande
                variant="outline"
                disabled={gravando || !onde}
                onClick={() => andar(onde - 1)}
              >
                <ChevronLeft />
                Anterior
              </BotaoGrande>
              <BotaoGrande
                variant="outline"
                disabled={gravando || onde === unidades.length - 1}
                onClick={() => andar(onde + 1)}
              >
                Próxima
                <ChevronRight />
              </BotaoGrande>
            </div>
          </>
        ))
      }
    >
      <Faixa tom="erro">{erro?.message}</Faixa>
      {!v && !erro && <Carregando />}
      {v && !u && <Vazio>Nenhuma ferramenta foi vista.</Vazio>}
      {u && (
        <>
          <p ref={alto} className="flex flex-wrap justify-between gap-x-3 text-sm text-slate-600">
            <span>
              Peça {onde + 1} de {unidades.length}
            </span>
            <span>{texto}</span>
          </p>
          {lido.length > 0 && (
            <p className="flex flex-wrap gap-2">
              {lido.map((aviso) => (
                <Selo key={aviso.cor} cor={aviso.cor}>
                  {aviso.texto}
                </Selo>
              ))}
            </p>
          )}
          {fim && (
            <div className="space-y-2">
              <Faixa tom={fim.tom} className="text-base">
                {fim.texto}
              </Faixa>
              <BaixarVistoria id={id} hoje={hoje} empresa={empresa} />
            </div>
          )}
          {/* a foto aberta no meio da gravação viraria sozinha a da peça seguinte */}
          <Unidade key={u.id} u={u} abrirFoto={setAmpliada} disabled={gravando} />
          {iguais.length > 0 && (
            <NoCadastro
              pecas={iguais}
              lugar={v.lugar}
              campos={campos}
              escrever={escrever}
              disabled={gravando}
            />
          )}
          {edita && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Campo nome={u.tacografo ? "Nº do certificado" : "Nº do laudo"}>
                <Input
                  ref={campoNumero}
                  className="h-12 text-base"
                  maxLength={60}
                  disabled={gravando} // o que se mudasse enquanto grava se perderia quando a resposta chega
                  enterKeyHint="done"
                  value={campos.numero}
                  onChange={(e) => escrever({ numero: e.target.value })}
                  // a tecla de concluir fecha o teclado do celular, que cobre os botões de gravar
                  onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                />
              </Campo>
              <Campo nome="Vence em">
                <Input
                  // cada peça, e cada gravação, com um campo novo: o que ficou pela metade não passa para a frente
                  key={`${u.id} ${u.leitura}`}
                  ref={data}
                  type="date"
                  className="h-12 text-base"
                  disabled={gravando}
                  min="2000-01-01"
                  max="2100-12-31"
                  value={campos.vence_em}
                  onChange={(e) => escrever({ vence_em: e.target.value })}
                  onKeyUp={verData}
                  onBlur={verData}
                />
              </Campo>
            </div>
          )}
          {edita && (metade || faltaGravar(u, escritos[u.id])) && (
            <p>
              <Selo cor="amarelo">Escrito, falta gravar</Selo>
            </p>
          )}
          {/* a peça sem etiqueta em que se apagou o que estava escrito: "Não dá para ler" é da etiqueta, e ela não tem */}
          {u.lida && (gravado || u.tem_etiqueta) && <Lida u={u} edita={edita} hoje={hoje} />}
          {!u.lida && !edita && u.tem_etiqueta && (
            <p>Ninguém leu {u.tacografo ? "este certificado" : "esta etiqueta"} ainda.</p>
          )}
          <Faixa>{outraData}</Faixa>
        </>
      )}
      {(naoTem.length > 0 || faltou.length > 0) && (
        <div className="space-y-1 break-words border-t pt-4 text-sm text-slate-600">
          {naoTem.length > 0 && <p>Não tem lá: {naoTem.join(", ")}.</p>}
          {faltou.length > 0 && <p>Faltou ver: {faltou.join(", ")}.</p>}
        </div>
      )}
      <AnexoViewer
        semJanelaPropria // aqui a foto acompanha a peça: numa janela do navegador ficaria a da peça anterior
        anexo={
          foto && {
            url: foto.ref,
            nome: [u.nome, u.qual].filter(Boolean).join(" "),
            tipo: foto.mime,
          }
        }
        open={Boolean(foto?.ref)}
        onOpenChange={(abrir) => !abrir && setAmpliada(null)}
      />
    </Folha>
  );
}

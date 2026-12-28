// Um laudo ou uma data do caminhão: o que está valendo, o que já foi lançado, e lançar, entregar, marcar a cópia e anular.
import React, { useEffect, useRef, useState } from "react";
import { ChevronRight, FileText } from "lucide-react";
import { sigo } from "@/api/sigoClient";
import AnexoViewer from "@/components/shared/AnexoViewer";
import PedirMotivoDialog from "@/components/shared/PedirMotivoDialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { nomeDoArquivo, refDoUpload } from "@/lib/anexo-ref";
import { lancarDocumento, lerDocumentos, registrarNoDocumento } from "@/lib/caminhoes/dados";
import {
  conferirDocumento,
  conferirMarca,
  documentoParaLancar,
  ehLaudo,
  linhasDoDocumento,
  maisNovoQue,
  MARCAS,
  marcasQueFaltam,
  nomeDoDocumento,
  oQueSegura,
  palavrasDe,
  pedeArquivo,
  PROXIMO,
  resumoDoDocumento,
  seloDoControle,
  tiposDeArquivo,
  umAnoDepois,
  validadeDe,
} from "@/lib/caminhoes/guias";
import { maiuscula, quando } from "@/lib/caminhoes/semaforo";
import { formatNumber } from "@/lib/formatters";
import {
  BotaoGrande,
  Campo,
  Carregando,
  Faixa,
  Folha,
  Gravar,
  Opcao,
  Selo,
  useAcao,
  useDados,
} from "./comum";
import { EscolherArquivo } from "./TirarFoto";

/** Devolve "bucket/caminho". O erro do armazenamento vem em inglês: a tela diz o que conferir. */
async function enviar(file) {
  const envio = sigo.integrations.Core.UploadFile({ file, bucket: "laudos" });
  const ref = await envio.then(refDoUpload, () => null);
  if (!ref) throw new Error("O arquivo não foi enviado. Confira a internet e tente de novo.");
  return ref;
}

/** Os testes que o laudo do munck tem de trazer. Nenhum vem marcado: quem lança lê o laudo. */
function Testes({ testes, marcados, mudar }) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-lg font-semibold">O que o laudo diz que testou?</legend>
      <p className="text-slate-600">
        Marque só o que está escrito no laudo. {marcados.length} de {testes.length}.
      </p>
      <div className="divide-y rounded-xl border">
        {testes.map(({ chave, nome }) => (
          <label key={chave} className="flex min-h-12 items-center gap-3 p-3">
            <Checkbox
              className="h-6 w-6"
              checked={marcados.includes(chave)}
              onCheckedChange={(sim) =>
                mudar(sim === true ? [...marcados, chave] : marcados.filter((t) => t !== chave))
              }
            />
            {nome}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function Lancar({ caminhao, tipo, testes, documentos, hoje, gravou }) {
  const laudo = ehLaudo(tipo);
  const proximo = PROXIMO[tipo];
  const [dados, setDados] = useState(proximo ? { dia: hoje } : {});
  const [arquivo, setArquivo] = useState(null);
  const enviado = useRef(null); // arquivo enviado não se apaga: tentar de novo usa o mesmo
  const { fazer, ocupado, erro } = useAcao();
  const mudar = (campo, valor) => setDados({ ...dados, [campo]: valor });
  const campo = (nome, resto) => ({
    className: "h-12 text-base",
    value: dados[nome] ?? "",
    onChange: (e) => mudar(nome, e.target.value),
    ...resto,
  });
  const atual = tipo === "revisao_munck" ? caminhao.ficha.horimetro : caminhao.km_atual;
  const falta = conferirDocumento(tipo, dados, arquivo, hoje);
  const resumo =
    !falta &&
    resumoDoDocumento(tipo, dados, {
      hoje,
      atual,
      testes: testes.length,
      maisNovo: dados.dia && maisNovoQue(dados.dia, tipo, documentos),
    });
  const lancar = () =>
    fazer(async () => {
      if (arquivo && enviado.current?.arquivo !== arquivo)
        enviado.current = { arquivo, ref: await enviar(arquivo) };
      const ref = arquivo && enviado.current.ref;
      await lancarDocumento(caminhao.id, tipo, documentoParaLancar(tipo, dados, ref, hoje));
      await gravou(resumo);
    });

  return (
    <div className="space-y-5">
      <h3 className="text-lg font-semibold">Lançar {palavrasDe(tipo).join(" ")}</h3>
      {pedeArquivo(tipo) && (
        <EscolherArquivo
          icone={laudo ? FileText : undefined}
          tipos={tiposDeArquivo(tipo)}
          arquivo={arquivo}
          escolher={setArquivo}
        >
          {laudo ? "Arquivo do laudo, em PDF ou foto" : "Foto da etiqueta da troca"}
        </EscolherArquivo>
      )}
      <div className="grid gap-5 sm:grid-cols-2">
        {tipo !== "licenciamento" && (
          <Campo nome={laudo ? "Dia do laudo" : "Dia em que foi feito"}>
            <Input type="date" {...campo("dia", { max: hoje })} />
          </Campo>
        )}
        <Campo nome={proximo ? "Dia da próxima" : "Vale até"}>
          <Input
            type="date"
            {...campo("validade", {
              value: validadeDe(tipo, dados),
              min: dados.dia,
              max: laudo ? umAnoDepois(dados.dia) : undefined,
            })}
          />
        </Campo>
      </div>
      {proximo && (
        <div className="space-y-1.5">
          <Campo nome={proximo.unidade === "km" ? "KM da próxima" : "Horas da próxima"}>
            <Input inputMode="decimal" maxLength={12} {...campo(proximo.campo)} />
          </Campo>
          <p className="text-sm text-slate-600">
            {atual > 0 && `Hoje está com ${formatNumber(atual)} ${proximo.unidade}. `}
            Pode ser só o dia, só {proximo.unidade === "km" ? "a KM" : "as horas"}, ou os dois: vale
            o que vier primeiro.
          </p>
        </div>
      )}
      {laudo && (
        <>
          <div className="grid gap-5 sm:grid-cols-2">
            <Campo nome="Engenheiro que assinou">
              <Input maxLength={120} {...campo("responsavel")} />
            </Campo>
            <Campo nome="Registro dele no CREA">
              <Input maxLength={60} {...campo("registro")} />
            </Campo>
          </div>
          <div role="group" aria-label="Resultado do laudo" className="space-y-2">
            <h3 className="text-lg font-semibold">Qual é o resultado do laudo?</h3>
            <div className="grid grid-cols-2 gap-2">
              <Opcao
                cor="verde"
                marcada={dados.aprovado === true}
                onClick={() => mudar("aprovado", true)}
              >
                Aprovado
              </Opcao>
              <Opcao
                cor="vermelha"
                marcada={dados.aprovado === false}
                onClick={() => mudar("aprovado", false)}
              >
                Reprovado
              </Opcao>
            </div>
          </div>
        </>
      )}
      {tipo === "laudo_munck" && dados.aprovado && (
        <Testes
          testes={testes}
          marcados={dados.testes ?? []}
          mudar={(marcados) => mudar("testes", marcados)}
        />
      )}
      <Gravar falta={falta} resumo={resumo} erro={erro} ocupado={ocupado} onClick={lancar}>
        {ocupado ? "Enviando..." : "Lançar"}
      </Gravar>
    </div>
  );
}

const MARCAR = {
  entrega: { titulo: "Entrega à concessionária", dia: "Dia", feito: "A entrega ficou marcada." },
  copia: { titulo: "Cópia no caminhão", dia: "Desde quando", feito: "A cópia ficou marcada." },
};

export function Marcar({ marca, documento, hoje, gravou }) {
  const [dados, setDados] = useState({ dia: hoje });
  const { fazer, ocupado, erro } = useAcao();
  const { titulo, dia, feito } = MARCAR[marca];
  const mudar = (campo) => (e) => setDados({ ...dados, [campo]: e.target.value });
  const marcar = () =>
    fazer(async () => {
      await registrarNoDocumento(documento.id, marca, dados);
      await gravou(feito);
    });
  return (
    <div className="space-y-5">
      <h3 className="text-lg font-semibold">{titulo}</h3>
      <Campo nome={dia}>
        <Input
          type="date"
          className="h-12 text-base"
          min={documento.dia}
          max={hoje}
          value={dados.dia}
          onChange={mudar("dia")}
        />
      </Campo>
      {marca === "entrega" && (
        <Campo nome="Quem recebeu">
          <Input
            className="h-12 text-base"
            maxLength={120}
            value={dados.quem ?? ""}
            onChange={mudar("quem")}
          />
        </Campo>
      )}
      <Gravar
        falta={conferirMarca(marca, dados, documento, hoje)}
        erro={erro}
        ocupado={ocupado}
        onClick={marcar}
      >
        Salvar
      </Gravar>
    </div>
  );
}

export function Anular({ documento, aoAnular, aoFechar }) {
  const { fazer, ocupado, erro } = useAcao();
  const [artigo, nome] = palavrasDe(documento.tipo);
  return (
    <PedirMotivoDialog
      aberto
      titulo={`Anular ${artigo} ${nomeDoDocumento(documento)}?`}
      texto={
        <>
          Deixa de valer, mas continua guardado, com o motivo. Se foi engano, lance de novo o certo.
          {erro && (
            <span role="alert" className="mt-3 block font-semibold text-red-700">
              {erro}
            </span>
          )}
        </>
      }
      rotulo="Por que está anulando?"
      maximo={200}
      rotuloConfirmar="Anular"
      rotuloCancelar="Voltar"
      destrutivo
      enviando={ocupado}
      onConfirmar={(motivo) =>
        fazer(async () => {
          await registrarNoDocumento(documento.id, "anulado", { motivo });
          await aoAnular(`${maiuscula(artigo)} ${nome} foi anulad${artigo}.`);
        })
      }
      onCancelar={aoFechar}
    />
  );
}

function Documento({ d, testes, hoje, abrir, anular, children }) {
  const faltam =
    d.tipo === "laudo_munck" && d.aprovado && !d.anulado
      ? testes.filter((t) => !d.testes?.includes(t.chave))
      : [];
  return (
    <li className="space-y-3 rounded-xl border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{maiuscula(nomeDoDocumento(d))}</h3>
        {d.anulado ? (
          <Selo cor="cinza">Anulad{palavrasDe(d.tipo)[0]}</Selo>
        ) : (
          ehLaudo(d.tipo) && (
            <Selo cor={d.aprovado ? "verde" : "vermelho"}>
              {d.aprovado ? "Aprovado" : "Reprovado"}
            </Selo>
          )
        )}
      </div>
      <div className="space-y-1 text-sm">
        {linhasDoDocumento(d, hoje).map((linha) => (
          <p key={linha}>{linha}</p>
        ))}
        {d.anulado && (
          <p>
            Anulado por {d.anulado.por}, {quando(d.anulado.em, hoje)}: {d.anulado.motivo}
          </p>
        )}
      </div>
      {faltam.length > 0 && (
        <div className="text-sm text-red-800">
          <p className="font-medium">O laudo não traz estes testes:</p>
          <ul className="list-disc pl-5">
            {faltam.map((t) => (
              <li key={t.chave}>{t.nome}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="grid gap-2 empty:hidden">
        {children}
        {d.arquivo_ref && (
          <BotaoGrande variant="outline" onClick={() => abrir(d.arquivo_ref)}>
            Abrir {ehLaudo(d.tipo) ? "o laudo" : "a foto"}
          </BotaoGrande>
        )}
        {anular && !d.anulado && (
          <BotaoGrande variant="ghost" className="text-red-700" onClick={() => anular(d)}>
            Anular
          </BotaoGrande>
        )}
      </div>
    </li>
  );
}

/** `controle`: a linha do cam_guias. `lancando`: abre direto no formulário. `aoMudar()` relê a lista de quem abriu. */
export default function Laudos({ caminhao, controle, lancando = false, guias, aoMudar, aoFechar }) {
  const { hoje, testes, ligado, posso_editar: edita } = guias;
  const tipo = controle.chave;
  const { dados, erro, recarregar } = useDados(() => lerDocumentos(caminhao.id), [caminhao.id]);
  const [passo, setPasso] = useState(lancando ? "lancar" : null); // "lancar", "entrega" ou "copia"
  const [feito, setFeito] = useState(null); // { texto }: outro objeto a cada gravação, mesmo com o texto igual
  const [anulando, setAnulando] = useState(null);
  const [aberto, setAberto] = useState(null);

  // a folha troca de conteúdo sem fechar: volta ao começo, onde ficam o título do formulário e o "Pronto"
  const comeco = useRef(null);
  const abriu = useRef(false);
  useEffect(() => {
    if (abriu.current) comeco.current?.scrollIntoView();
    abriu.current = true;
  }, [passo, feito]);

  const documentos = dados?.filter((d) => d.tipo === tipo) ?? [];
  const vale = documentos.find((d) => d.id === controle.documento_id);
  const outros = documentos.filter((d) => d !== vale);
  const [artigo, nome] = palavrasDe(tipo);
  const { cor, palavra } = seloDoControle(controle, hoje);
  const gravou = async (texto) => {
    await Promise.all([recarregar(), aoMudar()]);
    setFeito({ texto });
    setPasso(null);
    setAnulando(null);
  };
  const doCartao = { testes, hoje, abrir: setAberto, anular: edita && setAnulando };

  return (
    <Folha
      titulo={controle.nome}
      detalhe={[caminhao.apelido, caminhao.placa].filter(Boolean).join(" · ")}
      voltar={passo ? () => setPasso(null) : aoFechar}
    >
      {/* o cabeçalho da folha fica preso por cima: a margem deixa o começo abaixo dele */}
      <div ref={comeco} className="-mb-5 scroll-mt-28" />
      <Faixa tom="erro">{erro?.message}</Faixa>
      {passo === "lancar" ? (
        <Lancar
          caminhao={caminhao}
          tipo={tipo}
          testes={testes}
          documentos={documentos}
          hoje={hoje}
          gravou={gravou}
        />
      ) : passo ? (
        <Marcar marca={passo} documento={vale} hoje={hoje} gravou={gravou} />
      ) : (
        <>
          <Faixa tom="certo" className="text-base">
            {feito && `Pronto. ${feito.texto}`}
          </Faixa>
          <div className="space-y-2">
            <Selo cor={cor} className="text-sm">
              {palavra}
            </Selo>
            <p>{controle.texto}</p>
            <p className="font-medium text-red-800 empty:hidden">
              {ligado && oQueSegura(controle)}
            </p>
          </div>
          <ul className="empty:hidden">
            {vale && (
              <Documento d={vale} {...doCartao}>
                {edita &&
                  marcasQueFaltam(controle).map((marca) => (
                    <BotaoGrande key={marca} onClick={() => setPasso(marca)}>
                      {MARCAS[marca].botao}
                    </BotaoGrande>
                  ))}
              </Documento>
            )}
          </ul>
          {edita && (
            <BotaoGrande
              variant={cor === "verde" ? "outline" : "default"}
              className="w-full"
              onClick={() => setPasso("lancar")}
            >
              Lançar {vale ? `outr${artigo}` : artigo} {nome}
            </BotaoGrande>
          )}
          {outros.length > 0 && (
            <details className="group">
              <summary className="flex min-h-12 cursor-pointer list-none items-center gap-1 font-medium [&::-webkit-details-marker]:hidden">
                <ChevronRight className="h-5 w-5 transition-transform group-open:rotate-90" />O que
                já foi lançado: {outros.length}
              </summary>
              <ul className="space-y-3">
                {outros.map((d) => (
                  <Documento key={d.id} d={d} {...doCartao} />
                ))}
              </ul>
            </details>
          )}
          {!dados && !erro && <Carregando />}
        </>
      )}
      {anulando && (
        <Anular documento={anulando} aoAnular={gravou} aoFechar={() => setAnulando(null)} />
      )}
      <AnexoViewer
        anexo={aberto && { url: aberto, nome: nomeDoArquivo(aberto) }}
        open={Boolean(aberto)}
        onOpenChange={(abrir) => !abrir && setAberto(null)}
      />
    </Folha>
  );
}

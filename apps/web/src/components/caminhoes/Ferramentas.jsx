// Caminhões > Cadastro > Ferramentas: de quem é cada uma, a foto que a equipe vê e de quais ela tira foto.
import React, { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Camera, ChevronRight, Loader2, Square } from "lucide-react";
import { toast } from "sonner";
import { sigo } from "@/api/sigoClient";
import { reduzirArquivo } from "@/campo/dados/foto";
import ImgStorage from "@/components/ImgStorage";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { refDoUpload } from "@/lib/anexo-ref";
import {
  lerFerramentas,
  lerFerramentasDoSigo,
  salvarFerramentas,
  salvarRegraDaFoto,
} from "@/lib/caminhoes/dados";
import {
  contadas,
  deQuem,
  emBlocos,
  excecoes,
  faltaNaFerramenta,
  FILTROS,
  gravarNaHora,
  guardaLaudo,
  MARCAS,
  quaisAparecem,
  quantas,
  quantasDeCada,
  soNumeros,
  soOQueMudou,
  trazerDoSigo,
} from "@/lib/caminhoes/ferramentas";
import { cn } from "@/lib/utils";
import {
  BotaoGrande,
  Carregando,
  Faixa,
  Folha,
  Gravar,
  Opcao,
  Selo,
  useAcao,
  useDados,
  Vazio,
} from "./comum";
import PorEquipe from "./PorEquipe";
import { PedirFoto } from "./TirarFoto";

/** Reduz e manda. Devolve "bucket/caminho", que é o que o banco guarda. */
async function enviarFoto(arquivo) {
  const { bytes, mime } = await reduzirArquivo(arquivo, 800).catch(() => {
    throw new Error("Não deu para abrir esta foto. Escolha ou tire outra.");
  });
  const file = new File([bytes], "ferramenta.jpg", { type: mime });
  const envio = sigo.integrations.Core.UploadFile({ file, bucket: "inspecoes" });
  const ref = await envio.then(refDoUpload, () => null);
  if (!ref) throw new Error("A foto não foi enviada. Confira a internet e tente de novo.");
  return ref;
}

/** Cada foto pede um endereço ao servidor: só pede a que apareceu na tela, e não 120 de uma vez. */
function useApareceu(caixa) {
  const [apareceu, setApareceu] = useState(false);
  useEffect(() => {
    const olho = new IntersectionObserver(([x]) => x.isIntersecting && setApareceu(true));
    olho.observe(caixa.current);
    return () => olho.disconnect();
  }, [caixa]);
  return apareceu;
}

/** A foto cadastrada. Com `trocar(arquivo)`, tocar nela põe outra, da câmera ou da galeria. */
function Foto({ f, trocar, className }) {
  const caixa = useRef(null);
  const apareceu = useApareceu(caixa);
  const { fazer, ocupado } = useAcao();
  const Caixa = trocar ? PedirFoto : "span";
  const pedido = trocar && {
    nome: f.nome,
    rotulo: `${f.foto_ref ? "Trocar a foto" : "Pôr foto"}: ${f.nome}`,
    disabled: ocupado,
    escolher: (arquivo) => fazer(() => trocar(arquivo)),
  };
  return (
    <Caixa
      ref={caixa}
      {...pedido}
      className={cn(
        "relative flex h-16 w-16 shrink-0 flex-col items-center justify-center overflow-hidden rounded-lg border bg-slate-50 text-center text-xs text-slate-600",
        trocar && "cursor-pointer font-semibold focus-within:ring-2 focus-within:ring-ring",
        trocar && !f.foto_ref && "border-dashed border-slate-400",
        className
      )}
    >
      {ocupado ? (
        <>
          <Loader2 className="h-5 w-5 animate-spin" />
          Enviando
        </>
      ) : f.foto_ref ? (
        <>
          {apareceu && (
            <ImgStorage
              referencia={f.foto_ref}
              loading="lazy"
              className="h-full w-full object-cover"
            />
          )}
          {trocar && (
            <Camera className="absolute bottom-0.5 right-0.5 h-5 w-5 rounded bg-white/90 p-0.5" />
          )}
        </>
      ) : trocar ? (
        <>
          <Camera className="h-5 w-5" />
          Pôr foto
        </>
      ) : (
        "Sem foto"
      )}
    </Caixa>
  );
}

/** Do caminhão, do eletricista ou tem laudo: liga e desliga com um toque, e grava na hora. */
function Marca({ f, marca, gravar, className }) {
  const { fazer, ocupado } = useAcao();
  const ligada = f[marca];
  return (
    <Opcao
      cor="verde"
      marcada={ligada}
      disabled={ocupado}
      className={className}
      onClick={() => fazer(() => gravar(f, { [marca]: !ligada }))}
    >
      {!ligada && <Square className="text-slate-400" />}
      {FILTROS[marca].nome}
    </Opcao>
  );
}

/**
 * Uma ferramenta da lista. Só se redesenha quando ela mesma muda, e a que a busca esconde continua montada.
 * `escolhida` indefinida = não está escolhendo várias; escolhendo, a linha inteira vira uma caixa de marcar.
 */
export const Linha = memo(function Linha({
  f,
  caminhoes,
  edita,
  escondida,
  escolhida,
  escolher,
  gravar,
  abrir,
}) {
  const diferentes = f.caminhao && excecoes(f, caminhoes);
  const mandarFoto = (arquivo) =>
    gravar(
      f,
      enviarFoto(arquivo).then((foto_ref) => ({ foto_ref }))
    );
  return (
    <li
      hidden={escondida}
      className={cn(
        "relative rounded-xl border bg-white p-2",
        escolhida && "border-slate-900 bg-slate-100"
      )}
    >
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_20rem] sm:items-center">
        <div className="flex items-center gap-3">
          <Foto f={f} trocar={edita ? mandarFoto : null} />
          {edita ? (
            <button
              type="button"
              className="flex min-h-16 min-w-0 flex-1 items-center gap-2 text-left"
              onClick={() => abrir(f)}
            >
              <span className="min-w-0 flex-1 break-words">
                <span className="font-semibold">{f.nome}</span>
                {f.ativo &&
                  (f.caminhao || f.eletricista ? (
                    <span className="block text-sm text-slate-600">
                      {quantasDeCada(f)}{" "}
                      <span className="font-medium text-slate-900 underline">Mudar</span>
                    </span>
                  ) : (
                    <span
                      className={cn("block text-sm", f.laudo ? "text-slate-600" : "text-amber-800")}
                    >
                      {/* sem dono ela não entra na vistoria de caminhão nenhum: no celular, só na do estoque */}
                      {f.laudo
                        ? "Só na vistoria dos laudos do estoque."
                        : "Sem dono: não aparece no celular."}
                    </span>
                  ))}
              </span>
              <ChevronRight
                className={cn(
                  "h-5 w-5 shrink-0 text-slate-500",
                  escolhida !== undefined && "invisible"
                )}
              />
            </button>
          ) : (
            <p className="min-w-0 flex-1 break-words font-semibold">{f.nome}</p>
          )}
        </div>
        {!edita ? (
          <p className="text-sm text-slate-700">{deQuem(f)}</p>
        ) : f.ativo ? (
          <div role="group" aria-label={`De quem é: ${f.nome}`} className="grid grid-cols-2 gap-2">
            {Object.keys(MARCAS).map((marca) => (
              <Marca key={marca} f={f} marca={marca} gravar={gravar} />
            ))}
            {/* o banco sem a 0207 não traz a marca */}
            {f.laudo !== undefined && (
              <Marca f={f} marca="laudo" gravar={gravar} className="col-span-2 min-h-11" />
            )}
          </div>
        ) : (
          <BotaoGrande variant="outline" onClick={() => gravar(f, { ativo: true })}>
            Pôr de volta na lista
          </BotaoGrande>
        )}
        {diferentes && <p className="text-sm text-slate-600 sm:col-span-2">{diferentes}</p>}
      </div>
      {escolhida !== undefined && (
        <label className="absolute inset-0 z-10 flex cursor-pointer items-start justify-end p-4">
          <Checkbox
            className="h-7 w-7 bg-white"
            aria-label={f.nome}
            checked={escolhida}
            onCheckedChange={() => escolher(f.id)}
          />
        </label>
      )}
    </li>
  );
});

/** O que fazer com várias de uma vez. `escolhidas`: só as que aparecem agora, para nada mudar fora da vista. */
export function Varias({ escolhidas, aparecem, escolherTodas, mudar, ocupado, erro, recado }) {
  const nenhuma = !escolhidas.length;
  const todas = !nenhuma && escolhidas.length === aparecem;
  const fora = !nenhuma && escolhidas.every((f) => !f.ativo);
  const classe = "h-auto min-h-14 whitespace-normal px-1 leading-tight";
  const botao = { variant: "outline", disabled: ocupado || nenhuma };
  return (
    <>
      <Faixa tom="erro">{erro}</Faixa>
      <Faixa tom="certo">{recado}</Faixa>
      <div className="flex items-center justify-between gap-2">
        <p className="font-semibold">
          {escolhidas.length === 1 ? "1 escolhida" : `${escolhidas.length} escolhidas`}
        </p>
        <Button
          variant="outline"
          className="h-12"
          disabled={!aparecem}
          onClick={() => escolherTodas(!todas)}
        >
          {todas ? "Nenhuma" : `Todas que aparecem (${aparecem})`}
        </Button>
      </div>
      <div className="grid grid-cols-3 gap-2">
        {Object.entries(MARCAS).map(([marca, { nome }]) => {
          const tirar = !nenhuma && escolhidas.every((f) => f[marca]);
          return (
            <Button
              key={marca}
              {...botao}
              className={classe}
              onClick={() => mudar({ [marca]: !tirar })}
            >
              {tirar ? "Não é" : "É"} {nome.toLowerCase()}
            </Button>
          );
        })}
        <Button
          {...botao}
          className={cn(classe, !fora && "text-red-700")}
          onClick={() => mudar({ ativo: fora })}
        >
          {fora ? "Pôr de volta na lista" : "Tirar da lista"}
        </Button>
      </div>
    </>
  );
}

const NOVA = {
  nome: "",
  caminhao: false,
  eletricista: false,
  laudo: false,
  quantidade: 1,
  quantidade_eletricista: 1,
  foto_ref: null,
  ativo: true,
  por_caminhao: {},
};

/** A folha de uma ferramenta: `f` é a que foi tocada, ou uma nova. */
export function Edicao({ f, caminhoes, salvar, aoFechar }) {
  const [form, setForm] = useState(f);
  const mudar = (campos) => setForm((antes) => ({ ...antes, ...campos }));
  const { fazer, ocupado, erro } = useAcao();
  const foto = useAcao();
  const id = useId();
  const gravar = async (item) => {
    if (await fazer(() => salvar([item]))) aoFechar();
  };
  const trocarFoto = (arquivo) =>
    foto.fazer(async () => mudar({ foto_ref: await enviarFoto(arquivo) }));
  // com um caminhão só não há diferente dos outros, a não ser que uma exceção antiga esteja gravada
  const pergunta = caminhoes.length > (Object.keys(f.por_caminhao).length ? 0 : 1);

  return (
    <Folha
      titulo={f.id ? "Ferramenta" : "Nova ferramenta"}
      detalhe={f.nome}
      voltar={aoFechar}
      rodape={
        <Gravar
          falta={faltaNaFerramenta(form)}
          resumo={
            !form.caminhao &&
            !form.eletricista &&
            !form.laudo &&
            "Sem dono, ela não aparece no celular."
          }
          erro={erro}
          ocupado={ocupado || foto.ocupado}
          onClick={() => gravar(soOQueMudou(form, f))}
        >
          Salvar
        </Gravar>
      }
    >
      <div className="space-y-6">
        <div className="space-y-2">
          <div className="flex items-center gap-4">
            <Foto f={form} trocar={trocarFoto} className="h-36 w-36 text-sm" />
            {form.foto_ref && (
              <Button
                variant="outline"
                className="h-12"
                disabled={foto.ocupado}
                onClick={() => mudar({ foto_ref: null })}
              >
                Remover a foto
              </Button>
            )}
          </div>
          <p className="text-sm text-slate-600">
            É a foto que a equipe vê no celular, para não confundir.
          </p>
          <Faixa tom="erro">{foto.erro}</Faixa>
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${id}-nome`} className="text-base">
            Nome
          </Label>
          <Input
            id={`${id}-nome`}
            className="h-12"
            maxLength={60}
            placeholder="Alicate universal"
            value={form.nome}
            onChange={(e) => mudar({ nome: e.target.value })}
          />
          {f.nome_lista && f.nome_lista !== f.nome && (
            <p className="text-sm text-slate-600">Na lista do SIGO: {f.nome_lista}</p>
          )}
        </div>
        <div role="group" aria-label="De quem é" className="space-y-2">
          <h3 className="font-medium">De quem é? Pode ser dos dois.</h3>
          {Object.entries(MARCAS).map(([marca, { nome, campo, cada, digitos }]) => (
            <div key={marca} className="flex items-center gap-2">
              <Opcao
                cor="verde"
                marcada={form[marca]}
                className="flex-1"
                onClick={() => mudar({ [marca]: !form[marca] })}
              >
                {!form[marca] && <Square className="text-slate-400" />}
                {nome}
              </Opcao>
              {form[marca] && (
                <label className="flex shrink-0 items-center gap-2 text-sm">
                  <Input
                    inputMode="numeric"
                    aria-label={`Quantas ${cada}`}
                    className="h-14 w-16 text-center"
                    value={form[campo]}
                    onChange={(e) => mudar({ [campo]: soNumeros(e.target.value, digitos) })}
                  />
                  {cada}
                </label>
              )}
            </div>
          ))}
        </div>
        {form.laudo !== undefined && (
          <div className="space-y-2">
            <Opcao
              cor="verde"
              marcada={form.laudo}
              className="w-full"
              onClick={() => mudar({ laudo: !form.laudo })}
            >
              {!form.laudo && <Square className="text-slate-400" />}
              {FILTROS.laudo.nome}
            </Opcao>
            <p className="text-sm text-slate-600">
              {form.caminhao || form.eletricista
                ? "Entra na vistoria dos laudos: a equipe tira a foto dela e a da etiqueta."
                : "Entra só na vistoria dos laudos do estoque: a equipe tira a foto dela e a da etiqueta."}
            </p>
          </div>
        )}
        {form.caminhao && pergunta && (
          <div className="space-y-2">
            <h3 className="font-medium">Algum caminhão é diferente?</h3>
            <p className="text-sm text-slate-600">
              Escreva a quantidade só no caminhão que é diferente dos outros.
            </p>
            <ul className="divide-y rounded-xl border px-3">
              {caminhoes.map((c) => {
                const n = form.por_caminhao[c.id] ?? "";
                const naoTem = n !== "" && Number(n) === 0;
                const trocar = (valor) =>
                  mudar({ por_caminhao: { ...form.por_caminhao, [c.id]: valor } });
                return (
                  <li key={c.id} className="flex items-center gap-2 py-2">
                    <span className="min-w-0 flex-1 break-words">{c.apelido}</span>
                    <Input
                      inputMode="numeric"
                      aria-label={`Quantas no ${c.apelido}`}
                      className="h-12 w-16 text-center"
                      placeholder={String(form.quantidade)}
                      value={n}
                      onChange={(e) => trocar(soNumeros(e.target.value, 3))}
                    />
                    <Opcao
                      marcada={naoTem}
                      className="min-h-12 w-28"
                      onClick={() => trocar(naoTem ? "" : 0)}
                    >
                      Não tem
                    </Opcao>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
        {f.id && (
          <div className="space-y-2 border-t pt-4">
            {f.ativo ? (
              <>
                <BotaoGrande
                  variant="outline"
                  className="w-full text-red-700"
                  disabled={ocupado}
                  onClick={() => gravar({ id: f.id, ativo: false })}
                >
                  Tirar da lista
                </BotaoGrande>
                <p className="text-sm text-slate-600">
                  A equipe deixa de conferir. Dá para pôr de volta depois.
                </p>
              </>
            ) : (
              <BotaoGrande
                variant="outline"
                className="w-full"
                disabled={ocupado || Boolean(faltaNaFerramenta(form))}
                onClick={() => gravar({ ...soOQueMudou(form, f), ativo: true })}
              >
                Pôr de volta na lista
              </BotaoGrande>
            )}
          </div>
        )}
      </div>
    </Folha>
  );
}

const alternar = (conjunto, x) => {
  const novo = new Set(conjunto);
  if (!novo.delete(x)) novo.add(x);
  return novo;
};

const LinhaNova = memo(function LinhaNova({ f, vai, trocar }) {
  return (
    <li>
      <label className="flex min-h-14 cursor-pointer items-center gap-3 p-3">
        <Checkbox
          className="h-7 w-7"
          aria-label={f.nome}
          checked={vai}
          onCheckedChange={() => trocar(f.nome)}
        />
        <span className="min-w-0">
          <span className="block break-words font-medium">{f.nome}</span>
          <span className="block text-sm text-slate-600">{deQuem(f)}</span>
        </span>
      </label>
    </li>
  );
});

/** O que as listas do SIGO têm e o cadastro ainda não: tudo marcado, a pessoa desmarca o que não serve. */
export function TrazerDoSigo({ empresaId, itens, salvar, aoFechar, aoTrazer }) {
  const { dados, erro } = useDados(() => lerFerramentasDoSigo(empresaId), [empresaId]);
  const [ficam, setFicam] = useState(() => new Set());
  const acao = useAcao();
  const trocar = useCallback((nome) => setFicam((antes) => alternar(antes, nome)), []);
  const novas = useMemo(() => (dados ? trazerDoSigo(dados, itens) : []), [dados, itens]);
  const vao = novas.filter((f) => !ficam.has(f.nome));
  const trazer = async () => {
    if (await acao.fazer(() => salvar(vao))) aoTrazer(vao.length);
  };

  return (
    <Folha
      titulo="Trazer do SIGO"
      detalhe="Das listas dos caminhões e dos kits de eletricista"
      voltar={aoFechar}
      rodape={
        novas.length > 0 && (
          <Gravar
            falta={!vao.length && "Escolha pelo menos uma."}
            erro={acao.erro}
            ocupado={acao.ocupado}
            onClick={trazer}
          >
            {acao.ocupado ? "Trazendo..." : `Trazer ${contadas(vao.length)}`}
          </Gravar>
        )
      }
    >
      {!dados && (erro ? <Faixa tom="erro">{erro.message}</Faixa> : <Carregando />)}
      {dados && !novas.length && (
        <Vazio>
          {dados.caminhoes.length || dados.kits.length
            ? "Nada novo para trazer. Roupa e proteção de uso pessoal (capacete, óculos, botina, perneira...) não vêm. Se quiser que a equipe confira, use Nova ferramenta."
            : "Nada para trazer. A lista de cada caminhão e os kits das funções de eletricista estão vazios no SIGO."}
        </Vazio>
      )}
      {novas.length > 0 && (
        <div className="space-y-3">
          <p>
            {novas.length === 1 ? "1 nova" : `${novas.length} novas`}. Marcadas agora:{" "}
            {vao.filter((f) => f.caminhao).length} do caminhão e{" "}
            {vao.filter((f) => f.eletricista).length} do eletricista. Desmarque o que não serve.
          </p>
          <p className="text-sm text-slate-600">
            Roupa e proteção de uso pessoal não vêm. Se quiser conferir, use Nova ferramenta.
          </p>
          <Button
            variant="outline"
            className="h-12"
            onClick={() => setFicam(new Set(vao.length ? novas.map((f) => f.nome) : []))}
          >
            {vao.length ? "Desmarcar todas" : "Marcar todas"}
          </Button>
          <ul className="divide-y rounded-xl border">
            {novas.map((f) => (
              <LinhaNova key={f.nome} f={f} vai={!ficam.has(f.nome)} trocar={trocar} />
            ))}
          </ul>
        </div>
      )}
    </Folha>
  );
}

// a falha de internet chega em inglês; as frases do banco e as desta tela, em português
const porQue = (e) =>
  /fetch|network|load failed/i.test(e.message) ? "não gravou. Confira a internet." : e.message;

export function Lista({ empresaId, dados, itens, setItens, filtro: primeiro, aoFechar, aoGravar }) {
  const { caminhoes, posso_editar: edita } = dados;
  const [filtro, setFiltro] = useState(primeiro);
  const [busca, setBusca] = useState("");
  const [lote, setLote] = useState(0);
  const [escolhidas, setEscolhidas] = useState(null); // null = não está escolhendo várias
  const [recado, setRecado] = useState(null);
  const [aberta, setAberta] = useState(null); // a ferramenta que se edita, ou "sigo"
  const varias = useAcao();
  const aCaminho = useRef(Promise.resolve());

  // decide só ao buscar, filtrar ou gravar várias: a linha que perdeu o filtro com o toque não some debaixo do dedo
  const aparecem = useMemo(
    () => quaisAparecem(itens, filtro, busca),
    [filtro, busca, lote] // eslint-disable-line react-hooks/exhaustive-deps
  );
  const marcadas = escolhidas
    ? itens.filter((f) => aparecem.has(f.id) && escolhidas.has(f.id))
    : [];

  /** Uma ferramenta, na hora. `mudanca` pode ser promessa: a foto que ainda está subindo. */
  const gravar = useCallback(
    (f, mudanca) => {
      const gravou = async () => {
        try {
          await gravarNaHora(f, await mudanca, setItens, (lista) =>
            salvarFerramentas(empresaId, lista)
          );
        } catch (e) {
          // a lista pode já ter andado, ou fechado: o aviso diz de qual ferramenta é
          toast.error(`${f.nome}: ${porQue(e)}`);
        }
      };
      const esta = gravou();
      aCaminho.current = Promise.all([aCaminho.current, esta]);
      return esta;
    },
    [empresaId, setItens]
  );
  const salvar = async (lista) => {
    for (const bloco of emBlocos(lista)) {
      setItens((await salvarFerramentas(empresaId, bloco)).itens);
      setLote((n) => n + 1);
    }
  };
  const escolher = useCallback((id) => {
    setRecado(null);
    setEscolhidas((antes) => alternar(antes, id));
  }, []);
  const mudarVarias = async (mudanca) => {
    const lista = marcadas.map((f) => ({ id: f.id, ...mudanca }));
    if (!(await varias.fazer(() => salvar(lista)))) return;
    setEscolhidas(new Set());
    setRecado(
      mudanca.ativo === false
        ? `Pronto: ${contadas(lista.length)} fora da lista. Dá para pôr de volta.`
        : `Pronto: ${contadas(lista.length)}.`
    );
  };
  const fechar = () => {
    aoFechar();
    if (edita) aCaminho.current.then(aoGravar);
  };

  const noAlto = { className: "h-auto min-h-14 whitespace-normal px-2 leading-tight" };
  return (
    <>
      <Folha
        titulo="Ferramentas"
        detalhe={`${contadas(quantas(itens, "todas"))} na lista`}
        voltar={fechar}
        rodape={
          escolhidas && (
            <Varias
              escolhidas={marcadas}
              aparecem={aparecem.size}
              escolherTodas={(sim) => setEscolhidas(new Set(sim ? aparecem : []))}
              mudar={mudarVarias}
              ocupado={varias.ocupado}
              erro={varias.erro}
              recado={recado}
            />
          )
        }
      >
        <div className="space-y-3">
          {edita && (
            <div className="grid grid-cols-3 gap-2">
              <Button
                {...noAlto}
                variant="outline"
                onClick={() => setAberta(guardaLaudo(itens) ? NOVA : { ...NOVA, laudo: undefined })}
              >
                Nova ferramenta
              </Button>
              <Button
                {...noAlto}
                variant={itens.length ? "outline" : "default"}
                onClick={() => setAberta("sigo")}
              >
                Trazer do SIGO
              </Button>
              <Button
                {...noAlto}
                variant={escolhidas ? "default" : "outline"}
                aria-pressed={Boolean(escolhidas)}
                disabled={!itens.length}
                onClick={() => {
                  setRecado(null);
                  setEscolhidas(escolhidas ? null : new Set());
                }}
              >
                {escolhidas ? "Parar de escolher" : "Escolher várias"}
              </Button>
            </div>
          )}
          {!escolhidas && <Faixa tom="certo">{recado}</Faixa>}
          {itens.length > 0 ? (
            <>
              <div role="group" aria-label="Mostrar" className="grid grid-cols-3 gap-2">
                {Object.entries(FILTROS).map(([qual, { nome }]) => {
                  const n = quantas(itens, qual);
                  if (["laudo", "fora"].includes(qual) && !n && filtro !== qual) return null;
                  return (
                    <Button
                      key={qual}
                      variant={filtro === qual ? "default" : "outline"}
                      aria-pressed={filtro === qual}
                      className="h-auto min-h-14 flex-col gap-0 px-1"
                      onClick={() => setFiltro(qual)}
                    >
                      {nome}
                      <span className="text-base font-bold">{n}</span>
                    </Button>
                  );
                })}
              </div>
              {/* -top-6: a margem de dentro da folha. A busca fica à mão no meio de 120 linhas */}
              <div className="sticky -top-6 z-20 bg-white pb-2">
                <Input
                  type="search"
                  aria-label="Procurar pelo nome"
                  placeholder="Procurar pelo nome"
                  className="h-12"
                  value={busca}
                  onChange={(e) => setBusca(e.target.value)}
                />
              </div>
              <ul className="space-y-2">
                {itens.map((f) => (
                  <Linha
                    key={f.id}
                    f={f}
                    caminhoes={caminhoes}
                    edita={edita}
                    escondida={!aparecem.has(f.id)}
                    escolhida={escolhidas?.has(f.id)}
                    escolher={escolher}
                    gravar={gravar}
                    abrir={setAberta}
                  />
                ))}
              </ul>
              {!aparecem.size && (
                <Vazio>{busca ? "Nenhuma com esse nome aqui." : "Nenhuma ferramenta aqui."}</Vazio>
              )}
            </>
          ) : (
            <Vazio>
              Nenhuma ferramenta ainda.
              {edita && " Comece por Trazer do SIGO: ele usa as listas que o sistema já tem."}
            </Vazio>
          )}
        </div>
      </Folha>
      {aberta === "sigo" && (
        <TrazerDoSigo
          empresaId={empresaId}
          itens={itens}
          salvar={salvar}
          aoFechar={() => setAberta(null)}
          aoTrazer={(n) => {
            setAberta(null);
            setRecado(`Pronto: ${contadas(n)}. Confira de quem é cada uma e ponha as fotos.`);
          }}
        />
      )}
      {aberta && aberta !== "sigo" && (
        <Edicao
          f={aberta}
          caminhoes={caminhoes}
          salvar={async (lista) => {
            await salvar(lista);
            // com um filtro ou uma busca, a nova pode não aparecer na lista
            setRecado(aberta.id ? null : `Pronto: ${lista[0].nome} entrou na lista.`);
          }}
          aoFechar={() => setAberta(null)}
        />
      )}
    </>
  );
}

const REGRAS = {
  todas: [
    "Foto de todas, todo dia",
    "A equipe tira foto de cada ferramenta que confere. Prova mais, e demora mais.",
  ],
  dez: [
    "Foto de 10 por dia, sorteadas",
    "A equipe confere todas, e tira foto só de 10, que mudam todo dia.",
  ],
  ruins: ["Foto só das ruins", "A equipe confere todas, e só tira foto da que está ruim."],
};

export function RegraDaFoto({ empresaId, foto, aoFechar, aoSalvar }) {
  const { fazer, ocupado, erro } = useAcao();
  const escolher = async (regra) => {
    const deu = await fazer(async () => {
      await salvarRegraDaFoto(empresaId, regra);
      await aoSalvar();
    });
    if (deu) aoFechar();
  };
  return (
    <Folha titulo="De quais a equipe tira foto?" voltar={aoFechar}>
      <div className="space-y-3">
        {Object.entries(REGRAS).map(([regra, [nome, muda]]) => (
          <Opcao
            key={regra}
            marcada={foto === regra}
            disabled={ocupado}
            className="w-full flex-nowrap justify-start p-4 text-left"
            onClick={() => escolher(regra)}
          >
            <span>
              {nome}
              <span className="block text-sm font-normal">{muda}</span>
            </span>
          </Opcao>
        ))}
        <Faixa tom="erro">{erro}</Faixa>
      </div>
    </Folha>
  );
}

/** `filtro`: a lista aberta, e com qual filtro; nulo = fechada, só o resumo. */
export default function Ferramentas({ empresaId, versao, filtro, abrir, aoFechar, aoGravar }) {
  const { dados, erro, recarregar } = useDados(
    () => lerFerramentas(empresaId),
    [empresaId, versao]
  );
  // a lista mora aqui, com o que já foi marcado: fechar e abrir de novo não espera outra leitura
  const [mudados, setMudados] = useState(null);
  useEffect(() => setMudados(dados?.itens ?? null), [dados]);
  const [mudando, setMudando] = useState(false);
  const [porEquipe, setPorEquipe] = useState(false);
  if (!dados) return erro ? <Faixa tom="erro">{erro.message}</Faixa> : <Carregando />;

  const itens = mudados ?? dados.itens;
  const { posso_editar: edita, eletricistas } = dados;
  const n = (qual) => quantas(itens, qual);
  const [regra, muda] = REGRAS[dados.foto];
  return (
    <div className="space-y-4 rounded-xl border bg-white p-4">
      <div className="space-y-2">
        <p className="text-slate-700">É o que a equipe confere todo dia, no celular.</p>
        <p>
          <span className="font-semibold">{contadas(n("todas"))} na lista: </span>
          {n("caminhao")} do caminhão e {n("eletricista")} do eletricista.
        </p>
        {n("eletricista") > 0 && (
          <p className="text-sm text-slate-600">
            {eletricistas
              ? `${eletricistas === 1 ? "1 pessoa está marcada" : `${eletricistas} pessoas estão marcadas`} como eletricista.`
              : "Ninguém está marcado como eletricista ainda. Marque em Quem usa, no caminhão."}
          </p>
        )}
        <div className="flex flex-wrap gap-2 empty:hidden">
          {["sem_foto", "sem_dono"].map(
            (qual) =>
              n(qual) > 0 && (
                <Selo key={qual} cor="amarelo">
                  {n(qual)} {FILTROS[qual].nome.toLowerCase()}
                </Selo>
              )
          )}
        </div>
      </div>
      <div className="grid gap-2 sm:flex">
        <BotaoGrande variant={edita ? "default" : "outline"} onClick={() => abrir("todas")}>
          {edita ? "Abrir a lista" : "Ver as ferramentas"}
        </BotaoGrande>
        {edita && dados.caminhoes.length > 1 && n("caminhao") > 0 && (
          <BotaoGrande variant="outline" onClick={() => setPorEquipe(true)}>
            Quantidade por equipe
          </BotaoGrande>
        )}
      </div>
      <div className="flex items-center gap-3 border-t pt-4">
        <p className="min-w-0 flex-1">
          <span className="font-semibold">{regra}</span>
          <span className="block text-sm text-slate-600">{muda}</span>
        </p>
        {edita && (
          <Button variant="outline" className="h-12 shrink-0" onClick={() => setMudando(true)}>
            Mudar
          </Button>
        )}
      </div>
      {filtro && (
        <Lista
          empresaId={empresaId}
          dados={dados}
          itens={itens}
          setItens={setMudados}
          filtro={filtro}
          aoFechar={aoFechar}
          aoGravar={aoGravar}
        />
      )}
      {porEquipe && (
        <PorEquipe
          empresaId={empresaId}
          caminhoes={dados.caminhoes}
          itens={itens}
          aoFechar={() => setPorEquipe(false)}
          aoSalvar={setMudados}
        />
      )}
      {mudando && (
        <RegraDaFoto
          empresaId={empresaId}
          foto={dados.foto}
          aoFechar={() => setMudando(false)}
          aoSalvar={recarregar}
        />
      )}
    </div>
  );
}

// O que as partes da aba Caminhões usam igual: ler do banco, fazer uma ação, faixa, selo e fotos.
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  CircleDashed,
  Clock,
  ImageOff,
  Loader2,
  OctagonX,
} from "lucide-react";
import { resolveStorageUrl } from "@/api/sigoClient";
import ImgStorage from "@/components/ImgStorage";
import AnexoViewer from "@/components/shared/AnexoViewer";
import { Button } from "@/components/ui/button";
import SheetModal from "@/components/ui/sheet-modal";
import { criarCalma, criarDedo, criarPilha } from "@/lib/caminhoes/voltar";
import { cn } from "@/lib/utils";

/** Lê e guarda. A resposta que chega depois de outra leitura mais nova é jogada fora. */
export function useDados(ler, dependencias) {
  const pedido = useRef(0);
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState(null);
  const [carregando, setCarregando] = useState(true);
  const recarregar = useCallback(async () => {
    const meu = ++pedido.current;
    setCarregando(true);
    try {
      const novo = await ler();
      if (meu !== pedido.current) return;
      setDados(novo);
      setErro(null);
    } catch (e) {
      if (meu === pedido.current) setErro(e);
    } finally {
      if (meu === pedido.current) setCarregando(false);
    }
  }, dependencias);
  useEffect(() => {
    recarregar();
    return () => {
      pedido.current += 1;
    };
  }, [recarregar]);
  return { dados, erro, carregando, recarregar };
}

/** Uma ação por vez: enquanto uma roda, o botão espera. Devolve true quando deu certo. */
export function useAcao() {
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState(null);
  const fazer = async (acao) => {
    if (ocupado) return false;
    setOcupado(true);
    setErro(null);
    try {
      await acao();
      return true;
    } catch (e) {
      setErro(e?.message || "Não deu certo. Tente de novo.");
      return false;
    } finally {
      setOcupado(false);
    }
  };
  return { fazer, ocupado, erro };
}

const FAIXA = {
  erro: "border-red-200 bg-red-50 text-red-800",
  aviso: "border-amber-300 bg-amber-50 text-amber-900",
  certo: "border-emerald-200 bg-emerald-50 text-emerald-800",
};
export const Faixa = ({ tom = "aviso", children, className }) =>
  children ? (
    <div
      role={tom === "erro" ? "alert" : "status"}
      className={cn("rounded-lg border p-3 text-sm", FAIXA[tom], className)}
    >
      {children}
    </div>
  ) : null;

export const Carregando = ({ children = "Carregando..." }) => (
  <p className="flex items-center justify-center gap-2 py-10 text-sm text-slate-500">
    <Loader2 className="h-5 w-5 animate-spin" />
    {children}
  </p>
);

export const Vazio = ({ children }) => (
  <p className="rounded-lg border border-dashed p-6 text-center text-sm text-slate-500">
    {children}
  </p>
);

const SELO = {
  verde: ["bg-emerald-100 text-emerald-800", CheckCircle2],
  amarelo: ["bg-amber-100 text-amber-900", Clock],
  vermelho: ["bg-red-100 text-red-800", OctagonX],
  cinza: ["bg-slate-100 text-slate-600", CircleDashed],
};
/** Cor, ícone e palavra: quem não vê a cor lê a palavra. */
export function Selo({ cor, children, className }) {
  const [classe, Icone] = SELO[cor] ?? SELO.cinza;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold",
        classe,
        className
      )}
    >
      <Icone className="h-4 w-4 shrink-0" />
      {children}
    </span>
  );
}

/**
 * O CPF digitado no celular não é o do cadastro de quem fez. Nulo: a pessoa está sem CPF no cadastro.
 * `explica`: com o registro aberto, diz também de quem ele é. O painel não traz o `cpf_de`.
 */
export const CpfNaoConfere = ({ quem, explica }) =>
  quem.cpf_confere === false && (
    <>
      <Selo cor="amarelo">CPF não confere</Selo>
      {explica && (
        <span className="block">
          {quem.cpf_de
            ? `O CPF digitado é de ${quem.cpf_de}.`
            : "O CPF digitado não está no cadastro."}
        </span>
      )}
    </>
  );

/** A escada de mão com defeito sai do caminhão e fica guardada com quem cuida das ferramentas. */
export const ComOAlmoxarife = ({ p }) =>
  p.area === "escada_mao" && p.situacao !== "fechado" && <Selo cor="cinza">Com o almoxarife</Selo>;

function Audio({ arquivo }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    let vale = true;
    resolveStorageUrl(arquivo.ref).then((u) => vale && setUrl(u));
    return () => {
      vale = false;
    };
  }, [arquivo.ref]);
  return <audio controls src={url ?? undefined} className="h-12 w-full max-w-sm" />;
}

const nomeSimples = (a) => a.nome ?? "Foto";

/** As fotos e os áudios de um registro. `nomeDe(arquivo)` dá o nome de cada foto. */
export function Arquivos({ arquivos = [], nomeDe = nomeSimples }) {
  const [aberta, setAberta] = useState(null);
  const audios = arquivos.filter((a) => a.mime?.startsWith("audio/") && a.ref);
  const fotos = arquivos.filter((a) => !audios.includes(a));
  return (
    <div className="space-y-3">
      {audios.map((a) => (
        <Audio key={a.id} arquivo={a} />
      ))}
      {fotos.length > 0 && (
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {fotos.map((a) => (
            <li key={a.id}>
              <button
                type="button"
                disabled={!a.ref}
                onClick={() => setAberta(a)}
                className="block w-full overflow-hidden rounded-lg border bg-slate-50 text-left enabled:hover:border-slate-400"
              >
                <span className="flex aspect-square items-center justify-center">
                  {a.ref ? (
                    <ImgStorage
                      referencia={a.ref}
                      alt={nomeDe(a)}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <span className="p-2 text-center text-xs text-slate-500">
                      <ImageOff className="mx-auto mb-1 h-5 w-5" />
                      {a.motivo ?? "Ainda não chegou do celular"}
                    </span>
                  )}
                </span>
                <span className="block truncate px-2 py-1 text-xs text-slate-600">{nomeDe(a)}</span>
              </button>
              {a.repetida && (
                <p className="text-xs text-amber-800">Igual a uma foto de outro dia</p>
              )}
            </li>
          ))}
        </ul>
      )}
      <AnexoViewer
        anexo={aberta && { url: aberta.ref, nome: nomeDe(aberta), tipo: aberta.mime }}
        open={Boolean(aberta)}
        onOpenChange={(abrir) => !abrir && setAberta(null)}
      />
    </div>
  );
}

/** Botão grande do gestor, que também decide pelo celular. */
export const BotaoGrande = ({ className, ...resto }) => (
  <Button className={cn("h-12 text-base", className)} {...resto} />
);

let porNaPilha; // uma só para a página toda, como a calma e o dedo
const calma = criarCalma();
const dedo = criarDedo();
/** Em volta da tela: o toque que não vale não chega a botão nenhum, nem aos das folhas que abrem dela. */
export const soUmToque = {
  onClickCapture(e) {
    if (dedo.vale(e)) return;
    e.preventDefault();
    e.stopPropagation();
  },
  onPointerDownCapture: dedo.apertou,
  onPointerCancelCapture: dedo.rolou, // o celular cancela o toque que virou rolagem
  onWheelCapture: dedo.rolou,
  onKeyDownCapture: dedo.rolou,
};
/** Enquanto a folha está aberta, o botão de voltar do celular faz o mesmo que a seta dela. */
function useVoltarDoCelular(voltar) {
  const seta = useRef(voltar);
  useEffect(() => {
    seta.current = voltar;
  });
  useEffect(() => {
    porNaPilha ??= criarPilha(window);
    return porNaPilha(() => seta.current());
  }, []);
}

/**
 * A folha que cobre a tela. A seta fica no cabeçalho porque ele cobre o X da SheetModal, e no celular não há "fora" para
 * tocar. `rodape` fica preso embaixo.
 */
export function Folha({ titulo, detalhe, voltar, rodape, className, children }) {
  useVoltarDoCelular(voltar);
  // abriu, fechou ou trocou de título: a mesma folha com outro título é outra tela para quem está tocando
  useEffect(() => {
    calma.mudou();
    return calma.mudou;
  }, [titulo]);
  const fechar = () => calma.passou() && voltar();
  return (
    <SheetModal
      open
      className={className}
      onOpenChange={(abrir) => !abrir && fechar()}
      headerClassName="!px-4 !py-3"
      contentClassName="mx-auto w-full max-w-2xl space-y-5 !px-4"
      footer={rodape && <div className="mx-auto max-w-2xl space-y-3">{rodape}</div>}
      title={
        <span className="flex items-center gap-2 text-left">
          <Button
            variant="ghost"
            size="icon"
            aria-label="Voltar"
            className="h-12 w-12 shrink-0 [&_svg]:size-6"
            onClick={fechar}
          >
            <ArrowLeft />
          </Button>
          <span>
            {titulo}
            <span className="block text-sm font-normal text-slate-600">{detalhe}</span>
          </span>
        </span>
      }
    >
      {children}
    </SheetModal>
  );
}

export const Campo = ({ nome, children }) => (
  <label className="block space-y-1.5">
    <span className="font-medium">{nome}</span>
    {children}
  </label>
);

const MARCADA = {
  escura: "border-slate-900 bg-slate-900 text-white hover:bg-slate-900 hover:text-white",
  verde: "border-emerald-700 bg-emerald-700 text-white hover:bg-emerald-700 hover:text-white",
  vermelha: "border-red-700 bg-red-700 text-white hover:bg-red-700 hover:text-white",
};
/** Uma resposta para tocar. */
export const Opcao = ({ marcada, cor = "escura", className, children, ...resto }) => (
  <Button
    variant="outline"
    aria-pressed={marcada}
    className={cn(
      "h-auto min-h-14 flex-wrap gap-y-0 whitespace-normal px-2 text-base",
      marcada && MARCADA[cor],
      className
    )}
    {...resto}
  >
    {marcada && <Check />}
    {children}
  </Button>
);

/**
 * Para o botão que grava: não vale o segundo toque de quem tocou duas vezes para chegar nesta tela. Depois de gravar, a
 * lista muda, e a espera começa de novo.
 */
export const semToqueDobrado = (acao) => async () => {
  if (!calma.deuParaLer()) return;
  try {
    await acao();
  } finally {
    calma.mudou();
  }
};

/** O que falta, ou o que vai acontecer; e o botão que grava. */
export const Gravar = ({ falta, resumo, erro, ocupado, onClick, children, ...resto }) => (
  <div className="space-y-3">
    {falta ? (
      <p className="text-slate-600">{falta}</p>
    ) : (
      <Faixa className="text-base">{resumo}</Faixa>
    )}
    <Faixa tom="erro">{erro}</Faixa>
    <BotaoGrande
      className="w-full"
      disabled={ocupado || Boolean(falta)}
      onClick={semToqueDobrado(onClick)}
      {...resto}
    >
      {children}
    </BotaoGrande>
  </div>
);

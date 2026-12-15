/**
 * Select com BUSCA POR DIGITAÇÃO — substituto direto do `@/components/ui/select` (shadcn/Radix).
 *
 * Mesma API: para converter um filtro, troque só o import
 *   import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select-busca";
 * e mantenha o JSX como está (`<SelectItem value="...">Rótulo</SelectItem>`, `.map`, Fragment,
 * SelectGroup + SelectLabel).
 *
 * O que muda para quem usa: a lista abre num Popover com o campo "Buscar..." no topo (o foco vai
 * para ele); digitar filtra sem diferenciar maiúscula nem acento, Enter escolhe o primeiro, as setas
 * navegam e Esc fecha. Com o gatilho focado, digitar uma letra já abre a lista com a busca
 * preenchida. A lista é desenhada com o cmdk (`shouldFilter={false}`: o filtro é nosso, em
 * `@/lib/select-busca`), e o `value` interno de cada opção é `opcao-<n>`, nunca vazio (blinda o
 * crash do cmdk com value vazio/nulo).
 *
 * Suportado:
 *   Select          value, defaultValue, onValueChange, open, defaultOpen, onOpenChange, disabled,
 *                   name (+ form: vira <input type="hidden">), required (só aria-required)
 *   SelectTrigger   className, id, aria-*, title, disabled, onKeyDown/onClick... (vão para o <button>)
 *   SelectValue     placeholder, children (como no Radix: mostrados quando há valor), className
 *   SelectContent   className (já nasce com z-[9999]: funciona dentro de Dialog/Sheet), align,
 *                   side, sideOffset, alignOffset, avoidCollisions, collisionPadding, onEscapeKeyDown,
 *                   onCloseAutoFocus...; extras: placeholderBusca ("Buscar..."), textoVazio
 *   SelectItem      value (texto), disabled, className, textValue (texto usado na busca)
 *   SelectGroup + SelectLabel   o rótulo vira o título do grupo na lista
 *
 * NÃO suportado (diferenças do Radix):
 *   - `position="item-aligned"` (a lista abre sempre abaixo/acima do gatilho; `position` é ignorado);
 *   - `asChild` no SelectTrigger e no SelectValue; `dir`;
 *   - SelectSeparator e os botões de rolagem não desenham nada (os grupos já separam);
 *   - elementos soltos dentro do SelectContent que não são SelectItem (ex.: um <div> de título entre
 *     os itens) não aparecem: use SelectGroup + SelectLabel;
 *   - itens gerados dentro de um componente próprio (`<MinhasOpcoes />`) não são vistos: os
 *     SelectItem precisam estar escritos na árvore do Select (direto, `.map`, Fragment, grupo ou
 *     elemento HTML);
 *   - `required` não bloqueia o envio de <form> (o Radix usa um <select> nativo escondido);
 *   - misturar imports (Select daqui com SelectItem de "@/components/ui/select") não funciona;
 *   - a largura da lista fica fixa ao abrir (não pula enquanto se digita) e tem teto de 32rem ou
 *     do espaço até a borda da tela: rótulo maior que isso quebra linha (o Radix esticava a lista).
 */
import * as React from "react";
import { Command as CommandPrimitive } from "cmdk";
import { Check, ChevronDown } from "lucide-react";

import { cn } from "@/lib/utils";
import {
  acharItem,
  blocosPorGrupo,
  coletarItens,
  filtrarItens,
  mostraPlaceholder,
} from "@/lib/select-busca";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandList,
} from "@/components/ui/command";

const SelectBuscaContext = React.createContext(null);

function useSelectBusca(componente) {
  const contexto = React.useContext(SelectBuscaContext);
  if (!contexto) {
    throw new Error(`<${componente}> precisa estar dentro de <Select> (select-busca).`);
  }
  return contexto;
}

// Estado controlado/não controlado como o do Radix: avisa só quando o valor muda de fato.
function useEstadoControlavel(prop, padrao, aoMudar) {
  const [interno, setInterno] = React.useState(padrao);
  const controlado = prop !== undefined;
  const atual = controlado ? prop : interno;
  const definir = React.useCallback(
    (novo) => {
      if (Object.is(novo, atual)) return;
      if (!controlado) setInterno(novo);
      aoMudar?.(novo);
    },
    [atual, controlado, aoMudar]
  );
  return [atual, definir];
}

// Marcadores: não desenham nada sozinhos. O Select e o SelectContent leem as props deles na árvore
// (coletarItens) e desenham a lista com o cmdk.
function criarMarcador(nome) {
  const Marcador = React.forwardRef(() => null);
  Marcador.displayName = nome;
  return Marcador;
}

const SelectItem = criarMarcador("SelectItem");
const SelectGroup = criarMarcador("SelectGroup");
const SelectLabel = criarMarcador("SelectLabel");
const SelectSeparator = criarMarcador("SelectSeparator");
const SelectScrollUpButton = criarMarcador("SelectScrollUpButton");
const SelectScrollDownButton = criarMarcador("SelectScrollDownButton");

const TIPOS = { item: SelectItem, grupo: SelectGroup, rotulo: SelectLabel };

function Select({
  children,
  value: valueProp,
  defaultValue,
  onValueChange,
  open: openProp,
  defaultOpen = false,
  onOpenChange,
  disabled = false,
  required = false,
  name,
  form,
}) {
  const [value, setValue] = useEstadoControlavel(valueProp, defaultValue, onValueChange);
  const [open, setOpenBase] = useEstadoControlavel(openProp, defaultOpen, onOpenChange);
  // Letra digitada com o gatilho focado: abre a lista já com ela no campo de busca.
  const [buscaInicial, setBuscaInicial] = React.useState("");
  // Lido de TODOS os filhos (gatilho + conteúdo), para o gatilho mostrar o rótulo do item escolhido
  // mesmo com a lista fechada (ela só monta aberta).
  const itens = coletarItens(children, TIPOS);

  const setOpen = React.useCallback(
    (aberto) => {
      if (aberto && disabled) return;
      if (!aberto) setBuscaInicial("");
      setOpenBase(aberto);
    },
    [disabled, setOpenBase]
  );

  const abrirComBusca = React.useCallback(
    (texto) => {
      if (disabled) return;
      setBuscaInicial(texto);
      setOpenBase(true);
    },
    [disabled, setOpenBase]
  );

  const contexto = {
    value,
    setValue,
    open,
    setOpen,
    abrirComBusca,
    buscaInicial,
    disabled,
    required,
    itens,
  };

  return (
    <SelectBuscaContext.Provider value={contexto}>
      {/* modal: como o Select do Radix, trava a rolagem da página e o clique fora só fecha */}
      <Popover open={open} onOpenChange={setOpen} modal>
        {children}
      </Popover>
      {name ? (
        <input type="hidden" name={name} form={form} value={value ?? ""} disabled={disabled} />
      ) : null}
    </SelectBuscaContext.Provider>
  );
}
Select.displayName = "Select";

const SelectTrigger = React.forwardRef(
  ({ className, children, disabled, onKeyDown, ...props }, ref) => {
    const contexto = useSelectBusca("SelectTrigger");
    const desabilitado = contexto.disabled || Boolean(disabled);

    const aoTeclar = (event) => {
      onKeyDown?.(event);
      if (event.defaultPrevented || desabilitado) return;
      const comModificador = event.ctrlKey || event.altKey || event.metaKey;
      if (!comModificador && event.key.length === 1 && event.key !== " ") {
        event.preventDefault();
        contexto.abrirComBusca(event.key);
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        contexto.abrirComBusca("");
      }
    };

    return (
      <PopoverTrigger asChild>
        <button
          ref={ref}
          type="button"
          role="combobox"
          aria-expanded={contexto.open}
          aria-haspopup="listbox"
          aria-autocomplete="none"
          aria-required={contexto.required || undefined}
          disabled={desabilitado}
          data-disabled={desabilitado ? "" : undefined}
          data-placeholder={mostraPlaceholder(contexto.value) ? "" : undefined}
          className={cn(
            "flex h-9 w-full items-center justify-between whitespace-nowrap rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm ring-offset-background data-[placeholder]:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-50 [&>span]:line-clamp-1",
            className
          )}
          {...props}
          onKeyDown={aoTeclar}
        >
          {children}
          <ChevronDown className="h-4 w-4 opacity-50" aria-hidden="true" />
        </button>
      </PopoverTrigger>
    );
  }
);
SelectTrigger.displayName = "SelectTrigger";

const SelectValue = React.forwardRef(
  ({ placeholder = "", children, className, style, ...props }, ref) => {
    const contexto = useSelectBusca("SelectValue");
    let conteudo = null;
    if (mostraPlaceholder(contexto.value)) conteudo = placeholder;
    else if (children !== undefined) conteudo = children;
    else conteudo = acharItem(contexto.itens, contexto.value)?.label ?? null;
    return (
      <span ref={ref} className={className} {...props} style={{ ...style, pointerEvents: "none" }}>
        {conteudo}
      </span>
    );
  }
);
SelectValue.displayName = "SelectValue";

const chaveDoItem = (item) => `opcao-${item.indice}`;

// Só monta com a lista aberta (filho do PopoverContent): a busca nasce limpa a cada abertura.
// `posicionada` vem do onPlaced do Radix (ver SelectContent).
function ListaComBusca({ itens, inputRef, placeholderBusca, textoVazio, posicionada }) {
  const contexto = useSelectBusca("SelectContent");
  const [busca, setBusca] = React.useState(contexto.buscaInicial);
  const visiveis = React.useMemo(() => filtrarItens(itens, busca), [itens, busca]);
  const blocos = React.useMemo(() => blocosPorGrupo(visiveis), [visiveis]);
  const temValor = !mostraPlaceholder(contexto.value);
  const valorAtual = temValor ? String(contexto.value) : null;
  const selecionado = temValor ? acharItem(itens, contexto.value) : null;
  // Opção destacada no cmdk: abre no item escolhido (Enter mantém); digitando, o cmdk passa a
  // destacar o 1º resultado.
  const [ativo, setAtivo] = React.useState(() =>
    selecionado && !contexto.buscaInicial ? chaveDoItem(selecionado) : ""
  );
  const raizRef = React.useRef(null);
  const listaRef = React.useRef(null);
  const selecionadoRef = React.useRef(null);

  React.useLayoutEffect(() => {
    // Só mede DEPOIS de o Radix posicionar a lista: antes disso as variáveis
    // --radix-popover-trigger-width e --radix-popover-content-available-width ainda não existem
    // (o floating-ui calcula de forma assíncrona), o teto max-w do SelectContent não vale e a
    // medida seria a largura natural do rótulo mais longo; travada como mínimo, ela passava do
    // teto e o overflow-hidden cortava o fim do texto e o ✓ de todos os itens.
    if (!posicionada) return;
    const raiz = raizRef.current;
    if (raiz && !raiz.style.minWidth) {
      // A largura da abertura vira o mínimo: a caixa não encolhe nem pula enquanto se digita.
      // getComputedStyle dá a largura com fração (offsetWidth arredonda e pode passar 0,5 px) e
      // ignora o zoom da animação de entrada. O min() com o espaço disponível mantém a trava
      // dentro da tela se ela encolher com a lista aberta (celular girando, janela redimensionada).
      const largura = parseFloat(window.getComputedStyle(raiz).width) || raiz.offsetWidth;
      // a raiz fica dentro da borda do PopoverContent: o espaço dela é o disponível menos a borda
      const borda = Math.max(0, (raiz.parentElement?.offsetWidth ?? 0) - raiz.offsetWidth);
      const disponivel = `var(--radix-popover-content-available-width, ${largura + borda}px)`;
      raiz.style.minWidth = `min(${largura}px, calc(${disponivel} - ${borda}px))`;
    }
    // Abre com o item escolhido à vista, rolando só a lista (scrollIntoView poderia rolar a página).
    // Também depois de posicionar: com a largura final, um rótulo longo pode quebrar em 2 linhas.
    const lista = listaRef.current;
    const alvo = selecionadoRef.current;
    if (!lista || !alvo) return;
    const deslocamento = alvo.getBoundingClientRect().top - lista.getBoundingClientRect().top;
    lista.scrollTop += deslocamento - (lista.clientHeight - alvo.offsetHeight) / 2;
  }, [posicionada]);

  const escolher = (item) => {
    contexto.setValue(item.value);
    contexto.setOpen(false);
  };

  return (
    <Command ref={raizRef} shouldFilter={false} value={ativo} onValueChange={setAtivo}>
      <CommandInput
        ref={inputRef}
        placeholder={placeholderBusca}
        value={busca}
        onValueChange={setBusca}
      />
      <CommandList ref={listaRef}>
        <CommandEmpty>{textoVazio}</CommandEmpty>
        {blocos.map((bloco) => (
          <CommandGroup key={bloco.chave} heading={bloco.rotulo ?? undefined}>
            {bloco.itens.map((item) => (
              <CommandPrimitive.Item
                key={chaveDoItem(item)}
                ref={item === selecionado ? selecionadoRef : undefined}
                value={chaveDoItem(item)}
                disabled={item.disabled}
                onSelect={() => escolher(item)}
                className={cn(
                  "relative flex w-full cursor-default select-none items-center rounded-sm py-1.5 pl-2 pr-8 text-sm outline-none data-[disabled=true]:pointer-events-none data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground data-[disabled=true]:opacity-50",
                  item.className
                )}
              >
                <span className="absolute right-2 flex h-3.5 w-3.5 items-center justify-center">
                  {item.value === valorAtual ? <Check className="h-4 w-4" /> : null}
                </span>
                <span>{item.label}</span>
              </CommandPrimitive.Item>
            ))}
          </CommandGroup>
        ))}
      </CommandList>
    </Command>
  );
}

const SelectContent = React.forwardRef(
  (
    {
      className,
      children,
      position: _position,
      placeholderBusca = "Buscar...",
      textoVazio = "Nenhum resultado",
      align = "start",
      sideOffset = 4,
      onOpenAutoFocus,
      onPlaced,
      ...props
    },
    ref
  ) => {
    const contexto = useSelectBusca("SelectContent");
    // Lê os itens dos próprios filhos: vale também quando o SelectContent vem de outro componente.
    const itens = coletarItens(children, TIPOS);
    const inputRef = React.useRef(null);
    // O Radix avisa (onPlaced) quando a lista já tem posição e largura máxima calculadas; é só
    // então que a ListaComBusca mede a largura. Fechou: a próxima abertura espera de novo.
    const [posicionada, setPosicionada] = React.useState(false);
    if (!contexto.open && posicionada) setPosicionada(false);
    const aoPosicionar = () => {
      onPlaced?.();
      setPosicionada(true);
    };

    const focarBusca = (event) => {
      onOpenAutoFocus?.(event);
      if (event.defaultPrevented) return;
      event.preventDefault();
      const input = inputRef.current;
      if (!input) return;
      input.focus();
      const fim = input.value.length;
      input.setSelectionRange(fim, fim);
    };

    return (
      <PopoverContent
        ref={ref}
        align={align}
        sideOffset={sideOffset}
        onOpenAutoFocus={focarBusca}
        onPlaced={aoPosicionar}
        className={cn(
          "z-[9999] w-auto min-w-[max(8rem,var(--radix-popover-trigger-width))] max-w-[min(32rem,var(--radix-popover-content-available-width))] overflow-hidden p-0",
          className
        )}
        {...props}
      >
        <ListaComBusca
          itens={itens}
          inputRef={inputRef}
          placeholderBusca={placeholderBusca}
          textoVazio={textoVazio}
          posicionada={posicionada}
        />
      </PopoverContent>
    );
  }
);
SelectContent.displayName = "SelectContent";

export {
  Select,
  SelectGroup,
  SelectValue,
  SelectTrigger,
  SelectContent,
  SelectLabel,
  SelectItem,
  SelectSeparator,
  SelectScrollUpButton,
  SelectScrollDownButton,
};

/**
 * Núcleo PURO do seletor com busca por digitação (`@/components/ui/select-busca`).
 *
 * O componente tem a mesma API do Select do shadcn (`<SelectItem value>Rótulo</SelectItem>`), mas
 * desenha a lista com o cmdk. Para isso ele precisa LER a árvore de elementos que a tela escreveu
 * (sem renderizar nada): achar os SelectItem, o texto de cada um (para a busca) e o rótulo do item
 * escolhido (para o gatilho, mesmo com a lista fechada). Esta lib faz essa leitura e o filtro, e
 * roda no Vitest em ambiente node, sem DOM.
 *
 * Limite conhecido: a leitura só enxerga o que está ESCRITO na árvore. Um componente próprio que
 * gera os itens por dentro (`<MinhasOpcoes />` devolvendo SelectItem) não é aberto, e um
 * componente sem filhos (ícone) não tem texto.
 */
import { isValidElement } from "react";
import { matchBusca, normalizarTexto } from "./busca";

function ehIteravel(no) {
  return no != null && typeof no === "object" && typeof no[Symbol.iterator] === "function";
}

function textoBruto(no) {
  if (no == null || typeof no === "boolean") return "";
  if (typeof no === "string") return no;
  if (typeof no === "number" || typeof no === "bigint") return String(no);
  if (isValidElement(no)) return textoBruto(no.props?.children);
  if (!ehIteravel(no)) return "";
  let texto = "";
  let anteriorEraElemento = false;
  for (const filho of no) {
    const parte = textoBruto(filho);
    if (!parte) continue;
    // "A" + "B" vira "AB" (é o mesmo texto quebrado pelo JSX), mas <b>A</b><i>B</i> vira "A B":
    // cada elemento costuma ser uma "palavra" visual separada (avatar + e-mail, placa + modelo).
    const ehElemento = isValidElement(filho) || Array.isArray(filho);
    if (texto && (ehElemento || anteriorEraElemento)) texto += " ";
    texto += parte;
    anteriorEraElemento = ehElemento;
  }
  return texto;
}

/**
 * Texto visível de um nó React (string, número, array, Fragment, elementos aninhados), com os
 * espaços normalizados. Componentes sem filhos (ícones) não contam.
 */
export function textoDoNo(no) {
  return textoBruto(no).replace(/\s+/g, " ").trim();
}

function montarItem(props, grupo, indice) {
  const value = props.value == null ? "" : String(props.value);
  const textValue = typeof props.textValue === "string" ? props.textValue.trim() : "";
  return {
    value,
    label: props.children ?? null,
    // textValue é a prop do Radix para o texto de busca; sem texto nenhum, busca pelo value.
    texto: textValue || textoDoNo(props.children) || value,
    disabled: Boolean(props.disabled),
    className: props.className,
    grupo,
    indice,
  };
}

/**
 * Percorre a árvore de elementos e devolve os itens, na ordem em que aparecem:
 * `[{ value, label, texto, disabled, className, grupo, indice }]`.
 *
 * `tipos = { item, grupo, rotulo }` são os componentes que marcam SelectItem, SelectGroup e
 * SelectLabel (comparados por identidade). Desce por arrays (`.map`), Fragment, elementos HTML e
 * qualquer elemento com `props.children` (SelectContent, SelectTrigger...), mas não entra nos
 * filhos de um item. `grupo` é `null` ou `{ id, rotulo }` (o mesmo objeto para os itens do grupo).
 */
export function coletarItens(children, tipos = {}) {
  const itens = [];
  if (!tipos || !tipos.item) return itens;
  let proximoGrupo = 0;

  const visitar = (no, grupo) => {
    if (no == null || typeof no !== "object") return;
    if (!isValidElement(no)) {
      if (ehIteravel(no)) for (const filho of no) visitar(filho, grupo);
      return;
    }
    const props = no.props || {};
    if (no.type === tipos.item) {
      itens.push(montarItem(props, grupo, itens.length));
      return;
    }
    if (tipos.rotulo && no.type === tipos.rotulo) {
      if (grupo && grupo.rotulo == null) grupo.rotulo = props.children ?? null;
      return;
    }
    if (tipos.grupo && no.type === tipos.grupo) {
      visitar(props.children, { id: proximoGrupo++, rotulo: null });
      return;
    }
    visitar(props.children, grupo);
  };

  visitar(children, null);
  return itens;
}

/**
 * Filtra pelo texto digitado sem diferenciar maiúscula nem acento; vários termos valem em
 * qualquer ordem (todos precisam aparecer). Busca vazia devolve a própria lista.
 */
export function filtrarItens(itens, busca) {
  const termos = normalizarTexto(busca).split(/\s+/).filter(Boolean);
  if (termos.length === 0) return itens;
  return itens.filter((item) => matchBusca(busca, item.texto));
}

/** Primeiro item com o `value` pedido (comparado como texto), ou `null`. */
export function acharItem(itens, value) {
  if (value == null) return null;
  const alvo = String(value);
  return itens.find((item) => item.value === alvo) ?? null;
}

/** Mesma regra do Radix Select: placeholder só com value `""` ou `undefined`. */
export function mostraPlaceholder(value) {
  return value === "" || value === undefined;
}

/**
 * Junta itens consecutivos do mesmo grupo em blocos `{ chave, grupo, rotulo, itens }`, na ordem
 * original. A chave é estável enquanto o grupo existir (`grupo-<id>`; itens soltos: `solto-<n>`).
 */
export function blocosPorGrupo(itens) {
  const blocos = [];
  const vistos = new Map();
  let soltos = 0;
  for (const item of itens) {
    const grupo = item.grupo ?? null;
    const ultimo = blocos[blocos.length - 1];
    if (ultimo && ultimo.grupo === grupo) {
      ultimo.itens.push(item);
      continue;
    }
    let chave = `solto-${soltos}`;
    if (grupo) {
      const vezes = vistos.get(grupo) ?? 0;
      vistos.set(grupo, vezes + 1);
      chave = vezes === 0 ? `grupo-${grupo.id}` : `grupo-${grupo.id}-${vezes}`;
    } else {
      soltos += 1;
    }
    blocos.push({ chave, grupo, rotulo: grupo ? (grupo.rotulo ?? null) : null, itens: [item] });
  }
  return blocos;
}

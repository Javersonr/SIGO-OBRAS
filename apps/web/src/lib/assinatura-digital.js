/**
 * Assinatura digital A1 — onde fica a assinatura de cada pessoa no PDF (spec 2026-12-15 §3).
 * Módulo PURO (sem React, sem pdf.js, sem banco).
 *
 * Os PDFs gerados pelo SIGO e pelo Claude trazem o bloco: traço centralizado e, embaixo, o NOME de
 * quem assina, o cargo e "CPF: …". A regra:
 *   - os pedaços de texto de cada página viram linhas (mesmo y) e as linhas viram trechos (quebra
 *     quando o espaço entre pedaços passa de 2× a altura da letra) — dois blocos lado a lado são
 *     dois trechos;
 *   - compara sem acento, sem diferença de maiúsculas e com espaços normalizados;
 *   - trecho com o nome: contém o nome do titular e tem no máximo 12 caracteres a mais que ele (o
 *     nome dentro de um parágrafo não conta); vale o ÚLTIMO do documento;
 *   - sem o nome, vale o trecho curto (até 30 caracteres) com os 11 dígitos do CPF, e o carimbo sobe
 *     duas linhas (o CPF fica duas linhas abaixo do nome);
 *   - o carimbo (190 × 44 pt) fica centralizado no trecho, com a base 1,6× a altura da letra acima
 *     da linha do nome (logo acima do traço), sempre dentro da página;
 *   - blocos lado a lado (três assinantes numa linha): os carimbos estreitam até 140 pt para não
 *     se cobrirem; o que ainda cruzar, o servidor afasta.
 * Coordenadas em pontos no espaço da página do PDF (origem embaixo à esquerda), como o pdf.js dá.
 */

export const LARGURA_CARIMBO = 190;
export const ALTURA_CARIMBO = 44;
const FOLGA_NOME = 12;
const MAX_TRECHO_CPF = 30;
const MARGEM = 4;
/** Largura mínima do carimbo: a linha fixa mais larga ("Documento assinado digitalmente") cabe. */
export const LARGURA_MINIMA_CARIMBO = 140;

/** Sem acento, maiúsculas, só letras/números separados por um espaço. */
export function normalizarTexto(s) {
  return String(s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .trim();
}

const digitos = (s) => String(s ?? "").replace(/\D/g, "");

/**
 * Itens de texto de UMA página ({ texto, x, y, largura, altura }) → trechos
 * ({ texto, x0, x1, y, altura }), na ordem de leitura (de cima para baixo, da esquerda para a direita).
 */
export function trechosDaPagina(itens) {
  const validos = (itens ?? [])
    .filter(
      (i) => i && String(i.texto ?? "").trim() && Number.isFinite(i.x) && Number.isFinite(i.y)
    )
    .map((i) => ({
      texto: String(i.texto),
      x: i.x,
      y: i.y,
      largura: Number.isFinite(i.largura) && i.largura > 0 ? i.largura : 0,
      altura: Number.isFinite(i.altura) && i.altura > 0 ? i.altura : 10,
    }))
    .sort((a, b) => b.y - a.y || a.x - b.x);

  const linhas = [];
  for (const it of validos) {
    const linha = linhas.find((l) => Math.abs(l.y - it.y) <= Math.max(1.5, 0.35 * it.altura));
    if (linha) linha.itens.push(it);
    else linhas.push({ y: it.y, itens: [it] });
  }

  const trechos = [];
  for (const l of linhas.sort((a, b) => b.y - a.y)) {
    const itensLinha = l.itens.sort((a, b) => a.x - b.x);
    let atual = null;
    for (const it of itensLinha) {
      const fim = it.x + it.largura;
      if (atual && it.x - atual.x1 <= Math.max(12, 2 * it.altura)) {
        const junto = it.x - atual.x1 <= 0.15 * it.altura;
        atual.texto += (junto ? "" : " ") + it.texto;
        atual.x1 = Math.max(atual.x1, fim);
        atual.altura = Math.max(atual.altura, it.altura);
      } else {
        atual = { texto: it.texto, x0: it.x, x1: fim, y: l.y, altura: it.altura };
        trechos.push(atual);
      }
    }
  }
  return trechos;
}

/** Retângulo [x1, y1, x2, y2] do carimbo dentro da caixa da página. */
export function retanguloDoCarimbo(centroX, base, pagina, larguraPedida = LARGURA_CARIMBO) {
  const x0 = pagina.x0 ?? 0;
  const y0 = pagina.y0 ?? 0;
  const largura = Math.min(larguraPedida, pagina.largura - 2 * MARGEM);
  const altura = Math.min(ALTURA_CARIMBO, pagina.altura - 2 * MARGEM);
  let x1 = centroX - largura / 2;
  let y1 = base;
  x1 = Math.min(Math.max(x1, x0 + MARGEM), x0 + pagina.largura - MARGEM - largura);
  y1 = Math.min(Math.max(y1, y0 + MARGEM), y0 + pagina.altura - MARGEM - altura);
  const r = (n) => Math.round(n * 100) / 100;
  return [r(x1), r(y1), r(x1 + largura), r(y1 + altura)];
}

/**
 * Para cada certificado ({ id, titular_nome, titular_cpf }), onde assinar:
 * { [id]: { pagina, rect, por: "nome" | "cpf" } | null }.
 * `paginas`: [{ numero, x0, y0, largura, altura, itens }].
 */
export function localizarAssinaturas(paginas, certificados) {
  const todos = [];
  for (const p of paginas ?? []) {
    for (const t of trechosDaPagina(p.itens)) todos.push({ ...t, pagina: p });
  }
  // ordem de leitura do documento: página e, dentro dela, de cima para baixo
  const ultimo = (lista) =>
    lista.reduce(
      (m, t) =>
        !m ||
        t.pagina.numero > m.pagina.numero ||
        (t.pagina.numero === m.pagina.numero && t.y <= m.y)
          ? t
          : m,
      null
    );

  const resultado = {};
  for (const c of certificados ?? []) {
    const nome = normalizarTexto(c.titular_nome);
    const cpf = digitos(c.titular_cpf);
    let achado = null;
    if (nome) {
      const porNome = todos.filter((t) => {
        const n = normalizarTexto(t.texto);
        return n.includes(nome) && n.length <= nome.length + FOLGA_NOME;
      });
      const t = ultimo(porNome);
      if (t) {
        achado = {
          pagina: t.pagina.numero,
          rect: retanguloDoCarimbo((t.x0 + t.x1) / 2, t.y + 1.6 * t.altura, t.pagina),
          por: "nome",
          centro: (t.x0 + t.x1) / 2,
          base: t.y + 1.6 * t.altura,
          paginaLida: t.pagina,
        };
      }
    }
    if (!achado && cpf.length === 11) {
      const porCpf = todos.filter(
        (t) => t.texto.trim().length <= MAX_TRECHO_CPF && digitos(t.texto).includes(cpf)
      );
      const t = ultimo(porCpf);
      if (t) {
        achado = {
          pagina: t.pagina.numero,
          rect: retanguloDoCarimbo((t.x0 + t.x1) / 2, t.y + 4.6 * t.altura, t.pagina),
          por: "cpf",
          centro: (t.x0 + t.x1) / 2,
          base: t.y + 4.6 * t.altura,
          paginaLida: t.pagina,
        };
      }
    }
    resultado[c.id] = achado;
  }
  estreitarVizinhos(Object.values(resultado).filter(Boolean));
  // só o que a janela e o servidor usam
  for (const id of Object.keys(resultado)) {
    const a = resultado[id];
    if (a) resultado[id] = { pagina: a.pagina, rect: a.rect, por: a.por };
  }
  return resultado;
}

const cruza = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

/**
 * Carimbos de blocos diferentes que se cobrem na mesma página (blocos lado a lado): cada um
 * estreita até a distância ao centro do vizinho, com folga, sem passar de 140 pt.
 */
function estreitarVizinhos(achados) {
  const larguras = achados.map((a) => {
    let largura = LARGURA_CARIMBO;
    for (const b of achados) {
      if (b === a || b.pagina !== a.pagina || !cruza(a.rect, b.rect)) continue;
      const distancia = Math.abs(a.centro - b.centro);
      if (distancia < 1) continue; // o mesmo bloco: a janela não marca os dois; o servidor afasta
      largura = Math.min(largura, Math.max(LARGURA_MINIMA_CARIMBO, distancia - 6));
    }
    return largura;
  });
  achados.forEach((a, i) => {
    if (larguras[i] < LARGURA_CARIMBO) {
      a.rect = retanguloDoCarimbo(a.centro, a.base, a.paginaLida, larguras[i]);
    }
  });
}

/** A linha da aba Arquivos é um PDF que dá para assinar (guardado no SIGO, não link)? */
export function podeAssinarDigital(arq) {
  if (!arq || arq.tipo === "link") return false;
  const nome = String(arq.nome ?? "");
  const url = String(arq.url ?? "");
  if (/^https?:/i.test(url) && !url.includes("/storage/v1/object/")) return false;
  return /\.pdf$/i.test(nome) || /\.pdf$/i.test(url) || /pdf/i.test(String(arq.tipo ?? ""));
}

/**
 * Linhas da janela "Assinar digitalmente": cada certificado com o que dá para fazer.
 * estado: "achado" (marcado), "nao_achado" (desmarcado; assina no fim da última página),
 * "sem_autorizacao", "vencido". Dois certificados no MESMO bloco (o e-CPF e o e-CNPJ da mesma
 * pessoa): só o primeiro vem marcado.
 */
export function linhasDaJanela(certificados, achados) {
  const blocosMarcados = new Set();
  return (certificados ?? []).map((c) => {
    const achado = achados?.[c.id] ?? null;
    let estado;
    if (c.situacao === "vencido" || c.situacao === "ainda_nao_valido") estado = "vencido";
    else if (!c.posso_usar) estado = "sem_autorizacao";
    else estado = achado ? "achado" : "nao_achado";
    let marcadoInicial = estado === "achado";
    if (marcadoInicial) {
      const bloco = `${achado.pagina}:${achado.rect.join(",")}`;
      if (blocosMarcados.has(bloco)) marcadoInicial = false;
      else blocosMarcados.add(bloco);
    }
    return { certificado: c, achado, estado, marcadoInicial };
  });
}

/** As assinaturas marcadas, na ordem da janela: [{ certificado_id, pagina, rect }]. */
export function assinaturasMarcadas(linhas, marcados) {
  return (linhas ?? [])
    .filter(
      (l) =>
        marcados?.has?.(l.certificado.id) && (l.estado === "achado" || l.estado === "nao_achado")
    )
    .map((l) => ({
      certificado_id: l.certificado.id,
      pagina: l.achado ? l.achado.pagina : null,
      rect: l.achado ? l.achado.rect : null,
    }));
}

/**
 * Pedido da ação "assinar" para UMA assinatura (o servidor assina uma por pedido); `sha256` é o do
 * PDF que a janela leu (ou o que o pedido anterior devolveu).
 */
export function pedidoDeAssinatura(arquivoId, sha256, assinatura) {
  return { acao: "assinar", arquivo_id: arquivoId, sha256, assinaturas: [assinatura] };
}

/** Selo da validade no cartão de certificados: { texto, cor }. */
export function seloDaValidade(c) {
  const data = c?.valido_ate
    ? new Date(c.valido_ate).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })
    : "—";
  if (c?.situacao === "vencido") return { texto: `vencido em ${data}`, cor: "red" };
  if (c?.situacao === "ainda_nao_valido") return { texto: "ainda não vale", cor: "red" };
  if (c?.situacao === "vence_logo") {
    const d = Math.max(0, Number(c.dias_para_vencer) || 0);
    return {
      texto: d === 0 ? "vence hoje" : `vence em ${d} dia${d === 1 ? "" : "s"}`,
      cor: "amber",
    };
  }
  return { texto: `válido até ${data}`, cor: "green" };
}

export const PAPEIS_ASSINATURA = [
  { valor: "representante_legal", rotulo: "Representante legal" },
  { valor: "socio", rotulo: "Sócio" },
  { valor: "responsavel_tecnico", rotulo: "Engenheiro / Responsável técnico" },
  { valor: "outro", rotulo: "Outro" },
];

/** Confere o arquivo do certificado antes de enviar: { ok } ou { ok: false, erro }. */
export function validarArquivoCertificado(file) {
  if (!file) return { ok: false, erro: "Escolha o arquivo do certificado (.pfx ou .p12)" };
  if (!/\.(pfx|p12)$/i.test(String(file.name ?? ""))) {
    return { ok: false, erro: "O certificado A1 é um arquivo .pfx ou .p12" };
  }
  if (!(file.size > 0)) return { ok: false, erro: "O arquivo está vazio" };
  if (file.size > 100 * 1024) return { ok: false, erro: "O arquivo passa de 100 KB" };
  return { ok: true };
}

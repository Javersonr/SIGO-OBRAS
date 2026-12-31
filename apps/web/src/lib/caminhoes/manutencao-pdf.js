// Os papéis da manutenção: a lista do envio, que o fornecedor confere e assina, e a de tudo o que um caminhão tem para
// resolver, que é de uso da casa. As medidas são as do modelo aprovado pelo escritório.
import { normalizarTexto } from "@/lib/busca";
import { MSG_SEM_BIBLIOTECA_PDF } from "@/lib/certificado-ead-falhas";
import { textoParaPdf } from "@/lib/ead-projeto-pdf";
import { formatarDataBR } from "@/lib/financeiro-utils";
import { formatNumber } from "@/lib/formatters";
import { logoParaPdf } from "@/lib/pdf-empresa";
import { formatarTelefone } from "@/lib/telefone";
import { faltaDasOutras, seloDe } from "./decisao";
import { semAcento } from "./ferramentas";
import {
  arrumarCnpj,
  ENVIOS,
  linhasDoEnvio,
  nomeDoCaminhao,
  prazoDoEnvio,
  quantasVao,
  separarFerramentas,
} from "./manutencao";
import { doSistema, textoAoLadoDoNome } from "./semaforo";

const MM = 0.3528; // um ponto de letra, em mm
const PRETO = [17, 19, 23];
const CINZA = [91, 100, 112];
const CLARO = [238, 240, 243];
const GRADE = [197, 202, 210];
const BRANCO = [255, 255, 255];
// a folha A4, em mm
const X0 = 14;
const X1 = 196;
const TOPO = 10;
const SUBTITULO = 37;
const FIM = 287;
const LOGO = { largura: 42, altura: 12 };
const FOLGA = 1.6; // da borda da casa ao texto
const PASSO = 3.9; // de uma linha à outra, na mesma casa
const CABECA = 7;
const FAIXA = 6;

// ─── As colunas ─────────────────────────────────────────────────────────────
// [nome, largura, o que vai nela, como]. As larguras somam 182. Sem o terceiro, a casa é para escrever à mão.
// `menor`: até quanto a letra encolhe para caber numa linha só. O número de série não encolhe: é o que se confere com a
// peça na mão.

const N = ["Nº", 8, (l) => l.n];
const nome = (rotulo, largura) => [rotulo, largura, (l) => l.nome, { peso: "bold" }];
const quantas = (rotulo) => [rotulo, 16, (l) => l.quantas, { letra: 11, peso: "bold" }];
const serie = (rotulo, largura) => [rotulo, largura, (l) => l.serie, { menor: 1 }];
const texto = (rotulo, largura) => [rotulo, largura, (l) => l.texto];
const situacao = (rotulo) => [rotulo, 37, (l) => l.situacao];
const observacao = (largura, texto = (l) => l.aviso) => [
  "Observação",
  largura,
  texto,
  { letra: 8 },
];
/** A que foi pela lista de vencimentos leva o número do laudo antigo; sem número de série, ele já está ao lado dela. */
const laudoAntigo = ({ cadastro_id, motivo, serie }) =>
  cadastro_id && motivo !== serie ? motivo : null;
const CONFERIDO = ["Conferido", 18];
const FEITO = ["Feito", 15];

const COLUNAS = {
  laboratorio: [
    N,
    nome("Ferramenta", 50),
    quantas("Quantas"),
    serie("Nº de série no cadastro", 42),
    ["Vence em", 20, (l) => l.vence],
    CONFERIDO,
    observacao(28, (l) => l.aviso ?? laudoAntigo(l)),
  ],
  conserto: [
    N,
    nome("Ferramenta", 46),
    quantas("Quantas"),
    ["Motivo", 40, (l) => l.motivo],
    serie("Nº de série", 32),
    CONFERIDO,
    observacao(22),
  ],
  oficina: [
    N,
    nome("O que fazer", 48),
    ["Por quê", 42, (l) => l.porque],
    ["O que foi feito e peças", 50],
    ["Valor", 19],
    FEITO,
  ],
  defeitos: [N, nome("Defeito", 52), texto("O que disseram", 70), situacao("Situação"), FEITO],
  documentos: [N, nome("Qual", 52), texto("Como está", 70), situacao("Situação"), FEITO],
  ferramentas: [N, nome("Ferramenta", 52), quantas("Quantas"), texto("O que disseram", 91), FEITO],
  falta: [N, nome("Ferramenta", 52), quantas("Faltam"), texto("O que disseram", 91), FEITO],
  fora: [N, nome("O que", 52), quantas("Quantas"), texto("Com quem", 69), situacao("Quando volta")],
};

// ─── O desenho, um só para os dois papéis ───────────────────────────────────

const somar = (linhas, medida) => linhas.reduce((soma, linha) => soma + medida(linha), 0);

function desenhar(doc, papel, empresa, logo) {
  const { fecho } = papel;
  let y;

  const fonte = (letra, cor = PRETO, peso = "normal") => {
    doc.setFont("helvetica", peso);
    doc.setFontSize(letra);
    doc.setTextColor(...cor);
  };
  const risco = (de, alto, ate, base, cor = CINZA, grossura = 0.18) => {
    doc.setDrawColor(...cor);
    doc.setLineWidth(grossura);
    doc.line(de, alto, ate, base);
  };
  const fundo = (alto, cor) => {
    doc.setFillColor(...cor); // o texto usa a mesma tinta: tem de repetir antes de cada faixa
    doc.rect(X0, y, X1 - X0, alto, "F");
  };
  /** Diminui a letra até o texto caber numa linha, sem passar da menor. */
  const encolher = (limpo, largo, menor) => {
    while (doc.getTextWidth(limpo) > largo && doc.getFontSize() > menor)
      doc.setFontSize(doc.getFontSize() - 0.25);
  };
  /** Numa linha só ou, se nem com a letra menor couber, em até `linhas`, a última em `base`. O que sobra é cortado. */
  const escrever = (valor, x, base, largo, linhas = 1) => {
    const limpo = textoParaPdf(valor);
    encolher(limpo, largo, doc.getFontSize() * 0.75);
    const textos = doc.splitTextToSize(limpo, largo).slice(0, linhas);
    const passo = 3.1;
    doc.text(textos, x, base - (textos.length - 1) * passo, {
      lineHeightFactor: passo / (doc.getFontSize() * MM),
    });
  };

  /** A logo na proporção dela. Devolve onde começa o que vai ao lado. */
  const porLogo = () => {
    if (!logo) return X0;
    const escala = Math.min(LOGO.largura / logo.w, LOGO.altura / logo.h);
    const [largura, altura] = [logo.w * escala, logo.h * escala];
    const alto = TOPO + (LOGO.altura - altura) / 2;
    try {
      doc.addImage(logo.dataUrl, "PNG", X0, alto, largura, altura, "logo", "FAST");
      return X0 + largura + 4;
    } catch {
      return X0; // formato que o PDF não aceita: o papel sai sem ela
    }
  };
  /** O rótulo, e embaixo a linha com o valor. Sem valor, fica para escrever à mão. */
  const campo = ([rotulo, onde, largura, valor]) => {
    fonte(8.5, CINZA);
    doc.text(rotulo, X0 + onde, y);
    risco(X0 + onde, y + 7.5, X0 + onde + largura, y + 7.5);
    fonte(10.5, PRETO, "bold");
    escrever(valor, X0 + onde, y + 6.2, largura, 2);
  };
  const abrirFolha = (primeira) => {
    if (!primeira) doc.addPage();
    fonte(13, PRETO, "bold");
    doc.text(papel.canto, X1, TOPO + 5.5, { align: "right" });
    const ate = X1 - doc.getTextWidth(papel.canto) - 6;
    const x = porLogo();
    const dona = empresa.razao_social || empresa.nome_fantasia || empresa.nome;
    const dados = [
      empresa.cnpj && `CNPJ ${arrumarCnpj(empresa.cnpj)}`,
      formatarTelefone(empresa.telefone),
    ];
    fonte(11, PRETO, "bold");
    escrever(dona, x, TOPO + 5.5, ate - x, 2);
    fonte(9, CINZA);
    escrever(dados.filter(Boolean).join(" · "), x, TOPO + 10, ate - x);
    fonte(17, PRETO, "bold");
    doc.text(papel.titulo, X0, SUBTITULO - 6);
    fonte(10, CINZA);
    escrever(primeira ? papel.qual : papel.qualDepois, X0, SUBTITULO, X1 - X0 - 30);
    y = SUBTITULO;
    if (!primeira || papel.campos.length === 0) return;
    papel.campos.forEach((campos, i) => {
      y += i === 0 ? 6 : 13;
      campos.forEach(campo);
    });
    y += 7.5;
  };

  const alturaDeAbrir = ({ titulo }) => (titulo ? 11 : 4.5) + CABECA;
  const abrirTabela = (bloco) => {
    y += alturaDeAbrir(bloco) - CABECA;
    fonte(11.5, PRETO, "bold");
    if (bloco.titulo) doc.text(bloco.titulo, X0, y - 3);
    fundo(CABECA, PRETO);
    fonte(8.3, BRANCO, "bold");
    let x = X0;
    for (const [rotulo, largura] of bloco.colunas) {
      doc.text(rotulo, x + FOLGA, y + 4.7);
      x += largura;
    }
    y += CABECA;
  };
  /** O nome do caminhão, em cima das ferramentas dele. */
  const porFaixa = (de) => {
    fundo(FAIXA, GRADE);
    fonte(9, PRETO, "bold");
    escrever(de, X0 + FOLGA, y + 4.2, X1 - X0 - 3);
    y += FAIXA;
  };
  /** O que vai em cada casa e a altura da linha: a do modelo ou a do texto, a que for maior. */
  const medir = (colunas, linha) => {
    const casas = colunas.map(([, largura, valor, como]) => {
      const { letra = 9.5, peso, menor = 0.8 } = como ?? {};
      const limpo = textoParaPdf(valor?.(linha));
      const cabe = largura - 3;
      fonte(letra, PRETO, peso);
      encolher(limpo, cabe, letra * menor);
      if (doc.getTextWidth(limpo) > cabe) doc.setFontSize(letra); // vai quebrar: não precisa ser pequena
      const textos = doc.splitTextToSize(limpo, cabe);
      return { textos, letra: doc.getFontSize(), largura, peso };
    });
    const doTexto = Math.max(...casas.map(({ textos }) => textos.length)) * PASSO;
    return {
      casas,
      alto: Math.max(linha.alto, doTexto + 2.3),
      minimo: Math.max(linha.alto * 0.85, doTexto + 1.6),
    };
  };
  const porLinha = ({ casas, alto, i }) => {
    if (i % 2 === 1) fundo(alto, CLARO);
    let x = X0;
    casas.forEach(({ textos, letra, largura, peso }, coluna) => {
      if (coluna > 0) risco(x, y, x, y + alto, GRADE, 0.14);
      fonte(letra, PRETO, peso);
      const primeira = y + alto / 2 + 1.3 - ((textos.length - 1) / 2) * PASSO;
      doc.text(textos, x + FOLGA, primeira, { lineHeightFactor: PASSO / (letra * MM) });
      x += largura;
    });
    y += alto;
    risco(X0, y, X1, y, GRADE, 0.14);
  };

  fonte(9.5);
  const dito = fecho?.observacao?.trim();
  const recado = dito && doc.splitTextToSize(textoParaPdf(`Observação: ${dito}`), X1 - X0);
  const alturaDoRecado = dito ? 1.4 + recado.length * 4.4 : 0;
  const alturaDoFecho = fecho ? (fecho.total ? 7 : 0) + alturaDoRecado + 52 : 0;
  const fechar = () => {
    if (fecho.total) {
      y += 7;
      fonte(11, PRETO, "bold");
      doc.text(fecho.total, X0, y);
    }
    fonte(9.5);
    if (dito) doc.text(recado, X0, y + 5.8, { lineHeightFactor: 4.4 / (9.5 * MM) });
    y += alturaDoRecado + 6.2;
    fonte(9.5, CINZA);
    doc.text(fecho.nota, X0, y);
    y += 8.6;
    for (const [quem, x] of [
      ["Entregue por", X0],
      ["Recebido e conferido por", X0 + 94],
    ]) {
      fonte(10, PRETO, "bold");
      doc.text(quem, x, y);
      fonte(8.5, CINZA);
      ["Nome", "CPF ou RG", "Assinatura e data"].forEach((rotulo, i) => {
        const base = y + (i + 1) * 8.8;
        doc.text(rotulo, x, base);
        risco(x + 30, base + 0.8, x + 88, base + 0.8);
      });
    }
    y += 36.4;
    fonte(10, PRETO, "bold");
    doc.text("Na volta", X0, y);
    fonte(8.5, CINZA);
    for (const [rotulo, onde, largura] of fecho.volta) {
      const x = X0 + onde + doc.getTextWidth(rotulo) + 2;
      doc.text(rotulo, X0 + onde, y);
      risco(x, y + 0.8, largura ? x + largura : X1, y + 0.8);
    }
  };

  const linhas = papel.blocos
    .flatMap((bloco) => bloco.linhas.map((linha, i) => ({ ...linha, bloco, i })))
    .map((linha, i) => ({ ...linha, ...medir(linha.bloco.colunas, { ...linha, n: i + 1 }) }));
  const alturaDa = ({ bloco, i, faixa, alto }) =>
    alto + (faixa ? FAIXA : 0) + (i === 0 ? alturaDeAbrir(bloco) : 0);

  abrirFolha(true);
  // faltou pouco para caber numa folha: aperta as linhas em vez de abrir outra
  const passa = y + somar(linhas, alturaDa) + alturaDoFecho - FIM;
  const sobra = somar(linhas, ({ alto, minimo }) => alto - minimo);
  if (passa > 0 && passa <= sobra)
    for (const linha of linhas) linha.alto -= (linha.alto - linha.minimo) * (passa / sobra);

  let faixa;
  linhas.forEach((linha, k) => {
    const { bloco, i } = linha;
    // as três últimas vão junto com o total e as assinaturas: sozinhos numa folha, não provam nada
    const ultimas = k >= linhas.length - 3;
    const precisa = ultimas ? somar(linhas.slice(k), alturaDa) + alturaDoFecho : alturaDa(linha);
    const virou = k > 0 && y + precisa > FIM + 0.01;
    if (virou) abrirFolha(false);
    if (virou || i === 0) abrirTabela(bloco);
    faixa = linha.faixa ?? faixa;
    if (faixa && (virou || linha.faixa)) porFaixa(faixa);
    porLinha(linha);
    if (i === bloco.linhas.length - 1) risco(X0, y, X1, y, PRETO, 0.28);
  });
  if (fecho) fechar();
  if (linhas.length === 0) {
    fonte(11);
    doc.text("Nenhuma pendência.", X0, y + 11);
  }

  const folhas = doc.getNumberOfPages();
  for (let folha = 1; folha <= folhas; folha++) {
    doc.setPage(folha);
    fonte(10, CINZA);
    doc.text(`Página ${folha} de ${folhas}`, X1, SUBTITULO, { align: "right" });
  }
}

async function baixar(papel, empresa) {
  const [logo, { jsPDF }] = await Promise.all([
    logoParaPdf(empresa),
    import("jspdf").catch(() => {
      throw new Error(MSG_SEM_BIBLIOTECA_PDF);
    }),
  ]);
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  desenhar(doc, papel, empresa, logo);
  doc.save(papel.arquivo);
}

// ─── A lista do envio ───────────────────────────────────────────────────────

/** "Caminhão 3, placa AAA1A11, KM 123.456"; a placa só entra quando o apelido não a diz. */
const qualCaminhao = ({ apelido, placa, km_atual }) =>
  [
    nomeDoCaminhao(apelido),
    placa && !normalizarTexto(apelido).includes(normalizarTexto(placa)) && `placa ${placa}`,
    km_atual > 0 && `KM ${formatNumber(km_atual)}`,
  ]
    .filter(Boolean)
    .join(", ");

/** A linha com mais peças é mais alta: sobra lugar para escrever o número de cada uma. */
const alturaPara = (pecas) => (pecas >= 4 ? 13 : pecas > 1 ? 8.5 : 6.9);

const eRevisao = (l) => /^(laudo|revisao|troca de oleo)/.test(semAcento(l.nome));

/** Os defeitos, com três linhas em branco para o que a oficina achar a mais; depois, as revisões e os laudos. */
function blocosDaOficina(itens) {
  const linhas = itens.map((l) => ({ ...l, alto: 12.5 }));
  const [primeiro, ...depois] = [
    { titulo: "Consertar", linhas: linhas.filter((l) => !eRevisao(l)) },
    { titulo: "Revisões e laudos", linhas: linhas.filter(eRevisao) },
  ].filter((bloco) => bloco.linhas.length > 0);
  const emBranco = Array(3).fill({ alto: 10.5 });
  return [{ ...primeiro, linhas: [...primeiro.linhas, ...emBranco] }, ...depois].map((bloco) => ({
    ...bloco,
    colunas: COLUNAS.oficina,
  }));
}

function papelDoEnvio(envio, caminhao) {
  const { titulo, quem } = ENVIOS[envio.tipo];
  const oficina = envio.tipo === "oficina";
  const dia = (data) => data && formatarDataBR(data);
  const itens = linhasDoEnvio(envio);
  const caminhoes = [...new Set(itens.map((l) => l.caminhao).filter(Boolean))];
  const deQuais =
    caminhoes.length > 1 ? `De ${caminhoes.length} caminhões` : caminhoes.map(nomeDoCaminhao)[0];
  const qual = oficina ? qualCaminhao(caminhao) : deQuais;
  return {
    arquivo: `envio-${envio.numero}-${envio.tipo}.pdf`,
    titulo,
    canto: `Envio nº ${envio.numero}${envio.cancelado_em ? ", cancelado" : ""}`,
    qual,
    qualDepois: [`Para ${envio.fornecedor}`, qual].filter(Boolean).join(". "),
    // [rótulo, onde começa, largura, valor]
    campos: [
      [
        [quem, 0, 88, envio.fornecedor],
        ["Telefone", 93, 40, formatarTelefone(envio.fornecedor_telefone)],
        ["CNPJ", 138, 44, arrumarCnpj(envio.fornecedor_cnpj)],
      ],
      [
        [oficina ? "Entrou em" : "Entregue em", 0, 40, dia(envio.saiu_em)],
        ["Volta prevista", 45, 43, dia(envio.volta_prevista)],
        ...(oficina
          ? [
              ["Valor combinado", 93, 40],
              ["KM na entrada", 138, 44],
            ]
          : [["Placa ou nota de quem levou", 93, 89]]),
      ],
    ],
    blocos: oficina
      ? blocosDaOficina(itens)
      : [
          {
            colunas: COLUNAS[envio.tipo],
            linhas: itens.map((l) => ({
              ...l,
              quantas: l.quantidade,
              alto: alturaPara(l.quantidade),
            })),
          },
        ],
    fecho: {
      total: !oficina && `Total: ${quantasVao(envio)}`,
      observacao: envio.observacao,
      nota: oficina
        ? "As linhas em branco são para o que a oficina achar a mais. Antes de fazer, avise e combine o valor."
        : "Quem recebe confere a quantidade e o número de cada linha e escreve em Observação o que for diferente.",
      // [rótulo, onde começa, largura]; sem largura, vai até a margem
      volta: [
        ["Voltou em", 20, 28],
        oficina ? ["KM", 71, 28] : ["Quantas peças", 71, 18],
        ["Conferido por", 116],
      ],
    },
  };
}

/**
 * O papel que vai com as ferramentas ou com o caminhão. `envio`: como o banco devolve; o item que vier com `aviso` ("No
 * cadastro são 4.") sai com ele em Observação. `caminhao`: na oficina, o do painel, para sair também a placa e o KM.
 */
export async function baixarEnvio(envio, empresa, caminhao = { apelido: envio.caminhao }) {
  await baixar(papelDoEnvio(envio, caminhao), empresa);
}

// ─── A lista de tudo ────────────────────────────────────────────────────────

function papelDasPendencias(caminhao, { irregular, envios }) {
  const { hoje } = irregular;
  const dele = (x) => x.caminhao_id === caminhao.id;
  const problemas = irregular.problemas.filter(dele);
  const ferramentas = irregular.ferramentas.filter(dele);
  const { laudo, conserto, falta } = separarFerramentas(ferramentas, envios);

  const problema = (p) => ({
    nome: p.titulo,
    texto: textoAoLadoDoNome(p),
    situacao: seloDe(p, hoje).palavra,
  });
  const ferramenta = (f) => ({
    nome: f.ferramenta,
    quantas: f.quantidade ?? 1,
    texto: [f.texto, faltaDasOutras(f), f.quem && `É de ${f.quem}.`].filter(Boolean).join(". "),
  });
  const queFalta = (f) => {
    const linha = ferramenta(f);
    const total = linha.quantas;
    return { ...linha, quantas: total > 1 ? `${f.faltam ?? total} de ${total}` : total };
  };
  const fora = envios
    .filter((envio) => envio.aberto)
    .flatMap((envio) => {
      const onde = {
        texto: `${envio.fornecedor}, envio ${envio.numero}`,
        situacao: prazoDoEnvio(envio, hoje).palavra,
      };
      if (envio.tipo === "oficina") return dele(envio) ? [{ nome: "O caminhão", ...onde }] : [];
      // a que foi pela lista de vencimentos é dele pelo lugar, que a peça do cadastro não tem pendência
      const eDele = (i) =>
        i.cadastro_id
          ? i.caminhao === caminhao.apelido
          : ferramentas.some((f) => f.id === i.pendencia_id);
      return envio.itens
        .filter((i) => i.situacao === "fora" && eDele(i))
        .map((i) => ({ nome: i.nome, quantas: i.fora, ...onde }));
    });

  const partes = [
    ["No caminhão", "defeitos", problemas.filter((p) => !doSistema(p)).map(problema)],
    ["Laudos e datas", "documentos", problemas.filter(doSistema).map(problema)],
    ["Ferramentas com laudo vencido", "ferramentas", laudo.map(ferramenta)],
    ["Ferramentas quebradas ou para manutenção", "ferramentas", conserto.map(ferramenta)],
    ["Ferramentas que faltam", "falta", falta.map(queFalta)],
    ["Na manutenção", "fora", fora],
  ];
  const apelido = semAcento(caminhao.apelido)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  const qual = qualCaminhao(caminhao);
  return {
    arquivo: `pendencias-${apelido}-${hoje}.pdf`,
    titulo: "Pendências do caminhão",
    canto: formatarDataBR(hoje),
    qual,
    qualDepois: qual,
    campos: [],
    blocos: partes
      .filter(([, , linhas]) => linhas.length > 0)
      .map(([titulo, colunas, linhas]) => ({
        titulo: `${titulo} (${linhas.length})`,
        colunas: COLUNAS[colunas],
        linhas: linhas.map((l) => ({ ...l, alto: 6.2 })),
      })),
  };
}

/**
 * Tudo o que um caminhão tem para resolver, para uso de dentro: aqui sai o nome do eletricista dono da ferramenta.
 * `caminhao`: o do painel. `irregular`: o que cam_irregular devolve. `envios`: os do cam_manutencoes.
 */
export async function baixarPendencias(caminhao, { irregular, envios = [], empresa }) {
  await baixar(papelDasPendencias(caminhao, { irregular, envios }), empresa);
}

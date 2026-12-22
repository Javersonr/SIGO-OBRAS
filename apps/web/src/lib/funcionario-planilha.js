/**
 * Leitura da planilha de importação de funcionários (tela Segurança do Trabalho > Importar).
 *
 * Três defeitos moravam na leitura que ficava dentro da janela:
 * - o campo "estado" (UF) lia a coluna "Estado Civil", porque o cabeçalho era comparado só pelo começo
 *   do nome, e a coluna "Estado (UF)" nunca era lida;
 * - data digitada no Excel é uma célula de data, que chega aqui como número de série (45306), e o
 *   banco recusava a linha; o mesmo com "15/01/2024";
 * - os campos de lista iam com o texto como veio (ver funcionario-listas.js).
 *
 * Planilha própria, com cabeçalhos diferentes dos do modelo, é lida por aproximação (começo do nome
 * e posição): o campo cuja coluna não for reconhecida fica vazio, nunca com o valor de outra coluna
 * já usada.
 */
import * as XLSX from "xlsx";
import { ajustarListasDaLinha } from "@/lib/funcionario-listas";
import { celula, formatoData } from "@/lib/xlsx-celulas";

// Colunas da planilha modelo (campos simples, sem JSON)
export const COLUNAS = [
  { key: "nome_completo", label: "Nome Completo *", obrigatorio: true },
  { key: "cpf", label: "CPF *", obrigatorio: true },
  { key: "data_admissao", label: "Data de Admissão (AAAA-MM-DD)" },
  { key: "funcao_nome", label: "Função (Nome)" },
  { key: "aso_vencimento", label: "ASO Vencimento (AAAA-MM-DD)" },
  { key: "email", label: "Email" },
  { key: "telefone", label: "Telefone" },
  { key: "numero_registro", label: "Número de Registro" },
  { key: "rg", label: "RG" },
  { key: "rg_data_expedicao", label: "RG Data de Expedição (AAAA-MM-DD)" },
  { key: "rg_uf", label: "RG UF" },
  { key: "pis", label: "PIS" },
  { key: "data_nascimento", label: "Data de Nascimento (AAAA-MM-DD)" },
  { key: "naturalidade", label: "Naturalidade" },
  { key: "nome_mae", label: "Nome da Mãe" },
  { key: "nome_pai", label: "Nome do Pai" },
  { key: "titulo_eleitor", label: "Título de Eleitor" },
  { key: "titulo_eleitor_zona", label: "Zona Eleitoral" },
  { key: "titulo_eleitor_secao", label: "Seção Eleitoral" },
  { key: "reservista", label: "Reservista" },
  {
    key: "estado_civil",
    label: "Estado Civil (Solteiro/Casado/Divorciado/Viúvo/União Estável/Outros)",
  },
  { key: "raca_cor", label: "Raça/Cor (Indígena/Branca/Negra/Amarela/Parda/Outros)" },
  { key: "grau_instrucao", label: "Grau de Instrução" },
  { key: "cep", label: "CEP" },
  { key: "endereco", label: "Endereço" },
  { key: "numero", label: "Número" },
  { key: "complemento", label: "Complemento" },
  { key: "bairro", label: "Bairro" },
  { key: "cidade", label: "Cidade" },
  { key: "estado", label: "Estado (UF)" },
  { key: "banco_codigo", label: "Banco Código" },
  { key: "banco_tipo_conta", label: "Banco Tipo Conta (Conta Corrente/Conta Poupança)" },
  { key: "banco_agencia", label: "Agência" },
  { key: "banco_conta", label: "Número da Conta" },
  { key: "observacoes", label: "Observações" },
];

/** Campos de data: no banco são `date` e só entram como AAAA-MM-DD. */
const CAMPOS_DE_DATA = new Set([
  "data_admissao",
  "aso_vencimento",
  "rg_data_expedicao",
  "data_nascimento",
]);

// "Data de Admissão (AAAA-MM-DD)" e "Nome Completo *" -> "data de admissão" e "nome completo"
const semDetalhe = (texto) =>
  String(texto ?? "")
    .split(" (")[0]
    .replace(/\*/g, "")
    .trim();
const titulo = (texto) => semDetalhe(texto).toLowerCase();

/**
 * Qual coluna da planilha alimenta cada campo: { campo: índice }. Uma coluna nunca é lida por dois
 * campos. Três passos, do mais certo para o menos:
 * 1. nome exato: o do modelo (sem o parêntese e o asterisco) ou o nome do campo;
 * 2. começo do nome ("CPF do funcionário" começa com cpf): a coluna vai para o campo de nome mais
 *    comprido que couber no começo dela, então "Estado Civil:" é do estado civil e não da UF;
 * 3. posição do modelo.
 */
export function mapearColunas(cabecalho, colunas = COLUNAS) {
  const titulos = (cabecalho || []).map(titulo);
  const mapa = {};
  const usadas = new Set();
  const livre = (i) => !usadas.has(i);
  const ligar = (col, indice) => {
    mapa[col.key] = indice;
    usadas.add(indice);
  };

  for (const col of colunas) {
    const nome = titulo(col.label);
    const indice = titulos.findIndex((t, i) => livre(i) && (t === nome || t === col.key));
    if (indice >= 0) ligar(col, indice);
  }

  titulos.forEach((t, i) => {
    if (!livre(i) || !colunas.some((col) => t.startsWith(col.key))) return;
    let dona = null;
    let tamanho = 0;
    for (const col of colunas) {
      for (const nome of [titulo(col.label), col.key]) {
        if (t.startsWith(nome) && nome.length > tamanho) {
          dona = col;
          tamanho = nome.length;
        }
      }
    }
    if (dona && mapa[dona.key] === undefined) ligar(dona, i);
  });

  colunas.forEach((col, i) => {
    if (mapa[col.key] === undefined && i < titulos.length && livre(i)) ligar(col, i);
  });
  return mapa;
}

const doisDigitos = (n) => String(n).padStart(2, "0");

// Só devolve a data se ela existe no calendário (31/02 não existe)
function dataIso(ano, mes, dia) {
  const d = new Date(Date.UTC(ano, mes - 1, dia));
  if (d.getUTCFullYear() !== ano || d.getUTCMonth() !== mes - 1 || d.getUTCDate() !== dia)
    return null;
  return `${ano}-${doisDigitos(mes)}-${doisDigitos(dia)}`;
}

// Série do Excel: dias desde 30/12/1899. Abaixo de 61 o Excel conta um 29/02/1900 que não existiu.
const SERIE_MINIMA = 61; // 01/03/1900
const SERIE_MAXIMA = 109574; // 31/12/2199
const DIAS_DO_SISTEMA_1904 = 1462; // pasta de trabalho que conta os dias a partir de 01/01/1904

/**
 * Data de uma célula da planilha como AAAA-MM-DD, ou null se não for uma data.
 * - Número só é data quando a célula está formatada como data no Excel (`celulaDeData`): aí ele é o
 *   número de série. Número comum (1985, uma matrícula) não vira data.
 * - Texto: DD/MM/AAAA ou AAAA-MM-DD.
 * A conta é toda em UTC: não passa pelo fuso do navegador, então nunca cai no dia anterior.
 */
export function dataDaPlanilha(valor, { celulaDeData = false, sistema1904 = false } = {}) {
  if (typeof valor === "number") {
    if (!celulaDeData || !Number.isFinite(valor)) return null;
    const serie = Math.floor(valor) + (sistema1904 ? DIAS_DO_SISTEMA_1904 : 0);
    if (serie < SERIE_MINIMA || serie > SERIE_MAXIMA) return null;
    return new Date(Date.UTC(1899, 11, 30) + serie * 86400000).toISOString().slice(0, 10);
  }

  const texto = String(valor ?? "").trim();
  const iso = texto.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/);
  if (iso) return dataIso(Number(iso[1]), Number(iso[2]), Number(iso[3]));

  const br = texto.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (br) return dataIso(Number(br[3]), Number(br[2]), Number(br[1]));

  return null;
}

/**
 * Uma linha da planilha como registro do funcionário. `mapa` vem de mapearColunas e `numeroDaLinha`
 * é o número que a pessoa vê no Excel. `celulaDeData(indice)` diz se a célula daquela coluna está
 * formatada como data. Célula vazia fica de fora. Devolve também os erros da prévia ("Linha N: ..."):
 * com qualquer erro a importação não começa.
 */
export function lerLinhaDaPlanilha(
  row,
  mapa,
  numeroDaLinha,
  { celulaDeData = () => false, sistema1904 = false } = {}
) {
  const linha = {};
  const errosDeData = [];
  for (const col of COLUNAS) {
    const indice = mapa[col.key];
    const bruto = indice !== undefined ? row?.[indice] : "";
    const texto = String(bruto ?? "").trim();
    if (texto === "") continue;
    if (!CAMPOS_DE_DATA.has(col.key)) {
      linha[col.key] = texto;
      continue;
    }
    const data = dataDaPlanilha(bruto, { celulaDeData: celulaDeData(indice), sistema1904 });
    linha[col.key] = data ?? texto;
    if (!data) {
      errosDeData.push(
        `Linha ${numeroDaLinha}: ${semDetalhe(col.label)} "${texto}" não é uma data válida. Use DD/MM/AAAA.`
      );
    }
  }

  const erros = [];
  if (!linha.nome_completo) erros.push(`Linha ${numeroDaLinha}: Nome Completo é obrigatório.`);
  if (!linha.cpf) erros.push(`Linha ${numeroDaLinha}: CPF é obrigatório.`);
  erros.push(...errosDeData);

  const listas = ajustarListasDaLinha(linha, numeroDaLinha);
  erros.push(...listas.erros);
  return { linha: listas.linha, erros };
}

const semConteudo = (c) => c === "" || c === null || c === undefined;

/**
 * Lê a primeira aba de uma pasta de trabalho aberta com `XLSX.read(..., { cellNF: true })` (o
 * formato da célula é o que diz se um número é data). Devolve as linhas prontas para gravar, cada
 * uma com `linha` (o número no Excel), e os erros da prévia.
 */
export function lerPlanilhaDeFuncionarios(wb) {
  const ws = wb?.Sheets?.[wb.SheetNames?.[0]];
  const rows = ws?.["!ref"] ? XLSX.utils.sheet_to_json(ws, { header: 1, defval: "" }) : [];
  if (rows.length < 2) {
    return { linhas: [], erros: ["Planilha vazia ou sem dados além do cabeçalho."] };
  }

  const inicio = XLSX.utils.decode_range(ws["!ref"]).s; // a planilha nem sempre começa em A1
  const sistema1904 = Boolean(wb.Workbook?.WBProps?.date1904);
  const mapa = mapearColunas(rows[0]);
  const linhas = [];
  const erros = [];
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (row.every(semConteudo)) continue;
    const numeroDaLinha = inicio.r + r + 1;
    const lida = lerLinhaDaPlanilha(row, mapa, numeroDaLinha, {
      celulaDeData: (indice) => formatoData(celula(ws, inicio.r + r, inicio.c + indice)),
      sistema1904,
    });
    erros.push(...lida.erros);
    linhas.push({ linha: numeroDaLinha, ...lida.linha });
  }
  return { linhas, erros };
}

/**
 * Lê o arquivo escolhido na janela (conteúdo como ArrayBuffer ou Uint8Array).
 * - `cellNF` traz o formato de cada célula, que é o que diz se um número é uma data.
 * - `raw` só vale para arquivo que é texto por dentro (CSV ou página HTML salvos como .xls): sem
 *   ele a biblioteca adivinha as datas no padrão americano (05/01 vira 1º de maio) e no fuso do
 *   navegador; com ele o texto chega como está e é lido aqui como DD/MM/AAAA.
 */
export function lerArquivoDeFuncionarios(conteudo) {
  return lerPlanilhaDeFuncionarios(XLSX.read(conteudo, { type: "array", cellNF: true, raw: true }));
}

// O que a folha impressa do guia do mês diz, na ordem e com as palavras da folha da concessionária.
import { dataHoraCurtaBrasilia } from "@/lib/data-brasilia";
import { formatarDataBR } from "@/lib/financeiro-utils";
import { formatNumber } from "@/lib/formatters";
import { formatarCpfCnpj } from "@/lib/ler-documento";
import { semAcento } from "./ferramentas";
import { hora } from "./semaforo";

const TITULOS = {
  10: "Guia de Inspeção em Guindauto (Guindauto e Componentes)",
  16: "Guia de Inspeção em Veículos",
};
const COLUNAS = ["conforme", "nao_conforme", "nao_se_aplica"];

/** `colunas`: quantas das 7 da folha o campo ocupa. Sem dado, em branco. */
const campo = (rotulo, valor, colunas = 1) => ({
  rotulo,
  valor: String(valor ?? "").trim(),
  colunas,
});

const marca = (sim) => (sim ? "( X )" : "(    )");

/** As linhas do alto da folha. A grafia dos rótulos ("Veícular") é a da original. */
function camposDoAlto(guia, anexo, data) {
  const { empresa, caminhao, munck, escada, cabine } = guia.cabecalho ?? {};
  const cnpj = empresa?.cnpj && `CNPJ ${formatarCpfCnpj(empresa.cnpj)}`;
  const peso = munck?.capacidade;
  const comuns = [
    [
      campo("Empresa Avaliada:", [empresa?.razao_social, cnpj].filter(Boolean).join("\n"), 6),
      campo("Data:", data),
    ],
    [
      campo("Alameda / Avenida /\nRodovia-KM / Rua:", empresa?.endereco, 4),
      campo("Número:", empresa?.numero, 2),
      campo("Complemento:", empresa?.complemento),
    ],
    [
      // no Anexo 10 a original deixa duas casas vazias ao lado do bairro
      ...(anexo === 10
        ? [campo("Bairro:", empresa?.bairro), campo(""), campo("", "", 2)]
        : [campo("Bairro:", empresa?.bairro, 4)]),
      campo("Cidade:", empresa?.cidade, 2),
      campo("UF:", empresa?.estado),
    ],
    [
      campo("Placa\nVeículo:", caminhao?.placa),
      campo("Ano\nVeículo:", caminhao?.ano),
      campo("Marca\nVeículo:", caminhao?.marca, 2),
      campo("Modelo\nVeículo:", caminhao?.modelo, 2),
      campo(
        `Veículo        ${marca(caminhao?.locado === true)} SIM\n` +
          `Locado:       ${marca(caminhao?.locado === false)} NÃO`
      ),
    ],
  ];
  if (anexo === 10)
    return [
      ...comuns,
      [
        campo("Fabricante\nGuindauto:", munck?.fabricante),
        campo("Ano Fabricação\nGuindauto:", munck?.ano),
        campo("Capacidade\n(toneladas):", typeof peso === "number" ? formatNumber(peso) : peso, 2),
        campo("Número Série\nGuindauto:", munck?.serie, 3),
      ],
    ];
  return [
    ...comuns,
    ...[
      ["Escada Veícular:", escada],
      ["Cabine Auxiliar:", cabine],
    ].map(([nome, equipamento]) => [
      campo(`Fabricante\n${nome}`, equipamento?.fabricante, 2),
      campo(`Ano Fabricação\n${nome}`, equipamento?.ano, 2),
      campo(`Número Série\n${nome}`, equipamento?.serie, 3),
    ]),
  ];
}

const jaDiz = (texto, outro) => semAcento(texto).includes(semAcento(outro));

/** A observação, o defeito e o conserto, um por linha. O defeito costuma chegar também na observação: sai uma vez só. */
function observacoes({ observacao, problema }) {
  const defeito = problema?.texto;
  let textos = [observacao, defeito];
  if (jaDiz(defeito, observacao)) textos = [defeito];
  else if (jaDiz(observacao, defeito)) textos = [observacao];
  const dia = problema?.conserto?.dia;
  return [...textos, dia && `Consertado em ${formatarDataBR(dia)}`].filter(Boolean).join("\n");
}

/**
 * `guia`: o que a cam_guia_ver devolve. `coluna` nula: o item ficou sem resposta. `observacao` e `valor` podem ter mais
 * de uma linha.
 */
export function folhaDoGuia(guia, anexo) {
  const itens = guia.itens.filter((i) => i.anexo === anexo).sort((a, b) => a.n - b.n);
  // o Anexo 16 todo guia tem
  if (!itens.length)
    throw new Error("Este guia não tem o Anexo 10: foi feito sem o munck na ficha.");
  const placa = guia.cabecalho?.caminhao?.placa ?? "";
  const quando = guia.fim ?? guia.inicio;
  const [data] = dataHoraCurtaBrasilia(quando).split(" ");
  const quem = [
    !guia.terminado && "Guia não terminado",
    placa && `Placa ${placa}`,
    `Preenchido por ${guia.por} em ${data} às ${hora(quando)}`,
    guia.tecnico && `Técnico de segurança: ${guia.tecnico}`,
  ];
  return {
    titulo: TITULOS[anexo],
    cabecalho: camposDoAlto(guia, anexo, data),
    linhas: itens.map((i) => ({
      item: i.texto,
      coluna: COLUNAS.includes(i.resposta) ? i.resposta : null,
      observacao: observacoes(i),
    })),
    pe: [quem.filter(Boolean).join(" · "), `${guia.norma} · Versão ${guia.versao}`],
    arquivo: `anexo-${anexo}-${placa.replace(/[^A-Za-z0-9]/g, "") || "caminhao"}-${guia.mes.slice(0, 7)}.pdf`,
  };
}

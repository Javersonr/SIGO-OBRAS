// A empresa de mentira do servidor.mjs: três caminhões, a equipe, os laudos e as datas de cada um, e o guia que já foi feito
// neste mês; as ferramentas, com o que foi e o que voltou da manutenção. Tudo inventado. Entra pelas mesmas funções que as
// telas e o celular chamam.
//   Caminhão 1: completo; o munck passou da idade, a escada vence em 20 dias e o guia do mês está por fazer
//   Caminhão 2: sem munck, com o guia feito; dos dois Não Conformes, um já foi consertado. A revisão e o óleo venceram, e
//     a vistoria das ferramentas achou muita coisa
//   Caminhão 3: licenciamento vencido, parado pelo Sistema
// À parte, para o servidor.mjs: a vistoria dos laudos nos dois primeiros e no estoque, e as peças do Ferramental.
import { jsPDF } from "jspdf";
import {
  agora,
  cenario,
  cpf,
  dia,
  documento,
  enviar,
  equipar,
  equipe,
  ferramentas,
  guia,
  haDias,
  noPassado,
  novoId,
  problema,
  problemaDoGuia,
  rpc,
  sha,
  srv,
  todos,
  vistoria,
} from "../banco.mjs";

export const EMPRESA = "Vale Claro Energia";
const ANO = Number(dia().slice(0, 4));
const br = (data) => data.split("-").reverse().join("/");

/** Quem inspeciona qualquer caminhão. As chaves entram em `c`, como as das outras pessoas. */
const DA_EMPRESA = [
  ["tiago", 11, "Tiago Campos", "tecnico", "Técnico de Segurança do Trabalho"],
  ["sonia", 12, "Sônia Prado", "supervisor", "Supervisora de Obras"],
  ["helena", 13, "Helena Dias", "engenheiro", "Engenheira Eletricista"],
  ["almir", 14, "Almir Costa", "almoxarife", "Almoxarife"],
];
const FUNCAO = {
  joao: "Motorista",
  pedro: "Operador de Munck",
  ze: "Encarregado de Turma",
  ana: "Ajudante de Eletricista",
  novato: "Motorista",
};

/** Um laudo de uma página, para abrir na tela. */
function laudo(titulo, linhas) {
  const pdf = new jsPDF();
  pdf.setFontSize(18).text(titulo, 20, 30);
  pdf.setFontSize(12).text([...linhas, "", "Documento de mentira, só para teste."], 20, 45);
  return Buffer.from(pdf.output("arraybuffer"));
}

/** No lugar da foto, um desenho que diz o que ela mostraria. */
const foto = (texto, embaixo = "Foto de mentira, só para teste") =>
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600">
    <rect width="800" height="600" fill="#475569"/><rect x="60" y="60" width="680" height="480" rx="24" fill="#cbd5e1"/>
    <g font-family="sans-serif" text-anchor="middle" fill="#1e293b">
      <text x="400" y="290" font-size="44" font-weight="700">${texto}</text>
      <text x="400" y="350" font-size="26">${embaixo}</text></g></svg>`);

async function pessoas(db, c) {
  for (const [chave, n, nome, , funcao] of DA_EMPRESA) {
    c[chave] = novoId();
    c.cpf[chave] = cpf(n);
    await db.query(
      `insert into public.funcionario (id, empresa_id, nome_completo, cpf, funcao_nome) values ($1, $2, $3, $4, $5)`,
      [c[chave], c.e1, nome, c.cpf[chave], funcao]
    );
  }
  for (const [chave, funcao] of Object.entries(FUNCAO))
    await db.query("update public.funcionario set funcao_nome = $2 where id = $1", [
      c[chave],
      funcao,
    ]);
  const lista = DA_EMPRESA.map(([chave, , , papel]) => ({ funcionario_id: c[chave], papel }));
  await rpc(db, c.sst, "cam_equipe_salvar", [c.e1, lista]);
}

/** As turmas de cada caminhão. `novos`: quem se cadastrou na página de teste, em todos. */
export async function turmas(db, c, novos = []) {
  const dirige = { funcionario_id: c.joao, papeis: ["dirige"] };
  const encarregado = { funcionario_id: c.ze, papeis: ["encarregado"] };
  for (const [caminhao, lista] of [
    [c.c1, equipe(c, ["dirige", "eletricista"])],
    [c.c2, [dirige]],
    [c.c3, [dirige, encarregado]],
  ])
    await rpc(db, c.sst, "cam_salvar_pessoas", [caminhao, [...lista, ...novos]]);
}

async function caminhoes(db, c) {
  c.c3 = novoId();
  await db.query("insert into public.caminhao (id, empresa_id, placa) values ($1, $2, 'DDD3D33')", [
    c.c3,
    c.e1,
  ]);
  for (const [id, modelo, ano, km] of [
    [c.c1, "1723 cabine dupla", ANO - 8, 45000],
    [c.c2, "1119 carroceria", ANO - 5, 88420],
    [c.c3, "816 baú", ANO - 11, 132750],
  ])
    await db.query(
      "update public.caminhao set marca = 'Estradeiro', modelo = $2, ano = $3, km_atual = $4 where id = $1",
      [id, modelo, ano, km]
    );
  const ficha = {
    apelido: "Caminhão 1",
    tem_munck: true,
    tem_cesto: true,
    tem_escada: true,
    tem_cabine: true,
    tem_banheiro: true,
    tem_tacografo: true,
  };
  await rpc(db, c.sst, "cam_salvar_ficha", [c.c1, ficha]);
  await rpc(db, c.sst, "cam_salvar_ficha", [c.c3, { apelido: "Caminhão 3", tem_tacografo: true }]);
  await equipar(db, c.sst, c.c1, {
    ano_fabricacao: ANO - 8,
    horimetro: 3120,
    controle_remoto: true,
    munck_fabricante: "Forte Guindastes",
    munck_ano: ANO - 17,
    munck_serie: "FG-12500-0417",
    munck_capacidade: 12.5,
    cesto_fabricante: "Cestos Horizonte",
    cesto_ano: ANO - 4,
    cesto_serie: "CH-2208",
    escada_fabricante: "Escadas Pioneira",
    escada_ano: ANO - 6,
    escada_serie: "EP-7731",
    cabine_fabricante: "Cabines Planalto",
    cabine_ano: ANO - 8,
    cabine_serie: "CP-0952",
    cabine_no_documento: true,
    cabine_lugares: 5,
  });
  for (const [id, ano] of [
    [c.c2, ANO - 5],
    [c.c3, ANO - 11],
  ])
    await rpc(db, c.sst, "cam_equipamento_salvar", [id, { ano_fabricacao: ano }]);
}

async function laudosEDatas(db, c, guardar) {
  const engenheiro = { responsavel: "Marcelo Rocha", registro: "CREA 000.123/D" };
  const lancarLaudo = (tipo, nome, feito, vale) => {
    const bytes = laudo(`Laudo técnico do ${nome}`, [
      `Caminhão 1, placa AAA1A11`,
      `Ensaio em ${br(feito)}. Vale até ${br(vale)}.`,
      `Resultado: APROVADO.`,
      `${engenheiro.responsavel}, ${engenheiro.registro}`,
    ]);
    const arquivo_ref = guardar("laudos", `${novoId()}-${tipo}.pdf`, bytes, "application/pdf");
    const dados = { ...engenheiro, dia: feito, validade: vale, arquivo_ref };
    return documento(db, c.sst, c.c1, tipo, dados);
  };
  const marcar = (id, tipo, dados) => rpc(db, c.sst, "cam_documento_registrar", [id, tipo, dados]);
  const quem = "Protocolo da concessionária";

  const munck = await lancarLaudo("laudo_munck", "munck", dia(-90), dia(275));
  await marcar(munck, "entrega", { dia: dia(-85), quem });
  await marcar(munck, "copia", { dia: dia(-85) });
  await lancarLaudo("laudo_cesto", "cesto", dia(-6), dia(359)); // falta entregar e pôr a cópia: a tela pede os dois
  const escada = await lancarLaudo("laudo_escada", "escada giratória", dia(-345), dia(20));
  await marcar(escada, "entrega", { dia: dia(-340), quem });
  await marcar(escada, "copia", { dia: dia(-340) });

  await documento(db, c.sst, c.c1, "revisao_munck", {
    dia: dia(-52),
    validade: dia(128),
    horimetro: 2980,
    proximo_horimetro: 3480,
  });
  for (const [id, ha, km, vencimento, faltam] of [
    [c.c1, 60, 45000, dia(200), 6000],
    [c.c2, 190, 88420, dia(140), -420], // a revisão e o óleo já passaram
    [c.c3, 73, 132750, dia(-12), 6000],
  ]) {
    const proximo_km = km + faltam;
    const antes = { dia: dia(-ha), validade: dia(180 - ha), km: km - 4000, proximo_km };
    await documento(db, c.sst, id, "revisao_veiculo", antes);
    const etiqueta = foto(`Próxima troca: ${proximo_km.toLocaleString("pt-BR")} km`);
    await documento(db, c.sst, id, "oleo_filtros", {
      ...antes,
      validade: null,
      arquivo_ref: guardar("laudos", `${novoId()}-etiqueta.svg`, etiqueta, "image/svg+xml"),
    });
    await documento(db, c.sst, id, "licenciamento", { dia: dia(-300), validade: vencimento });
  }
}

// ─── As ferramentas e a manutenção ──────────────────────────────────────────

/** Do cadastro do site: [razão social, fantasia, telefone, CNPJ]. As chaves entram em `c`; o `fechado` não está ativo. */
const FORNECEDORES = {
  laboratorio: ["Vale Ensaios Ltda", "Laboratório Vale", "(31) 90000-0011", "11.111.111/0001-11"],
  afiacao: ["Afiação do Centro", null, "(31) 3000-0012", null],
  oficina: ["Mecânica Boa Estrada Ltda", "Oficina Boa Estrada", "(31) 90000-0013", null],
  ferragens: ["Ferragens Horizonte Ltda", null, null, "33.333.333/0001-33"],
  posto: ["Posto Planalto Ltda", "Posto Planalto", "(31) 3000-0014", null],
  fechado: ["Laboratório Antigo Ltda", null, null, null],
};
async function fornecedores(db, c) {
  for (const [chave, dados] of Object.entries(FORNECEDORES)) {
    c[chave] = novoId();
    await db.query(
      `insert into public.fornecedor (id, empresa_id, ativo, nome_razao, nome_fantasia, telefone, cnpj)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [c[chave], c.e1, chave !== "fechado", ...dados]
    );
  }
}

const VENCEU = { resposta: "quebrada", texto: "Venceu" };
const FALTA = { resposta: "falta", faltam: 1 };
/**
 * As que só o Caminhão 2 tem: [nome, quantas, o que a vistoria de hoje achou, o nome no cadastro antigo, os números de lá].
 * Cada número é uma peça daquele cadastro; "Laudo ..." é a que só tem o número do laudo.
 */
const SO_DO_2 = [
  ["Alicate amperímetro", 1, VENCEU, "VOLT-AMPERÍMETRO DIGITAL", ["VA-2071"]],
  ["Alicate hidráulico", 1, VENCEU, "ALICATE DE COMPRESSÃO HIDRÁULICO 12 T", ["AH-0093"]],
  ["Aterramento de baixa tensão", 1, VENCEU],
  [
    "Aterramento trifásico",
    1,
    VENCEU,
    "CONJUNTO DE ATERRAMENTO TEMPORÁRIO PARA MÉDIA TENSÃO TRIFÁSICO",
    ["AT-417"],
  ],
  ["Catraca grande (1500)", 2, VENCEU, "CATRACA PARA 1500 KG", ["CT-15", "CT-16"]],
  ["Cinta de 2 metros", 4, VENCEU, "ESTROPO CINTA TUBULAR 2 M", ["Laudo 2231/25"]],
  ["Corda da linha de vida", 1, VENCEU, "LINHA DE VIDA 30 M", ["LV-08"]],
  ["Detector de tensão", 1, VENCEU, "DETECTOR DE MT", ["DT-5530"]],
  ["Garra de cabo grosso", 2, VENCEU],
  ["Içador de poste", 1, VENCEU, "DISPOSITIVO PARA IÇAMENTO DE POSTE", ["IP-77"]],
  [
    "Lençol isolante",
    4,
    VENCEU,
    "LENÇOL DE BORRACHA ISOLANTE",
    ["LI-1", "LI-2", "LI-3", "LI-4", "LI-5", "LI-6"],
  ],
  ["Loadbuster", 1, VENCEU, "DISPOSITIVO DE ABERTURA EM CARGA", ["LB-3301"]],
  ["Luva isolante de alta tensão", 2, VENCEU, "LUVA ISOLANTE 17 KV", ["LA-118", "LA-119"]],
  [
    "Luva isolante de baixa tensão",
    4,
    VENCEU,
    "LUVA ISOLANTE 0,5 KV",
    ["LB-201", "LB-202", "LB-203", "LB-204"],
  ],
  ["Manga isolante", 2, VENCEU, "MANGA ISOLANTE CLASSE 2", ["MI-31", "MI-32"]],
  ["Moitão", 1, VENCEU, "MOITÃO DE 3 GORNES", ["MO-5"]],
  ["Sequencímetro", 1, VENCEU],
  ["Terrômetro", 1, VENCEU, "MEDIDOR DE RESISTÊNCIA DE TERRA", ["TR-640"]],
  ["Vara de manobra", 1, VENCEU, "BASTÃO DE MANOBRA COM CABEÇOTE", ["VM-0412"]],
  ["Vara telescópica", 1, VENCEU, "BASTÃO DE MANOBRA OU VARA TELESCÓPICA", ["VT-0088"]],
  ["Carretilha dupla ação", 2, { resposta: "manutencao", texto: "Roldana trincada" }],
  ["Serra de galho", 1, { resposta: "quebrada", texto: "Quebrou" }], // o botão QUEBROU do celular
  ["Serrote de poda", 1, { resposta: "quebrada", texto: "Cabo trincado" }],
  ["Dinamômetro grande", 1, "boa", "DINAMÔMETRO (750 KGF)", ["DN-21"]],
  ["Enxada", 1, FALTA],
  ["Foice", 1, FALTA],
  ["Garrafa térmica", 2, FALTA],
  ["Lanterna", 2, { resposta: "falta", faltam: 2 }],
  ["Lima", 1, FALTA],
  ["Marreta", 1, FALTA],
  ["Picareta", 1, FALTA],
  ["Trado", 1, "boa"],
  ["Vassoura", 1, "boa"],
];

/**
 * A lista de ferramentas, o que a vistoria achou, um envio que já voltou e outro que ainda está fora. Devolve as peças do
 * Caminhão 2 para o cadastro do Ferramental, que o pecasDoFerramental grava.
 */
export async function ferramentasEEnvios(db, c, guardar) {
  const so2 = { [c.c1]: 0, [c.c3]: 0 };
  const ids = await ferramentas(
    db,
    c,
    SO_DO_2.map(([nome, quantidade]) => ({
      nome,
      caminhao: true,
      eletricista: false,
      quantidade,
      por_caminhao: so2,
    }))
  );
  const conferir = async (caminhao, doNome, extra) => {
    const respostas = Object.entries(doNome).map(([nome, r]) => [ids[nome], r]);
    const { registros } = await enviar(
      db,
      c.cel,
      vistoria(caminhao, Object.fromEntries(respostas), extra)
    );
    if (!registros[0].ok || registros[0].separado)
      throw new Error(`a vistoria não entrou: ${registros[0].erro}`);
  };
  const irregulares = async () => (await rpc(db, c.sst, "cam_irregular", [c.e1])).ferramentas;
  const mandar = async (dados, series) => {
    const abertas = await irregulares();
    const itens = Object.entries(series).map(([nome, serie]) => {
      const { id, quantidade, texto } = abertas.find((f) => f.ferramenta === nome);
      return {
        pendencia_id: id,
        nome,
        quantidade,
        motivo: texto === "Venceu" ? "Laudo vencido" : texto,
        serie,
      };
    });
    return rpc(db, c.sst, "cam_manutencao_enviar", [c.e1, { id: novoId(), ...dados, itens }]);
  };

  // há duas semanas: as que foram e já voltaram, e as que ainda estão fora
  await conferir(
    c.c2,
    {
      "Serrote de poda": { resposta: "quebrada", texto: "Cabo solto" },
      "Dinamômetro grande": { resposta: "manutencao", texto: "Não marca o peso" },
      "Detector de tensão": VENCEU,
    },
    { inicio: haDias(16) }
  );
  await conferir(
    c.c3,
    { Cones: "boa", "Escada de extensão": VENCEU, "Cinto paraquedista": VENCEU },
    { inicio: haDias(16, 8) }
  );

  const voltou = await mandar(
    { tipo: "conserto", fornecedor_id: c.afiacao, saiu_em: dia(-15), volta_prevista: dia(-8) },
    { "Serrote de poda": "", "Dinamômetro grande": "DN-21" }
  );
  const [serrote, dinamometro] = voltou.itens;
  await rpc(db, c.sst, "cam_manutencao_voltou", [
    voltou.id,
    {
      dia: dia(-7),
      itens: [
        { id: serrote.id, fora: 1, sem_conserto: 1, texto: "Cabo trincado, não tem peça" },
        { id: dinamometro.id, fora: 1, boas: 1 },
      ],
    },
  ]);
  const nota = laudo("Nota de serviço", [
    "Afiação do Centro",
    "Dinamômetro grande: calibrado.",
    "Serrote de poda: sem conserto.",
  ]);
  await rpc(db, c.sst, "cam_manutencao_anexar", [
    voltou.id,
    guardar(`laudos/${c.e1}/${novoId()}-nota.pdf`, nota, "application/pdf"),
    "Nota do serviço.pdf",
  ]);
  await mandar(
    {
      tipo: "laboratorio",
      fornecedor_id: c.laboratorio,
      saiu_em: dia(-12),
      volta_prevista: dia(3),
    },
    { "Detector de tensão": "DT-5530", "Cinto paraquedista": "CP-04, CP-05" }
  );

  // hoje: a primeira vistoria inteira do Caminhão 2, e dois defeitos no checklist
  const deHoje = Object.fromEntries(SO_DO_2.map(([nome, , achou]) => [nome, achou]));
  await conferir(c.c2, {
    ...deHoje,
    "Detector de tensão": "na_manutencao",
    Cones: { resposta: "falta", faltam: 6 },
    "Cinto paraquedista": "boa",
  });
  await enviar(db, c.cel, [
    problema(c.c2, "pneus_tras_motorista", { texto: "Um pneu está careca" }),
    problema(c.c2, "luz_freio_setas", { texto: "A seta da direita não acende" }),
  ]);

  return SO_DO_2.flatMap(([, , , descricao, numeros = []]) =>
    numeros.map((numero) => ({
      id: novoId(),
      descricao,
      localizacao: "Caminhão BBB2B22",
      quantidade_estoque: 1,
      data_vencimento_laudo: dia(-20),
      ...(numero.startsWith("Laudo ")
        ? { numero_laudo: numero.slice(6), quantidade_estoque: 4 }
        : { numero_serie: numero }),
    }))
  );
}

async function tudoEntrou(db) {
  const separados = await todos(db, "select erro from public.cam_envio where separado is not null");
  if (separados.length) throw new Error(`não entrou: ${separados[0].erro}`);
}

/** O guia do Caminhão 2: João respondeu, com o técnico ao lado, uma semana antes ou no começo do mês. */
async function guiaFeito(db, c, guardar) {
  const passaram = Math.min(8, Number(dia().slice(8)) - 1);
  const inicio = passaram ? haDias(passaram, 8) : agora(20);
  const feito_por = { id: c.joao, nome: "João Motorista", cpf: c.cpf.joao };
  const ruim = (item, texto, extra) => ({
    resposta: "nao_conforme",
    problema_id: novoId(),
    item,
    texto,
    ...extra,
  });
  const espelho = ruim("direcao_vidro_espelho", "Espelhos: Quebrado");
  const banco = ruim("guia:16.25", "Rasgado", { da_para_usar: true });
  const g = await guia(
    db,
    c.c2,
    { inicio, tecnico_id: c.tiago, feito_por },
    {
      16.24: espelho,
      16.25: banco,
      16.16: { resposta: "nao_se_aplica" },
      16.17: { resposta: "nao_se_aplica" },
    }
  );
  let hora = Date.parse(inicio);
  g.dados.itens.forEach((i, n) => {
    hora = Math.min(hora + [18, 41, 26, 33, 55][n % 5] * 1000, Date.now());
    i.em = new Date(hora).toISOString();
  });
  g.dados.fim = g.dados.itens.at(-1).em;

  const defeitos = [
    ["16.24", "Espelho quebrado"],
    ["16.25", "Banco rasgado"],
  ].map(([chave, mostra]) => {
    const { problema_id, item, texto, da_para_usar, em } = g.dados.itens.find(
      (i) => i.chave === chave
    );
    const arquivo = { id: novoId(), ponto: "dano", n: 1, sha256: sha(mostra), tirada_em: em };
    const extra = { texto, da_para_usar, feito_em: em, feito_por, arquivos: [arquivo] };
    const registro = { ...problemaDoGuia(c.c2, chave, item, extra), id: problema_id };
    return { registro, arquivo, bytes: foto(mostra) };
  });
  await enviar(db, c.cel, [...defeitos.map((d) => d.registro), g]);
  await tudoEntrou(db);
  for (const { arquivo, bytes } of defeitos) {
    const ref = guardar("campo-arquivos", `${arquivo.id}.svg`, bytes, "image/svg+xml");
    const chegou = [arquivo.id, ref, "image/jpeg", bytes.length, arquivo.sha256];
    await srv(db, "cam_arquivo_chegou", chegou);
  }
  // entrou agora, mas conta como se tivesse chegado na hora em que acabou
  await noPassado(
    db,
    "update public.cam_guia set sem_internet = false, chegou_em = fim where id = $1",
    [g.id]
  );

  await rpc(db, c.gestor, "cam_registrar_conserto", [
    espelho.problema_id,
    {
      feito: "Trocado o espelho do lado do passageiro",
      pecas: "Espelho retrovisor",
      quem_fez: "Oficina Boa Estrada",
      dia: dia(-Math.max(0, passaram - 3)),
      pode_voltar: true,
      foto_ref: guardar(
        "inspecoes",
        `${novoId()}-espelho.svg`,
        foto("Espelho novo"),
        "image/svg+xml"
      ),
    },
  ]);
}

/** `guardar(balde, nome, bytes, mime)` põe o arquivo no Storage de mentira e devolve "balde/empresa/nome". */
export async function empresaDeMentira(db, guardar) {
  const c = await cenario(db);
  await db.query(
    `update public.empresa set nome = $2, razao_social = $2 || ' Construções Elétricas Ltda', cnpj = '12.345.678/0001-95',
       endereco = 'Rua das Palmeiras', numero = '120', bairro = 'Distrito Industrial', cidade = 'Vale Claro', estado = 'MG',
       cep = '30000-000' where id = $1`,
    [c.e1, EMPRESA]
  );
  const daEmpresa = (balde, nome, bytes, mime) => guardar(`${balde}/${c.e1}/${nome}`, bytes, mime);
  await pessoas(db, c);
  await caminhoes(db, c);
  await turmas(db, c);
  await laudosEDatas(db, c, daEmpresa);
  await rpc(db, c.sst, "cam_guias_ligar", [c.e1, true]);
  await guiaFeito(db, c, daEmpresa);
  await fornecedores(db, c);
  daEmpresa("inspecoes", "cones.jpg", foto("Cones"), "image/svg+xml"); // a foto que ferramentas() cadastra
  return c;
}

const COM_LAUDO = [
  { nome: "Vara de manobra", caminhao: true, quantidade: 2 },
  { nome: "Detector de tensão", caminhao: true },
  { nome: "Luva isolante de alta tensão", eletricista: true },
  { nome: "Vara telescópica", caminhao: true },
  { nome: "Bastão pega-tudo" }, // não é do caminhão nem do eletricista: só na vistoria dos laudos
].map((f, i) => ({ ...f, laudo: true, ordem: i + 1 }));

/** As ferramentas com laudo e três vistorias delas: a do estoque já lida, a do Caminhão 1 por ler e a do 2 pela metade. */
export async function laudosDasFerramentas(db, c, guardar) {
  // a que já está na lista, porque ferramentasEEnvios a pôs, ganha a marca do laudo e entra também no Caminhão 1
  const { itens: antes } = await rpc(db, c.sst, "cam_ferramentas", [c.e1]);
  const lista = COM_LAUDO.map((f) => {
    const id = antes.find((a) => a.nome === f.nome)?.id;
    return id ? { id, laudo: true, ordem: f.ordem, por_caminhao: { [c.c3]: 0 } } : f;
  });
  const { itens } = await rpc(db, c.sst, "cam_ferramentas_salvar", [c.e1, lista]);
  const ids = Object.fromEntries(itens.map((i) => [i.nome, i.id]));

  // De cada unidade, `numero` e `vence` (em dias) são o que a foto da etiqueta mostra: sem eles, ela ainda não chegou.
  const olhar = async (vez, nome, unidades, quantas = unidades.length) => {
    const id = novoId();
    const chave = ids[nome] ?? "tacografo";
    const fotos = unidades
      .flatMap(({ numero, vence, motivo }, i) => [
        { n: i + 1, ponto: chave, desenho: foto(nome) },
        {
          n: i + 1,
          ponto: `laudo:${chave}`,
          motivo,
          desenho: numero && foto(`Nº ${numero}`, `Vence em ${br(dia(vence))}`),
        },
      ])
      .map((f) => ({
        ...f,
        id: novoId(),
        sha256: f.motivo ? null : sha(novoId()),
        tirada_em: vez.fim,
      }));
    const dados = {
      ...vez,
      chave,
      nome,
      quantas,
      unidades: unidades.map(({ texto }, i) => ({
        n: i + 1,
        resposta: texto ? "ruim" : "boa",
        texto,
      })),
      arquivos: fotos.map(({ desenho, ...f }) => f),
    };
    await enviar(db, c.cel, { id, tipo: "laudo", dados });
    for (const { id: arquivo, desenho, sha256 } of fotos.filter((f) => f.desenho)) {
      const ref = guardar(`campo-arquivos/${c.e1}/${arquivo}.svg`, desenho, "image/svg+xml");
      await srv(db, "cam_arquivo_chegou", [arquivo, ref, "image/jpeg", desenho.length, sha256]);
    }
    for (const [i, u] of unidades.entries())
      if (u.lida) await rpc(db, c.sst, "cam_laudo_anotar", [id, i + 1, u.numero, dia(u.vence)]);
  };
  const vez = (caminhao_id, chave, nome, inicio) => ({
    vistoria_id: novoId(),
    caminhao_id,
    feito_por: { id: c[chave], nome, cpf: c.cpf[chave] },
    inicio,
    fim: new Date(Date.parse(inicio) + 26 * 60e3).toISOString(),
  });
  const SEM = { motivo: "Não tem etiqueta" };
  const LUVA = "Luva isolante de alta tensão";

  const estoque = vez("estoque", "almir", "Almir Costa", haDias(2, 14));
  await olhar(estoque, "Vara de manobra", [
    { numero: "90180", vence: -8, lida: true },
    { numero: "90184", vence: 75, lida: true },
  ]);
  await olhar(estoque, "Detector de tensão", []);
  await olhar(estoque, LUVA, [
    { numero: "LV-2207", vence: 19, lida: true, texto: "Furada na ponta do dedo" },
  ]);
  await olhar(estoque, "Vara telescópica", [SEM]);
  await olhar({ ...estoque, terminou: true }, "Bastão pega-tudo", [
    { numero: "BP 0031", vence: 140, lida: true },
  ]);

  const primeiro = vez(c.c1, "joao", "João Motorista", haDias(1, 7));
  await olhar(primeiro, "Vara de manobra", [
    { numero: "90181", vence: 12 },
    { numero: "90182", vence: -40, texto: "Quebrou a ponta, e o engate está frouxo" },
    SEM,
  ]);
  await olhar(primeiro, "Detector de tensão", [{}]);
  await olhar(primeiro, LUVA, [
    { numero: "LV-2201", vence: 190, lida: true },
    { numero: "LV-2202", vence: 190 },
  ]);
  await olhar(primeiro, "Vara telescópica", []);
  await olhar({ ...primeiro, terminou: true }, "Tacógrafo", [
    { numero: "7.411.902-5", vence: 310 },
  ]);

  const segundo = vez(c.c2, "tiago", "Tiago Campos", agora(45));
  await olhar(segundo, "Vara de manobra", [{ numero: "90190", vence: 88 }], 2);
  await tudoEntrou(db);
}

/** O cadastro do Ferramental, que a aba Laudos lê direto da tabela. `mais`: outras peças, além destas. */
export async function pecasDoFerramental(db, c, mais = []) {
  let numero = 4100;
  const peca = (descricao, numero_laudo, vence, resto) => ({
    id: novoId(),
    descricao,
    ativo: true,
    laudo_obrigatorio: true,
    numero_laudo,
    data_vencimento_laudo: vence === null ? null : dia(vence),
    localizacao: null,
    funcionario_id: null,
    numero_serie: `NS-${(numero += 7)}`,
    ...resto,
  });
  const em = (localizacao) => ({ localizacao });
  const com = (chave, funcionario_nome) => ({ funcionario_id: c[chave], funcionario_nome });
  const VARA = "BASTÃO DE MANOBRA COM 6 ELEMENTOS 8,15 M";
  const LUVA = "LUVA DE BORRACHA ISOLANTE 17 KV CLASSE 2";
  const GATO =
    "DISPOSITIVO PARA IÇAMENTO DE POSTE DT E CC COM LAUDO DE CAPACIDADE DE CARGA (TIPO GATO)";
  const pecas = [
    peca(VARA, "90180", -8),
    peca(VARA, "90184", 75),
    peca(VARA, "90181", 12, em("AAA-1A11")),
    peca(VARA, "90182", -40, em("AAA-1A11")),
    peca(VARA, "90190", 88, em("BBB2B22")),
    peca(GATO, "9999-0001/ART-EX-2025", 0, em("AAA-1A11")),
    peca(GATO, null, null, em("BBB2B22")),
    peca("DETECTOR DE MT 1 A 69 KV", "D-0417", -95, em("AAA-1A11")),
    peca("DETECTOR DE MT 1 A 69 KV", "D-0418", 210, em("EEE4E44")),
    peca(LUVA, "LV-2201", 190, com("joao", "João Motorista")),
    peca(LUVA, "LV-2202", 190, com("joao", "João Motorista")),
    peca(LUVA, "LV-2207", 19),
    peca(LUVA, null, 30, com("ana", "Ana da Turma")),
    peca("BASTÃO PEGA-TUDO", "BP 0031", 140),
    peca("BASTÃO DE MANOBRA OU VARA TELESCÓPICA", null, null, { numero_serie: null }),
    ...mais,
  ];
  for (const [i, p] of pecas.entries()) {
    const linha = { empresa_id: c.e1, codigo: `FER-${i + 1}`, ...p };
    const colunas = Object.keys(linha);
    const valores = colunas.map((_, n) => `$${n + 1}`);
    await db.query(
      `insert into public.ferramenta (${colunas}) values (${valores})`,
      Object.values(linha)
    );
  }
}

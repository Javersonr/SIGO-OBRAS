// A empresa de mentira do servidor.mjs: três caminhões, a equipe, os laudos e as datas de cada um, e o guia que já foi feito
// neste mês. Tudo inventado. Entra pelas mesmas funções que as telas e o celular chamam.
//   Caminhão 1: completo; o munck passou da idade, a escada vence em 20 dias e o guia do mês está por fazer
//   Caminhão 2: sem munck, com o guia feito; dos dois Não Conformes, um já foi consertado
//   Caminhão 3: licenciamento vencido, parado pelo Sistema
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
  guia,
  haDias,
  noPassado,
  novoId,
  problemaDoGuia,
  rpc,
  sha,
  srv,
  todos,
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
const foto = (texto) =>
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600">
    <rect width="800" height="600" fill="#475569"/><rect x="60" y="60" width="680" height="480" rx="24" fill="#cbd5e1"/>
    <g font-family="sans-serif" text-anchor="middle" fill="#1e293b">
      <text x="400" y="290" font-size="44" font-weight="700">${texto}</text>
      <text x="400" y="350" font-size="26">Foto de mentira, só para teste</text></g></svg>`);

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
  for (const [id, ha, km, vencimento] of [
    [c.c1, 60, 45000, dia(200)],
    [c.c2, 41, 88420, dia(140)],
    [c.c3, 73, 132750, dia(-12)],
  ]) {
    const antes = { dia: dia(-ha), validade: dia(180 - ha), km: km - 4000, proximo_km: km + 6000 };
    await documento(db, c.sst, id, "revisao_veiculo", antes);
    const etiqueta = foto(`Próxima troca: ${(km + 6000).toLocaleString("pt-BR")} km`);
    await documento(db, c.sst, id, "oleo_filtros", {
      ...antes,
      validade: null,
      arquivo_ref: guardar("laudos", `${novoId()}-etiqueta.svg`, etiqueta, "image/svg+xml"),
    });
    await documento(db, c.sst, id, "licenciamento", { dia: dia(-300), validade: vencimento });
  }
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
  const separados = await todos(db, "select erro from public.cam_envio where separado is not null");
  if (separados.length) throw new Error(`o guia não entrou: ${separados[0].erro}`);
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
  daEmpresa("inspecoes", "cones.jpg", foto("Cones"), "image/svg+xml"); // a foto que ferramentas() cadastra
  return c;
}

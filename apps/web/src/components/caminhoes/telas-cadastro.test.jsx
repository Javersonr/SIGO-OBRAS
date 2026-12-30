import React from "react";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

// Sem DOM os efeitos não rodam: a leitura do banco chega pronta, e a folha lateral desenha o que tem dentro.
const banco = vi.hoisted(() => ({}));
vi.stubGlobal("window", {
  self: 1,
  top: 1,
  location: { hostname: "www.sigoobras.com.br", origin: "https://www.sigoobras.com.br" },
});
afterAll(() => vi.unstubAllGlobals());
vi.mock("@/api/sigoClient", () => ({ sigo: {}, supabase: {}, resolveStorageUrl: vi.fn() }));
vi.mock("@/lib/caminhoes/dados", async (original) => ({
  ...(await original()),
  lerCadastro: () => banco.cadastro,
  lerFerramentas: () => banco.ferramentas,
  lerFerramentasDoSigo: () => banco.doSigo,
  lerMes: () => banco.mes,
}));
vi.mock("./comum", async (original) => ({
  ...(await original()),
  useDados: (ler) => ({
    dados: banco.semResposta ? null : ler(),
    erro: banco.erro,
    carregando: Boolean(banco.carregando),
    recarregar: vi.fn(),
  }),
}));
vi.mock("@/components/ui/sheet-modal", () => ({
  default: ({ title, subtitle, children, footer }) => (
    <section>
      <h2>{title}</h2>
      <p>{subtitle}</p>
      {children}
      {footer}
    </section>
  ),
}));
// a janela do Radix também não desenha sem DOM
vi.mock("@/components/ui/dialog", () => {
  const Parte = ({ children }) => <div>{children}</div>;
  return {
    Dialog: ({ open, children }) => open && <div>{children}</div>,
    DialogContent: Parte,
    DialogDescription: Parte,
    DialogFooter: Parte,
    DialogHeader: Parte,
    DialogTitle: Parte,
  };
});
vi.mock("@/components/seguranca/SolicitarEntregaCaminhaoModal", () => ({ default: () => null }));
// sem DOM o React avisa do useLayoutEffect do campo de telefone; qualquer outro aviso dele é defeito da tela
vi.spyOn(console, "error").mockImplementation((...aviso) => {
  if (!String(aviso[0]).includes("useLayoutEffect")) throw new Error(aviso.join(" "));
});

const { default: Cadastro } = await import("./Cadastro");
const { default: Caminhoes } = await import("./Caminhoes");
const { CancelarCelular } = await import("./Celulares");
const { default: PedirMotivoDialog } = await import("@/components/shared/PedirMotivoDialog");
const { default: PorEquipe, LinhaDaEquipe } = await import("./PorEquipe");
const {
  default: Ferramentas,
  Edicao,
  Linha,
  RegraDaFoto,
  TrazerDoSigo,
  Varias,
} = await import("./Ferramentas");
const { default: Ficha } = await import("./Ficha");
const { default: Mes } = await import("./Mes");
const { default: Pessoas } = await import("./Pessoas");

const FICHA = {
  caminhao_id: "c1",
  apelido: "Caminhão 1",
  no_checklist: true,
  tem_munck: true,
  tem_cesto: false,
  tem_escada: true,
  tem_cabine: false,
  tem_banheiro: false,
  tem_tacografo: false,
  locado: false,
  sem_uso_desde: null,
  sem_uso_motivo: null,
  alterado_por: "sst@um.test",
};
const CAMINHAO = {
  id: "c1",
  placa: "AAA1A11",
  modelo: "Modelo A",
  marca: null,
  ano: null,
  km_atual: 1010,
  ficha: FICHA,
  pessoas: [
    { funcionario_id: "f1", nome: "João Motorista", papeis: ["dirige"] },
    { funcionario_id: "f2", nome: "Pedro Operador", papeis: ["opera", "turma"] },
  ],
};
const SEM_FICHA = { ...CAMINHAO, id: "c2", placa: "BBB2B22", ficha: null, pessoas: [] };
const pessoa = (id, nome) => ({ id, nome, funcao: null, tem_telefone: false });
const LINK = "0123456789abcdef0123456789abcdef";
const APARELHO = {
  id: "a1",
  nome: "João Motorista",
  descricao: "SM-A145M, Android 14",
  entrou_em: "2026-12-01T12:00:00+00:00",
  ultimo_contato: "2026-12-23T02:30:00+00:00",
  vencido: false,
  versao: "t",
  relogio_s: 0,
  cancelado_em: null,
  cancelado_por: null,
  cancelado_motivo: null,
};
const FERRAMENTA = {
  id: "t1",
  nome: "Alicate universal",
  nome_lista: null,
  caminhao: true,
  eletricista: false,
  quantidade: 2,
  quantidade_eletricista: 1,
  foto_ref: "inspecoes/e1/alicate.jpg",
  ordem: 1,
  ativo: true,
  por_caminhao: {},
};
const LUVA = {
  ...FERRAMENTA,
  id: "t2",
  nome: "Luva isolante",
  caminhao: false,
  eletricista: true,
  foto_ref: null,
};
const SEM_DONO = { ...FERRAMENTA, id: "t3", nome: "Cavadeira", caminhao: false, foto_ref: null };
const FORA_DA_LISTA = { ...FERRAMENTA, id: "t4", nome: "Foice", ativo: false };
const OS_DOIS = [
  { id: "c1", apelido: "Caminhão 1" },
  { id: "c2", apelido: "Caminhão 2" },
];
const ferramentas = (extra) => ({
  posso_editar: true,
  foto: "todas",
  caminhoes: OS_DOIS,
  eletricistas: 1,
  itens: [FERRAMENTA, LUVA, SEM_DONO, FORA_DA_LISTA],
  ...extra,
});
const cadastro = (extra) => ({
  posso_editar: true,
  config: { ativo: true, avisos: false },
  faltas: [],
  gestor: { email: "gestor@um.test", nome: "Gil Gestor", telefone: "31900000001" },
  substituto: null,
  caminhoes: [CAMINHAO],
  funcionarios: [
    pessoa("f1", "João Motorista"),
    pessoa("f2", "Pedro Operador"),
    pessoa("f3", "Novato"),
  ],
  usuarios: [
    { email: "gestor@um.test", nome: "Gil Gestor", telefone: null, perfil: "Gestor" },
    { email: "substituto@um.test", nome: "Sara Substituta", telefone: null, perfil: "Gestor" },
  ],
  aparelhos: [APARELHO],
  link: LINK,
  dias: [{ dia: "2026-12-25", trabalha: false, motivo: "feriado" }],
  feriados: ["2026-12-25", "2027-01-01"],
  ...extra,
});
const SO_VE = {
  posso_editar: false,
  funcionarios: null,
  usuarios: null,
  aparelhos: null,
  link: null,
};
const DESLIGADO = { config: { ativo: false, avisos: false }, link: null };
const falta = (tipo, frase, grave = false, caminhao_id = null) => ({
  tipo,
  caminhao_id,
  grave,
  texto: frase,
});

const abrir = (dados, props) => {
  banco.cadastro = dados;
  if (dados) banco.ferramentas = ferramentas({ posso_editar: dados.posso_editar });
  return renderToStaticMarkup(
    <Cadastro
      empresaAtiva={{ id: "e1" }}
      user={{}}
      versao={0}
      aoMudar={() => {}}
      onNovo={() => {}}
      onEditar={() => {}}
      {...props}
    />
  );
};
const texto = (html) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const botoes = (html) =>
  [...html.matchAll(/<button([^>]*)>(.*?)<\/button>/gs)].map(([, attrs, dentro]) => ({
    nome: texto(dentro) || attrs.match(/aria-label="([^"]*)"/)?.[1],
    travado: /\sdisabled=""/.test(attrs),
  }));
const nomes = (html) => botoes(html).map((b) => b.nome);
const botao = (html, nome) => botoes(html).find((b) => b.nome === nome);
/** O texto dos botões ligados. */
const marcados = (html) =>
  [...html.matchAll(/aria-pressed="true"[^>]*>(.*?)<\/button>/gs)].map((m) => texto(m[1]));

beforeEach(() => {
  for (const x of Object.keys(banco)) delete banco[x];
});

describe("Cadastro", () => {
  it("espera a leitura, e mostra o erro do banco como veio", () => {
    expect(texto(abrir(null))).toBe("Carregando...");
    banco.erro = new Error("Você não tem permissão para ver isto.");
    expect(texto(abrir(null))).toBe("Você não tem permissão para ver isto.");
  });

  it("segue a ordem do dia de quem vai ligar", () => {
    const html = abrir(cadastro({ faltas: [falta("sem_gestor", "Uma falta.")] }));
    expect([...html.matchAll(/<h2[^>]*>(.*?)<\/h2>/g)].map((m) => texto(m[1]))).toEqual([
      "Falta completar",
      "Caminhões",
      "Ferramentas",
      "Gestor e substituto",
      "Celulares",
      "Dias sem trabalho",
      "Ligar",
    ]);
  });

  it("com a equipe, mostra quem inspeciona, perto de quem decide, e o botão de escolher", () => {
    const equipe = [{ id: "f3", nome: "Novato", papel: "almoxarife" }];
    const html = abrir(cadastro({ equipe }));
    expect(texto(html)).toMatch(
      /Salvar gestor e substituto Quem inspeciona Só eles conferem .* Novato , almoxarife Escolher quem inspeciona Celulares/
    );
    const ninguem = abrir(cadastro({ equipe: [] }));
    expect(texto(ninguem)).toContain("a turma confere as ferramentas do caminhão.");
    const olha = abrir(cadastro({ ...SO_VE, equipe }));
    expect(texto(olha)).toContain("Novato , almoxarife");
    expect(nomes(olha)).not.toContain("Escolher quem inspeciona");
    // banco sem a 0199: a parte não existe
    expect(texto(abrir(cadastro()))).not.toContain("Quem inspeciona");
  });

  it("quem só vê lê tudo, sem campo, e o único botão abre a lista de ferramentas", () => {
    const html = abrir(
      cadastro({
        ...SO_VE,
        faltas: [
          falta("sem_encarregado", "Caminhão 1: falta o encarregado.", false, "c1"),
          falta(
            "sem_celular",
            "Caminhão 1: ninguém da equipe entrou pelo celular ainda.",
            false,
            "c1"
          ),
        ],
      })
    );
    expect(html).not.toMatch(/<(input|textarea|select)\b/);
    expect(nomes(html)).toEqual(["Ver as ferramentas"]);
    for (const t of [
      "Caminhão 1: falta escolher o encarregado.",
      "AAA1A11 · Modelo A · 1.010 km",
      "Gil Gestor, (31) 90000-0001",
      "25/12/2026, sexta-feira",
      "feriado",
    ])
      expect(texto(html)).toContain(t);
  });

  it("falta grave impede ligar e diz qual é; a outra pode esperar", () => {
    const html = abrir(
      cadastro({
        ...DESLIGADO,
        gestor: null,
        faltas: [
          falta("sem_gestor", "Escolha o gestor que decide, com telefone.", true),
          falta("sem_encarregado", "Caminhão 1: falta o encarregado.", false, "c1"),
        ],
      })
    );
    expect(texto(html)).toContain(
      "Falta para ligar Impede ligar Escolha o gestor que decide, com telefone. Resolver " +
        "Pode esperar Caminhão 1: falta escolher o encarregado. As vistorias funcionam sem isto. Resolver"
    );
    expect(texto(html)).toContain("Para ligar, falta: Escolha o gestor que decide, com telefone.");
    expect(botao(html, "Ligar o checklist").travado).toBe(true);
    expect(botao(html, "Ligar os avisos").travado).toBe(true);
    expect(botao(html, "Mandar um aviso de teste").travado).toBe(true);
  });

  it("a falta que se resolve em outro lugar diz onde; a que a tela não conhece mostra só a frase", () => {
    const html = abrir(
      cadastro({
        faltas: [
          falta("encarregado_sem_telefone", "Caminhão 1: o encarregado está sem telefone.", false),
          falta("uma_nova", "Uma falta nova."),
          falta("ferramenta_sem_foto", "2 ferramentas estão sem foto."),
          falta("sem_cpf", "Sem CPF certo no cadastro de funcionários: Novato."),
        ],
      })
    );
    expect(texto(html)).toContain(
      "Sem CPF certo no cadastro de funcionários: Novato. Escreva o CPF na aba Funcionários."
    );
    expect(texto(html)).toContain(
      "Pode esperar 2 ferramentas estão sem foto. Resolver " +
        "Pode esperar Caminhão 1: o encarregado está sem telefone. " +
        "Escreva o telefone dele na aba Funcionários. " +
        "Pode esperar Uma falta nova."
    );
  });

  it("ninguém marcado em três caminhões: as ferramentas vêm antes, e quem usa é um aviso só", () => {
    const caminhoes = ["c1", "c2", "c3"].map((id, i) => ({
      ...CAMINHAO,
      id,
      pessoas: [],
      ficha: { ...FICHA, caminhao_id: id, apelido: `Caminhão ${i + 1}` },
    }));
    const faltas = [
      ...["sem_dirige", "sem_opera", "sem_encarregado"].flatMap((tipo) =>
        caminhoes.map((c) => falta(tipo, `${c.ficha.apelido}: falta.`, false, c.id))
      ),
      falta("ferramenta_sem_foto", "117 ferramentas estão sem foto."),
    ];
    expect(texto(abrir(cadastro({ caminhoes, faltas })))).toContain(
      "Falta completar Pode esperar 117 ferramentas estão sem foto. Resolver " +
        "Pode esperar Falta escolher o motorista, o operador e o encarregado: Caminhão 1, Caminhão 2 e Caminhão 3. " +
        "Toque em Quem usa, no caminhão. As vistorias funcionam sem isto. Resolver Caminhões"
    );
  });

  it("sem falta grave, libera o botão de ligar", () => {
    const html = abrir(cadastro(DESLIGADO));
    expect(texto(html)).toContain("Não falta nada. Já pode ligar, no fim desta página.");
    expect(botao(html, "Ligar o checklist").travado).toBe(false);
    expect(botao(html, "Mandar um aviso de teste").travado).toBe(false);
  });

  it("ligado: oferece desligar e ligar os avisos em separado", () => {
    const html = abrir(cadastro());
    expect(texto(html)).toContain("Cadastro completo. O checklist está ligado.");
    expect(botao(html, "Desligar o checklist").travado).toBe(false);
    expect(botao(html, "Ligar os avisos").travado).toBe(false);
    expect(nomes(abrir(cadastro({ config: { ativo: true, avisos: true } })))).toContain(
      "Desligar os avisos"
    );
  });

  it("o cartão do caminhão diz o que ele tem, quem usa e o que falta escolher", () => {
    const html = abrir(cadastro());
    expect(texto(html)).toContain(
      "Caminhão 1 AAA1A11 · Modelo A · 1.010 km No checklist Tem munck e escada " +
        "Dirige João Motorista Opera o munck Pedro Operador Turma Pedro Operador Encarregado Falta escolher"
    );
    for (const b of ["Ficha", "Quem usa", "QR para imprimir", "Editar", "Desativar"])
      expect(nomes(html)).toContain(b);
  });

  it("caminhão sem ficha pede a ficha antes de tudo: não tem QR nem quem usa", () => {
    const html = abrir(cadastro({ caminhoes: [SEM_FICHA] }));
    expect(texto(html)).toContain("BBB2B22 Modelo A · 1.010 km Falta a ficha");
    expect(nomes(html)).toContain("Fazer a ficha");
    expect(nomes(html)).not.toContain("QR para imprimir");
    expect(nomes(html)).not.toContain("Quem usa");
  });

  it("caminhão sem uso diz desde quando e por quê", () => {
    const ficha = { ...FICHA, sem_uso_desde: "2026-12-20", sem_uso_motivo: "na oficina" };
    const html = abrir(cadastro({ caminhoes: [{ ...CAMINHAO, ficha }] }));
    expect(texto(html)).toContain("Sem uso desde 20/12/2026: na oficina");
  });

  it("o gestor sem a permissão só acha a tela pelo aviso, e quem escolhe fica sabendo", () => {
    const frase = "Para achar esta tela pelo menu, a pessoa precisa da permissão";
    expect(texto(abrir(cadastro()))).toContain(frase);
    expect(texto(abrir(cadastro(SO_VE)))).not.toContain(frase);
  });

  it("novo e editar só aparecem se a página trouxe o formulário", () => {
    expect(nomes(abrir(cadastro()))).toEqual(expect.arrayContaining(["Novo caminhão", "Editar"]));
    const html = abrir(cadastro(), { onNovo: undefined, onEditar: undefined });
    expect(nomes(html)).not.toContain("Novo caminhão");
    expect(nomes(html)).not.toContain("Editar");
    expect(nomes(html)).toContain("Solicitar entrega de itens");
  });
});

describe("a aba inteira", () => {
  const aba = () => renderToStaticMarkup(<Caminhoes empresaAtiva={{ id: "e1" }} user={{}} />);

  it("a leitura que falhou tem como tentar de novo, e o botão espera enquanto lê", () => {
    banco.semResposta = true;
    banco.erro = new Error("Sem internet. Confira e tente de novo.");
    expect(texto(aba())).toBe("Sem internet. Confira e tente de novo. Tentar de novo");
    expect(botao(aba(), "Tentar de novo").travado).toBe(false);
    banco.carregando = true;
    expect(botao(aba(), "Tentar de novo").travado).toBe(true);
  });
});

describe("Celulares", () => {
  it("um link só para a equipe: o quadrado, os três passos, copiar e trocar", () => {
    const html = abrir(cadastro());
    const cartao = html.slice(html.indexOf("Link da equipe"), html.indexOf("já entraram</h3>"));
    expect(cartao).toContain("<canvas");
    expect(cartao.match(/<li/g)).toHaveLength(3);
    expect(texto(cartao)).toContain("Cada um digita o nome, o CPF e a placa do caminhão.");
    expect(nomes(cartao)).toEqual(["Copiar o link", "Trocar o link"]);
  });

  it("com o checklist desligado não há link, e a tela diz quando ele aparece", () => {
    const html = abrir(cadastro({ ...DESLIGADO, aparelhos: [] }));
    expect(texto(html)).toContain(
      "O link da equipe aparece aqui quando o checklist for ligado. " +
        "Celulares que já entraram Nenhum celular entrou ainda."
    );
    expect(html).not.toContain("<canvas");
    expect(nomes(html)).not.toContain("Trocar o link");
  });

  it("nada ensina o jeito antigo, de preparar cada celular com um código", () => {
    const tudo = texto(abrir(cadastro()) + abrir(cadastro(DESLIGADO)));
    expect(tudo).not.toMatch(/convite|preparar|liberar|código aberto|outro código/i);
  });

  it("lista os aparelhos, com hora de Brasília, relógio errado, vencido e cancelado", () => {
    const html = abrir(
      cadastro({
        aparelhos: [
          { ...APARELHO, relogio_s: 300 },
          { ...APARELHO, id: "a2", nome: "Pedro Operador", vencido: true },
          {
            ...APARELHO,
            id: "a3",
            nome: "Ana da Turma",
            cancelado_em: "2026-12-22T15:00:00+00:00",
            cancelado_por: "Rita da Segurança",
            cancelado_motivo: "perdeu na obra",
          },
        ],
      })
    );
    const t = texto(html);
    expect(t).toContain("SM-A145M, Android 14 Último contato: 22/12/2026 23:30");
    expect(t).toContain("Relógio atrasado 5 min");
    expect(t).toContain("60 dias sem contato: precisa entrar de novo");
    expect(t).toContain("Cancelado em 22/12/2026 por Rita da Segurança: perdeu na obra");
    expect(nomes(html).filter((b) => b === "Cancelar este celular")).toHaveLength(2);
  });

  it("o celular não tem dono: a lista explica o nome, e cancelar vale para quem usa", () => {
    expect(texto(abrir(cadastro()))).toContain(
      "Celulares que já entraram O mesmo celular serve a qualquer um da equipe. " +
        "O nome é de quem entrou nele pelo link. João Motorista SM-A145M, Android 14"
    );
    const janela = texto(renderToStaticMarkup(<CancelarCelular aparelho={APARELHO} />));
    expect(janela).toContain(
      "Cancelar o celular em que João Motorista entrou? " +
        "Ninguém mais abre o checklist nele sem entrar de novo pelo link."
    );
    expect(janela).not.toContain("celular de João");
  });

  it("na janela de cancelar o celular, só o botão que cancela começa com Cancelar", () => {
    const janela = renderToStaticMarkup(<CancelarCelular aparelho={APARELHO} />);
    expect(nomes(janela)).toEqual(["Voltar", "Cancelar o celular"]);
    expect(texto(janela)).toContain("Por que está cancelando?");
    // nas outras telas do SIGO, que não escolhem o texto, nada muda
    const outra = renderToStaticMarkup(<PedirMotivoDialog aberto titulo="Revogar?" />);
    expect(nomes(outra)).toEqual(["Cancelar", "Confirmar"]);
  });
});

describe("Ficha e Quem usa", () => {
  const nada = { aoFechar: () => {}, aoSalvar: () => {} };

  it("a ficha pergunta o que o caminhão tem, com Sim e Não escritos", () => {
    const t = texto(renderToStaticMarkup(<Ficha caminhao={CAMINHAO} {...nada} />));
    for (const linha of [
      "Entra no checklist Sim",
      "Tem munck Sim",
      "Tem cesto Não",
      "Tem escada A que fica presa no caminhão. Escada solta entra em Ferramentas. Sim",
      "Tem banheiro Não",
      "Tem tacógrafo Não",
      "Tem cabine da turma Não",
      "É alugado Não",
      "Está sem uso Não",
    ])
      expect(t).toContain(linha);
    expect(t).not.toContain("Por que está sem uso?");
  });

  it("caminhão sem uso já abre com o motivo", () => {
    const ficha = { ...FICHA, sem_uso_desde: "2026-12-20", sem_uso_motivo: "na oficina" };
    const html = renderToStaticMarkup(<Ficha caminhao={{ ...CAMINHAO, ficha }} {...nada} />);
    expect(texto(html)).toContain("Está sem uso Sim Por que está sem uso?");
    expect(html).toContain('value="na oficina"');
  });

  const usam = (caminhao, funcionarios = cadastro().funcionarios) =>
    renderToStaticMarkup(<Pessoas caminhao={caminhao} funcionarios={funcionarios} {...nada} />);

  it("cada pessoa tem os papéis para marcar, e a busca oferece só quem não está", () => {
    const html = usam(CAMINHAO);
    expect(marcados(html)).toEqual(["Dirige", "Opera o munck", "É da turma"]);
    expect(nomes(html)).toContain("É eletricista Confere as ferramentas dele todo dia");
    expect(nomes(html)).toContain("Novato");
    expect(nomes(html)).not.toContain("João Motorista");
    expect(botao(html, "Salvar").travado).toBe(false);
  });

  it("caminhão sem munck nem cesto não pergunta quem opera; quem ficou sem papel trava o Salvar", () => {
    const html = usam({
      ...CAMINHAO,
      ficha: { ...FICHA, tem_munck: false },
      pessoas: [{ funcionario_id: "f2", nome: "Pedro Operador", papeis: ["opera"] }],
    });
    expect(nomes(html)).not.toContain("Opera o munck");
    expect(texto(html)).toContain("Escolha o que Pedro Operador faz, ou tire da lista.");
    expect(botao(html, "Salvar").travado).toBe(true);
  });

  it("quem saiu do cadastro de funcionários continua na lista, marcado, para ser tirado", () => {
    const html = usam(CAMINHAO, [pessoa("f1", "João Motorista")]);
    expect(texto(html)).toContain("Pedro Operador Inativo em Funcionários");
  });
});

const nada = () => {};

describe("Quantidade por equipe", () => {
  const CONES = {
    ...FERRAMENTA,
    id: "t5",
    nome: "Cones",
    quantidade: 20,
    por_caminhao: { c1: 12, c2: 0 },
  };
  const ver = (props) =>
    renderToStaticMarkup(
      <PorEquipe
        empresaId="e1"
        caminhoes={OS_DOIS}
        itens={[FERRAMENTA, LUVA, SEM_DONO, FORA_DA_LISTA, CONES]}
        aoFechar={nada}
        aoSalvar={nada}
        {...props}
      />
    );

  it("abre no primeiro caminhão, com as ferramentas de caminhão e o número dele", () => {
    const html = ver();
    expect(texto(html)).toContain("Quantidade por equipe Caminhão 1");
    expect(marcados(html)).toEqual(["Caminhão 1"]);
    expect(nomes(html)).toContain("Caminhão 2");
    expect(
      [...html.matchAll(/aria-label="Quantas: ([^"]*)"[^>]*value="(\d*)"/g)].map((m) => m.slice(1))
    ).toEqual([
      ["Alicate universal", "2"],
      ["Cones", "12"],
    ]);
  });

  it("sem mudança não há o que salvar", () => {
    expect(texto(ver())).toContain("Nada mudou ainda.");
    expect(botao(ver(), "Salvar").travado).toBe(true);
  });

  const linha = (f, valor) =>
    renderToStaticMarkup(<LinhaDaEquipe f={f} valor={valor} mudar={nada} />);
  it.each([
    ["20", "Cones É o padrão", { menos: false, mais: false }],
    ["", "Cones É o padrão", { menos: false, mais: false }],
    ["12", "Cones O padrão é 20", { menos: false, mais: false }],
    ["0", "Cones Não tem. O padrão é 20", { menos: true, mais: false }],
    ["999", "Cones O padrão é 20", { menos: false, mais: true }],
  ])("com %s a linha diz: %s", (valor, diz, { menos, mais }) => {
    const html = linha(CONES, valor);
    expect(texto(html)).toBe(diz);
    expect(botao(html, "Menos: Cones").travado).toBe(menos);
    expect(botao(html, "Mais: Cones").travado).toBe(mais);
  });
});

describe("Ferramentas", () => {
  const ver = (dados, filtro = null) => {
    banco.ferramentas = dados;
    return renderToStaticMarkup(
      <Ferramentas empresaId="e1" filtro={filtro} abrir={nada} aoFechar={nada} aoGravar={nada} />
    );
  };
  /** As linhas da lista: { nome, aparece, html }. */
  const linhas = (html) =>
    [...html.matchAll(/<li( hidden="")?[^>]*>(.*?)<\/li>/gs)].map(([, escondida, dentro]) => ({
      nome: texto(dentro.match(/<(?:span|p) class="min-w-0 flex-1 break-words[^>]*>(.*?)<\//s)[1]),
      aparece: !escondida,
      html: dentro,
    }));
  const queAparecem = (html) =>
    linhas(html)
      .filter((l) => l.aparece)
      .map((l) => l.nome);

  it("o resumo conta de quem é cada uma e o que falta, e diz a regra da foto", () => {
    const html = ver(ferramentas());
    const t = texto(html);
    expect(t).toContain("3 ferramentas na lista: 1 do caminhão e 1 do eletricista.");
    expect(t).toContain("1 pessoa está marcada como eletricista.");
    expect(t).toContain("1 sem foto 1 sem dono");
    expect(t).toContain("Foto de todas, todo dia A equipe tira foto de cada ferramenta");
    expect(nomes(html)).toEqual(["Abrir a lista", "Quantidade por equipe", "Mudar"]);
  });

  it("a quantidade por equipe só aparece para quem muda, com dois caminhões e ferramenta de caminhão", () => {
    const um = OS_DOIS.slice(0, 1);
    for (const extra of [{ posso_editar: false }, { caminhoes: um }, { itens: [LUVA] }])
      expect(nomes(ver(ferramentas(extra)))).not.toContain("Quantidade por equipe");
  });

  it("avisa quando há ferramenta de eletricista e ninguém é eletricista", () => {
    expect(texto(ver(ferramentas({ eletricistas: 0 })))).toContain(
      "Ninguém está marcado como eletricista ainda."
    );
    const itens = [FERRAMENTA];
    expect(texto(ver(ferramentas({ eletricistas: 0, itens })))).not.toContain("eletricista ainda");
  });

  it("a lista abre com o filtro pedido; o que ele esconde continua na página", () => {
    expect(queAparecem(ver(ferramentas(), "todas"))).toEqual([
      "Alicate universal",
      "Luva isolante",
      "Cavadeira",
    ]);
    const html = ver(ferramentas(), "sem_foto");
    expect(queAparecem(html)).toEqual(["Luva isolante"]);
    expect(linhas(html)).toHaveLength(4);
    for (const filtro of [
      "Todas 3",
      "Do caminhão 1",
      "Do eletricista 1",
      "Sem foto 1",
      "Sem dono 1",
      "Fora da lista 1",
    ])
      expect(nomes(html)).toContain(filtro);
  });

  it("cada linha tem a foto para trocar, as duas marcas e, no nome, a quantidade para mudar", () => {
    const [alicate, luva] = linhas(ver(ferramentas(), "todas"));
    expect(alicate.html).toContain('aria-label="Trocar a foto: Alicate universal"');
    // a quantidade não fica no botão da marca: tocar nela para mudar tirava a ferramenta do caminhão
    expect(marcados(alicate.html)).toEqual(["Do caminhão"]);
    expect(nomes(alicate.html)).toEqual([
      "Alicate universal 2 por caminhão Mudar",
      "Do caminhão",
      "Do eletricista",
    ]);
    expect(luva.html).toContain('aria-label="Pôr foto: Luva isolante"');
    expect(texto(luva.html)).toContain("Pôr foto");
    expect(marcados(luva.html)).toEqual(["Do eletricista"]);
    expect(nomes(luva.html)[0]).toBe("Luva isolante 1 por pessoa Mudar");
    // sem "capture": no iPhone a pessoa escolhe entre a câmera e a galeria
    expect(luva.html).toMatch(/<input type="file" accept="image\/\*"/);
    expect(luva.html).not.toContain("capture");
  });

  it("no Android, que só mostra a galeria, a foto é um botão que abre a câmera na página", () => {
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Linux; Android 10; K) Chrome/159" });
    const [alicate, luva] = linhas(ver(ferramentas(), "todas"));
    expect(alicate.html).toContain('<button type="button" aria-label="Trocar a foto: Alicate');
    expect(luva.html).toContain('<button type="button" aria-label="Pôr foto: Luva isolante"');
    expect(luva.html).not.toContain('type="file"');
    vi.stubGlobal("navigator", { userAgent: "" });
  });

  it("quem só vê lê de quem é e quantas, sem botão de mudar", () => {
    const html = ver(ferramentas({ posso_editar: false }), "todas");
    expect(html).not.toContain('type="file"');
    for (const b of ["Mudar", "Nova ferramenta", "Trazer do SIGO", "Escolher várias"])
      expect(nomes(html)).not.toContain(b);
    const [alicate, luva, cavadeira] = linhas(html);
    expect(nomes(alicate.html)).toEqual([]);
    expect(texto(alicate.html)).toContain("Alicate universal Do caminhão: 2 por caminhão.");
    expect(texto(luva.html)).toContain("Sem foto Luva isolante Do eletricista: 1 por pessoa.");
    expect(texto(cavadeira.html)).toContain("Sem dono.");
  });

  it("lista vazia ensina por onde começar", () => {
    const html = ver(ferramentas({ itens: [] }), "todas");
    expect(texto(html)).toContain("Nenhuma ferramenta ainda. Comece por Trazer do SIGO");
    expect(botao(html, "Escolher várias").travado).toBe(true);
    expect(texto(ver(ferramentas({ itens: [], posso_editar: false }), "todas"))).not.toContain(
      "Comece"
    );
  });

  const linha = (f, props) =>
    renderToStaticMarkup(
      <Linha
        f={f}
        caminhoes={OS_DOIS}
        edita
        escolher={nada}
        gravar={nada}
        abrir={nada}
        {...props}
      />
    );

  it("a linha diz o caminhão que é diferente e a que ficou sem dono; a que saiu da lista pode voltar", () => {
    const so = { ...FERRAMENTA, por_caminhao: { c2: 0 } };
    expect(texto(linha(so))).toContain("Caminhão 2: não tem.");
    expect(texto(linha(SEM_DONO))).toContain("Cavadeira Sem dono: não aparece no celular.");
    expect(nomes(linha({ ...FERRAMENTA, eletricista: true }))[0]).toBe(
      "Alicate universal 2 por caminhão e 1 por pessoa Mudar"
    );
    expect(nomes(linha(FORA_DA_LISTA))).toEqual(["Foice", "Pôr de volta na lista"]);
  });

  it("tem laudo é a terceira marca, ligada sozinha ou com as outras; o banco sem a 0207 não a mostra", () => {
    const marcas = (f) => nomes(linha(f)).slice(1);
    expect(marcas(FERRAMENTA)).toEqual(["Do caminhão", "Do eletricista"]);
    expect(marcas({ ...FERRAMENTA, laudo: false })).toContain("Tem laudo");
    expect(marcados(linha({ ...FERRAMENTA, laudo: true }))).toEqual(["Do caminhão", "Tem laudo"]);
    const soLaudo = linha({ ...SEM_DONO, laudo: true });
    expect(marcados(soLaudo)).toEqual(["Tem laudo"]);
    // sem dono ela não entra na vistoria de caminhão nenhum: só na do estoque
    expect(texto(soLaudo)).toContain("Cavadeira Só na vistoria dos laudos do estoque.");
    expect(texto(soLaudo)).not.toContain("Sem dono");
  });

  it("o filtro Tem laudo só aparece quando há alguma marcada", () => {
    expect(texto(ver(ferramentas(), "todas"))).not.toContain("Tem laudo");
    const itens = [FERRAMENTA, { ...LUVA, laudo: true }, { ...SEM_DONO, laudo: false }];
    const html = ver(ferramentas({ itens }), "laudo");
    expect(nomes(html)).toContain("Tem laudo 1");
    expect(queAparecem(html)).toEqual(["Luva isolante"]);
  });

  it("a que só tem laudo está certa: não entra no aviso nem no filtro das sem dono", () => {
    const itens = [FERRAMENTA, LUVA, { ...SEM_DONO, laudo: true }];
    const html = ver(ferramentas({ itens }), "sem_dono");
    expect(texto(html)).toContain("1 sem foto");
    expect(texto(html)).not.toMatch(/\d sem dono/);
    expect(nomes(html)).toEqual(expect.arrayContaining(["Tem laudo 1", "Sem dono 0"]));
    expect(queAparecem(html)).toEqual([]);
    // sem nenhuma das três marcas, o aviso continua
    const semNada = ver(ferramentas({ itens: [FERRAMENTA, { ...SEM_DONO, laudo: false }] }));
    expect(texto(semNada)).toContain("1 sem dono");
  });

  it("escolhendo várias, a linha vira uma caixa de marcar com o nome da ferramenta", () => {
    expect(linha(FERRAMENTA)).not.toContain('role="checkbox"');
    for (const escolhida of [true, false]) {
      const html = linha(FERRAMENTA, { escolhida });
      expect(html).toMatch(new RegExp(`role="checkbox" aria-checked="${escolhida}"`));
      expect(html).toContain('aria-label="Alicate universal"');
    }
  });

  const varias = (props) =>
    renderToStaticMarkup(
      <Varias escolhidas={[]} aparecem={3} escolherTodas={nada} mudar={nada} {...props} />
    );

  it("marca várias de uma vez; o que todas já têm, o botão tira", () => {
    const nenhuma = varias();
    expect(botoes(nenhuma)).toEqual([
      { nome: "Todas que aparecem (3)", travado: false },
      { nome: "É do caminhão", travado: true },
      { nome: "É do eletricista", travado: true },
      { nome: "Tirar da lista", travado: true },
    ]);
    const duas = varias({ escolhidas: [FERRAMENTA, LUVA] });
    expect(texto(duas)).toContain("2 escolhidas");
    expect(nomes(duas).slice(1)).toEqual(["É do caminhão", "É do eletricista", "Tirar da lista"]);
    expect(botao(duas, "É do caminhão").travado).toBe(false);
    expect(nomes(varias({ escolhidas: [FERRAMENTA] }))).toContain("Não é do caminhão");
    const todasFora = varias({ escolhidas: [FORA_DA_LISTA], aparecem: 1 });
    expect(nomes(todasFora)).toEqual(expect.arrayContaining(["Nenhuma", "Pôr de volta na lista"]));
  });

  const editar = (f, caminhoes = OS_DOIS) =>
    renderToStaticMarkup(<Edicao f={f} caminhoes={caminhoes} salvar={nada} aoFechar={nada} />);

  it("a edição tem nome, foto, quantidades e a exceção de cada caminhão, com zero escrito como não tem", () => {
    const html = editar({ ...FERRAMENTA, por_caminhao: { c2: 0 } });
    expect(html).toContain('maxLength="60"');
    expect(html).toContain('aria-label="Quantas por caminhão"');
    expect(html).not.toContain('aria-label="Quantas por pessoa"');
    expect(texto(html)).toContain("Algum caminhão é diferente?");
    expect(marcados(html)).toEqual(["Do caminhão", "Não tem"]);
    expect(nomes(html)).toEqual(expect.arrayContaining(["Remover a foto", "Tirar da lista"]));
    expect(botao(html, "Salvar").travado).toBe(false);
  });

  it("com um caminhão só não pergunta se algum é diferente", () => {
    const um = OS_DOIS.slice(0, 1);
    expect(texto(editar(FERRAMENTA, um))).not.toContain("Algum caminhão é diferente?");
    // a não ser que uma exceção antiga esteja gravada: sem a pergunta, ninguém a tiraria
    expect(texto(editar({ ...FERRAMENTA, por_caminhao: { c1: 5 } }, um))).toContain("diferente?");
  });

  it("nova: pede o nome; sem dono, avisa que não aparece no celular", () => {
    const nova = { ...SEM_DONO, id: undefined, nome: "" };
    const html = editar(nova);
    expect(texto(html)).toContain("Nova ferramenta");
    expect(texto(html)).toContain("Escreva o nome da ferramenta.");
    expect(botao(html, "Salvar").travado).toBe(true);
    expect(nomes(html)).not.toContain("Tirar da lista");
    // o banco sem a 0207 não guardaria a marca: a folha só oferece "Tem laudo" a quem veio com ela
    expect(nomes(html)).not.toContain("Tem laudo");
    expect(nomes(editar({ ...nova, laudo: false }))).toContain("Tem laudo");
    expect(texto(editar(SEM_DONO))).toContain("Sem dono, ela não aparece no celular.");
    // com laudo ela aparece, mesmo sem dono
    const comLaudo = editar({ ...SEM_DONO, laudo: true });
    expect(marcados(comLaudo)).toEqual(["Tem laudo"]);
    expect(texto(comLaudo)).toContain("Entra só na vistoria dos laudos do estoque");
    expect(texto(comLaudo)).not.toContain("não aparece no celular");
    // com dono, entra também na do caminhão
    const doCaminhao = texto(editar({ ...FERRAMENTA, laudo: true }));
    expect(doCaminhao).toContain("Entra na vistoria dos laudos: a equipe tira a foto dela");
    expect(doCaminhao).not.toContain("do estoque");
    expect(botao(comLaudo, "Salvar").travado).toBe(false);
  });

  it("a que saiu da lista volta pela edição", () => {
    const html = editar(FORA_DA_LISTA);
    expect(nomes(html)).toContain("Pôr de volta na lista");
    expect(nomes(html)).not.toContain("Tirar da lista");
  });

  const trazer = (doSigo, itens = []) => {
    banco.doSigo = doSigo;
    return renderToStaticMarkup(
      <TrazerDoSigo empresaId="e1" itens={itens} salvar={nada} aoFechar={nada} aoTrazer={nada} />
    );
  };
  const doSigo = {
    caminhoes: [{ nome: "CAVADEIRA", quantidade: 1 }],
    kits: [{ nome: "Chave de fenda", quantidade: 1 }],
  };

  it("Trazer do SIGO mostra a prévia já marcada, com a conta de cada dono", () => {
    const html = trazer(doSigo);
    expect(texto(html)).toContain("2 novas. Marcadas agora: 1 do caminhão e 1 do eletricista.");
    expect(texto(html)).toContain("Roupa e proteção de uso pessoal não vêm.");
    expect(html.match(/role="checkbox" aria-checked="true"/g)).toHaveLength(2);
    expect(botao(html, "Trazer 2 ferramentas").travado).toBe(false);
  });

  it("Trazer do SIGO sem nada novo, ou com as listas vazias, diz isso e não oferece gravar", () => {
    const jaTem = trazer(doSigo, [SEM_DONO, { ...FERRAMENTA, nome: "Chave de fenda" }]);
    expect(texto(jaTem)).toContain(
      "Nada novo para trazer. Roupa e proteção de uso pessoal (capacete, óculos, botina, perneira...) não vêm. " +
        "Se quiser que a equipe confira, use Nova ferramenta."
    );
    expect(nomes(jaTem)).toEqual(["Voltar"]);
    const vazias = trazer({ caminhoes: [], kits: [] });
    expect(texto(vazias)).toContain("estão vazios no SIGO.");
    expect(nomes(vazias)).toEqual(["Voltar"]);
  });

  it("a regra da foto tem as três escolhas, com o que cada uma muda, e marca a que vale", () => {
    const html = renderToStaticMarkup(
      <RegraDaFoto empresaId="e1" foto="dez" aoFechar={nada} aoSalvar={nada} />
    );
    expect(marcados(html)).toEqual([
      "Foto de 10 por dia, sorteadas A equipe confere todas, e tira foto só de 10, que mudam todo dia.",
    ]);
    expect(nomes(html)).toHaveLength(4);
  });
});

describe("Mês", () => {
  const PARADO = {
    id: "c2",
    apelido: "Caminhão 2",
    placa: "BBB2B22",
    fora: "sem_uso",
    feitos: 0,
    nao_terminados: 0,
    problemas: 0,
    vistorias: 0,
    vistorias_eletricistas: 0,
    ferramentas_ruins: 0,
    nao_defeito: 0,
    passou_da_data: 0,
    rodou: 0,
    telefone_negado: 0,
    horas_parado: {},
    abastecimentos: [],
    litros: null,
    media: null,
  };
  const ABASTECIMENTO = {
    id: "g1",
    checklist_id: "k1",
    dia: "2026-12-10",
    em: "2026-12-10T10:00:00+00:00",
    por: "João Motorista",
    km: 45320,
    litros: 210.5,
    litros_motivo: null,
    litros_ia: null,
    encheu: true,
    rodou: 720,
    gastou: 210.5,
    media: 3.42,
    media_dita: 3.42,
    acertado_por: null,
    arquivos: [],
  };
  const MES = {
    de: "2026-12-01",
    ate: "2026-12-23",
    desde: "2026-11-10",
    dias_de_trabalho: 17,
    caminhoes: [
      {
        ...PARADO,
        id: "c1",
        apelido: "Caminhão 1",
        placa: "AAA1A11",
        fora: null,
        feitos: 12,
        problemas: 2,
        vistorias: 10,
        vistorias_eletricistas: 8,
        ferramentas_ruins: 3,
        nao_defeito: 1,
        rodou: 1,
        horas_parado: { munck: 1, caminhao: 1.5 },
        abastecimentos: [
          ABASTECIMENTO,
          { ...ABASTECIMENTO, id: "g2", dia: "2026-12-18", encheu: false, media: null },
        ],
        litros: 421,
        media: 3.42,
      },
      PARADO,
    ],
    pessoas: [{ nome: "João Motorista", feitos: 12, minutos: 5, problemas: 2 }],
  };
  const ver = (dados, hoje = "2026-12-23") => {
    banco.mes = dados;
    return renderToStaticMarkup(<Mes empresaId="e1" hoje={hoje} />);
  };

  it("abre no mês de hoje e não deixa passar dele", () => {
    const html = ver(MES);
    expect(texto(html)).toContain("dezembro de 2026");
    expect(texto(html)).toContain("17 dias de trabalho, de 01/12/2026 a 23/12/2026");
    expect(botao(html, "Mês anterior").travado).toBe(false);
    expect(botao(html, "Próximo mês").travado).toBe(true);
  });

  it("não mostra os números de um mês com o nome de outro", () => {
    expect(texto(ver({ ...MES, de: "2026-11-01" }))).toContain("Carregando...");
  });

  it("caminhão e pessoa: cada número com o nome ao lado, e só o ruim em cor", () => {
    const html = ver(MES);
    const t = texto(html);
    for (const numero of [
      "Checklists 12 de 17",
      "Ferramentas 10 de 17 dias 8 vistorias de eletricista 3 ficaram ruins",
      "Problemas 2 1 não era defeito",
      "Combustível 3,4 km por litro 421 litros",
      "Alertas Rodou 1 vez sem poder",
      "Tempo parado Caminhão 1 h 30 min, munck ou cesto 1 h",
      "João Motorista Checklists 12 Costuma levar 5 min Problemas vistos 2",
    ])
      expect(t).toContain(numero);
    expect(html.match(/bg-red-100/g)).toHaveLength(1);
    expect(html.match(/bg-amber-100/g)).toHaveLength(2);
  });

  it("os abastecimentos abrem embaixo do caminhão: dia, quem, KM, litros e média", () => {
    const html = ver(MES);
    expect(texto(html.match(/<details[\s\S]*?<\/details>/)[0])).toBe(
      "2 abastecimentos " +
        "10/12, João Motorista KM 45.320 · 210,5 litros · 3,4 km por litro " +
        "18/12, João Motorista KM 45.320 · 210,5 litros · sem média, o tanque não foi cheio"
    );
    expect(html.match(/<details/g)).toHaveLength(1);
  });

  it("sem registro: quem devia ter feito aparece com zero; quem está fora vira uma frase com o motivo", () => {
    const outros = [
      { ...PARADO, id: "c3", apelido: "Caminhão 3", fora: null },
      { ...PARADO, id: "c4", apelido: "Caminhão 4", fora: "fora" },
      { ...PARADO, id: "c5", apelido: "Caminhão 5", fora: "desativado" },
    ];
    const t = texto(ver({ ...MES, caminhoes: [...MES.caminhoes, ...outros] }));
    expect(t).toContain("Caminhão 3 BBB2B22 Checklists 0 de 17");
    expect(t).toContain(
      "Sem nenhum registro neste mês: Caminhão 2 (sem uso), Caminhão 4 (fora do checklist)."
    );
    expect(t).not.toContain("Caminhão 5");
  });

  it("quem saiu no meio do mês fica com o que fez, com o motivo escrito", () => {
    const caminhoes = [{ ...PARADO, fora: "desativado", feitos: 4 }];
    const t = texto(ver({ ...MES, caminhoes }));
    expect(t).toContain("Caminhão 2 BBB2B22 Desativado Checklists 4 Ferramentas");
  });

  it("conta do dia em que o checklist foi ligado, e antes disso não mostra números", () => {
    const depois = texto(ver({ ...MES, desde: "2026-12-10", dias_de_trabalho: 10 }));
    expect(depois).toContain(
      "10 dias de trabalho, de 10/12/2026, quando o checklist foi ligado, a 23/12/2026"
    );
    for (const [desde, frase] of [
      [null, "O checklist ainda não foi ligado."],
      ["2026-12-24", "O checklist foi ligado em 24/12/2026. Antes disso não há números."],
    ]) {
      const t = texto(ver({ ...MES, desde }));
      expect(t).toContain(frase);
      expect(t).not.toContain("Por caminhão");
    }
  });

  it("mês sem nada diz isso", () => {
    const t = texto(ver({ ...MES, caminhoes: [], pessoas: [] }));
    expect(t).toContain("Nenhum caminhão no checklist.");
    expect(t).toContain("Ninguém terminou checklist neste mês.");
  });

  it("nenhuma palavra que a pessoa não entende", () => {
    expect(texto(ver(MES))).not.toMatch(PROIBIDAS);
  });
});

const PROIBIDAS =
  /—|–|\bmuck\b|estorno|inapt|descartad|a definir|backend|status|upload|\brpc\b|null|undefined/i;
it("nenhuma palavra que a pessoa não entende", () => {
  const tudo = [
    abrir(cadastro({ caminhoes: [CAMINHAO, SEM_FICHA] })),
    abrir(cadastro({ ...DESLIGADO, gestor: null })),
    renderToStaticMarkup(<Ficha caminhao={SEM_FICHA} />),
    renderToStaticMarkup(
      <Ferramentas empresaId="e1" filtro="todas" abrir={nada} aoFechar={nada} aoGravar={nada} />
    ),
    renderToStaticMarkup(
      <Edicao
        f={{ ...FERRAMENTA, laudo: true }}
        caminhoes={OS_DOIS}
        salvar={nada}
        aoFechar={nada}
      />
    ),
    renderToStaticMarkup(<RegraDaFoto empresaId="e1" foto="dez" />),
    renderToStaticMarkup(<Varias escolhidas={[FERRAMENTA]} aparecem={3} />),
  ];
  expect(texto(tudo.join(" "))).not.toMatch(PROIBIDAS);
});

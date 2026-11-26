/**
 * Regras compartilhadas do Portal do Funcionário (login + trilha de auditoria).
 */

import { ipBrutoDaRequisicao } from "./limite-tentativas.ts";

/** CPF digitado com ou sem pontuação vira só dígitos; outro usuário, minúsculo. */
export function normalizarUsuario(bruto: string): string {
  const u = (bruto || "").trim().toLowerCase();
  return /^[\d.\-\s/]+$/.test(u) ? u.replace(/\D/g, "") : u;
}

/**
 * Senha provisória fácil de digitar no celular: 8 caracteres maiúsculos e
 * dígitos, sem os que se confundem (0/O, 1/I). Vale só até o primeiro acesso.
 *
 * Sorteia de novo até a senha passar na regra de `motivoSenhaInvalida` (E4): o sistema não entrega uma provisória que
 * ele mesmo recusaria como senha. Quem chama não informa a pessoa, então o gerador também recusa 6 dígitos seguidos:
 * sem eles, a regra do CPF e a da data de nascimento (que precisam de 6 dígitos seguidos) nunca recusam a provisória,
 * seja de quem for. O descarte não enviesa o sorteio entre as senhas que sobram.
 */
export function gerarSenhaProvisoria(): string {
  const alfabeto = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  for (;;) {
    const bytes = crypto.getRandomValues(new Uint32Array(8));
    const senha = Array.from(bytes, (b) => alfabeto[b % alfabeto.length]).join("");
    if (!/\d{6}/.test(senha) && motivoSenhaInvalida(senha, "") === null) return senha;
  }
}

// ------------------------------------------------------------------------------- regra da senha (E4, D-06)
//
// Vale SÓ ao definir ou trocar a senha (ativação e troca). O login não confere a regra: as senhas antigas, de 6
// caracteres, continuam entrando até a pessoa trocar. O espelho da tela é `apps/web/src/lib/portal-senha.js`
// (`portal-senha.test.js` roda as duas sobre as mesmas entradas); mudou aqui, mude lá.

/** Mínimo de caracteres. Só muda com OK do Javerson (e junto com a tela). */
export const TAMANHO_MINIMO_SENHA = 8;
/** Teto em BYTES (UTF-8): o bcrypt só usa os 72 primeiros; o resto seria ignorado em silêncio. */
export const TAMANHO_MAXIMO_SENHA_BYTES = 72;

export const MSG_SENHA_CURTA = `A senha precisa ter pelo menos ${TAMANHO_MINIMO_SENHA} caracteres`;
export const MSG_SENHA_LONGA = "Senha longa demais";
export const MSG_SENHA_LETRA_NUMERO = "A senha precisa ter pelo menos uma letra e um número";
export const MSG_SENHA_USUARIO = "A senha não pode ser o seu usuário/CPF";
export const MSG_SENHA_CPF = "A senha não pode ter números do seu CPF";
export const MSG_SENHA_FACIL = "Senha fácil demais — escolha outra";
export const MSG_SENHA_REPETICAO = "A senha não pode ter 4 caracteres iguais seguidos (como aaaa)";
export const MSG_SENHA_SEQUENCIA = "A senha não pode ter sequências (como 1234, 4321 ou abcd)";
export const MSG_SENHA_NASCIMENTO = "A senha não pode ter a sua data de nascimento";

/** Conferida em minúsculas. As de menos de 8 caracteres ficam (já caem no tamanho, mas documentam o que é fraco). */
const SENHAS_FRACAS = new Set([
  "123456",
  "1234567",
  "12345678",
  "123456789",
  "654321",
  "123123",
  "000000",
  "111111",
  "222222",
  "999999",
  "senha1",
  "senha123",
  "abc123",
  "qwerty",
  "senha1234",
  "senha12345",
  "senha@123",
  "minhasenha1",
  "mudar123",
  "mudar@123",
  "trocar123",
  "teste123",
  "teste1234",
  "admin123",
  "admin1234",
  "portal123",
  "portal2026",
  "sigo1234",
  "sigoobras1",
  "sigo2026",
  "password1",
  "passw0rd",
  "qwerty123",
  "q1w2e3r4",
  "1q2w3e4r",
  "a1b2c3d4",
  "abc12345",
  "brasil123",
  "brasil2026",
  "iloveyou1",
  "funcionario1",
  "trabalho1",
  "empresa123",
  "obra2026",
]);

const SEPARADORES_DE_DATA = /[./\-\s]/g;

/** 4 ou mais caracteres iguais seguidos (aaaa, 1111, ####). Quem chama passa o texto já em minúsculas. */
export function temRepeticao(s: string): boolean {
  return /(.)\1{3}/u.test(s);
}

const ehDigito = (c: string) => c >= "0" && c <= "9";
const ehLetraAZ = (c: string) => c >= "a" && c <= "z";

/**
 * 4 ou mais caracteres consecutivos crescentes ou decrescentes, todos dígitos ou todos letras de a a z (1234, 4321,
 * abcd, dcba). Não dá a volta (9012 não é) nem mistura classes (89ab, 789: não são). Texto já em minúsculas.
 */
export function temSequencia(s: string): boolean {
  const c = Array.from(s);
  for (let i = 0; i + 3 < c.length; i++) {
    const janela = c.slice(i, i + 4);
    if (!(janela.every(ehDigito) || janela.every(ehLetraAZ))) continue;
    const passo = janela[1].charCodeAt(0) - janela[0].charCodeAt(0);
    if (passo !== 1 && passo !== -1) continue;
    if (
      janela.every((x, j) => j === 0 || x.charCodeAt(0) - janela[j - 1].charCodeAt(0) === passo)
    ) {
      return true;
    }
  }
  return false;
}

/** A data (AAAA-MM-DD, como o PostgREST devolve um `date`) em ddmmaaaa, ddmmaa e aaaammdd. Inválida = nenhum. */
export function formatosDaDataDeNascimento(data: string | null | undefined): string[] {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(data ?? "").trim());
  if (!m) return [];
  const [, a, mes, d] = m;
  return [`${d}${mes}${a}`, `${d}${mes}${a.slice(2)}`, `${a}${mes}${d}`];
}

/** 6 ou mais dígitos seguidos do CPF dentro da senha (o CPF é o usuário só com dígitos). */
function temPedacoDoCpf(n: string, usuario: string): boolean {
  if (!/^\d{11}$/.test(usuario)) return false;
  for (let i = 0; i + 6 <= usuario.length; i++) {
    if (n.includes(usuario.slice(i, i + 6))) return true;
  }
  return false;
}

/** O que o servidor sabe da pessoa (os cadastros dela). Sem isso, as regras que dependem dele não se aplicam. */
export interface DadosDaPessoa {
  /** `funcionario.data_nascimento` de cada cadastro da pessoa (uma por empresa); nulo/vazio é ignorado. */
  datasDeNascimento?: (string | null | undefined)[];
}

/**
 * null = senha aceita; senão, o motivo da recusa (um texto por motivo). `usuario` é o usuário já normalizado
 * (`normalizarUsuario`); vazio = não conferir as regras do usuário e do CPF. A ordem é a da lista da tela.
 */
export function motivoSenhaInvalida(
  nova: string,
  usuario: string,
  dados: DadosDaPessoa = {}
): string | null {
  if (!nova || Array.from(nova).length < TAMANHO_MINIMO_SENHA) return MSG_SENHA_CURTA;
  if (new TextEncoder().encode(nova).length > TAMANHO_MAXIMO_SENHA_BYTES) return MSG_SENHA_LONGA;
  if (!/\p{L}/u.test(nova) || !/\d/.test(nova)) return MSG_SENHA_LETRA_NUMERO;
  const n = nova.toLowerCase();
  if (usuario && (n === usuario || n.replace(/\D/g, "") === usuario)) return MSG_SENHA_USUARIO;
  if (usuario && temPedacoDoCpf(n, usuario)) return MSG_SENHA_CPF;
  if (SENHAS_FRACAS.has(n)) return MSG_SENHA_FACIL;
  if (temRepeticao(n)) return MSG_SENHA_REPETICAO;
  if (temSequencia(n)) return MSG_SENHA_SEQUENCIA;
  const semSeparadores = n.replace(SEPARADORES_DE_DATA, "");
  const datas = (dados.datasDeNascimento ?? []).flatMap(formatosDaDataDeNascimento);
  if (datas.some((d) => n.includes(d) || semSeparadores.includes(d))) return MSG_SENHA_NASCIMENTO;
  return null;
}

/**
 * Origem gravada como evidência (trilha, tentativa da prova, assinatura do
 * certificado, ciência, recibo do fornecedor). O IP é o da entrada mais à
 * direita do X-Forwarded-For (a única que o cliente não forja) e fica completo:
 * IPv6 não é reduzido ao /64, que é só do limitador de tentativas.
 */
export function origemDaRequisicao(req: Request): {
  ip: string | null;
  dispositivo: string | null;
} {
  return {
    ip: ipBrutoDaRequisicao(req),
    dispositivo: req.headers.get("user-agent")?.slice(0, 400) || null,
  };
}

/**
 * De onde vem o conteúdo do evento (coluna `treinamento_evento.origem`, migração 0135).
 * `servidor`: o servidor viu e decidiu (login, aula concluída, prova aberta, certificado...).
 * `navegador`: o navegador do aluno INFORMOU (abriu a aula, play, pausa, saiu da aba...): o servidor
 * só carimba a hora e o IP. A tela de auditoria do RH marca esses eventos.
 */
export type OrigemEvento = "servidor" | "navegador";

/**
 * Eventos que só o servidor grava, a pedido do RH (`funcionario-acesso`, T18). Nenhum deles está na
 * lista de eventos que o navegador do aluno pode relatar (`EVENTOS_CLIENTE`, no portal): a liberação
 * zera o intervalo entre tentativas, então o aluno não pode gravar o próprio evento.
 */
export const EVENTO_TENTATIVA_LIBERADA = "tentativa_liberada";
export const EVENTO_CERTIFICADO_REVOGADO = "certificado_revogado";
/** A resposta de uma dúvida foi editada (A6, T21): o evento guarda a versão anterior inteira. */
export const EVENTO_DUVIDA_RESPOSTA_EDITADA = "duvida_resposta_editada";
/**
 * T38 (um login em mais de uma empresa): a senha provisória desta empresa liberou o acesso (primeira senha criada ou
 * senha atual confirmada, com ou sem troca). Sem detalhe: a trilha não diz se a pessoa já tinha senha.
 */
export const EVENTO_ACESSO_LIBERADO = "acesso_liberado";
/**
 * T38: o acesso desta empresa, que estava liberado, passou a pedir senha provisória nova porque a senha mudou fora
 * dela (senha nova criada com a provisória de outra empresa, ou o procedimento do suporte do SIGO). Não diz onde nem
 * por quem. Não é atividade do aluno (fica fora da janela do dia, T35).
 */
export const EVENTO_ACESSO_AGUARDANDO_PROVISORIA = "acesso_aguardando_provisoria";

export interface EventoPortal {
  empresa_id: string;
  funcionario_id: string;
  evento: string;
  matricula_id?: string | null;
  curso_id?: string | null;
  aula_id?: string | null;
  detalhe?: Record<string, unknown> | null;
  /**
   * Só a ação `evento` do portal (o navegador relata o que aconteceu) passa `navegador`. Sem
   * `origem`, a coluna não vai no INSERT e vale o default `servidor` do banco.
   */
  origem?: OrigemEvento;
}

/**
 * Grava na trilha de auditoria. Nunca derruba a ação principal. Devolve se o evento ficou gravado:
 * quase todo chamador ignora, mas quem depende da linha (a prova só abre se o início ficou na trilha)
 * confere. A trilha é só de inclusão: o banco recusa UPDATE e DELETE (migração 0135).
 *
 * `semOrigem` (T38, defesa 4 do spec): grava SEM IP e dispositivo. É o `login_falha`: a senha errada que chega à
 * trilha de uma empresa pode ser da pessoa tentando entrar em outra, e o RH dessa empresa não pode ler de onde ela
 * tentou. O IP e o dispositivo completos vão só para o registro do operador (`portal_credencial_evento`).
 */
export async function registrarEvento(
  // deno-lint-ignore no-explicit-any
  supabase: any,
  req: Request,
  e: EventoPortal,
  opcoes: { semOrigem?: boolean } = {}
): Promise<boolean> {
  const { error } = await supabase
    .from("treinamento_evento")
    .insert({ ...e, ...(opcoes.semOrigem ? {} : origemDaRequisicao(req)) });
  if (error) console.error("[portal-funcionario] evento:", e.evento, error.message);
  return !error;
}

/**
 * Inteiro uniforme em [0, n) com o sorteio criptográfico (`crypto.getRandomValues`), sem o viés do
 * `% n` simples: valores do topo que não completam uma volta de n são descartados e sorteados de novo.
 * Serve ao sorteio da prova (a ordem das questões e das alternativas é decidida no servidor).
 */
export function inteiroAleatorioSeguro(n: number): number {
  if (!Number.isInteger(n) || n < 1 || n > 2 ** 32) throw new RangeError("n inválido");
  if (n === 1) return 0;
  const limite = Math.floor(2 ** 32 / n) * n; // maior múltiplo de n que cabe em 32 bits
  const buf = new Uint32Array(1);
  do {
    crypto.getRandomValues(buf);
  } while (buf[0] >= limite);
  return buf[0] % n;
}

/**
 * Data de calendário (AAAA-MM-DD) em Brasília no instante `data`. O `toISOString().slice(0, 10)` dá o
 * dia em UTC, e entre 21h e 24h em Brasília o UTC já virou o dia seguinte: a conclusão às 23h30 saía com
 * a data de amanhã no certificado (T8). Vale para todo dia gravado em matrícula e certificado.
 * Lança `RangeError` se `data` não for uma data válida.
 */
export function dataBrasilia(data: Date): string {
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(data);
  const p = (tipo: string) => partes.find((x) => x.type === tipo)?.value ?? "";
  return `${p("year")}-${p("month")}-${p("day")}`;
}

/** Código do certificado: 12 caracteres em 3 blocos (ex.: K7QM-2XRA-94TD). */
export function gerarCodigoCertificado(): string {
  const alfabeto = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint32Array(12));
  const s = Array.from(bytes, (b) => alfabeto[b % alfabeto.length]).join("");
  return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}`;
}

export async function sha256Hex(texto: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texto));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * JSON canônico: mesmas chaves, mesma ordem, sempre. Objetos têm as chaves ordenadas (recursivamente) e
 * a saída não leva espaços; listas mantêm a ordem dos itens. Os valores seguem o `JSON.stringify`
 * (`undefined` some do objeto, vira `null` na lista, `NaN` vira `null`).
 *
 * Existe porque `dados` e `assinatura_aluno` do certificado vão para `jsonb`, que NÃO guarda a ordem das
 * chaves (ordena por tamanho e depois alfabeticamente). Um hash do `JSON.stringify` do objeto original
 * não dá para refazer a partir do que está no banco; o do JSON canônico dá.
 */
export function jsonCanonico(valor: unknown): string {
  const normalizado = (v: unknown): unknown => {
    // toJSON primeiro (Date, por exemplo), como o JSON.stringify faz
    const x =
      v !== null &&
      typeof v === "object" &&
      typeof (v as { toJSON?: unknown }).toJSON === "function"
        ? (v as { toJSON: () => unknown }).toJSON()
        : v;
    if (Array.isArray(x)) return x.map((i) => normalizado(i));
    if (x !== null && typeof x === "object") {
      const saida: Record<string, unknown> = {};
      for (const k of Object.keys(x).sort()) {
        const i = (x as Record<string, unknown>)[k];
        // o que o JSON.stringify descarta num objeto, descartamos também
        if (i === undefined || typeof i === "function" || typeof i === "symbol") continue;
        saida[k] = normalizado(i);
      }
      return saida;
    }
    return x;
  };
  return JSON.stringify(normalizado(valor)) ?? "null";
}

/**
 * Versão do hash gravada na assinatura do certificado (`assinatura_aluno.hash_versao`). Sem ela (certificados
 * emitidos antes da T10) o hash é o antigo: SHA-256 do `JSON.stringify` na ordem de montagem do objeto.
 */
export const HASH_VERSAO_CANONICO = 2;

/** Hash do certificado (versão 2): SHA-256 do JSON canônico de `{ codigo, dados, assinatura }`. */
export function hashDoCertificado(
  codigo: string,
  dados: unknown,
  assinatura: unknown
): Promise<string> {
  return sha256Hex(jsonCanonico({ codigo, dados, assinatura }));
}

/**
 * Registre Ponto — núcleo do envio do cadastro de funcionários (puro: sem Deno, sem banco e sem rede; quem
 * chama injeta o POST). O SIGO é quem inicia a chamada: manda os funcionários da empresa para o
 * `rh-sync?acao=funcionarios` do Registre Ponto, que casa por CPF, cria ficha para quem é novo e desativa
 * quem foi desligado aqui.
 *
 * Só vai o que mudou desde o último envio aceito. Para saber o que mudou sem guardar cópia de dado
 * pessoal, o servidor guarda o SHA-256 do que enviou (`resumo`). Quem deu problema na última vez
 * (`erro`, `ambiguo`) é tentado de novo a cada rodada.
 */

/** Endereço do Registre Ponto em produção. O secret REGISTREPONTO_RH_SYNC_URL troca (outro ambiente). */
export const URL_PADRAO = "https://mvrtxposzlbsewpnebin.supabase.co/functions/v1/rh-sync";
/** O ponto aceita até 500 por chamada e 1 MB; 200 deixa folga para nomes e cargos longos. */
export const TAMANHO_DO_LOTE = 200;
/** A função é pública (acionada pelo pg_cron sem credencial): este intervalo limita o efeito de chamá-la de fora. */
export const INTERVALO_MINIMO_MINUTOS = 10;
export const MSG_SEM_RESPOSTA = "O Registre Ponto não respondeu sobre este funcionário";
export const MSG_NAO_CONFIRMADO =
  "O Registre Ponto não confirmou o recebimento: o envio é repetido na próxima rodada";
export const MSG_PONTO_DESATUALIZADO =
  "O Registre Ponto precisa ser atualizado antes de ligar a integração (falta a proteção do status na primeira ligação).";

export interface FuncionarioSigo {
  id: string;
  nome_completo: string | null;
  cpf: string | null;
  numero_registro?: string | null;
  pis?: string | null;
  funcao_nome?: string | null;
  data_admissao?: string | null;
  ativo?: boolean | null;
  deleted_at?: string | null;
}

export interface ItemEnvio {
  id_externo: string;
  cpf: string;
  nome: string;
  matricula?: string;
  pis?: string;
  cargo?: string;
  data_admissao?: string;
  ativo: boolean;
}

export interface VinculoAnterior {
  funcionario_id: string;
  resumo: string;
  resultado: string | null;
  /** id da ficha no ponto; preenchido quando o ponto já aceitou este cadastro alguma vez. */
  registreponto_id?: string | null;
}

export interface VinculoNovo {
  funcionario_id: string;
  registreponto_id: string | null;
  resumo: string;
  resultado: string;
  mensagem: string | null;
}

export interface RespostaHttp {
  status: number;
  corpo: unknown;
}

export interface Deps {
  postar(url: string, cabecalhos: Record<string, string>, corpo: unknown): Promise<RespostaHttp>;
}

export interface Contagens {
  enviados: number;
  criados: number;
  vinculados: number;
  atualizados: number;
  desativados: number;
  reativados: number;
  inalterados: number;
  ignorados: number;
  ambiguos: number;
  divergentes: number;
  erros: number;
  /** Cadastros do SIGO sem CPF válido ou sem nome: não saem daqui. */
  sem_dados: number;
  /** Não mudaram desde o último envio aceito: não foram enviados. */
  iguais: number;
}

export interface ResultadoEmpresa {
  ok: boolean;
  erro: string | null;
  contagens: Contagens;
  vinculos: VinculoNovo[];
  semDados: { funcionario_id: string; motivo: string }[];
}

const CONTAGEM_DO_RESULTADO: Record<string, keyof Contagens> = {
  criado: "criados",
  vinculado: "vinculados",
  atualizado: "atualizados",
  desativado: "desativados",
  reativado: "reativados",
  inalterado: "inalterados",
  ignorado: "ignorados",
  ambiguo: "ambiguos",
  divergente: "divergentes",
  erro: "erros",
};

const soDigitos = (v: unknown) => String(v ?? "").replace(/\D/g, "");
const texto = (v: unknown) =>
  String(v ?? "")
    .replace(/\s+/g, " ")
    .trim();

export function cpfValido(valor: unknown): boolean {
  const d = soDigitos(valor);
  if (!/^\d{11}$/.test(d) || d === d[0].repeat(11)) return false;
  const dv = (n: number) => {
    let soma = 0;
    for (let i = 0; i < n; i++) soma += Number(d[i]) * (n + 1 - i);
    const resto = (soma * 10) % 11;
    return resto === 10 ? 0 : resto;
  };
  return dv(9) === Number(d[9]) && dv(10) === Number(d[10]);
}

/** Formato da chave gerada no Registre Ponto (Empresa → Integração com o SIGO Obras). */
export function chaveValida(chave: unknown): chave is string {
  return typeof chave === "string" && /^rps_[0-9a-f]{48}$/.test(chave);
}

/** Só HTTPS e só o caminho do rh-sync: o endereço vem de configuração do servidor, nunca da tela. */
export function enderecoValido(url: unknown): url is string {
  return typeof url === "string" && /^https:\/\/[a-z0-9.-]+\/functions\/v1\/rh-sync$/i.test(url);
}

/** Do cadastro do SIGO para o item do ponto. Campo vazio não vai: o ponto não apaga o que já tem. */
export function montarItem(f: FuncionarioSigo): { item: ItemEnvio } | { motivo: string } {
  if (!cpfValido(f.cpf)) return { motivo: "CPF ausente ou inválido no cadastro" };
  const nome = texto(f.nome_completo);
  if (!nome) return { motivo: "Nome ausente no cadastro" };
  const item: ItemEnvio = { id_externo: f.id, cpf: soDigitos(f.cpf), nome };
  const matricula = texto(f.numero_registro);
  if (matricula) item.matricula = matricula;
  const pis = soDigitos(f.pis);
  if (pis.length === 11) item.pis = pis;
  const cargo = texto(f.funcao_nome);
  if (cargo) item.cargo = cargo;
  const admissao = String(f.data_admissao ?? "").slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(admissao)) item.data_admissao = admissao;
  // Apagado (exclusão lógica) vale como desligado.
  item.ativo = f.ativo !== false && !f.deleted_at;
  return { item };
}

/** SHA-256 do item, com os campos em ordem fixa. Serve para saber se mudou, sem guardar o dado. */
export async function resumoDoItem(item: ItemEnvio): Promise<string> {
  const base = JSON.stringify([
    item.id_externo,
    item.cpf,
    item.nome,
    item.matricula ?? null,
    item.pis ?? null,
    item.cargo ?? null,
    item.data_admissao ?? null,
    item.ativo,
  ]);
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(base));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}

export interface Escolha {
  enviar: { funcionario_id: string; item: ItemEnvio; resumo: string }[];
  semDados: { funcionario_id: string; motivo: string }[];
  iguais: number;
}

export const MOTIVO_CPF_REPETIDO = "CPF repetido em mais de um cadastro ativo do SIGO";

/** Resultados que voltam a ser enviados toda rodada, até o RH resolver. */
const REPETIR = new Set(["erro", "ambiguo", "divergente"]);

/**
 * O ponto já recebeu este cadastro alguma vez? Conta quem tem a ficha lá (registreponto_id) e quem já teve
 * resposta do ponto. O aviso "sem_dados" de quem nunca saiu daqui não conta.
 */
function jaFoiAoPonto(a: VinculoAnterior | undefined): boolean {
  return !!a && (!!a.registreponto_id || (a.resultado != null && a.resultado !== "sem_dados"));
}

/**
 * Vai: o ativo que nunca foi, mudou ou deu problema na última vez; e o desligado ou apagado que JÁ foi ao ponto,
 * para desativar a própria ficha lá. Os ativos saem antes dos desligados.
 *
 * Desligado ou apagado que nunca foi ao ponto não sai (o ponto não tem o que fazer com ele, e não há por que mandar
 * dado pessoal) e também não vira aviso, mesmo com CPF ou nome ruim: o RH não teria o que corrigir.
 *
 * O SIGO aceita o mesmo CPF em mais de um cadastro (a restrição de unicidade saiu na 0021), e o ponto casa por CPF:
 * dois ou mais cadastros ATIVOS com o CPF não saem (o RH resolve aqui).
 */
export async function escolherEnvio(
  funcionarios: FuncionarioSigo[],
  anteriores: VinculoAnterior[]
): Promise<Escolha> {
  const anterior = new Map(anteriores.map((a) => [a.funcionario_id, a]));
  const escolha: Escolha = { enviar: [], semDados: [], iguais: 0 };
  const ativoAqui = (f: FuncionarioSigo) => f.ativo !== false && !f.deleted_at;

  const montados: { f: FuncionarioSigo; item: ItemEnvio }[] = [];
  const ativosDoCpf = new Map<string, number>();
  for (const f of funcionarios) {
    const jaFoi = jaFoiAoPonto(anterior.get(f.id));
    if (!ativoAqui(f) && !jaFoi) continue;
    const montado = montarItem(f);
    if ("motivo" in montado) {
      escolha.semDados.push({ funcionario_id: f.id, motivo: montado.motivo });
      continue;
    }
    montados.push({ f, item: montado.item });
    if (montado.item.ativo)
      ativosDoCpf.set(montado.item.cpf, (ativosDoCpf.get(montado.item.cpf) ?? 0) + 1);
  }

  const ordenados = [
    ...montados.filter((m) => m.item.ativo),
    ...montados.filter((m) => !m.item.ativo),
  ];
  for (const { f, item } of ordenados) {
    const a = anterior.get(f.id);
    if (item.ativo && (ativosDoCpf.get(item.cpf) ?? 0) > 1) {
      escolha.semDados.push({ funcionario_id: f.id, motivo: MOTIVO_CPF_REPETIDO });
      continue;
    }
    const resumo = await resumoDoItem(item);
    const repetir = REPETIR.has(a?.resultado ?? "");
    if (a && jaFoiAoPonto(a) && a.resumo === resumo && !repetir) escolha.iguais++;
    else escolha.enviar.push({ funcionario_id: f.id, item, resumo });
  }
  return escolha;
}

export function emLotes<T>(itens: T[], tamanho = TAMANHO_DO_LOTE): T[][] {
  const lotes: T[][] = [];
  for (let i = 0; i < itens.length; i += tamanho) lotes.push(itens.slice(i, i + tamanho));
  return lotes;
}

const contagensZeradas = (): Contagens => ({
  enviados: 0,
  criados: 0,
  vinculados: 0,
  atualizados: 0,
  desativados: 0,
  reativados: 0,
  inalterados: 0,
  ignorados: 0,
  ambiguos: 0,
  divergentes: 0,
  erros: 0,
  sem_dados: 0,
  iguais: 0,
});

const curto = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 300) : null);

/**
 * O que mostrar quando o ponto não aceita o lote. Nada de detalhe de rede ou de resposta crua.
 * `incerto`: o ponto pode ter gravado mesmo assim (erro 5xx, resposta estranha). 400, 401, 409 e 413 são recusas
 * do lote inteiro, antes de gravar.
 */
function erroDoLote(resposta: RespostaHttp): { mensagem: string; incerto: boolean } | null {
  const corpo = resposta.corpo as { error?: unknown; itens?: unknown } | null;
  if (resposta.status === 401)
    return {
      mensagem: "A chave foi recusada pelo Registre Ponto: gere outra lá e cole aqui.",
      incerto: false,
    };
  if (resposta.status === 409)
    return {
      mensagem: curto(corpo?.error) ?? "O Registre Ponto recusou o envio (HTTP 409).",
      incerto: false,
    };
  if (resposta.status === 400 || resposta.status === 413)
    return {
      mensagem: `O Registre Ponto recusou o envio (HTTP ${resposta.status}): ${curto(corpo?.error) ?? "sem detalhe"}.`,
      incerto: false,
    };
  if (resposta.status !== 200)
    return {
      mensagem: `O Registre Ponto respondeu com erro (HTTP ${resposta.status}).`,
      incerto: true,
    };
  if (!corpo || typeof corpo !== "object" || !Array.isArray(corpo.itens)) {
    return { mensagem: "O Registre Ponto devolveu uma resposta inesperada.", incerto: true };
  }
  return null;
}

/**
 * Envia o que mudou, em lotes. Antes do primeiro lote, uma sonda com a lista vazia confere a chave, o CNPJ e se o
 * ponto já tem a regra que protege o status na primeira ligação (o resumo dele traz `divergentes`). Um lote recusado
 * para o envio; o que já tinha sido aceito volta em `vinculos` para ser gravado, e o restante fica para a próxima
 * rodada. Lote sem resposta clara (rede, tempo, 5xx) volta marcado como erro: o ponto pode ter gravado, e assim ele
 * conta como "já foi" e é reenviado.
 */
export async function sincronizarEmpresa(
  e: {
    url: string;
    chave: string;
    cnpj: string;
    funcionarios: FuncionarioSigo[];
    anteriores: VinculoAnterior[];
    tamanhoDoLote?: number;
  },
  deps: Deps
): Promise<ResultadoEmpresa> {
  const r: ResultadoEmpresa = {
    ok: true,
    erro: null,
    contagens: contagensZeradas(),
    vinculos: [],
    semDados: [],
  };
  const falha = (erro: string): ResultadoEmpresa => ({ ...r, ok: false, erro });
  if (!chaveValida(e.chave))
    return falha("A chave do Registre Ponto está fora do formato esperado.");
  if (!enderecoValido(e.url))
    return falha("O endereço do Registre Ponto está inválido na configuração do servidor.");
  if (!soDigitos(e.cnpj)) return falha("A empresa está sem CNPJ no cadastro do SIGO.");

  const escolha = await escolherEnvio(e.funcionarios, e.anteriores);
  r.semDados = escolha.semDados;
  r.contagens.sem_dados = escolha.semDados.length;
  r.contagens.iguais = escolha.iguais;
  if (!escolha.enviar.length) return r;

  const url = `${e.url}?acao=funcionarios`;
  const cabecalhos = { "Content-Type": "application/json", "x-api-key": e.chave };
  const MSG_REDE = "Não foi possível falar com o Registre Ponto. Tente de novo em instantes.";

  // Sonda: lista vazia não grava nada no ponto além da hora e do resumo da última chamada.
  let sonda: RespostaHttp;
  try {
    sonda = await deps.postar(url, cabecalhos, { cnpj: e.cnpj, funcionarios: [] });
  } catch {
    return falha(MSG_REDE);
  }
  const erroDaSonda = erroDoLote(sonda);
  if (erroDaSonda) return falha(erroDaSonda.mensagem);
  if (typeof (sonda.corpo as { divergentes?: unknown }).divergentes !== "number")
    return falha(MSG_PONTO_DESATUALIZADO);

  const marcarIncerto = (lote: Escolha["enviar"]) => {
    for (const enviado of lote) {
      r.vinculos.push({
        funcionario_id: enviado.funcionario_id,
        registreponto_id: null,
        resumo: "",
        resultado: "erro",
        mensagem: MSG_NAO_CONFIRMADO,
      });
      r.contagens.erros++;
    }
    r.contagens.enviados += lote.length;
  };

  for (const lote of emLotes(escolha.enviar, e.tamanhoDoLote ?? TAMANHO_DO_LOTE)) {
    let resposta: RespostaHttp;
    try {
      resposta = await deps.postar(url, cabecalhos, {
        cnpj: e.cnpj,
        funcionarios: lote.map((l) => l.item),
      });
    } catch {
      marcarIncerto(lote);
      return falha(MSG_REDE);
    }
    const erro = erroDoLote(resposta);
    if (erro) {
      if (erro.incerto) marcarIncerto(lote);
      return falha(erro.mensagem);
    }

    const itens = (resposta.corpo as { itens: unknown[] }).itens as Record<string, unknown>[];
    const porId = new Map(
      itens.filter((i) => i && typeof i === "object").map((i) => [String(i.id_externo), i])
    );
    for (const enviado of lote) {
      const devolvido = porId.get(enviado.item.id_externo);
      const resultado =
        devolvido &&
        typeof devolvido.resultado === "string" &&
        devolvido.resultado in CONTAGEM_DO_RESULTADO
          ? devolvido.resultado
          : "erro";
      r.vinculos.push({
        funcionario_id: enviado.funcionario_id,
        registreponto_id:
          typeof devolvido?.funcionario_id === "string" ? devolvido.funcionario_id : null,
        resumo: enviado.resumo,
        resultado,
        mensagem: devolvido
          ? (curto(devolvido.mensagem) ?? curto(devolvido.aviso))
          : MSG_SEM_RESPOSTA,
      });
      r.contagens[CONTAGEM_DO_RESULTADO[resultado]]++;
    }
    r.contagens.enviados += lote.length;
  }
  return r;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Linhas para gravar os vínculos da rodada. Toda linha leva registreponto_id: o que voltou do ponto ou, sem ele, o
 * já gravado. No upsert em lote o PostgREST usa as colunas de todas as linhas, e uma linha sem a chave gravaria
 * NULL por cima do id de quem já foi ao ponto.
 */
export function linhasDeVinculo(
  vinculos: VinculoNovo[],
  anteriores: VinculoAnterior[],
  empresaId: string,
  agora: string
) {
  const gravado = new Map(anteriores.map((a) => [a.funcionario_id, a.registreponto_id ?? null]));
  return vinculos.map((v) => ({
    funcionario_id: v.funcionario_id,
    empresa_id: empresaId,
    registreponto_id:
      v.registreponto_id && UUID.test(v.registreponto_id)
        ? v.registreponto_id
        : (gravado.get(v.funcionario_id) ?? null),
    resumo: v.resumo,
    resultado: v.resultado,
    mensagem: v.mensagem,
    enviado_em: agora,
  }));
}

/** Uma rodada que começou e não terminou (função derrubada no meio) libera a reserva depois disto. */
export const RESERVA_VENCE_MINUTOS = 7;

/**
 * Pode começar uma rodada desta empresa? Só quando a anterior terminou (ultimo_sync_em depois do início dela) e
 * começou há mais de `minutos`, ou quando a reserva venceu. Assim o botão (1 minuto) não entra junto com uma
 * rodada do agendamento que ainda está rodando.
 */
export function podeComecarRodada(
  e: { iniciada: string | null | undefined; concluida: string | null | undefined },
  agora: Date,
  minutos: number
): boolean {
  const iniciada = e.iniciada ? Date.parse(e.iniciada) : NaN;
  if (Number.isNaN(iniciada)) return true;
  const passou = (min: number) => agora.getTime() - iniciada >= min * 60_000;
  const concluida = e.concluida ? Date.parse(e.concluida) : NaN;
  const terminou = !Number.isNaN(concluida) && concluida >= iniciada;
  // terminada: respeita o intervalo; ainda "rodando": só depois do vencimento (a função morreu no meio)
  return terminou ? passou(minutos) : passou(RESERVA_VENCE_MINUTOS);
}

/** Agendamento: a mesma empresa não roda de novo antes do intervalo mínimo. */
export function podeRodarAgora(
  ultimoSyncEm: string | null | undefined,
  agora: Date,
  minutos = INTERVALO_MINIMO_MINUTOS
): boolean {
  const ultimo = ultimoSyncEm ? Date.parse(ultimoSyncEm) : NaN;
  return Number.isNaN(ultimo) || agora.getTime() - ultimo >= minutos * 60_000;
}

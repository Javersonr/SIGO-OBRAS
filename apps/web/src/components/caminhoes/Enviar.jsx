// Mandar para o laboratório, o conserto ou a oficina: para quem, o que vai e quando. Ao gravar, já baixa a lista que o
// fornecedor confere e assina.
import React, { useState } from "react";
import { ChevronRight, Download, MessageCircle, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select-busca";
import { Textarea } from "@/components/ui/textarea";
import { enviarParaManutencao, lerFornecedores, lerPecasDoCadastro } from "@/lib/caminhoes/dados";
import {
  deQuem,
  iguaisNoLaboratorio,
  listasDoEnvio,
  oQueDisse,
  voltasRuins,
} from "@/lib/caminhoes/decisao";
import { soNumeros } from "@/lib/caminhoes/ferramentas";
import {
  arrumarCnpj,
  conferirEnvio,
  foramPelaLista,
  itemDaFerramenta,
  itemDoDefeito,
  linkDoWhatsApp,
  quantasVao,
  resumoDoEnvio,
} from "@/lib/caminhoes/manutencao";
import { baixarEnvio } from "@/lib/caminhoes/manutencao-pdf";
import { textoAoLadoDoNome } from "@/lib/caminhoes/semaforo";
import { somarDias } from "@/lib/data-calendario";
import { mascaraTelefone } from "@/lib/telefone";
import { BotaoGrande, Campo, Faixa, Folha, Gravar, useAcao, useDados } from "./comum";

export const TITULO = {
  laboratorio: "Enviar para o laboratório",
  conserto: "Enviar para conserto",
  oficina: "Enviar para a oficina",
};

export const MUITAS = 6;
/** Uma parte da lista, com a conta. Com mais de seis nasce dobrada: a tela abre no que fazer, e não numa lista sem fim. */
export function Dobra({ titulo, total, dobrada = total > MUITAS, children }) {
  // vale só ao nascer: a lista que cresce com a tela aberta não se fecha na mão de quem está usando
  const [aberta] = useState(!dobrada);
  return (
    <details open={aberta} className="group/dobra space-y-2">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 [&::-webkit-details-marker]:hidden">
        <h2 className="flex-1 text-lg font-semibold">
          {titulo} <span className="font-normal text-slate-600">({total})</span>
        </h2>
        <span className="underline group-open/dobra:hidden">Ver</span>
        <span className="hidden underline group-open/dobra:inline">Esconder</span>
        <ChevronRight className="h-5 w-5 shrink-0 transition-transform group-open/dobra:rotate-90" />
      </summary>
      {children}
    </details>
  );
}

const Pergunta = ({ children }) => <h3 className="text-lg font-semibold">{children}</h3>;
const GRANDE = "h-12 text-base";

/** Do cadastro, ou um novo. O que já foi escrito continua ali se a pessoa mudar de ideia. */
function ParaQuem({ fornecedores, dados, mudar }) {
  const { novo, eNovo, fornecedor_id } = dados;
  const { dados: lista, erro, carregando, recarregar } = fornecedores;
  const campo = (nome, arrumar = (valor) => valor) => ({
    className: GRANDE,
    value: novo[nome],
    onChange: (e) => mudar({ novo: { ...novo, [nome]: arrumar(e.target.value) } }),
  });
  if (eNovo)
    return (
      <div className="space-y-3">
        <Campo nome="Nome do fornecedor">
          <Input autoFocus maxLength={120} {...campo("nome")} />
        </Campo>
        <div className="grid gap-3 sm:grid-cols-2">
          <Campo nome="Telefone (se tiver)">
            <Input type="tel" {...campo("telefone", mascaraTelefone)} />
          </Campo>
          <Campo nome="CNPJ (se tiver)">
            <Input
              inputMode="numeric"
              maxLength={100}
              {...campo("cnpj")}
              onBlur={() => mudar({ novo: { ...novo, cnpj: arrumarCnpj(novo.cnpj) } })}
            />
          </Campo>
        </div>
        <BotaoGrande variant="outline" className="w-full" onClick={() => mudar({ eNovo: false })}>
          Escolher do cadastro
        </BotaoGrande>
      </div>
    );
  return (
    <div className="space-y-2">
      <Select value={fornecedor_id} onValueChange={(id) => mudar({ fornecedor_id: id })}>
        <SelectTrigger className={GRANDE} aria-label="Escolha o fornecedor">
          <SelectValue placeholder={carregando ? "Lendo o cadastro..." : "Escolha o fornecedor"} />
        </SelectTrigger>
        <SelectContent
          placeholderBusca="Buscar pelo nome..."
          textoVazio="Nenhum com este nome. Use Fornecedor novo."
        >
          {(lista ?? []).map((f) => (
            <SelectItem
              key={f.id}
              value={f.id}
              textValue={[f.nome, f.nome_razao, f.cnpj].filter(Boolean).join(" ")}
              className="min-h-11 text-base"
            >
              {f.nome}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {erro && (
        <>
          <Faixa tom="erro">{erro.message}</Faixa>
          <BotaoGrande
            variant="outline"
            className="w-full"
            disabled={carregando}
            onClick={recarregar}
          >
            Tentar de novo
          </BotaoGrande>
        </>
      )}
      <BotaoGrande variant="outline" className="w-full" onClick={() => mudar({ eNovo: true })}>
        <Plus /> Fornecedor novo
      </BotaoGrande>
    </div>
  );
}

const Quantas = ({ valor, mudar }) => (
  <Campo nome="Quantas">
    <Input
      inputMode="numeric"
      className="h-11 text-base"
      value={valor}
      onChange={(e) => mudar(soNumeros(e.target.value, 3))}
    />
  </Campo>
);

function Linha({ linha, mudar }) {
  const { nome, disse, marcada, varias, quantidade, serie, aviso } = linha;
  return (
    <li className="space-y-2 py-2">
      <label className="flex min-h-11 cursor-pointer items-start gap-3 py-1">
        <Checkbox
          className="mt-0.5 h-6 w-6 [&_svg]:size-5"
          checked={marcada}
          onCheckedChange={(sim) => mudar({ marcada: sim === true })}
        />
        <span className="min-w-0 flex-1 break-words">
          <span className="font-medium">{nome}</span>
          {disse.map((dito) => (
            <span key={dito} className="block text-sm text-slate-600">
              {dito}
            </span>
          ))}
        </span>
      </label>
      {/* o defeito não tem número de série, e o da peça do cadastro quem sabe é o cadastro */}
      {marcada && (varias || serie != null) && (
        <div className="flex gap-2 pl-9 text-sm">
          {varias && (
            <div className="w-20 shrink-0">
              <Quantas valor={quantidade} mudar={(quantas) => mudar({ quantidade: quantas })} />
            </div>
          )}
          {serie != null && (
            <div className="min-w-0 flex-1">
              <Campo nome="Número de série">
                {/* cresce com o que está escrito: são até dez números numa linha só */}
                <Textarea
                  className="min-h-11 resize-none py-2.5 text-base [field-sizing:content] md:text-base"
                  rows={Math.ceil(serie.length / 24) || 1}
                  maxLength={500}
                  value={serie}
                  onChange={(e) => mudar({ serie: e.target.value })}
                />
              </Campo>
            </div>
          )}
        </div>
      )}
      {marcada && aviso && <p className="pl-9 text-sm font-medium text-amber-800">{aviso}</p>}
    </li>
  );
}

/**
 * As linhas de um caminhão. As do caminhão do botão vêm sem título: o nome dele já está no alto da folha. `conta`: na lista
 * de vencimentos, quantas estão marcadas na dobra fechada.
 */
function Parte({ parte, todas, conta, mudar }) {
  const { nome, marcada, linhas } = parte;
  const quantas = linhas.length;
  const vao = linhas.filter((l) => l.marcada).length;
  const marcar = (sim) => mudar(Object.fromEntries(linhas.map(({ id }) => [id, { marcada: sim }])));
  const lista = (
    <>
      {quantas > 1 && (
        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" className="h-11" onClick={() => marcar(true)}>
            Marcar {todas}
          </Button>
          <Button variant="outline" className="h-11" onClick={() => marcar(false)}>
            Desmarcar {todas}
          </Button>
        </div>
      )}
      <ul className="divide-y">
        {linhas.map((linha) => (
          <Linha key={linha.id} linha={linha} mudar={(novo) => mudar({ [linha.id]: novo })} />
        ))}
      </ul>
    </>
  );
  if (marcada) return lista;
  return (
    <Dobra
      titulo={nome}
      total={conta ? `${vao} de ${quantas} marcadas` : quantas}
      dobrada={quantas > MUITAS}
    >
      {lista}
    </Dobra>
  );
}

/** O que não está na lista, escrito à mão. */
function Outra({ outra, oficina, mudar, tirar }) {
  return (
    <div className="flex items-end gap-2">
      <div className="min-w-0 flex-1">
        <Campo nome={oficina ? "O que é para fazer" : "Nome da ferramenta"}>
          <Input
            autoFocus
            className="h-11 text-base"
            maxLength={60}
            value={outra.nome}
            onChange={(e) => mudar({ nome: e.target.value })}
          />
        </Campo>
      </div>
      {!oficina && (
        <div className="w-20 shrink-0">
          <Quantas valor={outra.quantidade} mudar={(quantidade) => mudar({ quantidade })} />
        </div>
      )}
      <Button
        variant="outline"
        size="icon"
        aria-label="Tirar"
        className="h-11 w-11 shrink-0"
        onClick={tirar}
      >
        <X />
      </Button>
    </div>
  );
}

/** O envio já está gravado. O papel é outra coisa: pode falhar, e aí é só baixar de novo. */
export function Gravado({ envio, empresa, erro, ocupado, baixar, aoFechar }) {
  return (
    <>
      <Faixa tom="certo" className="text-base">
        Envio {envio.numero} gravado. {envio.fornecedor}: {quantasVao(envio)}.
      </Faixa>
      {erro ? (
        <Faixa tom="erro">O envio está gravado, mas a lista não baixou. {erro}</Faixa>
      ) : (
        <p className="text-slate-600">
          {/* a tela não sabe se o navegador deixou baixar: não diz que baixou */}
          {ocupado
            ? "Baixando a lista..."
            : "Mandei baixar a lista. Se ela não apareceu, toque em Baixar de novo. Ela vai junto, para o fornecedor conferir e assinar."}
        </p>
      )}
      <BotaoGrande variant="outline" className="w-full" disabled={ocupado} onClick={baixar}>
        <Download /> Baixar de novo
      </BotaoGrande>
      <BotaoGrande asChild variant="outline" className="w-full">
        <a href={linkDoWhatsApp(envio, empresa)} target="_blank" rel="noreferrer">
          <MessageCircle /> Mandar no WhatsApp
        </a>
      </BotaoGrande>
      <BotaoGrande className="w-full" onClick={aoFechar}>
        Fechar
      </BotaoGrande>
    </>
  );
}

/**
 * `caminhao`: { id, nome }, o do cartão em que a pessoa tocou. `so`: a ferramenta, quando o toque foi no botão dela; aí
 * só ela vem marcada, e as outras do caminhão ficam logo abaixo, para marcar se forem junto. `lista`: as partes de
 * partesDaLista, quando o que vai são peças do cadastro, e não o que a equipe marcou na vistoria.
 */
export default function Enviar({
  tipo,
  caminhao,
  so,
  lista,
  painel,
  irregular,
  envios,
  empresa,
  recarregar,
  aoFechar,
}) {
  const { hoje } = irregular;
  const oficina = tipo === "oficina";
  // a lista é a de quando a folha abriu: a tela de trás se atualiza sozinha, e o que foi marcado não se perde
  const [listas] = useState(() => lista ?? listasDoEnvio(tipo, caminhao.id, irregular, envios, so));
  const [dados, setDados] = useState(() => ({
    id: crypto.randomUUID(), // nasce com a folha: tocar duas vezes não cria dois envios
    fornecedor_id: "",
    eNovo: false,
    novo: { nome: "", telefone: "", cnpj: "" },
    linhas: {}, // só o que a pessoa mudou em cada uma: { marcada, quantidade, serie }
    outras: [],
    saiu_em: hoje,
    volta_prevista: "",
    observacao: "",
  }));
  const [feito, setFeito] = useState(null);
  const fornecedores = useDados(() => lerFornecedores(empresa.id), [empresa.id]);
  // se o cadastro das peças não vier, dá para enviar assim mesmo: só falta o número de série
  const { dados: pecas } = useDados(
    () => (oficina || lista ? [] : lerPecasDoCadastro(empresa.id)),
    [empresa.id]
  );
  const gravacao = useAcao();
  const papel = useAcao();

  const mudar = (novo) => setDados((antes) => ({ ...antes, ...novo }));
  const mudarLinhas = (novas) =>
    setDados((antes) => {
      const linhas = { ...antes.linhas };
      for (const [id, nova] of Object.entries(novas)) linhas[id] = { ...linhas[id], ...nova };
      return { ...antes, linhas };
    });
  const mudarOutra = (chave, novo) =>
    setDados((antes) => ({
      ...antes,
      outras: antes.outras.map((o) => (o.chave === chave ? { ...o, ...novo } : o)),
    }));

  const noPainel = (id) => painel.caminhoes.find((c) => c.id === id);
  const pelaLista = foramPelaLista(envios);
  const daFerramenta = (f, mudou) => {
    const todas = f.quantidade ?? 1;
    // ao conserto quase nunca vão todas as iguais, e a que já voltou reprovada só sai da lista quando vão todas: nesses
    // dois, "Quantas" nasce em branco, e a pessoa escreve
    const escreve = todas > 1 && (tipo === "conserto" || voltasRuins(f, envios).length > 0);
    const quantidade = mudou?.quantidade ?? (escreve ? "" : todas);
    return {
      ...itemDaFerramenta(
        { ...f, quantidade: Number(quantidade) || todas },
        pecas ?? [],
        noPainel(f.caminhao_id)
      ),
      quantidade,
      todas,
      varias: todas > 1,
      disse: [oQueDisse(f), deQuem(f), ...iguaisNoLaboratorio(f, pelaLista)].filter(Boolean),
    };
  };
  const doDefeito = (p) => {
    const item = itemDoDefeito(p);
    return { ...item, disse: [textoAoLadoDoNome(p)].filter((t) => t && t !== item.nome) };
  };
  const partes = listas.map(({ nome, marcada, itens }) => ({
    nome,
    marcada: lista ? !nome : marcada,
    linhas: itens.map((x) => {
      const mudou = dados.linhas[x.id];
      if (lista) return { ...x, ...mudou };
      return {
        id: x.id,
        marcada: marcada && (!so || x.id === so),
        ...(oficina ? doDefeito(x) : daFerramenta(x, mudou)),
        ...mudou,
      };
    }),
  }));
  const vao = partes.flatMap(({ linhas }) => linhas.filter((l) => l.marcada));

  const { novo, eNovo, fornecedor_id, saiu_em, volta_prevista, observacao, outras } = dados;
  const envio = {
    id: dados.id,
    tipo,
    caminhao_id: caminhao.id,
    ...(eNovo ? { fornecedor_novo: { ...novo, cnpj: arrumarCnpj(novo.cnpj) } } : { fornecedor_id }),
    saiu_em,
    volta_prevista: volta_prevista || null,
    observacao: observacao.trim() || null,
    itens: [
      ...vao.map(({ quantidade, nome, motivo, ...l }) => ({
        ...(oficina
          ? { problema_id: l.problema_id }
          : { pendencia_id: l.pendencia_id, serie: l.serie, vence: l.vence }),
        cadastro_id: l.cadastro_id,
        nome,
        quantidade: Number(quantidade),
        motivo,
      })),
      ...outras.map(({ nome, quantidade }) => ({ nome, quantidade: Number(quantidade) })),
    ],
  };
  const paraQuem = eNovo
    ? novo.nome.trim()
    : fornecedores.dados?.find((f) => f.id === fornecedor_id)?.nome;
  const tem = Object.fromEntries(vao.map((l) => [l.pendencia_id ?? l.cadastro_id, l.todas]));
  const falta = conferirEnvio(envio, hoje, tem);

  const baixar = (gravado) =>
    papel.fazer(() => baixarEnvio(gravado, empresa, noPainel(gravado.caminhao_id)));
  const enviar = async () => {
    let gravado;
    const deu = await gravacao.fazer(async () => {
      gravado = await enviarParaManutencao(empresa.id, envio);
    });
    if (!deu) return;
    // "No cadastro são 4." não fica gravado: é só para este papel
    const avisos = new Map(vao.map((l) => [l.pendencia_id, l.aviso]));
    gravado = {
      ...gravado,
      itens: gravado.itens.map((i) => ({ ...i, aviso: avisos.get(i.pendencia_id) })),
    };
    setFeito(gravado);
    recarregar();
    await baixar(gravado);
  };

  if (feito)
    return (
      <Folha titulo={TITULO[tipo]} detalhe={caminhao.nome} voltar={aoFechar}>
        <Gravado
          envio={feito}
          empresa={empresa}
          erro={papel.erro}
          ocupado={papel.ocupado}
          baixar={() => baixar(feito)}
          aoFechar={aoFechar}
        />
      </Folha>
    );
  return (
    <Folha
      titulo={TITULO[tipo]}
      detalhe={caminhao.nome}
      voltar={aoFechar}
      rodape={
        <Gravar
          falta={falta}
          resumo={!falta && resumoDoEnvio(envio, paraQuem)}
          erro={gravacao.erro}
          ocupado={gravacao.ocupado}
          onClick={enviar}
        >
          Enviar e baixar a lista
        </Gravar>
      }
    >
      <section className="space-y-3">
        <Pergunta>Para quem?</Pergunta>
        <ParaQuem fornecedores={fornecedores} dados={dados} mudar={mudar} />
      </section>
      <section className="space-y-3">
        <Pergunta>O que vai?</Pergunta>
        {partes.map((parte, i) => (
          <Parte
            key={i}
            parte={parte}
            todas={oficina ? "todos" : "todas"}
            conta={Boolean(lista)}
            mudar={mudarLinhas}
          />
        ))}
        {outras.map((outra) => (
          <Outra
            key={outra.chave}
            outra={outra}
            oficina={oficina}
            mudar={(nova) => mudarOutra(outra.chave, nova)}
            tirar={() => mudar({ outras: outras.filter((o) => o !== outra) })}
          />
        ))}
        <BotaoGrande
          variant="outline"
          className="w-full"
          onClick={() =>
            mudar({ outras: [...outras, { chave: crypto.randomUUID(), nome: "", quantidade: 1 }] })
          }
        >
          <Plus /> {oficina ? "Colocar outro serviço" : "Colocar outra"}
        </BotaoGrande>
      </section>
      <section className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Campo nome="Saiu em">
            <Input
              type="date"
              className={GRANDE}
              min={somarDias(hoje, -30)}
              max={hoje}
              value={saiu_em}
              onChange={(e) => mudar({ saiu_em: e.target.value })}
            />
          </Campo>
          <Campo nome="Volta em (se souber)">
            <Input
              type="date"
              className={GRANDE}
              min={saiu_em || hoje}
              max={somarDias(saiu_em || hoje, 365)}
              value={volta_prevista}
              onChange={(e) => mudar({ volta_prevista: e.target.value })}
            />
          </Campo>
        </div>
        <Campo nome="Observação (se tiver)">
          <Textarea
            className="text-base md:text-base"
            rows={2}
            maxLength={500}
            value={observacao}
            onChange={(e) => mudar({ observacao: e.target.value })}
          />
        </Campo>
      </section>
    </Folha>
  );
}

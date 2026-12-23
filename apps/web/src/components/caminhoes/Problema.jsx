// Um defeito: o que é, quem viu, como está e o que o gestor pode fazer. Cada decisão é uma pergunta, na mesma folha.
import React, { useState } from "react";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { decidir, verProblema } from "@/lib/caminhoes/dados";
import {
  botoesDe,
  comoEsta,
  conferirDecisao,
  datasDe,
  linhaDoHistorico,
  marcasDe,
  outrosParados,
  perguntaDoMotivo,
  porQueNao,
  porQueParado,
  QUEM_CONSERTA,
  quemDecide,
  quemViu,
  resumoDe,
} from "@/lib/caminhoes/decisao";
import { nomeDaFoto, quando } from "@/lib/caminhoes/semaforo";
import { formatarDataBR } from "@/lib/financeiro-utils";
import { formatNumber } from "@/lib/formatters";
import {
  Arquivos,
  BotaoGrande,
  Carregando,
  Faixa,
  Folha,
  Gravar,
  Opcao,
  useAcao,
  useDados,
} from "./comum";
import Conserto from "./Conserto";

const Pergunta = ({ children }) => <h3 className="text-lg font-semibold">{children}</h3>;

function Quem({ dados, mudar }) {
  return (
    <>
      <Pergunta>Quem vai consertar?</Pergunta>
      <div className="grid grid-cols-2 gap-2">
        {Object.entries(QUEM_CONSERTA).map(([quem, nome]) => (
          <Opcao
            key={quem}
            marcada={dados.quem_conserta === quem}
            onClick={() => mudar({ quem_conserta: quem })}
          >
            {nome}
          </Opcao>
        ))}
      </div>
      {dados.quem_conserta === "equipe" && (
        <p>Só quem é capacitado e autorizado pela empresa, com peça original ou equivalente.</p>
      )}
    </>
  );
}

function Data({ tipo, p, hoje, dados, mudar }) {
  const [outra, setOutra] = useState(false);
  const { de, ate, atalhos } = datasDe(tipo, p, hoje);
  const adia = tipo === "adiamento";
  const escolher = (data_limite, digitada = false) => {
    setOutra(digitada);
    mudar({ data_limite });
  };
  return (
    <>
      <Pergunta>{adia ? "Adiar até quando?" : "Consertar até quando?"}</Pergunta>
      <div className="grid grid-cols-2 gap-2">
        {atalhos.map(({ dias, data }) => (
          <Opcao
            key={dias}
            marcada={!outra && dados.data_limite === data}
            onClick={() => escolher(data)}
          >
            {adia && "Mais "}
            {dias} dias{" "}
            <span className="w-full text-sm font-normal">até {formatarDataBR(data)}</span>
          </Opcao>
        ))}
        <Opcao marcada={outra} onClick={() => escolher(undefined, true)}>
          Outra data
        </Opcao>
      </div>
      {outra && (
        <Input
          type="date"
          aria-label="Outra data"
          className="h-12 text-base"
          min={de}
          max={ate}
          value={dados.data_limite ?? ""}
          onChange={(e) => escolher(e.target.value, true)}
        />
      )}
    </>
  );
}

function Mesmo({ p, hoje, dados, mudar }) {
  return (
    <>
      <Pergunta>É o mesmo que qual?</Pergunta>
      {p.iguais.map((o) => (
        <Opcao
          key={o.id}
          className="w-full justify-start px-4 text-left"
          marcada={dados.mesmo_que === o.id}
          onClick={() => mudar({ mesmo_que: o.id })}
        >
          {o.texto}{" "}
          <span className="w-full text-sm font-normal">
            {o.visto_por}, {quando(o.visto_em, hoje)}
          </span>
        </Opcao>
      ))}
    </>
  );
}

const PASSO = { corretiva: Quem, programada: Data, adiamento: Data, mesmo: Mesmo };

export function Decisao({ tipo, p, outros, hoje, gravou }) {
  const [dados, setDados] = useState({});
  const { fazer, ocupado, erro } = useAcao();
  const mudar = (novo) => setDados({ ...dados, ...novo });
  const Passo = PASSO[tipo];
  const motivo = perguntaDoMotivo(tipo, p);
  const pedirMotivo = motivo && !conferirDecisao(tipo, { ...dados, motivo: "sim" }, p, hoje);
  const falta = conferirDecisao(tipo, dados, p, hoje);
  const resumo = falta ? "" : resumoDe(tipo, dados, p, outros);
  const gravar = async () => {
    if (await fazer(() => decidir(p.id, tipo, dados))) gravou(resumo);
  };
  return (
    <div className="space-y-4">
      {Passo && <Passo tipo={tipo} p={p} hoje={hoje} dados={dados} mudar={mudar} />}
      {pedirMotivo && (
        <label className="block space-y-2">
          <Pergunta>{motivo}</Pergunta>
          <Textarea
            className="text-base"
            rows={3}
            maxLength={500}
            value={dados.motivo ?? ""}
            onChange={(e) => mudar({ motivo: e.target.value })}
          />
        </label>
      )}
      <Gravar falta={falta} resumo={resumo} erro={erro} ocupado={ocupado} onClick={gravar}>
        Salvar decisão
      </Gravar>
    </div>
  );
}

const ROTULO = {
  corretiva: "Corretiva: consertar agora",
  programada: "Programada: marcar a data",
  adiamento: "Adiar o conserto",
  conserto: "Registrar o conserto",
  nao_defeito: "Conferi, e não é defeito",
  mesmo: "É o mesmo que outro",
  negou_telefone: "Não foi liberado",
};
const rotuloDe = (tipo, { situacao, quem_conserta, telefone }, meuEmail) =>
  ({
    "decidir conserto": "Já consertou",
    "conserto corretiva": quem_conserta && "Trocar quem conserta",
    "confirmar_telefone conserto": "Confirmo: já consertou",
    "confirmar_telefone nao_defeito": "Confirmo: não é defeito",
    "confirmar_telefone negou_telefone": telefone?.quem_email === meuEmail && "Não liberei",
  })[`${situacao} ${tipo}`] || ROTULO[tipo];

function Historico({ historico, hoje }) {
  return (
    <section className="space-y-3">
      <h3 className="font-semibold">Histórico</h3>
      <ol className="space-y-4 border-l-2 pl-4 text-sm">
        {historico.map((h, i) => {
          const { titulo, texto } = linhaDoHistorico(h);
          const doConserto = { id: "conserto", ref: h.foto_ref, nome: "Foto do conserto" };
          return (
            <li key={i} className="space-y-1">
              <p className="font-medium">{titulo}</p>
              {texto && <p>{texto}</p>}
              <p className="text-slate-600">
                {h.por}, {quando(h.em, hoje)}
              </p>
              <Arquivos
                arquivos={h.foto_ref ? [doConserto] : h.arquivos}
                nomeDe={(a) => a.nome ?? nomeDaFoto(a)}
              />
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function Detalhes({ p, outros, irregular, pedir }) {
  const { hoje, meu_email } = irregular;
  const parado = porQueParado(p, outros, hoje);
  const marcas = marcasDe(p);
  const botoes = botoesDe(p, { euDecido: p.eu_decido, meuEmail: meu_email, hoje });
  return (
    <>
      <Arquivos arquivos={p.arquivos} nomeDe={nomeDaFoto} />
      <p className="text-lg font-medium">“{p.texto}”</p>
      <p>
        {quemViu(p)}
        {p.km > 0 && ` KM ${formatNumber(p.km)}.`}
      </p>
      <Faixa tom={p.parado ? "erro" : "aviso"} className="text-base">
        {parado}
      </Faixa>
      {marcas.length > 0 && (
        <ul className="list-disc space-y-1 pl-5 text-amber-800">
          {marcas.map((marca) => (
            <li key={marca}>{marca}</li>
          ))}
        </ul>
      )}
      <p className="empty:hidden">{comoEsta(p, hoje)}</p>
      <Faixa>{p.situacao !== "fechado" && quemDecide(irregular)}</Faixa>
      {botoes.length > 0 && (
        <div className="space-y-2">
          {botoes.map((tipo, i) => (
            <BotaoGrande
              key={tipo}
              variant={i ? "outline" : tipo === "corretiva" ? "destructive" : "default"}
              className="w-full"
              onClick={() => pedir(tipo)}
            >
              {rotuloDe(tipo, p, meu_email)}
            </BotaoGrande>
          ))}
          <p className="text-sm text-slate-600 empty:hidden">{porQueNao(p, hoje)}</p>
        </div>
      )}
      {p.historico?.length > 0 && <Historico historico={p.historico} hoje={hoje} />}
    </>
  );
}

/** `aberto`: o problema como veio na lista. A folha mostra logo o que tem e lê o resto. */
export default function Problema({ aberto, irregular, recarregar, aoFechar }) {
  const { hoje } = irregular;
  const { dados, erro } = useDados(() => verProblema(aberto.id), [aberto.id]);
  const [passo, setPasso] = useState(null);
  const [feito, setFeito] = useState(null);
  const p = { ...aberto, ...dados };
  const outros = outrosParados(p, irregular.problemas);
  const Passo = passo === "conserto" ? Conserto : Decisao;
  const gravou = (resumo) => {
    setFeito(resumo);
    recarregar();
  };
  return (
    <Folha
      titulo={p.titulo}
      detalhe={`${p.caminhao} · ${quando(p.visto_em, hoje)}`}
      voltar={passo && !feito ? () => setPasso(null) : aoFechar}
    >
      <Faixa tom="erro">{erro?.message}</Faixa>
      {feito ? (
        <>
          <Faixa tom="certo" className="text-base">
            Pronto. {feito}
          </Faixa>
          <BotaoGrande className="w-full" onClick={aoFechar}>
            Voltar à lista
          </BotaoGrande>
        </>
      ) : passo ? (
        <Passo tipo={passo} p={p} outros={outros} hoje={hoje} gravou={gravou} />
      ) : (
        <>
          <Detalhes p={p} outros={outros} irregular={irregular} pedir={setPasso} />
          {!dados && !erro && <Carregando />}
        </>
      )}
    </Folha>
  );
}

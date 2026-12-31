// O laudo novo das que voltaram aprovadas do laboratório: o número e o vencimento de cada uma, que passam a valer no
// cadastro do Ferramental.
import React, { useState } from "react";
import { Input } from "@/components/ui/input";
import { escreverLaudos } from "@/lib/caminhoes/dados";
import {
  conferirLaudos,
  dataDeVarias,
  diasDoLaudo,
  ganhamLaudo,
  laudosEscritos,
  laudosParaGravar,
  resumoDosLaudos,
} from "@/lib/caminhoes/laboratorio";
import { linhasDoEnvio } from "@/lib/caminhoes/manutencao";
import { Anexar, Anexos } from "./Chegou";
import { BotaoGrande, Campo, Faixa, Folha, Gravar, useAcao } from "./comum";

const GRANDE = "h-12 text-base";

function Laudo({ item, campo, dias, ocupado, mudar }) {
  const { faixa, nome, serie, com } = item;
  return (
    <li className="space-y-2 py-3">
      {faixa && <h3 className="font-semibold">{faixa}</h3>}
      <p className="break-words font-medium">
        {nome}
        <span className="block text-sm font-normal text-slate-600">
          {[serie, com && `Com ${com}`].filter(Boolean).join(". ")}
        </span>
      </p>
      <div className="grid grid-cols-2 gap-2">
        <Campo nome="Nº do laudo">
          <Input
            className={GRANDE}
            maxLength={60}
            disabled={ocupado}
            value={campo.numero}
            onChange={(e) => mudar({ numero: e.target.value })}
          />
        </Campo>
        <Campo nome="Vence em">
          <Input
            type="date"
            className={GRANDE}
            {...dias}
            disabled={ocupado}
            value={campo.vence}
            onChange={(e) => mudar({ vence: e.target.value })}
          />
        </Campo>
      </div>
    </li>
  );
}

/** `envio`: o da lista, que se atualiza. `envios`: todos, para saber qual já foi de novo ao laboratório. */
export default function LaudosNovos({ envio, envios, recarregar, aoFechar }) {
  // a lista é a de quando a folha abriu: a tela de trás se atualiza sozinha, e o que foi escrito não se perde
  const [itens] = useState(() => linhasDoEnvio({ itens: ganhamLaudo(envio, envios) }));
  const [todas, setTodas] = useState(""); // a data que vale para várias
  const [escritos, setEscritos] = useState({}); // só o que a pessoa mudou: { id: { numero, vence } }
  const [pronto, setPronto] = useState("");
  const { fazer, ocupado, erro } = useAcao();
  const campos = laudosEscritos(itens, escritos, todas);
  const laudos = laudosParaGravar(itens, campos);
  const resumo = resumoDosLaudos(laudos);
  const dias = diasDoLaudo(envio);
  const varias = dataDeVarias(itens);
  const mudar = (id, novo) =>
    setEscritos((antes) => ({ ...antes, [id]: { ...antes[id], ...novo } }));
  const gravar = () =>
    fazer(async () => {
      await escreverLaudos(envio.id, laudos);
      setPronto(resumo);
      await recarregar();
    });

  const folha = {
    titulo: "Laudos novos",
    detalhe: `Envio ${envio.numero}: ${envio.fornecedor}`,
    voltar: aoFechar,
  };
  if (pronto)
    return (
      <Folha {...folha}>
        <Faixa tom="certo" className="text-base">
          Pronto. {pronto}
        </Faixa>
        <Anexos arquivos={envio.arquivos} />
        <div className="grid gap-2">
          <Anexar envio={envio} recarregar={recarregar} />
          <BotaoGrande onClick={aoFechar}>Fechar</BotaoGrande>
        </div>
      </Folha>
    );
  // a volta foi registrada, mas a lista não se atualizou: caiu a internet
  if (!itens.length)
    return (
      <Folha {...folha}>
        <Faixa>A lista ainda não se atualizou. Feche, toque em Atualizar e abra de novo.</Faixa>
        <BotaoGrande className="w-full" onClick={aoFechar}>
          Fechar
        </BotaoGrande>
      </Folha>
    );
  return (
    <Folha
      {...folha}
      rodape={
        <Gravar
          falta={conferirLaudos(envio, itens, campos)}
          resumo={resumo}
          erro={erro}
          ocupado={ocupado}
          onClick={gravar}
        >
          Gravar
        </Gravar>
      }
    >
      {varias && (
        <Campo nome={varias}>
          <Input
            type="date"
            className={GRANDE}
            {...dias}
            disabled={ocupado}
            value={todas}
            onChange={(e) => setTodas(e.target.value)}
          />
        </Campo>
      )}
      <ul className="divide-y">
        {itens.map((item, i) => (
          <Laudo
            key={item.id}
            item={item}
            campo={campos[i]}
            dias={dias}
            ocupado={ocupado}
            mudar={(novo) => mudar(item.id, novo)}
          />
        ))}
      </ul>
    </Folha>
  );
}

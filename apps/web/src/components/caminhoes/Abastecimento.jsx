// O abastecimento de um checklist: os litros, a KM, a média e a foto do comprovante. Quem edita acerta os números.
import React, { useState } from "react";
import { Input } from "@/components/ui/input";
import { acertarAbastecimento } from "@/lib/caminhoes/dados";
import { conferirAcerto, lerAcerto, resumoDoAcerto } from "@/lib/caminhoes/decisao";
import {
  avisosDoAbastecimento,
  depoisDoMotorista,
  mediaEscrita,
  oQueAbasteceu,
  porQueSemMedia,
  quando,
} from "@/lib/caminhoes/semaforo";
import { formatNumber } from "@/lib/formatters";
import { Arquivos, BotaoGrande, Faixa, Folha, Gravar, Opcao, useAcao } from "./comum";

/** Duas por linha: três deixam o comprovante pequeno demais. */
const Comprovante = ({ arquivos }) => (
  <div className="max-w-sm [&_ul]:grid-cols-2">
    <Arquivos arquivos={arquivos} nomeDe={() => "Comprovante"} />
  </div>
);

const CAMPOS = { km: "KM do painel", litros: "Litros do comprovante" };
const escrito = (numero) => (numero == null ? "" : formatNumber(numero));

export function Acerto({ a, hoje, aoAcertar, aoFechar }) {
  const [dados, setDados] = useState({
    km: escrito(a.km),
    litros: escrito(a.litros),
    encheu: a.encheu,
  });
  const { fazer, ocupado, erro } = useAcao();
  const lido = lerAcerto(dados);
  const falta = conferirAcerto(lido);
  const salvar = async () => {
    const deu = await fazer(async () => {
      await acertarAbastecimento(a.id, lido);
      await aoAcertar();
    });
    if (deu) aoFechar();
  };
  return (
    <Folha
      titulo="Acertar o abastecimento"
      detalhe={`${a.por}, ${quando(a.em, hoje)}`}
      voltar={aoFechar}
    >
      <Comprovante arquivos={a.arquivos} />
      {Object.entries(CAMPOS).map(([campo, nome]) => (
        <label key={campo} className="block space-y-1.5">
          <span className="font-medium">{nome}</span>
          <Input
            inputMode="decimal"
            className="h-12 text-base"
            value={dados[campo]}
            onChange={(e) => setDados({ ...dados, [campo]: e.target.value })}
          />
        </label>
      ))}
      <div role="group" aria-label="Encheu o tanque?" className="space-y-2">
        <h3 className="text-lg font-semibold">Encheu o tanque?</h3>
        <div className="grid grid-cols-2 gap-2">
          <Opcao marcada={dados.encheu} onClick={() => setDados({ ...dados, encheu: true })}>
            Encheu
          </Opcao>
          <Opcao marcada={!dados.encheu} onClick={() => setDados({ ...dados, encheu: false })}>
            Não encheu
          </Opcao>
        </div>
      </div>
      <Gravar
        falta={falta}
        resumo={falta ? "" : resumoDoAcerto(lido)}
        erro={erro}
        ocupado={ocupado}
        onClick={salvar}
      >
        Salvar
      </Gravar>
    </Folha>
  );
}

/** `aoAcertar()` relê a tela: a média deste, e a do próximo, mudam com o acerto. */
export default function Abastecimento({ a, hoje, edita, aoAcertar }) {
  const [acertando, setAcertando] = useState(false);
  return (
    <section className="space-y-2 rounded-lg bg-slate-50 p-3 text-sm">
      <h4 className="text-xs font-medium text-slate-600">Abastecimento</h4>
      <p className="text-base font-semibold">{oQueAbasteceu(a)}</p>
      {a.media == null ? (
        <p>Sem média: {porQueSemMedia(a)}.</p>
      ) : (
        <p>
          <span className="text-base font-semibold">{mediaEscrita(a.media)}</span>, em{" "}
          {formatNumber(a.rodou)} km desde a última vez que encheu
        </p>
      )}
      <p>
        {a.por}, {quando(a.em, hoje)}
      </p>
      <p className="empty:hidden">{depoisDoMotorista(a)}</p>
      <Faixa>{avisosDoAbastecimento(a).join(". ")}</Faixa>
      <Comprovante arquivos={a.arquivos} />
      {edita && (
        <BotaoGrande
          variant="outline"
          className="w-full md:w-auto"
          onClick={() => setAcertando(true)}
        >
          Acertar
        </BotaoGrande>
      )}
      {acertando && (
        <Acerto a={a} hoje={hoje} aoAcertar={aoAcertar} aoFechar={() => setAcertando(false)} />
      )}
    </section>
  );
}

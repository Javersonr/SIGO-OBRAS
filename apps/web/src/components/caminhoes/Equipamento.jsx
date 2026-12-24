// Os dados do equipamento: o que sai no alto da folha da concessionária e o que diz a idade de cada parte.
import React, { useState } from "react";
import { Input } from "@/components/ui/input";
import { salvarEquipamento } from "@/lib/caminhoes/dados";
import { comoSeEscreve, conferirEquipamento, equipamentoParaSalvar } from "@/lib/caminhoes/guias";
import { Campo, Folha, Gravar, Opcao, useAcao } from "./comum";

const Parte = ({ nome, children }) => (
  <section className="space-y-5 rounded-xl border p-4">
    <h3 className="text-lg font-semibold">{nome}</h3>
    {children}
  </section>
);

const Dupla = ({ children }) => <div className="grid grid-cols-2 items-end gap-3">{children}</div>;

/** Enquanto ninguém disse, nenhum dos dois vem marcado. */
const SimOuNao = ({ pergunta, valor, mudar }) => (
  <div role="group" aria-label={pergunta} className="space-y-1.5">
    <p className="font-medium">{pergunta}</p>
    <div className="grid grid-cols-2 gap-2">
      <Opcao marcada={valor === true} onClick={() => mudar(true)}>
        Sim
      </Opcao>
      <Opcao marcada={valor === false} onClick={() => mudar(false)}>
        Não
      </Opcao>
    </div>
  </div>
);

export default function Equipamento({ caminhao, hoje, aoFechar, aoSalvar }) {
  // sem o ano na ficha, o banco conta a idade pelo do cadastro do caminhão
  const ano_fabricacao = caminhao.ficha.ano_fabricacao ?? caminhao.ano;
  const ficha = { ...caminhao.ficha, ano_fabricacao };
  const [dados, setDados] = useState({}); // só o que a pessoa mexeu
  const { fazer, ocupado, erro } = useAcao();
  const mudar = (campo, valor) => setDados({ ...dados, [campo]: valor });
  const escrever = (nome, campo, numero) => (
    <Campo nome={nome}>
      <Input
        className="h-12 text-base"
        maxLength={80}
        inputMode={numero}
        value={dados[campo] ?? comoSeEscreve(campo, ficha[campo])}
        onChange={(e) => mudar(campo, e.target.value)}
      />
    </Campo>
  );
  const perguntar = (pergunta, campo) => (
    <SimOuNao
      pergunta={pergunta}
      valor={dados[campo] ?? ficha[campo]}
      mudar={(valor) => mudar(campo, valor)}
    />
  );
  /** Os três campos que toda parte tem na folha. */
  const daParte = (parte) => (
    <>
      {escrever("Fabricante", `${parte}_fabricante`)}
      <Dupla>
        {escrever("Ano de fabricação", `${parte}_ano`, "numeric")}
        {escrever("Número de série", `${parte}_serie`)}
      </Dupla>
    </>
  );

  const mudou = equipamentoParaSalvar(dados, ficha);
  const falta =
    conferirEquipamento(dados, hoje) ?? (Object.keys(mudou).length ? null : "Nada mudou ainda.");
  const salvar = () =>
    fazer(async () => {
      await salvarEquipamento(caminhao.id, mudou);
      await aoSalvar();
    });

  return (
    <Folha
      voltar={aoFechar}
      titulo="Dados do equipamento"
      detalhe={[caminhao.apelido, caminhao.placa].filter(Boolean).join(" · ")}
      rodape={
        <Gravar falta={falta} erro={erro} ocupado={ocupado} onClick={salvar}>
          Salvar
        </Gravar>
      }
    >
      <p>Saem no alto da folha da concessionária. Pode preencher aos poucos.</p>
      <Parte nome="Caminhão">
        <div className="space-y-1.5">
          {escrever("Ano de fabricação", "ano_fabricacao", "numeric")}
          <p className="text-sm text-slate-600">No documento, é o primeiro dos dois anos.</p>
        </div>
        <div className="space-y-1.5">
          {perguntar("É um veículo leve ou médio?", "leve")}
          <p className="text-sm text-slate-600">
            Caminhonete, por exemplo. A concessionária aceita leve e médio até 10 anos, e os outros
            até 15.
          </p>
        </div>
      </Parte>
      {ficha.tem_munck && (
        <Parte nome="Munck">
          {daParte("munck")}
          <Dupla>
            {escrever("Capacidade, em toneladas", "munck_capacidade", "decimal")}
            {escrever("Horas no relógio do munck", "horimetro", "decimal")}
          </Dupla>
          {perguntar("Tem controle remoto?", "controle_remoto")}
        </Parte>
      )}
      {ficha.tem_cesto && <Parte nome="Cesto">{daParte("cesto")}</Parte>}
      {ficha.tem_escada && <Parte nome="Escada do caminhão">{daParte("escada")}</Parte>}
      {ficha.tem_cabine && (
        <Parte nome="Cabine da turma">
          {daParte("cabine")}
          {escrever("Quantas pessoas cabem", "cabine_lugares", "numeric")}
          {perguntar("Está no documento do caminhão?", "cabine_no_documento")}
        </Parte>
      )}
    </Folha>
  );
}

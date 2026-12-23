// Registrar o conserto: o que foi feito, por quem, quando, e se já pode voltar a usar.
import React, { useRef, useState } from "react";
import { Camera } from "lucide-react";
import { sigo } from "@/api/sigoClient";
import { buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { refDoUpload } from "@/lib/anexo-ref";
import { registrarConserto } from "@/lib/caminhoes/dados";
import { conferirConserto, pedeCapacitado, resumoDe } from "@/lib/caminhoes/decisao";
import { cn } from "@/lib/utils";
import { Gravar, Opcao, useAcao } from "./comum";

const Campo = ({ nome, children }) => (
  <label className="block space-y-1.5">
    <span className="font-medium">{nome}</span>
    {children}
  </label>
);

// os tipos que o balde "inspecoes" aceita; com a lista, o iPhone converte a foto para JPEG
const FOTOS = "image/jpeg,image/png,image/webp";

/** Devolve "bucket/caminho". O erro do armazenamento vem em inglês: a tela diz o que conferir. */
async function enviar(foto) {
  const envio = sigo.integrations.Core.UploadFile({ file: foto, bucket: "inspecoes" });
  const ref = await envio.then(refDoUpload, () => null);
  if (!ref) throw new Error("A foto não foi enviada. Confira a internet e o tamanho, até 10 MB.");
  return ref;
}

export default function Conserto({ p, outros, hoje, gravou }) {
  const [dados, setDados] = useState({ dia: hoje });
  const [foto, setFoto] = useState(null);
  const enviada = useRef(null); // foto enviada não se apaga: tentar de novo usa a mesma
  const { fazer, ocupado, erro } = useAcao();
  const mudar = (campo, valor) => setDados({ ...dados, [campo]: valor });
  const campo = (nome, resto) => ({
    value: dados[nome] ?? "",
    onChange: (e) => mudar(nome, e.target.value),
    ...resto,
  });
  const falta = conferirConserto(dados, p, hoje);
  const resumo = resumoDe("conserto", dados, p, outros);
  const registrar = async () => {
    const deu = await fazer(async () => {
      if (foto && enviada.current?.foto !== foto)
        enviada.current = { foto, ref: await enviar(foto) };
      await registrarConserto(p.id, { ...dados, foto_ref: foto && enviada.current.ref });
    });
    if (deu) gravou(resumo);
  };

  return (
    <div className="space-y-5">
      <h3 className="text-lg font-semibold">Registrar o conserto</h3>
      <Campo nome="O que foi feito">
        <Textarea className="text-base" rows={3} maxLength={500} {...campo("feito")} />
      </Campo>
      <Campo nome="Peças trocadas (se houver)">
        <Input className="h-12 text-base" maxLength={500} {...campo("pecas")} />
      </Campo>
      <div className="grid gap-5 sm:grid-cols-2">
        <Campo nome="Quem fez">
          <Input className="h-12 text-base" maxLength={120} {...campo("quem_fez")} />
        </Campo>
        <Campo nome="Dia">
          <Input
            type="date"
            className="h-12 text-base"
            {...campo("dia", { min: p.dia, max: hoje })}
          />
        </Campo>
      </div>
      <label
        className={cn(
          buttonVariants({ variant: "outline" }),
          "h-12 w-full cursor-pointer text-base focus-within:ring-2 focus-within:ring-ring"
        )}
      >
        <Camera />
        <span className="truncate">{foto ? foto.name : "Foto do conserto ou da nota"}</span>
        <input
          type="file"
          accept={FOTOS}
          className="sr-only"
          onChange={(e) => setFoto(e.target.files[0] ?? null)}
        />
      </label>
      {pedeCapacitado(p) && (
        <label className="flex items-start gap-3 rounded-lg border p-3">
          <Checkbox
            className="mt-0.5 h-6 w-6"
            checked={Boolean(dados.capacitado)}
            onCheckedChange={(sim) => mudar("capacitado", sim === true)}
          />
          Feito por pessoa capacitada e autorizada, com peça original ou equivalente.
        </label>
      )}
      <div role="group" aria-label="Ficou seguro?" className="space-y-2">
        <h3 className="text-lg font-semibold">Ficou seguro? Pode voltar a usar?</h3>
        <div className="grid grid-cols-2 gap-2">
          <Opcao
            cor="verde"
            marcada={dados.pode_voltar === true}
            onClick={() => mudar("pode_voltar", true)}
          >
            Pode
          </Opcao>
          <Opcao
            cor="vermelha"
            marcada={dados.pode_voltar === false}
            onClick={() => mudar("pode_voltar", false)}
          >
            Ainda não
          </Opcao>
        </div>
      </div>
      <Gravar falta={falta} resumo={resumo} erro={erro} ocupado={ocupado} onClick={registrar}>
        Registrar
      </Gravar>
    </div>
  );
}

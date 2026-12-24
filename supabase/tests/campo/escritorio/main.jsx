// A aba Caminhões de verdade, sem produção: o banco e as fotos são os do servidor.mjs. Nada daqui vai para o site.
// /escritorio/?quem=gestor&ver=irregular (ou ver=guias) abre direto na pessoa e na parte, como o aviso do WhatsApp abre.
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { Toaster } from "sonner";
import { trocarPessoa } from "@/api/sigoClient";
import Caminhoes from "@/components/caminhoes/Caminhoes";
import "@/index.css";

const PESSOAS = {
  sst: "Rita, da Segurança (edita)",
  gestor: "Gil, o gestor (decide)",
  sara: "Sara, a substituta (decide)",
  ver: "Vera (só olha)",
  nada: "Nando (sem acesso)",
  admin: "Ada, a Admin",
};
const pedido = new URLSearchParams(window.location.search);
const primeira = pedido.get("quem") in PESSOAS ? pedido.get("quem") : "sst";
trocarPessoa(primeira);

function Escritorio({ empresaAtiva }) {
  const [quem, setQuem] = useState(primeira);
  const trocar = (nova) => {
    trocarPessoa(nova);
    setQuem(nova);
  };
  return (
    <div className="min-h-screen space-y-4 bg-slate-50 p-3 sm:p-4 md:p-6">
      <label className="flex items-center gap-2 text-sm font-medium">
        Entrar como
        <select
          className="h-12 min-w-0 flex-1 rounded-lg border bg-white px-3 text-base"
          value={quem}
          onChange={(e) => trocar(e.target.value)}
        >
          {Object.entries(PESSOAS).map(([id, nome]) => (
            <option key={id} value={id}>
              {nome}
            </option>
          ))}
        </select>
      </label>
      <Caminhoes
        key={quem}
        empresaAtiva={empresaAtiva}
        user={{ full_name: PESSOAS[quem], email: "" }}
        ver={pedido.get("ver")}
      />
      <Toaster position="top-right" richColors />
    </div>
  );
}

fetch("/teste/ids")
  .then((r) => r.json())
  .then(({ e1, empresa }) =>
    createRoot(document.getElementById("root")).render(
      <Escritorio empresaAtiva={{ id: e1, nome: empresa }} />
    )
  );

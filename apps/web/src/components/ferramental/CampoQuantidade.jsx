import React, { useState } from "react";

/**
 * Quantidade. O toque já marca o número inteiro, e o campo pode ficar vazio enquanto a pessoa digita. Passou do `max`:
 * fica no máximo e mostra o `aviso`.
 */
export default function CampoQuantidade({
  campo: Campo = "input",
  valor,
  onChange,
  min = 1,
  max,
  aviso = `No máximo ${max}.`,
  ...resto
}) {
  const [vazio, setVazio] = useState(false);
  const [passou, setPassou] = useState(false);

  const digitar = (texto) => {
    const numero = parseInt(texto);
    setVazio(Number.isNaN(numero));
    setPassou(numero > max);
    if (!Number.isNaN(numero)) onChange(Math.max(min, Math.min(max ?? numero, numero)));
  };

  return (
    <>
      <Campo
        {...resto}
        type="number"
        min={min}
        max={max}
        value={vazio ? "" : valor}
        onFocus={(e) => e.target.select()}
        onChange={(e) => digitar(e.target.value)}
        onBlur={() => setVazio(false)}
      />
      {passou && <span className="block text-xs text-amber-700">{aviso}</span>}
    </>
  );
}

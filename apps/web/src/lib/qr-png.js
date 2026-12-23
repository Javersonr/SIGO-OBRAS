import React from "react";
import { createRoot } from "react-dom/client";
import { QRCodeCanvas } from "qrcode.react";
import { aguardarResultado, pngDoQrSePronto } from "@/lib/certificado-ead-falhas";

/**
 * PNG (data URL) do QR, ou null se não ficou pronto em ~3 s. O QRCodeCanvas só desenha num efeito
 * do React, depois de criar o canvas; a conferência de "já foi desenhado" (sem ela saía um QR em
 * branco) é `pngDoQrSePronto`, em certificado-ead-falhas.js, com teste.
 * Quem usa: lib/certificado-ead.js e lib/caminhoes/etiqueta.js.
 */
export async function qrPng(texto, { size, level, marginSize }) {
  const div = document.createElement("div");
  div.style.cssText = "position:fixed;left:-9999px;top:0";
  document.body.appendChild(div);
  const root = createRoot(div);
  try {
    root.render(React.createElement(QRCodeCanvas, { value: texto, size, level, marginSize }));
    return await aguardarResultado(() => pngDoQrSePronto(div.querySelector("canvas")));
  } finally {
    root.unmount();
    div.remove();
  }
}

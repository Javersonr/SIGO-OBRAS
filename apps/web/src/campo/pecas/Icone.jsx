import React from "react";

const FORMAS = {
  polegar_cima: (
    <path d="M7 10v11H3V10h4Zm3 11h7.5a2 2 0 0 0 2-1.6l1.4-7A2 2 0 0 0 19 10h-5l1-5.2A2.2 2.2 0 0 0 12.8 2L9 10v10a1 1 0 0 0 1 1Z" />
  ),
  polegar_baixo: (
    <path d="M17 14V3h4v11h-4Zm-3-11H6.5a2 2 0 0 0-2 1.6l-1.4 7A2 2 0 0 0 5 14h5l-1 5.2A2.2 2.2 0 0 0 11.2 22L15 14V4a1 1 0 0 0-1-1Z" />
  ),
  certo: <path d="m4 13 5 5L20 6" fill="none" strokeWidth="3.5" />,
  x: <path d="M5 5l14 14M19 5 5 19" fill="none" strokeWidth="3.5" />,
  seta: <path d="M5 12h14m-6-7 7 7-7 7" fill="none" strokeWidth="3" />,
  voltar: <path d="M19 12H5m6-7-7 7 7 7" fill="none" strokeWidth="3" />,
  pessoa: <path d="M12 12a5 5 0 1 0 0-10 5 5 0 0 0 0 10Zm-9 10a9 9 0 0 1 18 0H3Z" />,
  outra_pessoa: (
    <path d="M8 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm9 0a3.5 3.5 0 1 0 0-7M1 21a7 7 0 0 1 14 0H1Zm16-6.5a6 6 0 0 1 6 6.5h-4" />
  ),
  telefone: (
    <path d="M6.6 2.5 10 3l1.5 5-2.5 2a13 13 0 0 0 5 5l2-2.5 5 1.5.5 3.4a2 2 0 0 1-2 2.3A17.5 17.5 0 0 1 2.3 4.5a2 2 0 0 1 2-2h2.3Z" />
  ),
  microfone: (
    <>
      <path d="M12 15a3.5 3.5 0 0 0 3.5-3.5v-6a3.5 3.5 0 1 0-7 0v6A3.5 3.5 0 0 0 12 15Z" />
      <path d="M5 11.5a7 7 0 0 0 14 0M12 18.5V22" fill="none" strokeWidth="2.4" />
    </>
  ),
  camera: (
    <path
      fillRule="evenodd"
      d="M4 6h4l1.5-2.5h5L16 6h4a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Zm8 11a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9Z"
    />
  ),
  pare: (
    <path d="M7 13V6a1.5 1.5 0 0 1 3 0v5V3.5a1.5 1.5 0 0 1 3 0V11 4.5a1.5 1.5 0 0 1 3 0V12 7.5a1.5 1.5 0 0 1 3 0V15a7 7 0 0 1-7 7h-1a7 7 0 0 1-5.5-2.7L3 15.5a1.6 1.6 0 0 1 2.4-2L7 15v-2Z" />
  ),
  nuvem: (
    <path
      d="M7 19a5 5 0 0 1-.6-10A6 6 0 0 1 18 10.2 4.5 4.5 0 0 1 17.5 19H7Zm5-9v6m-2.5-3.5L12 10l2.5 2.5"
      fill="none"
      strokeWidth="2.2"
    />
  ),
  relogio: (
    <path
      d="M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Zm0-16v6l4 2.5"
      fill="none"
      strokeWidth="2.4"
    />
  ),
  apagar: <path d="M9 5h12v14H9l-7-7 7-7Zm3 4.5 5 5m0-5-5 5" fill="none" strokeWidth="2.2" />,
  luz: <path d="M13 2 5 14h6l-1 8 9-13h-6l1-7Z" />,
  trocar: <path d="M4 8h14l-4-4m6 12H6l4 4" fill="none" strokeWidth="2.6" />,
  codigo: (
    <path d="M4 4h6v6H4V4Zm10 0h6v6h-6V4ZM4 14h6v6H4v-6Zm10 0h2v2h-2v-2Zm4 0h2v2h-2v-2Zm-4 4h2v2h-2v-2Zm4 0h2v2h-2v-2Z" />
  ),
  baixar: <path d="M12 3v12m-5-5 5 5 5-5M4 20h16" fill="none" strokeWidth="3" />,
  caminhao: (
    <path
      fillRule="evenodd"
      d="M1 5h13v11H1V5Zm14 4h4l4 4v3h-8V9ZM6 20a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Zm12 0a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z"
    />
  ),
  quadrado: <rect x="6" y="6" width="12" height="12" rx="2" />,
  caixa: (
    <path fillRule="evenodd" d="M2 4h20v5H2V4Zm1.5 6.5h17V20h-17v-9.5ZM9 12.5v2.5h6v-2.5H9Z" />
  ),
};

export default function Icone({ nome, className = "h-8 w-8" }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="currentColor"
      stroke="currentColor"
      strokeWidth="1"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {FORMAS[nome]}
    </svg>
  );
}

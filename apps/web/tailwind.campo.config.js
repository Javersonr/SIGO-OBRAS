/** @type {import('tailwindcss').Config} Só a página do campo (/campo/): sem as cores e os plugins do SIGO. */
export default {
  content: ["./campo/index.html", "./src/campo/**/*.{js,jsx}"],
  theme: {
    extend: {
      colors: {
        tinta: "#0f172a",
        fundo: "#f8fafc",
        bom: "#047857",
        ruim: "#b91c1c",
      },
    },
  },
};

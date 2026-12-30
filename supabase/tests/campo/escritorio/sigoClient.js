// Entra no lugar de "@/api/sigoClient": fala com o servidor.mjs, no mesmo endereço, como a pessoa escolhida no alto.
let quem;
export const trocarPessoa = (nova) => {
  quem = nova;
};

async function mandar(endereco, corpo) {
  const r = await fetch(endereco, { method: "POST", body: JSON.stringify(corpo) });
  if (!r.ok) throw new Error(`O servidor de teste respondeu ${r.status}: ${await r.text()}`);
  return r.json();
}

export const supabase = { rpc: (nome, args) => mandar("/rpc", { quem, nome, args }) };

export const resolveStorageUrl = async (ref) => {
  if (!ref || /^(https?:|data:|blob:)/i.test(ref)) return ref || null;
  return `/arquivo?ref=${encodeURIComponent(ref)}`;
};

const emBase64 = (file) =>
  new Promise((pronto, falhou) => {
    const leitor = new FileReader();
    leitor.onload = () => pronto(leitor.result.split(",")[1]);
    leitor.onerror = () => falhou(leitor.error);
    leitor.readAsDataURL(file);
  });
const UploadFile = async ({ file, bucket }) =>
  mandar("/arquivo", {
    nome: file.name,
    mime: file.type,
    base64: await emBase64(file),
    bucket,
  });

// o resto do SIGO não existe aqui: lê vazio e, ao gravar, avisa
const soNoSite = async () => {
  throw new Error("Nesta conferência, só o que é da aba Caminhões grava.");
};
const tabela = {
  list: async () => [],
  filter: async () => [],
  create: soNoSite,
  update: soNoSite,
};
// as duas que o servidor de teste também tem
const lidas = Object.fromEntries(
  ["Fornecedor", "Ferramenta"].map((nome) => [
    nome,
    { ...tabela, filter: () => mandar("/entidade", { nome }) },
  ])
);
export const sigo = {
  entities: new Proxy(lidas, { get: (delas, nome) => delas[nome] ?? tabela }),
  functions: { invoke: soNoSite },
  integrations: { Core: { UploadFile } },
};

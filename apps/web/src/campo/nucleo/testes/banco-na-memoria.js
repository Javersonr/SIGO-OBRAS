// O mesmo contrato de dados/banco.js, na memória. Copia tudo na entrada e na saída, como o IndexedDB faz.
const copia = (v) => structuredClone(v);

export function bancoNaMemoria() {
  const meta = new Map();
  const rascunhos = new Map();
  const fila = new Map();
  const arquivos = new Map();
  const bytes = new Map();
  const referencias = new Map();
  let ordem = 0;
  const estado = { cheio: false };

  /** Celular cheio: apagar pode, gravar não. */
  const caber = (...novos) => {
    if (estado.cheio && novos.some(Boolean))
      throw new DOMException("sem espaço", "QuotaExceededError");
  };
  const temNovo = (mudanca) => Object.values(mudanca).some((v) => v !== null);
  const trocarMeta = (mudanca) => {
    for (const [k, v] of Object.entries(mudanca))
      v === null ? meta.delete(k) : meta.set(k, copia(v));
  };
  const mudar = (mapa, chave, mudanca) => {
    if (mapa.has(chave)) mapa.set(chave, { ...mapa.get(chave), ...mudanca });
  };

  return {
    estado,
    async ler() {
      return copia({
        ...Object.fromEntries(meta),
        rascunhos: [...rascunhos.values()],
        fila: [...fila.values()],
        arquivos: [...arquivos.values()],
      });
    },
    async gravarMeta(mudanca) {
      caber(temNovo(mudanca));
      trocarMeta(mudanca);
    },
    async gravarToque({ rascunho = null, apagar = [], registros = [], meta: m = {} }) {
      caber(rascunho, registros.length, temNovo(m));
      if (rascunho) rascunhos.set(rascunho.id, copia(rascunho));
      apagar.forEach((id) => rascunhos.delete(id));
      for (const { registro, segredo } of registros) {
        ordem += 1;
        fila.set(ordem, copia({ ordem, id: registro.id, segredo, registro }));
        for (const a of registro.dados.arquivos ?? [])
          if (a.sha256) mudar(arquivos, a.id, { ponto: a.ponto, segredo, registrado: true });
      }
      trocarMeta(m);
    },
    async guardarArquivo(arquivo, b) {
      caber(true);
      bytes.set(arquivo.id, copia(b));
      arquivos.set(arquivo.id, copia(arquivo));
    },
    lerBytes: async (id) => copia(bytes.get(id)),
    lerReferencia: async (id) => copia(referencias.get(id)),
    async guardarReferencia(id, versao, b) {
      caber(true);
      referencias.set(id, copia(b));
      meta.set("referencias", { ...meta.get("referencias"), [id]: versao });
    },
    async apagarReferencias(ids) {
      const tem = { ...meta.get("referencias") };
      ids.forEach((id) => (referencias.delete(id), delete tem[id]));
      meta.set("referencias", tem);
    },
    async confirmar({ ordens, arquivos: ids, base }) {
      ordens.forEach((o) => fila.delete(o));
      ids.forEach((id) => mudar(arquivos, id, { liberado: true }));
      if (base && meta.has("base")) meta.set("base", copia(base(copia(meta.get("base")))));
    },
    marcarRegistro: async (o, mudanca) => mudar(fila, o, mudanca),
    async marcarArquivo(id, mudanca, { bytes: ficam = true } = {}) {
      mudar(arquivos, id, mudanca);
      if (!ficam) bytes.delete(id);
    },
    async apagarArquivos(ids) {
      ids.forEach((id) => (arquivos.delete(id), bytes.delete(id)));
    },
  };
}

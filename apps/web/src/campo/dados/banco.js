// O banco do celular (IndexedDB). Só este arquivo abre o banco: a página e o sw.js usam os dois a mesma versão.
const NOME = "sigo-checklist";
const VERSAO = 1;
const LOJAS = {
  meta: undefined,
  rascunhos: { keyPath: "id" },
  fila: { keyPath: "ordem", autoIncrement: true },
  arquivos: { keyPath: "id" },
  bytes: undefined, // separado: ler a lista não carrega as fotos na memória
  referencias: undefined, // as fotos cadastradas das ferramentas; a versão de cada uma fica na meta
};

const pedido = (req) =>
  new Promise((certo, errado) => {
    req.onsuccess = () => certo(req.result);
    req.onerror = () => errado(req.error);
  });

function abrir() {
  return new Promise((certo, errado) => {
    const req = indexedDB.open(NOME, VERSAO);
    req.onupgradeneeded = () => {
      for (const [nome, opcoes] of Object.entries(LOJAS))
        if (!req.result.objectStoreNames.contains(nome)) req.result.createObjectStore(nome, opcoes);
    };
    req.onsuccess = () => {
      // outra aba com versão mais nova do banco: solta este, para não travar a troca
      req.result.onversionchange = () => req.result.close();
      certo(req.result);
    };
    req.onerror = () => errado(req.error);
  });
}

export async function abrirBanco() {
  let db = await abrir();

  /** Uma transação só: ou grava tudo, ou nada. `strict`: só confirma depois de estar no disco. */
  async function gravar(lojas, fazer) {
    let tx;
    try {
      tx = db.transaction(lojas, "readwrite", { durability: "strict" });
    } catch (e) {
      if (e.name !== "InvalidStateError") throw e;
      db = await abrir(); // o iPhone fecha o banco quando a página dorme
      tx = db.transaction(lojas, "readwrite", { durability: "strict" });
    }
    const fim = new Promise((certo, errado) => {
      tx.oncomplete = () => certo();
      tx.onabort = () => errado(tx.error ?? new Error("gravação cancelada"));
    });
    try {
      const saida = await fazer((loja) => tx.objectStore(loja));
      await fim;
      return saida;
    } catch (e) {
      fim.catch(() => {});
      try {
        tx.abort();
      } catch {
        // já terminou
      }
      throw e;
    }
  }

  async function ler(fazer) {
    try {
      return await fazer();
    } catch (e) {
      if (e.name !== "InvalidStateError") throw e;
      db = await abrir(); // o iPhone fecha o banco quando a página dorme
      return fazer();
    }
  }

  const lerUm = (nome, id) => ler(() => pedido(db.transaction(nome).objectStore(nome).get(id)));

  async function lerTudo() {
    const tx = db.transaction(["meta", "rascunhos", "fila", "arquivos"]);
    const meta = tx.objectStore("meta");
    const [chaves, valores, rascunhos, fila, arquivos] = await Promise.all([
      pedido(meta.getAllKeys()),
      pedido(meta.getAll()),
      pedido(tx.objectStore("rascunhos").getAll()),
      pedido(tx.objectStore("fila").getAll()),
      pedido(tx.objectStore("arquivos").getAll()),
    ]);
    return {
      ...Object.fromEntries(chaves.map((c, i) => [c, valores[i]])),
      rascunhos,
      fila,
      arquivos,
    };
  }

  const trocarMeta = async (loja, mudanca) => {
    for (const [chave, valor] of Object.entries(mudanca))
      await pedido(valor === null ? loja("meta").delete(chave) : loja("meta").put(valor, chave));
  };

  return {
    ler: () => ler(lerTudo),

    gravarMeta: (mudanca) => gravar(["meta"], (loja) => trocarMeta(loja, mudanca)),

    /** Um toque: o rascunho, o que virou registro e as fotos que agora têm dono, tudo junto. */
    gravarToque: ({ rascunho = null, apagar = [], registros = [], meta = {} }) =>
      gravar(["meta", "rascunhos", "fila", "arquivos"], async (loja) => {
        if (rascunho) await pedido(loja("rascunhos").put(rascunho));
        for (const id of apagar) await pedido(loja("rascunhos").delete(id));
        for (const { registro, segredo } of registros) {
          await pedido(loja("fila").add({ id: registro.id, segredo, registro }));
          for (const a of registro.dados.arquivos ?? []) {
            const guardado = a.sha256 && (await pedido(loja("arquivos").get(a.id)));
            if (guardado)
              await pedido(
                loja("arquivos").put({ ...guardado, ponto: a.ponto, segredo, registrado: true })
              );
          }
        }
        await trocarMeta(loja, meta);
      }),

    guardarArquivo: (arquivo, bytes) =>
      gravar(["arquivos", "bytes"], async (loja) => {
        await pedido(loja("bytes").put(bytes, arquivo.id));
        await pedido(loja("arquivos").put(arquivo));
      }),

    lerBytes: (id) => lerUm("bytes", id),
    lerReferencia: (id) => lerUm("referencias", id),

    guardarReferencia: (id, versao, bytes) =>
      gravar(["meta", "referencias"], async (loja) => {
        await pedido(loja("referencias").put(bytes, id));
        const tem = await pedido(loja("meta").get("referencias"));
        await pedido(loja("meta").put({ ...tem, [id]: versao }, "referencias"));
      }),

    apagarReferencias: (ids) =>
      gravar(["meta", "referencias"], async (loja) => {
        const tem = { ...(await pedido(loja("meta").get("referencias"))) };
        for (const id of ids) {
          delete tem[id];
          await pedido(loja("referencias").delete(id));
        }
        await pedido(loja("meta").put(tem, "referencias"));
      }),

    /** O servidor confirmou estes registros: saem da fila, e as fotos deles podem ir. */
    confirmar: ({ ordens, arquivos, base }) =>
      gravar(["meta", "fila", "arquivos"], async (loja) => {
        for (const ordem of ordens) await pedido(loja("fila").delete(ordem));
        for (const id of arquivos) {
          const a = await pedido(loja("arquivos").get(id));
          if (a) await pedido(loja("arquivos").put({ ...a, liberado: true }));
        }
        if (base) {
          const atual = await pedido(loja("meta").get("base"));
          if (atual) await pedido(loja("meta").put(base(atual), "base"));
        }
      }),

    marcarRegistro: (ordem, mudanca) =>
      gravar(["fila"], async (loja) => {
        const f = await pedido(loja("fila").get(ordem));
        if (f) await pedido(loja("fila").put({ ...f, ...mudanca }));
      }),

    /** `bytes: false` solta o espaço da foto que o servidor não vai aceitar nunca. */
    marcarArquivo: (id, mudanca, { bytes = true } = {}) =>
      gravar(["arquivos", "bytes"], async (loja) => {
        const a = await pedido(loja("arquivos").get(id));
        if (a) await pedido(loja("arquivos").put({ ...a, ...mudanca }));
        if (!bytes) await pedido(loja("bytes").delete(id));
      }),

    apagarArquivos: (ids) =>
      gravar(["arquivos", "bytes"], async (loja) => {
        for (const id of ids) {
          await pedido(loja("arquivos").delete(id));
          await pedido(loja("bytes").delete(id));
        }
      }),
  };
}

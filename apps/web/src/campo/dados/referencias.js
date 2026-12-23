// As fotos cadastradas das ferramentas, guardadas no celular: aparecem na vistoria mesmo sem internet.
const LOTE = 50; // o mesmo limite da função portal-campo

/** { [ferramenta]: versão } das que têm foto no cadastro. */
const comFoto = (itens) => new Map(itens.filter((f) => f.foto).map((f) => [f.id, f.foto]));

export const faltaBaixar = (itens, tem) =>
  [...comFoto(itens)].filter(([id, versao]) => tem[id] !== versao).length;

/** Baixa as que mudaram e apaga as que saíram. Parou no meio, continua na próxima vez que houver internet. */
export async function baixarReferencias({
  banco,
  servidor,
  segredo,
  itens,
  tem,
  preparar,
  aoMudar = () => {},
}) {
  const querem = comFoto(itens);
  const sobram = Object.keys(tem).filter((id) => !querem.has(id));
  if (sobram.length) await banco.apagarReferencias(sobram);
  const faltam = [...querem.keys()].filter((id) => tem[id] !== querem.get(id));
  for (let i = 0; i < faltam.length; i += LOTE) {
    const r = await servidor.fotos(segredo, faltam.slice(i, i + LOTE));
    if (!r.ok) return;
    for (const { id, url } of r.dados.fotos) {
      const { status, foto } = await servidor.buscarFoto(url);
      if (!status) return; // ficou sem sinal
      if (!foto) continue;
      const bytes = await preparar(foto).catch(() => null); // arquivo que não é foto: não baixa de novo
      await banco.guardarReferencia(id, querem.get(id), bytes);
      aoMudar();
    }
  }
}

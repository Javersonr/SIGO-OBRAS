// Salvamento automático dos anexos da ficha do funcionário. Puro: não importa o sigoClient.

/**
 * Grava `dados` uma vez, `espera` ms depois da última mudança do registro. As gravações saem uma de cada vez, na ordem;
 * falha é avisada em `aoFalhar` e não trava a próxima.
 */
export function criarSalvamentoAutomatico(gravar, { espera = 1000, aoFalhar = () => {} } = {}) {
  let pendente = null; // { id, dados, timer }
  let emCurso = Promise.resolve();

  const disparar = () => {
    if (!pendente) return;
    const { id, dados, timer } = pendente;
    clearTimeout(timer);
    pendente = null;
    emCurso = emCurso.then(() => gravar(id, dados)).catch(aoFalhar);
  };

  return {
    agendar(id, dados) {
      if (pendente && pendente.id !== id) disparar();
      if (pendente) clearTimeout(pendente.timer);
      pendente = { id, dados, timer: setTimeout(disparar, espera) };
    },
    /** Grava já o que está pendente e espera terminar. Chamar antes de um salvamento completo. */
    concluir() {
      disparar();
      return emCurso;
    },
  };
}

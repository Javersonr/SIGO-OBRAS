// Onde o celular está, para escrever na foto. Não segura ninguém: a foto sai na hora do toque, com o lugar ou sem ele.
// O que vai escrito tem de ser de agora: posição com mais de um minuto não vale, e a foto sai "sem localização".
const VALE_MS = 60_000;
const ESPERA_MS = 60_000;
const GUARDADA_MS = 15_000; // o aparelho pode entregar uma posição que já tinha, até esta idade
const SEM_SENTIDO_MS = 3_600_000;
let vigia = null;
let relogio = null;
let ultimo = null;
let negado = false; // a pessoa não deixou: não pergunta de novo

export function lugarAgora() {
  return ultimo && Date.now() - ultimo.visto < VALE_MS ? ultimo : null;
}

function parar() {
  if (vigia !== null) navigator.geolocation.clearWatch(vigia);
  vigia = null;
  ultimo = null; // sem procurar, o celular pode andar: a última deixa de valer
}

/** A hora em que o aparelho achou a posição. Relógio de GPS sem sentido (no futuro, ou de horas atrás) não vale: fica a de agora. */
function vistoEm(timestamp) {
  const agora = Date.now();
  const idade = agora - timestamp;
  return idade >= 0 && idade < SEM_SENTIDO_MS ? timestamp : agora;
}

export function procurarLugar() {
  clearTimeout(relogio);
  if (negado || !navigator.geolocation) return;
  // Calada há mais de um minuto (há aparelho que só avisa quando anda): pede de novo, e a primeira resposta vem logo.
  if (vigia !== null && ultimo && !lugarAgora()) parar();
  if (vigia !== null) return;
  vigia = navigator.geolocation.watchPosition(
    ({ coords, timestamp }) => {
      ultimo = {
        lat: coords.latitude,
        lon: coords.longitude,
        erro: coords.accuracy,
        visto: vistoEm(timestamp),
      };
    },
    (e) => {
      if (e.code !== 1) return; // sem sinal agora: continua procurando
      negado = true;
      parar();
    },
    { enableHighAccuracy: true, maximumAge: GUARDADA_MS }
  );
}

/** Saiu da tela que tira foto: para de procurar se nenhuma outra aparecer logo. */
export function largarLugar() {
  clearTimeout(relogio);
  relogio = setTimeout(parar, ESPERA_MS);
}

// Случайные решения игроков и исполнение ударов идут своим потоком.
// Отрисовка трибун, выбор звука и частота экрана расходуют Math.random
// независимо от этого потока. Стенд может повторить партию по её номеру.
export function sequence(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export const matchRandom = { next: sequence(Math.random() * 4294967296) };

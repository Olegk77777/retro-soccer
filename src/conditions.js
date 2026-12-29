// Всё, что определяет погоду матча, без зависимости от кадра или генератора ИИ.
import { CONFIG } from './config.js';
import { sunState } from './solar-cycle.js';

const times=Object.keys(CONFIG.atmosphere.lighting.modes);
const weather=['dry','rain','snow','fog'];

export function randomConditions(query,saved) {
  const pair=[query.get('light'),query.get('weather')];
  if(query.has('conditions'))return query.get('conditions')==='random';
  if(pair.includes('random'))return true;
  if(times.includes(pair[0])||weather.includes(pair[1]))return false;
  return saved==='random';
}

// Выбираем сразу пару. Убираем предыдущую из списка без повторных бросков.
export function chooseConditions(previous,random=Math.random) {
  const i=times.indexOf(previous?.light),j=weather.indexOf(previous?.weather);
  const skip=i<0||j<0 ? -1 : i*weather.length+j;
  let n=Math.floor(random()*(times.length*weather.length-Number(skip>=0)));
  if(skip>=0 && n>=skip)n++;
  return {light:times[Math.floor(n/weather.length)],weather:weather[n%weather.length]};
}

export function snowCover(seconds) {
  const k=Math.max(0,Math.min(1,seconds/(CONFIG.match.realMinutes*60)));
  return .445+.32*k*(2-k);
}

export function matchClimate(light,seconds,sky,mode) {
  const s=sunState(light,sky==='fixed'?0:seconds,sky,mode==='rain');
  if(mode==='snow'||mode==='fog') {
    const fog=mode==='fog';
    s.sun*=fog ? .043 : .122;
    s.cover=Math.max(s.cover,fog ? .88 : .81);
    s.warm*=fog ? .63 : .33;
    s.mist=0;
  }
  return s;
}

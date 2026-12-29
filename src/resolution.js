// Видимая область в CSS-пикселях задаёт пропорции камеры и кнопок.
// Пиксели видеокарты считаем отдельно, на Retina умножаем ровно один раз.
import { CONFIG } from './config.js';

const R=CONFIG.render;
export function displayChoice(query,saved) {
  const hints={auto:0,'3840x2160':2160,'3840x1600':1600};
  for(const value of [query,saved]) {
    if(value==null || value==='')continue;
    const h=Object.prototype.hasOwnProperty.call(hints,value)?hints[value]:Number(value);
    if(R.heights.some(([n])=>h===n))return h;
  }
  return 0;
}

// В 2160p один пиксель старого тракта занимал 4,5 реальных пикселя.
// На разных проводах RGB можно сохранить все детали. В эфире остаётся
// характерный след цветности. На кассете и у антенны оставляем его целиком.
export function signalDetail(height,id) {
  const rgb=id==='rgb';
  const amount=rgb || id==='tv98' ? Math.max(0,Math.min(1,(height-R.normal)/360)) : 0;
  return {pitch:rgb?1:2.15,amount};
}

export function pictureSize(width,heightCSS,{height=0,density=1,touch=false,limit=Infinity}={}) {
  const screenH=Math.max(1,heightCSS),aspect=Math.max(1,width)/screenH;
  const native=screenH*density;
  const maxW=Math.min(limit,R.maxWidth),maxH=Math.min(limit,R.maxHeight);
  function fit(h) {
    const y=Math.min(maxH,h,maxW/aspect);
    return [Math.max(1,Math.round(y*aspect)),Math.max(1,Math.round(y))];
  }
  // На планшете оставляем привычные 1080 строк и прежнюю нагрузку.
  // Слабые режимы также снижают цену экранного прохода на 4К-мониторе.
  const requested=height || (touch?R.normal:Math.max(R.normal,native));
  const [w,h]=fit(requested);
  const [outW,outH]=height>R.normal ? [w,h]
    : fit(Math.min(touch?screenH:native,(height || touch)?R.normal:maxH));
  return {w,h,outW,outH};
}

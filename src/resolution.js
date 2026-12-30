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

// В 2160p один пиксель старого тракта занимал 4,5 реальных пикселя, в 1080p
// больше двух, а вся ширина фигуры на общем плане около тридцати. С 720
// строк сужаем полосу цвета у эфира и RGB, чтобы кожа, волосы и номера
// сохранили свои цвета. На кассете и у антенны оставляем её целиком.
export function signalDetail(height,id) {
  const rgb=id==='rgb';
  const amount=rgb || id==='tv98' ? Math.max(0,Math.min(1,(height-720)/360)) : 0;
  return {pitch:rgb?1:2.15,amount};
}

export function pictureSize(width,heightCSS,{height=0,density=1,touch=false,limited=false,limit=Infinity}={}) {
  const screenH=Math.max(1,heightCSS),aspect=Math.max(1,width)/screenH;
  const native=screenH*density;
  const portrait=!height && aspect<1;
  const maxW=Math.min(limit,portrait?R.maxHeight:R.maxWidth);
  const maxH=Math.min(limit,portrait?R.maxWidth:R.maxHeight);
  function fit(h) {
    const y=Math.min(maxH,h,maxW/aspect);
    return [Math.max(1,Math.round(y*aspect)),Math.max(1,Math.round(y))];
  }
  // Авто следует за видимой частью игры, включая поворот и разделённый экран.
  // Вручную по-прежнему можно выбрать ретро-разрешение или отдельный профиль 4К.
  const [w,h]=fit(height || (touch && limited?Math.min(native,R.normal):native));
  const [outW,outH]=!height ? fit(native) : height>R.normal ? [w,h]
    : fit(Math.min(touch?screenH:native,R.normal));
  return {w,h,outW,outH};
}

// Один переход за матч. Два медленных интервала подряд отсекают короткие
// задержки загрузки. Вывод, управление и плотность эффектов не переключаем.
export class TabletFrames {
  constructor(){this.reset();}
  reset(){
    this.limited=false;
    this.slow=false;
    this.frames=this.time=0;
  }
  sample(dt){
    if(this.limited)return false;
    this.frames++;
    this.time+=dt;
    if(this.time<1)return false;
    const slow=this.frames/this.time<50;
    this.limited=slow && this.slow;
    this.slow=slow;
    this.frames=this.time=0;
    return this.limited;
  }
}

// Отсчётов на пиксель у буфера сцены. На планшете и в 4К достаточно двух:
// там сам пиксель мельче. Если планшет не успевает, сглаживание снимаем
// первым, до уменьшения картинки.
export function sceneSamples(height,touch,limited) {
  if(limited || height<480)return 0;
  return touch || height>R.normal*1.4 ? 2 : 4;
}

// Один отсчёт на показанный кадр. В отличие от физики, здесь важна вся
// задержка, даже если кадр занял больше 100 мс.
export class FrameRate {
  constructor(){this.reset();}
  reset(){
    this.start=null;
    this.frames=0;
    this.worst=0;
  }
  // Среднее за секунду прячет рывки: пятьдесят ровных кадров и сорок девять
  // с одной остановкой дают одно число. Поэтому рядом самый долгий кадр.
  sample(now){
    if(this.start===null){
      this.start=this.last=now;
      return null;
    }
    this.frames++;
    this.worst=Math.max(this.worst,now-this.last);
    this.last=now;
    const elapsed=now-this.start;
    if(elapsed<1000)return null;
    const rate={fps:Math.round(1000*this.frames/elapsed),worst:Math.round(this.worst)};
    this.start=now;
    this.frames=this.worst=0;
    return rate;
  }
}

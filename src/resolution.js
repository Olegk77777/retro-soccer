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

export function pictureSize(width,heightCSS,{height=0,density=1,touch=false,limited=false,scale=1,limit=Infinity}={}) {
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
  const auto=touch && limited?Math.min(native,R.normal):native;
  const [w,h]=fit(height || Math.max(Math.min(auto,720),auto*scale));
  const [outW,outH]=!height ? fit(native) : height>R.normal ? [w,h]
    : fit(Math.min(touch?screenH:native,R.normal));
  return {w,h,outW,outH};
}

// Подстройка сцены под видеокарту, пока выбрано «Авто». Ступени идут от
// незаметных к заметным: сглаживание краёв, затем размер сцены. Вывод,
// подписи и кнопки остаются в родном разрешении. Медленной считаем секунду,
// где дольше обычного длился каждый седьмой кадр, и ждём второй такой же
// подряд, чтобы не принять за неё короткую задержку загрузки.
const scales=[1,1,.85,.7], late=1.25/60;
export class FramePace {
  constructor(){this.reset();}
  reset(){
    this.level=this.drops=0;
    this.fixed=this.rise=false;
    this.hold=8;
    this.slow=this.calm=this.pause=0;
    this.before=0;
    this.clear();
  }
  clear(){this.frames=this.long=this.time=0;}
  get limited(){return this.level>0;}
  get scale(){return scales[this.level];}
  // true, когда сцену пора перестроить сразу. Обратно поднимаем её только
  // по команде raise, на остановке игры.
  sample(dt){
    if(this.fixed)return false;
    this.frames++;
    this.time+=dt;
    if(dt>late)this.long++;
    if(this.time<1)return false;
    const mean=this.time/this.frames, slow=this.long/this.frames>.15;
    this.clear();
    // Первая секунда после смены уходит на новые буферы.
    if(this.pause>0){this.pause--;return false;}
    // Прошли все ступени, а кадр не ускорился: частоту держит процессор или
    // режим энергосбережения. Возвращаем полную чёткость до конца матча.
    if(slow && this.level===scales.length-1 && mean>this.before*.94) {
      this.level=0;
      this.fixed=true;
      return true;
    }
    if(slow) {
      this.calm=0;
      this.rise=false;
      if(++this.slow<2 || this.level===scales.length-1)return false;
      this.slow=0;
      if(!this.level)this.before=mean;
      this.level++;
      this.pause=1;
      // Второе возвращение подряд не удержалось. Дальше ждём дольше.
      if(++this.drops>1)this.hold=Math.min(60,this.hold*2);
      return true;
    }
    this.slow=0;
    if(this.level && ++this.calm>=this.hold)this.rise=true;
    return false;
  }
  raise(){
    if(!this.rise)return false;
    this.rise=false;
    this.calm=0;
    this.level--;
    this.pause=1;
    return true;
  }
}

// Отсчётов на пиксель у буфера сцены. На планшете и в 4К достаточно двух:
// там сам пиксель мельче. Если видеокарта не успевает, сглаживание снижаем
// первым, до уменьшения картинки.
export function sceneSamples(height,touch,limited) {
  if(height<480)return 0;
  const full=touch || height>R.normal*1.4 ? 2 : 4;
  return limited ? full-2 : full;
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

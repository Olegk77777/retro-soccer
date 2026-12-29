// Пульт перемотки. Матч уже остановлен, и закрытие вернёт ровно
// то окно, из которого зритель открыл запись.
import { ReviewView } from './review-view.js';

const el=name=>document.getElementById('review-'+name);
const dead=v=>Math.abs(v)>.15?v:0;

export class InstantReplay extends ReviewView {
  constructor(match,crt,stepFocus) {
    super(match,crt);
    this.panel=document.getElementById('review');
    this.jog=el('jog');
    this.help=el('help').textContent;
    this.pause=document.getElementById('pause-card');
    this.button=document.getElementById('pause-review');
    this.button.onclick=()=>this.open(this.button);
    const fromReport=document.getElementById('report-review');
    fromReport.onclick=()=>this.open(fromReport);
    el('exit').onclick=()=>this.close();
    el('prev').onclick=()=>this.jump(-1);
    el('next').onclick=()=>this.jump(1);
    el('back').onclick=()=>this.seek(this.pos-.5);
    el('forward').onclick=()=>this.seek(this.pos+.5);
    el('cue').onclick=()=>this.seek(this.cues.find(t=>t>this.pos+.01) ?? this.cues[0] ?? this.from);
    el('angle').onclick=()=>this.angle(this.index+1);
    el('play').onclick=()=>this.toggle();
    el('rate').onclick=()=>{this.speed=(this.speed+1)%(this.speeds.length+Number(this.fromReport));};
    el('clean').onclick=()=>this.clean();
    this.jog.oninput=()=>this.seek(Number(this.jog.value));
    this.panel.onpointerdown=e=>e.stopPropagation();
    this.handleLens();
    this.deck=el('deck');
    this.measure=new ResizeObserver(()=>this.spaceForBall());
    this.measure.observe(this.deck);
    this.measure.observe(this.panel);
    window.addEventListener('keydown',e=>{
      if (!this.active || e.ctrlKey || e.metaKey || e.altKey) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      if (e.key==='Tab') stepFocus(this.panel,e.shiftKey);
      if (e.key==='ArrowLeft') this.seek(this.pos-(e.shiftKey ? this.r.rate : .5));
      if (e.key==='ArrowRight') this.seek(this.pos+(e.shiftKey ? this.r.rate : .5));
      if (e.key==='+' || e.key==='=') this.zoom(.92);
      if (e.key==='-') this.zoom(1.09);
      if(e.repeat) return;
      if(e.key==='Home') this.seek(this.from);
      if(e.key==='End') this.seek(this.to);
      if(e.key==='ArrowUp') this.angle(this.index+1);
      if(e.key==='ArrowDown') this.angle(this.index-1);
      if(/^Digit[1-6]$/.test(e.code)) {
        if(!this.view.tv) this.angle(4);
        this.cameraAt(Number(e.code.slice(-1))-1);
      }
      if(e.code==='KeyC') el('cue').click();
      if(e.code==='BracketLeft' || e.key==='PageUp') this.jump(-1);
      if(e.code==='BracketRight' || e.key==='PageDown') this.jump(1);
      if(e.code==='KeyV') el('rate').click();
      if(e.code==='KeyH') this.clean();
      if(e.key===' ') this.toggle();
      if(e.key==='Enter') {
        if(this.panel.contains(document.activeElement) && document.activeElement.tagName==='BUTTON') document.activeElement.click();
        else this.toggle();
      }
      if(e.key==='Escape' || e.code==='KeyP') this.close();
    },true);
  }

  open(button) {
    if (!this.available || this.active || !button.getClientRects().length) return;
    this.origin=button;
    const live=this.match.replay;
    this.items=live.highlights.clips.slice();
    this.fromReport=!!this.match.interval;
    this.index=this.startAngle();
    this.pauseSpeed=this.speed;
    if(this.fromReport)this.speed=this.speeds.length;
    const hasMoments=this.items.length>0;
    if(live.count>=live.rate*.5) this.items.push({tape:live});
    el('tag').hidden=hasMoments;
    el('moments').hidden=!hasMoments;
    el('prev').disabled=el('next').disabled=this.items.length===1;
    this.pause.hidden=true;
    if(this.match.interval) this.match.hud.statsCard.classList.remove('show');
    document.body.classList.add('reviewing');
    this.panel.hidden=false;
    this.panel.classList.remove('clean');
    this.match.input.clear();
    this.select(this.fromReport ? 0 : this.items.length-1);
    this.spaceForBall();
    el('play').focus({preventScroll:true});
  }

  jump(delta) {
    if(this.items.length>1)this.select((this.item+delta+this.items.length)%this.items.length);
  }

  select(index) {
    this.item=index;
    const item=this.items[index];
    const names={goal:'ГОЛ',save:'СЕЙВ',bar:'ПЕРЕКЛАДИНА',post:'ШТАНГА'};
    const label=item.kind ? item.minute+' '+names[item.kind]+' · '+item.name : 'ПОСЛЕДНИЙ ЭПИЗОД';
    const info=el('event');
    info.textContent=label;
    info.title=label;
    this.prepare(item.tape,this.index);
    this.lastPos=null;
    this.jog.max=this.to;
    el('cue').disabled=!this.cues.length;
    const marks=el('marks');
    marks.replaceChildren();
    for(const point of this.cues) {
      const tick=document.createElement('i');
      tick.style.left=100*point/this.to+'%';
      marks.append(tick);
    }
    this.refresh();
  }

  show(camera,look,dt) {
    // На экране отчёта включаем подборку. На паузе зритель сам решает,
    // листать ли дальше. В текущую игру автоматически не перескакиваем.
    if(this.play && this.pos>=this.to && this.fromReport && this.items[this.item+1]?.kind)
      this.select(this.item+1);
    const running=this.play;
    super.show(camera,look,dt);
    if(running && this.fromReport && this.items[this.item+1]?.kind && this.pos>=this.to)
      this.play=true;
  }

  close() {
    if (!this.active) return;
    this.restore();
    this.undo=null;
    this.r=this.match.replay;
    this.items=this.pan=null;
    if(this.fromReport)this.speed=this.pauseSpeed;
    this.active=false;
    this.panel.hidden=true;
    this.pointers.clear();
    document.body.classList.remove('reviewing');
    if(this.match.interval) this.match.hud.statsCard.classList.add('show');
    else this.pause.hidden=false;
    this.match.input.clear();
    this.origin.focus({preventScroll:true});
    this.crt.cut();
  }

  spaceForBall() {
    if(!this.active) return;
    const {top,height}=this.panel.getBoundingClientRect();
    const bottom=this.deck.getBoundingClientRect().top;
    const bar=this.panel.querySelector('header').getBoundingClientRect().bottom;
    const nav=el('moments').getBoundingClientRect().bottom;
    this.headroom=bar?Math.max(.17,.92-2*(Math.max(bar,nav)-top)/height):.88;
    this.clearance=bottom ? Math.max(.1,2*(bottom-top)/height-1.09) : .87;
  }

  clean() {
    this.panel.classList.toggle('clean');
    this.spaceForBall();
  }

  toggle() {
    if(this.pos>=this.to) this.seek(this.from);
    this.play=!this.play;
  }

  refresh() {
    const set=(name,label)=>{
      const node=el(name);
      if(node.textContent!==label) node.textContent=label;
    };
    if (this.lastPos!==this.pos || this.lastEnd!==this.to) {
      this.jog.value=this.pos;
      this.jog.style.setProperty('--progress',100*this.pos/this.to+'%');
      this.lastPos=this.pos;
      this.lastEnd=this.to;
    }
    set('clock',((this.pos-this.to)/this.r.rate).toFixed(2).replace('-', '−')+' с');
    set('angle',this.station ? 'ТВ '+(this.channel+1)+' / 6' : this.view.label);
    set('help',this.view.shot==='auto' ? 'Камера меняется между атаками. Выбери ракурс, чтобы оставить его для всей подборки.' : this.station ? 'Выбери оператора свайпом или клавишами 1–6. Колёсико или два пальца меняют масштаб.' : this.help);
    set('rate',['¼×','½×','1×','АВТО'][this.speed]);
    set('play',this.play?'Ⅱ':'▶');
    if(this.wasPlaying!==this.play) el('play').setAttribute('aria-label',this.play?'Пауза':'Смотреть');
    this.wasPlaying=this.play;
  }

  handleLens() {
    const lens=el('lens'), points=this.pointers=new Map();
    const spread=()=>{
      const [a,b]=points.values();
      return Math.max(1,Math.hypot(a.x-b.x,a.y-b.y));
    };
    lens.onpointerdown=e=>{
      const point={x:e.clientX,y:e.clientY};
      points.set(e.pointerId,point);
      lens.setPointerCapture(e.pointerId);
      this.tap=points.size===1 ? point : null;
      this.swipe=0;
    };
    lens.onpointermove=e=>{
      const prev=points.get(e.pointerId);
      if(!prev) return;
      const next={x:e.clientX,y:e.clientY}, size=lens.getBoundingClientRect();
      const s=points.size===2 && spread();
      points.set(e.pointerId,next);
      if(this.tap && Math.hypot(next.x-this.tap.x,next.y-this.tap.y)>4) this.tap=null;
      if(s) this.zoom(s/spread());
      else this.orbit((next.x-prev.x)/size.width,(next.y-prev.y)/size.height);
    };
    lens.onpointerup=e=>{
      points.delete(e.pointerId);
      if(this.tap) {
        if(this.panel.classList.contains('clean')) this.clean();
        else this.toggle();
      }
      this.tap=null;
    };
    lens.onlostpointercapture=lens.onpointercancel=e=>points.delete(e.pointerId);
    lens.addEventListener('wheel',e=>{
      e.preventDefault();
      this.zoom(Math.exp(Math.min(.4,Math.max(-.4,e.deltaY*(e.deltaMode ? .035 : .0015)))));
    },{passive:false});
    lens.oncontextmenu=e=>e.preventDefault();
  }

  pad(pad,dt) {
    let held=0;
    if (pad) for(const i of [0,1,2,3,4,5,6,7,12,13,14,15]) if(pad.buttons[i]?.pressed) held|=1<<i;
    const edge=held & ~this.held;
    this.held=held;
    if(!this.active || !pad) return;
    if(edge&2) { this.match.input.menuButton=1; this.close(); return; }
    if(edge&1) this.toggle();
    if(edge&4) el('cue').click();
    if(edge&8) this.clean();
    if(edge&0x30) this.angle(this.index+(edge&16?-1:1));
    if(edge&0xc0)this.jump(edge&64?-1:1);
    if(edge&0x3000) el('rate').click();
    if(edge&0xc000) this.seek(this.pos+(edge&0x4000?-.5:.5));
    this.orbit(dead(pad.axes?.[0])*dt*.6,dead(pad.axes?.[1])*dt*.6);
    this.zoom(Math.exp(dead(pad.axes?.[3])*dt*1.8));
  }
}

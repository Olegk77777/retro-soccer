// Телеграфика серии и проекция створа для точного касания.
// Цель привязана к реальным стойкам и меняет размер вместе с экраном.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { penaltyAim } from './penalties.js';
import { paintFlag } from './telecast.js';

const el=id=>document.getElementById(id);
const item=(type,content='',cls='')=>{
  const a=document.createElement(type);
  a.textContent=content;
  if(cls) a.className=cls;
  return a;
};
const K=CONFIG.match.penalties,F=CONFIG.restart.free;
const labels={goal:'ГОЛ',saved:'СЕЙВ',frame:'КАРКАС ВОРОТ',wide:'МИМО'};
const clamp=v=>Math.max(-1,Math.min(1,v));
const mark={goal:'●',saved:'×',frame:'×',wide:'×'};

function attempts(m,series,board) {
  board.replaceChildren();
  for(const [i,t] of m.teams.entries()) {
    const row=item('span','','pens-row'),flag=item('i');
    paintFlag(flag,t.data);
    const kicks=series.shots.filter(s=>s.team===i);
    row.append(flag,item('b',t.data.short),item('strong',series.score[i]));
    const count=K.attempts,offset=Math.max(0,Math.ceil(series.shots.length/2)-count);
    for(let j=offset;j<offset+count;j++) {
      const result=kicks[j]?.result;
      row.append(item('i',result ? mark[result] : '',result || 'waiting'));
    }
    if(i===series.next) row.classList.add('taking');
    board.append(row);
  }
}

export function showSeries(m) {
  const panel=el('series-result'),s=m.fixture.series;
  el('stats-card').classList.toggle('only-series',!!m.fixture.practice);
  panel.hidden=!s;
  panel.replaceChildren();
  if(!s) return;
  const winner=m.teams[s.winner].data.name;
  el('report-title').textContent='Победа в серии · '+winner;
  if(m.fixture.practice) {
    el('st-score').textContent=s.score.join(':');
    el('report-next').textContent='ЕЩЁ СЕРИЯ';
  }
  const hdr=item('div','','pens-final');
  hdr.append(item('span','ПЕНАЛЬТИ'),item('b',s.score.join(':')));
  panel.append(hdr);
  const log=item('div','','pens-log');
  for(let i=0;i<s.shots.length;i+=2) {
    const row=item('div'),pair=s.shots.slice(i,i+2);
    for(const t of [0,1]) {
      const a=pair.find(k=>k.team===t);
      if(t) row.append(item('i',1+i/2));
      const cell=item('span');
      if(a) {
        const name=item('b',a.number+'  '+a.name);
        const tag=item('strong',a.result==='frame'?'КАРКАС':labels[a.result],a.result);
        cell.append(name,tag);
      }
      row.append(cell);
    }
    log.append(row);
  }
  panel.append(log);
}

export class PenaltyView {
  constructor(action) {
    this.game=action;
    this.m=action.m;
    this.cam=null;
    this.q=new THREE.Vector3();
    this.zone=el('penalty-net');
    this.dot=el('penalty-dot');
    this.board=el('penalty-board');
    this.board.onclick=()=>el('scoreboard').click();
    document.body.classList.add('shootout');
    el('penalty-tv').hidden=false;
    this.zone.onpointerdown=e=>{
      if(this.id!=null || this.m.input.suspended || this.m.watching ||
          (this.attack && this.m.restart?.phase!=='ready')) return;
      e.preventDefault();
      this.zone.setPointerCapture(e.pointerId);
      this.id=e.pointerId;
      this.time=0;
      this.point(e);
    };
    this.zone.onpointermove=e=>{if(e.pointerId===this.id)this.point(e);};
    this.zone.onpointerup=e=>{
      if(e.pointerId!==this.id) return;
      this.point(e);
      this.id=null;
      if(this.attack) this.tap={power:this.power,aim:this.target};
    };
    this.zone.onpointercancel=()=>this.cancel();
    this.zone.onlostpointercapture=e=>{if(e.pointerId===this.id)this.cancel();};
    this.blur=()=>this.cancel();
    window.addEventListener('blur',this.blur);
  }

  cancel() {
    this.id=this.tap=this.target=null;
    this.time=0;
  }

  prepare() {
    this.cancel();
    this.cam={pos:new THREE.Vector3(),look:new THREE.Vector3()};
    this.board.classList.remove('reaction');
    const g=this.game,s=g.series;
    this.attack=this.m.humanTeam===g.taker.team;
    attempts(this.m,s,this.board);
    const label=s.round>K.attempts ? 'ДО ПОБЕДЫ' : g.deciding ? 'РЕШАЮЩИЙ УДАР' : 'УДАР '+s.round+' / '+K.attempts;
    el('penalty-label').textContent=label;
    el('penalty-player').textContent=g.taker.team.data.short+'   '+g.taker.number+'   '+g.taker.name;
    el('penalty-help').textContent=this.m.watching ? 'В ВОРОТАХ   '+g.keeper.name :
      this.attack ? this.m.input.touch.enabled ? 'ЗАЖМИ И ОТПУСТИ В ВОРОТАХ' :
        this.m.input.padConnected ? 'СТИК · ДЕРЖИ B ДЛЯ СИЛЫ' : '← →   СТОРОНА     D   СИЛА' :
      this.m.input.touch.enabled ? 'ВЫБЕРИ УГОЛ ВОРОТ' : '← →   БРОСОК ВРАТАРЯ';
    document.body.dataset.try=this.attack?'shoot':'save';
  }

  result() {
    const g=this.game;
    attempts(this.m,g.series,this.board);
    el('penalty-label').textContent=labels[g.result];
    el('penalty-help').textContent=g.series.winner!=null ?
      'ПОБЕДА · '+this.m.teams[g.series.winner].data.name : g.result==='saved' ? g.keeper.name : '';
  }

  point(e) {
    const r=this.zone.getBoundingClientRect();
    this.target=clamp(((e.clientX-r.left)/r.width-.5)*CONFIG.goal.width/F.cornerAim);
  }

  get power() { return Math.max(.15,Math.min(CONFIG.player.chargeOverCap,this.time/CONFIG.shot.chargeTime)); }
  aim() { return this.target ?? penaltyAim(this.m.input.move); }
  take() { const r=this.tap; this.tap=null; return r; }
  step(dt) {
    if(this.id!=null) this.time+=dt;
    if(!this.attack && this.id==null && Math.abs(penaltyAim(this.m.input.move))>K.aimFloor)
      this.target=null;
  }

  camera(aspect) {
    const C=K.view,goal=CONFIG.field.length/2,d=C.back+F.spot;
    // За спиной бьющего, чуть левее прямой удара. С обеих сторон
    // экранное право совпадает с +Z, в том числе для вратаря.
    const g=this.game;
    if(g.after>C.reaction) {
      if(!this.board.classList.contains('reaction')) this.board.classList.add('reaction');
      const k=THREE.MathUtils.smoothstep(g.after,C.reaction,K.deciding);
      const save=g.result==='saved';
      const hero=save?g.keeper:g.taker, a=hero.group.position;
      const sign=save?-1:1;
      const height=save ? 1.22 : 1.47;
      const y=(save ? 1.68 : 1.58)*(hero.tall||1);
      const yaw=save ? .26 : .43*Math.sign(Math.cos(hero.rot)||1);
      const dist=THREE.MathUtils.lerp(C.close,C.end,k);
      this.cam.look.set(a.x,y,a.z);
      this.cam.pos.set(a.x+sign*dist,height-.04*k,a.z+yaw*dist);
      this.cam.fov=2*Math.atan(.29*Math.max(1,.85/aspect))*180/Math.PI;
      return this.cam;
    }
    const k=THREE.MathUtils.smoothstep(g.flight+g.after,0,1.2);
    const base=Math.tan(CONFIG.camera.fov*Math.PI/360);
    const tan=Math.max(base,CONFIG.goal.width/(2*d*aspect*C.span));
    const run=C.back-F.stand;
    // Створ занимает до 79% ширины. По тому же углу зрения ограничиваем
    // сдвиг объектива относительно пяток исполнителя перед первым шагом.
    const offset=Math.max(C.offset,-C.runner*tan*aspect*d*run/(d-run));
    const height=C.elevation*tan/base;
    this.cam.fov=Math.atan(tan)*360/Math.PI;
    this.cam.pos.set(goal-d+k*C.approach,height+k*.35,offset*(1-k*.38));
    this.cam.look.set(goal,height-C.pitch*d*tan/base+2.32*k,0);
    return this.cam;
  }

  draw(camera) {
    const ready=!!this.m.restart && (!this.attack || this.m.restart.phase==='ready');
    const hide=!ready || this.m.watching;
    if(this.zone.hidden!==hide) this.zone.hidden=this.dot.hidden=hide;
    if(hide) return;
    const goal=CONFIG.field.length*.5,h=CONFIG.goal.height,w=CONFIG.goal.width*.5;
    const q=this.q;
    const project=(y,z)=>q.set(goal,y,z).project(camera);
    const l=50+50*project(0,-w).x,r=50+50*project(0,w).x;
    const t=50-50*project(h,0).y,b=50-50*project(0,0).y;
    const css=this.zone.style;
    css.left=l+'%';css.top=t+'%';css.width=(r-l)+'%';css.height=(b-t)+'%';
    const power=this.id!=null ? this.power : this.m.input.chargeLevel;
    const x=this.aim();
    const z=this.attack ? x*F.cornerAim : (Math.abs(x)>K.aimFloor ? Math.sign(x)*2.5 : 0);
    const y=this.attack ? F.height[0]+(F.height[1]-F.height[0])*Math.min(1,power)+
      1.05*Math.max(0,Math.min(1,power)-F.overhit)/(1-F.overhit) : 1;
    project(y,z);
    this.dot.style.left=50+50*q.x+'%';
    this.dot.style.top=50-50*q.y+'%';
    this.dot.classList.toggle('danger',this.attack && power>F.overhit);
  }

  close() {
    this.cancel();
    this.zone.onpointerdown=this.zone.onpointermove=this.zone.onpointerup=null;
    this.zone.onlostpointercapture=this.zone.onpointercancel=this.board.onclick=null;
    window.removeEventListener('blur',this.blur);
    el('penalty-tv').hidden=true;
    document.body.classList.remove('shootout');
    delete document.body.dataset.try;
  }
}

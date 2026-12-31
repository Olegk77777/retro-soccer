// Подсказки первого матча. Кнопка появляется на поле в тот момент, когда
// она нужна. Выполненное или прочитанное больше не показываем, в том числе
// то, что игрок сделал сам раньше подсказки.
import { CONFIG } from './config.js';
import { moves,keycaps } from './guide.js';
import { el } from './menu-ui.js';

const C=CONFIG.coach;
// Одна строка на подсказку: ключ, фаза, строка справки с подписью клавиши,
// название, пояснение и подходящий момент. Имя кнопки на экране — в tap.
export const steps=[
  {id:'pass',phase:'attack',row:2,tap:'pass',text:'Пас',more:'Держи дольше для дальнего',when:s=>s.mine},
  {id:'sprint',phase:'attack',row:1,tap:'sprint',text:'Рывок',more:'Держи, пока впереди свободно',when:s=>s.mine && s.foe>C.room},
  {id:'shot',phase:'attack',row:4,tap:'shot',text:'Удар',more:'Держи дольше для силы',when:s=>s.mine && s.goal<C.shot},
  {id:'cross',phase:'attack',row:5,tap:'pass',text:'Навес',more:'С фланга в штрафную',when:s=>s.mine && s.goal<C.cross && s.wide>C.flank},
  {id:'switch',phase:'defend',row:0,tap:'switch',text:'Сменить игрока',more:'На того, кто ближе к мячу',when:s=>!s.mine && s.ball>C.far && s.mate<s.ball-1.5},
  {id:'tackle',phase:'defend',row:2,tap:'mark',text:'Отбор',more:'Нажми, когда мяч рядом',when:s=>s.rival && s.ball<C.near},
];

export class Coach {
  constructor(menu) {
    this.menu=menu;
    this.plate=el('coach');
    this.learned=new Set((menu.prefs.get('coachSeen')||'').split(',').filter(Boolean));
    // Модуль работает на каждом шаге матча, поэтому рабочие объекты одни и те же.
    this.fresh=[];
    this.held={pass:false,shot:false,cross:false,who:null};
    this.view={mine:false,rival:false,foe:0,ball:0,mate:0,goal:0,wide:0};
    this.plate.onclick=()=>this.active && this.close(true);
    this.plate.addEventListener('pointerdown',e=>e.stopPropagation());
    el('set-coach').addEventListener('change',()=>{
      if(!menu.flags.coach)return this.close();
      this.learned.clear();
      menu.prefs.remember('coachSeen',null);
    });
    this.restart();
  }
  restart() {
    this.shown=this.time=this.ready=this.running=this.live=0;
    this.wait=C.after;
    this.phase=this.device=null;
    this.held.pass=this.held.shot=this.held.cross=false;
    this.held.who=null;
    this.close();
  }
  get over() {return !this.active && steps.every(s=>this.learned.has(s.id));}
  learn(id) {
    if(this.learned.has(id))return;
    this.learned.add(id);
    this.menu.prefs.remember('coachSeen',[...this.learned].join());
  }

  // Засчитываем нажатие самого игрока. Передачи партнёров и вратаря не в счёт,
  // первый розыгрыш с центра тоже.
  watch(m,dt,phase) {
    const {input}=m,{held,fresh}=this;
    const pass=input.pass.held && !input.pass.defending,shot=input.shot.held && !input.shot.defending;
    const cross=!!input.crossPreview,who=held.who;
    fresh.length=0;
    this.live=m.state==='play' ? this.live+dt : 0;
    this.running=input.sprint ? this.running+dt : 0;
    if(this.live>=C.after) {
      if(phase==='attack') {
        if(held.pass && !pass)fresh.push('pass');
        if(held.shot && !shot)fresh.push('shot');
        if(held.cross && !cross)fresh.push('cross');
      }
      if(this.running>.5)fresh.push('sprint');
      // Ручную смену от автоматической отличает более долгая задержка.
      if(who && m.controlled!==who && m.switchCd>CONFIG.ai.switch.manualHold-.05)fresh.push('switch');
      if(phase==='defend' && (input.shot.held || input.touch.action==='mark'))fresh.push('tackle');
    }
    held.pass=pass;held.shot=shot;held.cross=cross;held.who=m.controlled;
    // Кнопку подписываем для того, чем играют сейчас. Подключённый, но
    // лежащий рядом геймпад не отменяет клавиатуру.
    const stick=input._padMove;
    if(input.touch.hand)this.device='touch';
    else if(input.keys?.size)this.device='keys';
    else if(stick && (stick.x || stick.z))this.device='pad';
    return fresh;
  }

  situation(m) {
    const {view}=this,p=m.controlled,b=m.ball.mesh.position,o=p.group.position;
    const foe=m.teams.find(t=>t!==m.humanTeam),holder=m.toucher;
    // На бегу мяч то и дело отрывается от ноги соперника, момент для отбора остаётся.
    view.mine=holder===p && !p.isKeeper;
    view.rival=!holder || holder.team===foe && !holder.isKeeper;
    view.foe=view.mate=Infinity;
    for(const {group:{position:q}} of foe.fieldPlayers)view.foe=Math.min(view.foe,Math.hypot(q.x-o.x,q.z-o.z));
    for(const mate of m.humanTeam.fieldPlayers)if(mate!==p) {
      const q=mate.group.position;
      view.mate=Math.min(view.mate,Math.hypot(q.x-b.x,q.z-b.z));
    }
    view.ball=Math.hypot(o.x-b.x,o.z-b.z);
    view.goal=Math.hypot(p.team.side*CONFIG.field.length/2-o.x,o.z);
    view.wide=Math.abs(o.z);
    return view;
  }

  step(m,dt) {
    if(m.state==='intro' && this.shown+this.time)this.restart();
    if(!this.menu.flags.coach || m.watching || m.shootout || !m.controlled)return this.close();
    if(this.over)return;
    const live=m.state==='play' && !m.inCut && !m.airDuel;
    const phase=m.possession===m.humanTeam?'attack':'defend';
    for(const id of this.watch(m,dt,phase)){
      this.learn(id);
      if(this.active?.id===id && !this.done)this.praise();
    }
    if(phase!==this.phase || !live){
      this.phase=phase;
      this.wait=Math.max(this.wait,C.after);
    }
    if(this.active){
      this.time+=dt;
      if(this.done){if(this.time>C.praise)this.close();return;}
      // На сенсоре вместе с владением меняются сами кнопки, названной уже не видно.
      const off=this.active.phase!==phase && (this.key || this.time>C.least);
      if(!live || off || this.time>C.hold)this.close(this.time>C.read);
      return;
    }
    if(!live || (this.wait-=dt)>0 || this.shown>=C.limit || el('hint').textContent)return;
    const s=this.situation(m);
    const next=steps.find(q=>q.phase===phase && !this.learned.has(q.id) && q.when(s));
    this.ready=next && next===this.next ? this.ready+dt : 0;
    this.next=next;
    if(next && this.ready>C.sure)this.open(next,m.input);
  }

  open(step,input) {
    const used=this.device==='pad' && !input.padConnected ? null : this.device;
    const device=used || (input.padConnected?'pad':input.touch.enabled?'touch':'keys');
    const caption=moves[step.phase][step.row][{touch:1,keys:2,pad:3}[device]];
    this.active=step;
    this.time=this.ready=0;
    this.done=false;
    const [caps,name,more]=this.plate.children;
    caps.replaceChildren(keycaps(caption,device));
    // Кнопка на экране уже подписана своим именем в одно слово. «Смена» и
    // «Сменить игрока» рядом повторяли бы друг друга.
    name.textContent=caption===step.text || device==='touch' && !caption.includes(' ')?'':step.text;
    more.textContent=step.more;
    this.plate.className='';
    this.plate.hidden=false;
    if(device==='touch'){
      this.key=document.querySelector('.tbtn[data-'+(step.phase==='attack'?'attack':'defend')+'='+step.tap+']');
      this.key?.classList.add('coach-key');
    }
  }
  praise() {
    this.done=true;
    this.time=0;
    this.plate.className='done';
  }
  close(read=false) {
    if(!this.active)return;
    if(read)this.learn(this.active.id);
    // Мелькнувшая подсказка не тратит лимит матча, но и не возвращается сразу.
    const spent=read || this.done;
    if(spent)this.shown++;
    this.plate.hidden=true;
    this.key?.classList.remove('coach-key');
    this.key=this.active=null;
    this.wait=C.gap*(spent?1:2);
  }
}

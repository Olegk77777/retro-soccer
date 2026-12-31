// На обложке после загрузки модели. Сигналы клавиатуры, левого стика
// геймпада и виртуального стика проходят через обычный шаг Input → Match.
import { Vector3 } from 'three';
import { matchRandom, sequence } from '../src/match-random.js';

export function checkControls({match:m,input,ball,goals,CONFIG:C}) {
  const home=m.teams[0], b=ball.mesh.position, dt=1/60, results={}, errors=[];
  if (m.state!=='intro' || !home.players[9].steps) throw Error('Нужна новая вкладка с загруженной моделью');
  const rng=matchRandom.next, old=Object.getOwnPropertyDescriptor(navigator,'getGamepads');
  const {suspended,stickMoves,autoMoves}=input;
  const pad={connected:true,axes:[0,0],buttons:Array.from({length:17},()=>({pressed:false,value:0}))};
  const key=(code,pressed)=>window.dispatchEvent(new KeyboardEvent(pressed?'keydown':'keyup',{code}));
  const buttons=(...ids)=>pad.buttons.forEach((q,i)=>{q.pressed=ids.includes(i);q.value=Number(q.pressed)});
  const run=()=>{input.update(dt);m.update(dt);ball.update(dt);goals.update(dt,m.allPlayers)};
  function setup(i) {
    input.clear();buttons();pad.axes=[0,0];
    matchRandom.next=sequence(38);
    m.kickoff(0);goals.reset();
    Object.assign(m,{state:'play',opening:5,introCam:null,clock:30,stoppage:0,score:[0,0]});
    for(const t of m.teams)for(const [j,q] of t.players.entries())
      q.reset(-t.side*(j?32+j:50),j?-29+j*5.6:0,t.side*Math.PI/2);
    const p=home.players[i];
    p.reset(2,0,Math.PI/2); m.setControlled(p,.25);
    b.set(2.56,C.ball.radius,0);ball.vel.set(0,0,0);
    m.contact(p);m.toucher=p;m.possession=home;
    input.stickMoves=input.autoMoves=true;
    for(let n=0;n<21;n++)run();
    return p;
  }
  try {
    input.suspended=false;
    Object.defineProperty(navigator,'getGamepads',{configurable:true,value:()=>[pad]});
    const cases=[
      ['hook',1,'side','keys'],['drag',1,'back','touch'],['outside',1,'sprint','pad'],
      ['sole',2,'side','pad'],['shield',2,'back','keys'],['body',3,'side','touch'],
      ['stop',3,'sprint','pad'],['vcut',4,'side','keys'],['elastic',9,'side','touch'],
      ['double',9,'sprint','pad'],['half',9,'back','keys'],
      ['trigger',9,'button','pad'],['cancel',9,'side','touch'],['disabled',9,'side','keys'],
      ['pass',9,'side','pad'],['auto',9,'auto','touch'],['autoOff',9,'auto','touch'],
      ['two',9,'auto','keys'],['autoTurn',9,'auto','pad'],['miss',3,'sprint','pad'],
    ];
    for(const [name,i,slot,device] of cases) {
      const p=setup(i), touch=input.touch, pos=p.group.position;
      const back=slot==='back', sprint=slot==='sprint', assist=slot==='auto';
      input.autoMoves=name!=='autoOff'; input.stickMoves=name!=='disabled';
      if(device==='keys')key('ArrowRight',true);
      if(device==='touch') {
        Object.assign(touch.stick,{id:1,radius:80,ox:160,oy:220,cx:160,cy:220});
        touch.moveStick(240,220);
      }
      if(device==='pad') {pad.axes=[1,0]; if(sprint) buttons(7);}
      for(let n=0;n<69;n++)run();
      // Успешный манёвр и потерю после ошибки проверяем раздельно.
      matchRandom.next=()=>name==='miss' ? .001 : .64;
      const nudge=()=> {
        if(device==='keys') {key('ArrowRight',false);key(back?'ArrowLeft':'ArrowUp',true);}
        if(device==='pad') pad.axes=back?[-1,0]:[0,-1];
        if(device==='touch')touch.moveStick(back?80:160,back?220:140);
      };
      if(assist) {
        const block=(j,z)=>{
          const o=m.teams[1].players[j];
          o.reset(pos.x+2.54,z,-Math.PI/2);o.vel.x=-3.8;
        };
        block(1,.29);
        if(name==='two')block(2,-.32);
      } else {
        if(name==='trigger')buttons(6);
        nudge();
        if(name==='cancel')touch.up({pointerId:1},true);
      }
      let started=null, triggers=0, min=Infinity, floor=Infinity, near=Infinity;
      let toeDelta=0, prev=null, ended=false;
      for(let n=0;n<61;n++) {
        if(name==='trigger' && n===1)buttons();
        if(name==='pass' && n===3)buttons(0);
        if(name==='pass' && n===5)buttons();
        if(name==='autoTurn' && n===2)nudge();
        run();
        if(p.feint && started!==p.feint) {triggers++;started=p.feint;}
        if(started && !p.feint)ended=true;
        if(n<42) {
          const toes=p.steps.limbs.map(l=>l.toe.getWorldPosition(new Vector3()));
          floor=Math.min(floor,...toes.map(v=>v.y));
          if(prev)toeDelta=Math.max(toeDelta,...toes.map((v,k)=>v.distanceTo(prev[k])));
          prev=toes;
          min=Math.min(min,Math.hypot(b.x-pos.x,b.z-pos.z));
          if(p.feint)near=Math.min(near,...toes.map(v=>v.distanceTo(b)));
        }
        if((name==='autoTurn' && n===2 || name==='pass' && n===3) && p.feint)
          errors.push(name+' не прервал движение');
        if(assist && n===7)break;
      }
      const kind=started?.kind, source=started?.source;
      const off=['disabled','cancel','two','autoOff'].includes(name);
      const expect=off?undefined:assist?'body':name==='trigger'?'croq':p.look.profile.moves[slot];
      results[name]={kind,source,triggers,min,floor,near,toeDelta,release:started?.released,ended};
      const fail=msg=>errors.push(name+' '+msg+' '+JSON.stringify(results[name]));
      if(kind!==expect || triggers!==Number(!off))fail('выбор');
      if(off)continue;
      if(source!==(assist?'auto':name==='trigger'?'button':'stick'))fail('источник');
      if(assist) {
        if(!home.autoDone || home.autoDelay<15)fail('таймер');
        continue;
      }
      if(name==='pass') {
        if(m.lastTouch!==p || ball.vel.length()<2)fail('ответ на пас');
        continue;
      }
      if(floor<-.024 || toeDelta>.415 || near>.52 || !ended)fail('поза');
      if(name==='miss') {
        if(!started?.failed || started.released)fail('вернул потерянный мяч');
        continue;
      }
      if(started?.cfg.travel && !started.failed && !started.released)fail('нет второго касания');
      if(m.controlled!==p || m.lastTouch!==p || Math.hypot(b.x-pos.x,b.z-pos.z)>1.55)fail('контроль');
    }
  } finally {
    if(old)Object.defineProperty(navigator,'getGamepads',old);
    else delete navigator.getGamepads;
    matchRandom.next=rng;
    input.clear();
    Object.assign(input,{suspended,stickMoves,autoMoves});
  }
  if(errors.length)throw Error(errors.join('\n'));
  return results;
}

// Кнопку держат, а соперник на два такта оказывается ближе к мячу. Пас, удар,
// передача на ход и навес обязаны уйти. Настоящая потеря их гасит, начатый
// отбор остаётся отбором и после того, как мяч уже выигран.
export function checkButtons({match:m,input,ball,goals,CONFIG:C}) {
  const dt=1/60, b=ball.mesh.position, results={}, errors=[];
  if (!m.teams[0].players[9].steps) throw Error('Нужна вкладка с загруженной моделью');
  const rng=matchRandom.next, old=Object.getOwnPropertyDescriptor(navigator,'getGamepads');
  const suspended=input.suspended, human=m.teams.indexOf(m.humanTeam), find=m.updateToucher;
  const pad={connected:true,axes:[0,0],buttons:Array.from({length:17},()=>({pressed:false,value:0}))};
  const codes={pass:'KeyS',through:'KeyW',shot:'KeyD',cross:'KeyA'}, ids={pass:0,through:3,shot:1,cross:2};
  const touch=input.touch, at=(x,y)=>({pointerId:7,clientX:x,clientY:y,timeStamp:1});
  let owner=null;
  m.updateToucher=function(step) {
    find.call(this,step);
    if(!owner)return;
    // Худший случай: медленный мяч сразу меняет и командное владение.
    this.toucher=owner;this.possession=owner.team;
    for(const q of this._all)q.isToucher=q===owner;
  };
  const press=(device,action,on)=>{
    if(device==='keys')window.dispatchEvent(new KeyboardEvent(on?'keydown':'keyup',{code:codes[action]}));
    else if(device==='pad')pad.buttons[ids[action]]={pressed:on,value:+on};
    else if(on) {
      const el=touch.buttons.find(q=>q.dataset.attack===(action==='cross'?'pass':action)), hit={el,x:850,y:400,r:40};
      touch.hand={id:7,buttons:[hit],size:80};
      touch.startAction(hit,at(850,400));
      if(action==='cross')touch.move(at(895,400));
    } else touch.up(at(action==='cross'?895:850,400),false);
  };
  try {
    input.suspended=false;
    Object.defineProperty(navigator,'getGamepads',{configurable:true,value:()=>[pad]});
    for(const mode of ['flick','release','tap','stolen','won'])for(const device of ['keys','pad','touch'])
      for(const action of ['pass','shot','through','cross']) {
        if(mode==='tap' && device==='pad' || mode==='won' && (device==='touch' || action==='cross' || action==='through'))continue;
        owner=null;
        input.clear();pad.buttons.forEach(q=>{q.pressed=false;q.value=0;});
        matchRandom.next=sequence(38);
        m.chooseTeam(0);m.kickoff(0);goals.reset();
        Object.assign(m,{state:'play',opening:5,introCam:null,clock:30,stoppage:0,score:[0,0]});
        for(const t of m.teams)for(const [j,q] of t.players.entries())
          q.reset(-t.side*(j?32+j:50),j?-29+j*5.6:0,t.side*Math.PI/2);
        const p=m.teams[0].players[9], foe=m.teams[1].players[4], keeper=m.teams[0].keeper;
        p.reset(12,0,Math.PI/2);foe.reset(13.6,.9,-Math.PI/2);
        m.setControlled(p,.25);
        b.set(12.56,C.ball.radius,0);ball.vel.set(0,0,0);
        m.contact(p);m.toucher=p;m.possession=m.teams[0];
        let sent=-1, shoved=false, order=false, tick=0;
        const deliver=m.onDelivery;
        m.onDelivery=function(q,h) {if(q===p && sent<0)sent=tick;return deliver.call(this,q,h);};
        const run=()=>{
          foe.kickCooldown=foe.challengeCd=foe.tackleCd=1;
          input.update(dt);m.update(dt);ball.update(dt);goals.update(dt,m.allPlayers);
          shoved ||= !!p.challenge;order ||= !!keeper.gkOrder;
          tick++;
        };
        for(let i=0;i<12;i++)run();
        // Мяч стоит у бутсы. Считаем такты от нажатия.
        tick=0;
        if(mode==='won')owner=foe;
        for(let i=0;mode==='won' && i<20;i++)run();
        tick=0;
        const up=mode==='tap'?0:mode==='flick'?8:mode==='release'?4:mode==='stolen'?14:12;
        const [from,to]=mode==='flick'?[3,5]:mode==='release'?[3,5]:mode==='tap'?[0,2]:mode==='stolen'?[3,99]:[0,0];
        for(let i=0;i<60;i++) {
          if(mode==='won')owner=i<6?foe:null;
          else owner=i>=from && i<to?foe:null;
          if(i===0)press(device,action,true);
          if(i===up)press(device,action,false);
          run();
          if(sent>=0)break;
        }
        m.onDelivery=deliver;
        // Навес ждёт окно дополнительных нажатий, на экране он уходит сразу.
        const wait=action==='cross' && device!=='touch' ? Math.ceil(C.cross.tapWindow*60)+2 : 2;
        const late=Math.max(up,to)+wait, name=[mode,device,action].join(' ');
        results[name]=sent;
        if(mode==='stolen' || mode==='won') {
          if(sent>=0)errors.push(name+': мяч ушёл на такте '+sent);
        } else if(sent<0 || sent>late)errors.push(name+': такт '+sent+' вместо '+late);
        if(mode!=='won' && (shoved || order))errors.push(name+(shoved?': толчок вместо передачи':': выбежал вратарь'));
      }
    // Палец держит курок у порога: РЫВОК не мигает и проброса нет. Два честных
    // нажатия его заказывают.
    const trigger=list=>{
      input.clear();
      let on=0, knock=false;
      for(const value of list) {
        pad.buttons[7]={pressed:value>.117,value};
        input.update(dt);
        on+=input.sprint;
        knock ||= input.knock;
      }
      pad.buttons[7]={pressed:false,value:0};
      return {on,knock};
    };
    const shaky=trigger([.6,.13,.1,.13,.09,.14]), twice=trigger([1,1,0,0,1,1]);
    results.trigger={shaky,twice};
    if(shaky.on!==6 || shaky.knock || twice.on!==4 || !twice.knock)errors.push('курок: '+JSON.stringify({shaky,twice}));
  } finally {
    owner=null;m.updateToucher=find;
    if(old)Object.defineProperty(navigator,'getGamepads',old);
    else delete navigator.getGamepads;
    matchRandom.next=rng;
    input.clear();input.suspended=suspended;
    m.chooseTeam(Math.max(0,human));m.kickoff(0);
  }
  if(errors.length)throw Error(errors.join('\n'));
  return results;
}

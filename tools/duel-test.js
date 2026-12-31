// Запуск на обложке с загруженными игроками. Обычный такт матча,
// мяч с кромки, два соперника в створе. До касания мяч не переставляем.
import {loftPower} from '../src/ai/steering.js';
import {matchRandom,sequence} from '../src/match-random.js';
import {skillsFor} from '../src/skills.js';
import {FrameBlend} from '../src/frame-blend.js';

const dt=1/60,round=n=>Math.round(n*1000)/1000;
const ok=(v,text,detail)=>{if(!v)throw Error(text+' '+JSON.stringify(detail));};
const key=(code,on)=>window.dispatchEvent(new KeyboardEvent(on?'keydown':'keyup',{code}));
const skull=p=>p.steps.head.localToWorld(p.group.position.clone().set(0,9.8,0));

function action(input,opts,on) {
  const {device,control,button,arrow}=opts;
  const dz=arrow==='ArrowDown'?1:arrow==='ArrowUp'?-1:0;
  if(device==='pad') {
    const pad=navigator.getGamepads()[0];
    pad.axes[1]=on?dz:0;
    pad.buttons[button==='KeyD'?1:0]={pressed:on,value:+on};
  } else if(device==='touch') {
    const touch=input.touch,kind=control==='defend'?'mark':button==='KeyD'?'shot':'pass';
    const e={pointerId:7,clientX:850,clientY:400,timeStamp:1};
    if(on) {
      Object.assign(touch.stick,{id:5,radius:80,ox:160,oy:220,cx:160,cy:220});
      touch.moveStick(160,220+80*dz);
      const hit={el:touch.buttons.find(el=>el.dataset[touch.phase]===kind),x:850,y:400,r:40};
      touch.hand={id:7,buttons:[hit],size:80};
      touch.startAction(hit,e);
    } else {
      if(touch.hand)touch.up(e,false);
      touch.endStick();
    }
  } else {
    if(button)key(button,on);
    if(arrow)key(arrow,on);
  }
}

function serve({match:m,ball,goals,input,CONFIG:C},opts) {
  const {id=0,wing=1,line=0,run=6.1,side=0,control,skill,short=false}=opts;
  const r=m.replay,b=ball.mesh.position, order=control==='defend'?1-id:control==='attack'?id:-1;
  matchRandom.next=sequence(423);
  input.clear();
  m.chooseTeam(order);
  m.kickoff(0);
  goals.reset();
  Object.assign(m,{state:'play',opening:6,introCam:null,clock:30,stoppage:0,score:[0,0]});
  const t=m.teams[id],o=m.teams[1-id],s=t.side,x=t.attackGoalX-(opts.depth??11.75)*s;
  const a=t.players[9],d=o.players[2],from=t.players[4];
  for(const team of m.teams)for(const [i,p] of team.players.entries()){
    p.reset(-team.side*(i?29+i:51.5),i?wing*(17+i*1.5):0,team.side*Math.PI/2);
    p.fitness.reset();
  }
  if(skill) {
    // Меняем только качества игры в воздухе, сохраняя рост и темп.
    for(const p of [a,d]) {
      const value=(skill>0)===(p===a)?96:58;
      const skills=Object.fromEntries(['aerial','heading','strength','positioning','movement','composure'].map(k=>[k,value]));
      p.ability={...p.ability,duel:skillsFor({skills}).duel};
    }
  }
  const dist=short?1.32:3.6;
  a.reset(x-s*(dist+line),wing*side,Math.atan2(s,0));
  d.reset(x+s*(dist-line),-wing*side,Math.atan2(-s,0));
  const ax=run*s,az=22*wing,range=Math.hypot(ax,az),arc={startY:.23};
  const speed=loftPower(range,.6,2.38,7,44,arc);
  b.set(x-ax,arc.startY,-az);
  ball.vel.set(speed*ax/range,speed*Math.tan(.6),speed*az/range);
  ball.spin=ball.afterTouch=ball.strikeAge=0;
  ball.seq=(ball.seq||0)+1;
  if(short)for(let i=0;i<Math.floor(arc.flight/dt)-28;i++)ball.update(dt);
  from.reset(x-ax-.6*s,-az-.35*wing,Math.atan2(ax,az));
  from.kickCooldown=.42;
  m.contact(from);
  m.toucher=null;
  m.lastTouch=m.kickedBy=from;
  m.possession=t;
  t.attacking=true;
  o.attacking=false;
  t.boxRuns.clear();
  t.boxRuns.set(a,{x,z:0});
  t.onCrossStruck(ball);
  t.receiver=a;
  t.receiveTimer=arc.flight+.6;
  if(order>=0)m.setControlled(order===id?a:d,2.4);
  if(opts.offside)m.offside={team:t,beyond:[a]};
  const blend=opts.replay && new FrameBlend(m);
  const pre=short?28:Math.round(arc.flight/dt);
  const before=[...m.stats.airWon],result={...opts};
  let together=0,gap=9,near=9,hang=0,contact=null,active=0,interrupted=false;
  for(let i=0;i<pre+42;i++) {
    if(i===pre-38 && opts.handoff)m.setControlled(o.players[4],opts.manual?C.ai.switch.manualHold:0);
    if(i===pre-25 && opts.handoff)
      ok(m.controlled===(opts.manual?o.players[4]:d),'Выбор участника навеса',opts);
    if(i===pre-25)action(input,opts,true);
    if(i===pre-12 && !opts.hold)action(input,opts,false);
    if(opts.interrupt && m.airDuel && !interrupted) {
      // Кипер успел раньше прыжка. Предыдущую подачу доигрывать нельзя.
      m.contact(o.keeper);
      ball.seq++;
      interrupted=true;
    }
    const start=b.clone(),v=ball.vel.clone(),seq=ball.seq;
    input.update(dt);
    blend?.capture();
    m.update(dt);
    if(opts.offside && m.state==='restart')break;
    if(interrupted)break;
    const pair=m.airDuel?.pair;
    if(pair) {
      active++;
      const u=a.group.position,w=d.group.position;
      if(u.y>.1&&w.y>.1)together++;
      gap=Math.min(gap,Math.hypot(u.x-w.x,u.z-w.z));
      near=Math.min(near,skull(a).distanceTo(skull(d)));
      // Перед самым толчком вес стоит на ноге. Поза полёта ждёт прыжка.
      const toe=b.clone();
      for(const {p} of pair)if(p.jumpAge<=p.jumpDelay && p.jumpDelay-p.jumpAge<.07)
        hang=Math.max(hang,Math.min(...p.steps.limbs.map(l=>l.toe.getWorldPosition(toe).y)));
    }
    if(opts.claim && o.keeper.ai?.holding && pair) {
      const k=o.keeper,pos=k.group.position,at=b.clone();
      const space=Math.min(...[a,d].map(p=>Math.hypot(p.group.position.x-pos.x,p.group.position.z-pos.z)));
      const height=k.steps.head.getWorldPosition(at).y-k.steps.hips.getWorldPosition(at).y;
      const hands=k.handsWorldPoint(at).distanceTo(b);
      const hip=k.steps.hips.getWorldPosition(at).y-pos.y;
      ok(height>.52 && height<.93 && hip<1.2,'Вратарь поднимается один раз',[opts,i-pre,height,hip]);
      if(k.jumpT>0) {
        if(result.face==null)result.face=k.rot;
        ok(Math.abs(k.rot-result.face)<.12,'Разворот в поле после приземления',[opts,i-pre,k.rot]);
      }
      ok(hands<.059,'Верховая ловля между перчатками',[opts,i-pre,hands]);
      ok(space>.55,'Место для приземления вратаря',[opts,i-pre,space]);
    }
    const hit=ball.flightContact;
    if(pair && hit && !hit.played && pair.some(q=>q.p===m.lastTouch && q.result==='won')) {
      const win=pair.find(q=>q.result==='won'),lose=pair.find(q=>q.result==='lost');
      ok(!contact && !!lose && win.p!==lose.p && seq+1===ball.seq,'Один удар на двоих',[opts,seq,ball.seq,!!contact,!!lose,win.p.name,m.lastTouch.name,i-pre]);
      ok(m.lastTouch===win.p && m.touchLog[m.touchLog.length-1]?.p===win.p,'Автор касания',opts);
      ok(start.addScaledVector(v,hit.t).distanceTo(b)<1e-5,'Мяч не подтянут к игроку',opts);
      const at=win.prev.clone().lerp(win.head,hit.t/dt);
      const radius=C.player.aerial.contest.radius+C.ball.closeRadius;
      ok(Math.abs(at.distanceTo(b)-radius)<.003,'Контакт с летящим мячом',[opts,at.distanceTo(b)]);
      result.won=win.p===a?'attack':'defend';
      result.action=win.action;
      result.speed=ball.vel.toArray().map(round);
      result.height=round(b.y);
      contact={pos:r.count-1+r.acc*r.rate,point:b.clone(),a:skull(a),d:skull(d),p:win.p};
    }
    ball.update(dt);
    goals.update(dt,m.allPlayers);
    if(contact && blend && hit && !result.blended) {
      const end=b.clone();
      try {
        blend.show(hit.at);
        ok(blend.active && b.distanceTo(contact.point)<.0001,'Касание между кадрами',opts);
        result.blended=round(skull(contact.p).distanceTo(b));
        ok(Math.abs(result.blended-C.ball.closeRadius-C.player.aerial.contest.radius)<.005,'Показанная голова',result);
      } finally {blend.restore();}
      ok(b.distanceTo(end)<.0001,'Физика восстановлена',opts);
    }
    if(opts.goal && contact && m.state==='play')m.onGoal();
    if(result.action==='down' && m.toucher===a)result.collected=true;
    if(short && contact && !m.airDuel)break;
    if(m.state==='restart')break;
  }
  if(opts.hold || input.keys.size)action(input,opts,false);
  const counts=m.stats.airWon.map((v,i)=>v-before[i]);
  ok(active>0,'Два участника',opts);
  if(opts.claim) {
    ok(!contact && o.keeper.gk?.last?.outcome==='catch' && m.lastTouch===o.keeper &&
      !counts.some(Boolean) && !m.airDuel && !a.duel && !d.duel,'Вратарь опередил обоих',result);
    return {...result,action:'catch'};
  }
  if(opts.offside || opts.interrupt) {
    if(opts.offside)ok(m.restart?.type==='offside','Вне игры',opts);
    if(opts.interrupt)ok(interrupted && a.jumpT<=0 && d.jumpT<=0,'Отмена толчка',opts);
    ok(!contact && !m.airDuel && !a.duel && !d.duel && !counts.some(Boolean),'Остановка без победителя',opts);
    return result;
  }
  ok(together>3 && gap>.59 && near>.25,'Раздельные прыжки',[opts,together,gap,near]);
  ok(hang<.09,'Повис до толчка',[opts,hang]);
  ok(contact && counts[id]+counts[1-id]===1 && counts[m.teams.indexOf(contact.p.team)]===1,'Одна победа',result);
  ok(!a.duel && !d.duel && !m.airDuel && a.jumpT<=0 && d.jumpT<=0,'Оба приземлились',[result,a.jumpT,d.jumpT,a.duel?.t,d.duel?.t,a.group.position.y,d.group.position.y,m.state,m.restart?.type,m.lastTouch?.name]);
  ok(!a.pendingStrike && !d.pendingStrike,'Нет повторной заявки',opts);
  if(result.action==='down')ok(result.collected,'Подбор после приземления',result);
  if(opts.replay) {
    for(const delta of [1,0,-1,0]) {
      r._showFrame(0,{pos:contact.pos+delta,to:r.count-1});
      if(!delta) {
        ok(b.distanceTo(contact.point)<.0001,'Удар в повторе',opts);
        ok(skull(a).distanceTo(contact.a)<.002 && skull(d).distanceTo(contact.d)<.002,'Обе позы в повторе',opts);
        ok(a.replayFocus>.25 && d.replayFocus>.25,'Напряжение лиц в повторе',opts);
      }
    }
  }
  return {...result,together,gap:round(gap),near:round(near),hang:round(hang)};
}

export function checkDuels(game=window.DBG) {
  const {match:m,input}=game,rng=matchRandom.next,suspended=input.suspended;
  const saved=m.allPlayers.map(p=>[p,p.ability]);
  const pads=Object.getOwnPropertyDescriptor(navigator,'getGamepads');
  const pad={connected:true,axes:[0,0],buttons:Array.from({length:17},()=>({pressed:false,value:0}))};
  try {
    input.suspended=false;
    Object.defineProperty(navigator,'getGamepads',{configurable:true,value:()=>[pad]});
    const cases=[];
    for(const id of [0,1])for(const wing of [1,-1]) {
      cases.push(serve(game,{id,wing,control:'attack',button:'KeyD',replay:true,hold:true}));
      cases.push(serve(game,{id,wing,control:'defend',side:1.45,button:'KeyS',arrow:wing>0?'ArrowUp':'ArrowDown',replay:true}));
    }
    for(const device of ['touch','pad']) {
      const attack=serve(game,{device,control:'attack',button:'KeyD'});
      const defend=serve(game,{device,id:0,control:'defend',side:1.45,wing:1,button:'KeyS',arrow:'ArrowUp'});
      ok(attack.action==='shot' && defend.won==='defend','Управление '+device,[attack,defend]);
      cases.push(attack,defend);
    }
    for(const arrow of ['ArrowUp','ArrowDown']) {
      const shot=serve(game,{control:'attack',button:'KeyD',arrow});
      ok(shot.action==='shot' && shot.speed[2]*(arrow==='ArrowUp'?-1:1)>1,'Удар в выбранный угол',shot);
      cases.push(shot);
    }
    cases.push(serve(game,{control:'attack',button:'KeyS'}),serve(game,{control:'attack'}));
    cases.push(serve(game,{control:'attack',button:'KeyD',goal:true}));
    cases.push(serve(game,{control:'attack',button:'KeyD',offside:true}),serve(game,{interrupt:true}));
    for(const id of [0,1])cases.push(serve(game,{id,depth:2.4,claim:true}));
    cases.push(serve(game,{control:'defend',handoff:true,side:1.45,id:0,wing:1,button:'KeyS',arrow:'ArrowUp'}));
    cases.push(serve(game,{control:'defend',handoff:true,manual:true,side:1.45,id:0,wing:1}));
    const actions=new Set(cases.map(r=>r.action));
    ok(['shot','pass','down','clear'].every(k=>actions.has(k)),'Удар, пас, скидка, вынос',cases);
    for(const c of cases.filter(r=>r.arrow && r.control==='defend' && r.won==='defend'))
      ok(c.speed[2]*c.wing<0 && c.speed[0]*m.teams[c.id].side<0,'Вынос на указанный фланг',c);
    const trials=[];
    for(const id of [0,1])for(const wing of [1,-1])for(const side of [-.6,0,.6])for(const skill of [-1,1])
      trials.push(serve(game,{id,wing,side,short:true,skill}));
    const wins=trials.filter(c=>c.won===(c.skill>0?'attack':'defend')).length;
    ok(wins>=18,'Личные качества в равных условиях',wins);
    // После неразыгранной подачи можно уйти в прыжок за уходящим
    // мячом. Второй замах не должен поднять уже летящего игрока.
    m.kickoff(0);m.state='play';
    const diver=m.teams[0].players[9],ball=m.ball;
    diver.reset(30,0,Math.PI/2);
    diver.startDive(1,0,1.3);
    const clip=diver.currentName;
    ball.mesh.position.set(32,1.12,0);ball.vel.set(-7,-1,0);
    const volley=()=>diver.aiAerial(ball,{x:1,z:0},13,1);
    volley();
    ok(!diver.aerialStrike && !diver.jumpT && diver.currentName===clip,'Один толчок за уходящим мячом');
    const point=diver.strikePointWorld(clip==='header'?'header':'volley',ball.vel.clone());
    const seq=ball.seq;
    ball.mesh.position.copy(point);volley();
    ok(ball.seq===seq+1 && !diver.jumpT && diver.currentName===clip,'Касание без второго прыжка');
    m.clock=0;
    m.kickoff(0);
    m.showStatsCard();
    const row=[...m.hud.statsBody.children].find(el=>el.textContent.includes('ВЫИГРАНО ВЕРХОМ'));
    ok(row && row.firstChild.textContent==='0' && row.lastChild.textContent==='0','Новый матч обнуляет верх');
    return {cases,trials:trials.length,wins};
  } finally {
    input.clear();
    input.suspended=suspended;
    if(pads)Object.defineProperty(navigator,'getGamepads',pads);else delete navigator.getGamepads;
    matchRandom.next=rng;
    for(const [p,ability] of saved)p.ability=ability;
    m.hud.statsCard.classList.remove('show');
    m.replay.stop();
  }
}

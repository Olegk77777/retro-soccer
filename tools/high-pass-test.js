// На обложке после загрузки моделей. Разыгрываем одну и ту же передачу
// в обе стороны, от нажатия до первого шага с принятым мячом.
import {matchRandom,sequence} from '../src/match-random.js';

const key=(code,pressed)=>window.dispatchEvent(new KeyboardEvent(pressed?'keydown':'keyup',{code}));
function passInput(input,device,dx,dz,pad) {
  const touch=input.touch;
  const event=(x,y)=>({pointerId:7,clientX:x,clientY:y,timeStamp:1});
  const keys=[dx>0?'ArrowRight':dx<0?'ArrowLeft':null,dz>0?'ArrowDown':dz<0?'ArrowUp':null].filter(Boolean);
  function press(held) {
    if(device==='pad') {
      pad.axes=held?[dx,dz]:[0,0];
      pad.buttons[2]={pressed:held,value:+held};
    } else if(device==='touch') {
      if(held) {
        touch.sync('play','attack');
        Object.assign(touch.stick,{id:5,radius:80,ox:160,oy:220,cx:160,cy:220});
        touch.moveStick(160+80*dx,220+80*dz);
        const pass={el:touch.buttons.find(q=>q.dataset.attack==='pass'),x:850,y:400,r:40};
        touch.hand={id:7,buttons:[pass],size:80};
        touch.startAction(pass,event(850,400));
        touch.move(event(850+45*dx,400+45*dz));
      } else {touch.up(event(850+45*dx,400+45*dz),false);touch.endStick();}
    } else {
      for(const code of keys)key(code,held);
      key('KeyA',held);
    }
  }
  return press;
}

export function checkHighPass({match:m,input,ball,goals,CONFIG:C},report=false) {
  const old=matchRandom.next, human=m.teams.indexOf(m.humanTeam), blocked=input.suspended;
  const pads=Object.getOwnPropertyDescriptor(navigator,'getGamepads');
  const pad={connected:true,axes:[0,0],buttons:Array.from({length:17},()=>({pressed:false,value:0}))};
  const dt=1/60,b=ball.mesh.position,rows=[],errors=[];
  // Координаты по направлению атаки, затем время замаха в шагах.
  const plays=[
    ['near',-30,0,-19,0,5],
    ['across',-25,0,-25,-20,10],
    ['ownWing',-28,22,-28,1,11],
    ['back',-11,18,-28,18,9],
    ['switch',-23,24,-23,-24,24],
    ['diagonal',-20,-7,10,23,22],
    ['over',-25,2,-5,2,10],
    ['halfway',8,25,8,4,11],
    ['farWing',17,-21,17,21,22],
    ['return',32,23,17,23,9],
    ['forward',4,0,28,0,12],
    ['inside',25,-10,10,5,11],
    ['chip',-28,2,-28,-2,3],
    ['opposite',-28,30,-28,-30,25],
  ];
  try {
    input.suspended=false;
    Object.defineProperty(navigator,'getGamepads',{configurable:true,value:()=>[pad]});
    for(const id of [0,1])for(const [name,x,z,tx,tz,wind] of plays) {
      matchRandom.next=sequence(38);
      input.clear();m.chooseTeam(id);m.kickoff(0);goals.reset();
      Object.assign(m,{state:'play',opening:6,introCam:null,clock:30,stoppage:0,score:[0,0]});
      const team=m.teams[id],s=team.side,opp=m.otherTeam(team);
      const from=team.players[6],mate=team.players[8];
      const dx=s*Math.sign(tx-x),dz=Math.sign(tz-z),turn=Math.atan2(dx,dz);
      for(const t of m.teams)for(const [i,p] of t.players.entries())
        p.reset(-t.side*(i?37+i:51),i?(z>0?-1:1)*(14+i*1.7):0,t.side*Math.PI/2);
      from.reset(s*x,z,turn);mate.reset(s*tx,tz,s*Math.PI/2);
      if(name==='over')opp.players[5].reset(s*(x+10),z,-s*Math.PI/2);
      b.set(s*x+.54*Math.sin(turn),C.ball.radius,z+.54*Math.cos(turn));
      ball.vel.set(0,0,0);ball.spin=0;
      m.setControlled(from,.6);m.contact(from);m.toucher=from;
      from.isToucher=from.keptTouch=true;
      m.possession=team;team.attacking=true;
      const device=['keys','pad','touch'][(plays.findIndex(a=>a[0]===name)+id)%3];
      const press=passInput(input,device,dx,dz,pad);
      press(true);
      let sent=-1,control=false,preview=false,got=-1,peak=0,part=null,drift=0,tail=Infinity,over=0;
      let error=null,dist=null,dest=null,first=null,kept=false;
      const passes=m.stats.pass[id],ok=m.stats.passOk[id];
      for(let n=0;n<240;n++) {
        if(n===wind)press(false);
        const at=b.clone();
        input.update(dt);m.update(dt);
        if(n===wind-1)preview=m.passPreview()?.mate===mate;
        const pos=mate.group.position;
        if(sent<0 && m.kickedBy===from && ball.vel.y>2) {
          sent=n;control=team.receiver===mate && m.controlled===mate;
          dist=Math.hypot(pos.x-b.x,pos.z-b.z);
          const t=team.receiveTarget;
          if(t) {dest=[t.x*s,t.z];error=Math.hypot(t.x-pos.x,t.z-pos.z);}
        }
        if(sent>=0) {
          peak=Math.max(peak,b.y);
          if(Math.abs(b.x-opp.players[5].group.position.x)<.4)over=Math.max(over,b.y);
          if(!first && m.lastTouch!==from)first=m.lastTouch===mate?'mate':m.lastTouch?.team===team?'other':'opp';
          if(got<0 && m.lastTouch===mate) {
            got=n;part=mate.airPose?.hit && mate.airPose.part;drift=b.distanceTo(at);
          }
          if(got>=0 && n>=got+25) {
            tail=Math.hypot(b.x-pos.x,b.z-pos.z);
            kept=m.lastTouch===mate && m.controlled===mate && tail<1.7;
            break;
          }
        }
        ball.update(dt);goals.update(dt,m.allPlayers);
        if(m.state!=='play')break;
      }
      const row={name,id,device,preview,sent,dist,dest,error,control,got,first,part,kept,peak,drift,over,tail,
        pass:m.stats.pass[id]-passes,ok:m.stats.passOk[id]-ok};
      rows.push(row);
      if(!preview || sent<wind || !control || first!=='mate' || !part || !kept || drift>.001 ||
          row.pass!==1 || row.ok!==1 || name==='over' && over<C.player.lob.clear) errors.push(row);
    }
  } finally {
    if(pads)Object.defineProperty(navigator,'getGamepads',pads);
    else delete navigator.getGamepads;
    input.clear();input.suspended=blocked;matchRandom.next=old;m.chooseTeam(human);m.kickoff(0);
  }
  if(errors.length && !report)throw Error('Пас верхом '+JSON.stringify(errors));
  return rows;
}

// Два пальца или пара клавиш могут сменить направление между тактами.
// После отпускания прицел уже принадлежит первому шагу принимающего.
export function checkHighInput({input}) {
  const suspended=input.suspended,t=input.touch,rows=[];
  const e=(x,y,id=7)=>({pointerId:id,clientX:x,clientY:y,timeStamp:1});
  const button=(name,x,y)=>({el:t.buttons.find(q=>q.dataset.attack===name),x,y,r:40});
  try {
    input.suspended=false;
    for(const taps of [1,2,3]) {
      input.clear();
      key('ArrowUp',true);
      for(let i=0;i<taps;i++) {key('KeyA',true);key('KeyA',false);}
      key('ArrowUp',false);key('ArrowRight',true);
      for(let n=0;n<22;n++)input.update(1/60);
      const ev=input.consumeCross();
      if(ev?.taps!==taps || ev.aim?.z!==-1 || input.consumeCross())throw Error('Клавиши '+taps+' '+JSON.stringify(ev));
      rows.push(ev);
    }
    for(const roll of [false,true])for(const stickFirst of [false,true]) {
      input.clear();t.sync('play','attack');
      Object.assign(t.stick,{id:5,radius:80,ox:160,oy:220,cx:160,cy:220});
      t.moveStick(240,220);
      const pass=button('pass',850,400),sprint=button('sprint',744,485);
      t.hand={id:7,buttons:[pass,sprint],size:80};
      t.startAction(roll?sprint:pass,roll?e(744,485):e(850,400));
      if(roll) {t.move(e(830,422));t.move(e(850,400));}
      if(t.action!=='pass')throw Error('Ложный навес при переходе на ПАС');
      t.move(e(850,335));input.update(1/60);
      t.move(e(160,300,5));
      if(stickFirst)t.up(e(160,300,5),false);
      t.up(e(850,335),false);
      if(!stickFirst)t.up(e(160,300,5),false);
      const ev=input.consumeCross();
      if(ev?.aim?.z!==-1 || input.pass.consumePeek()!==null || input.consumeCross())
        throw Error('Стик изменил прицел навеса '+JSON.stringify({roll,stickFirst,ev}));
      rows.push(ev);
    }
    const pass=button('pass',850,400), sprint=button('sprint',760,310);
    for(const roll of [false,true])for(const n of [-1,0,1,2,3,4,5,6,7]) {
      input.clear();t.sync('play','attack');
      t.hand={id:7,buttons:[pass,sprint],size:80};
      if(roll) {
        t.startAction(sprint,e(760,310));
        for(let d=24;d>=0;d-=4)t.move(e(850-d,400-d));
      } else t.startAction(pass,e(850,400));
      for(let i=0;i<36;i++)input.update(1/60);
      if(!input.pass.held || input.crossPreview)throw Error('Удержание ПАСА');
      const x=Math.cos(n*Math.PI/4),z=Math.sin(n*Math.PI/4),d=n<0?8:24;
      // Последняя координата быстрого движения пришла только в pointerup.
      t.up(e(850+x*d,400+z*d),false);input.update(1/60);
      const ev=input.consumeCross(),low=input.pass.consume();
      if(n<0 ? ev || !low : low!==null || !ev?.directional || ev.aim.x*x+ev.aim.z*z<.999)
        throw Error('Отпускание ПАСА '+JSON.stringify({roll,n,ev,low}));
      rows.push(ev || low);
    }
    for(const cancel of [false,true]) {
      input.clear();t.sync('play','attack');
      t.hand={id:7,buttons:[pass],size:80};
      t.startAction(pass,e(850,400));
      t.move(e(880,400));t.move(e(850,435));t.move(e(852,404));
      const q=input.crossPreview;
      if(!q?.directional || q.aim.z!==1)throw Error('Доворот и возврат пальца');
      t.up(e(852,404),cancel);input.update(1/60);
      const ev=input.consumeCross();
      if((cancel ? ev : ev?.aim.z!==1) || input.pass.consume()!==null || input.crossPreview)
        throw Error('Завершение навеса '+JSON.stringify({cancel,ev}));
      rows.push(ev);
    }
  } finally {input.clear();input.suspended=suspended;}
  return rows;
}

// Проверяем, кому достался мяч, и у кого он через полсекунды после контакта.
// 16 направлений × две расстановки × две стороны × два способа управления.
// Здесь 22 игрока двигаются и борются за мяч. Перехват допустим.
export function checkPassTraffic({match:m,input,ball,goals,CONFIG:C},report=false) {
  const old=matchRandom.next, human=m.teams.indexOf(m.humanTeam), blocked=input.suspended;
  const dt=1/60,b=ball.mesh.position;
  const lines=[
    [[-50,0],[-31,-24],[-33,-8],[-32,8],[-29,24],[-14,-20],[-18,-5],[-14,8],[-9,21],[3,-10],[4,7]],
    [[49,0],[24,21],[21,9],[23,-7],[21,-19],[5,20],[3,4],[5,-9],[3,-20],[-12,12],[-12,-9]],
  ];
  const plays=[
    [1,2,0],[1,4,0],[4,6,0],[4,3,0],[3,7,0],[2,5,0],[6,8,0],[7,5,0],[8,1,0],[8,10,0],
    [5,6,24],[8,5,24],[8,4,24],[7,5,24],[6,3,24],[5,2,24],
  ];
  const rows=[];
  try {
    input.suspended=false;
    for(const wide of [false,true])for(const id of [0,1])for(const device of ['keys','touch'])
    for(const [start,end,shift] of plays) {
      const seed=(wide?1473:98)+start*11+end+shift, rand=sequence(seed+123);
      const jitter=()=>(rand()-.5)*(wide?5:2);
      matchRandom.next=sequence(seed);
      input.clear();m.chooseTeam(id);m.kickoff(0);goals.reset();
      Object.assign(m,{state:'play',opening:6,introCam:null,clock:30,stoppage:0,score:[0,0]});
      const team=m.teams[id],s=team.side,opp=m.otherTeam(team);
      for(const [side,t] of [team,opp].entries())for(const [i,p] of t.players.entries()) {
        const [x,z]=lines[side][i];
        p.reset(s*(x+(i?shift:0)+jitter()),z+jitter(),t.side*Math.PI/2);
        if(i){p.vel.x=s*(wide?rand()*6-2:rand()*5-1);p.vel.z=rand()*3-1.5;}
      }
      const from=team.players[start],mate=team.players[end],a=from.group.position,q=mate.group.position;
      const dx=q.x-a.x,dz=q.z-a.z,d=Math.hypot(dx,dz);
      // Воспроизводим прежний замах 9–46 м за 0,42 с, чтобы сравнение
      // с прошлой версией не зависело от новой шкалы выбора дистанции.
      const wind=Math.min(25,Math.round(25.2*(.15+.85*(d-9)/37)));
      const axis=v=>device==='keys'?Math.round(v/d*1.25):v/d;
      from.rot=Math.atan2(s,.13);from.vel.x=2*s;from.vel.z=0;
      b.set(a.x+s*.55,C.ball.radius,a.z);
      ball.vel.set(0,0,0);ball.spin=0;
      m.setControlled(from,.6);m.contact(from);m.toucher=from;
      from.isToucher=from.keptTouch=true;
      m.possession=team;team.attacking=true;
      const press=passInput(input,device,axis(dx),axis(dz));
      press(true);
      let seen=null,chosen=null,first=null,taken=-1,kept=false,inside=false;
      for(let n=0;n<245;n++) {
        if(n===wind)press(false);
        // В одной серии продолжаем бежать вперёд, в другой чередуем бег и остановку.
        if(wide ? start%2 && n===wind+23 : n===wind+33)key(s===1?'ArrowRight':'ArrowLeft',true);
        input.update(dt);m.update(dt);
        if(n===wind-1)seen=m.passPreview()?.mate;
        if(!chosen && m.kickedBy===from && ball.vel.y>2)chosen=team.receiver;
        if(chosen && !first && m.lastTouch && m.lastTouch!==from){first=m.lastTouch;taken=n;}
        if(first===mate && m.lastTouch===mate && mate.airPose?.hit && mate.airPose.part==='chest' &&
           b.y>C.player.trap.minAir && Math.hypot(q.x-b.x,q.z-b.z)<.18)inside=true;
        if(first && n>taken+30){kept=m.possession===team && m.lastTouch?.team===team;break;}
        ball.update(dt);goals.update(dt,m.allPlayers);
        if(m.state!=='play' || !chosen && n>wind+40)break;
      }
      rows.push({seed,id,device,start,end,shift,inside,changed:!!seen && seen!==chosen,aimed:chosen===mate,
        got:first===mate,intercepted:first?.team===opp,retained:first===mate && kept});
    }
  } finally {
    input.clear();input.suspended=blocked;matchRandom.next=old;m.chooseTeam(human);m.kickoff(0);
  }
  const count=key=>rows.filter(q=>q[key]).length;
  const stats={total:rows.length,aimed:count('aimed'),got:count('got'),retained:count('retained'),
    intercepted:count('intercepted'),changed:count('changed'),inside:count('inside')};
  if(!report && (stats.got<102 || stats.retained<90 || !stats.intercepted || stats.changed || stats.inside))
    throw Error('Пас в игре '+JSON.stringify(stats));
  return {...stats,rows};
}

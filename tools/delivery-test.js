// Игровой цикл от нажатия до приёма. Арку формирует физика мяча.
// Второй защитник держит линию, первый перекрывает низовую передачу.
import { matchRandom,sequence } from '../src/match-random.js';

export function checkDelivery({match:m,input,ball,goals,CONFIG:C}) {
  const dt=1/60, old=matchRandom.next, human=m.teams.indexOf(m.humanTeam), results={}, errors=[];
  const pads=Object.getOwnPropertyDescriptor(navigator,'getGamepads');
  const blocked=input.suspended, b=ball.mesh.position;
  const pad={connected:true,axes:[0,0],buttons:Array.from({length:17},()=>({pressed:false,value:0}))};
  const key=(code,pressed)=>window.dispatchEvent(new KeyboardEvent(pressed?'keydown':'keyup',{code}));
  const buttons=(...ids)=>pad.buttons.forEach((q,i)=>{q.pressed=ids.includes(i);q.value=Number(q.pressed)});
  try {
    input.suspended=false;
    Object.defineProperty(navigator,'getGamepads',{configurable:true,value:()=>[pad]});
    for(const [name,id] of [['keys',0],['pad',1],['lateKeys',0],['latePad',1],
         ['flick',0],['slide',1],['ground',0],['empty',0]]) {
      matchRandom.next=sequence(38);
      input.clear();buttons();pad.axes=[0,0];
      m.chooseTeam(id);m.kickoff(0);goals.reset();
      Object.assign(m,{state:'play',opening:6,introCam:null,clock:30,stoppage:0,score:[0,0]});
      const team=m.teams[id], s=team.side, opp=m.otherTeam(team);
      const from=team.players[7], runner=team.players[9], stop=opp.players[4];
      for(const [i,p] of m.allPlayers.entries())p.reset(s*(-30-i*.7),22,0);
      opp.keeper.reset(s*50,0,-s*Math.PI/2);
      opp.players[1].reset(s*26,13,0);
      stop.reset(s*18.7,0,-s*Math.PI/2);
      from.reset(s*8.54,0,s*Math.PI/2);
      if(name!=='empty'){runner.reset(s*21,0,s*Math.PI/2);runner.vel.x=6*s;}
      b.set(s*9,C.ball.radius,0);ball.vel.set(0,0,0);ball.spin=0;
      m.setControlled(from,.6);m.contact(from);m.toucher=from;
      from.isToucher=from.keptTouch=true;
      m.possession=team;team.attacking=true;team.line=26;team.lineAge=0;team.decoy=null;
      const before=m.stats.lob[id], ok=m.stats.lobOk[id], beforeOff=m.stats.offside[id];
      const isPad=name==='pad'||name==='latePad', isTouch=name==='flick'||name==='slide';
      const late=name.startsWith('late'), ground=name==='ground', arrow=s>0?'ArrowRight':'ArrowLeft';
      const touch=input.touch;
      const event=(x,y)=>({pointerId:7,clientX:x,clientY:y,timeStamp:1});
      const btn=(k,x,y)=>({el:touch.buttons.find(q=>q.dataset.attack===k),x,y,r:40});
      if(isPad) {pad.axes=[s,0];buttons(...(late?[3]:[4,3]));}
      else if(isTouch) {
        touch.sync('play','attack');
        Object.assign(touch.stick,{id:5,radius:80,ox:160,oy:220,cx:160,cy:220});touch.moveStick(160+80*s,220);
        const through=btn('through',850,400), sprint=btn('sprint',744,485);
        touch.hand={id:7,buttons:[through,sprint],size:80};
        if(name==='slide') {
          touch.startAction(sprint,event(744,485));
          touch.move(event(830,422));touch.move(event(850,400));
        } else touch.startAction(through,event(850,400));
      } else {
        key(arrow,true);
        if(!late && !ground)key('KeyQ',true);
        key('KeyW',true);
      }
      let peak=0, over=0, sent=-1, assigned=false, prep=0, h=0, got=-1, lead=0, q=false;
      let partial=null, closest=Infinity, delta=0, tail=Infinity, control=false;
      for(let n=0;n<135;n++) {
        if(n===3 && late) isPad?buttons(3,4):key('KeyQ',true);
        if(n===5 && isTouch) touch.move(event(850,335));
        if(n===7 && late) isPad?buttons(3):key('KeyQ',false);
        if(n===9){
          if(isPad) {buttons();pad.axes=[0,0];}
          else if(isTouch) {touch.up(event(850,335),false);touch.endStick();}
          else {key('KeyW',false);key(arrow,false);if(!late && !ground)key('KeyQ',false);}
        }
        const beforeBall=b.clone();
        input.update(dt);
        if(input.consumeSwitch()) q=true;
        m.update(dt);
        if(sent<0 && m.kickedBy===from) {
          sent=n;
          assigned=team.receiver===runner && team.receiveSpace;
          control=m.controlled===runner;
          lead=team.receiveTarget?s*(team.receiveTarget.x-runner.group.position.x):0;
        }
        if(sent>=0) {
          if(runner.airPose && !runner.airPose.hit)prep++;
          const d=Math.hypot(b.x-runner.group.position.x,b.z-runner.group.position.z);
          closest=Math.min(d,closest);
          if(got<0 && m.lastTouch===runner) {
            partial=runner.lastTrapPart;got=n;h=b.y;delta=b.distanceTo(beforeBall);
          }
          if(got>=0 && n>=got+15){tail=d;break;}
          peak=Math.max(peak,b.y);
          if(Math.abs(b.x-stop.group.position.x)<.38)over=Math.max(over,b.y);
        }
        ball.update(dt);goals.update(dt,m.allPlayers);
        if(ground && sent>=0 && n>sent+12)break;
        if(m.state!=='play')break;
      }
      const row=results[name]={sent,assigned,control,peak,over,lead,prep,h,got,partial,closest,delta,tail,
        lob:m.stats.lob[id]-before,ok:m.stats.lobOk[id]-ok,offside:m.stats.offside[id]-beforeOff,q};
      const check=(v,why)=>{if(!v)errors.push(name+' '+why+' '+JSON.stringify(row))};
      check(sent>=9 && sent<=14 && !q,'команда');
      if(ground){check(peak<.6 && !row.lob,'низом');continue;}
      if(name==='empty'){check(peak>1.5&&!assigned,'заброс в пустую зону');continue;}
      check(assigned && control && row.lob===1 && lead>.5 && !row.offside,'забегание');
      check(over>C.player.lob.clear && peak>over-.01,'перелёт');
      check(row.ok===1 && got>sent && !!partial && prep>=3 && delta<.01 && tail<1.75,'обработка');
    }
  } finally {
    if(pads)Object.defineProperty(navigator,'getGamepads',pads);
    else delete navigator.getGamepads;
    input.clear();input.suspended=blocked;matchRandom.next=old;m.chooseTeam(human);m.kickoff(0);
  }
  if(errors.length)throw Error(errors.join('\n'));
  return results;
}

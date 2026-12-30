// Запуск на обложке в отдельной вкладке. Проверяем решения, а также
// реальные суставы после смешивания поз, для обеих сторон поля.
import { updateKeeper } from '../src/ai/goalkeeper.js';
import { keeperArc } from '../src/ai/save.js';
import { sequence, matchRandom } from '../src/match-random.js';
import { gloveClearance } from './glove-test.js';

export function checkKeepers({match:m, ball, goals, camera, CONFIG:C}) {
  const save=matchRandom.next, human=m.teams.indexOf(m.humanTeam);
  const dt=1/60, b=ball.mesh.position, checks=[];
  const near=camera.clone();
  const ok=(v,name,data)=>{if(!v)throw Error(name+' '+JSON.stringify(data)); checks.push(name);};
  try {
    m.chooseTeam(-1);
    m.kickoff(0);
    for(const team of m.teams) {
      const k=team.keeper, s=team.side, gx=team.ownGoalX, pos=k.group.position;
      const other=m.otherTeam(team), f=other.players[9], mate=team.players[3];
      const joint=bone=>bone.getWorldPosition(b.clone());
      const hands=()=>joint(k.steps.limbs[0].hand).distanceTo(joint(k.steps.limbs[1].hand));
      const start=(depth=1.5)=>{
        goals.reset();ball.reset();matchRandom.next=sequence(52);
        Object.assign(m,{state:'play',opening:6,clock:751,introCam:null,toucher:f,score:[0,0],
          possession:other,kickedBy:null,shotBy:null,lastTouch:f,restart:null,offside:null,advantage:null});
        m.allPlayers.forEach((o,i)=>o.reset(s*(30-i),22-i,0));
        k.reset(gx+s*depth,0,s*Math.PI/2);k.ai={};
        b.set(gx+s*12,C.ball.radius,0);ball.vel.set(0,0,0);ball.spin=0;
        ball.seq++;ball.strikeAge=1;
      };
      const step=()=>{
        if(k.ai.holding)m.updateKeeperHold(k,dt);
        else updateKeeper(k,dt,ball);
        ball.update(dt);goals.update(dt,m.allPlayers);
      };
      const carry=(x,z=0)=>{
        b.set(gx+s*x,C.ball.radius,z);
        f.group.position.set(b.x+s*.55,0,z);
        step();
      };
      const strike=(power,vz)=>{
        m.toucher=null;m.kickedBy=m.shotBy=m.lastTouch=f;
        ball.strike({x:-s,z:0},power,0,0);
        ball.vel.z=vz;
      };

      start();
      for(let i=0;i<74;i++)carry(13);
      const high=joint(k.steps.hips).y, width=hands();
      let early=false, maxDepth=0;
      for(let i=0;i<142;i++) {
        carry(Math.max(7.6,13-i/14));
        maxDepth=Math.max(maxDepth,(pos.x-gx)*s);
        early ||= k.diveT>0 || k.downT>0;
      }
      ok(!early && maxDepth>3 && maxDepth<C.ai.keeper.rushMaxDepth+.3,
        'Вышел и остался на ногах '+s,{early,maxDepth});
      const depth=(pos.x-gx)*s;
      for(let i=0;i<43;i++)carry(depth+1.55);
      const crouch=joint(k.steps.hips).y;
      ok(crouch<high-.11 && hands()>width+.26 && k.diveT<=0,
        'Подсед и раскрытие рук '+s,{high,crouch,width,now:hands()});
      m.toucher=null;
      for(let i=0;i<5;i++)step();
      ok(k.gk.rushing && k.gk.spread>.5,'Помнит соперника между касаниями '+s,k.gk);
      const foot=joint(k.steps.limbs[0].foot);
      b.z=foot.z;
      strike(21,0);
      for(let i=0;i<8 && !k.gk.last;i++)step();
      ok(k.gk.last?.leg && !k.ai.holding && m.lastTouch===k && ball.vel.length()<13,
        'Попадание в бутсу на выходе '+s,{foot,ball:b,hit:k.gk.last});
      start(4);
      for(let i=0;i<52;i++)carry(5.55);
      strike(24,0);
      let late=false;
      for(let i=0;i<24 && !ball.goalScored;i++) {
        step();
        late ||= k.diveT>0;
      }
      ok(!late && !k.gk.last && ball.goalScored,'Между ног, без броска за спиной '+s,{late,b,hit:k.gk.last});
      for(const wing of [-1,1]) {
        start();
        for(let i=0;i<94;i++)carry(3,wing*8);
        ok(pos.z*wing>2.45 && (pos.x-gx)*s>0 && k.downT<=0,'Ближняя штанга '+s+' / '+wing,pos);
      }

      // Вблизи корпуса часть вратарей успевает отбить стоя, особенно в дождь.
      // На «Профессионале» даже удар в 1,32 м от центра берут стоя.
      // Второй удар должен проверять бросок и подъём на всех уровнях.
      for(const offset of [1.13,1.60]) {
        start(1.48);
        matchRandom.next=sequence(13);
        b.set(gx+s*10.5,C.ball.radius,0);
        strike(27,offset*27/10.5);
        let prev=null, maxHead=0, maxWrist=0, maxFoot=0;
        let hit=false, dived=false, up=false, after=0;
        for(let i=0;i<86;i++) {
          const angle=k.rot;
          step();
          dived ||= k.diveT>0;
          // После отбоя в стойке уже идёт обычный бег за мячом.
          if(i<32 && (!hit || dived)) {
            const now=[joint(k.steps.head),...k.steps.limbs.map(l=>joint(l.hand)),
              ...k.steps.limbs.map(l=>joint(l.foot))];
            if(prev) {
              maxHead=Math.max(maxHead,now[0].distanceTo(prev[0]));
              maxWrist=Math.max(maxWrist,now[1].distanceTo(prev[1]),now[2].distanceTo(prev[2]));
              maxFoot=Math.max(maxFoot,now[3].distanceTo(prev[3]),now[4].distanceTo(prev[4]));
            }
            prev=now;
          }
          if(hit && k.downT<=0 && k.diveT<=0) {
            up=true;
            const yaw=k.rot-angle;
            after=Math.max(after,Math.abs(Math.atan2(Math.sin(yaw),Math.cos(yaw))));
          }
          hit ||= m.lastTouch===k;
        }
        ok(hit && (offset===1.13 || dived) && maxHead<.24 && maxWrist<.33 && maxFoot<.21,
          'Низом '+offset+' / '+s,{hit,dived,maxHead,maxWrist,maxFoot});
        const turn=dived ? C.ai.keeper.pose.dive.turn : C.player.turnMax;
        ok(up && k.downT<=0 && k.diveT<=0 && after<=turn*dt+.001,
          'Доворот к отскоку '+offset+' / '+s,{dived,after});
      }

      // Направление лица берём по кости. Ближний из двух ударов
      // на «Профессионале» позволяет проверить подхват второй рукой.
      for(const offset of [1.95,2.2]) {
        start(1.48);
        matchRandom.next=sequence(64);
        const time=(16-1.85)/23;
        b.set(gx+s*16,C.ball.radius,0);
        strike(23,offset*23/16);
        ball.vel.y=(1.96-C.ball.radius)/time-time*C.ball.gravity*.57;
        let focus, farHand, prev, peak=0;
        for(let i=0;i<70;i++) {
          if(k.ai.holding)m.updateKeeperHold(k,dt);
          else updateKeeper(k,dt,ball);
          const dive=k.steps.keeper.dive;
          if(dive) {
            const wrist=joint(k.steps.limbs.find(l=>l.side!==dive.side).hand);
            if(prev)peak=Math.max(peak,wrist.distanceTo(prev));
            prev=wrist;
            if(focus==null && ball.flightContact && !ball.flightContact.played) {
              const head=joint(k.steps.head);
              focus=k.steps.head.getWorldDirection(b.clone()).dot(b.clone().sub(head).normalize());
              farHand=wrist.distanceTo(head);
            }
          }
          ball.update(dt);goals.update(dt,m.allPlayers);
          if(focus!=null && (!k.ai.holding || k.ai.holdAge>=C.ai.keeper.pose.absorb))break;
        }
        ok(focus>.36 && farHand>.32 && peak<.22,'Видит мяч в верхнем броске '+offset+' / '+s,
          {focus,farHand,peak});
        if(k.ai.holding) {
          const gap=Math.max(...k.steps.limbs.map(l=>joint(l.hand).distanceTo(b)));
          ok(gap<.23,'Подхватил второй рукой '+offset+' / '+s,{gap});
        }
      }

      start();
      matchRandom.next=sequence(s===1 ? 1273 : 1393);
      b.set(gx+s*8,C.ball.radius,11);
      const home=keeperArc(team,b,1.2);
      k.reset(home.x,home.z,Math.atan2(b.x-home.x,b.z-home.z));
      mate.reset(gx+s*7.75,11.24,0);
      for(let i=0;i<28;i++)carry(8,11);
      const length=Math.hypot(8,8), flight=(length-1.25)/23;
      strike(23*8/length,-23*8/length);
      ball.vel.y=(1.52-C.ball.radius)/flight-flight*C.ball.gravity*.57;
      let turn=0, dive=false;
      for(let i=0;i<48 && !k.gk.last;i++) {
        const before=k.rot;
        step();
        const delta=k.rot-before;
        turn=Math.max(turn,Math.abs(Math.atan2(Math.sin(delta),Math.cos(delta))));
        dive ||= k.diveT>0;
      }
      ok(dive && k.gk.last && turn<=C.player.turnMax*dt+.001,
        'Без рывка корпуса при ударе сбоку '+s,{dive,turn,last:k.gk.last});

      // Одинаковый прокат в двух метрах по разные стороны линии штрафной.
      for(const outside of [false,true]) {
        const d=outside ? 18.5 : 14.5;
        start(d);
        m.toucher=null;m.kickedBy=f;
        b.set(gx+s*(d+1.6),C.ball.radius,0);ball.vel.x=-5*s;
        let reached=false;
        for(let i=0;i<30 && !k.gk?.last;i++) {
          step();
          reached ||= k.steps.keeper.gather>.1;
        }
        if(outside)ok(!reached && !k.ai.holding && k.gk.last?.outcome==='clear' &&
          m.kickedBy===k && ball.vel.x*s>0,'Вынос за штрафной '+s,{reached,last:k.gk.last});
        else ok(k.ai.holding && k.gk.last?.outcome==='catch','Ловля в штрафной '+s,k.gk.last);
      }

      for (const delivery of ['throw','change','lob','clear']) {
        start(4);
        m.contact(k);m.toucher=k;
        k.ai.holding=true;k.ai.holdAge=0;
        b.set(gx+4.4*s,1,0);
        mate.reset(gx+s*15,7,s*Math.PI/2);
        const wide=team.players[6];
        if(delivery==='lob' || delivery==='clear')f.reset(gx+s*14,7,0);
        if(delivery==='lob')wide.reset(gx+s*29,-9,0);
        let act,elbow,gap=0,jump=0,frames=0;
        const scan=C.ai.keeper.outlet.scan/k.ability.vision*(k.ability.traits.launch ? .8 : 1);
        for(let i=0;i<190 && k.ai.holding;i++) {
          if(delivery==='change' && k.ai.holdAge>scan+dt && !act) {
            f.reset(gx+s*14,7,0);
            wide.reset(gx+s*15,-6,0);
          }
          step();
          if(k.ai.act)act=k.ai.act;
          if(k.ai.act?.type==='throw') {
            const now=joint(k.steps.limbs[1].fore);
            if(elbow)jump=Math.max(jump,now.distanceTo(elbow));
            elbow=now;
            near.position.copy(b);
            near.position.y++;
            ball.forCamera(near,900);
            gap=Math.max(gap,Math.abs(gloveClearance(k.gloves[1],ball)-C.ball.closeRadius));
            frames++;
          }
        }
        const sent=!k.ai.holding && ball.vel.x*s>0;
        if(delivery==='lob') {
          const target=team.receiveTarget, q=wide.group.position;
          ok(sent && act?.type==='punt' && act.pass?.lob && team.receiver===wide &&
            target && Math.hypot(q.x-target.x,q.z-target.z)<1.1,
            'Перебросил прессинг на край '+s,{type:act?.type,q,target});
        } else if(delivery==='clear') {
          ok(sent && act?.type==='punt' && !act.pass,'Под опекой выбил '+s,act?.type);
        } else {
          const changed=delivery==='change', to=changed ? wide : mate;
          ok(sent && act?.type==='throw' && act.pass?.mate===to && team.receiver===to,
            (changed ? 'Заметил опеку до замаха ' : 'Открытому бросил ')+s,act?.type);
          ok(frames>=18 && gap<.032 && jump<.18,'Кисть и локоть при броске '+delivery+' '+s,
            {frames,gap,jump});
        }
      }

      // На 18,5 м у одних вратарей ещё хватает дальности броска рукой,
      // другие перебрасывают мяч ногой. Проверяем выбор и первое касание.
      for(const metres of [12,18.5]) {
        m.kickoff(0);
        start(3);
        m.contact(k);m.toucher=k;k.ai.holding=true;k.ai.holdAge=0;
        b.set(gx+3.45*s,1.05,0);
        mate.reset(gx+s*(3+metres*Math.cos(.7)),metres*Math.sin(.7),-s*Math.PI/2);
        const byHand=metres<=C.ai.keeper.outlet.max*k.ability.vision;
        let order;
        for(let i=0;i<180 && k.ai.holding;i++) {
          step();
          if(k.ai.act)order=k.ai.act;
        }
        for(let i=0;i<105 && m.lastTouch===k && m.state==='play';i++) {
          m.update(dt);ball.update(dt);goals.update(dt,m.allPlayers);
        }
        const mode=byHand ? 'throw' : 'punt';
        ok(order?.type===mode && order.pass?.mate===mate && m.lastTouch===mate,
          'Защитник принял мяч с '+metres+' м '+s,{mode,kind:order?.type,last:m.lastTouch?.name});
      }
    }
    return checks;
  } finally {
    matchRandom.next=save;
    goals.reset();ball.reset();m.chooseTeam(human);m.kickoff(0);
  }
}

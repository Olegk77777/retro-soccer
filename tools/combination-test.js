// Новая вкладка на обложке после «Матч готов». Передача, решение
// партнёра и перехват проходят через рабочий игровой шаг.
import {matchRandom,sequence} from '../src/match-random.js';

import {crossFlight} from '../src/ai/loft.js';

export function checkCombinations({match:m,input,ball,goals,CONFIG:C}) {
  if(m.state!=='intro' || !m.teams[0].players[9].steps)throw Error('Нужна загруженная обложка');
  const dt=1/60, b=ball.mesh.position, touch=input.touch;
  const old=matchRandom.next, human=m.teams.indexOf(m.humanTeam), blocked=input.suspended;
  const pads=Object.getOwnPropertyDescriptor(navigator,'getGamepads');
  const pad={connected:true,axes:[0,0],buttons:Array.from({length:17},()=>({pressed:false,value:0}))};
  const key=(code,down)=>window.dispatchEvent(new KeyboardEvent(down?'keydown':'keyup',{code}));
  const buttons=(...ids)=>pad.buttons.forEach((q,i)=>{q.pressed=ids.includes(i);q.value=Number(q.pressed)});
  const tick=()=>{input.update(dt);m.update(dt);ball.update(dt);goals.update(dt,m.allPlayers)};
  const event=(x,y)=>({pointerId:7,clientX:x,clientY:y,timeStamp:1});
  const btn=(name,x,y)=>({el:touch.buttons.find(q=>q.dataset.attack===name),x,y,r:40});
  const results={}, errors=[];
  function check(name,row,ok) {
    results[name]=row;
    if(!ok)errors.push(name+' '+JSON.stringify(row));
  }
  function setup(id,ai=false) {
    buttons();pad.axes=[0,0];
    matchRandom.next=sequence(38);
    m.chooseTeam(ai?-1:id);m.kickoff(0);goals.reset();
    Object.assign(m,{state:'play',opening:6,introCam:null,clock:30,stoppage:0,score:[0,0]});
    const t=m.teams[id],s=t.side,opp=m.otherTeam(t);
    const a=t.players[7],via=t.players[9],c=t.players[10];
    for(const [i,p] of m.allPlayers.entries())p.reset(s*(-31-i*.7),22*s,0);
    opp.keeper.reset(s*50,0,-s*Math.PI/2);
    opp.players[1].reset(s*34,12*s,0);
    opp.players[2].reset(s*30,-12*s,0);
    a.reset(4*s,0,s*Math.PI/2);
    via.reset(15*s,0,s*Math.PI/2);
    b.set(4.48*s,C.ball.radius,0);
    ball.vel.set(0,0,0);ball.spin=0;
    if(!ai)m.setControlled(a,.6);
    m.contact(a);m.toucher=a;a.isToucher=a.keptTouch=true;
    Object.assign(t,{attacking:true,line:34,lineAge:0,decoy:null,_runCheckTimer:1});
    touch.sync('play','attack');
    input.update(dt);
    return {t,s,a,via,c,opp};
  }
  function slide(name,dx,dy,cancel=false) {
    const action=btn(name,850,400),sprint=btn('sprint',744,485);
    touch.hand={id:7,buttons:[action,sprint],size:80};
    touch.startAction(sprint,event(744,485));
    touch.move(event(830,422));touch.move(event(850,400));
    touch.move(event(850+dx,400+dy));
    touch.up(event(850+dx,400+dy),cancel);
  }
  try {
    input.suspended=false;
    Object.defineProperty(navigator,'getGamepads',{configurable:true,value:()=>[pad]});
    for(const id of [0,1]) {
      for(const mode of ['keys','pad','slide','cancel','pause'])for(const kind of ['run','short']) {
        const {a,via,s,t}=setup(id);
        const before=m.stats.pass[id],start=via.group.position.x;
        if(mode==='keys' || mode==='pause')key('KeyR',true);
        if(mode==='pad')buttons(5);
        if(mode==='slide' || mode==='cancel')slide('through',kind==='run'?-55:0,kind==='run'?0:55,mode==='cancel');
        else {
          if(mode==='pause')input.clear();
          for(let n=0;n<(kind==='run'?2:19);n++)tick();
          key('KeyR',false);buttons();
        }
        let signals=0,r;
        for(let n=0;n<26;n++){
          tick();
          if(t.request && t.request!==r){signals++;r=t.request;}
        }
        const travel=(via.group.position.x-start)*s;
        const still=m.controlled===a && !t.receiver && m.stats.pass[id]===before && !m.kickedBy;
        const valid=mode==='pause' || mode==='cancel' ? !r :
          signals===1 && r?.p===via && r.kind===kind && (kind==='run' ? travel>0.7 : travel<-.7);
        check([id,mode,kind].join('-'),{signals,kind:r?.kind,who:r?.p.number,travel,still},valid && still);
      }
      // Даже если у другого партнёра на противоположном фланге
      // больше пространства, без стика сохраняем выбранное направление.
      for(const kind of ['run','short'])for(const redirect of [false,true]) {
        const {a,via,c,t,s}=setup(id);
        c.reset(8*s,-14*s,s*Math.PI/2);
        key(s>0?'ArrowRight':'ArrowLeft',true);key('KeyR',true);
        for(let n=0;n<(kind==='run'?2:18);n++)tick();
        key('KeyR',false);key(s>0?'ArrowRight':'ArrowLeft',false);
        for(let n=0;n<30;n++)tick();
        const asked=t.request?.p===via;
        const dir=s>0?'ArrowUp':'ArrowDown';
        if(redirect)key(dir,true);
        const type=kind==='run'?'KeyW':'KeyS';
        key(type,true);
        for(let n=0;n<13;n++)tick();
        const preview=m.passTarget();
        key(type,false);key(dir,false);
        tick();
        const target=redirect?c:via;
        const sent=m.kickedBy===a && t.receiver===target && !t.request;
        check([id,kind,redirect?'redirect':'keep'].join('-'),{asked,preview:preview?.number,sent,
          intended:target.number,chose:t.receiver?.number},asked && sent && preview===target);
      }
      for(const mode of ['early','late','pad','slide']) {
        const {t,a,via,s}=setup(id);
        via.reset(9*s,7*s,-s*Math.PI/2);
        const base=m.stats.wallOk[id];
        if(mode==='slide')slide('through',54,0);
        else if(mode==='pad')buttons(0);
        else {if(mode==='early')key('KeyQ',true);key('KeyS',true);}
        let sent=false,got=false,returned=false,switched=false,started=false,auto=false;
        for(let n=0;n<150;n++) {
          if(n===2) {
            if(mode==='late')key('KeyQ',true);
            if(mode==='pad')buttons(0,4);
          }
          if(n===4){key('KeyQ',false);if(mode==='pad')buttons(0);}
          if(n===7){key('KeyS',false);buttons();}
          if(got && !started) {
            auto=!!m.kickedBy;
            key('KeyW',true);started=true;
          }else if(started)key('KeyW',false);
          tick();
          if(!sent && m.kickedBy===a) {
            sent=t.receiver===via;
            switched=m.controlled===via && t.runner===a && !!t.link?.manual;
          }
          if(sent && m.lastTouch===via)got=true;
          if(got && m.kickedBy===via && t.receiver===a)returned=true;
          if(returned && m.lastTouch===a)break;
        }
        const ok=m.stats.wallOk[id]-base;
        check([id,mode,'wall'].join('-'),{sent,switched,got,auto,returned,ok},
          sent && switched && got && !auto && returned && ok===1);
      }
      // У лицевой сохраняем свободного игрока под прострел. Реальный
      // опекун, напротив, даёт смысл рывку в сторону от подключения.
      for(const wing of [-1,1])for(const state of ['far','near','marked']) {
        const {t,s,a,via,opp}=setup(id,true),z=wing*s;
        a.reset(48*s,16*z,z>0?Math.PI:0);
        via.reset(40*s,2*z,s*Math.PI/2);
        b.set(48*s,C.ball.radius,15.54*z);
        const fb=t.fullbacks[wing<0?0:1];
        fb.reset((state==='far'?-10:41)*s,18*z,s*Math.PI/2);
        const marker=opp.players[3];
        if(state==='marked')marker.reset(39*s,3*z,0);
        t.tryOverlap();
        t.tryDecoy(ball);
        const joined=t.overlapper===fb,draw=t.decoy===via;
        if(state==='marked') {
          marker.reset(24*s,13*z,0);
          t.update(dt,ball);
        }
        t.updateBoxRuns(ball);
        const stranded=[...t.boxRuns.keys()].some(p=>p.group.position.x*s<0);
        check([id,wing,'join',state].join('-'),{joined,draw,stranded,free:t.decoy!==via},
          joined===(state!=='far') && draw===(state==='marked') && !stranded && t.decoy!==via);
      }
      for(const wing of [-1,1])for(const closed of [false,true]) {
        const {t,s,a,via,opp}=setup(id,true);
        const z=wing*s;
        a.reset(48*s,16*z,z>0?Math.PI:0);
        via.reset(40*s,2*z,s*Math.PI/2);
        b.set(48*s,C.ball.radius,15.54*z);
        if(closed)opp.players[3].reset(44*s,9*z,0);
        a.ai.onBall=true;a.ai.decideCd=0;
        const base=m.stats.cutback[id],ok=m.stats.cutbackOk[id];
        tick();
        const played=m.stats.cutback[id]-base,target=t.receiver===via;
        if(played)for(let n=0;n<100 && m.lastTouch!==via;n++)tick();
        const got=m.stats.cutbackOk[id]-ok;
        check([id,wing,closed?'marked':'cutback'].join('-'),{played,target,got},
          closed ? !played && !got : played===1 && target && got===1);
      }
      for(const edge of [-1,1]) {
        const {a,s,opp}=setup(id,true);
        opp.attacking=false;opp.wingRead=0;opp.wingSeen=false;opp.plan='auto';
        const mid=opp.fieldPlayers.find(p=>!p.inDefence);
        const entry=()=>{b.set(18*s,C.ball.radius,edge*19);m.contact(a)};
        const shift=()=>{b.set(0,C.ball.radius,0);return opp.homeTarget(mid,ball).z};
        const base=shift();
        for(let i=0;i<12;i++)entry();
        const once=shift()-base;
        for(let i=0;i<2;i++){m.contact(mid);entry();}
        const repeated=edge*(shift()-base);
        m.contact(mid);b.set(18*s,C.ball.radius,-edge*19);m.contact(a);
        const reset=shift()-base;
        m.clock=0;m.kickoff(0);
        check([id,edge,'flank'].join('-'),{once,repeated,reset,read:opp.wingRead},
          !once && repeated>1.5 && !reset && !opp.wingRead);
      }
      for(const wing of [-1,1]) {
        const {a,s,via,opp,t}=setup(id,true);
        a.reset(-8*s,18*wing,wing>0?Math.PI:0);
        b.set(-8*s,C.ball.radius,17.56*wing);
        via.reset(3*s,-22*wing,wing>0?0:Math.PI);
        opp.players[4].reset(-5*s,0,0);
        opp.players[5].reset(-6*s,15*wing,0);
        for(const p of t.players)if(p!==via && p!==a)p.reset(-49*s,25*wing,0);
        for(const p of opp.players)if(!p.isKeeper && p!==opp.players[4] && p!==opp.players[5])
          p.reset(36*s,25*wing,0);
        t.lastPasser=null;
        a.ai.decideCd=0;a.ai.onBall=true;
        const base=m.stats.diagonalOk[id],sent=m.stats.diagonal[id];
        tick();
        const played=m.stats.diagonal[id]-sent, address=t.receiver===via;
        let peak=b.y;
        for(let n=0;played && n<155 && m.lastTouch===a;n++){tick();peak=Math.max(peak,b.y);}
        const got=m.stats.diagonalOk[id]-base;
        check([id,wing,'switch'].join('-'),{played,address,got,peak,who:m.lastTouch?.number},
          played===1 && address && peak>C.player.lob.clear && got===1 && m.lastTouch===via);
      }
      for(const deep of [false,true])for(const distance of [11,15,20,25,30,35,40,44]) {
        const {s}=setup(id,true);
        ball.reset();
        b.set((deep?46:37)*s,C.ball.radius,27*s);
        const target={x:b.x,z:b.z-distance*s};
        const f=crossFlight(b,target,s);
        ball.strike(f.dir,f.power,f.lift);
        let error=null;
        for(let i=0;i<180;i++) {
          const x=b.x,y=b.y,z=b.z;
          ball.update(dt);
          if(y>=f.height && b.y<f.height) {
            const k=(y-f.height)/(y-b.y);
            error=Math.hypot(x+k*(b.x-x)-target.x,z+k*(b.z-z)-target.z);
            break;
          }
        }
        check([id,deep?'low':'air',distance].join('-'),{error},error!==null && error<.03);
      }
      for(const blocked of [false,true]) {
        const {t,a,via,c,s,opp}=setup(id,true);
        a.reset(4*s,-8*s,s*Math.PI/2);a.isToucher=a.keptTouch=false;
        via.reset(11*s,0,s*Math.PI/2);
        c.reset(17*s,8*s,s*Math.PI/2);c.vel.x=3*s;
        opp.players[4].reset(13*s,-2*s,0);
        t.runner=c;t.runnerTarget={x:26*s,z:8*s};t.runnerTimer=2;
        t.commitPass({mate:via,target:{x:11*s,z:0},kind:'feet',flight:.72},a);
        const planned=t.link?.runner===c;
        if(blocked)opp.players[3].reset(15*s,4*s,0);
        b.set(10.55*s,C.ball.radius,-.45*s);ball.vel.set(7*s,0,7*s);
        m.kickedBy=a;
        const base=m.stats.firstPass[id],ok=m.stats.thirdOk[id],accurate=m.stats.firstOk[id];
        tick();
        const now=m.stats.firstPass[id]-base, target=t.receiver===c;
        if(!blocked)for(let n=0;n<90 && m.lastTouch!==c;n++)tick();
        const received=m.stats.thirdOk[id]-ok,first=m.stats.firstOk[id]-accurate;
        check(id+(blocked?'-closed':'-open'),{planned,now,target,received,first},
          planned && first===received && (blocked ? !now && !target && !received : now===1 && target && received===1));
      }
    }
  } finally {
    if(pads)Object.defineProperty(navigator,'getGamepads',pads);
    else delete navigator.getGamepads;
    input.clear();input.suspended=blocked;matchRandom.next=old;m.chooseTeam(human);m.kickoff(0);
  }
  if(errors.length)throw Error(errors.join('\n'));
  return results;
}

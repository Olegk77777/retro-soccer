// Свежая вкладка на обложке. Играем через обычный ввод и измеряем кости после смесителя.
import { Quaternion, Vector3 } from 'three';
import { FrameBlend } from '../src/frame-blend.js';
import { loftPower } from '../src/ai/steering.js';
import { matchRandom, sequence } from '../src/match-random.js';

// У рига развёрнута ось Y костей ноги. Отделяем поворот к цели от
// скручивания бедра, иначе высокий подъём ноги сам выглядит как выворот.
const flip=new Quaternion(0,0,1,0), down=new Vector3(0,-1,0);
const degrees=w=>2*Math.acos(Math.min(1,Math.abs(w)))*180/Math.PI;
function measureLeg(leg,limits) {
  const hip=leg.upper.quaternion.clone().multiply(flip);
  const swing=new Quaternion().setFromUnitVectors(down,down.clone().applyQuaternion(hip));
  const twist=swing.invert().multiply(hip);
  const ankle=flip.clone().multiply(leg.foot.quaternion).multiply(leg.flat.clone().invert());
  const knee=leg.lower.quaternion;
  limits.twist=Math.max(limits.twist,degrees(twist.w));
  limits.ankle=Math.max(limits.ankle,degrees(ankle.w));
  limits.offAxis=Math.max(limits.offAxis,degrees(Math.hypot(knee.x,knee.w)));
}

export function checkMoves({match:m, ball, goals, input, CONFIG:C}) {
  const home=m.teams[0], p=home.players[9], dt=1/60, bp=ball.mesh.position;
  if (m.state!=='intro' || !p.steps) throw Error('Нужна свежая вкладка с загруженной моделью');
  // Форму дня закрепляем. На второй день мяч после удара левой отскакивает
  // назад, пока УДАР ещё держат: второго замаха быть не должно.
  m.drawDay(2);
  const view=new FrameBlend(m);
  const old=matchRandom.next, suspended=input.suspended, errors=[], rows={};
  const at=o=>o.getWorldPosition(new Vector3());
  const keys={r:'ArrowRight',u:'ArrowUp',d:'ArrowDown',l:'ArrowLeft',c:'ShiftLeft',
    s:'KeyS',w:'KeyW',k:'KeyD'};
  const cases={
    // При новом выходе защитника тот же зазор возникает раньше.
    duel:[[28,'dc'],[29,'d'],[50,'rd'],[66,'r']],
    left:[[55,'uc'],[56,'u']],right:[[55,'dc'],[56,'d']],
    step:[[55,'c'],[56,''],[66,'rd']],spin:[[55,'lc'],[56,'l']],
    past:[[55,'rc'],[56,'r']],fake:[[44,'rck'],[56,'rc'],[57,'rd']],
    pass:[[55,'dc'],[56,'d'],[57,'ds'],[60,'d']],
    through:[[55,'uc'],[56,'u'],[57,'uw'],[60,'u']],
    shot:[[55,'c'],[56,''],[57,'k'],[61,'r']],
    redirect:[[55,'dc'],[56,'d'],[61,'u']],turnover:[[55,'c'],[56,'']],
    quickStep:[[55,'']],quickFake:[[55,'']],quickCut:[[55,'uc'],[56,'']],
    drive:[[34,'rk'],[70,'r']],tap:[[0,'k'],[6,'']],standing:[[0,'k'],[36,'']],
    airR:[[31,'k']],airL:[[31,'k']],airTap:[[65,'k'],[74,'']],
    airLow:[[1,'k']],airMiss:[[9,'k']],
  };
  // Здесь важны поза и обман. Терпеливый блок держал бы защитника вне досягаемости.
  const rhythm=C.ai.defence.rhythm, patience=rhythm.gap;
  try {
    rhythm.gap=0;
    input.suspended=false;
    // Между двумя шагами можно отпустить оба пальца в любом порядке.
    // Возврат стика раньше на целый шаг — намеренный переступ без направления.
    for (const order of ['stick','button','neutral','cancel']) {
      const pad=input.touch;
      input.clear();
      Object.assign(pad.stick,{id:1,x:0,y:-1});
      pad.hand={id:2,t:.06,lastX:200,lastY:100};
      pad.action='feint';
      const up=id=>pad.up({pointerId:id,clientX:200,clientY:100},id===2 && order==='cancel');
      if (order==='button') up(2);
      up(1);
      if (order==='neutral') pad.update(dt);
      if (order!=='button') up(2);
      input.update(dt);
      const request=input.consumeFeint();
      if ((order==='cancel' ? request : request?.aim?.z!==(order==='neutral' ? 0 : -1)) ||
          input.consumeFeint()) errors.push('стик и финт, отпускание '+order);
    }
    for (const [name,events] of Object.entries(cases)) {
      const air=name.startsWith('air'), side=name==='airL' ? -1 : 1;
      matchRandom.next=sequence(38);
      input.clear();
      m.kickoff(0);
      goals.reset();
      Object.assign(m,{state:'play',opening:5,introCam:null,clock:30,stoppage:0,score:[0,0]});
      for (const team of m.teams) for (const [i,q] of team.players.entries()) {
        q.reset(-team.side*(i ? 31+i : 50),i ? -29+i*5.6 : 0,team.side*Math.PI/2);
        if (air && team!==home) q.reset(-38,-26+5*i,-Math.PI/2);
        // Проверяем позу открытого удара. Защитники за дугой успевают
        // выбить мяч ещё во время длинного замаха.
        if (name==='drive' && team!==home && i) q.reset(44,-26+5*i,-Math.PI/2);
      }
      p.reset(air ? 42 : name==='drive' ? 22 : 14,0,Math.PI/2);
      m.setControlled(p,0);
      m.possession=home;
      bp.set(p.group.position.x+.556,C.ball.radius,0);
      ball.vel.set(0,0,0);
      m.contact(p);
      m.toucher=p;
      if (name==='pass' || name==='through') home.players[8].reset(30,-6,Math.PI/2);
      const fail=msg=>errors.push(name+' — '+msg);
      const def=m.teams[1].players[5];
      if (name==='duel') def.reset(24.5,.12,-Math.PI/2);
      const start=m.stats.shot[0], seq=ball.seq;
      let held='', kind, hit=-1, gap=Infinity, before=0, after=0, lean=0, wrist=0, high=0;
      let shown, lastBoot, approach=0, near=Infinity, prev, jerk=0, foot=0, released=false;
      let attempts=0, attempt, bite=false, tiltAtHit=0, ballAtHit=0, end=0;
      const limits={twist:0,ankle:0,offAxis:0}, turns=[];
      let extension=180;
      for (let n=-26;n<(air ? 139 : 108);n++) {
        if (!n && air) {
          // Настоящий навес с фланга, направление зеркально для другой ноги.
          const [x,z,theta,h]=name==='airLow' ? [50,10,.21,.5] :
            name==='airMiss' ? [50,16,.30,2.3] : [26.5,24,.62,1.3];
          p.reset(x===50 ? 42.5 : 42,side*.5,Math.PI/2);
          p.lastKick={foot:side>0 ? 'R' : 'L'};
          const len=Math.hypot(43.5-x,z-1.5), speed=loftPower(len,theta,h,4,45);
          bp.set(x,C.ball.radius,side*z);
          ball.vel.set((43.5-x)*speed/len,speed*Math.tan(theta),side*(1.5-z)*speed/len);
          ball.spin=ball.afterTouch=ball.strikeAge=0;
          m.toucher=m.lastTouch=m.shotBy=null;
        }
        const want=events.find(([t])=>n===t)?.[1] ?? (!n && !air ? 'r' : held);
        for (const [key,code] of Object.entries(keys)) if (want.includes(key)!==held.includes(key))
          window.dispatchEvent(new KeyboardEvent(want.includes(key) ? 'keydown' : 'keyup',{code}));
        held=want;
        if (n===56 && (name==='quickStep' || name==='quickFake')) {
          const press=(key,down)=>window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup',{code:keys[key]}));
          press('c',true);
          if (name==='quickFake') { press('k',true); press('k',false); }
          press('c',false);
        }
        if (n===60 && name==='turnover') {
          // Чужое касание сразу перед следующей подработкой.
          m.contact(def);
          m.toucher=def;
          const vel=ball.vel.clone();
          if (p.updateFeint(dt,ball,input) || p.feint || !ball.vel.equals(vel))
            fail('после отбора финт потянул мяч за собой');
          break;
        }
        if (air && p.aerialStrike) view.capture();
        input.update(dt);
        m.update(dt);
        const s=p.steps, hip=at(s.hips), neck=at(s.neck), head=at(s.head), center=p.group.position;
        const delta=neck.sub(hip), yaw=p.group.rotation.y;
        const tilt=Math.atan2(delta.x*Math.cos(yaw)-delta.z*Math.sin(yaw),delta.y)*180/Math.PI;
        if (p.aerialStrike && p.aerialStrike!==attempt) {
          attempts++;
          attempt=p.aerialStrike;
        }
        if (name==='redirect') {
          if (n===61 && !(p.feint?.go.z<-.95)) fail('новый курс не принят в этот шаг');
          if (n===65 && !(ball.vel.z<-1)) fail('второй толчок сохранил старый курс');
        }
        if (p.feint) {
          bite ||= !!def.ai?.feint;
          kind=p.feint.kind;
          if (p.feint.failed) fail('случайный срыв контрольного финта');
          const off=(head.z-center.z)*(name==='right'||name==='duel' ? 1 : -1);
          const beat=n-(events[1]?.[0]??0);
          if (beat<7) before=Math.min(before,off);
          if (beat>=7) after=Math.max(after,off);
          near=Math.min(near,...s.limbs.map(l=>at(l.toe).distanceTo(bp)));
        }
        const boot=air && at(s.limbs[side===1 ? 1 : 0].toe);
        if (air || name==='standing') {
          const facing=new Vector3(0,0,1).applyQuaternion(s.hips.quaternion).applyQuaternion(s.rootQ);
          turns[n]=Math.atan2(facing.x,facing.z)*180/Math.PI;
        }
        if (s.volley?.w>.55 || s.kick?.shot || (s.motion?.weight>.6 && !s.motion.passing))
          for (const leg of s.limbs) measureLeg(leg,limits);
        if (air && hit>=0 && n>=hit+2 && n<=hit+7)
          extension=Math.min(extension,degrees(s.limbs[side===1 ? 1 : 0].lower.quaternion.w));
        // После финта соперник успевает отобрать и отдать мяч. Учитываем только свою передачу.
        if (hit<0 && (m.stats.shot[0]>start || (n>=57 && ball.seq!==seq && m.kickedBy===p && !air))) {
          hit=n;
          gap=air ? boot.distanceTo(bp) :
            Math.min(...s.limbs.map(l=>at(l.toe).distanceTo(bp)));
          if (air && lastBoot) {
            const line=ball.vel.clone().normalize();
            approach=boot.clone().sub(lastBoot).dot(line)/dt;
          }
          tiltAtHit=side*tilt;
          ballAtHit=bp.y;
          released=!p.feint;
        }
        if (n>=0 && (hit<0 || n<hit+10)) {
          const peak=Math.max(...s.limbs.map(l=>at(l.hand).y-center.y));
          wrist=Math.max(wrist,peak);
          if (hit>=0) {
            lean=Math.max(lean,air ? side*tilt : Math.abs(tilt));
            high=Math.max(high,peak);
            foot=Math.max(foot,at(s.limbs[side===1 ? 1 : 0].toe).y-center.y);
          }
        }
        if (n>0 && prev && (n<84 || air)) jerk=Math.max(jerk,prev.distanceTo(head));
        if (hit>=0 && n===hit+23) end=Math.min(...s.limbs.map(l=>at(l.toe).y));
        prev=head;
        lastBoot=boot;
        if (!Number.isFinite(tilt+jerk)) fail('повреждена поза');
        const ev=ball.update(dt);
        if (air && n===hit && s.volley?.struck) {
          const moved=bp.clone();
          try {
            view.show(.5);
            shown=at(s.limbs[side===1 ? 1 : 0].toe).distanceTo(bp);
          } finally { view.restore(); }
          if (!bp.equals(moved)) fail('отрисовка сдвинула физический мяч');
        }
        goals.update(dt,m.allPlayers);
        if (ev==='goal') m.onGoal();
      }
      const turn=turns[hit-4];
      rows[name]={kind,hit,lean,tiltAtHit,wrist,high,foot,gap,shown,approach,before,after,near,jerk,attempts,bite,ballAtHit,end,limits,turn,extension};
      if (!(limits.twist<65 && limits.ankle<60 && limits.offAxis<7))
        fail('выворот ноги '+JSON.stringify(limits));
      if (['drive','tap','standing'].includes(name) && (hit<0 || m.stats.shot[0]!==start+1))
        fail('не состоялся удар по воротам');
      if (name==='standing' && !(Math.abs(turn)>11)) fail('опоздал разворот таза с места');
      if ((name==='airR'||name==='airL') && !(side*turn>15 && extension<42))
        fail('таз не развернулся до контакта или колено не раскрылось после удара');
      if (name==='duel' && (!bite || kind!=='croq' || after<.18)) fail('не сложилась обводка '+[kind,bite,after].join(' / '));
      if (name!=='airMiss' && jerk>.265) fail('скачок головы '+jerk.toFixed(3)+' м');
      if (name==='turnover' && kind!=='step') fail('нет финта перед отбором');
      const quick={quickStep:'step',quickFake:'fake',quickCut:'croq'}[name];
      if (quick && kind!==quick) fail('быстрый ввод дал '+kind+' вместо '+quick);
      if (quick && hit>=0) fail('после быстрого финта прошёл удар на кадре '+hit);
      if (name==='fake' && hit>=0) fail('ложный замах превратился в удар');
      if (['left','right'].includes(name)) {
        if (kind!=='croq' || before>-.10 || after<.17) fail('нет обмана и переноса веса');
        if (near>.31) fail('стопа не встретила мяч');
      }
      if (['step','fake','past','spin'].includes(name) && kind!==(name==='spin' ? 'roul' : name))
        fail('не выполнен финт');
      if (['pass','through','shot'].includes(name) && (!released || hit!==(name==='shot' ? 61 : 60)))
        fail('действие потеряно или задержано до кадра '+hit);
      if (!air) continue;
      if (attempts!==1) fail('число замахов за одно удержание '+attempts);
      if (name==='airMiss') {
        if (attempt?.styleName!=='scissor' || hit>=0) fail('промах в ножницах подменён вторым ударом');
        continue;
      }
      if (hit<0 || gap>.24 || end>.115) fail('контакт или приземление');
      if (!(shown<.213)) fail('мяч миновал бутсу между кадрами, зазор '+shown);
      if (name==='airLow') {
        if (attempt?.clipName!=='volley_drive' || ballAtHit>.76) fail('ошибка низкого удара с лёта');
        continue;
      }
      if (name!=='airTap' && approach<3) fail('стопа замерла перед ударом');
      if (hit!==105 || foot<.77) fail('замыкание не попало в заданный кадр');
      if (name!=='airTap' && (tiltAtHit<29 || high<1.65)) fail('нет наклона и взмаха');
    }
    if (rows.airTap.lean+8>rows.airR.lean) errors.push('слабый волей похож на сильный');
    if (rows.drive.high<rows.tap.high+.14) errors.push('руки не реагируют на силу удара с земли');
    // Оборванный клип не должен остаться с прежним весом в следующем розыгрыше.
    p.playOneShot('knee_r',1,0,.6);
    p.endReplayPose();
    if (p.actions.knee_r.getEffectiveWeight()>0 || p.steps.volley) errors.push('остаток позы после повтора');
    if (errors.length) throw Error(errors.join('\n'));
    return rows;
  } finally {
    rhythm.gap=patience;
    input.clear();
    input.suspended=suspended;
    matchRandom.next=old;
  }
}

// На медленной подаче замах иногда заканчивается до решения о касании.
// Клип может закончиться при отсечке хвоста или прямо в шаге микшера.
export function checkVolleyExit({match:m,ball}) {
  const p=m.teams[0].players[9], dt=1/60, acts=['knee_r','volley_drive'];
  const start=ball.seq;
  let checks=0;
  for(const clipName of acts) for(const full of [false,true]) {
    p.reset();
    const length=p.actions[clipName].getClip().duration;
    const hit=length*.56;
    p.playOneShot(clipName,1,full ? length-dt*.5 : hit, full ? null : hit-.01);
    const shot=p.aerialStrike={clipName,clipHit:hit,clipStarted:true,t:.37,hitAt:.41,styleName:'volley'};
    p.steps.startVolley(shot,-1);
    p._updateAnim(dt,0,{});
    if (p.oneShot || p.steps.volley || p.aerialStrike || ball.seq!==start)
      throw Error('После завершения клипа осталась заявка на удар '+clipName);
    p._updateAnim(dt,0,{});
    if(!p.steps.limbs.every(l=>Number.isFinite(l.toe.getWorldPosition(new Vector3()).length())))
      throw Error('Некорректная поза после промаха');
    checks++;
  }
  return {checks};
}

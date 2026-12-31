// «Трибуна». Оператор сидит напротив средней линии. За игрой следят
// поворот, наклон и объектив, положение камеры на стадионе постоянно.
import {CONFIG} from './config.js';

const {sin,cos,tan,atan,atan2,abs,hypot,sign,max,min}=Math;
const clamp=(v,lo,hi)=>max(lo,min(hi,v));
const mix=(a,b,t)=>a+(b-a)*t;
function ramp(x,lo,hi) {
  const u=clamp((x-lo)/(hi-lo),0,1);
  return u*u*(3-2*u);
}

// Критическое затухание. Сохраняем скорость доводки, первый кадр
// после склейки сразу ставим по мячу. Время реакции задаётся в секундах.
class Spring {
  speed=0;
  step(target,rate,dt) {
    if(this.value===undefined) return this.value=target;
    const diff=this.value-target;
    const travel=(this.speed+rate*diff)*dt;
    const decay=Math.exp(-rate*dt);
    this.value=target+(diff+travel)*decay;
    this.speed=(this.speed-rate*travel)*decay;
    return this.value;
  }
}

const {height,distance,lookHeight,jolt:J}=CONFIG.camera.stand;
const calm=globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
const yaw=(x,z)=>atan2(x,distance-z);
const pitch=(x,z,y)=>atan2(height-y,hypot(x,distance-z));
const goalLine=CONFIG.field.length/2;

// Минимальная половина высоты кадра на единичном расстоянии от объектива.
// Проецируем оба верхних угла створа на оси уже повёрнутой камеры.
function fitGoal(pan,tilt,side,aspect) {
  const sx=sin(pan),cx=cos(pan),sy=sin(tilt),cy=cos(tilt);
  const x=side*goalLine, y=height-CONFIG.goal.height;
  let span=0;
  for(let post=-1;post<=1;post+=2) {
    const z=distance-post*CONFIG.goal.width/2;
    const right=x*cx-z*sx, forward=x*sx+z*cx;
    const depth=forward*cy+y*sy;
    span=max(span,abs(right)/(depth*aspect*.86),abs(forward*sy-y*cy)/(depth*.8));
  }
  return span;
}

export class StandCamera {
  pan=new Spring();
  tilt=new Spring();
  lens=new Spring();
  possession=new Spring();
  lift=new Spring();
  anticipation=new Spring();
  passPan=new Spring();
  passTilt=new Spring();
  speed=new Spring();
  penalty=new Spring();
  joy=new Spring();
  shots=null;
  holdTime=0;
  end=1;
  shake=Infinity;

  // После удара оставляем время на добивание. Ловля снимает ожидание.
  holdGoal(match,x,dt) {
    const count=match.fixture.shots.length;
    if(this.shots!==null && count>this.shots) {
      this.holdTime=1.9;
      this.end=sign(x)||match.possession.side;
    }
    this.shots=count;
    if(match.state==='goalpause')this.holdTime=1.3;
    if(match.toucher?.isKeeper)this.holdTime=min(.45,this.holdTime);
    this.holdTime=max(0,this.holdTime-dt);
    return ramp(this.holdTime,0,.65)*ramp(this.end*x,15,27);
  }

  // Оператор вздрагивает от штанги и пушечного удара. Угол в радианах ложится
  // поверх готового кадра, поэтому доводка камеры за ним не гонится.
  jolt(ball,shot,dt) {
    const v=ball.vel, struck=ball.seq!==this.struck, framed=ball.frameImpact!==this.framed;
    if(this.struck!==undefined && !calm?.matches &&
       (framed && ball.frameImpact || struck && shot && hypot(v.x,v.y,v.z)>J.speed))this.shake=0;
    else this.shake+=dt;
    this.struck=ball.seq;
    this.framed=ball.frameImpact;
    return this.shake<1 ? J.angle*Math.exp(-this.shake/J.fade)*cos(this.shake*J.rate) : 0;
  }

  frame(match,aspect,dt,pos,want) {
    const team=match.possession;
    const {x,y,z}=match.ball.mesh.position;
    const {x:vx,z:vz}=match.ball.vel;
    const range=hypot(x,distance-z,height-1.2);
    const scale=clamp(aspect/(16/9),.45,1), narrow=1-ramp(aspect,.62,1.64);
    const hold=this.holdGoal(match,x,dt);
    const flow=this.possession.step(team.side,3.2,dt);
    const speed=this.speed.step(hypot(vx,vz),7,dt);
    const ballYaw=yaw(x,z), ballPitch=pitch(x,z,1.2);
    const goal=sign(x)||team.side;
    const goalYaw=yaw(goal*goalLine,0), goalPitch=pitch(goal*goalLine,0,1.4);

    // Смотрим в сторону адресата, только когда мяч уже летит к нему.
    const dest=team.receiver && team.receiveTimer>0 && team.receiveTarget;
    const tx=dest?dest.x:x, tz=dest?dest.z:z;
    const dx=tx-x,dz=tz-z, length=hypot(dx,dz);
    const ahead=(dx*vx+dz*vz)/max(1,length*hypot(vx,vz));
    const flying=ramp(length,6,23)*ramp(ahead,.15,.72);
    const passYaw=this.passPan.step(clamp(yaw(tx,tz)-ballYaw,-.38,.38)*flying,10,dt);
    const passPitch=this.passTilt.step(clamp(pitch(tx,tz,1.3)-ballPitch,-.25,.25)*flying,9,dt);
    const open=this.anticipation.step(max(flying,ramp(speed,9,21)),5,dt);
    const high=this.lift.step(clamp(y-1,0,5),6,dt);

    // Оставляем пространство перед атакой. Ближе к штрафной сдвигаем
    // ворота во внешнюю треть кадра, сохраняя игрока на подборе.
    const nearBox=ramp(abs(x),14,37)*(1-.44*ramp(abs(z),16,32));
    const closing=this.penalty.step(max(nearBox,ramp(goal*x,13,26)*hold),7,dt);
    const space=mix(.061,.088,ramp(speed,3,12))*scale;
    let target=ballYaw+flow*space+.43*passYaw*scale;
    const direction=clamp((goalYaw-ballYaw)*.45,-.202*scale,.202*scale);
    target=mix(target,ballYaw+direction-.023*goal,closing);
    const frameGoal=ramp(abs(x),22,43)*(1-.9*ramp(abs(z),13,31));
    target=mix(target,goalYaw-goal*.141*scale,frameGoal*.94);
    const air=high/range*.34;
    let level=ballPitch-ramp(z,4,29)*.076+ramp(-z,8,31)*.033+.39*passPitch-air;
    level=mix(level,mix(ballPitch,goalPitch,.34)-air,closing*.88);
    level=mix(level,goalPitch+.036-air*.55,frameGoal*.70);

    // На вертикальном экране меньше запаса по краям. Опережаем
    // быстрое движение по горизонтали и чуть раньше доворачиваем.
    const follow=ramp(speed,7,24);
    const depth=distance-z;
    const angularSpeed=(vx*depth+x*vz)/(x*x+depth*depth);
    target+=narrow*clamp(angularSpeed*.09,-.048,.048);
    const pan=this.pan.step(target,5.8+1.65*follow+narrow*(2.4+2*follow),dt);
    const tilt=this.tilt.step(level,5.1+1.8*follow,dt);

    // Раскрываем план на переводе и у ближней бровки. На дальней
    // приближаем игру оптически. Объектив раскрывается быстрее, чем сужается.
    // Мяч в сетке: оператор рывком подтягивает план к воротам и автору,
    // с этого же кадра начинается забег празднования.
    const joy=this.joy.step(match.state==='goalpause'?1:0,6.5,dt);
    const half=(13.85+1.28*open-.54*closing-.82*hold-.72*frameGoal)*(1-.24*joy)*Math.pow(range/68,.26);
    let span=clamp(half/range,.128,.297);
    if(nearBox>.08 || hold>.01) {
      const limit=span*mix(1.16,2.6,1-narrow);
      span=mix(span,clamp(fitGoal(pan,tilt,goal,aspect),span,limit),max(nearBox,hold)*scale);
    }
    span/=Math.pow(scale,.29);
    const lens=this.lens.step(span,span>this.lens.value?4.2:3.2,dt);

    // Мягкий предел у края кадра на перехвате или резкой смене фланга.
    const radius=atan(lens*aspect), turn=abs(pan-ballYaw)/radius;
    const angle=turn<.54?pan:ballYaw+sign(pan-ballYaw)*radius*(.54+.17*Math.tanh((turn-.54)/.17));
    const focus=clamp((height-lookHeight)/tan(tilt),28,125);
    pos.set(0,height,distance);
    const jolt=this.jolt(match.ball,match.shotBy,dt);
    want.set(focus*sin(angle),lookHeight+jolt*focus/(cos(tilt)*cos(tilt)),distance-focus*cos(angle));
    return atan(lens)*360/Math.PI;
  }
}

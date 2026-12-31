import { legalDepth } from './line.js';
import { updateCloth } from './cloth.js';
import { pointArm } from './gestures.js';
import { LineFlags } from './line-flags.js';
// Судьи следят за игрой. Решение остаётся за Match, жест показывает его
// с точки зрения арбитра на поле и записывается вместе с остальными костями.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { Player } from './player.js';

// Судью показывают крупно, с карточкой в руке. Без портрета лицо у него
// рисованное и рядом с игроками кукольное. Последний выходит с табло замен.
const LOOKS=[
  {face:'p12',skin:'#c49b7c',hair:'thin',hairColor:'#2b2420',iris:'#5a4a38',head:{wide:.10,long:-.42,jaw:.31,profile:-.24,cheek:.42,chin:-.12,lids:[.16,.19]}},
  {face:'p18',skin:'#b98a63',hair:'short',hairColor:'#1f1712',iris:'#4c3524',head:{wide:.44,long:-.61,jaw:.12,profile:.18,cheek:-.27,chin:.35,lids:[.09,.12]}},
  {face:'p22',skin:'#c8a184',hair:'short',hairColor:'#5a4632',iris:'#64716f',head:{wide:-.22,long:-.28,jaw:-.35,profile:.33,cheek:.15,chin:.08,lids:[.05,.03]}},
  {face:'p08',skin:'#b0845c',hair:'thin',hairColor:'#241812',iris:'#54402a',head:{wide:.31,long:-.55,jaw:.44,profile:.07,cheek:.38,chin:.21,lids:[.14,.15]}},
];

export class Official {
  constructor(scene, color, n=3) {
    this.body = new Player(scene, {kitColor:color,kitTexture:'./textures/kits/officials.png?v=arena163',look:LOOKS[n]});
    this.vel = new THREE.Vector3();
    this.target = new THREE.Vector3();
    this.face = 0;
    this.call = null;
  }

  // Поставить арбитра на точку. Тело и ЯКОРЬ ТЕНИ двигаются только вместе:
  // тень — отдельный объект в общем InstancedMesh (src/atmosphere.js), и если
  // тело переставить руками, тень останется там, где была (грабля 27.07.2026).
  place(x, z) {
    this.body.group.position.set(x, 0, z);
    this.body.shadow.position.x = x;
    this.body.shadow.position.z = z;
  }

  // Простое steering: разгон к желаемой скорости, поворот корпуса на мяч.
  // Анимацию выбираем сами (Player.update завязан на ввод и мяч).
  step(dt, speed, lookAt) {
    const p = this.body.group.position;
    const dx = this.target.x - p.x;
    const dz = this.target.z - p.z;
    const dist = Math.hypot(dx, dz);
    // У цели притормаживаем — иначе арбитр дрожит вокруг точки
    const want = dist > 0.35 ? Math.min(speed, dist * 2.2) : 0;
    const wx = dist > 0.001 ? (dx / dist) * want : 0;
    const wz = dist > 0.001 ? (dz / dist) * want : 0;
    const k = Math.min(1, CONFIG.officials.accel * dt);
    this.vel.x += (wx - this.vel.x) * k;
    this.vel.z += (wz - this.vel.z) * k;
    p.x += this.vel.x * dt;
    p.z += this.vel.z * dt;

    // Корпус развёрнут на мяч, как у настоящего арбитра
    let want2 = Math.atan2(lookAt.x - p.x, lookAt.z - p.z);
    const call=this.call;
    if(call) {
      if(this.side) {
        // Боковой обращён на поле. На ауте поворачивается в сторону вброса.
        want2=Math.atan2(call.type==='throwin' ? 1.65*call.dir : 0,-this.side);
      } else if(call.type!=='penalty' && call.type!=='offside') {
        want2=Math.atan2(call.dir,Math.cos(want2)*.8);
      }
    }
    let diff = want2 - this.face;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    this.face += diff * Math.min(1, 8 * dt);
    this.body.group.rotation.y = this.face;

    this.body.shadow.position.x = p.x;
    this.body.shadow.position.z = p.z;
    this._animate(dt);
  }

  // Ноги арбитра ведёт тот же смеситель ступеней, что и у игроков
  // (Player.updateLoco): вперёд — ходьба/бег/спринт по скорости, вбок —
  // приставные шаги (лайнсмен вдоль бровки бегает именно так), назад — спиной.
  // Раньше здесь лежала СВОЯ копия старой логики с делителем 4.0 — она жила
  // отдельной жизнью и повторяла все те же ошибки темпа. Теперь общий код:
  // достаточно синхронизировать скорость и разворот с телом.
  _animate(dt,booking=null) {
    const b = this.body;
    if (!b.mixer) return;
    b.vel.copy(this.vel);
    b.rot = this.face;
    const speed = Math.hypot(this.vel.x, this.vel.z);
    b.updateLoco(dt, speed);
    b.mixer.update(dt);
    b.updatePose(dt, speed);
    if (booking && b.steps) booking.raise(b);
    else if (this.call && b.steps) this.signal(dt);
    if (b.hair) b.hair.update(dt);
    if (b.cloth) updateCloth(b,dt);
  }

  signal(dt) {
    const b=this.body, g=this.call, C=CONFIG.signals;
    const t=g.t+=dt;
    if(t>=C.refHold+C.refLower) {this.call=null; return;}
    const w=THREE.MathUtils.smoothstep(t,0,C.refRise)*
      (1-THREE.MathUtils.smoothstep(t,C.refHold,C.refHold+C.refLower));
    const cs=Math.cos(this.face), sn=Math.sin(this.face);
    if(this.side) {
      const leg=b.steps.limbs[1];
      let x=-.18,y=1,z=.12;
      if(g.type==='offside') {
        // Сначала стоп, затем показать ближнюю, центральную или дальнюю зону.
        const k=THREE.MathUtils.smoothstep(t,C.flagHigh,C.flagHigh+C.flagPoint);
        z+=k;
        y+=(clamp(-this.side*g.z/24,-.8,.8)-1)*k;
      } else if(g.type==='throwin') {
        x=cs*g.dir; y=.8; z=sn*g.dir;
      } else if(g.type==='corner') {
        y=-.85; z=1;
      } else if(g.type==='goalkick') {
        y=.06; z=1;
      }
      pointArm(b,leg,x,y,z,.62,.09,.47,w);
    } else if(g.type==='advantage') {
      for(const leg of b.steps.limbs) pointArm(b,leg,leg.side*.36,.28,1,.52,.17,.37,w);
    } else {
      let x=cs*g.dir, z=Math.max(.24,sn*g.dir);
      let y=g.type==='throwin' ? .38 : .05;
      if(g.type==='offside') {x=.16; y=1; z=.14;}
      if(g.type==='penalty'||g.type==='corner'||g.type==='goalkick') {
        const dx=g.x-b.group.position.x,dz=g.z-b.group.position.z;
        const d=Math.max(.001,Math.hypot(dx,dz));
        x=(dx*cs-dz*sn)/d; z=Math.max(.2,(dx*sn+dz*cs)/d);
        y=g.type==='goalkick' ? .03 : -.24;
      }
      pointArm(b,b.steps.limbs[g.hand],x,y,z,.57,.11,.49,w);
    }
    b.steps.liftShoulders();
  }
}

export class Officials {
  constructor(scene) {
    const O = CONFIG.officials;
    this.referee = new Official(scene, O.refereeColor, 0);
    this.lines = [new Official(scene, O.linesmanColor, 1), new Official(scene, O.linesmanColor, 2)];
    // Боковые стоят за противоположными бровками и отвечают каждый за свою
    // половину поля — как в настоящей бригаде
    this.lines[0].side = 1;
    this.lines[1].side = -1;
    this.flags=new LineFlags(scene,this.lines);
    this.atCentre(1);
  }

  atCentre(side) {
    this.clear();
    const F=CONFIG.field,O=CONFIG.officials;
    // После гола и перерыва судья тоже возвращается к центральному
    // кругу. На общем плане остаётся за парой нападающих.
    this.referee.place(-side*5, -11);
    this.lines[0].place(20, F.width / 2 + O.lineOffset);
    this.lines[1].place(-20, -(F.width / 2 + O.lineOffset));
    for (const a of [this.referee,...this.lines]) {
      a.vel.set(0,0,0);
      const p=a.body.group.position;
      a.target.copy(p);
      a.body.rot=a.body.group.rotation.y=a.face=Math.atan2(-p.x,-p.z);
    }
  }

  wait(dt) {
    this.referee._animate(dt);
    for (const a of this.lines) a._animate(dt);
  }

  clear() {
    this.referee.call=null;
    for(const l of this.lines) l.call=null;
  }

  signal(type,dir,x,z) {
    this.clear();
    const r=this.referee;
    const cos=Math.cos(r.face), sin=Math.sin(r.face), p=r.body.group.position;
    const side=type==='offside' ? 1 : ['corner','penalty','goalkick'].includes(type)
      ? (x-p.x)*cos-(z-p.z)*sin : dir*cos;
    r.call={type,dir,x,z,t:0,hand:side>0 ? 0 : 1};
    if(['offside','throwin','corner','goalkick'].includes(type)) {
      const half=type==='throwin' ? Math.sign(z) : type==='offside' ? -dir : Math.sign(x);
      const l=this.lines[half===1 ? 0 : 1];
      l.call={type,dir,x,z,t:0};
    }
  }

  // teams нужны только для линии офсайда — второго с конца защитника
  update(dt, ball, teams) {
    const O = CONFIG.officials;
    const F = CONFIG.field;
    const b = ball.mesh.position;

    // Главный судья: держится позади-сбоку от мяча по ходу атаки и не лезет
    // в эпизод — классическая диагональ, по которой судья бегает всю игру
    const dir = Math.abs(ball.vel.x) > 1 ? Math.sign(ball.vel.x) : 1;
    const r = this.referee;
    r.target.set(
      clamp(b.x - dir * O.trailX, -F.length / 2 + 3, F.length / 2 - 3),
      0,
      clamp(b.z + O.diagonalZ, -F.width / 2 + 2, F.width / 2 - 2),
    );
    // Совсем близко к мячу судья не подходит — иначе лезет в кадр эпизода
    const dr = Math.hypot(r.target.x - b.x, r.target.z - b.z);
    if (dr < O.keepAway) {
      const k = O.keepAway / Math.max(0.001, dr);
      r.target.x = b.x + (r.target.x - b.x) * k;
      r.target.z = b.z + (r.target.z - b.z) * k;
    }
    r.step(dt, O.refereeSpeed, b);

    // Боковые: стоят за бровкой и держат линию офсайда своей половины —
    // это X второго с конца игрока обороняющейся команды (или мяч, если он
    // ближе к воротам). Ограничены своей половиной поля.
    for (const l of this.lines) {
      const defending = teams.find((t) => t.side === -l.side) || teams[0];
      const line = l.side*legalDepth(defending.players,l.side,b.x);
      const x = l.side > 0
        ? clamp(Math.max(line, Math.min(b.x, F.length / 2 - 1)), 0, F.length / 2 - 1)
        : clamp(Math.min(line, Math.max(b.x, -F.length / 2 + 1)), -F.length / 2 + 1, 0);
      l.target.set(x, 0, l.body.group.position.z);
      l.step(dt, O.linesmanSpeed, b);
    }
  }
}

function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

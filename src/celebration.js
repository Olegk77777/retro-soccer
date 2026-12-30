// Празднование гола.
//
// Зачем: без него эпизод обрывался ровно на мяче в сетке — гол «случался», но
// не переживался. Теперь автор бежит к бровке, партнёры догоняют и обступают
// его, пропустившие бредут к центру, а камера идёт низко и близко. Всё это
// пишется в буфер повтора, поэтому потом показывается ещё раз крупным планом.
//
// Игроков ведём вручную через Player.aiUpdate (направление + опции) — обычные
// мозги AI на паузе строят команду к центру, а тут нужен совсем другой рисунок.

import * as THREE from 'three';
import { CONFIG } from './config.js';
import { pointArm } from './gestures.js';
import { separateBodies } from './ground.js';
import { afterGoal, shoutPause } from './expression.js';

export class Celebration {
  constructor() {
    this.active = false;
    this.t = 0;
    this.cam = null;
    this.scorer = null;
    this._starts = new Map();
    this._offset = new THREE.Vector3();
    this._target = new THREE.Vector3();
    this._camWant = new THREE.Vector3();
  }

  // scorer — автор гола (может быть null: тогда празднует вся команда «в поле»),
  // team/other — команды забившая и пропустившая
  start(scorer, team, other, lead=0) {
    const C = CONFIG.celebration;
    this.active = true;
    this.lead=lead;
    this.t=-lead; // ноль остаётся началом крупного плана
    this._starts.clear();
    this._live=null;
    this.scorer = scorer;
    this.team = team;
    this.other = other;
    this.cam = null;
    this._camInit = false;

    // Бегущего поперёк ворот не заставляем разворачиваться против хода.
    const gx = team ? team.attackGoalX : 0;
    const q=scorer?.group.position;
    const far=scorer && (q.z < -6 || (q.z<6 && scorer.vel.z < -2.6));
    this._runTarget = {
      x: gx * 0.62,
      z: C.runTo * (far ? -1 : 1),
    };

    // При ударе с края штрафной до бровки иногда всего три шага.
    // Продлеваем дугу вдоль поля, чтобы игрок не встал до прыжка.
    const dest=this._runTarget;
    if(q && team && Math.hypot(dest.x-q.x,dest.z-q.z)<C.entry.distance) {
      dest.x=q.x-team.side*Math.sqrt(C.entry.distance**2-(dest.z-q.z)**2);
    }

    // Кто бежит обнимать: ближайшие к автору партнёры (вратарь остаётся у себя)
    this.joiners = [];
    if (scorer && team) {
      const mates = team.players.filter((p) => p !== scorer && !p.isKeeper);
      mates.sort((a, b) => dist2(a, scorer) - dist2(b, scorer));
      this.joiners = mates.slice(0, C.joinCount);
      // Сохраняем порядок параллельных дорожек, чтобы партнёры не менялись местами в кадре.
      this.joiners.sort((a, b) => a.group.position.x - b.group.position.x);
    }
    // Выбираем коридор съёмки один раз на весь забег.
    const preferred = -Math.sign(gx || 1) * 0.51;
    this._angle = preferred;
    if (scorer) {
      const origin = scorer.group.position;
      let best = Infinity;
      for (const offset of C.viewAngles) {
        const angle = preferred + offset;
        const dx = Math.sin(angle), dz = Math.sign(this._runTarget.z) * Math.cos(angle);
        let cost = Math.abs(offset);
        for (const squad of [team, other]) {
          for (const p of squad.players) {
            if (p === scorer) continue;
            const pos = p.group.position;
            const x = pos.x - origin.x, z = pos.z - origin.z;
            const depth = x * dx + z * dz;
            if (depth <= 0 || depth > C.camDist + 0.2) continue;
            // Перед объективом и в центре плана нужен открытый коридор.
            const gap = Math.abs(x * dz - z * dx);
            cost += Math.max(0, 0.82 - gap) * (3 + depth / C.camDist);
          }
        }
        if (cost < best) {
          best = cost;
          this._angle = angle;
        }
      }
    }
    this._updateCam(0);
  }

  // На первом шаге запоминаем то, с чем закончилось игровое движение.
  // У двух соперников в воздухе эту точку даст только приземление.
  _stride(p,dt) {
    if(p.duel) return null; // обоих ведёт advanceDuel, ровно один раз
    // После свистка решения выключены. Таймер скольжения обычно
    // ведут именно они, поэтому завершаем подкат здесь до подъёма.
    if(p.tackleT>0)p.updateTackle(dt,p.team.match.ball);
    if(p.jumpT>0 || p.fall || p.downT>0 || p.diveT>0 || p.tackleT>0 || p.slideRecover) {
      const pace=CONFIG.player.speed*CONFIG.ai.speedFactor;
      p.aiUpdate(dt,{x:p.vel.x/pace,z:p.vel.z/pace});
      return null;
    }
    let start=this._starts.get(p);
    if(!start) {
      start={vx:p.vel.x,vz:p.vel.z,speed:Math.hypot(p.vel.x,p.vel.z),age:0};
      this._starts.set(p,start);
    }
    start.age+=dt;
    return start;
  }

  // Плавно поворачиваем курс по короткой дуге. Сложение встречных
  // скоростей на развороте сначала остановило бы бегущего футболиста.
  _run(p,start,move,delay) {
    const E=CONFIG.celebration.entry;
    const {vx,vz,speed,age}=start;
    if(age>delay+E.turn) return move;
    const u=age-delay;
    const target=Math.atan2(move.x,move.z);
    if(speed<.6) {
      const k=THREE.MathUtils.smoothstep(u,-.05,.31);
      return {x:move.x*k,z:move.z*k};
    }
    let k=THREE.MathUtils.smoothstep(u,E.coast,E.turn);
    const q=p.group.position;
    if(q.x*vx>0 && Math.abs(q.z)<CONFIG.goal.width/2+1.5) {
      // В упор принимать дугу нужно раньше. Оставляем место на гашение
      // импульса к лицевой и на полшага в сторону от стойки.
      const room=CONFIG.field.length/2-Math.abs(q.x)-.65-vx*vx/(2*CONFIG.player.ground.brake);
      k=Math.max(k,1-THREE.MathUtils.smoothstep(room,0,3.4));
    }
    const from=Math.atan2(vx,vz);
    if(start.turn==null) start.turn=shortAngle(target-from);
    const turn=start.turn+shortAngle(target-from-start.turn);
    let angle=from+turn*k;
    // У самой стойки отводим шаг обратно в поле, пока хватает места
    // на обычное торможение. Направление меняет drive, позу не сдвигаем.
    const side=Math.sign(q.x), room=CONFIG.field.length/2-Math.abs(q.x);
    if(side*p.vel.x>0 && room<2 && Math.abs(q.z)<CONFIG.goal.width/2+1) {
      const margin=room-.5*p.vel.x**2/CONFIG.player.ground.brake;
      const back=1-THREE.MathUtils.smoothstep(margin,E.clearance,E.clearance+.57);
      const post=(Math.sign(q.z)||1)*(CONFIG.goal.width/2+CONFIG.goal.postRadius);
      const escape=Math.abs(q.z-post)<1.1 ? Math.sign(q.z-post) : Math.sign(move.z);
      angle+=shortAngle(Math.atan2(-side,escape*.81)-angle)*back;
    }
    const length=THREE.MathUtils.lerp(Math.min(1,speed/(CONFIG.player.speed*CONFIG.ai.speedFactor)),Math.hypot(move.x,move.z),k);
    return {x:Math.sin(angle)*length,z:Math.cos(angle)*length};
  }

  // В коридоре забега может остаться защитник. Смотрим, с кем
  // пересечёмся на следующем шаге, и огибаем по свободному плечу.
  _passBy(move,players) {
    const E=CONFIG.celebration.entry, p=this.scorer, q=p.group.position;
    const speed=Math.hypot(p.vel.x,p.vel.z);
    if(speed<2 || p.steps?.goalLift>0)return;
    let turn=0;
    for(const other of players) {
      if(other===p)continue;
      const pos=other.group.position, dx=pos.x-q.x, dz=pos.z-q.z;
      const along=dx*move.x+dz*move.z;
      if(along<=0 || along>5)continue;
      const rate=speed-(other.vel.x*move.x+other.vel.z*move.z);
      if(rate<.5 || along>E.avoidTime*rate)continue;
      const t=along/rate;
      const gap=(dx+other.vel.x*t)*move.z-(dz+other.vel.z*t)*move.x;
      if(Math.abs(gap)>E.gap)continue;
      const avoid=(1-Math.abs(gap)/E.gap)*(1-THREE.MathUtils.smoothstep(t,.28,E.avoidTime));
      if(avoid>Math.abs(turn))turn=-Math.sign(gap||p.team.side)*avoid;
    }
    if(turn) {
      const a=Math.atan2(move.x,move.z)+turn*E.steer;
      move.x=Math.sin(a);
      move.z=Math.cos(a);
    }
  }

  update(dt, players) {
    if (!this.active) return false;
    const C = CONFIG.celebration, E=C.entry;
    this.t += dt;
    const age=this.t+this.lead;
    for(const p of players) p.goalReaction=afterGoal(this,p,C.time+this.lead,age);
    const scorer = this.scorer;
    const start=scorer && this._stride(scorer,dt);
    if (start) {
      const p = scorer.group.position;
      const dx = this._runTarget.x - p.x;
      const dz = this._runTarget.z - p.z;
      const d = Math.hypot(dx, dz);
      const move = this._run(scorer,start,d>1.4 ? {x:dx/d,z:dz/d} : {x:0,z:0},0);
      // Сохраняем прыжок в крупном плане. До него игрок успевает
      // выйти из удара, поднять голову и раскрыть руки на бегу.
      const travel = Math.sqrt((8 * C.jumpHeight) / Math.abs(CONFIG.ball.gravity));
      const f = THREE.MathUtils.clamp((this.t - C.jumpAt) / travel, 0, 1);
      const jump = 4 * f * (1 - f);
      if (scorer.steps) scorer.steps.goalLift = jump;
      const lift = THREE.MathUtils.smoothstep(start.age, E.reaction, E.reaction+C.cheerIn);
      const relax = THREE.MathUtils.smoothstep(this.t, C.highTime, C.highTime + C.cheerOut);
      scorer.setCheer(lift * (1 - relax) * (0.76 + 0.24 * jump) * shoutPause(this.t));
      if(start.age>E.turn && d>3)this._passBy(move,players);
      scorer.aiUpdate(dt,move,{sprint:d>6,speedCap:Math.min(E.speed,1.65*d),
        celebrateAt:start.age-E.reaction,goalTime:this.t});

      p.y = jump * C.jumpHeight;
    }

    // Ближайшие догоняют по дуге со спины. Перед автором остаётся место для камеры.
    this.joiners.forEach((mate, i) => {
      const step=this._stride(mate,dt);
      if(!step)return;
      const lane = i - (this.joiners.length - 1) * 0.5;
      const tx = scorer.group.position.x + lane * C.joinRadius * 0.78;
      const tz =
        scorer.group.position.z -
        Math.sign(this._runTarget.z) * C.joinRadius * (1.15 - 0.46 * Math.abs(lane));
      const p = mate.group.position;
      const dx = tx - p.x;
      const dz = tz - p.z;
      const d = Math.hypot(dx, dz);
      const delay=.12+.11*i;
      const move=this._run(mate,step,d>.6 ? {x:dx/d,z:dz/d} : {x:0,z:0},delay);
      mate.aiUpdate(dt, move, {
        sprint: d > 8, speedCap: Math.max(1.4,1.9*d),
        face: d > 0.6 ? null : Math.atan2(scorer.group.position.x - p.x, scorer.group.position.z - p.z),
        celebrateAt: step.age-delay-E.reaction, goalTime:this.t-.15*i,
        waveSide: lane > 0 ? -1 : 1,
      });
    });

    // Защитники успевают сделать последние шаги к мячу. Потом каждый
    // в свой момент сбрасывает скорость и возвращается на позицию.
    for (const p of players) {
      if (p === scorer || this.joiners.includes(p)) continue;
      const step=this._stride(p,dt);
      if(!step)continue;
      const pos = p.group.position;
      const homeX = p.isKeeper ? p.team.ownGoalX + p.team.side * 2 : p.team ? -p.team.side * 12 : 0;
      const dx = homeX - pos.x;
      const dz = -pos.z * 0.5;
      const d = Math.hypot(dx, dz);
      const delay=.15+.06*((p.homeIdx||0)*3%7);
      const pace=CONFIG.player.speed*CONFIG.ai.speedFactor;
      const brake=(1-THREE.MathUtils.smoothstep(step.age,.02,.44))/pace;
      const lost=p.team===this.other;
      const speed=lost ? 1.45 : 2.5;
      const leave=delay+(lost ? .68 : .3);
      const walk=d>2 ? speed/pace*THREE.MathUtils.smoothstep(step.age,leave,leave+.76)/d : 0;
      p.aiUpdate(dt,{x:step.vx*brake+dx*walk,z:step.vz*brake+dz*walk},
        p.isKeeper ? {face:p.team.side*Math.PI/2,faceLock:true} :
          lost && step.age<leave ? {face:Math.atan2(p.team.ownGoalX-pos.x,-pos.z)} : {});
    }

    separateBodies(players);
    this._updateCam(dt);
    return this.t < C.time;
  }

  // Один непрерывный подлёт с последней точки ТВ-камеры. Сначала
  // переводим взгляд с мяча на игрока, затем сокращаем расстояние.
  // Интерполяция углов не даёт объективу пройти сквозь игрока.
  blendCamera(camera,look,view,fov) {
    if(!this._live) {
      const v=camera.position.clone().sub(look);
      this._live={look:look.clone(),fov,r:v.length(),angle:Math.atan2(v.x,v.z),
        pitch:Math.atan2(v.y,Math.hypot(v.x,v.z))};
    }
    const live=this._live,k=view.mix;
    const v=this._offset.subVectors(view.pos,view.look);
    const yaw=Math.atan2(v.x,v.z)-live.angle;
    live.turn=(live.turn||0)+shortAngle(yaw-(live.turn||0));
    const a=live.angle+k*live.turn;
    const pitch=THREE.MathUtils.lerp(live.pitch,Math.atan2(v.y,Math.hypot(v.x,v.z)),k);
    const distance=live.r*Math.pow(v.length()/live.r,k);
    const radius=distance*Math.cos(pitch);
    const narrow=1-THREE.MathUtils.smoothstep(camera.aspect,.52,1);
    look.lerpVectors(live.look,view.look,1-(1-k)**(2+narrow*3));
    camera.position.set(look.x+Math.sin(a)*radius,look.y+distance*Math.sin(pitch),look.z+Math.cos(a)*radius);
    camera.fov=THREE.MathUtils.lerp(live.fov,camera.fov,k);
    camera.updateProjectionMatrix();
  }

  // Живая камера празднования: низкая, близкая, ведёт автора. Тот же принцип,
  // что в повторе, — строится вокруг цели и всегда на неё смотрит.
  _updateCam(dt) {
    const C = CONFIG.celebration;
    const age=this.t+this.lead;
    const hold=Math.min(C.entry.hold,this.lead*.5);
    if(age<hold)return;
    if(!this.cam)this.cam={pos:new THREE.Vector3(),look:new THREE.Vector3()};
    this.cam.mix=this.lead ? THREE.MathUtils.smoothstep(age,hold,this.lead+C.entry.follow) : 1;
    // Автора празднования нам обязан дать матч. Если его всё-таки нет,
    // показываем ворота с мячом — но НЕ центр поля: камера, уехавшая в центр,
    // выхватывает случайных бегущих, и празднование пропадает из кадра.
    const target = this.scorer
      ? this.scorer.group.position
      : this._target.set(this.team ? this.team.attackGoalX * 0.9 : 0, 0, 0);
    // Держим выбранную сторону весь план, в том числе при пересечении оси поля.
    const side = Math.sign(this._runTarget.z);
    const A = C.approach;
    const k = THREE.MathUtils.smoothstep(this.t, A.from, A.to);
    const distance = THREE.MathUtils.lerp(C.camDist, A.dist, k);
    this._camWant.set(
      target.x + Math.sin(this._angle) * distance,
      THREE.MathUtils.lerp(C.camHeight, A.height, k),
      target.z + side * distance * Math.cos(this._angle)
    );
    const F = CONFIG.field;
    this._camWant.z = Math.max(-(F.width / 2 + 10), Math.min(F.width / 2 + 10, this._camWant.z));
    this._camWant.x = Math.max(-(F.length / 2 + 8), Math.min(F.length / 2 + 8, this._camWant.x));

    if (!this._camInit) {
      this.cam.pos.copy(this._camWant);
      this._camInit = true;
    } else {
      this.cam.pos.lerp(this._camWant, Math.min(1, C.camEase * dt));
    }
    this.cam.look.set(target.x, target.y * 0.4 + THREE.MathUtils.lerp(1.17, A.focus, k), target.z);
  }

  stop() {
    this.active = false;
    this.cam = null;
    this._live=null;
    this._starts.clear();
    for(const team of [this.team,this.other])
      for(const p of team?.players || []) p.goalReaction=0;
    if (this.scorer?.steps) this.scorer.steps.goalLift = 0;
    if (this.scorer) {
      this.scorer.setCheer(0);
      this.scorer.group.position.y = 0;
    }
  }
}

function shortAngle(x) {return Math.atan2(Math.sin(x),Math.cos(x))}

const upDir=new THREE.Vector3();

export function raiseArms(p, age, single = 0, goalTime) {
  if (!p.steps || age <= 0) return;
  // Мах идёт с первой реакции, приветствие отсчитываем от приближения.
  // Для короткого жеста в серии пенальти остаётся один таймер.
  const t=goalTime??age;
  const C = CONFIG.celebration;
  const hold = C.highTime + (single ? 0.25 * ((p.look?.number || 0) % 3) : 0);
  const high = 1 - THREE.MathUtils.smoothstep(t, hold, hold + 0.85);
  // Догоняющие постепенно возвращаются к бегу, пока автор делает жест трибуне.
  const k = THREE.MathUtils.smoothstep(age, 0, goalTime==null ? C.raiseTime : C.entry.raise) * (single ? high : 1);
  // После прыжка руки расходятся, затем игрок одной рукой приветствует
  // трибуну. Плечо ведёт жест, кисть меняет направление с запаздыванием.
  const end = single ? 0 : THREE.MathUtils.smoothstep(t, C.saluteAt, C.saluteAt + C.saluteEase);
  const lead = p.look?.number % 2 ? 1 : -1;
  for (const leg of p.steps.limbs) {
    const { side } = leg;
    if (single && side !== single) continue;
    const wave = Math.sin(age * C.armWave + side * 1.31) * C.armWaveAmp;
    const up = side === lead ? end : 0;
    const weight = k * (side === lead ? 1 : 1 - end);
    const salute = (t - C.saluteAt) * C.armWave;
    upDir.set(side * (.95 - .41 * high), .09 + .76 * high, .13 + .68 * wave);
    if (up) {
      upDir.x += (side * (.48 + Math.sin(salute) * .09) - upDir.x) * up;
      upDir.y += (.85 - upDir.y) * up;
      upDir.z += (.19 - upDir.z) * up;
    }
    const open = .36 + .59 * high + .64 * up;
    const bend = .20 + .12 * high + .32 * wave + up * (.37 - .25 * Math.sin(salute - .58));
    const roll = .58 + .26 * high + .25 * up;
    pointArm(p,leg,upDir.x,upDir.y,upDir.z,open,bend,roll,weight);
  }
}

function dist2(a, b) {
  const dx = a.group.position.x - b.group.position.x;
  const dz = a.group.position.z - b.group.position.z;
  return dx * dx + dz * dz;
}

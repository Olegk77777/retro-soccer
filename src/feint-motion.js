// Короткая перестановка ног поверх шага. У поля +X направлен к воротам,
// у фигуры локальный +X — влево. Сторону обмана сохраняем на поле.
import { Euler, MathUtils, Quaternion, Vector3 } from 'three';

const { clamp, lerp } = MathUtils;
const smooth = u => MathUtils.smoothstep(u,0,1);
const pulse = (t,a,b,c,d) => smooth((t-a)/(b-a))*(1-smooth((t-c)/(d-c)));
const e = new Euler(), q = new Quaternion(), boot = new Vector3();
function pose(bone,x,y,z,w) {
  bone.quaternion.slerp(q.setFromEuler(e.set(x,y,z,'YXZ')),w);
}

export class FeintMotion {
  constructor() {
    this.anchor = new Vector3();
    this.from = [new Vector3(),new Vector3()];
    this.lastFoot = [new Vector3(),new Vector3()];
    this.entry = [new Vector3(),new Vector3()];
    this.face = [0,0];
  }

  // Переход со спринта в работу подошвой. Смешиваем координаты стоп
  // до решения колена, иначе две по отдельности корректные позы дают
  // длинную дугу носка под газоном.
  start(p,steps) {
    this.started=p.feint;
    for (const leg of steps.limbs) {
      const i=leg.side>0 ? 0 : 1;
      const a=leg.foot.getWorldPosition(this.from[i]);
      this.lastFoot[i].copy(a);
      this.entry[i].copy(a);
      const recorded=steps.motion.feet[i];
      this.face[i]=recorded.valid ? recorded.turn : p.rot;
      p.group.worldToLocal(a).divide(p.model.scale);
    }
    this.lead=this.from[0].z>this.from[1].z ? 1 : -1;
  }

  // Плечо опережает таз, затем опора принимает вес и выталкивает игрока.
  // Бег под движением идёт непрерывно, в том числе при смене решения.
  body(p,steps,root,body,s,c) {
    const f=p.feint, u=(f.dur-f.t)/f.dur;
    const cut=f.kind==='croq', spin=!!f.spin, dummy=f.kind==='fake';
    const past=f.kind==='past', step=f.kind==='step';
    const side=cut ? f.side : dummy ? -f.foot : spin ? -f.side :
      Math.sign(f.fake.x*f.course.z-f.fake.z*f.course.x) || -f.side;
    const w=pulse(u,0,past ? .15 : .26,past ? .39 : .65,past ? .67 : 1);
    const change=smooth((u-(step ? .36 : .22))/(spin ? .54 : cut ? .54 : .49));
    const bluff=1-change;
    const kick=dummy ? pulse(u,0,.28,.36,.68) : 0;
    const across=f.go.x*f.course.z-f.go.z*f.course.x;
    const send=spin ? -.59*side : past && !f.via ? -.46*side :
      !past && Math.abs(across)>.3 ? Math.sign(across) : -side;
    // Направление бега принимается сразу. Плечи при новом вводе
    // догоняют его за несколько кадров без скачка через всю стойку.
    this.exit=this.move===f ? lerp(this.exit,send,.33) : send;
    this.move=f;
    const special=f.cfg.travel>0 && !spin, release=f.cfg.push/f.dur;
    let shift=lerp(side,this.exit,change)*(spin ? .58 : dummy ? .76 : cut ? .81 : 1);
    let twistExtra=0, lean=0;
    // Отдельный ритм плеч и таза. У двух переступов вес переносится
    // дважды. При укрытии игрок подставляет защитнику спину и локоть.
    if (special) {
      const exit=smooth((u-release+.18)/.43);
      const push=lerp(side,this.exit,exit);
      switch(f.kind) {
        case 'double': shift=this.lead*.8*Math.cos(2*Math.PI*(u-.1)/release)*(1-exit)+this.exit*exit; break;
        case 'body': shift=1.09*push; break;
        case 'shield': shift=push*.57;twistExtra=side*.64*(1-exit);lean=.078;break;
        case 'drag': shift=.66*push;twistExtra=-side*.37*exit;lean=-.096*(1-exit);break;
        case 'stop': shift=push*.47;lean=-.16+.31*exit; break;
        case 'sole': shift=.68*push;twistExtra=side*.21;break;
        case 'outside': shift=push*.68;lean=.1*exit;break;
        case 'hook': shift=push*.74;twistExtra=-side*.30*(1-exit);break;
        case 'elastic': shift=push*.86;twistExtra=.24*push;break;
      }
    }
    const press=pulse(u,.03,.29,.43,.79);
    const twist=spin ? .39*side*Math.sin(u*Math.PI*2) : -.18*shift-.37*side*kick+twistExtra;
    const pitch=.139+.093*press+.081*change-.12*kick+lean;
    const roll=-(.27+.081*bluff)*shift;
    root.x=lerp(root.x,(spin ? .045 : .104)*shift,w);
    root.z=lerp(root.z,.028*change-.033*bluff,w);
    root.y=lerp(root.y,.927-.092*press-.034*kick,w);
    body.slerp(q.setFromEuler(e.set(.045,twist,-.045*shift,'YXZ')),w);
    pose(steps.spine,pitch,.22*shift,roll*.72,w);
    pose(steps.chest,.05,.25*shift+.22*side*kick,roll*.28,w);
    pose(steps.neck,-pitch*.66,-.23*shift,-roll*.64,w);
    // Касание может сразу перейти в финт. Первые несколько кадров
    // сохраняем инерцию корпуса, пока вес переходит на другую стопу.
    const prev=steps.motion, enter=.64*(1-smooth((f.dur-f.t)/.081));
    if (prev?.ready && enter>0) {
      root.lerp(prev.origin,enter);
      body.slerp(prev.pelvis,enter);
      steps.spine.quaternion.slerp(prev.spine,enter);
      steps.chest.quaternion.slerp(prev.chest,enter);
      steps.neck.quaternion.slerp(prev.neck,enter);
    }
    const b=p.team.match.ball.mesh.position, a=p.group.position;
    this.bx=((b.x-a.x)*c-(b.z-a.z)*s)/p.model.scale.x;
    this.bz=((b.z-a.z)*c+(b.x-a.x)*s)/p.model.scale.z;
    this.u=u;
    this.w=w;
    this.side=side;
    this.drive=shift;
    this.swing=kick;
    this.open=press+(f.kind==='shield' ? .67*(1-change) : 0);
  }

  foot(p,leg,ankle,pitch,turn,s,c) {
    const f=p.feint, side=leg.side, u=this.u;
    const plant=side===this.side;
    const pos=p.group.position, scale=p.model.scale;
    let w=this.w, x=side*.19, y=.085, z=.04, aim=side*.15, down=0;
    let fix=0;
    if (f.kind==='croq') {
      // Внутренней стороной одной стопы к другой. На внешнем краю
      // движения первая нога коротко упирается в газон.
      const sweep=plant ? 1-smooth((u-.235)/.15) : pulse(u,.19,.39,.47,.64);
      aim+=side*.63*sweep;
      x=lerp(side*.275,this.bx+side*.039,sweep);
      z=lerp(plant ? -.04 : .07,this.bz-.12,sweep);
      y+=.046*sweep+.107*(plant ? smooth((u-.6)/.22) : pulse(u,.5,.68,.73,.98));
      if (plant) {
        w=pulse(u,0,.16,.52,.88);
        fix=pulse(u,.36,.43,.52,.69);
      } else {
        fix=pulse(u,0,.10,.16,.30);
        w*=1-smooth((u-.55)/.43);
      }
    } else if (f.kind==='step') {
      if (plant) {
        const around=smooth((u-.11)/.52), lift=pulse(u,0,.19,.32,.65);
        x=lerp(this.bx-side*.10,side*.36,around);
        z=lerp(this.bz-.145,.117,around)+lift*.072;
        y+=.265*lift+.041*(1-around);
        down=-.18*lift;
        aim+=side*(.56*around-.31);
        fix=pulse(u,.59,.66,.72,.91);
      } else {
        fix=pulse(u,0,.18,.39,.62);
        w*=1-smooth((u-.43)/.33);
      }
    } else if (f.kind==='fake') {
      if (plant) fix=pulse(u,0,.17,.44,.64);
      else {
        const stop=pulse(u,.27,.54,.61,.85);
        x=side*(.17+.10*stop);
        y+=.39*this.swing+.081*stop;
        z=-.42*this.swing+Math.min(.31,this.bz-.19)*stop;
        down=1.16*this.swing+.14*stop;
        aim+=side*.51*stop;
      }
    } else if (f.spin) {
      const sole=f.kind==='half'
        ? (plant ? pulse(u,0,.135,.245,.432) : pulse(u,.231,.401,.505,.727))
        : (plant ? pulse(u,0,.14,.27,.51) : pulse(u,.36,.56,.7,.94));
      x=side*.187+clamp(this.bx-side*.18,-.135,.135)*sole;
      z=lerp(-.073,clamp(this.bz-.11,-.24,.29),sole);
      y+=.234*sole;
      down=-.077*sole;
      aim+=side*.41*sole;
      fix=plant ? pulse(u,.46,.54,.6,.69) : pulse(u,.05,.12,.19,.28);
    } else if (f.kind==='vcut') {
      // Ближняя нога тянет подошвой к опоре, вторая раскрывается наружу.
      const back=plant ? pulse(u,0,.135,.249,.443) : 0;
      const out=plant ? 0 : pulse(u,.227,.386,.447,.687);
      const touch=back+out;
      x=lerp(side*.238,this.bx+side*(.024*back-.091*out),touch);
      z=lerp(-.035,this.bz-.127,touch);
      y+=.23*back+.074*out;
      down=-.081*back+.16*out;
      aim+=side*(.37*back-.39*out);
      fix=plant ? pulse(u,.42,.49,.53,.68) : pulse(u,0,.13,.22,.345);
    } else if (f.kind==='double') {
      // Первая стопа уходит наружу, вторая проходит по своей дуге
      // после постановки первой. Обе считают расстояние от живого мяча.
      const first=side===this.lead, t=u-(first ? 0 : .291);
      const around=smooth((t-.031)/.24);
      const lift=pulse(t,0,.107,.18,.31);
      x=lerp(side*.232,clamp(this.bx,-.15,.15)+side*lerp(-.115,.38,around),lift);
      y+=.278*lift;
      z=lerp(-.088,this.bz-.119+.071*Math.sin(around*Math.PI),lift);
      aim+=side*(.85*around-.37)*lift;
      down=-.135*lift;
      fix=first ? pulse(u,.29,.34,.43,.56) : pulse(u,0,.082,.184,.285);
      w=pulse(u,0,.153,.62,.97);
    } else if (f.cfg.travel) {
      const release=f.cfg.push/f.dur;
      const hit=pulse(u,0,Math.max(.12,release-.08),release+.014,release+.29);
      const pivot=f.kind==='shield', outer=pivot || f.kind==='outside' || f.kind==='body';
      const active=outer ? !plant : plant;
      if (!active) {
        // Опора сначала держится на газоне. При выходе пятка
        // освобождается, чтобы не скручивать колено при повороте.
        x=side*(f.kind==='body' ? .323 : .224);
        z=pivot ? -.16 : .076;
        fix=pulse(u,0,.128,release,release+.19);
        w*=1-smooth((u-release-.03)/.34);
        y+=.075*smooth((u-release)/.27);
        aim+=side*(pivot ? .32 : .12);
      } else {
        const cover=f.kind==='sole' || f.kind==='drag' || f.kind==='stop';
        const reach=clamp(this.bz-.137,-.24,.416);
        const retreat=smooth((u-release)/.30);
        if (cover) {
          // Носок вверх при остановке, голеностоп проходит над сферой.
          x=lerp(side*.174,this.bx+.043*side,hit);
          z=lerp(f.kind==='drag' ? -.26 : -.10,reach,hit);
          y+=.235*hit;
          down=-.115*hit;
          aim+=side*(f.kind==='sole' ? .54 : .18)*hit;
        } else {
          const flick=f.kind==='elastic' ? smooth((u-release+.16)/.19) : 1;
          const edge=outer ? -.118 : lerp(-.112,.12,flick);
          x=lerp(side*.165,this.bx+side*edge,hit);
          z=lerp(-.115,reach+(f.kind==='hook' ? .081 : -.026),hit);
          y+=.068*hit+.087*retreat;
          down=(pivot ? -.13 : .14)*hit;
          aim+=side*hit*(outer ? -.4 : lerp(-.43,.63,flick));
        }
        w=pulse(u,0,Math.min(.21,release),release+.08,Math.min(.99,release+.47));
      }
    } else {
      if (side===f.foot) {
        const tap=1-smooth((u-.11)/.24);
        z=.45*tap-.19*(1-tap);
        x=side*.12+.12*this.side*tap;
        y+=.106*tap;
        down=.25*tap;
      }
      w*=1-smooth((u-.14)/.25);
    }
    // Положение опорной стопы на поле не вращается за тазом.
    if (fix>0) {
      if (this.last!==f || this.planted!==side) {
        this.anchor.set(pos.x+x*c*scale.x+z*s*scale.z,0,pos.z-x*s*scale.x+z*c*scale.z);
        this.yaw=aim+p.group.rotation.y;
        this.last=f;
        this.planted=side;
      }
      const dx=this.anchor.x-pos.x,dz=this.anchor.z-pos.z;
      x=lerp(x,(dx*c-dz*s)/scale.x,fix);
      z=lerp(z,(dx*s+dz*c)/scale.z,fix);
      const delta=this.yaw-p.group.rotation.y-aim;
      aim+=clamp(Math.atan2(Math.sin(delta),Math.cos(delta)),-.51,.51)*fix;
    }
    boot.set(side*clamp(side*x,.035,.39),y,clamp(z,-.43,.46));
    ankle.lerp(boot,w);
    this.pitch=lerp(pitch,down,w);
    this.turn=lerp(turn,aim,w);
    // Держим подошву над сферой при обходе сверху. В крокете стопа
    // встречает бок мяча и не уходит внутрь, даже в конце смены курса.
    const gapX=ankle.x-this.bx, gapZ=ankle.z-this.bz;
    const sx=Math.sin(this.turn),sz=Math.cos(this.turn);
    const a=clamp(-gapX*sx-gapZ*sz,.015,.18);
    const r=.145, dy=ankle.y-.17-a*Math.sin(this.pitch);
    const dx=gapX+sx*a,dz=gapZ+sz*a;
    const space=r*r-dx*dx-dz*dz;
    if (space>dy*dy) {
      if (dy>0 || f.spin || f.kind==='step' || f.kind==='double') ankle.y+=Math.sqrt(space)-dy;
      else {
        const k=Math.min(1,Math.sqrt(r*r-dy*dy)/Math.max(.03,Math.hypot(dx,dz))-1);
        ankle.x+=dx*k;
        ankle.z+=dz*k;
      }
    }
    if (this.started===f) {
      // При резком повороте исходная стойка остаётся на поле.
      // Стопа в воздухе продолжает замах, опорная сначала разгружается.
      const i=side>0 ? 0:1, src=this.entry[i];
      const dt=f.dur-f.t;
      if(dt<.093) {
        const t=1-smooth(dt/.093), x=src.x-pos.x, z=src.z-pos.z;
        const floor=1-smooth((src.y/scale.y-.104)/.139);
        boot.set((x*c-z*s)/scale.x,src.y/scale.y,(x*s+z*c)/scale.z);
        boot.lerp(this.from[i],1-floor);
        ankle.lerp(boot,t);
        const delta=this.face[i]-p.rot-this.turn;
        this.turn+=clamp(Math.atan2(Math.sin(delta),Math.cos(delta)),-.63,.63)*t*floor;
      }
      // Ограничиваем перемещение на поле, включая движение самого игрока.
      const prev=this.lastFoot[i];
      boot.set(pos.x+ankle.x*c*scale.x+ankle.z*s*scale.z,ankle.y*scale.y,
               pos.z-ankle.x*s*scale.x+ankle.z*c*scale.z);
      // Шипы с нагруженной ноги нельзя сдёрнуть горизонтально через газон.
      // Приподнимаем носок, если надо быстро перенести ногу к следующей опоре.
      const travel=Math.hypot(boot.x-prev.x,boot.z-prev.z);
      const free=smooth((travel-.028)/.118)*(1-smooth((u-.75)/.25));
      if (free) boot.y=Math.max(boot.y,scale.y*(.085+.059*free+.155*Math.max(0,Math.sin(this.pitch))));
      const step=boot.distanceTo(prev);
      const cap=(14.4-4.6*(1-smooth((boot.y/scale.y-.092)/.142)))*p.steps.dt;
      if (step>cap) {
        boot.lerp(prev,(1-cap/step)*(1-smooth((u-.75)/.25)));
      }
      const fx=boot.x-pos.x,fz=boot.z-pos.z;
      ankle.set((fx*c-fz*s)/scale.x,boot.y/scale.y,(fx*s+fz*c)/scale.z);
      prev.copy(boot);
      // Большой шаг не должен вынуждать подошву войти в газон.
      ankle.y=Math.max(ankle.y,.085+.186*Math.max(0,Math.sin(this.pitch)));
    }
    this.hold=w;
  }
}

// Только защитник, который действительно поддался на обман. На первом шаге
// ставит ногу шире, затем возвращает плечи к мячу до конца ускорения ИИ.
export function wrongFoot(bite,s,c,steps,root) {
  const u=1-bite.t/bite.dur;
  const lunge=pulse(u,0,.22,.33,.75);
  const across=(bite.x*c-bite.z*s)*lunge;
  root.x+=.056*across;
  root.y-=.057*lunge;
  steps.spine.quaternion.multiply(q.setFromEuler(e.set(.145*lunge,0,-.21*across)));
  steps.neck.quaternion.multiply(q.setFromEuler(e.set(-.075*lunge,0,.12*across)));
  return across;
}

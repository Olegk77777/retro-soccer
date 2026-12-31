import { ballLight, lightRig } from './stadium-light.js';
import { sunRig, roofGLSL } from './canopy.js';
import { PanelSpin } from './ball-spin.js';
import { airStep, bounceTurn } from './ball-air.js';
// Мяч: простая аркадная физика — гравитация, отскок, качение с трением.
// Никакого физического движка: для футбола хватает ручной математики, и её легко балансировать.

import * as THREE from 'three';
import { CONFIG } from './config.js';
import { rollingLoss, groundBounce } from './puddles.js';
import { PACK } from './pack.js';
import { predictLanding } from './ai/steering.js';
import { createBlobAlphaMap } from './atmosphere.js';
import { ballKick, ballTouch, ballBounce, ballBoard } from './sfx.js';

// Размечаем классический мяч по усечённому икосаэдру. Нормали исходных
// 20 граней задают белые шестиугольники, 12 вершин — чёрные пятиугольники.
// Направление на сфере даёт одинаковый шов даже на полюсах развёртки.
function paintClassic(ctx) {
  const { width:w, height:h }=ctx.canvas;
  const image=ctx.createImageData(w,h);
  const relief=new Uint8Array(w*h);
  let seed=1998;
  const ico=new THREE.IcosahedronGeometry(1);
  const attr=ico.getAttribute('position');
  const vertices=[], faces=[];
  const v=new THREE.Vector3();
  for(let i=0; i<attr.count; i+=3) {
    const normal=new THREE.Vector3();
    for(let j=0; j<3; j++) {
      v.fromBufferAttribute(attr,i+j);
      if(!vertices.some(x=>x.dot(v)>.999)) vertices.push(v.clone());
      normal.add(v);
    }
    // Первое пересечение радиуса с плоскостями выпуклого многогранника.
    normal.normalize();
    faces.push(normal.multiplyScalar(1/normal.dot(v)));
  }
  ico.dispose();
  const cut=(2+1/Math.sqrt(5))/3;
  const sides=vertices.map(x=>x.multiplyScalar(1/cut)).concat(faces);
  const radius=CONFIG.ball.closeRadius*1000;
  // У каждой пары панелей своя линия соединения и общий шаг отверстий
  // на двух берегах шва. Обе координаты измеряются в миллиметрах.
  const seams=sides.map((side,i)=>sides.map((other,j)=>i===j ? null : {
    across:radius/side.distanceTo(other),
    along:new THREE.Vector3().crossVectors(side,other).setLength(radius),
  }));
  for(let y=0; y<h; y++) {
    const t=(y+.5)*Math.PI/h;
    for(let x=0; x<w; x++) {
      const a=(x+.5)*Math.PI*2/w;
      v.set(-Math.cos(a)*Math.sin(t),Math.cos(t),Math.sin(a)*Math.sin(t));
      let hi=0, next=0, index=0, neighbor=0;
      for(let j=0;j<sides.length;j++) {
        const r=v.dot(sides[j]);
        if(r>hi) { next=hi; neighbor=index; hi=r; index=j; }
        else if(r>next) { next=r; neighbor=j; }
      }
      const seam=seams[index][neighbor];
      const mm=(hi-next)*seam.across;
      const bevel=Math.max(0,1-mm/4.3)**2;
      const gap=Math.max(0,1-mm/1.18);
      let stitch=0;
      if(mm<3) {
        const u=seam.along.dot(v)/5.8;
        const along=(u-Math.round(u))*5.8;
        const hole=Math.max(0,1-(along*along*.87+(mm-1.34)**2*1.38));
        stitch=hole*hole;
      }
      seed=(Math.imul(1664525,seed)+1013904223)>>>0;
      const grain=seed/4294967296-.5;
      relief[(h-1-y)*w+x]=222-139*bevel-56*gap-36*stitch+grain*17;
      const k=(y*w+x)*4;
      const shade=((index<vertices.length?29:239)+(index*7%11)-5)*
        (1-.19*bevel-.62*gap-.32*stitch)+grain*13;
      image.data[k]=shade*1.01;
      image.data[k+1]=shade;
      image.data[k+2]=shade*.969;
      image.data[k+3]=255;
    }
  }
  ctx.putImageData(image,0,0);
  const bump=new THREE.DataTexture(relief,w,h,THREE.RedFormat);
  bump.magFilter=THREE.LinearFilter;
  bump.minFilter=THREE.LinearMipmapLinearFilter;
  bump.wrapS=THREE.RepeatWrapping;
  bump.generateMipmaps=true;
  bump.needsUpdate=true;
  return bump;
}

function createBallTexture() {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 512;
  const ctx = c.getContext('2d');
  const bump=paintClassic(ctx);
  const tex = new THREE.CanvasTexture(c);
  tex.magFilter = THREE.LinearFilter;
  // На рабочей ТВ-камере мяч занимает считаные пиксели: мипмапы не дают
  // красно-синему рисунку мерцать при быстром вращении.
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 2;
  tex.wrapS = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;

  // Рисунок мяча — часть атрибутики: его назначает пак (src/pack.js).
  // null = остаётся классический чёрно-белый мяч, нарисованный выше.
  const skin = PACK.textures.ball;
  if (skin) {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      ctx.drawImage(img, 0, 0, c.width, c.height);
      tex.needsUpdate = true;
    };
    img.onerror = () => console.warn(`Не загрузилась текстура мяча: ${skin}`);
    img.src = skin;
  }
  return {map:tex,bump:skin?null:bump};
}

export class Ball {
  constructor(scene, goals = null) {
    this.getPitchWear=scene.userData.getPitchWear;
    this.waterHit={depth:0,mud:0,lift:0,x:0,z:0};
    const B = CONFIG.ball;
    // Панели отражают мачты. Поддержка яркости нужна лишь на общем плане.
    const leather = createBallTexture();
    this.mesh = new THREE.Mesh(
      new THREE.SphereGeometry(B.radius, 48, 32),
      new THREE.MeshPhongMaterial({
        map:leather.map, emissiveMap:leather.map, emissive:0x848484,
        bumpMap:leather.bump, bumpScale:0,
        specular:0x3a3938, shininess:24,
      }),
    );
    this.dent=new THREE.Vector3();
    this.turn=new PanelSpin();
    this.mesh.material.userData.dent={value:this.dent};
    this.mesh.material.onBeforeCompile=ballLight;
    // Тень мяча: не 12-угольник с жёстким краем, а мягкое пятно с полутенью —
    // тот же принцип, что у веера теней игроков (src/atmosphere.js).
    // Квадрат вдвое шире мяча: карта прозрачности сама скругляет и растушёвывает.
    this.shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(B.radius * 4.4, B.radius * 4.4),
      new THREE.MeshBasicMaterial({
        color: 0x000000,
        alphaMap: createBlobAlphaMap(48, 2.1),
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
      }),
    );
    this.gloom={value:0};
    this.shadow.material.onBeforeCompile=shader=>{
      Object.assign(shader.uniforms,sunRig,{uGloom:this.gloom});
      shader.vertexShader='varying vec3 vLand;\n'+shader.vertexShader.replace('#include <begin_vertex>',
        '#include <begin_vertex>\n vLand=(modelMatrix*vec4(position,1.)).xyz;');
      shader.fragmentShader=roofGLSL+'uniform float uGloom; varying vec3 vLand;\n'+shader.fragmentShader.replace(
        '#include <alphamap_fragment>','diffuseColor.a+=uGloom*(1.-daylight(vLand));\n#include <alphamap_fragment>');
    };
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.y = .006;
    this.vel = new THREE.Vector3();
    this.onTouch = ballTouch;
    this.air = { spin: 0, top: 0 }; // подкрутка в полёте, см. ball-air.js
    this.afterTouch = 0; // остаток окна докрутки после удара
    this.guided = false; // ударил игрок человека: только такой мяч слушается стика
    this.spinAxis = new THREE.Vector3(1, 0, 0);
    this.goals = goals;

    // Маркер точки падения: маленькое ненавязчивое кольцо на газоне, пока
    // мяч летит верхом (ТВ-графика, помогает врываться под навес)
    const LM = CONFIG.ball.landingMark;
    this.mark = new THREE.Mesh(
      new THREE.RingGeometry(LM.innerR, LM.outerR, 20),
      new THREE.MeshBasicMaterial({
        color: 0xffffff, transparent: true, opacity: LM.opacity,
        depthWrite: false,
      }),
    );
    this.mark.rotation.x = -Math.PI / 2;
    this.mark.position.y = 0.035;
    this.mark.visible = false;
    this._markT = 0; // фаза «дыхания» кольца

    this.reset();
    // Подъём центра при изменении видимого радиуса идёт до вращения.
    // Ввод, отскоки и запись повтора всегда видят исходный mesh.position.
    this.mount=new THREE.Group();
    this.mount.add(this.mesh);
    scene.add(this.mount);
    scene.add(this.shadow);
    scene.add(this.mark);
  }

  reset() {
    this.landSpeed=this.waterHit.depth=this.waterHit.mud=this.waterHit.lift=0;
    this.mesh.position.set(0, CONFIG.ball.radius, 0);
    this.vel.set(0, 0, 0);
    this.spin = 0;
    this.afterTouch = 0;
    this.resetTurn();
    this.goalScored = false;
    this.cutFrame = false;  // пересекла ли сфера край проёма при текущем входе
    this.inGoalNet = 0;  // 0 / ±1: вошёл ли мяч в ворота через ПРОЁМ (см. goal.js)
    this.netContact = null;
    if (this.mark) this.mark.visible = false;
  }

  // Маркер точки падения: виден, только пока мяч достаточно высоко и лететь
  // ему ещё заметное время; за пределами поля (аут/за лицевой) — гаснет
  _updateMark(dt) {
    const LM = CONFIG.ball.landingMark;
    const F = CONFIG.field;
    const p = this.mesh.position;
    let show = false;
    if (p.y > LM.minY) {
      const land = predictLanding(this, CONFIG.ball.radius);
      if (land && land.t > LM.minFlight &&
          Math.abs(land.x) < F.length / 2 + 1 &&
          Math.abs(land.z) < F.width / 2 + 1) {
        show = true;
        this.mark.position.x = land.x;
        this.mark.position.z = land.z;
        this._markT += dt;
        const s = 1 + Math.sin(this._markT * 6) * LM.pulse;
        this.mark.scale.set(s, s, 1);
      }
    }
    this.mark.visible = show;
    if (!show) this._markT = 0;
  }

  // На маленьком экране дальний мяч иначе занимает 2–3 пикселя и сливается
  // с бутсами. Меняем только изображение, все расчёты на прежнем радиусе.
  forCamera(camera,height) {
    const B=CONFIG.ball;
    const distance=camera.position.distanceTo(this.mesh.position);
    const diameter=height*camera.projectionMatrix.elements[5]*B.radius/Math.max(1,distance);
    // При трансфокации оптическая крупность важнее длины до штатива.
    const range=distance*Math.min(1,1/(.36*camera.projectionMatrix.elements[5]));
    const natural=THREE.MathUtils.lerp(B.closeRadius/B.radius,1,THREE.MathUtils.smoothstep(range,6,23));
    const scale=Math.max(natural,Math.min(B.maxScale,B.displayPixels/diameter));
    this.mesh.scale.setScalar(scale);
    // Нижняя точка эллипсоида остаётся на траве при сжатии вдоль
    // произвольной оси, в том числе при косом отскоке.
    const d=this.dent.length(), side=1+.4*d, up=d>1e-5 ? this.dent.y/d : 0;
    const extent=Math.sqrt(side*side+up*up*((1-d)**2-side*side));
    this.mount.position.y=(scale*extent-1)*B.radius*(1-THREE.MathUtils.smoothstep(this.mesh.position.y-B.radius,0,.26));
    const far=Math.max(0,Math.min(1,(12-diameter)/7));
    // Three нормирует производные bumpMap на экранный пиксель.
    // При отъезде камеры снижаем эффект до его полного исчезновения.
    this.mesh.material.bumpScale=.82*THREE.MathUtils.smoothstep(diameter*scale,36,390);
    this.mesh.material.emissive.setScalar(.064+.166*THREE.MathUtils.smoothstep(range,4,14)+.48*far);
  }

  // Высокий мяч даёт более широкую и слабую полутень. При повторе
  // высота меняется по записи, физика мяча для этого не нужна.
  updateShadow(sun=null) {
    const p=this.mesh.position;
    this.shadow.position.x=p.x;
    this.shadow.position.z=p.z;
    const h=Math.max(0,p.y-CONFIG.ball.radius);
    const contact=1-THREE.MathUtils.smoothstep(h,0,.25);
    // Размер проекции зависит только от записанной высоты. Плотное
    // ядро под мячом сужаем внутри маски на величину видимого радиуса.
    const sc=1+Math.min(1.2,h/8);
    this.shadow.scale.set(sc,sc,1);
    const mask=this.shadow.material.alphaMap;
    const zoom=1/THREE.MathUtils.lerp(1,.73*this.mesh.scale.x,contact);
    mask.repeat.setScalar(zoom);
    mask.offset.setScalar((1-zoom)*.5);
    const fade=Math.max(.12,1-h/13), flood=sun?lightRig.uFlood.value:1;
    // В тени силуэта от солнца нет. Пятно под высоким мячом показывает,
    // куда он падает.
    this.gloom.value=CONFIG.atmosphere.shadows.sky.ball*fade*(1-contact)*(1-flood);
    this.shadow.material.opacity=THREE.MathUtils.lerp(.92*contact,.42*fade+.48*contact,flood);
  }

  // Новое касание задаёт вращение целиком. Кто назначает только изгиб вбок,
  // не должен унаследовать накат от прошлого удара.
  get spin() { return this.air.spin; }
  set spin(v) { this.air.spin = v; this.air.top = 0; }
  get top() { return this.air.top; }
  set top(v) { this.air.top = v; }

  // Плюс в curl закручивает вправо, минус влево по ходу мяча. Плюс в top
  // накрывает мяч, минус держит его в воздухе.
  strike(dir, power, lift, curl = 0, sound, top = 0) {
    this.flightContact = null;
    this.vel.x = dir.x * power;
    this.vel.z = dir.z * power;
    this.vel.y = lift;
    this.spin = curl;
    this.top = top;
    this.afterTouch = CONFIG.ball.afterTouchTime; // окно докрутки направлением
    this.aimHeld = null;
    // Счётчик ударов: вратарь по нему понимает, что мяч ПЕРЕБИТ заново
    // (новый удар = новое время реакции). Без него рикошет от защитника
    // читался бы как продолжение прежнего удара, и кипер реагировал бы
    // на дефлект мгновенно — то есть был бы непробиваем.
    this.seq = (this.seq || 0) + 1;
    this.strikeAge = 0; // сек с момента удара — «внезапность» для вратаря
    // Звук касания: strike — единственная точка почти всех ударов и пасов,
    // громкость от силы (kickRef), микро-тычки ведения отсеивает kickMin
    ballKick(Math.hypot(this.vel.x, this.vel.z, lift) / CONFIG.audio.field.kickRef,sound);
  }

  resetTurn() {
    this.flightContact = null;
    this.dent.set(0,0,0);
    this.turn.reset();
    this.lastTurn=this.seq;
  }

  // Контакт виден в записи в тот же такт, до шага физики. Это относится
  // и к удару с лёта, который задаёт скорость непосредственно при замыкании.
  noteStrike() {
    if(this.lastTurn===this.seq) return;
    this.lastTurn=this.seq;
    this.turn.launch(this.vel,this.spin,this.top);
    this.compress(this.vel,this.vel.length()/CONFIG.ball.panels.kickSpeed);
  }

  compress(normal,force) {
    const factor=Math.min(1,Math.max(0,force));
    if(factor<.04) return;
    this.dent.copy(normal).normalize().multiplyScalar(CONFIG.ball.panels.dent*factor);
  }

  // При полёте в упор мяч за шаг проходит до полуметра. Если раньше
  // перчаток или головы встретится стойка или нога, эпизод решит обычная физика.
  reachesContact(t) {
    const p=this.mesh.position, v=this.vel, r=CONFIG.ball.radius;
    if(this.goalScored || this.netContact || this.flightContact && !this.flightContact.played) return false;
    if(Math.abs(p.x+v.x*t)>CONFIG.field.length/2+r) return false;
    if(t<=0) return true;
    return !(this.goals?.findFrameHit(p,v,t,r) || this.goals?.findNetHit(p,v,t,r) ||
      this.findBlock?.(t));
  }

  // До столкновения сохраняется входящая скорость. На отбой отводим
  // только оставшуюся долю этого шага. Поза и запись увидят сам излом.
  meetFlight(t,dt) {
    const p=this.mesh.position, point=p.clone().addScaledVector(this.vel,t);
    point.y=Math.max(point.y,CONFIG.ball.radius);
    this.goals?.trackNetEntry(this,p,point);
    p.copy(point);
    this.flightContact={point,t,at:THREE.MathUtils.clamp(t/dt,.01,.99),played:false};
    this.noteStrike();
    this.compress(this.vel,this.vel.length()/CONFIG.ball.panels.kickSpeed);
  }

  update(dt) {
    if(this.flightContact && !this.flightContact.played) {
      this.flightContact.played=true;
      dt=Math.max(0,dt-this.flightContact.t);
    } else this.flightContact=null;
    this.noteStrike();
    this.dent.multiplyScalar(Math.exp(-dt*CONFIG.ball.panels.recover));
    if(this.dent.lengthSq()<1e-9) this.dent.set(0,0,0);
    this.landSpeed=this.waterHit.depth=this.waterHit.mud=this.waterHit.lift=0;
    const B = CONFIG.ball;
    const F = CONFIG.field;
    const p = this.mesh.position;

    if (p.y > B.radius || this.vel.y > 0) {
      airStep(this.vel,this.air,dt);
    } else {
      // Качение по газону: закрутка быстро гаснет о траву, докрутка кончается
      const roll=rollingLoss(this,p.x,p.z,this.vel.x,this.vel.z,dt,
        Math.pow(B.rollFriction, dt * 60),this.waterHit);
      this.vel.x *= roll;
      this.vel.z *= roll;
      if(this.waterHit.lift)this.vel.y=this.waterHit.lift;
      this.spin *= Math.pow(0.9, dt * 60);
      this.afterTouch = 0;
    }
    if (this.afterTouch > 0) this.afterTouch -= dt;
    this.strikeAge = (this.strikeAge || 0) + dt;

    // Ворота сами двигают мяч по непрерывной траектории и ловят столкновение
    // внутри кадра. Без них остаётся простой ход — удобно для изолированных тестов.
    const goalEvent = this.goals
      ? this.goals.moveBall(this, dt)
      : (p.addScaledVector(this.vel, dt), null);

    // Отскок от газона
    if (p.y < B.radius) {
      p.y = B.radius;
      if (Math.abs(this.vel.y) > 1.2) {
        this.landSpeed=Math.max(0,-this.vel.y);
        this.compress(this.spinAxis.set(0,1,0),this.landSpeed/B.panels.bounceSpeed);
        ballBounce(this.vel.y); // глухой шлепок о газон (порог и кулдаун внутри)
        this.vel.y=groundBounce(this,p.x,p.z,this.landSpeed,this.waterHit);
        this.vel.x*=this.waterHit.roll;
        this.vel.z*=this.waterHit.roll;
        bounceTurn(this.vel,this.air);
      } else this.vel.y = 0;
    }

    // В нижней части сетки мяч на миг замирает перед отдачей.
    // Пока нити нагружены, порог остановки на траве съедал каждый её шаг.
    if (!this.netContact && p.y <= B.radius + 0.001 && this.vel.lengthSq() < B.stopSpeed * B.stopSpeed) {
      this.vel.set(0, 0, 0);
    }

    // Отскок от рекламных бортиков (позиция совпадает с их визуалом в scene.js)
    const BD = CONFIG.boards;
    const maxX = F.length / 2 + BD.marginX - B.radius;
    const maxZ = F.width / 2 + BD.marginZ - B.radius;
    if (Math.abs(p.x) > maxX) { p.x = Math.sign(p.x) * maxX; ballBoard(this.vel.x); this.vel.x *= -BD.bounce; }
    if (Math.abs(p.z) > maxZ) { p.z = Math.sign(p.z) * maxZ; ballBoard(this.vel.z); this.vel.z *= -BD.bounce; }

    this.updateShadow();

    this._updateMark(dt);

    // Вращение мяча при движении — дёшево и очень «оживляет»
    this.turn.advance(dt,this.vel,p.y<=B.radius && this.vel.y<=0,this.spin,this.landSpeed,!!this.netContact);
    this.spinAxis.copy(this.turn);
    const omega=this.spinAxis.length();
    if(omega>0) {
      this.mesh.rotateOnWorldAxis(this.spinAxis.multiplyScalar(1/omega),omega*dt);
      this.mesh.quaternion.normalize();
    }

    return goalEvent;
  }
}

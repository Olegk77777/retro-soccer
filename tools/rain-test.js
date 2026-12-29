// На обложке в отдельной вкладке. Проверяем и физику, и графику.
import { flightPath, passPower, passTime } from '../src/ai/steering.js';

export function checkWeather({match:m,ball:b,CONFIG:C,scene,camera,crt}=window.DBG) {
  const checks=[], d=scene.userData, r=d.rain;
  const check=(v,k)=>{ if(!v) throw Error(k); checks.push(k); };
  const old=C.weather.mode;
  const options=['weather','conditions','light','lastConditions'].map(k=>'f98.'+k);
  const saved=options.map(k=>localStorage.getItem(k));
  const selector=document.getElementById('set-weather');
  const toggle=document.getElementById('rain-toggle');
  const set=wet=>{
    if(wet!==C.weather.wet) toggle.click();
    check(selector.value===(wet?'rain':'dry') && d.light.wet===wet &&
      toggle.getAttribute('aria-pressed')===String(wet),'Кнопка, стадион и физика согласованы');
  };
  function simulate(wet,vertical) {
    set(wet);
    b.reset();
    b.vel.set(17,vertical,0);
    const at=[];
    flightPath(b,(x,y,z)=>{at.push([x,y,z]);},1.25,1/60);
    let diff=0, bounce=0;
    for(let i=0;i<75;i++) {
      b.update(1/60);
      const p=b.mesh.position;
      diff=Math.max(diff,Math.hypot(p.x-at[i][0],p.y-at[i][1],p.z-at[i][2]));
      if(b.landSpeed>0) bounce=Math.max(bounce,b.vel.y);
    }
    check(diff<.00001,'Прогноз на 75 шагов совпал с матчем');
    return {x:b.mesh.position.x,bounce,power:passPower(16,5),time:passTime(16,17)};
  }
  try {
    selector.value='dry';
    selector.dispatchEvent(new Event('change'));
    const dry=simulate(false,0), high=simulate(false,5), low=simulate(true,5), wet=simulate(true,0);
    check(wet.x>dry.x && wet.time<dry.time && wet.power<dry.power,'Мяч лучше скользит, футболист смягчает передачу');
    check(low.bounce<high.bounce && low.bounce>0,'Ниже первый отскок');
    check(!d.midges.points.visible && r.rain.visible,'Капли вместо мошкары');
    r.reset();
    // Медленный перенос опоры. Вне лужи он не взбивает фонтан.
    const sole={onGrass:true,side:1,toe:{getWorldPosition(out){return out.set(5,.055,1);}}};
    const walker={vel:{x:.9,z:0},steps:{limbs:[sole]},group:{position:{y:0}}};
    const slow={state:'play',replay:{elapsed:.1},allPlayers:[walker],ball:{mesh:b.mesh}};
    r.step(slow);
    check(!r.count,'Спокойный шаг по траве без фонтана');
    sole.onGrass=false;r.step(slow);
    sole.onGrass=true;sole.toe.getWorldPosition=out=>out.set(51,.042,0);
    r.step(slow);r.step(slow);
    check(r.count===1 && r.log[7]<.38,'При медленном переносе опоры в луже одна небольшая волна');
    r.reset();
    const mud=m.allPlayers[0].kitMesh.material.userData.mud;
    r.mark(2,{x:5,z:1},2,4,.68,.14,.54,false,mud,-1);
    r.mark(2.1,{x:51,z:0},2,4,.68,.14,.54,false,mud,1);
    r.update(camera,crt.height,2.15,null);
    check(r.motion.getW(1)>r.motion.getW(0)*1.3,'По воде брызг больше, чем в середине прохода');
    check(mud.x>.12 && mud.x>mud.y*4,'Грязь попала на ту гетру, которая прошла по жидкой земле');
    const stain=mud.clone();
    const savedSpray=r.excerpt(2.05,3.1);
    check(savedSpray.count===2 && savedSpray.bytes>0,'У эпизода своя история касаний перед началом записи');
    r.update(camera,crt.height,1.9,null);
    check(!mud.x && !mud.y,'До касания обе ноги чистые');
    r.update(camera,crt.height,2.15,null);
    check(stain.equals(mud),'Перемотка восстанавливает влажный след');
    r.update(camera,crt.height,15,null);
    check(!mud.x && !mud.y,'Дождь смывает брызги за пределами истории');
    r.reset();
    const pos={x:0,z:0};
    for(let i=0;i<C.weather.splash.capacity+40;i++) r.mark(i/80,pos,1,0,.9,.15);
    const end=(C.weather.splash.capacity+39)/80;
    r.update(camera,crt.height,end,null);
    const count=r.spray.geometry.instanceCount;
    const born=r.origin.getZ(0);
    check(count>=48 && count<60 && born>0,'Из кольца взяты лишь летящие брызги');
    r.update(camera,crt.height,end-4,null);
    check(Math.abs(r.origin.getZ(0)-born+4)<.02,'При перемотке брызги вернулись на свои места');
    r.update(camera,crt.height,end+.7,null);
    check(!r.spray.geometry.instanceCount,'Капли вернулись на газон');
    r.update(camera,crt.height,end,null);
    check(r.origin.getZ(0)===born && r.spray.geometry.instanceCount===count,'Повтор той же позы после перемотки');
    r.update(camera,crt.height,2.15,null,savedSpray);
    check(r.spray.geometry.instanceCount===2 && r.origin.getX(1)===51 && stain.equals(mud),
      'Сохранённый гол помнит воду и следы на гетрах после перезаписи живого кольца');
    r.update(camera,crt.height,end,null);
    check(r.spray.geometry.instanceCount===count && !mud.x && !mud.y,'После просмотра вернулись брызги матча');
    set(false);
    check(!r.rain.visible && !r.spray.visible,'Сухой газон отключает обе отрисовки');
    return {checks,dry,wet,low,high};
  } finally {
    r.reset();
    b.reset();
    selector.value=old;
    selector.dispatchEvent(new Event('change'));
    options.forEach((k,i)=>saved[i]==null?localStorage.removeItem(k):localStorage.setItem(k,saved[i]));
  }
}

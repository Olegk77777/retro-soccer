// Единственный набор полей для быстрого выбора, настроек и матча.
// Пока строится стадион, меняются только параметры. При подключении
// применяем актуальные значения, не читаем старые из URL второй раз.
import {CONFIG} from './config.js';
import {applyDifficulty,buildFoeDefence,LEVELS,DEFAULT_LEVEL} from './difficulty.js';
import {chooseConditions,randomConditions} from './conditions.js';
import {mountPicture} from './picture.js';
import {el,pressed,stepValue} from './menu-ui.js';
import {flags} from './settings.js';
import {forceAudio} from './audioctx.js';

const roofs=await fetch('./data/stadiums.json'+new URL(import.meta.url).search)
  .then(r=>r.json()).catch(()=>({arc:{...CONFIG.atmosphere.roof,label:'АРКА'}}));
const field=name=>el('set-'+name);
const title=text=>text[0]+text.slice(1).toLowerCase();

function controls(menu) {
  const attach=[];
  function get(name) {
    try {return localStorage.getItem('f98.'+name);}
    catch {menu.storageWarning();return null;}
  }
  function remember(name,value) {
    try {
      if(value===null)localStorage.removeItem('f98.'+name);
      else localStorage.setItem('f98.'+name,String(value));
    } catch {menu.storageWarning();}
  }
  function save(name,value,param=name) {
    remember(name,value);
    if(!menu.query.has(param) && !menu.query.has(name))return;
    const url=new URL(location.href);
    for(const key of [param,name]){
      menu.query.delete(key);
      url.searchParams.delete(key);
    }
    history.replaceState(history.state,'',url);
  }
  function load(name,key=name) {
    const sel=field(name);
    const requested=[menu.query.get(key),get(key)].find(v=>[...sel.options].some(o=>o.value===v));
    if(requested!=null)sel.value=requested;
    return sel;
  }
  function select(name,key,apply) {
    const sel=load(name,key);
    const update=()=>apply(sel.value,menu.game);
    update();
    attach.push(update);
    sel.addEventListener('change',()=>{
      save(key,sel.value);
      update();
      menu.game?.crt.cut();
    });
  }
  function range(name,key,initial,apply) {
    const slider=field(name),out=field(name+'-val');
    const saved=key?get(key):null;
    slider.value=saved!==null && +saved>=+slider.min && +saved<=+slider.max?saved:initial;
    function update(write=false) {
      const n=slider.valueAsNumber;
      out.textContent=apply(n,menu.game,write)??n+'%';
      slider.style.setProperty('--fill',100*(n-slider.min)/(slider.max-slider.min)+'%');
      slider.setAttribute('aria-valuetext',out.textContent);
      if(write && key)remember(key,n);
    }
    update();
    attach.push(()=>update());
    slider.addEventListener('input',()=>update(true));
    return (n,write=false)=>{slider.value=n;update(write);};
  }
  return {get,remember,save,load,select,range,onAttach:fn=>attach.push(fn),connect:()=>attach.forEach(fn=>fn(menu.game))};
}

function difficulty(menu,{range,load,remember,save,select,get}) {
  const sel=field('difficulty');
  for(const level of LEVELS)sel.add(new Option(title(level.name),level.id));
  sel.value=DEFAULT_LEVEL;
  load('difficulty');
  applyDifficulty(sel.value);
  const mine=get('assistOwner')===sel.value;
  const sliders=[];
  for(const [name,key,assist] of [
    ['assist','shotAssist',CONFIG.shot.assist],['pass-assist','passAssist',CONFIG.ai.humanPass.assist],
  ]) {
    const last=Number(get(key));
    const value=mine && last>=10 && last<=30?last:Math.round(assist.level*100);
    const update=range(name,null,value,(n,_,write)=>{
      assist.level=n/100;
      if(write)remember('assistOwner',sel.value);
    });
    sliders.push({assist,update,key});
  }
  sel.addEventListener('change',()=>{
    save('difficulty',sel.value);
    applyDifficulty(sel.value);
    for(const {assist,update} of sliders)update(Math.round(assist.level*100));
    // Меняя один регулятор позже, не оживляем второй от другого уровня.
    remember('assistOwner',null);
    for(const team of menu.game?.match.teams||[])team._defFoe=buildFoeDefence(sel.value);
  });
  // Пара хранится целиком, даже если тронули только один ползунок.
  for(const id of ['assist','pass-assist'])field(id).addEventListener('input',()=>{
    for(const {key,assist} of sliders)remember(key,Math.round(assist.level*100));
  });
  for(const [name,key] of [['stick-moves','stickMoves'],['auto-moves','autoMoves']])
    select(name,key,(v,g)=>{
      if(!g)return;
      g.input[key]=v==='1';
      g.input.turn.reset();
    });
}

function environment(menu,{select,load,range,save,remember,onAttach,get}) {
  const modes=CONFIG.atmosphere.lighting.modes;
  const light=field('light'), weather=field('weather'), conditions=field('conditions');
  for(const [id,mode] of Object.entries(modes))light.add(new Option(title(mode.label),id));
  light.value=CONFIG.atmosphere.lighting.default;
  load('light');load('weather');
  for(const [id,roof] of Object.entries(roofs))field('roof').add(new Option(title(roof.label),id));
  const roof=()=>roofs[field('roof').value];
  select('roof','roof',(_,game)=>{
    if(game && game.roof!==roof()){
      game.scene.userData.setRoof(roof());
      game.roof=roof();
    }
  });
  select('sky','sky',(v,g)=>{if(g)g.scene.userData.light.skyMode=v;});
  select('shade','shade',(v,g)=>g?.scene.userData.light.setShade(+v));
  const kit=()=>field('kit').value==='auto' ? (weather.value==='snow'?'winter':'short'):field('kit').value;
  select('kit','kit',(_,g)=>g?.match.changes.dress(kit()));
  const texture=CONFIG.atmosphere.pitchTexture;
  for(const p of texture.patterns)field('pitch-pattern').add(new Option(title(p.label),p.id));
  field('pitch-pattern').value=texture.defaultPattern;
  select('pitch-pattern','pitchPattern',(v,g)=>g?.scene.userData.setPitchPattern(v));

  const wear=field('wear');
  for(const v of [0,25,50,75,100])wear.add(new Option(v+'%',v));
  wear.value=String(CONFIG.atmosphere.pitchWear.default*100);
  select('wear','pitchWear',(v,g)=>{
    el('key-pitch').querySelector('b').textContent=v+'%';
    g?.scene.userData.setPitchWear(+v/100);
  });
  el('key-pitch').onclick=()=>stepValue(wear,1);
  range('pyro','pyro',100,(v,g)=>{
    g?.scene.userData.flares?.setLevel(v/100);
    g?.scene.userData.confetti?.setLevel(v/100);
    return +v===0?'Выкл':v+'%';
  });

  const [time,sky]=(get('lastConditions')||'').split(' ');
  let previous={light:time,weather:sky};
  function present(random) {
    const game=menu.game;
    // До выхода с обложки даже предпросмотр стадиона и форма используют
    // прежнюю пару. Отмена и перезагрузка не расходуют жеребьёвку.
    const surprise=random && menu.open;
    const p=random && !menu.open ? chooseConditions(previous) : {light:light.value,weather:weather.value};
    light.closest('.option').hidden=weather.closest('.option').hidden=surprise;
    light.value=p.light;
    weather.value=CONFIG.weather.mode=p.weather;
    conditions.value=random?'random':'manual';
    field('shade').disabled=field('sky').disabled=!surprise && !modes[p.light].sun;
    pressed(el('random-conditions'),random);
    if(!menu.open) {
      previous=p;
      remember('lastConditions',p.light+' '+p.weather);
    }
    if(game) {
      const d=game.scene.userData;
      d.rain.set(CONFIG.weather.wet);
      d.winter.set(p.weather==='snow');
      game.match.changes.dress(kit());
      d.light.select(p.light);
      game.crt.cut();
    }
    menu.refresh?.();
  }
  function set(random,changed) {
    const wasRandom=conditions.value==='random';
    present(random);
    save('conditions',conditions.value);
    if(!changed || wasRandom || changed===light)save('light',light.value);
    if(!changed || wasRandom || changed===weather)save('weather',weather.value);
  }
  const applyConditions=()=>present(conditions.value==='random');
  present(randomConditions(menu.query,get('conditions')));
  for(const sel of [weather,light])sel.addEventListener('change',()=>set(false,sel));
  conditions.addEventListener('change',()=>set(conditions.value==='random'));
  el('random-conditions').onclick=()=>set(conditions.value!=='random');
  onAttach(game=>{
    applyConditions();
    game.match.onRematch=()=>{
      game.scene.userData.rain.reset();
      game.scene.userData.winter.reset();
      applyConditions();
    };
  });
  return {roof,kit,applyConditions};
}

function sound(menu,{range}) {
  const a=CONFIG.audio;
  const sliders=[];
  let muted;
  for(const [name,initial] of [['voice',a.commentary.volume],['crowd',a.master],
    ['field',a.field.volume],['ref',a.field.referee]]) {
    const slider=field(name);
    const update=range(name,name+'Vol',initial*100,(n,g)=>{
      g?.volume(name,n/100);
      return n?n+'%':'Выкл';
    });
    sliders.push({slider,update,initial});
    let ready;
    slider.addEventListener('input',()=>{
      muted=null;
      if(!menu.open && +slider.value>0)ready=forceAudio();
      if(menu.open)menu.sound(!silent());
    });
    slider.addEventListener('change',()=>ready?.then(ok=>{
      if(ok && !menu.open && menu.settings.opened() && +slider.value>0)menu.game.preview(name);
    }));
  }
  const silent=()=>sliders.every(s=>+s.slider.value===0);
  function defaults() {
    muted=null;
    for(const {initial,update} of sliders)update(initial*100,true);
    if(menu.open)menu.sound(true);else forceAudio();
  }
  if(silent())menu.sound(false);
  el('sound-defaults').onclick=defaults;
  return {
    mix(on){
      if(!on) {
        muted=sliders.map(s=>s.slider.value);
        for(const {update} of sliders)update(0);
      }else if(silent())defaults();
    },
    unmix(){
      if(muted)sliders.forEach(({update},i)=>update(muted[i]));
      else menu.sound(!silent());
      muted=null;
    },
  };
}

export function preferences(menu) {
  const fields=controls(menu);
  const {select,range}=fields;
  select('duration','duration',v=>{CONFIG.match.realMinutes=+v;});
  range('tempo','gameSpeed2',Math.round(CONFIG.gameSpeed*100),n=>{CONFIG.gameSpeed=n/100;});
  select('angle','angle',(v,g)=>{
    // В метрах регулируется только физический подлёт к дальней бровке.
    const far=field('far');
    far.disabled=v==='stand' || v==='aerial';
    far.closest('.option').hidden=far.disabled;
    g?.broadcast.setAngle(v);
  });
  range('far','farApproach',CONFIG.camera.farApproach,n=>{CONFIG.camera.farApproach=n;return n+' м';});
  select('radar','radar',(v,g)=>g?.radar.setEnabled(v==='1'));
  select('haptics','haptics',v=>{CONFIG.haptics.level=+v;});
  menu.flags={};
  for(const [,id] of flags)select(id,id,v=>{menu.flags[id]=v==='1';});
  difficulty(menu,fields);
  const stadium=environment(menu,fields);
  mountPicture(fields,menu);
  return {...stadium,...sound(menu,fields),connect:fields.connect,get:fields.get,remember:fields.remember};
}

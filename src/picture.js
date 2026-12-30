// Регуляторы на паузе и на корпусе синхронны. Пресет задаёт характер
// трансляции, три независимые поправки действуют поверх любого канала.
import {CONFIG} from './config.js';
import {displayChoice} from './resolution.js';
import {Knob} from './tvset.js';
import {el,stepValue} from './menu-ui.js';

const data=await fetch('./data/tv-presets.json').then(r=>r.json()).catch(()=>null);
const presets=data?.presets.filter(p=>!p.hidden)||[];

export function mountPicture(fields,menu) {
  const {select,range,remember,onAttach,get}=fields;
  const grade='2026-07-28';
  if(get('gradeBase')!==grade) {
    for(const key of ['gain','contrast','color'])remember('knob.'+key,null);
    remember('gradeBase',grade);
  }

  const sharp=el('set-sharp'),keySharp=el('key-sharp');
  for(const [h,name] of CONFIG.render.heights)sharp.add(new Option(name,h));
  const hint=menu.query.get('resolution')??menu.query.get('renderHeight');
  sharp.value=String(displayChoice(hint,get('renderHeight')));
  sharp.addEventListener('change',()=>{
    fields.save('renderHeight',sharp.value,'resolution');
    menu.relayout?.();
    menu.game?.crt.cut();
  });
  keySharp.onclick=()=>stepValue(sharp,1);

  select('fps','fps',(value,game)=>{
    if(game)game.showFPS(value==='1');
  });

  if(presets.length) {
    const channel=el('set-channel');
    for(const p of presets)channel.add(new Option(p.name,p.id));
    const def=Math.max(0,presets.findIndex(p=>p.id===data.default));
    channel.selectedIndex=def;
    const dial=new Knob(el('knob-channel'),{
      min:0,max:presets.length-1,step:1,def,value:def,format:i=>presets[i].name,
      onChange:i=>{channel.selectedIndex=i;channel.dispatchEvent(new Event('change'));},
    });
    select('channel','tvPreset',(_,game)=>{
      dial.set(channel.selectedIndex,false);
      game?.crt.setPreset(presets[channel.selectedIndex]);
    });
  } else {
    el('set-channel').closest('.option').hidden=true;
    el('knob-channel').hidden=true;
  }
  select('exposure','exposure',(v,game)=>{
    if(game)game.crt.iris.auto=v==='auto';
  });
  const knobs={};
  for(const key of ['gain','contrast','color']) {
    const slider=el('set-'+key),saved=get('knob.'+key);
    const value=saved===null?1:Number(saved);
    const format=v=>{
      const n=Math.round((v-1)*20);
      return n>0?'+'+n:String(n);
    };
    const dial=knobs[key]=new Knob(el('knob-'+key),{
      min:slider.min/100,max:slider.max/100,def:1,value:Number.isFinite(value)?value:1,format,
      onChange:v=>{
        slider.value=Math.round(v*100);
        slider.dispatchEvent(new Event('input'));
      },
    });
    range(key,null,dial.value*100,(n,game,save)=>{
      const v=n/100;
      // При вращении не теряем дробную часть угла до следующего деления.
      if(Math.round(dial.value*100)!==n)dial.set(v,false);
      game?.crt.setKnobs({[key]:v});
      if(save)remember('knob.'+key,v.toFixed(3));
      return format(v);
    });
  }
  el('picture-defaults').onclick=()=>{
    for(const dial of Object.values(knobs))dial.set(1);
  };
  onAttach(game=>game.crt.cut());
}

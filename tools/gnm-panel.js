// Испытание модели в студии. Таблица движений загружается только по запросу.
import {loadClip,sampleClip} from './gnm-clip.js?v=receive143';
import {bindRig,readRig,withHeadPose} from './gnm-face.js?v=receive143';

const $=id=>document.getElementById(id);
const DEMO_FPS=30, DEMO_LENGTH=8;
const labels={
  brow_lowerer:'Нахмурить бровь',cheek_puff:'Надуть щёку',cheek_raiser:'Поднять щёку',
  cheek_suck:'Втянуть щёку',chin_raiser_b:'Подбородок снизу',chin_raiser_t:'Подбородок сверху',
  dimpler:'Ямочка',eyes_closed:'Закрыть глаз',eyes_look_down:'Взгляд вниз',
  eyes_look_left:'Взгляд влево',eyes_look_right:'Взгляд вправо',eyes_look_up:'Взгляд вверх',
  inner_brow_raiser:'Начало брови вверх',jaw_drop:'Открыть рот',jaw_sideways_left:'Челюсть влево',
  jaw_sideways_right:'Челюсть вправо',jaw_thrust:'Челюсть вперёд',lid_tightener:'Прищуриться',
  lip_corner_depressor:'Уголок рта вниз',lip_corner_puller:'Уголок рта вверх',
  lip_funneler:'Вытянуть губу',lip_pressor:'Прижать губы',lip_pucker:'Губы трубочкой',
  lip_stretcher:'Растянуть губы',lip_suck:'Втянуть губу',lip_tightener:'Напрячь губы',
  lips_toward:'Сомкнуть губы',lower_lip_depressor:'Нижняя губа вниз',mouth_left:'Рот влево',
  mouth_right:'Рот вправо',nose_wrinkler:'Сморщить нос',outer_brow_raiser:'Конец брови вверх',
  upper_lid_raiser:'Поднять веко',upper_lip_raiser:'Верхняя губа вверх',
  tongue_out:'Высунуть язык',tongue_left:'Язык влево',tongue_right:'Язык вправо',
  tongue_up:'Язык вверх',tongue_down:'Язык вниз',
};
function label(name){
  if(labels[name])return labels[name];
  const [,key,side,lip]=name.match(/(.+)_([lr])([bt]?)$/);
  return labels[key]+' · '+(side==='l'?'слева':'справа')+(lip==='b'?' внизу':lip?' вверху':'');
}

// Контрольные сочетания для проверки сетки. Это синтетическая проба,
// без записи с камеры. Для всех игроков совпадают значения и время.
export function sampleDemo(time,rig,out) {
  const t=time%DEMO_LENGTH;
  const ramp=(x,a,b)=>{const u=Math.min(1,Math.max(0,(x-a)/(b-a)));return u*u*(3-2*u);};
  const pulse=(a,b,c,d)=>ramp(t,a,b)*(1-ramp(t,c,d));
  const smile=pulse(.42,1.55,2.37,3.32);
  const call=pulse(3.46,3.93,4.65,5.57);
  const tense=pulse(5.75,6.22,6.65,7.81);
  const blink=pulse(2.74,2.81,2.84,2.95)+pulse(5.41,5.47,5.49,5.63);
  const look=pulse(2.88,3.03,3.96,4.26);
  const moves={
    jaw_drop:.17*smile+call*(.67+.12*Math.sin((t-3.8)*9)),
    upper_lip_raiser:.25*smile+.40*call, lower_lip_depressor:.22*call,
    lip_corner_puller:.64*smile+.12*call,cheek_raiser:.48*smile+.17*call,
    lid_tightener:.23*smile+.36*tense,eyes_closed:blink,eyes_look_left:look*.54,
    eyes_look_right:.42*pulse(5.47,5.63,6.55,6.78),
    outer_brow_raiser:.18*smile+.65*call,inner_brow_raiser:.31*call,
    brow_lowerer:.68*tense,lip_pressor:.40*tense,nose_wrinkler:.19*tense,
    tongue_up:.25*call,
  };
  rig.forEach(({name},i)=>{
    const value=moves[name]??moves[name.replace(/_[lr]$/,'')]??0;
    out[i]=value*(name==='lip_corner_puller_r'?.78:1);
  });
}

export function makePanel(play,selected) {
  const picker=$('gnm-muscle'), weight=$('gnm-weight'), info=$('gnm-info'), time=$('gnm-time');
  const save=$('gnm-save'),frame=$('gnm-frame');
  const settings=new Float32Array(68);
  let table, renderPose, pending, toHead, clip, age=0, demo=true, revision=0;
  function mode(auto,file=null,keep=false) {
    demo=auto;clip=file;age=0;revision++;
    if(!keep)settings.fill(0);
    $('gnm-demo').setAttribute('aria-pressed',String(auto));
    save.textContent=auto?'Скачать демо для ПК · NPZ':clip?'Скачать с лицом игрока · NPZ':'Скачать позу для ПК · NPZ';
    const count=demo?DEMO_LENGTH*DEMO_FPS:clip?.count??1;
    time.parentElement.hidden=count===1;
    time.max=count-1;
    time.value=0;
    frame.textContent='1 / '+count;
    info.removeAttribute('data-error');
    info.textContent=auto?'Проба мимики · 8 секунд':clip?
      (clip.pca?'GNM Head':'OpenXR')+' · '+Number(clip.fps.toFixed(3))+' кадр/с':'Можно сочетать несколько движений.';
  }
  function problem(e) {
    info.dataset.error='';
    info.textContent=e.message||'Не удалось прочитать клип';
  }
  async function load(face) {
    if(table)return;
    info.textContent='Загружаем движения…';
    try {
      const response=await (pending??=fetch('./models/gnm-face.bin?v=receive143').then(r=>{
        if(!r.ok)throw Error('Не удалось открыть таблицу GNM');
        return r.arrayBuffer();
      }));
      if(table)return;
      table=readRig(response,face.geometry.attributes.position.array);
      renderPose=bindRig(face.geometry,table);
      for(const {name} of table)picker.add(new Option(label(name),name));
      picker.value='jaw_drop';
      save.disabled=false;
      mode(true);
    } catch(e) {pending=null;problem(e);}
  }
  $('gnm-demo').onclick=()=>{mode(true);play(true);};
  $('gnm-clear').onclick=()=>mode(false);
  $('gnm-open').onclick=()=>$('gnm-file').click();
  save.onclick=async()=>{
    const {shape,id}=selected();
    const fps=DEMO_FPS,count=demo?DEMO_LENGTH*fps:1;
    const motion=clip??{count,fps,values:demo?new Float32Array(68*count):settings.slice()};
    const kind=demo?'demo':clip?'clip':'pose';
    if(demo)for(let i=0;i<count;i++)sampleDemo(i/fps,table,motion.values.subarray(i*68,i*68+68));
    save.disabled=true;
    try {
      const {archive,makeHead}=await import('./gnm-export.js?v=receive143');
      if(!toHead) {
        const r=await fetch('./models/gnm-head.bin?v=receive143');
        if(!r.ok)throw Error('Не удалось открыть таблицу GNM Head');
        toHead=makeHead(await r.arrayBuffer());
      }
      const data=archive(toHead(shape,table,motion));
      const link=document.createElement('a');
      const url=URL.createObjectURL(new Blob([data],{type:'application/octet-stream'}));
      link.href=url;
      link.download='football98-'+id+'-gnm-v4-'+kind+'.npz';
      link.click();
      setTimeout(()=>URL.revokeObjectURL(url),30000);
    } catch(err) {problem(err);}
    finally {save.disabled=false;}
  };
  $('gnm-file').onchange=async e=>{
    const file=e.target.files[0];
    e.target.value='';
    if(!file||!table)return;
    const token=++revision;
    info.removeAttribute('data-error');
    info.textContent='Читаем мимику на этом устройстве…';
    try {
      const data=await loadClip(file,table,()=>token===revision);
      if(token!==revision)return;
      mode(false,data);
      play(data.count>1);
    } catch(err) {if(token===revision)problem(err);}
  };
  time.oninput=()=>{
    play(false);
    age=+time.value/(clip?.fps??DEMO_FPS);
  };
  function show(){
    if(picker.selectedIndex<0)return;
    const value=String(Math.round(100*settings[picker.selectedIndex]));
    if(weight.value!==value)weight.value=value;
    const label=$('gnm-value');
    if(label.textContent!==value+' %')label.textContent=value+' %';
    if(picker.title!==picker.value)picker.title=picker.value;
  }
  picker.onchange=show;
  weight.oninput=()=>{
    if(!table)return;
    const value=+weight.value/100;
    if(demo||clip)mode(false,null,true);
    if(picker.value.startsWith('tongue_') && settings[24]<.48) settings[24]=.86;
    if(picker.value==='lips_toward' && !settings[24])settings[24]=.52;
    settings[picker.selectedIndex]=value;
    show();
  };
  return {
    load,
    step(h){age+=h;},
    pose(head,draw){return withHeadPose(head,clip,age,draw);},
    paint(face,draw) {
      if(!renderPose)return draw();
      if(demo)sampleDemo(age,table,settings);
      if(clip||demo){
        const count=clip?.count??DEMO_LENGTH*DEMO_FPS,fps=clip?.fps??DEMO_FPS;
        const t=age%(count/fps);
        if(clip)sampleClip(clip,t,settings);
        const n=Math.min(count-1,Math.round(t*fps));
        if(+time.value!==n)time.value=n;
        const str=(n+1)+' / '+count;
        if(frame.textContent!==str)frame.textContent=str;
      }
      show();
      return renderPose(face,settings,draw,clip?.pca);
    },
  };
}

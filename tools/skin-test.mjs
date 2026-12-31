// Сопоставляем точки с теми же углами и высотами, которые заданы в build_head.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sheets, project, W, H, SPAN } from './bake-faces.mjs';
import { sampleExpression, shotFocus, afterGoal, shoutPause } from '../src/expression.js';

const json=file=>JSON.parse(readFileSync(new URL('../'+file,import.meta.url)));
const ids=Object.keys(sheets);
test('Все 22 игрока получают собственный рисунок кожи в обоих паках',()=>{
  assert.equal(ids.length,22);
  for(const pack of ['retro-legends','wc98-real']) {
    const looks=['home','away'].flatMap(side=>json('data/packs/'+pack+'/teams/'+side+'.json').squad);
    assert.deepEqual(looks.map(p=>p.face).sort(),ids.slice().sort());
    for(const key of ids) {
      const jpg=readFileSync(new URL('../textures/faces/'+key+'.jpg',import.meta.url));
      assert.equal(jpg.readUInt16BE(0),0xffd8);
      assert.ok(jpg.length<180000 && jpg.length>5000);
    }
  }
});

test('Уголки рта, зрачки и ноздри попадают в координаты модели, на коже нет открытого глаза',()=>{
  for(const key of ids){
    const {eyes,nose,mouth}=sheets[key];
    assert.ok(W>=512 && H>=448);
    for(const sign of [-1,1]) {
      const i=+(sign>0), e=eyes[i];
      const lid=project(key,sign*.425,0);
      assert.ok(Math.abs(lid.x-e[2])<1, key);
      // Глазное яблоко рисуется отдельно. Внутри щели допустима только кожа.
      assert.ok(lid.y<e[3]-2,key);
      const lip=project(key,sign*.395,-62);
      assert.ok(Math.hypot(lip.x-mouth[4*i],lip.y-mouth[4*i+1])<1,key);
      const wing=project(key,sign*.153,-37.9);
      assert.ok(Math.hypot(wing.x-nose[2*i],wing.y-nose[2*i+1])<1,key);
    }
    for(let a=-1.25;a<1.25;a+=.03) for(let y=-110;y<49;y+=1.25) {
      const pt=project(key,a,y);
      assert.ok(Number.isFinite(pt.x+pt.y+pt.fade) && pt.fade>=0 && pt.fade<=1);
    }
  }
});

test('Карта закрывает голову от уха до уха, бейк и шейдер читают одни границы',()=>{
  const face=readFileSync(new URL('../src/face.js',import.meta.url),'utf8');
  const [angle,top,bottom]=face.match(/PRINT=\{angle:([\d.]+), top:(-?\d+), bottom:(-?\d+)\}/).slice(1).map(Number);
  assert.deepEqual({angle,top,bottom},SPAN);
  // Ухо стоит на 1,4 рад, волосы начинаются не выше 65 мм над глазами.
  assert.ok(angle>1.6 && top>=70 && bottom<=-114);
  for(const key of ids) {
    const jpg=readFileSync(new URL('../textures/faces/'+key+'.jpg',import.meta.url));
    let at=2;
    while(jpg[at+1]!==0xc0) at+=2+jpg.readUInt16BE(at+2);
    assert.deepEqual([jpg.readUInt16BE(at+7),jpg.readUInt16BE(at+5)],[W,H],key);
    // Сам снимок не заходит туда, где кожа повёрнута ребром или кончился кадр.
    assert.equal(project(key,1.2,-20).fade,0);
    assert.equal(project(key,0,60).fade,0);
    assert.ok(project(key,.6,-30).fade>.95,key);
  }
});

function read(t,effort=0,cheer=0,x=.02,y=-.04,dist=7,seed=.38,focus=0,reaction=0){
  const face={set(a,b,c,d){this.values=[a,b,c,d];}};
  const gaze={...face},mouth={...face},muscles={...face};
  sampleExpression(gaze,mouth,face,t,seed,effort,cheer,x,y,.92,dist,focus,muscles,reaction);
  return [...gaze.values.slice(0,3),...mouth.values.slice(0,3),...face.values,...muscles.values];
}
test('Шаг до удара, контакт и проводка отражаются на бровях и губах',()=>{
  const shot={wind:.73};
  assert.ok(shotFocus(shot)>.6);
  shot.wind=0;
  shot.kick={t:.01,life:.42,pace:.9,shot:true};
  const high=shotFocus(shot);
  assert.ok(high>.8 && high<=1);
  shot.kick.t=.4;
  assert.ok(shotFocus(shot)<.02 && shotFocus(null)===0);
  const neutral=read(.91,.84),hit=read(.91,.84,0,.02,-.04,7,.38,high);
  assert.ok(hit[3]<neutral[3]*.45 && hit[4]>neutral[4] && hit[10]>.82);
  const shout=read(.91,.84,.9);
  assert.ok(shout[11]>.58 && shout[10]<.1 && neutral[11]<.05);
});
test('В альбоме, матче и на стенде одна версия модели, паков и модулей лица',()=>{
  const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
  const version=read('src/player.js').match(/models\/player\.glb\?v=([\w-]+)/)[1];
  assert.ok(read('src/pack.js').includes("'?v="+version+"'"));
  for (const page of ['index.html','tools/model-preview.html']) {
    const {imports}=JSON.parse(read(page).match(/<script type="importmap">([^<]+)<\/script>/)[1]);
    const modules=['gaze','headshape','expression','celebration','face','hair','hair-fibres',
      'hair-groom','hair-light','hair-motion','frame-blend','pack','roles','player','sleeves','replay',
      'ai/team','ai/fieldplayer','ai/patterns','ai/shape','ai/cover','match-random','setpieces',
      'skills','lineup','dossier','album','game-plan','touch','touch-pad','difficulty'];
    if(page==='index.html') modules.push('stickers');
    for(const key of modules) {
      const name='./src/'+key+'.js';
      assert.equal(imports[name],name+'?v='+version,page+' '+key);
    }
  }
  assert.ok(read('src/hair.js').includes('locks.png?v='+version));
  const atlas=readFileSync(new URL('../textures/faces/locks.png', import.meta.url));
  assert.equal(atlas.toString('ascii',1,4),'PNG');
  assert.deepEqual([atlas.readUInt32BE(16),atlas.readUInt32BE(20)],[1024,1024]);
  for(const name of ['irises','pores','strands']){
    const file=readFileSync(new URL('../textures/faces/'+name+'.jpg',import.meta.url));
    assert.equal(file.readUInt16BE(0),0xffd8);
    assert.equal(file.readUInt16BE(file.length-2),0xffd9);
  }
});

test('Индивидуальная посадка глаз и очертания лица сохраняются при смене пака',()=>{
  const poses=new Set();
  for(const side of ['home','away']) {
    const original=json('data/packs/wc98-real/teams/'+side+'.json').squad;
    for(const p of json('data/packs/retro-legends/teams/'+side+'.json').squad){
      assert.match(p.iris,/^#[0-9a-f]{6}$/);
      const {head}=p;
      assert.ok(head && head.lids.length===2,p.face);
      assert.deepEqual(head,original.find(o=>o.face===p.face).head);
      for(const key of ['jaw','orbit','cheek','profile','wing','lips','chin','mouth'])
        assert.ok(Math.abs(head[key])<=1,p.face+' '+key);
      for(const lid of head.lids) assert.ok(lid>=0 && lid<=.26);
      assert.ok(Math.abs(head.lids[1]-head.lids[0])<.09);
      poses.add([head.orbit,...head.lids].join('/'));
    }
  }
  assert.equal(poses.size,22);
});

test('Гол даёт разные реакции обеих команд. Во время короткого вдоха улыбка остаётся',()=>{
  const team={}, scorer={team}, a={team,homeIdx:3}, b={team,homeIdx:6}, keeper={team:{},isKeeper:true};
  const party={scorer,team,joiners:[a,b],t:.66};
  const reaction=p=>afterGoal(party,p,5);
  assert.ok(reaction(a)>reaction(b));
  assert.ok(reaction(keeper)<0);
  assert.ok(shoutPause(1)<.5 && shoutPause(1.6)===1);
  party.t=2.6;
  const face=p=>read(2.6,.4,0,.02,-.04,7,.38,0,reaction(p));
  assert.ok(face(scorer)[11]>.55 && face(scorer)[5]===0);
  assert.ok(face(a)[11]>.4 && face(keeper)[11]<-.15 && face(keeper)[1]>face(a)[1]);
  party.t=5;
  for(const p of [a,b,keeper,scorer]) assert.equal(reaction(p),0);
});

test('Взгляд привязан к позе и записанному времени. Монтаж и другая частота кадров не меняют лицо',()=>{
  const clip=[];
  for(let i=0;i<500;i++)clip.push(read(i/30,.6));
  for(let i=499;i>=0;i-=3) {
    assert.deepEqual(read(i/30,.6),clip[i]);
    assert.ok(clip[i].every(Number.isFinite));
  }
  assert.ok(clip.filter(x=>x[2]>.93).length>=3);
  const a=read(1,0,0,.75,.8),b=read(1,0,0,-.75,-.8);
  assert.ok(a[0]>.2 && b[0]<-.2 && a[1]<-.15 && b[1]>.15);
  assert.ok(read(1,0,0,0,0,1)[6]>read(1,0,0,0,0,14)[6]);
});
test('Моргание до смыкания, прищур от усилия, движение губ при вдохе и крике',()=>{
  for(const seed of [.02,.42,.71,.98]) {
    const t=3.15+seed*1.93-.34-seed*3.7;
    const f=(dt,e=0,c=0)=>read(t+dt,e,c,.02,-.03,8,seed);
    const blink=[0,.025,.07,.122,.2].map(t=>f(t)[2]);
    assert.ok(blink[0]<.01 && blink[1]>.05 && blink[2]>.97 && blink[3]>.1 && blink[4]<.02);
    const rest=f(.56), sprint=f(.56,1), goal=f(.56,0,1);
    assert.ok(sprint[3]>rest[3] && sprint[4]>rest[4] && goal[5]===1);
    assert.ok(Math.abs(f(.31,0,1)[8]-f(.92,0,1)[8])>.001);
  }
});

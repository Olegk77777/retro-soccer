// Ламповое табло на кромке крыши за воротами. На стадионах девяностых счёт
// набирали обычными лампами: буквы из точек, тёплый свет, чёрный корпус.
// Перерисовываем только при смене минуты, счёта и в первые секунды гола.
import * as THREE from 'three';
import { CONFIG } from './config.js';

const W=112, H=40;            // ламп по ширине и высоте
const lampShader=/* glsl */`
  vec2 q=vMapUv*vec2(${W}.,${H}.);
  float pixel=max(fwidth(q.x),fwidth(q.y));
  float lamp=1.-smoothstep(.20,.46,length(fract(q)-.5));
  // Издали отдельной лампы не видно, остаётся ровная светящаяся буква.
  lamp=mix(lamp,.42,smoothstep(.35,.9,pixel));
  float on=diffuseColor.r;
  outgoingLight=vec3(.012,.011,.010)+vec3(.028,.024,.018)*lamp+vec3(1.,.63,.20)*(on*lamp*uGlow);
`;

export class Scoreboard {
  constructor(scene,teams) {
    this.teams=teams;
    this.canvas=document.createElement('canvas');
    this.canvas.width=W; this.canvas.height=H;
    this.ctx=this.canvas.getContext('2d',{willReadFrequently:true});
    this.map=new THREE.CanvasTexture(this.canvas);
    this.map.minFilter=THREE.LinearMipmapLinearFilter;
    this.map.magFilter=THREE.NearestFilter;
    this.map.anisotropy=4;
    this.glow={value:3.2};
    const face=new THREE.MeshBasicMaterial({map:this.map,fog:true});
    face.onBeforeCompile=shader=>{
      shader.uniforms.uGlow=this.glow;
      shader.fragmentShader='uniform float uGlow;\n'+shader.fragmentShader.replace('#include <opaque_fragment>',
        lampShader+'\n#include <opaque_fragment>');
    };
    const C=CONFIG.atmosphere.scoreboard;
    const group=this.group=new THREE.Group();
    const screen=new THREE.Mesh(new THREE.PlaneGeometry(C.width,C.width*H/W),face);
    screen.position.z=.36;
    const steel=new THREE.MeshLambertMaterial({color:0x23272c});
    const box=new THREE.Mesh(new THREE.BoxGeometry(C.width+.9,C.width*H/W+.9,.7),steel);
    group.add(box,screen);
    for(const x of [-.36,.36]) {
      const leg=new THREE.Mesh(new THREE.BoxGeometry(.28,C.hang,.28),steel);
      leg.position.set(x*C.width,(C.width*H/W+C.hang)/2,-.1);
      group.add(leg);
    }
    group.position.set(...C.at);
    group.rotation.y=-Math.PI/2;
    group.traverse(o=>{o.updateMatrix();});
    group.name='Scoreboard';
    scene.add(group);
    group.updateMatrixWorld(true);
    this.key='';
  }

  // Текст превращаем в лампы: либо горит, либо нет, без серых краёв.
  draw(home,away,score,clock) {
    const c=this.ctx;
    c.fillStyle='#000'; c.fillRect(0,0,W,H);
    c.fillStyle='#fff'; c.textBaseline='middle';
    const line=(text,x,y,size,align,max)=>{
      c.font='700 '+size+'px "Match 98 Air",Arial,sans-serif'; c.textAlign=align; c.fillText(text,x,y,max);
    };
    if(clock==='ГОЛ') line('ГОЛ!',W/2,H/2+1,34,'center',W-6);
    else {
      line(home,3,11,15,'left',74); line(away,3,29,15,'left',74);
      line(String(score[0]),W-20,11,17,'right'); line(String(score[1]),W-20,29,17,'right');
      line(clock,W-2,20,11,'right',17);
    }
    const img=c.getImageData(0,0,W,H);
    for(let i=0;i<img.data.length;i+=4) { const v=img.data[i]>105?255:0; img.data[i]=img.data[i+1]=img.data[i+2]=v; }
    c.putImageData(img,0,0);
    this.map.needsUpdate=true;
  }

  // Во время повтора табло показывает счёт прямого эфира, как и на стадионе.
  update(match,clock) {
    if(!match) return;
    const party=match.state==='goalpause' || match.state==='celebration';
    const blink=party && Math.floor(clock*2.2)%2===0;
    const minute=blink?'ГОЛ':Math.floor((match.clock||0)/60)+"'";
    const names=match._teamNames||this.teams.map(t=>t.name||'');
    const key=names.join()+match.score.join(':')+minute;
    if(key===this.key) return;
    this.key=key;
    this.draw(names[0],names[1],match.score,minute);
  }
}

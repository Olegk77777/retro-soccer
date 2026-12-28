// Мелкое движение глаз после поворота шеи. Направление и время берём
// из отрисовываемого кадра, поэтому и при перемотке взгляд следует за мячом.
import * as THREE from 'three';

const origin=new THREE.Vector3(), aim=new THREE.Vector3();
const rotation=new THREE.Quaternion();
const {smoothstep,clamp}=THREE.MathUtils;

export function updateEyes(match,camera) {
  const replay=match.replay;
  const time=replay.playing ? replay.playTime : replay.elapsed;
  for(const player of match.allPlayers) {
    const head=player._headBoneLook, mat=player.faceMesh?.material;
    if(!head || !mat?.userData.gaze) continue;
    const gaze=mat.userData.gaze;
    if(camera.position.distanceToSquared(player.group.position)>144) {
      gaze.set(0,0,0);
      continue;
    }
    head.getWorldPosition(origin);
    head.getWorldQuaternion(rotation);
    aim.subVectors(player.scanTarget||match.ball.mesh.position,origin).normalize().applyQuaternion(rotation.invert());
    // Если мяч уже за спиной или игрок празднует гол, смотрим прямо.
    const track=smoothstep(aim.z,.04,.57)*(1-(player.cheer||0));
    const seed=mat.map.userData.phase;
    const phase=(time+.34+seed*3.7)%(3.15+seed*1.93);
    const blink=smoothstep(phase,0,.062)*(1-smoothstep(phase,.078,.179));
    gaze.set(track*clamp(aim.x*1.04,-.36,.36),
      track*clamp(-aim.y*.91,-.38,.33),blink);
  }
}

export function eyeShader(shader,mat) {
  shader.uniforms.uSocket={value:mat.map.userData.socket};
  shader.uniforms.uGaze={value:mat.userData.gaze};
  shader.fragmentShader='#define FACE_DETAIL\nuniform vec4 uSocket; uniform vec3 uGaze;\n'+shader.fragmentShader
    .replace('#include <map_fragment>',/* glsl */`
      vec2 uv=fract(vMapUv);
      vec2 p=(vec2(abs(uv.x-.5),uv.y)-uSocket.xy)/uSocket.zw;
      // Края век остаются на месте, радужка движется внутри глазной щели.
      float rim=1.-smoothstep(.42,1.,length(p*vec2(1.,1.32)));
      vec2 pupil=vMapUv-uSocket.zw*uGaze.xy*rim;
      vec4 faceTexel=texture2D(map,pupil);
      vec3 skin=faceTexel.rgb;
      if(uGaze.z>.001 && abs(p.x)<1.16 && abs(p.y)<1.21) {
        float span=max(0.,1.-p.x*p.x);
        float line=mix(-.88,.59,uGaze.z)*span;
        float cover=smoothstep(-.10,.13,line-p.y)*(1.-smoothstep(.93,1.14,abs(p.x)))
          *smoothstep(-1.20,-.68,p.y)*smoothstep(.0,.30,uGaze.z);
        vec3 lid=textureLod(map,vec2(uv.x,uSocket.y+.036),1.).rgb;
        float lash=(1.-smoothstep(.05,.24,abs(line-p.y)))*uGaze.z*span;
        skin=mix(skin,lid*vec3(1.02,.94,.90),cover)*(1.-.67*lash);
      }
      diffuseColor.rgb*=skin;`)
    .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance*=skin;');
}
